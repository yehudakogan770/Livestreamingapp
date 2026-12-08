// Lumora Synth's wavetables: tables of single-cycle waves ("frames") that an
// oscillator sweeps through with its position knob, as in Serum or Vital.
// Every table is made here in code (nothing to download) as harmonic series,
// so the browser's oscillators play them band-limited (PeriodicWave drops
// every harmonic above half the sample rate for the note played) and the
// plain-TypeScript renderer builds the same tables (render.ts).
//
// A position between two frames is the two frames' series mixed (the same as
// crossfading the two waves). A warp bends the wave before it plays: hard sync,
// bend, pulse-width squeeze, mirror or bit crush are worked out on one cycle
// of the wave and turned back into a series (cut to HARMONICS, so still
// band-limited); FM from oscillator B is played live (play.ts).

import { fft } from './meter';
import type { Series } from './waves';
import { series as shapeSeries } from './waves';

/** Harmonics kept per frame: a full-range wave down to about 43 Hz at 44.1 kHz. */
export const WT_HARMONICS = 512;
/** Points in one cycle when a frame is worked out from its shape. */
const N = 2048;

export interface Wavetable {
  /** Stable id (kept in presets). */
  id: string;
  name: string;
  /** What kind of sound it is (for the browser). */
  kind: 'Basic' | 'Harmonic' | 'Vocal' | 'Digital' | 'FM' | 'Noise' | 'Spectral';
  frames: Series[];
}

/** Warp modes: how the wave is bent before it plays. */
export const WARPS = ['none', 'sync', 'bend+', 'bend-', 'pwm', 'mirror', 'crush', 'fm'] as const;
export type Warp = (typeof WARPS)[number];
export const WARP_NAMES: Record<Warp, string> = {
  none: 'Off',
  sync: 'Sync',
  'bend+': 'Bend +',
  'bend-': 'Bend -',
  pwm: 'PWM',
  mirror: 'Mirror',
  crush: 'Bit crush',
  fm: 'FM from next osc',
};

// ---- Building frames ---------------------------------------------------------------

function empty(): Series {
  return { real: new Float32Array(WT_HARMONICS + 1), imag: new Float32Array(WT_HARMONICS + 1) };
}

function fromFn(fn: (k: number) => [number, number], most = WT_HARMONICS): Series {
  const s = empty();
  for (let k = 1; k <= Math.min(most, WT_HARMONICS); k++) {
    const [re, im] = fn(k);
    s.real[k] = re;
    s.imag[k] = im;
  }
  return s;
}

/** One cycle of `s` at N points (all its harmonics). */
export function cycleOf(s: Series, n = N): Float64Array {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const most = Math.min(s.real.length - 1, n / 2 - 1);
  // x(t) = Σ a_k cos(2πkt) + b_k sin(2πkt): X_k = n/2 (a_k - i b_k), mirrored for negative k.
  for (let k = 1; k <= most; k++) {
    const a = s.real[k] ?? 0;
    const b = s.imag[k] ?? 0;
    re[k] = (a * n) / 2;
    im[k] = (-b * n) / 2;
    re[n - k] = (a * n) / 2;
    im[n - k] = (b * n) / 2;
  }
  // Inverse transform through the forward one: conj(fft(conj(X))) / n.
  for (let i = 0; i < n; i++) im[i] = -im[i]!;
  fft(re, im);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = re[i]! / n;
  return out;
}

/** The series of one cycle `x` (N points; DC dropped), cut to WT_HARMONICS. */
export function seriesOf(x: Float64Array): Series {
  const n = x.length;
  const re = Float64Array.from(x);
  const im = new Float64Array(n);
  fft(re, im);
  const s = empty();
  const most = Math.min(WT_HARMONICS, n / 2 - 1);
  for (let k = 1; k <= most; k++) {
    s.real[k] = (2 * re[k]!) / n;
    s.imag[k] = (-2 * im[k]!) / n;
  }
  return s;
}

function fromCycle(fn: (t: number) => number): Series {
  const x = new Float64Array(N);
  for (let i = 0; i < N; i++) x[i] = fn(i / N);
  return seriesOf(x);
}

