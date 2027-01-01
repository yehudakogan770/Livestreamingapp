// Lumora Synth's effects chain (the Sound Designer's FX rack): distortion, EQ,
// filter, compressor, multiband compressor, transient shaper, chorus, phaser,
// flanger, delay and reverb, in any order,
// each with a bypass switch and a dry/wet mix. Made once per track in front of
// its channel (like the presets' own effects, fx.ts), from the browser's own
// nodes, so it costs little and renders the same in an OfflineAudioContext.
//
// Turning a knob changes the chains already made (applyChainLive) wherever
// it can; a change of order, a unit switched on or off, or a setting that
// needs new nodes (a reverb's size) makes a new chain for the notes after it
// (chainKey changes).

import { onSynthTempo, synthTempo, type FxUnit, type FxUnitKind } from './patch';
import {
  DEFAULT_MULTIBAND,
  DEFAULT_TRANSIENT,
  MULTIBAND_PRESETS,
  MULTIBAND_RANGES,
  TRANSIENT_PRESETS,
  TRANSIENT_RANGES,
  type DynRange,
} from '../dynamics/settings';
import { loadDynamics, makeDynNode } from '../dynamics/node';

export interface FxParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  default: number;
  unit: '' | 'Hz' | 'ms' | 's' | 'dB' | '%' | 'x' | 'beats';
  log?: boolean;
  /** Named steps (an enum shown by name). */
  names?: string[];
  /** Changing it needs a new chain (it can't be changed on nodes already made). */
  rebuild?: boolean;
}

const p = (
  key: string,
  label: string,
  min: number,
  max: number,
  def: number,
  unit: FxParamSpec['unit'] = '',
  extra: Partial<FxParamSpec> = {},
): FxParamSpec => ({
  key,
  label,
  min,
  max,
  default: def,
  unit,
  ...extra,
});

export const DIST_TYPES = ['Soft', 'Hard', 'Fold', 'Tube', 'Crush'];
/** Delay times when synced, in beats. */
export const DELAY_BEATS = [0.125, 0.25, 1 / 3, 0.375, 0.5, 2 / 3, 0.75, 1, 1.5, 2];
export const DELAY_BEAT_NAMES = ['1/32', '1/16', '1/8T', '1/16D', '1/8', '1/4T', '1/8D', '1/4', '1/4D', '1/2'];

/** The multiband compressor's and transient shaper's settings as knobs (the same ranges as the Mixer's). */
const dynParams = (ranges: readonly DynRange[], d: Record<string, number>): FxParamSpec[] =>
  ranges.map((r) => p(r.key, r.label, r.min, r.max, d[r.key] ?? 0, r.unit, r.log ? { log: true } : {}));

