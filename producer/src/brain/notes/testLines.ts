// Made-up lines for Audio to notes' tests: a lead synth and a sung voice
// playing known notes, and the score that compares notes found with them.

import type { FoundNote } from './melody';

/** A small repeatable noise source. */
export function noise(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a ^= a << 13;
    a ^= a >>> 17;
    a ^= a << 5;
    return ((a >>> 0) / 4294967296) * 2 - 1;
  };
}

export interface LineNote {
  start: number;
  end: number;
  pitch: number;
}

/** A line of `count` notes in A minor around `center`, with rests and repeated notes, from `seed`. */
export function randomLine(seed: number, count = 16, center = 64, bpm = 120): LineNote[] {
  const r = noise(seed);
  const scale = [0, 2, 3, 5, 7, 8, 10];
  const step = 60 / bpm / 4;
  let deg = 7;
  let at = 0.2;
  const out: LineNote[] = [];
  for (let i = 0; i < count; i++) {
    const len = [1, 2, 2, 3, 4, 4, 6][Math.floor(((r() + 1) / 2) * 7)]! * step;
    if (r() > -0.5) deg = Math.max(0, Math.min(14, deg + Math.round(r() * 2.4)));
    const pitch = center - 7 + 9 + scale[deg % 7]! + 12 * Math.floor(deg / 7) - 12;
    out.push({ start: at, end: at + len * 0.92, pitch });
    at += len + (r() > 0.7 ? step : 0);
  }
  return out;
}

/** A lead synth (a few harmonics, a soft attack) playing `notes` at `rate`. */
export function synthLine(notes: readonly LineNote[], rate: number, vibrato = 0): Float32Array {
  const end = notes.reduce((m, n) => Math.max(m, n.end), 0) + 0.3;
  const out = new Float32Array(Math.ceil(end * rate));
  for (const n of notes) {
    const a = Math.round(n.start * rate);
    const len = Math.round((n.end - n.start) * rate);
    let ph = 0;
    for (let i = 0; i < len && a + i < out.length; i++) {
      const t = i / rate;
      const f = 440 * 2 ** ((n.pitch - 69 + vibrato * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t / 0.2)) / 12);
      ph += f / rate;
      let v = 0;
      for (let h = 1; h <= 5; h++) if (f * h < rate / 2) v += Math.sin(2 * Math.PI * ph * h) / h;
      const env = Math.min(1, t / 0.01, (len / rate - t) / 0.02) * (0.6 + 0.4 * Math.exp(-t * 6));
      out[a + i]! += v * 0.25 * env;
    }
  }
  return out;
}

const VOWELS = [
  [730, 1090, 2440],
  [530, 1840, 2480],
  [270, 2290, 3010],
  [570, 840, 2410],
  [300, 870, 2240],
];

/** Two-pole resonator, in place. */
function resonate(x: Float32Array, f: number, bw: number, rate: number): Float32Array {
  const r = Math.exp((-Math.PI * bw) / rate);
  const a1 = -2 * r * Math.cos((2 * Math.PI * f) / rate);
  const a2 = r * r;
  const y = new Float32Array(x.length);
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (1 - r) * x[i]! - a1 * y1 - a2 * y2;
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** A sung voice (a glottal pulse through vowel formants, vibrato, a scoop into each note, an "s" between some) singing `notes`. */
export function sungLine(notes: readonly LineNote[], rate: number, seed = 1): Float32Array {
  const r = noise(seed);
  const end = notes.reduce((m, n) => Math.max(m, n.end), 0) + 0.3;
  const out = new Float32Array(Math.ceil(end * rate));
  for (const n of notes) {
    const a = Math.round(n.start * rate);
    const len = Math.round((n.end - n.start) * rate);
    const src = new Float32Array(len);
    const vib = 0.25 + 0.15 * r();
    const scoop = 0.5 + 0.4 * r();
    let ph = 0;
    let prev = 0;
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const m = n.pitch - 69 + vib * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t / 0.3) - scoop * Math.exp(-t / 0.04);
      ph += (440 * 2 ** (m / 12)) / rate;
      const saw = (ph % 1) * 2 - 1;
      src[i] = saw - 0.9 * prev + r() * 0.02;
      prev = saw;
    }
    const v = VOWELS[Math.floor(((r() + 1) / 2) * VOWELS.length) % VOWELS.length]!;
    const y = new Float32Array(len);
    for (let k = 0; k < 3; k++) {
      const f = resonate(src, v[k]!, 80 + 40 * k, rate);
      for (let i = 0; i < len; i++) y[i]! += f[i]! * [1, 0.5, 0.25][k]!;
    }
    for (let i = 0; i < len && a + i < out.length; i++) {
      const t = i / rate;
      out[a + i]! += y[i]! * 0.3 * Math.min(1, t / 0.03, (len / rate - t) / 0.06);
    }
    // An "s" just before some notes.
    if (r() > 0.3) {
      const cl = Math.round(0.05 * rate);
      let hp = 0;
      for (let i = 0; i < cl; i++) {
        const w = r();
        const at = a - cl + i;
        if (at >= 0 && at < out.length) out[at]! += (w - hp) * 0.05 * Math.sin((Math.PI * i) / cl);
        hp = w;
      }
    }
  }
  return out;
}

/** Note F1: a found note is right when it starts within `tol` seconds of an unmatched true note of the same pitch. */
export function noteScore(found: readonly { start: number; pitch: number }[], truth: readonly { start: number; pitch: number }[], tol = 0.05) {
  const used = new Set<number>();
  let hit = 0;
  for (const f of found) {
    let best = -1;
    let gap = tol;
    truth.forEach((t, i) => {
      if (used.has(i) || t.pitch !== f.pitch) return;
      const g = Math.abs(t.start - f.start);
      if (g <= gap) [best, gap] = [i, g];
    });
    if (best >= 0) {
      used.add(best);
      hit++;
    }
  }
  const p = found.length ? hit / found.length : 0;
  const rc = truth.length ? hit / truth.length : 0;
  return { precision: p, recall: rc, f1: p + rc ? (2 * p * rc) / (p + rc) : 0, hit };
}

export type { FoundNote };
