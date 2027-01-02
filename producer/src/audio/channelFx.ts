// The mixer's effects as Web Audio nodes: a channel's insert chain (EQ,
// drive, compressor, sidechain duck), the shared tempo delay, and the output
// meter. The sound engine (engine.ts) builds them; the settings, the duck's
// envelope and the rest of the math are in mixFx.ts. Nothing here depends on
// the clock or the order notes arrive in, so a file drawn offline (in pieces,
// app/files.ts) sounds exactly as the song played live.

import type { AutoParam, CompFx, DelayBusFx, DriveFx, DuckFx, EqFx, MultibandFx, ShaperFx, TransientFx, VocoderFx } from '../model';
import { applyEvents, eventsFrom, type AutoEvent } from './automation';
import { AUTO_OFF, FX_AUTO_DEFS, isFxParam, workletParamName, type FxGroup } from './fxAutomation';
import { makeShaperNode, type ShaperNode } from './shaper/node';
import { shaperActive, shaperDspSettings } from './shaper/settings';
import { synthTempo } from './synth/patch';
import { dynamicsLoaded, loadDynamics, makeDynNode, type DynNode } from './dynamics/node';
import { makeVocoderNode, type VocoderNode } from './vocoder/node';
import { sidechainBus } from './vocoder/bus';
import { vocoderSettings } from './vocoder/settings';
import { COMP_KNEE, COMP_LATENCY, CUT_Q_DB, compressorAutoMakeup, delaySeconds, driveCurve, duckSamples, eqActive, MAX_DELAY, type DuckShape } from './mixFx';

/** Set a parameter: at once (`fresh`, nothing playing yet) or smoothly. */
export type SetParam = (p: AudioParam, value: number, fresh: boolean) => void;

/** The inserts of a channel, in the order they run. */
export interface InsertFx {
  transient?: TransientFx;
  eq?: EqFx;
  drive?: DriveFx;
  comp?: CompFx;
  multiband?: MultibandFx;
  vocoder?: VocoderFx;
  duck?: DuckFx;
  shaper?: ShaperFx;
}

/** A piece of the chain: sound goes into `input` and comes out of `output` (the same node for a single filter). */
interface Segment {
  id: string;
  input: AudioNode;
  output: AudioNode;
}

const db2lin = (db: number) => 10 ** (db / 20);

/** The duck's clamp: depth 0…1 in, −depth out; above 1 (ducks overlapping) stays at −1. */
const DUCK_CLAMP = new Float32Array([0, 0, -1]);

/** Each duck shape drawn once per context. */
const duckBuffers = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

/** One duck's envelope as a buffer at the context's rate (made once per shape). */
export function duckBuffer(ctx: BaseAudioContext, shape: DuckShape): AudioBuffer {
  let byShape = duckBuffers.get(ctx);
  if (!byShape) duckBuffers.set(ctx, (byShape = new Map()));
  const key = `${shape.attack.toFixed(5)} ${shape.hold.toFixed(5)} ${shape.release.toFixed(5)} ${shape.curve}`;
  let b = byShape.get(key);
  if (!b) {
    const data = duckSamples(shape, ctx.sampleRate);
    b = ctx.createBuffer(1, data.length, ctx.sampleRate);
    b.getChannelData(0).set(data);
    if (byShape.size > 64) byShape.clear();
    byShape.set(key, b);
  }
  return b;
}

/**
 * A channel's inserts between `input` and `output`: only the effects that are
 * on are in the path (a channel with none is a plain wire, as before the
 * mixer had effects). `align` puts a short delay in a channel without a
 * compressor, so every channel comes out together when another one has one
 * (a browser's compressor looks ahead, which delays its sound).
 */