export const FX_PARAMS: Record<FxUnitKind, FxParamSpec[]> = {
  multiband: dynParams(MULTIBAND_RANGES, DEFAULT_MULTIBAND as unknown as Record<string, number>),
  transient: dynParams(TRANSIENT_RANGES, DEFAULT_TRANSIENT as unknown as Record<string, number>),
  distortion: [
    p('type', 'Type', 0, 4, 0, '', { names: DIST_TYPES, rebuild: true }),
    p('drive', 'Drive', 0, 1, 0.4),
    p('tone', 'Tone', 400, 20000, 12000, 'Hz', { log: true }),
    p('out', 'Output', -24, 12, 0, 'dB'),
  ],
  eq: [
    p('lowGain', 'Low', -18, 18, 0, 'dB'),
    p('lowFreq', 'Low freq', 30, 600, 120, 'Hz', { log: true }),
    p('midGain', 'Mid', -18, 18, 0, 'dB'),
    p('midFreq', 'Mid freq', 150, 8000, 1000, 'Hz', { log: true }),
    p('midQ', 'Mid Q', 0.3, 8, 1, '', { log: true }),
    p('highGain', 'High', -18, 18, 0, 'dB'),
    p('highFreq', 'High freq', 1500, 16000, 6000, 'Hz', { log: true }),
    p('lowCut', 'Low cut', 20, 1000, 20, 'Hz', { log: true }),
    p('highCut', 'High cut', 1000, 20000, 20000, 'Hz', { log: true }),
  ],
  filter: [
    p('type', 'Type', 0, 3, 0, '', { names: ['Low pass', 'High pass', 'Band pass', 'Notch'] }),
    p('cutoff', 'Cutoff', 20, 20000, 2000, 'Hz', { log: true }),
    p('res', 'Resonance', 0, 1, 0.2),
  ],
  compressor: [
    p('threshold', 'Threshold', -60, 0, -18, 'dB'),
    p('ratio', 'Ratio', 1, 20, 4, 'x', { log: true }),
    p('attack', 'Attack', 0.1, 200, 5, 'ms', { log: true }),
    p('release', 'Release', 10, 1000, 150, 'ms', { log: true }),
    p('makeup', 'Makeup', 0, 24, 4, 'dB'),
  ],
  chorus: [
    p('rate', 'Rate', 0.05, 5, 0.6, 'Hz', { log: true }),
    p('depth', 'Depth', 0, 1, 0.5),
    p('delay', 'Delay', 4, 30, 12, 'ms'),
    p('width', 'Width', 0, 1, 0.9),
  ],
  phaser: [
    p('rate', 'Rate', 0.02, 8, 0.4, 'Hz', { log: true }),
    p('depth', 'Depth', 0, 1, 0.7),
    p('freq', 'Center', 200, 4000, 900, 'Hz', { log: true }),
    p('feedback', 'Feedback', 0, 0.9, 0.5),
    p('stages', 'Stages', 0, 2, 1, '', { names: ['4', '8', '12'], rebuild: true }),
  ],
  flanger: [
    p('rate', 'Rate', 0.02, 5, 0.25, 'Hz', { log: true }),
    p('depth', 'Depth', 0, 1, 0.6),
    p('delay', 'Delay', 0.5, 10, 2.5, 'ms'),
    p('feedback', 'Feedback', -0.95, 0.95, 0.6),
  ],
  delay: [
    p('sync', 'Sync', 0, 1, 1, '', { names: ['Free', 'Tempo'] }),
    p('beats', 'Time', 0, DELAY_BEATS.length - 1, 6, '', { names: DELAY_BEAT_NAMES }),
    p('ms', 'Time (free)', 10, 1900, 350, 'ms', { log: true }),
    p('feedback', 'Feedback', 0, 0.95, 0.4),
    p('pingpong', 'Mode', 0, 1, 1, '', { names: ['Stereo', 'Ping-pong'], rebuild: true }),
    p('tone', 'Tone', 800, 16000, 5000, 'Hz', { log: true }),
    p('lowCut', 'Low cut', 20, 1000, 200, 'Hz', { log: true }),
  ],
  reverb: [
    p('size', 'Size', 0, 1, 0.55, '', { rebuild: true }),
    p('damp', 'Damping', 0, 1, 0.5, '', { rebuild: true }),
    p('predelay', 'Pre-delay', 0, 150, 12, 'ms'),
    p('lowCut', 'Low cut', 20, 1000, 250, 'Hz', { log: true }),
  ],
};

export const FX_NAMES: Record<FxUnitKind, string> = {
  distortion: 'Distortion',
  eq: 'EQ',
  filter: 'Filter',
  compressor: 'Compressor',
  multiband: 'Multiband',
  transient: 'Transient shaper',
  chorus: 'Chorus',
  phaser: 'Phaser',
  flanger: 'Flanger',
  delay: 'Delay',
  reverb: 'Reverb',
};

const DEFAULT_MIX: Record<FxUnitKind, number> = {
  distortion: 1,
  eq: 1,
  filter: 1,
  compressor: 1,
  multiband: 1,
  transient: 1,
  chorus: 0.5,
  phaser: 0.5,
  flanger: 0.5,
  delay: 0.3,
  reverb: 0.3,
};

