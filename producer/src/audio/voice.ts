// Building blocks of the sound bank. A Voice collects the Web Audio nodes of
// one note, so the engine can release it, steal it and disconnect it when it
// has finished. Also here: envelopes that can be released at any moment
// without a click, and the buffers that are made once and kept (noise, plucked
// strings, the reverb's impulse) and wave shapes.
//
// Everything works in an OfflineAudioContext too (used to render WAV files).

/** Frequency of MIDI note `p` (A4 = 69 = 440 Hz). */
export function mtof(p: number): number {
  return 440 * Math.pow(2, (p - 69) / 12);
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** A small seeded random number generator (the same sound every render). */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Attack, decay and release in seconds; sustain as a share of the peak. */
export interface Adsr {
  a: number;
  d: number;
  s: number;
  r: number;
}

/**
 * An envelope on one AudioParam: from `base` up to `peak`, down to `sustain`,
 * and back to `base` when released. It knows its own curve, so a release at
 * any moment starts from the exact value the param has then (no jump, no
 * click), and it never needs cancelAndHoldAtTime (which Firefox lacks).
 *
 * Short attacks (20 ms or less) are straight ramps and finish before a release
 * starts; longer ones are curves (setTargetAtTime) that a release can cut into.
 */
export class Env {
  private readonly linear: boolean;
  private readonly tA: number;
  private readonly tauA: number;
  private readonly target: number;
  private readonly tauD: number;
  private relAt = Infinity;
  private relFrom = 0;
  private relTau = 0;

  constructor(
    private readonly param: AudioParam,
    private readonly t0: number,
    private readonly base: number,
    private readonly peak: number,
    private readonly sustain: number,
    a: number,
    d: number,
    private readonly r: number,
  ) {
    this.linear = a <= 0.02;
    this.tA = t0 + Math.max(a, 0.001);
    this.tauA = Math.max(a, 0.001) / 3;
    // Aim past the peak so the curve reaches the peak right at the end of the attack.
    this.target = base + (peak - base) / (1 - Math.exp(-3));
    this.tauD = Math.max(d, 0.001) / 3;
    param.setValueAtTime(base, t0);
    if (this.linear) param.linearRampToValueAtTime(peak, this.tA);
    else param.setTargetAtTime(this.target, t0, this.tauA);
    param.setTargetAtTime(sustain, this.tA, this.tauD);
  }

  /** When the envelope has died away by itself (sounds with no sustain). */
  get decayEnd(): number {
    return this.tA + this.tauD * 7;
  }

  /** The earliest moment a release may start. */
  get minRelease(): number {
    return this.linear ? this.tA + 0.0005 : this.t0 + 0.001;
  }

  /** The value of the param at time `t` (before any release). */
  private held(t: number): number {
    if (t <= this.t0) return this.base;
    if (t < this.tA) {
      if (this.linear) return this.base + ((this.peak - this.base) * (t - this.t0)) / (this.tA - this.t0);
      return this.target + (this.base - this.target) * Math.exp(-(t - this.t0) / this.tauA);
    }
    return this.sustain + (this.peak - this.sustain) * Math.exp(-(t - this.tA) / this.tauD);
  }

  valueAt(t: number): number {
    if (t < this.relAt) return this.held(t);
    return this.base + (this.relFrom - this.base) * Math.exp(-(t - this.relAt) / this.relTau);
  }

  /**
   * Start the release at `t` (or the earliest allowed moment) and return the
   * time it is silent. Releasing again earlier moves the release; later is ignored.
   */
  release(t: number, r = this.r): number {
    const at = Math.max(t, this.minRelease);
    if (at >= this.relAt) return this.relAt + this.relTau * 7;
    const v = this.held(at);
    this.param.cancelScheduledValues(at);
    this.param.setValueAtTime(v, at);
    this.relAt = at;
    this.relFrom = v;
    this.relTau = Math.max(r, 0.005) / 5;
    this.param.setTargetAtTime(this.base, at, this.relTau);
    return at + this.relTau * 7;
  }
}

// ---- Cached buffers and shapes --------------------------------------------

/** AudioBuffers are not tied to one context, so they are kept by sample rate. */
const noiseCache = new Map<number, AudioBuffer>();

/** Two seconds of white noise (looped for longer sounds). */
export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ctx.sampleRate);
  if (!b) {
    const len = Math.floor(ctx.sampleRate * 2);
    b = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = b.getChannelData(0);
    const r = rng(1234);
    for (let i = 0; i < len; i++) d[i] = r() * 2 - 1;
    noiseCache.set(ctx.sampleRate, b);
  }
  return b;
}

