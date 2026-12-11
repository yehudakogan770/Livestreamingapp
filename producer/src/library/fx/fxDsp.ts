// The sound-making tools of the EDM FX library (fxCatalog.ts): noise, band-limited oscillators, a
// resonant filter that can sweep, envelopes, drive, a stereo reverb and delay, vowel (formant)
// filters, varispeed and reversing. Plain arithmetic on sample arrays at 44.1 kHz, the same in every
// browser and in the tests (no audio context is needed), and the same output for the same input:
// every random source is seeded.

export const SR = 44100;

/** Two channels of the same length (left, right). */
export type Stereo = [Float32Array, Float32Array];

/** A value along a sound: from its sample index (0 … n−1). */
export type Curve = (i: number) => number;

/** A small repeatable random source in [0, 1). */
export function rand(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const dbGain = (db: number) => Math.pow(10, db / 20);
export const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** From `a` to `b` on a log scale (frequencies, which are heard by ratio). */
export const expLerp = (a: number, b: number, t: number) => a * Math.pow(b / a, t);
export const samples = (seconds: number) => Math.max(1, Math.round(seconds * SR));

/** A shaped 0 → 1 ramp: `bend` > 1 starts slow and speeds up (a riser's feel), < 1 the other way. */
export function ramp(t: number, bend = 1): number {
  return Math.pow(clamp(t, 0, 1), bend);
}

// ---- Sources ------------------------------------------------------------------------------------------

export type NoiseColor = 'white' | 'pink' | 'brown';

/** Noise of `n` samples (pink: −3 dB an octave, brown: −6 dB), about ±1. */
export function noise(n: number, seed: number, color: NoiseColor = 'white'): Float32Array {
  const r = rand(seed);
  const out = new Float32Array(n);
  if (color === 'white') {
    for (let i = 0; i < n; i++) out[i] = r() * 2 - 1;
    return out;
  }
  if (color === 'pink') {
    // Paul Kellet's refined pink filter.
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < n; i++) {
      const w = r() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.18;
      b6 = w * 0.115926;
    }
    return out;
  }
  let last = 0;
  for (let i = 0; i < n; i++) {
    last = (last + 0.02 * (r() * 2 - 1)) / 1.02;
    out[i] = last * 3.5;
  }
  return out;
}

function polyBlep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

export type Wave = 'sine' | 'saw' | 'square' | 'triangle';

/**
 * `c` worked out once every `step` samples into an array (straight lines between): a curve that is
 * costly to work out (a pitch from a note, a vibrato) read many times, by every voice of a supersaw.
 */
export function table(c: Curve, n: number, step = 32): Float32Array {
  const out = new Float32Array(n);
  let a = c(0);
  for (let i = 0; i < n; i += step) {
    const j = Math.min(n - 1, i + step);
    const b = c(j);
    const len = j - i || 1;
    for (let k = i; k < Math.min(n, i + step); k++) out[k] = a + ((b - a) * (k - i)) / len;
    a = b;
  }
  return out;
}

type Hz = Curve | number | Float32Array;
function hzOf(hz: Hz): Curve {
  if (typeof hz === 'number') return () => hz;
  if (hz instanceof Float32Array) return (i) => hz[i]!;
  return hz;
}

/** An oscillator of `n` samples whose frequency (Hz) follows `hz`, band-limited (PolyBLEP). */
export function osc(n: number, hz: Hz, wave: Wave = 'saw', phase = 0, pw = 0.5): Float32Array {
  const out = new Float32Array(n);
  const f = hzOf(hz);
  let p = phase - Math.floor(phase);
  let tri = 0;
  for (let i = 0; i < n; i++) {
    const dt = clamp(f(i) / SR, 0, 0.49);
    let y: number;
    if (wave === 'sine') y = Math.sin(2 * Math.PI * p);
    else if (wave === 'saw') y = 2 * p - 1 - polyBlep(p, dt);
    else {
      let q = (p < pw ? 1 : -1) + polyBlep(p, dt);
      const p2 = (p + 1 - pw) % 1;
      q -= polyBlep(p2, dt);
      if (wave === 'square') y = q;
      else {
        // A triangle: the integrated square, leaking slowly so it never drifts.
        tri = tri * 0.9995 + q * 4 * dt;
        y = tri;
      }
    }
    out[i] = y;
    p += dt;
    if (p >= 1) p -= 1;
  }
  return out;
}