/** Named settings for the units that have them (the same presets as the Mixer's). */
export const FX_PRESETS: Partial<Record<FxUnitKind, readonly { id: string; name: string; about: string; params: Record<string, number> }[]>> = {
  multiband: MULTIBAND_PRESETS.map((x) => ({ id: x.id, name: x.name, about: x.about, params: { ...x.settings } as unknown as Record<string, number> })),
  transient: TRANSIENT_PRESETS.map((x) => ({ id: x.id, name: x.name, about: x.about, params: { ...x.settings } as unknown as Record<string, number> })),
};

/** A new unit of `kind` at its default settings. */
export function fxUnit(kind: FxUnitKind, params: Record<string, number> = {}): FxUnit {
  const out: Record<string, number> = {};
  for (const s of FX_PARAMS[kind]) out[s.key] = s.default;
  return { kind, on: true, mix: DEFAULT_MIX[kind], params: { ...out, ...params } };
}

/** A unit's setting, clamped to its range (its default when missing). */
export function fxValue(u: FxUnit, key: string): number {
  const s = FX_PARAMS[u.kind].find((x) => x.key === key);
  if (!s) return 0;
  const v = u.params[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) return s.default;
  const c = Math.min(s.max, Math.max(s.min, v));
  return s.names ? Math.round(c) : c;
}

/** The chain as the notes after it need it made: the order, what is on, and the settings that need new nodes. */
export function chainKey(units: readonly FxUnit[]): string {
  return units
    .filter((u) => u.on)
    .map((u) => [u.kind, ...FX_PARAMS[u.kind].filter((s) => s.rebuild).map((s) => fxValue(u, s.key).toFixed(2))].join(':'))
    .join('|');
}

/** A unit's settings as the multiband or transient effect takes them. */
function dynSettings(u: FxUnit): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of FX_PARAMS[u.kind]) out[s.key] = fxValue(u, s.key);
  return out;
}

/** The legacy one-word effect of a preset (Patch.fx) as units of the chain, for editing it. */
export function chainFromFx(fx: string | undefined): FxUnit[] {
  switch (fx) {
    case 'chorus':
      return [fxUnit('chorus', { rate: 0.6, depth: 0.45, delay: 12 })];
    case 'room':
      return [fxUnit('reverb', { size: 0.15, damp: 0.5 })];
    case 'delay':
      return [{ ...fxUnit('delay'), mix: 0.32 }];
    case 'hall':
      return [{ ...fxUnit('reverb', { size: 0.6 }), mix: 0.32 }];
    case 'wide':
      return [fxUnit('chorus'), { ...fxUnit('reverb', { size: 0.6 }), mix: 0.22 }];
    case 'space':
      return [
        { ...fxUnit('delay'), mix: 0.24 },
        { ...fxUnit('reverb', { size: 0.6 }), mix: 0.26 },
      ];
    default:
      return [];
  }
}

// ---- Curves and impulses (made once) ------------------------------------------------------

const curves = new Map<string, Float32Array>();

/** The distortion's curve for type `t` at drive `d` (0-1). */
export function distCurve(t: number, d: number): Float32Array {
  const key = `${t}:${d.toFixed(3)}`;
  let c = curves.get(key);
  if (c) return c;
  const n = 2049;
  c = new Float32Array(n);
  const k = 1 + d * 24;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    let y: number;
    switch (t) {
      case 1:
        y = Math.max(-1, Math.min(1, x * k * 0.6));
        break;
      case 2:
        y = Math.sin(x * (1 + d * 7) * (Math.PI / 2));
        break;
      case 3: {
        // Uneven (tube-like): the top of the wave is squashed more than the bottom.
        const v = x * k * 0.5;
        y = v >= 0 ? Math.tanh(v) : Math.tanh(v * 0.6) / 0.85;
        break;
      }
      case 4: {
        const levels = Math.max(2, Math.round(2 ** (1 + (1 - d) * 6)));
        y = Math.round(x * levels) / levels;
        break;
      }
      default:
        y = Math.tanh(x * k * 0.5) / Math.tanh(k * 0.5);
    }
    c[i] = Math.max(-1.2, Math.min(1.2, y));
  }
  if (curves.size > 500) curves.clear();
  curves.set(key, c);
  return c;
}

const impulses = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