const impulseCache = new Map<number, AudioBuffer>();

/**
 * The shared reverb's impulse: stereo noise dying away over about 2.2 s
 * (−60 dB), getting darker as it goes, as a real room does.
 */
export function impulseBuffer(ctx: BaseAudioContext, seconds = 2.2): AudioBuffer {
  const key = ctx.sampleRate * 10 + seconds;
  let b = impulseCache.get(key);
  if (!b) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * (seconds + 0.3));
    b = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      const r = rng(77 + ch * 991);
      let lp = 0;
      const pre = Math.floor(sr * 0.012);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        // The damping filter closes over time: bright at first, dull at the end.
        const k = clamp(0.85 - t * 0.32, 0.12, 0.95);
        lp += k * (r() * 2 - 1 - lp);
        const fadeIn = i < pre ? i / pre : 1;
        d[i] = lp * Math.exp((-6.9 * t) / seconds) * fadeIn;
      }
    }
    impulseCache.set(key, b);
  }
  return b;
}

const curveCache = new Map<number, Float32Array<ArrayBuffer>>();

/** A soft-clipping (tanh) shape; `amount` 0–1 from warm to hard. */
export function driveCurve(amount: number): Float32Array<ArrayBuffer> {
  const key = Math.round(clamp(amount, 0, 1) * 100);
  let c = curveCache.get(key);
  if (!c) {
    const k = 1 + key * 0.12;
    const n = 1024;
    c = new Float32Array(n);
    const norm = Math.tanh(k);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(k * x) / norm;
    }
    curveCache.set(key, c);
  }
  return c;
}

/** Periodic waves belong to one context, so they are kept per context. */
const waveCache = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();

/** A wave made of harmonics: `amps[n]` is the strength of harmonic n (amps[0] unused). */
export function harmonicWave(ctx: BaseAudioContext, key: string, amps: number[], cosine = false): PeriodicWave {
  let m = waveCache.get(ctx);
  if (!m) {
    m = new Map();
    waveCache.set(ctx, m);
  }
  let w = m.get(key);
  if (!w) {
    const n = Math.max(2, amps.length);
    const real = new Float32Array(n);
    const imag = new Float32Array(n);
    for (let i = 1; i < amps.length; i++) {
      if (cosine) real[i] = amps[i] ?? 0;
      else imag[i] = amps[i] ?? 0;
    }
    w = ctx.createPeriodicWave(real, imag);
    m.set(key, w);
  }
  return w;
}

/** A pulse wave of the given duty cycle (0.5 is a square). */
export function pulseWave(ctx: BaseAudioContext, duty: number): PeriodicWave {
  const amps = [0];
  for (let n = 1; n <= 48; n++) amps.push(((2 / (n * Math.PI)) * Math.sin(n * Math.PI * duty)) / (1 + n * 0.01));
  return harmonicWave(ctx, `pulse${duty}`, amps, true);
}

// ---- Plucked strings (Karplus-Strong) ------------------------------------

export interface PluckSpec {
  /** A name for the cache. */
  kind: string;
  /** Seconds to die away (−60 dB) at 110 Hz; higher notes are shorter. */
  decay: number;
  /** Loop filter, 0 (bright, rings) to 0.5 (dark, as a nylon string). */
  damp: number;
  /** Brightness of the pick or finger, 0–1. */
  bright: number;
  /** Where the string is plucked, as a share of its length (0.1 near the bridge). */
  pick: number;
  /** Longest buffer in seconds. */
  max?: number;
}

const pluckCache = new Map<string, AudioBuffer>();
const PLUCK_CACHE_SIZE = 240;

/**
 * A plucked string at `pitch`, made once with the Karplus-Strong method (a
 * burst of noise going round a tuned delay line that loses its highs each
 * time) and kept. The delay is tuned to a fraction of a sample with an
 * all-pass filter, so every note is in tune.
 */