/** A supersaw: `voices` saws spread over ±`cents`, random phases, the middle one louder. */
export function supersaw(n: number, hz: Hz, seed: number, voices = 7, cents = 22): Float32Array {
  const r = rand(seed);
  const out = new Float32Array(n);
  const base = typeof hz === 'number' ? null : hz instanceof Float32Array ? hz : table(hz, n);
  const scaled = new Float32Array(n);
  for (let v = 0; v < voices; v++) {
    const spread = voices === 1 ? 0 : (v / (voices - 1)) * 2 - 1;
    // Wider at the edges, as the classic one is.
    const ratio = Math.pow(2, (Math.sign(spread) * Math.pow(Math.abs(spread), 1.4) * cents) / 1200);
    const gain = v === (voices - 1) / 2 ? 1 : 0.62;
    let o: Float32Array;
    if (base) {
      for (let i = 0; i < n; i++) scaled[i] = base[i]! * ratio;
      o = osc(n, scaled, 'saw', r());
    } else o = osc(n, (hz as number) * ratio, 'saw', r());
    for (let i = 0; i < n; i++) out[i]! += o[i]! * gain;
  }
  const norm = 1 / Math.sqrt(voices);
  for (let i = 0; i < n; i++) out[i]! *= norm;
  return out;
}

/** Two-operator FM: a sine carrier at `hz` modulated by a sine at `ratio`·hz with index `index`(i). */
export function fm(n: number, hz: Hz, ratio: number, index: Curve | number): Float32Array {
  const out = new Float32Array(n);
  const f = hzOf(hz);
  const ix = typeof index === 'number' ? () => index : index;
  let pc = 0;
  let pm = 0;
  for (let i = 0; i < n; i++) {
    const fc = f(i);
    out[i] = Math.sin(2 * Math.PI * pc + ix(i) * Math.sin(2 * Math.PI * pm));
    pc += fc / SR;
    pm += (fc * ratio) / SR;
    if (pc > 1) pc -= Math.floor(pc);
    if (pm > 1) pm -= Math.floor(pm);
  }
  return out;
}

/** The metallic partials of an analog cymbal: six square waves at inharmonic ratios. */
export function metal(n: number, base = 205.3, seed = 1): Float32Array {
  const ratios = [1, 1.4827, 1.8, 2.546, 2.63, 3.897];
  const r = rand(seed);
  const out = new Float32Array(n);
  for (const k of ratios) {
    const o = osc(n, base * k * (1 + (r() - 0.5) * 0.004), 'square', r());
    for (let i = 0; i < n; i++) out[i]! += o[i]! / 6;
  }
  return out;
}

// ---- Filters ------------------------------------------------------------------------------------------

export type FilterMode = 'lp' | 'hp' | 'bp' | 'notch';

/**
 * A resonant state-variable filter (Cytomic's trapezoidal one: stable under fast sweeps) over `x`,
 * its cutoff (Hz) following `hz` and its resonance `q` (0.5 … 20). The band-pass is normalized to
 * unity gain at its peak.
 */