/** The reverb's impulse: stereo noise dying away over 0.4-7 s (by `size`), darker as it goes (by `damp`). */
function reverbImpulse(ctx: BaseAudioContext, size: number, damp: number): AudioBuffer {
  let m = impulses.get(ctx);
  if (!m) impulses.set(ctx, (m = new Map()));
  const key = `${size.toFixed(2)}:${damp.toFixed(2)}`;
  let b = m.get(key);
  if (b) return b;
  const sr = ctx.sampleRate;
  const seconds = 0.4 + size * size * 6.6;
  const len = Math.max(1, Math.floor(sr * (seconds + 0.1)));
  b = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let s = 0x1234567 + ch * 0x9e3779b;
    let lp = 0;
    for (let i = 0; i < len; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      const t = i / sr;
      const k = Math.max(0.04, 0.95 - damp * 0.85 * Math.min(1, t / Math.max(0.2, seconds * 0.6)));
      lp += k * (((s >>> 0) / 4294967296) * 2 - 1 - lp);
      const fadeIn = Math.min(1, i / (sr * 0.004));
      d[i] = lp * Math.exp((-6.9 * t) / seconds) * fadeIn * 0.35;
    }
  }
  m.set(key, b);
  return b;
}

const db = (x: number) => Math.pow(10, x / 20);

// ---- Building a chain ------------------------------------------------------------------

/** A unit made of nodes: where its sound goes in and comes out, and how to change its settings in place. */
interface Made {
  input: AudioNode;
  output: AudioNode;
  set(u: FxUnit, now: number): void;
}

type LfoMaker = (hz: number) => OscillatorNode;

const delayTimes = new Set<{ ctx: BaseAudioContext; set: () => void }>();
let tempoHooked = false;
function followTempo(ctx: BaseAudioContext, set: () => void) {
  if (!('baseLatency' in ctx)) return;
  delayTimes.add({ ctx, set });
  if (!tempoHooked) {
    tempoHooked = true;
    onSynthTempo(() => {
      for (const d of delayTimes) {
        try {
          d.set();
        } catch {
          delayTimes.delete(d);
        }
      }
    });
  }
}

function smooth(param: AudioParam, v: number, now: number) {
  if (now <= 0) param.value = v;
  else param.setTargetAtTime(v, now, 0.02);
}

