// Mastering while playing: the chain of dsp.ts on the audio thread (an
// AudioWorklet made from that very function's text), last before the
// speakers, with the loudness meter on what comes out. The parts (the sound
// engine) and the song's audio tracks both play into `input`. Mastering off,
// the sound passes straight through and is only measured.
//
// Where the browser has no AudioWorklet, the sound goes straight through and
// `available` stays false (files are still mastered: app/files.ts).

import { Meter, type MeterReading } from '../channelFx';
import { masteringDsp, type ChainSettings } from './dsp';

/** What the audio thread reports about ten times a second. */
export interface LiveReading {
  /** LUFS; −Infinity until there is something to measure. */
  momentary: number;
  shortTerm: number;
  integrated: number;
  range: number;
  /** Highest true peak since the meter was reset (dBTP). */
  truePeak: number;
  /** Gain reduction lately (dB, 0 or below). */
  glue: number;
  limiter: number;
}

const WORKLET = `
const DSP = (${masteringDsp.toString()})();
class LumoraMaster extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chain = null;
    this.next = undefined;
    this.level = 1;
    this.fading = 0;
    this.meter = DSP.makeMeter(sampleRate, true);
    this.since = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'set') {
        if (m.fade) { this.next = m.settings; this.fading = -1; }
        else this.apply(m.settings);
      } else if (m.type === 'reset') this.meter.reset();
    };
  }
  apply(s) {
    if (!s) this.chain = null;
    else if (this.chain) this.chain.set(s);
    else this.chain = DSP.makeChain(sampleRate, s);
  }
  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || !out.length) return true;
    const L = out[0];
    const R = out[1] || out[0];
    const n = L.length;
    const inp = inputs[0];
    if (inp && inp.length) {
      L.set(inp[0]);
      R.set(inp[1] || inp[0]);
    } else {
      L.fill(0);
      R.fill(0);
    }
    if (this.chain) this.chain.process(L, R, n);
    if (this.fading !== 0) {
      // A switch (A/B, on/off): fade out about 3 ms, change, fade back in.
      const step = 1 / (0.003 * sampleRate);
      for (let i = 0; i < n; i++) {
        this.level += this.fading * step;
        if (this.level <= 0) {
          this.level = 0;
          if (this.next !== undefined) { this.apply(this.next); this.next = undefined; }
          this.fading = 1;
        } else if (this.level >= 1) {
          this.level = 1;
          this.fading = 0;
        }
        L[i] *= this.level;
        R[i] *= this.level;
      }
    }
    this.meter.add(L, R, n, 0);
    this.since += n;
    if (this.since >= sampleRate / 10) {
      this.since = 0;
      const r = this.meter.read();
      const gr = this.chain ? this.chain.takeReduction() : { glue: 0, limiter: 0 };
      this.port.postMessage({ momentary: r.momentary, shortTerm: r.shortTerm, integrated: r.integrated, range: r.range, truePeak: r.truePeak, glue: gr.glue, limiter: gr.limiter });
    }
    return true;
  }
}
registerProcessor('lumora-master', LumoraMaster);
`;

/** The worklet's text (exported for the test that runs it). */
export const MASTER_WORKLET = WORKLET;

export class LiveMaster {
  /** Everything heard goes in here. */
  readonly input: GainNode;
  /** After mastering: the mix's own level (turned down, or off, while comparing). */
  readonly output: GainNode;
  /** What is heard: the mix, and the reference song while comparing (play/masterBus.ts). Measured for the Mix page's meter. */
  readonly monitor: GainNode;
  private node: AudioWorkletNode | null = null;
  private meterNode: Meter | null = null;
  private last: LiveReading | null = null;
  private settings: ChainSettings | null = null;
  /** True once mastering can run while playing. */
  available = false;
  /** Resolves once the audio thread is ready (false: this browser can't). */
  readonly ready: Promise<boolean>;

  constructor(private readonly ctx: AudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.monitor = ctx.createGain();
    this.input.connect(this.output);
    this.output.connect(this.monitor);
    this.monitor.connect(ctx.destination);
    this.ready = this.load();
  }

  private async load(): Promise<boolean> {
    const ctx = this.ctx;
    if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return false;
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(ctx, 'lumora-master', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
      });
      node.port.onmessage = (e: MessageEvent<LiveReading>) => {
        this.last = e.data;
      };
      if (this.settings) node.port.postMessage({ type: 'set', settings: this.settings, fade: false });
      this.input.disconnect();
      this.input.connect(node);
      node.connect(this.output);
      this.node = node;
      this.available = true;
      return true;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** Master with `s` from now on (null: straight through). `fade`: a short dip around the change, for switches. */
  set(s: ChainSettings | null, fade = false) {
    const same = JSON.stringify(s) === JSON.stringify(this.settings);
    if (same) return;
    const switching = !s !== !this.settings || fade;
    this.settings = s;
    this.node?.port.postMessage({ type: 'set', settings: s, fade: switching });
  }

  /** True while the mastering chain is in the path. */
  get active(): boolean {
    return this.available && !!this.settings;
  }

  /** Start the integrated loudness and the highest peak again. */
  resetMeter() {
    this.last = null;
    this.node?.port.postMessage({ type: 'reset' });
  }

  /** The loudness of what is heard (null: not measured in this browser, or nothing yet). */
  reading(): LiveReading | null {
    return this.available ? this.last : null;
  }

  /** The level of what is heard, for the Mix page's meter. */
  meter(): MeterReading | null {
    if (typeof this.ctx.createAnalyser !== 'function') return null;
    this.meterNode ??= new Meter(this.ctx, this.monitor);
    return this.meterNode.read();
  }

  /** The mix's level after mastering, in dB (−Infinity: off), smoothly. */
  setLevel(db: number) {
    const g = Number.isFinite(db) ? 10 ** (db / 20) : 0;
    this.output.gain.cancelScheduledValues(this.ctx.currentTime);
    this.output.gain.setTargetAtTime(g, this.ctx.currentTime, 0.01);
  }
}
