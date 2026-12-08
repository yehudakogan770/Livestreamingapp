// Measuring rendered notes: loudness the way the sample tools level the bank
// (producer/tools/make-samples.py and make-edm.py: an ear-weighted RMS with
// little low bass and a lift above 1.7 kHz), a fingerprint of how a note
// sounds (to keep presets that sound alike out of the library), its pitch,
// and the faults that keep a preset out (silence, clipping, DC, harshness).

import type { Rendered } from './render';

/** In-place radix-2 FFT of (re, im); length a power of two. */
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    const wr = Math.cos(a);
    const wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const p = i + k;
        const q = p + len / 2;
        const tr = re[q]! * cr - im[q]! * ci;
        const ti = re[q]! * ci + im[q]! * cr;
        re[q] = re[p]! - tr;
        im[q] = im[p]! - ti;
        re[p] = re[p]! + tr;
        im[p] = im[p]! + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

function pow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/** Ear weighting of frequency `f` (power): the sample tools' curve. */
function weight(f: number): number {
  const hpw = f ** 4 / (f ** 4 + 60 ** 4);
  const sh = 1 + (10 ** (4 / 20) - 1) * (f * f) / (f * f + 1700 * 1700);
  return hpw * sh * sh;
}

/** Ear-weighted RMS of `m` (Hann window), as weighted_rms() in the sample tools. */
export function weightedRms(m: Float32Array | Float64Array, sr: number): number {
  const len = m.length;
  if (len < 64) return 0;
  const n = pow2(len);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < len; i++) re[i] = m[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1)));
  fft(re, im);
  let sum = 0;
  for (let k = 0; k <= n / 2; k++) sum += (re[k]! * re[k]! + im[k]! * im[k]!) * weight((k * sr) / n);
  return Math.sqrt((2 * sum) / (n * len * 0.375));
}

export function mono(r: Rendered, from = 0, to = r.left.length): Float32Array {
  const out = new Float32Array(Math.max(0, to - from));
  for (let i = from; i < to; i++) out[i - from] = (r.left[i]! + r.right[i]!) / 2;
  return out;
}

/**
 * How loud a note is, as the bank's files are leveled: a held sound over a
 * second of its sustain (from 0.5 s), a sound that dies away over its first
 * half second.
 */
export function noteLoudness(r: Rendered, sustained: boolean): number {
  const sr = r.sampleRate;
  if (sustained) return weightedRms(mono(r, Math.round(0.5 * sr), Math.min(r.left.length, Math.round(1.5 * sr))), sr);
  return weightedRms(mono(r, 0, Math.min(r.left.length, Math.round(0.5 * sr))), sr);
}

/**
 * How loud a short sound is (plucks, stabs, hits): the loudest 0.3 s, as the
 * sample tools measure drum hits (a half-second window would count the
 * silence after a short pluck and turn it up too far).
 */
export function hitLoudness(r: Rendered): number {
  const sr = r.sampleRate;
  const w = Math.round(0.3 * sr);
  const m = mono(r);
  let best = 0;
  for (let from = 0; from + w <= m.length || from === 0; from += Math.round(0.05 * sr)) {
    best = Math.max(best, weightedRms(m.subarray(from, Math.min(m.length, from + w)), sr));
    if (from + w >= m.length) break;
  }
  return best;
}

export function peak(r: Rendered): number {
  let p = 0;
  for (let i = 0; i < r.left.length; i++) p = Math.max(p, Math.abs(r.left[i]!), Math.abs(r.right[i]!));
  return p;
}

export function rms(x: Float32Array, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
}

export const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-12));

// ---- Fingerprint -----------------------------------------------------------------------

/** Bands of the fingerprint (third-octave-ish from 40 Hz to 16 kHz). */
const BANDS = Array.from({ length: 26 }, (_, i) => 40 * Math.pow(2, i / 3));

function bandLevels(m: Float32Array, sr: number): number[] {
  const n = 4096;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const len = Math.min(n, m.length);
  for (let i = 0; i < len; i++) re[i] = m[i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1)));
  fft(re, im);
  const out = new Array<number>(BANDS.length - 1).fill(0);
  for (let k = 1; k < n / 2; k++) {
    const f = (k * sr) / n;
    for (let b = 0; b < BANDS.length - 1; b++) {
      if (f >= BANDS[b]! && f < BANDS[b + 1]!) {
        out[b]! += re[k]! * re[k]! + im[k]! * im[k]!;
        break;
      }
    }
  }
  return out;
}

/**
 * How a note sounds, as numbers: its spectrum (normalized, in dB) at the
 * attack, in the middle and after the release, its loudness curve and its
 * width. Two presets whose fingerprints are close sound alike.
 */