function makeUnit(ctx: BaseAudioContext, u: FxUnit, lfo: LfoMaker): Made {
  const v = (k: string) => fxValue(u, k);
  switch (u.kind) {
    case 'distortion': {
      const pre = ctx.createGain();
      const ws = ctx.createWaveShaper();
      ws.oversample = '2x';
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      const post = ctx.createGain();
      pre.connect(ws);
      ws.connect(tone);
      tone.connect(post);
      const set = (x: FxUnit, now: number) => {
        const d = fxValue(x, 'drive');
        pre.gain.value = 1 + d * 2;
        ws.curve = distCurve(fxValue(x, 'type'), d) as Float32Array<ArrayBuffer>;
        smooth(tone.frequency, fxValue(x, 'tone'), now);
        smooth(post.gain, db(fxValue(x, 'out')) / (1 + d * 0.8), now);
      };
      set(u, 0);
      return { input: pre, output: post, set };
    }
    case 'eq': {
      const bands = (['lowshelf', 'peaking', 'highshelf', 'highpass', 'lowpass'] as BiquadFilterType[]).map((t) => {
        const f = ctx.createBiquadFilter();
        f.type = t;
        return f;
      });
      for (let i = 0; i < bands.length - 1; i++) bands[i]!.connect(bands[i + 1]!);
      const set = (x: FxUnit, now: number) => {
        const [lo, mid, hi, lc, hc] = bands as [BiquadFilterNode, BiquadFilterNode, BiquadFilterNode, BiquadFilterNode, BiquadFilterNode];
        smooth(lo.gain, fxValue(x, 'lowGain'), now);
        smooth(lo.frequency, fxValue(x, 'lowFreq'), now);
        smooth(mid.gain, fxValue(x, 'midGain'), now);
        smooth(mid.frequency, fxValue(x, 'midFreq'), now);
        smooth(mid.Q, fxValue(x, 'midQ'), now);
        smooth(hi.gain, fxValue(x, 'highGain'), now);
        smooth(hi.frequency, fxValue(x, 'highFreq'), now);
        smooth(lc.frequency, fxValue(x, 'lowCut'), now);
        lc.Q.value = -3.01;
        smooth(hc.frequency, Math.min(fxValue(x, 'highCut'), ctx.sampleRate * 0.49), now);
        hc.Q.value = -3.01;
      };
      set(u, 0);
      return { input: bands[0]!, output: bands[bands.length - 1]!, set };
    }
    case 'filter': {
      const f = ctx.createBiquadFilter();
      const set = (x: FxUnit, now: number) => {
        const t = fxValue(x, 'type');
        f.type = (['lowpass', 'highpass', 'bandpass', 'notch'] as BiquadFilterType[])[t]!;
        smooth(f.frequency, fxValue(x, 'cutoff'), now);
        smooth(f.Q, t >= 2 ? 0.7 + fxValue(x, 'res') * 11 : fxValue(x, 'res') * 18, now);
      };
      set(u, 0);
      return { input: f, output: f, set };
    }
    case 'compressor': {
      const c = ctx.createDynamicsCompressor();
      const g = ctx.createGain();
      c.connect(g);
      const set = (x: FxUnit, now: number) => {
        smooth(c.threshold, fxValue(x, 'threshold'), now);
        smooth(c.ratio, fxValue(x, 'ratio'), now);
        smooth(c.attack, fxValue(x, 'attack') / 1000, now);
        smooth(c.release, fxValue(x, 'release') / 1000, now);
        c.knee.value = 6;
        smooth(g.gain, db(fxValue(x, 'makeup')), now);
      };
      set(u, 0);
      return { input: c, output: g, set };
    }
    case 'multiband':
    case 'transient': {
      // On the audio thread (dynamics/node.ts). Until it is ready there (the first moment a page plays), the
      // sound passes as it is, and the effect is put in between the same two nodes once it is.
      const kind = u.kind;
      const input = ctx.createGain();
      const output = ctx.createGain();
      let cur = u;
      let n = makeDynNode(ctx, kind, dynSettings(u) as never);
      const wire = () => {
        if (!n) return false;
        input.connect(n.node);
        n.node.connect(output);
        return true;
      };
      if (!wire()) {
        input.connect(output);
        void loadDynamics(ctx).then((ok) => {
          if (!ok) return;
          n = makeDynNode(ctx, kind, dynSettings(cur) as never);
          input.disconnect();
          wire();
        });
      }
      return {
        input,
        output,
        set: (x: FxUnit) => {
          cur = x;
          n?.set(dynSettings(x) as never);
        },
      };
    }
    case 'chorus': {
      const input = ctx.createGain();
      const output = ctx.createGain();
      const sides = [-1, 1].map((side, i) => {
        const d = ctx.createDelay(0.06);
        const osc = lfo(v('rate') * (1 + i * 0.27));
        const depth = ctx.createGain();
        osc.connect(depth);
        depth.connect(d.delayTime);
        input.connect(d);
        const pan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
        if (pan) {
          d.connect(pan);
          pan.connect(output);
        } else d.connect(output);
        return { d, osc, depth, pan, side, i };
      });
      const set = (x: FxUnit, now: number) => {
        for (const s of sides) {
          const base = fxValue(x, 'delay') / 1000 + s.i * 0.004;
          smooth(s.d.delayTime, base, now);
          smooth(s.depth.gain, base * 0.35 * fxValue(x, 'depth'), now);
          smooth(s.osc.frequency, fxValue(x, 'rate') * (1 + s.i * 0.27), now);
          if (s.pan) smooth(s.pan.pan, s.side * fxValue(x, 'width'), now);
        }
      };
      set(u, 0);
      return { input, output, set };
    }
    case 'phaser': {
      const input = ctx.createGain();
      const n = [4, 8, 12][v('stages')] ?? 8;
      const stages = Array.from({ length: n }, () => {
        const f = ctx.createBiquadFilter();
        f.type = 'allpass';
        f.Q.value = 0.6;
        return f;
      });
      const osc = lfo(v('rate'));
      const depth = ctx.createGain();
      osc.connect(depth);
      const fb = ctx.createGain();
      input.connect(stages[0]!);
      for (let i = 0; i < n - 1; i++) stages[i]!.connect(stages[i + 1]!);
      for (const s of stages) depth.connect(s.detune);
      stages[n - 1]!.connect(fb);
      fb.connect(stages[0]!);
      const set = (x: FxUnit, now: number) => {
        for (const s of stages) smooth(s.frequency, fxValue(x, 'freq'), now);
        // Swept up to 2.5 octaves either way (cents on the all-pass filters).
        smooth(depth.gain, fxValue(x, 'depth') * 3000, now);
        smooth(osc.frequency, fxValue(x, 'rate'), now);
        smooth(fb.gain, fxValue(x, 'feedback'), now);
      };
      set(u, 0);
      return { input, output: stages[n - 1]!, set };
    }
    case 'flanger': {
      const input = ctx.createGain();
      const d = ctx.createDelay(0.05);
      const osc = lfo(v('rate'));
      const depth = ctx.createGain();
      const fb = ctx.createGain();
      osc.connect(depth);
      depth.connect(d.delayTime);
      input.connect(d);
      d.connect(fb);
      fb.connect(d);
      const set = (x: FxUnit, now: number) => {
        const base = fxValue(x, 'delay') / 1000;
        smooth(d.delayTime, base + 0.0002, now);
        smooth(depth.gain, base * 0.9 * fxValue(x, 'depth'), now);
        smooth(osc.frequency, fxValue(x, 'rate'), now);
        smooth(fb.gain, fxValue(x, 'feedback'), now);
      };
      set(u, 0);
      return { input, output: d, set };
    }
    case 'delay': {
      const input = ctx.createGain();
      const output = ctx.createGain();
      const thin = ctx.createBiquadFilter();
      thin.type = 'highpass';
      const left = ctx.createDelay(2);
      const right = ctx.createDelay(2);
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      const fb = ctx.createGain();
      const merger = ctx.createChannelMerger(2);
      input.connect(thin);
      const ping = v('pingpong') === 1;
      let toneR: BiquadFilterNode | null = null;
      let fbR: GainNode | null = null;
      if (ping) {
        // Ping-pong: the echo crosses sides each time it repeats.
        thin.connect(left);
        left.connect(right);
        right.connect(tone);
        tone.connect(fb);
        fb.connect(left);
        left.connect(merger, 0, 0);
        right.connect(merger, 0, 1);
      } else {
        const split = ctx.createChannelSplitter(2);
        thin.connect(split);
        split.connect(left, 0);
        split.connect(right, 1);
        fbR = ctx.createGain();
        left.connect(tone);
        tone.connect(fb);
        fb.connect(left);
        toneR = ctx.createBiquadFilter();
        toneR.type = 'lowpass';
        right.connect(toneR);
        toneR.connect(fbR);
        fbR.connect(right);
        left.connect(merger, 0, 0);
        right.connect(merger, 0, 1);
      }
      merger.connect(output);
      let cur = u;
      const time = (x: FxUnit) =>
        fxValue(x, 'sync') === 1 ? Math.min(1.9, (60 / synthTempo()) * (DELAY_BEATS[fxValue(x, 'beats')] ?? 0.75)) : fxValue(x, 'ms') / 1000;
      const set = (x: FxUnit, now: number) => {
        cur = x;
        const t = time(x);
        smooth(left.delayTime, t, now);
        smooth(right.delayTime, t, now);
        smooth(fb.gain, fxValue(x, 'feedback'), now);
        smooth(tone.frequency, fxValue(x, 'tone'), now);
        smooth(thin.frequency, fxValue(x, 'lowCut'), now);
        if (toneR) smooth(toneR.frequency, fxValue(x, 'tone'), now);
        if (fbR) smooth(fbR.gain, fxValue(x, 'feedback'), now);
      };
      set(u, 0);
      followTempo(ctx, () => set(cur, ctx.currentTime));
      return { input, output, set };
    }
    case 'reverb': {
      const input = ctx.createGain();
      const pre = ctx.createDelay(0.2);
      const lc = ctx.createBiquadFilter();
      lc.type = 'highpass';
      const conv = ctx.createConvolver();
      conv.normalize = false;
      conv.buffer = reverbImpulse(ctx, v('size'), v('damp'));
      input.connect(pre);
      pre.connect(lc);
      lc.connect(conv);
      const set = (x: FxUnit, now: number) => {
        smooth(pre.delayTime, fxValue(x, 'predelay') / 1000, now);
        smooth(lc.frequency, fxValue(x, 'lowCut'), now);
      };
      set(u, 0);
      return { input, output: conv, set };
    }
  }
}