export function filter(x: Float32Array, mode: FilterMode, hz: Curve | number, q: Curve | number = Math.SQRT1_2): Float32Array {
  const n = x.length;
  const out = new Float32Array(n);
  const f = typeof hz === 'number' ? () => hz : hz;
  const qq = typeof q === 'number' ? () => q : q;
  let ic1 = 0;
  let ic2 = 0;
  let a1 = 0;
  let a2 = 0;
  let a3 = 0;
  let k = 1;
  for (let i = 0; i < n; i++) {
    if ((i & 15) === 0) {
      const fc = clamp(f(i), 10, SR * 0.47);
      const g = Math.tan((Math.PI * fc) / SR);
      k = 1 / clamp(qq(i), 0.3, 40);
      a1 = 1 / (1 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;
    }
    const v0 = x[i]!;
    const v3 = v0 - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    out[i] = mode === 'lp' ? v2 : mode === 'hp' ? v0 - k * v1 - v2 : mode === 'bp' ? v1 * k : v0 - k * v1;
  }
  return out;
}

/** A gentle one-pole low-pass (a tone control: −6 dB an octave over `hz`). */
export function onePole(x: Float32Array, hz: number): Float32Array {
  const a = Math.exp((-2 * Math.PI * hz) / SR);
  const out = new Float32Array(x.length);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    y = (1 - a) * x[i]! + a * y;
    out[i] = y;
  }
  return out;
}

// ---- Shaping ------------------------------------------------------------------------------------------

/** Multiply `x` by `g`(i) in place. */
export function shape(x: Float32Array, g: Curve): Float32Array {
  for (let i = 0; i < x.length; i++) x[i]! *= g(i);
  return x;
}

/** An attack-decay envelope over `n` samples: up in `a` seconds, then down exponentially with time constant `d` seconds. */
export function adEnv(a: number, d: number): Curve {
  const na = Math.max(1, a * SR);
  const nd = Math.max(1, d * SR);
  return (i) => (i < na ? i / na : Math.exp(-(i - na) / nd));
}

/** Soft saturation: `amount` 0 (clean) … 10 (heavy), the level kept about the same. */
export function drive(x: Float32Array, amount: number): Float32Array {
  if (amount <= 0) return x;
  const k = 1 + amount;
  const norm = 1 / Math.tanh(k);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i]! * k) * norm;
  return x;
}

/** Wavefolding (a harsh, buzzy edge for zaps and growls). */
export function fold(x: Float32Array, amount: number): Float32Array {
  for (let i = 0; i < x.length; i++) {
    let v = x[i]! * (1 + amount);
    for (let t = 0; t < 4 && (v > 1 || v < -1); t++) v = v > 1 ? 2 - v : -2 - v;
    x[i] = v;
  }
  return x;
}

/** Crush to fewer bits and a lower rate (retro zaps). */
export function crush(x: Float32Array, bits: number, hold: number): Float32Array {
  const steps = Math.pow(2, bits - 1);
  let held = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % Math.max(1, Math.round(hold)) === 0) held = Math.round(x[i]! * steps) / steps;
    x[i] = held;
  }
  return x;
}

/** Add `b` × `gain` into `a` (in place, from sample `at`). */
export function mix(a: Float32Array, b: Float32Array, gain = 1, at = 0): Float32Array {
  const end = Math.min(a.length, at + b.length);
  for (let i = Math.max(0, at); i < end; i++) a[i]! += b[i - at]! * gain;
  return a;
}

export function reverse(x: Float32Array): Float32Array {
  return x.slice().reverse();
}

/** A copy of `x` `n` samples long (cut, or padded with silence). */
export function fit(x: Float32Array, n: number): Float32Array {
  if (x.length === n) return x;
  const out = new Float32Array(n);
  out.set(x.subarray(0, Math.min(n, x.length)));
  return out;
}

/** Short fades at both ends, so no sound starts or stops with a click. */
export function edges(x: Float32Array, inMs = 2, outMs = 8): Float32Array {
  const a = Math.min(x.length, Math.round((inMs / 1000) * SR));
  const b = Math.min(x.length, Math.round((outMs / 1000) * SR));
  for (let i = 0; i < a; i++) x[i]! *= i / a;
  for (let i = 0; i < b; i++) x[x.length - 1 - i]! *= i / b;
  return x;
}