export class FxChain {
  private eq: BiquadFilterNode[] | null = null;
  private drive: { input: GainNode; shaper: WaveShaperNode; wet: GainNode; dry: GainNode; output: GainNode; amount: number } | null = null;
  private comp: { node: DynamicsCompressorNode; makeup: GainNode } | null = null;
  private align: DelayNode | null = null;
  private duckUnit: { gain: GainNode; shaper: WaveShaperNode; amount: GainNode } | null = null;
  private transient: DynNode<'transient'> | null = null;
  private multiband: DynNode<'multiband'> | null = null;
  private voc: VocoderNode | null = null;
  /** The modulator's bus the vocoder listens to now ('' none). */
  private modKey = '';
  /** The last settings, to put the multiband and transient effects in once their audio thread is ready. */
  private last: { fx: InsertFx | undefined; align: boolean } | null = null;
  private waiting = false;
  private wiring = '';
  /** The pieces in the path now (their outputs are let go of when it is rewired). */
  private segs: Segment[] = [];
  /** The duck in use (null: off). */
  duck: DuckFx | null = null;
  /** The Shaper in use (null: off) and its audio-thread node (kept once made). */
  shaper: ShaperFx | null = null;
  shaperNode: ShaperNode | null = null;
  /** Quarter notes in a bar (the Shaper's lengths are in bars). */
  private barQn = 4;
  /** Seconds this chain delays the sound by (a compressor's look-ahead, or the delay matching one). */
  latency = 0;
  /** The effects' automation lanes as events (fxAutomation.ts), put on an effect's node once it is made. */
  private lanes = new Map<AutoParam, readonly AutoEvent[]>();

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly input: AudioNode,
    private output: AudioNode,
    private readonly setParam: SetParam,
  ) {
    input.connect(output);
  }

  /** Send the chain's sound into `node` from now on, in place of the node it was made with (automation, audio/automation.ts). */
  reroute(node: AudioNode) {
    const last = this.segs.length ? this.segs[this.segs.length - 1]!.output : this.input;
    last.disconnect();
    last.connect(node);
    this.output = node;
  }

  /** True when the sound goes through anything (an effect on, or the alignment delay). */
  get active(): boolean {
    return this.wiring !== '';
  }

  set(fx: InsertFx | undefined, align: boolean, fresh: boolean) {
    this.last = { fx, align };
    const segs: Segment[] = [];
    const tr = fx?.transient?.on ? fx.transient : null;
    if (tr) {
      const had = !!this.transient;
      const n = (this.transient ??= makeDynNode(this.ctx, 'transient', tr));
      if (n && !had) this.catchUp('transient');
      if (n) {
        n.set(tr);
        segs.push({ id: 'transient', input: n.node, output: n.node });
      } else this.later();
    }
    const eq = fx?.eq;
    if (eq && eqActive(eq)) {
      const f = (this.eq ??= this.makeEq());
      const [hp1, hp2, low, mid, high, lp1, lp2] = f as [
        BiquadFilterNode,
        BiquadFilterNode,
        BiquadFilterNode,
        BiquadFilterNode,
        BiquadFilterNode,
        BiquadFilterNode,
        BiquadFilterNode,
      ];
      if (eq.lowCut > 20) {
        for (const h of [hp1, hp2]) this.setParam(h.frequency, eq.lowCut, fresh);
        segs.push({ id: 'hp1', input: hp1, output: hp1 }, { id: 'hp2', input: hp2, output: hp2 });
      }
      this.setParam(low.frequency, eq.lowFreq, fresh);
      this.setParam(low.gain, eq.lowGain, fresh);
      this.setParam(mid.frequency, eq.midFreq, fresh);
      this.setParam(mid.gain, eq.midGain, fresh);
      this.setParam(mid.Q, eq.midQ, fresh);
      this.setParam(high.frequency, eq.highFreq, fresh);
      this.setParam(high.gain, eq.highGain, fresh);
      segs.push({ id: 'low', input: low, output: low }, { id: 'mid', input: mid, output: mid }, { id: 'high', input: high, output: high });
      if (eq.highCut < 20000) {
        for (const l of [lp1, lp2]) this.setParam(l.frequency, eq.highCut, fresh);
        segs.push({ id: 'lp1', input: lp1, output: lp1 }, { id: 'lp2', input: lp2, output: lp2 });
      }
    }
    if (fx?.drive?.on && fx.drive.amount > 0) {
      const d = (this.drive ??= this.makeDrive());
      const amount = Math.round(fx.drive.amount * 1000) / 1000;
      const { curve, makeup } = driveCurve(amount);
      if (d.amount !== amount) {
        d.shaper.curve = curve;
        d.amount = amount;
      }
      this.setParam(d.wet.gain, fx.drive.mix * makeup, fresh);
      this.setParam(d.dry.gain, 1 - fx.drive.mix, fresh);
      segs.push({ id: 'drive', input: d.input, output: d.output });
    }
    const comp = fx?.comp?.on ? fx.comp : null;
    if (comp) {
      const c = (this.comp ??= this.makeComp());
      this.setParam(c.node.threshold, comp.threshold, fresh);
      this.setParam(c.node.ratio, comp.ratio, fresh);
      this.setParam(c.node.attack, comp.attack / 1000, fresh);
      this.setParam(c.node.release, comp.release / 1000, fresh);
      // The browser's own makeup taken out: Makeup is the gain added.
      this.setParam(c.makeup.gain, db2lin(comp.makeup) / compressorAutoMakeup(comp.threshold, COMP_KNEE, comp.ratio), fresh);
      segs.push({ id: 'comp', input: c.node, output: c.node }, { id: 'makeup', input: c.makeup, output: c.makeup });
    } else if (align) {
      this.align ??= this.makeAlign();
      segs.push({ id: 'align', input: this.align, output: this.align });
    }
    const mb = fx?.multiband?.on ? fx.multiband : null;
    if (mb) {
      const had = !!this.multiband;
      const n = (this.multiband ??= makeDynNode(this.ctx, 'multiband', mb));
      if (n && !had) this.catchUp('multiband');
      if (n) {
        n.set(mb);
        segs.push({ id: 'multiband', input: n.node, output: n.node });
      } else this.later();
    }
    const voc = fx?.vocoder?.on ? fx.vocoder : null;
    if (voc) {
      const had = !!this.voc;
      const n = (this.voc ??= makeVocoderNode(this.ctx, vocoderSettings(voc)));
      if (n && !had) this.catchUp('vocoder');
      if (n) {
        n.set(vocoderSettings(voc));
        this.listen(voc.source);
        segs.push({ id: 'vocoder', input: n.node, output: n.node });
      } else this.later();
    } else this.listen('');
    this.latency = comp || align ? COMP_LATENCY : 0;
    this.duck = fx?.duck?.on && fx.duck.amount > 0 ? fx.duck : null;
    if (this.duck) {
      const u = (this.duckUnit ??= this.makeDuck());
      this.setParam(u.amount.gain, this.duck.amount, fresh);
      segs.push({ id: 'duck', input: u.gain, output: u.gain });
    }
    // On, and changing the sound now or moved by a lane (a depth rising from 0).
    this.shaper = fx?.shaper?.on && (shaperActive(fx.shaper) || this.hasLanes('shaper')) ? fx.shaper : null;
    if (this.shaper) {
      const settings = shaperDspSettings(this.shaper, this.barQn);
      const had = !!this.shaperNode;
      const n = (this.shaperNode ??= makeShaperNode(this.ctx, settings, synthTempo()));
      if (n && !had) this.catchUp('shaper');
      if (n) {
        n.set(settings);
        segs.push({ id: 'shaper', input: n.node, output: n.node });
      } else this.later();
    }

    const wiring = segs.map((s) => s.id).join(' ');
    if (wiring === this.wiring) return;
    this.wiring = wiring;
    // Rewire: the pieces taken out let go of what they fed; the input, then each piece's output, to what follows it.
    for (const s of this.segs) s.output.disconnect();
    this.segs = segs;
    let last: AudioNode = this.input;
    last.disconnect();
    for (const s of segs) {
      last.connect(s.input);
      last = s.output;
      last.disconnect();
    }
    last.connect(this.output);
  }

  /**
   * An effect lane's events from `from` on (null: none, the effect follows
   * its knob). Kept, and put on the effect's node when it is made later.
   */
  automate(param: AutoParam, events: readonly AutoEvent[] | null, from: number) {
    if (!isFxParam(param)) return;
    const group = FX_AUTO_DEFS[param].group;
    const before = this.hasLanes('shaper');
    if (events?.length) this.lanes.set(param, events);
    else this.lanes.delete(param);
    const p = this.fxParam(param);
    if (p) applyEvents(p, events?.length ? events : [{ kind: 'set', time: Math.max(from, this.ctx.currentTime), value: AUTO_OFF }]);
    // A Shaper kept in the path only for its lanes comes or goes.
    if (group === 'shaper' && before !== this.hasLanes('shaper') && this.last) this.set(this.last.fx, this.last.align, false);
  }

  /** True when an effect of `group` has a lane. */
  private hasLanes(group: FxGroup): boolean {
    for (const p of this.lanes.keys()) if (isFxParam(p) && FX_AUTO_DEFS[p].group === group) return true;
    return false;
  }

  /** The audio-thread param lane `param` moves (undefined: its effect's node isn't made). */
  private fxParam(param: AutoParam): AudioParam | undefined {
    if (!isFxParam(param)) return undefined;
    const g = FX_AUTO_DEFS[param].group;
    const node =
      g === 'shaper'
        ? this.shaperNode?.node
        : g === 'vocoder'
          ? this.voc?.node
          : g === 'multiband'
            ? this.multiband?.node
            : g === 'transient'
              ? this.transient?.node
              : undefined;
    return node?.parameters?.get(workletParamName(param));
  }

  /** An effect's node was just made: its lanes from now on. */
  private catchUp(group: FxGroup) {
    const now = this.ctx.currentTime;
    for (const [param, events] of this.lanes) {
      if (!isFxParam(param) || FX_AUTO_DEFS[param].group !== group) continue;
      const p = this.fxParam(param);
      if (p) applyEvents(p, eventsFrom(events, now));
    }
  }

  /** The vocoder in the path now (null: off, or its audio thread still loading), for the built-in carrier's notes. */
  get vocoder(): VocoderNode | null {
    return this.wiring.split(' ').includes('vocoder') ? this.voc : null;
  }

  /** The vocoder listens to modulator `key`'s bus ('' none: let go of the one it had). */
  private listen(key: string) {
    if (key === this.modKey || !this.voc) return;
    if (this.modKey) {
      try {
        sidechainBus(this.ctx, this.modKey).disconnect(this.voc.node);
      } catch {
        // Not connected.
      }
    }
    this.modKey = key;
    if (key) sidechainBus(this.ctx, key).connect(this.voc.node, 0, 1);
  }

  /** A bar of `qn` quarter notes from now on (the Shaper's lengths follow it). */
  setBar(qn: number) {
    if (!(qn > 0) || qn === this.barQn) return;
    this.barQn = qn;
    if (this.shaper && this.shaperNode) this.shaperNode.set(shaperDspSettings(this.shaper, qn));
  }

  /** The multiband or transient effect is on but its audio thread is still loading: put it in once it is ready. */
  private later() {
    if (this.waiting || dynamicsLoaded(this.ctx)) return;
    this.waiting = true;
    void loadDynamics(this.ctx).then((ok) => {
      this.waiting = false;
      if (ok && this.last) this.set(this.last.fx, this.last.align, false);
    });
  }

  /**
   * Duck at `at` (ctx seconds): one envelope of `shape` into the duck. Null
   * when the duck is off. Stop the source before `at` to take it back.
   */
  trigger(at: number, shape: DuckShape): AudioBufferSourceNode | null {
    const u = this.duckUnit;
    if (!this.duck || !u) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = duckBuffer(this.ctx, shape);
    src.connect(u.shaper);
    src.onended = () => {
      try {
        src.disconnect();
      } catch {
        // Already disconnected.
      }
    };
    src.start(Math.max(at, this.ctx.currentTime));
    return src;
  }

  private makeEq(): BiquadFilterNode[] {
    const f = (type: BiquadFilterType, q?: number) => {
      const b = this.ctx.createBiquadFilter();
      b.type = type;
      if (q !== undefined) b.Q.value = q;
      return b;
    };
    return [f('highpass', CUT_Q_DB), f('highpass', CUT_Q_DB), f('lowshelf'), f('peaking'), f('highshelf'), f('lowpass', CUT_Q_DB), f('lowpass', CUT_Q_DB)];
  }

  private makeDrive() {
    const ctx = this.ctx;
    const input = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    shaper.oversample = '2x';
    const wet = ctx.createGain();
    const dry = ctx.createGain();
    const output = ctx.createGain();
    input.connect(shaper);
    shaper.connect(wet);
    wet.connect(output);
    input.connect(dry);
    dry.connect(output);
    return { input, shaper, wet, dry, output, amount: -1 };
  }

  private makeComp() {
    const node = this.ctx.createDynamicsCompressor();
    node.knee.value = COMP_KNEE;
    return { node, makeup: this.ctx.createGain() };
  }

  private makeAlign(): DelayNode {
    const d = this.ctx.createDelay(0.05);
    d.delayTime.value = COMP_LATENCY;
    return d;
  }

  private makeDuck() {
    const ctx = this.ctx;
    // The gain rests at 1; each kick's envelope (0…1, added up) goes through
    // the clamp and the amount and pulls it down: 1 − amount · min(1, Σ depth).
    const gain = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    shaper.curve = DUCK_CLAMP;
    const amount = ctx.createGain();
    shaper.connect(amount);
    amount.connect(gain.gain);
    return { gain, shaper, amount };
  }
}

