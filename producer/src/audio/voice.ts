// Building blocks of the sound engine. A Voice collects the Web Audio nodes of
// one note, so the engine can release it, steal it and disconnect it when it
// has finished. Also here: envelopes that can be released at any moment
// without a click, and the reverb's impulse (made once and kept).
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

// ---- The reverb's impulse ----------------------------------------------------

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
    /** Where the voice's sound goes (the engine's gain for this note; a synth swaps it for a moment to add a recorded layer). */
    public out: AudioNode,
    /** When the note starts. */
    readonly t: number,
    /** The note's length when it is known (scheduled playback). */
    readonly duration?: number,
  ) {}

  private keep<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }

  /** Keep a node made elsewhere (the synth, synth/play.ts), to disconnect with the voice. */
  node<T extends AudioNode>(n: T): T {
    return this.keep(n);
  }

  /** Keep a source made elsewhere that has been started, to stop and clean up with the voice. */
  track<T extends Source>(s: T): T {
    return this.source(s);
  }

  /** An ADSR on any parameter (from `base` up to `peak`, down to `sustain`), released with the voice. */
  envelope(param: AudioParam, base: number, peak: number, sustain: number, env: Adsr): Env {
    const e = new Env(param, this.t, base, peak, sustain, env.a, env.d, env.r);
    this.envs.push(e);
    return e;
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

  /** Play `buf` from `offset` seconds into it. */
  buffer(buf: AudioBuffer, rate = 1, start = this.t, offset = 0): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    if (rate !== 1) s.playbackRate.value = rate;
    s.start(start, offset);
    return this.source(s);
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