/**
 * Play `x` at a changing speed `rate`(i) (1 = as it is, 0 = stopped): a tape or turntable slowing
 * down, or spinning up. Output `n` samples (silence once it runs past the end or stops).
 */
export function varispeed(x: Float32Array, rate: Curve, n: number, start = 0): Float32Array {
  const out = new Float32Array(n);
  let pos = start;
  for (let i = 0; i < n; i++) {
    const j = Math.floor(pos);
    if (j < 0 || j + 2 >= x.length) {
      pos += rate(i);
      continue;
    }
    const f = pos - j;
    // Cubic (Hermite) between the four samples around the read point.
    const y0 = x[Math.max(0, j - 1)]!;
    const y1 = x[j]!;
    const y2 = x[j + 1]!;
    const y3 = x[j + 2]!;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    out[i] = ((c3 * f + c2) * f + c1) * f + y1;
    pos += rate(i);
  }
  return out;
}

// ---- Stereo -------------------------------------------------------------------------------------------

/** A mono sound placed in stereo at `pan` (−1 … 1, equal power). */
export function pan(x: Float32Array, p: Curve | number = 0): Stereo {
  const l = new Float32Array(x.length);
  const r = new Float32Array(x.length);
  const f = typeof p === 'number' ? () => p : p;
  for (let i = 0; i < x.length; i++) {
    const a = ((clamp(f(i), -1, 1) + 1) * Math.PI) / 4;
    l[i] = x[i]! * Math.cos(a);
    r[i] = x[i]! * Math.sin(a);
  }
  return [l, r];
}

/** Two different noises or oscillators as left and right: wide, with nothing in common to cancel. */
export function wide(l: Float32Array, r: Float32Array, width = 1): Stereo {
  const L = new Float32Array(l.length);
  const R = new Float32Array(l.length);
  const a = 0.5 * (1 + width);
  const b = 0.5 * (1 - width);
  for (let i = 0; i < l.length; i++) {
    L[i] = l[i]! * a + r[i]! * b;
    R[i] = r[i]! * a + l[i]! * b;
  }
  return [L, R];
}

export function stereoMix(a: Stereo, b: Stereo, gain = 1, at = 0): Stereo {
  mix(a[0], b[0], gain, at);
  mix(a[1], b[1], gain, at);
  return a;
}

export function silence(n: number): Stereo {
  return [new Float32Array(n), new Float32Array(n)];
}

export interface ReverbOptions {
  /** Seconds for the tail to fall 60 dB. */
  decay: number;
  /** Room size 0.3 (small) … 2 (huge). */
  size?: number;
  /** High frequencies die faster: the damping's corner (Hz). */
  damp?: number;
  /** Wet level (0 … 1); the dry sound is kept as it is. */
  wet: number;
  predelay?: number;
  /** Only the reverb, no dry sound (for reversed tails). */
  wetOnly?: boolean;
}

const FDN_MS = [29.7, 37.1, 41.1, 43.7, 53.3, 59.9, 67.7, 73.1];
const DIFFUSE_MS = [4.77, 3.59, 12.73, 9.31];