/** A chain made on one context: its input, and how to change its settings in place. */
export interface Chain {
  input: AudioNode;
  key: string;
  /** Change the settings (same key); false when the chain has to be made again. */
  update(units: readonly FxUnit[]): boolean;
}

/**
 * The chain of `units` in front of `out`: each unit on its own dry/wet mix,
 * in order; units switched off are left out.
 */
export function buildChain(ctx: BaseAudioContext, units: readonly FxUnit[], out: AudioNode, lfo: LfoMaker): Chain {
  const input = ctx.createGain();
  let head: AudioNode = input;
  const made: { m: Made; dry: GainNode; wet: GainNode }[] = [];
  const on = units.filter((u) => u.on);
  for (const u of on) {
    const m = makeUnit(ctx, u, lfo);
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    const sum = ctx.createGain();
    const mix = Math.max(0, Math.min(1, u.mix));
    dry.gain.value = 1 - mix;
    wet.gain.value = mix;
    head.connect(dry);
    head.connect(m.input);
    m.output.connect(wet);
    dry.connect(sum);
    wet.connect(sum);
    head = sum;
    made.push({ m, dry, wet });
  }
  head.connect(out);
  const key = chainKey(units);
  return {
    input,
    key,
    update(next) {
      if (chainKey(next) !== key) return false;
      const now = ctx.currentTime;
      next
        .filter((u) => u.on)
        .forEach((u, i) => {
          const x = made[i];
          if (!x) return;
          const mix = Math.max(0, Math.min(1, u.mix));
          smooth(x.dry.gain, 1 - mix, now);
          smooth(x.wet.gain, mix, now);
          x.m.set(u, now);
        });
      return true;
    },
  };
}

