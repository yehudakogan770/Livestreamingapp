// The performance effects on the master (Play live's and Make's FX pads):
// everything heard passes through here before mastering. Beat repeat, tape
// stop and gate run on the audio thread (audio/perfDsp.ts in an
// AudioWorklet, timed to the frame); the filter sweeps and the reverb and
// echo throws are Web Audio nodes ramped on the audio clock.
//
//   input → [repeat · tape · gate] → low-pass → high-pass → output
//                                              ├→ reverb send → reverb ─┤
//                                              └→ echo send → echo ─────┘
//
// At rest every part lets the sound through as it is (the filters wide
// open, the sends shut). Nothing here is saved: the pads are played.

import { perfDsp, type PerfMessage } from '../audio/perfDsp';

const WORKLET = `
const DSP = (${perfDsp.toString()})();
class LumoraPerf extends AudioWorkletProcessor {
  constructor() {
    super();
    this.p = DSP.makePerf(sampleRate);
    this.port.onmessage = (e) => this.p.set(e.data);
  }
  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || !out.length) return true;
    const L = out[0];
    const R = out[1] || out[0];
    const inp = inputs[0];
    if (inp && inp.length) {
      L.set(inp[0]);
      R.set(inp[1] || inp[0]);
    } else {
      L.fill(0);
      R.fill(0);
    }
    this.p.process(L, R, L.length, currentFrame);
    return true;
  }
}
registerProcessor('lumora-perf', LumoraPerf);
`;

/** Filter frequencies (Hz): the low-pass sweeps down to, the high-pass up to; at rest they let everything through. */
export const LOWPASS_TO = 280;
export const HIGHPASS_TO = 2400;
const HIGHPASS_REST = 10;
/** A Web Audio low- or high-pass Q (dB) with no peak, and the sweep's resonant peak. */
const FLAT_Q = -3.01;
const SWEEP_Q = 7;

/** The next time on the grid of `step` seconds counted from `origin`, at or after `now`. */
export function nextOnGrid(now: number, origin: number, step: number): number {
  if (!(step > 0)) return now;
  return origin + Math.ceil((now - origin) / step - 1e-9) * step;
}

/** A plain reverb's impulse: two channels of noise dying away over `seconds`. */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.round(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (rnd() * 2 - 1) * Math.pow(1 - i / len, 2.6) * (i < 64 ? i / 64 : 1);
  }
  return buf;
}

export class PerfFx {
  private ctx: AudioContext | null = null;
  input: GainNode | null = null;
  private node: AudioWorkletNode | null = null;
  private lp: BiquadFilterNode | null = null;
  private hp: BiquadFilterNode | null = null;
  private reverbSend: GainNode | null = null;
  private echoSend: GainNode | null = null;
  private echo: DelayNode | null = null;
  /** True once beat repeat, tape stop and gate can play (this browser has AudioWorklet). */
  canWorklet = false;
  private listeners = new Set<() => void>();

  /** Put the effects in front of `dest` on `ctx`; returns where the sound goes in. */
  attach(ctx: AudioContext, dest: AudioNode): AudioNode {
    if (this.ctx === ctx && this.input) return this.input;
    this.ctx = ctx;
    const input = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = ctx.sampleRate / 2;
    lp.Q.value = FLAT_Q;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = HIGHPASS_REST;
    hp.Q.value = FLAT_Q;
    const output = ctx.createGain();
    input.connect(lp);
    lp.connect(hp);
    hp.connect(output);
    output.connect(dest);
    // The reverb throw: a send into a long plain reverb.
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0;
    try {
      const verb = ctx.createConvolver();
      verb.buffer = impulse(ctx, 3.2);
      const wet = ctx.createGain();
      wet.gain.value = 0.7;
      hp.connect(reverbSend);
      reverbSend.connect(verb);
      verb.connect(wet);
      wet.connect(output);
    } catch {
      // No reverb here: the throw stays silent.
    }
    // The echo throw: a send into a tempo delay whose repeats get darker.
    const echoSend = ctx.createGain();
    echoSend.gain.value = 0;
    const echo = ctx.createDelay(4);
    echo.delayTime.value = 0.375;
    const fb = ctx.createGain();
    fb.gain.value = 0.48;
    const dark = ctx.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = 4200;
    const thin = ctx.createBiquadFilter();
    thin.type = 'highpass';
    thin.frequency.value = 220;
    const echoWet = ctx.createGain();
    echoWet.gain.value = 0.8;
    hp.connect(echoSend);
    echoSend.connect(echo);
    echo.connect(dark);
    dark.connect(thin);
    thin.connect(fb);
    fb.connect(echo);
    thin.connect(echoWet);
    echoWet.connect(output);
    Object.assign(this, { input, lp, hp, reverbSend, echoSend, echo });
    this.ready = this.load(ctx, input, lp);
    return input;
  }