/** A stereo reverb (eight delay lines in a feedback network, diffused input, damped tail). */
export function reverb(x: Stereo, o: ReverbOptions): Stereo {
  const n = x[0].length;
  const size = o.size ?? 1;
  const lens = FDN_MS.map((ms) => Math.max(8, Math.round((ms * size * SR) / 1000)));
  const lines = lens.map((l) => new Float32Array(l));
  const idx = lens.map(() => 0);
  const gains = lens.map((l) => Math.pow(10, (-3 * l) / (Math.max(0.05, o.decay) * SR)));
  const dampA = Math.exp((-2 * Math.PI * (o.damp ?? 6000)) / SR);
  const lp = lens.map(() => 0);
  // Input diffusion: four all-passes in a row.
  const ap = DIFFUSE_MS.map((ms) => new Float32Array(Math.max(4, Math.round((ms * SR) / 1000))));
  const api = ap.map(() => 0);
  const pre = Math.max(1, Math.round((o.predelay ?? 0.012) * SR));
  const preBuf = new Float32Array(pre);
  let prei = 0;
  const L = o.wetOnly ? new Float32Array(n) : x[0].slice();
  const R = o.wetOnly ? new Float32Array(n) : x[1].slice();
  const outs = new Float32Array(8);
  for (let i = 0; i < n; i++) {
    let s = (x[0][i]! + x[1][i]!) * 0.5;
    const delayed = preBuf[prei]!;
    preBuf[prei] = s;
    prei = (prei + 1) % pre;
    s = delayed;
    for (let a = 0; a < ap.length; a++) {
      const buf = ap[a]!;
      const j = api[a]!;
      const d = buf[j]!;
      const v = s + d * 0.6;
      buf[j] = v;
      s = d - v * 0.6;
      api[a] = (j + 1) % buf.length;
    }
    let sum = 0;
    for (let k = 0; k < 8; k++) {
      const o2 = lines[k]![idx[k]!]!;
      lp[k] = (1 - dampA) * o2 + dampA * lp[k]!;
      outs[k] = lp[k]!;
      sum += outs[k]!;
    }
    const h = sum * 0.25;
    for (let k = 0; k < 8; k++) {
      const line = lines[k]!;
      line[idx[k]!] = (outs[k]! - h) * gains[k]! + s * (k & 1 ? 0.5 : -0.5);
      idx[k] = (idx[k]! + 1) % line.length;
    }
    const wl = outs[0]! - outs[2]! + outs[4]! - outs[6]! + outs[1]! * 0.3;
    const wr = outs[1]! - outs[3]! + outs[5]! - outs[7]! + outs[0]! * 0.3;
    L[i]! += wl * o.wet * 0.5;
    R[i]! += wr * o.wet * 0.5;
  }
  return [L, R];
}

/** A stereo echo: `time` seconds, `feedback` 0 … 0.9, darker each repeat, ping-pong when asked. */
export function echo(x: Stereo, time: number, feedback: number, wet: number, pingPong = true, tone = 5000): Stereo {
  const n = x[0].length;
  const d = Math.max(1, Math.round(time * SR));
  const bl = new Float32Array(d);
  const br = new Float32Array(d);
  const a = Math.exp((-2 * Math.PI * tone) / SR);
  let zl = 0;
  let zr = 0;
  let j = 0;
  const L = x[0].slice();
  const R = x[1].slice();
  for (let i = 0; i < n; i++) {
    const ol = bl[j]!;
    const or = br[j]!;
    zl = (1 - a) * ol + a * zl;
    zr = (1 - a) * or + a * zr;
    if (pingPong) {
      bl[j] = (x[0][i]! + x[1][i]!) * 0.5 + zr * feedback;
      br[j] = zl * feedback;
    } else {
      bl[j] = x[0][i]! + zl * feedback;
      br[j] = x[1][i]! + zr * feedback;
    }
    L[i]! += ol * wet;
    R[i]! += or * wet;
    j = (j + 1) % d;
  }
  return [L, R];
}

// ---- Voices -------------------------------------------------------------------------------------------

export type Vowel = 'a' | 'e' | 'i' | 'o' | 'u';

/** Formants of a sung vowel (a light, high voice): frequency (Hz), level (dB), bandwidth (Hz). */
const VOWELS: Record<Vowel, [number, number, number][]> = {
  a: [
    [800, 0, 80],
    [1150, -6, 90],
    [2900, -32, 120],
    [3900, -20, 130],
    [4950, -50, 140],
  ],
  e: [
    [350, 0, 60],
    [2000, -20, 100],
    [2800, -15, 120],
    [3600, -40, 150],
    [4950, -56, 200],
  ],
  i: [
    [270, 0, 60],
    [2140, -12, 90],
    [2950, -26, 100],
    [3900, -26, 120],
    [4950, -44, 120],
  ],
  o: [
    [450, 0, 70],
    [800, -11, 80],
    [2830, -22, 100],
    [3800, -22, 130],
    [4950, -50, 135],
  ],
  u: [
    [325, 0, 50],
    [700, -16, 60],
    [2700, -35, 170],
    [3800, -40, 180],
    [4950, -60, 200],
  ],
};

