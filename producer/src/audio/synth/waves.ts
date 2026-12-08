// The synth's wave shapes as harmonic series (Fourier coefficients). The same
// numbers make the browser's band-limited oscillators (PeriodicWave: the
// browser drops every harmonic above half the sample rate for the note being
// played, so nothing aliases) and the plain-TypeScript renderer's tables
// (render.ts), so both play the same wave at the same level.
//
// Waves are scaled by hand (no automatic normalization): a saw, square or
// pulse swings about ±1, the softer shapes a little less.

import type { Wave } from './patch';

/** Harmonics kept: enough for a full-range saw down to about 21 Hz at 44.1 kHz. */
export const HARMONICS = 1024;

export interface Series {
  /** Cosine terms (index = harmonic number; 0 is unused, no DC). */
  real: Float32Array;
  /** Sine terms. */
  imag: Float32Array;
}

const cache = new Map<string, Series>();

function make(n: number, fn: (k: number) => [number, number]): Series {
  const real = new Float32Array(n + 1);
  const imag = new Float32Array(n + 1);
  for (let k = 1; k <= n; k++) {
    const [re, im] = fn(k);
    real[k] = re;
    imag[k] = im;
  }
  return { real, imag };
}

/** Formant weight: a resonance at `f` (in harmonics of a note near middle C) with width `w`. */
function peak(k: number, f: number, w: number): number {
  const x = (k - f) / w;
  return Math.exp(-x * x);
}

function build(wave: Exclude<Wave, 'noise'>): Series {
  const n = HARMONICS;
  switch (wave) {
    case 'sine':
      return make(1, () => [0, 1]);
    case 'triangle':
      // Odd harmonics falling at 1/k², alternating sign.
      return make(n, (k) => [0, k % 2 ? ((8 / (Math.PI * Math.PI)) * (((k - 1) / 2) % 2 ? -1 : 1)) / (k * k) : 0]);
    case 'saw':
      return make(n, (k) => [0, (2 / Math.PI) * (k % 2 ? 1 : -1) * (1 / k)]);
    case 'square':
      return make(n, (k) => [0, k % 2 ? 4 / (Math.PI * k) : 0]);
    case 'pulse25':
    case 'pulse12': {
      const d = wave === 'pulse25' ? 0.25 : 0.125;
      // A pulse of duty d, centered: cosine terms 4/(πk)·sin(πkd); scaled to swing about ±1.
      const s = wave === 'pulse25' ? 0.82 : 0.62;
      return make(n, (k) => [(s * 4 * Math.sin(Math.PI * k * d)) / (Math.PI * k), 0]);
    }
    case 'softsaw':
      // A warmer saw: the upper harmonics fall faster (as a saw through a gentle filter).
      return make(n, (k) => [0, ((2 / Math.PI) * (k % 2 ? 1 : -1)) / Math.pow(k, 1.45)]);
    case 'hollow':
      // Odd harmonics only, falling like a saw's: a clarinet-like, hollow sound.
      return make(n, (k) => [0, k % 2 ? 0.9 / Math.pow(k, 1.1) : 0]);
    case 'organ': {
      // Drawbars 16', 8', 5⅓', 4', 2⅔', 2' (as harmonics 1, 2, 3, 4, 6, 8 of the lowest).
      const bars: Record<number, number> = { 1: 0.55, 2: 0.6, 3: 0.4, 4: 0.35, 6: 0.22, 8: 0.25, 10: 0.08, 12: 0.06, 16: 0.05 };
      return make(16, (k) => [0, bars[k] ?? 0]);
    }
    case 'reed':
      // Strong odd harmonics over a saw: nasal, like a reed or a hoover.
      return make(n, (k) => [0, ((k % 2 ? 0.95 : 0.4) * (k % 2 ? 1 : -1)) / Math.pow(k, 0.95)]);
    case 'vowel-a':
      // "Aah": formants around harmonics 3, 5-6 and 11 of a note near C4.
      return make(64, (k) => [0, (0.25 / Math.sqrt(k) + 0.9 * peak(k, 3, 1.3) + 0.7 * peak(k, 5.5, 1.6) + 0.25 * peak(k, 11, 2.5)) * 0.62]);
    case 'vowel-o':
      // "Ooh": low formants around harmonics 2 and 3.
      return make(48, (k) => [0, (0.2 / k + 1.0 * peak(k, 1.6, 0.8) + 0.6 * peak(k, 3, 1) + 0.12 * peak(k, 9, 2)) * 0.62]);
    case 'glass':
      // A few spaced harmonics: glassy and bell-like but still in tune.
      return make(32, (k) => [0, ({ 1: 0.7, 2: 0.25, 4: 0.3, 7: 0.18, 11: 0.12, 16: 0.07, 23: 0.04 } as Record<number, number>)[k] ?? 0]);
    case 'digital':
      // A bright digital wave with gaps in its series (every third harmonic missing).
      return make(n, (k) => [0, k % 3 === 0 ? 0 : (0.75 * (k % 2 ? 1 : -1)) / Math.pow(k, 0.85)]);
  }
}

/** The harmonic series of `wave` (rotated by `phase` cycles, so unison voices start out of step). */
export function series(wave: Exclude<Wave, 'noise'>, phase = 0): Series {
  const key = `${wave}@${phase}`;
  let s = cache.get(key);
  if (!s) {
    const base = phase === 0 ? build(wave) : series(wave, 0);
    if (phase === 0) s = base;
    else {
      // Shifting by `phase` cycles turns harmonic k by 2πk·phase.
      const real = new Float32Array(base.real.length);
      const imag = new Float32Array(base.imag.length);
      for (let k = 1; k < real.length; k++) {
        const a = 2 * Math.PI * k * phase;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        real[k] = (base.real[k] ?? 0) * c + (base.imag[k] ?? 0) * sn;
        imag[k] = (base.imag[k] ?? 0) * c - (base.real[k] ?? 0) * sn;
      }
      s = { real, imag };
    }
    cache.set(key, s);
  }
  return s;
}

/** Start phases (in cycles) for unison voices: the waves with many harmonics get four, so stacks don't start in step. */
export function unisonPhase(wave: Wave, i: number): number {
  if (wave !== 'saw' && wave !== 'square' && wave !== 'pulse25' && wave !== 'softsaw') return 0;
  return [0, 0.37, 0.71, 0.18][i % 4] ?? 0;
}

// ---- Noise -----------------------------------------------------------------------

/** Seconds of noise in the shared noise buffer (looped). */
export const NOISE_SECONDS = 2;

/** The synth's white noise: the same numbers every time (a seeded generator), about ±1. */
export function noiseSamples(sampleRate: number): Float32Array {
  const n = Math.round(NOISE_SECONDS * sampleRate);
  const out = new Float32Array(n);
  let s = 0x2545f491;
  for (let i = 0; i < n; i++) {
    // xorshift32
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    out[i] = ((s >>> 0) / 4294967296) * 2 - 1;
  }
  return out;
}