/** Scaled so the wave's peak is 1 (every frame about as loud as a saw). */
function normalize(s: Series): Series {
  const c = cycleOf(s);
  let pk = 0;
  for (let i = 0; i < c.length; i++) pk = Math.max(pk, Math.abs(c[i]!));
  if (pk < 1e-9) return s;
  const g = 1 / pk;
  for (let k = 0; k < s.real.length; k++) {
    s.real[k]! *= g;
    s.imag[k]! *= g;
  }
  return s;
}

function mix(a: Series, b: Series, x: number): Series {
  const s = empty();
  for (let k = 1; k <= WT_HARMONICS; k++) {
    s.real[k] = (a.real[k] ?? 0) * (1 - x) + (b.real[k] ?? 0) * x;
    s.imag[k] = (a.imag[k] ?? 0) * (1 - x) + (b.imag[k] ?? 0) * x;
  }
  return s;
}

const frames = (count: number, fn: (x: number, i: number) => Series): Series[] =>
  Array.from({ length: count }, (_, i) => normalize(fn(count > 1 ? i / (count - 1) : 0, i)));

const saw = (k: number): number => ((2 / Math.PI) * (k % 2 ? 1 : -1)) / k;
const bump = (x: number, at: number, w: number) => Math.exp(-(((x - at) / w) ** 2));

/** Seeded random numbers (the same table every time). */
function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** A formant (vowel) frame: harmonic k of a note at `f0` Hz shaped by three resonances. */
function vowel(f0: number, fs: [number, number, number], bright = 0.15): Series {
  return fromFn((k) => {
    const f = k * f0;
    const amp = (1.0 * bump(f, fs[0], 110) + 0.7 * bump(f, fs[1], 150) + 0.35 * bump(f, fs[2], 220) + bright / k) * (f > 8000 ? 0 : 1);
    return [0, amp];
  });
}

const VOWELS: Record<string, [number, number, number]> = {
  a: [800, 1150, 2900],
  e: [400, 1700, 2600],
  i: [280, 2250, 2900],
  o: [450, 800, 2830],
  u: [325, 700, 2530],
};