/** The formants at a point between vowels (`at` 0 … 1 across `vowels`). */
function formantsAt(vowels: readonly Vowel[], at: number): [number, number, number][] {
  if (vowels.length === 1) return VOWELS[vowels[0]!];
  const x = clamp(at, 0, 1) * (vowels.length - 1);
  const i = Math.min(vowels.length - 2, Math.floor(x));
  const f = x - i;
  const a = VOWELS[vowels[i]!];
  const b = VOWELS[vowels[i + 1]!];
  return a.map(([fa, ga, ba], k) => [expLerp(fa, b[k]![0], f), lerp(ga, b[k]![1], f), lerp(ba, b[k]![2], f)]);
}

export interface VoiceOptions {
  /** The sung pitch (MIDI) along the sound. */
  pitch: Curve;
  /** The vowels it moves through, evenly, over its length. */
  vowels: readonly Vowel[];
  /** How far along the vowels it is at sample i (default: evenly). */
  vowelAt?: Curve;
  /** Breath in the voice (0 … 1). */
  breath?: number;
  /** Vibrato depth (semitones) and rate (Hz). */
  vibrato?: number;
  vibratoHz?: number;
  /** Formants moved up (a smaller, brighter voice) by this ratio. */
  formantShift?: number;
  seed: number;
}

/**
 * A sung vowel made from scratch: a glottal pulse (a band-limited saw tilted darker, with a little
 * jitter and vibrato, plus breath) through five formant resonators that glide between vowels.
 */
export function sing(n: number, o: VoiceOptions): Float32Array {
  const r = rand(o.seed);
  const vib = o.vibrato ?? 0.12;
  const vibHz = o.vibratoHz ?? 5.2;
  let jitter = 0;
  const src = osc(
    n,
    table((i) => {
      if ((i & 255) === 0) jitter = (r() - 0.5) * 0.06;
      // Vibrato comes in after the first 150 ms, as a singer's does.
      const v = vib * Math.min(1, i / (0.15 * SR)) * Math.sin((2 * Math.PI * vibHz * i) / SR);
      return midiHz(o.pitch(i) + v + jitter);
    }, n),
    'saw',
    r(),
  );
  const tilted = onePole(src, 900);
  const breathy = filter(noise(n, o.seed + 7, 'white'), 'bp', 3000, 0.7);
  const b = o.breath ?? 0.08;
  const exc = new Float32Array(n);
  for (let i = 0; i < n; i++) exc[i] = tilted[i]! * 3 + breathy[i]! * b;
  const shift = o.formantShift ?? 1;
  const at = o.vowelAt ?? ((i: number) => i / Math.max(1, n - 1));
  const out = new Float32Array(n);
  for (let k = 0; k < 5; k++) {
    const y = filter(
      exc,
      'bp',
      (i) => formantsAt(o.vowels, at(i))[k]![0] * shift,
      (i) => {
        const [f, , bw] = formantsAt(o.vowels, at(i))[k]!;
        return f / bw;
      },
    );
    const g = formantsAt(o.vowels, 0.5)[k]![1];
    // The formant levels follow the vowel along the way (sampled every 64 samples).
    let level = dbGain(g);
    for (let i = 0; i < n; i++) {
      if ((i & 63) === 0) level = dbGain(formantsAt(o.vowels, at(i))[k]![1]);
      out[i]! += y[i]! * level;
    }
  }
  return out;
}

// ---- Drum sounds for builds and impacts --------------------------------------------------------------