/**
 * The shared tempo delay: echoes a note value apart, filtered (each repeat
 * a little thinner and darker), straight or ping-pong, into `out`.
 */
export class DelayBus {
  readonly input: GainNode;
  private readonly sum: GainNode;
  private readonly hp: BiquadFilterNode;
  private readonly lp: BiquadFilterNode;
  private readonly left: DelayNode;
  private readonly right: DelayNode;
  private readonly toRight: GainNode;
  private readonly back: GainNode;
  private readonly backRight: GainNode;
  private readonly center: GainNode;
  private time: DelayBusFx['time'] = '1/8d';

  constructor(
    private readonly ctx: BaseAudioContext,
    out: AudioNode,
    private readonly setParam: SetParam,
  ) {
    const g = (v = 1) => {
      const n = ctx.createGain();
      n.gain.value = v;
      return n;
    };
    this.input = g();
    this.sum = g();
    this.hp = ctx.createBiquadFilter();
    this.hp.type = 'highpass';
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.left = ctx.createDelay(MAX_DELAY + 0.1);
    this.right = ctx.createDelay(MAX_DELAY + 0.1);
    this.toRight = g(0);
    this.back = g(0);
    this.backRight = g(0);
    this.center = g(0);
    const merger = ctx.createChannelMerger(2);
    // In, through the filters (each repeat goes through them again), to the left (or only) delay.
    this.input.connect(this.sum);
    this.sum.connect(this.hp);
    this.hp.connect(this.lp);
    this.lp.connect(this.left);
    // Straight: the delay feeds itself and is heard in both sides.
    this.left.connect(this.back);
    this.back.connect(this.sum);
    this.left.connect(merger, 0, 0);
    this.left.connect(this.center);
    this.center.connect(merger, 0, 1);
    // Ping-pong: left feeds right, right feeds back into the loop.
    this.left.connect(this.toRight);
    this.toRight.connect(this.right);
    this.right.connect(merger, 0, 1);
    this.right.connect(this.backRight);
    this.backRight.connect(this.sum);
    merger.connect(out);
  }