function build(): Wavetable[] {
  const shapes = (['sine', 'triangle', 'saw', 'square', 'pulse25', 'pulse12'] as const).map((w) => {
    const src = shapeSeries(w);
    return fromFn((k) => [src.real[k] ?? 0, src.imag[k] ?? 0], src.imag.length - 1);
  });
  const t: Wavetable[] = [
    { id: 'basic', name: 'Basic Shapes', kind: 'Basic', frames: shapes.map((s) => normalize(s)) },
    { id: 'harmonics', name: 'Harmonic Stack', kind: 'Harmonic', frames: frames(8, (_x, i) => fromFn((k) => [0, k <= 2 ** i ? saw(k) : 0])) },
    { id: 'odd', name: 'Odd Stack', kind: 'Harmonic', frames: frames(8, (_x, i) => fromFn((k) => [0, k % 2 && k <= 2 ** (i + 1) - 1 ? 1 / k : 0])) },
    { id: 'sweep', name: 'Harmonic Sweep', kind: 'Harmonic', frames: frames(16, (x) => fromFn((k) => [0, (k === 1 ? 0.6 : 0) + bump(k, 2 + x * 30, 0.8)])) },
    { id: 'hollow', name: 'Hollow to Saw', kind: 'Basic', frames: frames(8, (x) => fromFn((k) => [0, (k % 2 ? 1 : -x) / k])) },
    { id: 'pwm', name: 'Pulse Width', kind: 'Basic', frames: frames(8, (x) => fromFn((k) => [(4 * Math.sin(Math.PI * k * (0.5 - x * 0.47))) / (Math.PI * k), 0])) },
    { id: 'vowels', name: 'Vowels A E I O U', kind: 'Vocal', frames: ['a', 'e', 'i', 'o', 'u'].map((v) => normalize(vowel(130, VOWELS[v]!))) },
    { id: 'choir', name: 'Choir', kind: 'Vocal', frames: ['u', 'o', 'a', 'e'].map((v) => normalize(vowel(220, VOWELS[v]!.map((f) => f * 1.15) as [number, number, number], 0.3))) },
    {
      id: 'growl',
      name: 'Growl',
      kind: 'Vocal',
      frames: frames(8, (x) => mix(vowel(65, VOWELS.o!, 0.4), vowel(65, VOWELS.a!, 0.4), x)).map((s, i) => normalize(mix(s, fromFn((k) => [0, k % 2 ? 1 / k : 0]), 0.15 + i * 0.03))),
    },
    { id: 'bits', name: 'Bit Steps', kind: 'Digital', frames: frames(8, (_x, i) => fromCycle((p) => { const q = 2 ** (8 - i); return Math.round((p < 0.5 ? 2 * p : 2 * p - 2) * q) / q; })) },
    { id: 'steps', name: 'Stepped Sine', kind: 'Digital', frames: frames(8, (_x, i) => fromCycle((p) => { const s = 2 ** (8 - i); return Math.sin(2 * Math.PI * ((Math.floor(p * s) + 0.5) / s)); })) },
    { id: 'digital', name: 'Digital Gaps', kind: 'Digital', frames: frames(8, (_x, i) => fromFn((k) => [0, k % (i + 2) === 0 ? 0 : saw(k) * (k % 2 ? 1 : 0.6)])) },
    { id: 'fm1', name: 'FM 1:1', kind: 'FM', frames: frames(8, (x) => fromCycle((p) => Math.sin(2 * Math.PI * p + x * 6 * Math.sin(2 * Math.PI * p)))) },
    { id: 'fm2', name: 'FM 2:1', kind: 'FM', frames: frames(8, (x) => fromCycle((p) => Math.sin(2 * Math.PI * p + x * 5 * Math.sin(4 * Math.PI * p)))) },
    { id: 'fm3', name: 'FM 3:1 Bright', kind: 'FM', frames: frames(8, (x) => fromCycle((p) => Math.sin(2 * Math.PI * p + x * 7 * Math.sin(6 * Math.PI * p)))) },
    { id: 'sync', name: 'Sync Sweep', kind: 'Spectral', frames: frames(8, (x) => fromCycle((p) => { const r = 1 + x * 7; const q = (p * r) % 1; return 2 * q - 1; })) },
    { id: 'pd', name: 'Phase Resonance', kind: 'Spectral', frames: frames(8, (x) => fromCycle((p) => Math.sin(2 * Math.PI * p * (1 + x * 11)) * (1 - p))) },
    { id: 'fold', name: 'Wave Folder', kind: 'Spectral', frames: frames(8, (x) => fromCycle((p) => Math.sin((1 + x * 7) * (Math.PI / 2) * Math.sin(2 * Math.PI * p)))) },
    { id: 'drive', name: 'Tube Drive', kind: 'Spectral', frames: frames(8, (x) => fromCycle((p) => Math.tanh((1 + x * 19) * Math.sin(2 * Math.PI * p)))) },
    { id: 'resonant', name: 'Resonant Saw', kind: 'Spectral', frames: frames(8, (x) => fromFn((k) => { const fc = 2 + x * 48; return [0, saw(k) * (1 / Math.sqrt(1 + (k / fc) ** 8) + 1.8 * bump(k, fc, fc * 0.12 + 0.6))]; })) },
    { id: 'comb', name: 'Spectral Comb', kind: 'Spectral', frames: frames(8, (x) => fromFn((k) => [0, saw(k) * Math.abs(Math.cos(Math.PI * k * (0.02 + x * 0.23)))])) },
    { id: 'organ', name: 'Drawbars', kind: 'Harmonic', frames: frames(8, (_x, i) => { const bars = [1, 2, 3, 4, 6, 8, 10, 12, 16].slice(0, i + 2); return fromFn((k) => [0, bars.includes(k) ? 0.6 / Math.sqrt(bars.indexOf(k) + 1) : 0]); }) },
    { id: 'bell', name: 'Bells', kind: 'Harmonic', frames: frames(8, (x) => fromFn((k) => { const set = [1, 2, 5, 9, 13, 19, 27, 37]; const j = set.indexOf(k); return [0, j < 0 ? 0 : (j === 0 ? 0.7 : 0.5 * bump(j, 1 + x * 6, 1.6))]; })) },
    { id: 'metal', name: 'Metallic', kind: 'Spectral', frames: frames(8, (x) => fromFn((k) => { const primes = [1, 2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47]; return [0, primes.includes(k) ? (k === 1 ? 0.5 : 0.6 * bump(k, 3 + x * 40, 8)) : 0]; })) },
    {
      id: 'grit',
      name: 'Noise Grit',
      kind: 'Noise',
      frames: frames(8, (x, i) => {
        const r = seeded(9001 + i * 31);
        return fromFn((k) => {
          const a = Math.pow(k, -(1.4 - x * 0.9)) * (0.4 + r());
          const ph = r() * 2 * Math.PI;
          return [a * Math.cos(ph), a * Math.sin(ph)];
        });
      }),
    },
    {
      id: 'air',
      name: 'Breath',
      kind: 'Noise',
      frames: frames(8, (x, i) => {
        const r = seeded(424242 + i * 7);
        return fromFn((k) => {
          const a = (k === 1 ? 1 - x * 0.7 : 0) + x * bump(k, 24, 18) * (0.2 + r()) * 0.4;
          const ph = r() * 2 * Math.PI;
          return [a * Math.cos(ph), a * Math.sin(ph)];
        });
      }),
    },
  ];
  return t;
}