// ---- Live changes (the Sound Designer) ----------------------------------------------------

/** Chains made for each sound id (dropped when their context closes). */
const live = new Map<string, Set<{ ctx: BaseAudioContext; chain: Chain }>>();

/** Keep a chain made for sound `id`, so knob changes reach it (live contexts only). */
export function registerChain(ctx: BaseAudioContext, id: string, chain: Chain) {
  if (!('baseLatency' in ctx)) return;
  let s = live.get(id);
  if (!s) live.set(id, (s = new Set()));
  s.add({ ctx, chain });
}

/** Change the chains of sound `id` already made; returns how many took the change in place. */
export function applyChainLive(id: string, units: readonly FxUnit[]): number {
  const s = live.get(id);
  if (!s) return 0;
  let n = 0;
  for (const c of [...s]) {
    if ((c.ctx as AudioContext).state === 'closed') {
      s.delete(c);
      continue;
    }
    if (c.chain.update(units)) n++;
  }
  return n;
}

// ---- Listening to a sound's output (the Sound Designer's meters) ---------------------------

const taps = new Map<string, (ctx: BaseAudioContext, node: AudioNode) => void>();

/** A chain for sound `id` was made: its output is `node` (the listener, if any, connects its meters there). */
export function tapChain(ctx: BaseAudioContext, id: string, node: AudioNode) {
  taps.get(id)?.(ctx, node);
}

/** Listen for the chains made for sound `id` (one listener per id); returns how to stop. */
export function onChainTap(id: string, fn: (ctx: BaseAudioContext, node: AudioNode) => void): () => void {
  taps.set(id, fn);
  return () => {
    if (taps.get(id) === fn) taps.delete(id);
  };
}
