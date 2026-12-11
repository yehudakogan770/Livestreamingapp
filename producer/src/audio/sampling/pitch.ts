// The pitch of a recording (for its root key): the YIN method (de Cheveigné
// and Kawahara, 2002) on the loudest steady part of the sound. Undefined for
// sounds with no clear pitch (drums, noise).

import { clipFrames, mono, type Clip } from './clip';

export interface Pitch {
  hz: number;
  /** MIDI note with a fraction (69 = A4 = 440 Hz). */
  midi: number;
  /** The nearest key and how far from it, in cents (−50 … 50). */
  key: number;
  cents: number;
  /** 0–1: how sure (1 − YIN's dip). */
  clarity: number;
}

/** YIN on one window: the period in frames with its dip, or undefined. */
function yin(x: Float32Array, rate: number, minHz: number, maxHz: number): { period: number; dip: number } | undefined {
  const maxLag = Math.min(Math.floor(rate / minHz), Math.floor(x.length / 2));
  const minLag = Math.max(2, Math.floor(rate / maxHz));
  if (maxLag <= minLag + 2) return undefined;
  const w = x.length - maxLag;
  const d = new Float32Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let s = 0;
    for (let i = 0; i < w; i++) {
      const v = x[i]! - x[i + tau]!;
      s += v * v;
    }
    d[tau] = s;
  }
  // The cumulative mean normalized difference.
  const cm = new Float32Array(maxLag + 1);
  cm[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    run += d[tau]!;
    cm[tau] = run > 0 ? (d[tau]! * tau) / run : 1;
  }
  const TH = 0.15;
  let tau = -1;
  for (let t = minLag; t <= maxLag; t++) {
    if (cm[t]! < TH) {
      while (t + 1 <= maxLag && cm[t + 1]! < cm[t]!) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) {
    // No dip under the threshold: the deepest one, if it is fairly deep.
    let best = minLag;
    for (let t = minLag; t <= maxLag; t++) if (cm[t]! < cm[best]!) best = t;
    if (cm[best]! > 0.35) return undefined;
    tau = best;
  }
  // Parabolic interpolation around the dip.
  let period = tau;
  if (tau > 1 && tau < maxLag) {
    const a = cm[tau - 1]!;
    const b = cm[tau]!;
    const c = cm[tau + 1]!;
    const den = a + c - 2 * b;
    if (Math.abs(den) > 1e-12) period = tau + (a - c) / (2 * den);
  }
  return { period, dip: cm[tau]! };
}

/** The pitch of frames [from, to) of `c` (all of it when left out). */
export function detectPitch(c: Clip, from = 0, to = clipFrames(c)): Pitch | undefined {
  const x = mono(c, from, to);
  const rate = c.rate;
  const win = Math.min(x.length, Math.round(rate * 0.08));
  if (win < rate * 0.02) return undefined;
  // The loudest window after the first few milliseconds (the attack's noise has no pitch).
  const hop = Math.max(1, Math.round(win / 2));
  const skip = Math.min(Math.round(rate * 0.03), Math.max(0, x.length - win));
  let bestAt = skip;
  let bestE = -1;
  for (let a = skip; a + win <= x.length; a += hop) {
    let e = 0;
    for (let i = a; i < a + win; i += 4) e += x[i]! * x[i]!;
    if (e > bestE) {
      bestE = e;
      bestAt = a;
    }
  }
  if (bestE <= 1e-9) return undefined;
  const found = yin(x.subarray(bestAt, bestAt + win), rate, 30, 2000);
  if (!found) return undefined;
  const hz = rate / found.period;
  const midi = 69 + 12 * Math.log2(hz / 440);
  if (!Number.isFinite(midi) || midi < 0 || midi > 127) return undefined;
  const key = Math.round(midi);
  return { hz, midi, key, cents: Math.round((midi - key) * 100), clarity: Math.max(0, Math.min(1, 1 - found.dip)) };
}