/** A synthesized snare: two tuned body tones that drop, and a bright noise tail. `tune` in semitones. */
export function snare(seed: number, tune = 0, snap = 1, tail = 0.16): Float32Array {
  const n = samples(tail + 0.12);
  const t = Math.pow(2, tune / 12);
  const body = osc(n, (i) => 185 * t * (1 + 0.6 * Math.exp(-i / (0.006 * SR))), 'sine');
  const body2 = osc(n, (i) => 330 * t * (1 + 0.4 * Math.exp(-i / (0.005 * SR))), 'sine');
  shape(body, adEnv(0.0008, 0.05));
  shape(body2, adEnv(0.0008, 0.03));
  let nz = filter(noise(n, seed), 'hp', 1400 * t, 0.8);
  nz = filter(nz, 'lp', 9500, 0.7);
  shape(nz, adEnv(0.0006, tail * 0.45));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = body[i]! * 0.55 + body2[i]! * 0.25 + nz[i]! * 0.85 * snap;
  return edges(drive(out, 1.2), 0.3, 10);
}

/** A synthesized clap: four quick noise bursts, then a short room-like tail. */
export function clap(seed: number, tone = 1200): Float32Array {
  const n = samples(0.35);
  const nz = filter(noise(n, seed), 'bp', tone, 1.4);
  const env = (i: number) => {
    const ms = (i / SR) * 1000;
    let g = 0;
    for (const at of [0, 9, 18, 28]) if (ms >= at) g = Math.max(g, Math.exp(-(ms - at) / 3.2));
    return g + (ms >= 28 ? 0.6 * Math.exp(-(ms - 28) / 70) : 0);
  };
  shape(nz, env);
  return edges(drive(nz, 1.5), 0.2, 10);
}

/** A kick: a sine that drops from `from` to `to` Hz, a click on top. */
export function kick(seed: number, from = 170, to = 48, decay = 0.38, click = 0.5): Float32Array {
  const n = samples(decay * 2.2);
  const body = osc(n, (i) => to + (from - to) * Math.exp(-i / (0.035 * SR)), 'sine');
  shape(body, adEnv(0.001, decay));
  const c = filter(noise(n, seed), 'hp', 3000, 0.7);
  shape(c, adEnv(0.0003, 0.004));
  for (let i = 0; i < n; i++) body[i] = body[i]! + c[i]! * click;
  return edges(drive(body, 1.6), 0.2, 15);
}

/** A closed hi-hat (metal and noise, very short). */
export function hat(seed: number, length = 0.05): Float32Array {
  const n = samples(length + 0.05);
  const m = metal(n, 330, seed);
  const nz = noise(n, seed + 3);
  for (let i = 0; i < n; i++) m[i] = m[i]! * 0.6 + nz[i]! * 0.5;
  const out = filter(filter(m, 'hp', 7000, 0.8), 'bp', 10000, 0.8);
  shape(out, adEnv(0.0004, length * 0.35));
  return edges(out, 0.2, 5);
}

// ---- Finishing ----------------------------------------------------------------------------------------

export function peak(x: Stereo): number {
  let p = 0;
  for (const ch of x) for (let i = 0; i < ch.length; i++) p = Math.max(p, Math.abs(ch[i]!));
  return p;
}

/** Scale so the loudest sample is at `db` dBFS (a soft clip catches anything over). */
export function normalize(x: Stereo, db = -1.5): Stereo {
  const p = peak(x);
  if (p <= 0) return x;
  const g = dbGain(db) / p;
  for (const ch of x) for (let i = 0; i < ch.length; i++) ch[i]! *= g;
  return x;
}

/** Make sure nothing is NaN or out of range, and the ends fade (the last thing done to every FX). */
export function finish(x: Stereo, db = -1.5): Stereo {
  for (const ch of x)
    for (let i = 0; i < ch.length; i++) {
      const v = ch[i]!;
      ch[i] = Number.isFinite(v) ? v : 0;
    }
  normalize(x, db);
  edges(x[0], 0.5, 12);
  edges(x[1], 0.5, 12);
  return x;
}