  /** Resolves once the audio thread's effects are ready (false: this browser has none). */
  ready: Promise<boolean> = Promise.resolve(false);

  private async load(ctx: AudioContext, input: GainNode, lp: BiquadFilterNode): Promise<boolean> {
    if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return false;
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(ctx, 'lumora-perf', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
      });
      input.disconnect();
      input.connect(node);
      node.connect(lp);
      this.node = node;
      this.canWorklet = true;
      this.emit();
      return true;
    } catch {
      // This browser plays the filter and throw pads only.
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** True once the effects are in the sound's path (the audio has started). */
  get attached(): boolean {
    return !!this.input;
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 48000;
  }

  /** Send the audio thread an effect change. */
  send(m: PerfMessage) {
    this.node?.port.postMessage(m);
  }

  /** The low-pass (or high-pass) sweeps to its far end over `seconds` from `at`. */
  sweep(kind: 'lowpass' | 'highpass', at: number, seconds: number) {
    const f = kind === 'lowpass' ? this.lp : this.hp;
    const ctx = this.ctx;
    if (!f || !ctx) return;
    const now = Math.max(ctx.currentTime, at);
    const from = f.frequency.value;
    f.frequency.cancelScheduledValues(now);
    f.frequency.setValueAtTime(Math.max(HIGHPASS_REST, from), now);
    f.frequency.exponentialRampToValueAtTime(kind === 'lowpass' ? LOWPASS_TO : HIGHPASS_TO, now + Math.max(0.02, seconds));
    f.Q.cancelScheduledValues(now);
    f.Q.setTargetAtTime(SWEEP_Q, now, 0.05);
  }

  /** The filter back open, quickly (`seconds`). */
  open(kind: 'lowpass' | 'highpass', seconds = 0.25) {
    const f = kind === 'lowpass' ? this.lp : this.hp;
    const ctx = this.ctx;
    if (!f || !ctx) return;
    const now = ctx.currentTime;
    const rest = kind === 'lowpass' ? ctx.sampleRate / 2 : HIGHPASS_REST;
    f.frequency.cancelScheduledValues(now);
    f.frequency.setValueAtTime(Math.max(HIGHPASS_REST, f.frequency.value), now);
    f.frequency.exponentialRampToValueAtTime(rest, now + seconds);
    f.Q.cancelScheduledValues(now);
    f.Q.setTargetAtTime(FLAT_Q, now + seconds * 0.6, 0.04);
  }

  /** Open (1) or shut (0) a throw's send. */
  throwSend(kind: 'reverb' | 'echo', level: number, delaySeconds?: number) {
    const g = kind === 'reverb' ? this.reverbSend : this.echoSend;
    const ctx = this.ctx;
    if (!g || !ctx) return;
    const now = ctx.currentTime;
    if (kind === 'echo' && delaySeconds && this.echo) {
      this.echo.delayTime.cancelScheduledValues(now);
      this.echo.delayTime.setValueAtTime(Math.min(3.9, delaySeconds), now);
    }
    g.gain.cancelScheduledValues(now);
    g.gain.setTargetAtTime(level, now, level > 0 ? 0.008 : 0.03);
  }

  /** Everything back to rest at once (the throws' tails ring on). */
  reset() {
    this.send({ type: 'off' });
    this.open('lowpass', 0.05);
    this.open('highpass', 0.05);
    this.throwSend('reverb', 0);
    this.throwSend('echo', 0);
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit() {
    for (const l of this.listeners) l();
  }
}

/** The page's performance effects (the master bus puts them in front of mastering). */
export const perfFx = new PerfFx();