export function fingerprint(r: Rendered, hold: number): number[] {
  const sr = r.sampleRate;
  const m = mono(r);
  const at = (s: number) => Math.min(Math.max(0, m.length - 4096), Math.round(s * sr));
  const slices = [0.02, Math.max(0.1, hold * 0.6), hold + 0.15].map((s) => m.subarray(at(s), at(s) + 4096));
  const fp: number[] = [];
  let ref = 1e-12;
  const levels = slices.map((s) => bandLevels(s, sr));
  for (const l of levels) for (const x of l) ref = Math.max(ref, x);
  for (const l of levels) for (const x of l) fp.push(Math.max(-60, 10 * Math.log10(x / ref + 1e-12)) / 6);
  // The loudness curve: 16 steps over the note, in dB (weighted heavier: envelope shape matters).
  const steps = 16;
  const len = m.length;
  let top = 1e-9;
  const env: number[] = [];
  for (let i = 0; i < steps; i++) {
    const v = rms(m, Math.floor((i * len) / steps), Math.floor(((i + 1) * len) / steps));
    env.push(v);
    top = Math.max(top, v);
  }
  for (const v of env) fp.push((Math.max(-60, db(v / top)) / 6) * 1.5);
  // Stereo width.
  let side = 0;
  let mid = 1e-12;
  for (let i = 0; i < r.left.length; i += 4) {
    side += (r.left[i]! - r.right[i]!) ** 2;
    mid += (r.left[i]! + r.right[i]!) ** 2;
  }
  fp.push(Math.sqrt(side / mid) * 6);
  return fp;
}

export function distance(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i]! - (b[i] ?? 0)) ** 2;
  return Math.sqrt(s / a.length);
}

// ---- Pitch -----------------------------------------------------------------------------

/**
 * The fundamental of `m` in Hz (normalized autocorrelation over 40 Hz-2 kHz,
 * refined by parabolic interpolation), or 0 when there is no clear pitch.
 */
export function pitchOf(m: Float32Array, sr: number): number {
  const n = Math.min(m.length, 8192);
  const x = m.subarray(0, n);
  const minLag = Math.floor(sr / 2000);
  const maxLag = Math.min(n / 2, Math.ceil(sr / 40));
  const ac = new Float64Array(maxLag + 2);
  let e0 = 0;
  for (let i = 0; i < n - maxLag; i++) e0 += x[i]! * x[i]!;
  if (e0 <= 0) return 0;
  for (let lag = minLag; lag <= maxLag + 1; lag++) {
    let s = 0;
    let e1 = 0;
    for (let i = 0; i < n - maxLag; i++) {
      s += x[i]! * x[i + lag]!;
      e1 += x[i + lag]! * x[i + lag]!;
    }
    ac[lag] = s / Math.sqrt(e0 * e1 + 1e-12);
  }
  // The first lag that comes close to the best one (avoids picking an octave below).
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) best = Math.max(best, ac[lag]!);
  if (best < 0.5) return 0;
  for (let lag = minLag + 1; lag <= maxLag; lag++) {
    if (ac[lag]! >= best * 0.92 && ac[lag]! >= ac[lag - 1]! && ac[lag]! >= ac[lag + 1]!) {
      const a = ac[lag - 1]!;
      const b = ac[lag]!;
      const c = ac[lag + 1]!;
      const d = a - 2 * b + c;
      const shift = d !== 0 ? (0.5 * (a - c)) / d : 0;
      return sr / (lag + shift);
    }
  }
  return 0;
}

/** Cents from `f` to the nearest octave of `target`. */
export function centsOff(f: number, target: number): number {
  const c = 1200 * Math.log2(f / target);
  return c - 1200 * Math.round(c / 1200);
}

/** Rising zero crossings per second of `m` (a plain pitch check for clean tones). */
export function zeroCrossingRate(m: Float32Array, sr: number): number {
  let first = -1;
  let last = -1;
  let count = 0;
  for (let i = 1; i < m.length; i++) {
    if (m[i - 1]! < 0 && m[i]! >= 0) {
      const at = i - 1 + -m[i - 1]! / (m[i]! - m[i - 1]!);
      if (first < 0) first = at;
      else count++;
      last = at;
    }
  }
  return count > 0 ? (count * sr) / (last - first) : 0;
}

// ---- Faults ----------------------------------------------------------------------------

export interface Faults {
  silent: boolean;
  nan: boolean;
  /** DC offset as a share of the RMS. */
  dc: number;
  /** Energy above 12 kHz as a share of the whole (harsh, fizzy). */
  harsh: number;
}

export function faults(r: Rendered): Faults {
  const m = mono(r);
  let nan = false;
  let sum = 0;
  for (let i = 0; i < m.length; i++) {
    if (!Number.isFinite(r.left[i]!) || !Number.isFinite(r.right[i]!)) nan = true;
    sum += m[i]!;
  }
  const level = rms(m);
  const sr = r.sampleRate;
  const n = 8192;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const from = Math.min(Math.round(0.05 * sr), Math.max(0, m.length - n));
  for (let i = 0; i < n && from + i < m.length; i++) re[i] = m[from + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  fft(re, im);
  let hi = 0;
  let all = 1e-20;
  for (let k = 1; k < n / 2; k++) {
    const p = re[k]! * re[k]! + im[k]! * im[k]!;
    all += p;
    if ((k * sr) / n > 12000) hi += p;
  }
  return { silent: level < 1e-4, nan, dc: Math.abs(sum / m.length) / Math.max(level, 1e-9), harsh: hi / all };
}