let built: Wavetable[] | null = null;
let byId: Map<string, Wavetable> | null = null;

/** Every built-in table (made on first use: about 30 ms). */
export function wavetables(): Wavetable[] {
  if (!built) {
    built = build();
    byId = new Map(built.map((w) => [w.id, w]));
  }
  return built;
}

export function wavetable(id: string): Wavetable | undefined {
  wavetables();
  return byId!.get(id);
}

/** The tables' ids, in order, known without making them (preset files are checked against it). */
export const WAVETABLE_IDS = [
  'basic',
  'harmonics',
  'odd',
  'sweep',
  'hollow',
  'pwm',
  'vowels',
  'choir',
  'growl',
  'bits',
  'steps',
  'digital',
  'fm1',
  'fm2',
  'fm3',
  'sync',
  'pd',
  'fold',
  'drive',
  'resonant',
  'comb',
  'organ',
  'bell',
  'metal',
  'grit',
  'air',
] as const;

// ---- Positions, warps and phases ------------------------------------------------------

/** The frame mix at `pos` (0-1 across the table). */
export function framesAt(t: Wavetable, pos: number): Series {
  const f = Math.max(0, Math.min(1, pos)) * (t.frames.length - 1);
  const i = Math.min(t.frames.length - 2, Math.floor(f));
  if (t.frames.length === 1) return t.frames[0]!;
  const x = f - Math.max(0, i);
  if (x <= 1e-6) return t.frames[Math.max(0, i)]!;
  if (x >= 1 - 1e-6) return t.frames[i + 1]!;
  return mix(t.frames[Math.max(0, i)]!, t.frames[i + 1]!, x);
}

/** The phase (0-1) a warp reads the wave at, for phase `p` of the cycle. */
function warpPhase(w: Warp, amt: number, p: number): number {
  switch (w) {
    case 'sync':
      return (p * (1 + amt * 7)) % 1;
    case 'bend+': {
      const e = 1 + amt * 4;
      return p < 0.5 ? 0.5 * Math.pow(2 * p, e) : 1 - 0.5 * Math.pow(2 - 2 * p, e);
    }
    case 'bend-': {
      const e = 1 / (1 + amt * 4);
      return p < 0.5 ? 0.5 * Math.pow(2 * p, e) : 1 - 0.5 * Math.pow(2 - 2 * p, e);
    }
    case 'pwm': {
      const w2 = 1 - amt * 0.94;
      return p < w2 ? p / w2 : -1;
    }
    case 'mirror':
      return p < 0.5 ? 2 * p * (1 - amt * 0.5) + amt * p : 2 - 2 * p;
    default:
      return p;
  }
}

const warpCache = new Map<string, Series>();