export function pluckBuffer(ctx: BaseAudioContext, spec: PluckSpec, pitch: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const p = Math.round(clamp(pitch, 12, 120));
  const key = `${sr}|${spec.kind}|${p}`;
  const hit = pluckCache.get(key);
  if (hit) {
    // Keep the most used at the back of the queue.
    pluckCache.delete(key);
    pluckCache.set(key, hit);
    return hit;
  }
  const f = mtof(p);
  const t60 = clamp(spec.decay * Math.pow(110 / f, 0.55), 0.12, 8);
  const seconds = Math.min(t60 * 1.05, spec.max ?? 5);
  const len = Math.max(64, Math.floor(sr * seconds));
  const out = new Float32Array(len);

  const s = clamp(spec.damp, 0.02, 0.5);
  const delay = sr / f - s;
  let n = Math.floor(delay);
  let frac = delay - n;
  if (frac < 0.1) {
    n -= 1;
    frac += 1;
  }
  n = Math.max(2, n);
  const c = (1 - frac) / (1 + frac);
  const g = Math.pow(0.001, 1 / (f * t60));

  // The excitation: noise, softened for a soft pick, with the notch of the pick position.
  const line = new Float32Array(n);
  const r = rng(p * 7919 + spec.kind.length * 31);
  let lp = 0;
  const k = 0.08 + 0.92 * clamp(spec.bright, 0, 1);
  for (let i = 0; i < n; i++) {
    lp += k * (r() * 2 - 1 - lp);
    line[i] = lp;
  }
  const off = Math.max(1, Math.round(clamp(spec.pick, 0, 0.5) * n));
  const ex = new Float32Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    ex[i] = (line[i] ?? 0) - (line[(i + off) % n] ?? 0);
    mean += ex[i] ?? 0;
  }
  mean /= n;
  for (let i = 0; i < n; i++) line[i] = (ex[i] ?? 0) - mean;

  let idx = 0;
  let prev = 0;
  let apX = 0;
  let apY = 0;
  let peak = 1e-9;
  for (let i = 0; i < len; i++) {
    const cur = line[idx] ?? 0;
    out[i] = cur;
    const a = Math.abs(cur);
    if (a > peak) peak = a;
    const lo = (1 - s) * cur + s * prev;
    prev = cur;
    const ap = c * lo + apX - c * apY;
    apX = lo;
    apY = ap;
    line[idx] = ap * g;
    idx = idx + 1 === n ? 0 : idx + 1;
  }
  // Even out the level and fade the last few milliseconds.
  const scale = 0.9 / peak;
  const fade = Math.min(len, Math.floor(sr * 0.01));
  for (let i = 0; i < len; i++) {
    const tail = len - i <= fade ? (len - i) / fade : 1;
    out[i] = (out[i] ?? 0) * scale * tail;
  }
  const b = ctx.createBuffer(1, len, sr);
  b.getChannelData(0).set(out);
  pluckCache.set(key, b);
  if (pluckCache.size > PLUCK_CACHE_SIZE) {
    const first = pluckCache.keys().next().value;
    if (first !== undefined) pluckCache.delete(first);
  }
  return b;
}

// ---- A voice: the nodes of one note ---------------------------------------

export type Source = AudioScheduledSourceNode;

export class Voice {
  readonly nodes: AudioNode[] = [];
  readonly sources: Source[] = [];
  private readonly envs: Env[] = [];
  /** Drums: the hit ends by itself here and ignores note-off. */
  oneShotEnd: number | undefined;
  /** A sound that dies away (piano, pluck) is silent by here even with the key held. */
  naturalEnd: number | undefined;
  private stoppedAt = Infinity;
  private ended = 0;
  private done: (() => void) | null = null;

  constructor(
    readonly ctx: BaseAudioContext,
    /** Where the voice's sound goes (the engine's gain for this note). */
    readonly out: AudioNode,
    /** When the note starts. */
    readonly t: number,
    /** The note's length when it is known (scheduled playback). */
    readonly duration?: number,
  ) {}