  set(bus: DelayBusFx, tempo: number, fresh: boolean) {
    this.time = bus.time;
    this.retime(tempo, fresh);
    const fb = bus.feedback;
    this.setParam(this.hp.frequency, bus.lowCut, fresh);
    this.setParam(this.lp.frequency, bus.highCut, fresh);
    this.setParam(this.back.gain, bus.pingPong ? 0 : fb, fresh);
    this.setParam(this.center.gain, bus.pingPong ? 0 : 1, fresh);
    this.setParam(this.toRight.gain, bus.pingPong ? fb : 0, fresh);
    this.setParam(this.backRight.gain, bus.pingPong ? fb : 0, fresh);
  }

  /** Follow a new tempo. */
  retime(tempo: number, fresh = false) {
    const t = delaySeconds(this.time, tempo);
    this.setParam(this.left.delayTime, t, fresh);
    this.setParam(this.right.delayTime, t, fresh);
  }

  /** The delay's current time in seconds (for tests). */
  get seconds(): number {
    return this.left.delayTime.value;
  }
}

/** Peak and RMS of the left and right channels (linear), over the last ~43 ms. */
export interface MeterReading {
  peak: [number, number];
  rms: [number, number];
}

/** Listens to a point of the graph (stereo) for a level meter. */
export class Meter {
  private readonly an: AnalyserNode[];
  private readonly buf: Float32Array<ArrayBuffer>;

  constructor(ctx: BaseAudioContext, from: AudioNode) {
    const split = ctx.createChannelSplitter(2);
    this.an = [0, 1].map((ch) => {
      const a = ctx.createAnalyser();
      a.fftSize = 2048;
      split.connect(a, ch);
      return a;
    });
    this.buf = new Float32Array(2048);
    from.connect(split);
  }

  read(): MeterReading {
    const peak: [number, number] = [0, 0];
    const rms: [number, number] = [0, 0];
    this.an.forEach((a, ch) => {
      a.getFloatTimeDomainData(this.buf);
      let p = 0;
      let s = 0;
      for (const v of this.buf) {
        const x = Math.abs(v);
        if (x > p) p = x;
        s += v * v;
      }
      peak[ch] = p;
      rms[ch] = Math.sqrt(s / this.buf.length);
    });
    return { peak, rms };
  }
}