/** `s` bent by `warp` (amount 0-1); FM is played live and leaves the wave as it is. */
export function warpSeries(s: Series, warp: Warp, amt: number): Series {
  if (warp === 'none' || warp === 'fm' || amt <= 0) return s;
  const c = cycleOf(s);
  const x = new Float64Array(N);
  if (warp === 'crush') {
    const levels = Math.max(2, Math.round(2 ** (1 + (1 - amt) * 7)));
    for (let i = 0; i < N; i++) x[i] = Math.round(c[i]! * levels) / levels;
  } else {
    for (let i = 0; i < N; i++) {
      const q = warpPhase(warp, amt, i / N);
      if (q < 0) {
        x[i] = 0;
        continue;
      }
      const at = q * N;
      const j = Math.floor(at) % N;
      const fr = at - Math.floor(at);
      x[i] = c[j]! + (c[(j + 1) % N]! - c[j]!) * fr;
    }
  }
  return seriesOf(x);
}

/** `s` turned by `phase` cycles (unison voices start out of step). */
export function rotate(s: Series, phase: number): Series {
  if (phase === 0) return s;
  const real = new Float32Array(s.real.length);
  const imag = new Float32Array(s.imag.length);
  for (let k = 1; k < real.length; k++) {
    const a = 2 * Math.PI * k * phase;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    real[k] = (s.real[k] ?? 0) * c + (s.imag[k] ?? 0) * sn;
    imag[k] = (s.imag[k] ?? 0) * c - (s.real[k] ?? 0) * sn;
  }
  return { real, imag };
}

/** Positions are kept to 1/256 of the table (more than the ear can tell), warp amounts to 1/100. */
export const quantPos = (p: number) => Math.round(Math.max(0, Math.min(1, p)) * 256) / 256;
const quantAmt = (a: number) => Math.round(Math.max(0, Math.min(1, a)) * 100) / 100;

/**
 * The series an oscillator plays: table `id` at `pos`, bent by `warp`, turned
 * by `phase`. Undefined for an unknown table. Cached.
 */
export function tableSeries(id: string, pos: number, warp: Warp = 'none', amt = 0, phase = 0): Series | undefined {
  const t = wavetable(id);
  if (!t) return undefined;
  const p = quantPos(pos);
  const a = warp === 'none' || warp === 'fm' ? 0 : quantAmt(amt);
  const key = `${id}@${p}|${a ? warp : 'none'}:${a}|${phase}`;
  let s = warpCache.get(key);
  if (!s) {
    if (phase !== 0) s = rotate(tableSeries(id, p, warp, a, 0)!, phase);
    else s = warpSeries(framesAt(t, p), warp, a);
    if (warpCache.size > 4000) warpCache.clear();
    warpCache.set(key, s);
  }
  return s;
}

/** One cycle of what an oscillator plays (`n` points, for drawing). */
export function tableCycle(id: string, pos: number, warp: Warp = 'none', amt = 0, n = 256): Float32Array {
  const s = tableSeries(id, pos, warp, amt);
  const out = new Float32Array(n);
  if (!s) return out;
  const c = cycleOf(s);
  for (let i = 0; i < n; i++) out[i] = c[Math.floor((i / n) * N)]!;
  return out;
}

/**
 * The frames an oscillator crossfades when its position moves while a note
 * plays: at most `most` of the table's frames, spread evenly (positions 0-1).
 */
export function movingFrames(id: string, most: number): number[] {
  const t = wavetable(id);
  if (!t) return [];
  const n = t.frames.length;
  const k = Math.max(2, Math.min(n, most));
  return Array.from({ length: k }, (_, i) => (n === 1 ? 0 : Math.round((i / (k - 1)) * (n - 1)) / (n - 1)));
}

/**
 * The weight of frame `j` of `positions` at position `pos` (a tent: 1 at its
 * own position, 0 at its neighbors'); the weights at any position add up to 1.
 */
export function frameWeight(positions: readonly number[], j: number, pos: number): number {
  const p = Math.max(0, Math.min(1, pos));
  const at = positions[j]!;
  const before = j > 0 ? positions[j - 1]! : -Infinity;
  const after = j < positions.length - 1 ? positions[j + 1]! : Infinity;
  if (p === at) return 1;
  if (p < at) return p <= before ? 0 : before === -Infinity ? 1 : (p - before) / (at - before);
  return p >= after ? 0 : after === Infinity ? 1 : (after - p) / (after - at);
}