  private keep<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }

  /** Keep a source that has been started, to stop and clean up with the voice. */
  private source<T extends Source>(s: T): T {
    this.keep(s);
    this.sources.push(s);
    s.onended = () => {
      this.ended++;
      if (this.ended >= this.sources.length) this.finish();
    };
    return s;
  }

  gain(value: number): GainNode {
    const g = this.keep(this.ctx.createGain());
    g.gain.value = value;
    return g;
  }

  filter(type: BiquadFilterType, freq: number, q = Math.SQRT1_2): BiquadFilterNode {
    const f = this.keep(this.ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = clamp(freq, 10, this.ctx.sampleRate * 0.45);
    f.Q.value = q;
    return f;
  }

  osc(type: OscillatorType, freq: number, cents = 0, start = this.t): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    if (cents) o.detune.value = cents;
    o.start(start);
    return this.source(o);
  }

  wave(wave: PeriodicWave, freq: number, cents = 0, start = this.t): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.setPeriodicWave(wave);
    o.frequency.value = freq;
    if (cents) o.detune.value = cents;
    o.start(start);
    return this.source(o);
  }

  /** Looping white noise, starting at a random point. */
  noise(start = this.t): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = noiseBuffer(this.ctx);
    s.loop = true;
    s.start(start, (start * 7.919 + this.nodes.length * 0.137) % 1.5);
    return this.source(s);
  }

  buffer(buf: AudioBuffer, rate = 1, start = this.t): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    if (rate !== 1) s.playbackRate.value = rate;
    s.start(start);
    return this.source(s);
  }

  shaper(amount: number): WaveShaperNode {
    const w = this.keep(this.ctx.createWaveShaper());
    w.curve = driveCurve(amount);
    w.oversample = '2x';
    return w;
  }

  /** A stereo panner, or null where the context has none. */
  panner(pan: number): StereoPannerNode | null {
    if (typeof this.ctx.createStereoPanner !== 'function') return null;
    const p = this.keep(this.ctx.createStereoPanner());
    p.pan.value = clamp(pan, -1, 1);
    return p;
  }

  /** Connect a → b → c …, skipping nulls; returns the last node. */
  chain(...nodes: (AudioNode | null)[]): AudioNode {
    let prev: AudioNode | null = null;
    for (const n of nodes) {
      if (!n) continue;
      if (prev) prev.connect(n);
      prev = n;
    }
    if (!prev) throw new Error('empty chain');
    return prev;
  }

  /** A gain shaped by an ADSR; released on note-off. */
  amp(env: Adsr, peak = 1): GainNode {
    const g = this.gain(0);
    const e = new Env(g.gain, this.t, 0, peak, peak * env.s, env.a, env.d, env.r);
    this.envs.push(e);
    if (env.s === 0) this.naturalEnd = Math.max(this.naturalEnd ?? 0, e.decayEnd);
    return g;
  }

  /** An envelope that is not released (filter, pitch, modulation depth): from → peak → sustain. */
  sweep(param: AudioParam, from: number, peak: number, a: number, d: number, sustain: number, at = this.t) {
    param.setValueAtTime(from, at);
    if (from > 0 && peak > 0) param.exponentialRampToValueAtTime(peak, at + Math.max(a, 0.001));
    else param.linearRampToValueAtTime(peak, at + Math.max(a, 0.001));
    param.setTargetAtTime(sustain, at + Math.max(a, 0.001), Math.max(d, 0.001) / 3);
  }

  /** A slow wobble (vibrato, tremolo, filter sweep) added to `targets`, fading in after `delay`. */
  lfo(rate: number, depth: number, targets: AudioParam[], delay = 0, type: OscillatorType = 'sine'): OscillatorNode {
    const o = this.osc(type, rate);
    const g = this.gain(delay > 0 ? 0 : depth);
    if (delay > 0) {
      g.gain.setValueAtTime(0, this.t + delay);
      g.gain.linearRampToValueAtTime(depth, this.t + delay + 0.6);
    }
    o.connect(g);
    for (const p of targets) g.connect(p);
    return o;
  }

  /** The earliest moment a release can start (very short attacks finish first). */
  get minRelease(): number {
    let m = this.t + 0.002;
    for (const e of this.envs) m = Math.max(m, e.minRelease);
    return m;
  }

  /** Start the release at `t`; returns when the voice is silent. */
  release(t: number): number {
    let end = t + 0.02;
    for (const e of this.envs) end = Math.max(end, e.release(t));
    return end;
  }

  /** Stop every source at `t` (moving an earlier stop is ignored). */
  stopAt(t: number) {
    if (t >= this.stoppedAt) return;
    this.stoppedAt = t;
    for (const s of this.sources) {
      try {
        s.stop(Math.max(t, this.t));
      } catch {
        // A source that has already stopped.
      }
    }
  }

  get stopTime(): number {
    return this.stoppedAt;
  }

  /** Call `fn` once every source has ended. */
  onDone(fn: () => void) {
    this.done = fn;
    if (this.sources.length > 0 && this.ended >= this.sources.length) this.finish();
  }

  private finish() {
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    const fn = this.done;
    this.done = null;
    fn?.();
  }

  /** Disconnect everything now (a note that made no sound). */
  dispose() {
    this.stopAt(this.t);
    this.finish();
  }
}
