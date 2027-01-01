// Euclidean rhythms, as Ableton Live 12's Rhythm generator makes them: a
// number of hits (pulses) spread as evenly as they can be over a number of
// steps, turned (rotation) so the pattern starts on another step, then
// repeated at a rate (1/8 to 1/32) over the bars. Accents make some hits
// louder: the first hit of each turn of the pattern, or the hits that fall
// on a beat.
//
// The spreading is Bjorklund's algorithm, which gives the traditional
// rhythms Godfried Toussaint listed: E(3,8) is the tresillo x..x..x., E(5,8)
// the cinquillo x.xx.xx., E(7,12) the West African bell x.xx.x.xx.x.

import type { Note } from '../model';
import { PPQ, newId } from '../model';

/** Step lengths the generator writes, in ticks. */
export const EUCLID_RATES = [
  { ticks: PPQ / 2, label: '1/8' },
  { ticks: PPQ / 3, label: '1/8 triplet' },
  { ticks: PPQ / 4, label: '1/16' },
  { ticks: PPQ / 6, label: '1/16 triplet' },
  { ticks: PPQ / 8, label: '1/32' },
] as const;

export type EuclidAccent = 'first' | 'beats' | 'off';
export const EUCLID_ACCENTS: readonly [EuclidAccent, string][] = [
  ['first', 'First hit'],
  ['beats', 'On the beat'],
  ['off', 'None'],
];

export interface EuclidSettings {
  /** Steps in one turn of the pattern (1–32). */
  steps: number;
  /** Hits in it (0 … steps). */
  pulses: number;
  /** Steps the pattern is turned by: 1 starts it one step later (the last step comes first). */
  rotation: number;
  /** Ticks a step lasts (EUCLID_RATES). */
  rate: number;
  /** Velocity of a plain hit and of an accented one (1–127). */
  velocity: number;
  accentVelocity: number;
  accent: EuclidAccent;
  /** How much of its step a hit lasts (0.1–1). */
  gate: number;
}

export const DEFAULT_EUCLID: EuclidSettings = {
  steps: 16,
  pulses: 5,
  rotation: 0,
  rate: PPQ / 4,
  velocity: 90,
  accentVelocity: 120,
  accent: 'first',
  gate: 0.5,
};

/**
 * Bjorklund's algorithm: `pulses` hits over `steps` steps, as evenly as they
 * go, starting with a hit. Start with a group of one hit for each pulse and
 * a group of one rest for each other step; put one remainder group after
 * each of the first groups, and again with what is left over, until one
 * group or none is left over.
 */
export function bjorklund(steps: number, pulses: number): boolean[] {
  const n = Math.max(0, Math.floor(steps));
  const k = Math.max(0, Math.min(n, Math.floor(pulses)));
  if (k === 0) return Array.from({ length: n }, () => false);
  if (k === n) return Array.from({ length: n }, () => true);
  let a: boolean[][] = Array.from({ length: k }, () => [true]);
  let b: boolean[][] = Array.from({ length: n - k }, () => [false]);
  do {
    const m = Math.min(a.length, b.length);
    const joined: boolean[][] = [];
    for (let i = 0; i < m; i++) joined.push([...a[i]!, ...b[i]!]);
    const rest = a.length > m ? a.slice(m) : b.slice(m);
    a = joined;
    b = rest;
  } while (b.length > 1);
  return [...a.flat(), ...b.flat()];
}

/** The pattern turned by `by` steps (1: everything a step later, the last step first). */
export function rotate<T>(pattern: readonly T[], by: number): T[] {
  const n = pattern.length;
  if (!n) return [];
  const r = ((Math.round(by) % n) + n) % n;
  return [...pattern.slice(n - r), ...pattern.slice(0, n - r)];
}

/** The settings' pattern (rotation applied), as x and . for the screen and tests. */
export function euclidText(s: Pick<EuclidSettings, 'steps' | 'pulses' | 'rotation'>): string {
  return rotate(bjorklund(s.steps, s.pulses), s.rotation)
    .map((on) => (on ? 'x' : '.'))
    .join('');
}

/** Settings kept in range (what the panel and the commands use). */
export function fitEuclid(s: EuclidSettings): EuclidSettings {
  const steps = Math.max(1, Math.min(32, Math.round(s.steps) || 1));
  const rate = EUCLID_RATES.some((r) => r.ticks === s.rate) ? s.rate : DEFAULT_EUCLID.rate;
  const vel = (v: number) => Math.max(1, Math.min(127, Math.round(v) || 1));
  return {
    steps,
    pulses: Math.max(0, Math.min(steps, Math.round(s.pulses) || 0)),
    rotation: ((Math.round(s.rotation) % steps) + steps) % steps,
    rate,
    velocity: vel(s.velocity),
    accentVelocity: vel(s.accentVelocity),
    accent: s.accent,
    gate: Math.max(0.1, Math.min(1, s.gate)),
  };
}

/**
 * The hits of `s` on key `pitch` from tick `from` to `to`, the pattern
 * repeated from `from` (each turn starting where the last ended). `beat` is
 * a beat's length in ticks (for accents on the beat).
 */
export function euclidNotes(s: EuclidSettings, pitch: number, from: number, to: number, beat = PPQ): Note[] {
  const f = fitEuclid(s);
  const pattern = rotate(bjorklund(f.steps, f.pulses), f.rotation);
  const length = Math.max(1, Math.round(f.rate * f.gate));
  const out: Note[] = [];
  let firstOfTurn = -1;
  for (let i = 0; ; i++) {
    const start = Math.round(from + i * f.rate);
    if (start >= to) break;
    const step = i % f.steps;
    if (step === 0) firstOfTurn = -1;
    if (!pattern[step]) continue;
    const first = firstOfTurn < 0;
    if (first) firstOfTurn = step;
    const accented = f.accent === 'first' ? first : f.accent === 'beats' ? (start - from) % beat === 0 : false;
    out.push({
      id: newId('n'),
      pitch,
      start,
      length: Math.min(length, to - start),
      velocity: accented ? f.accentVelocity : f.velocity,
    });
  }
  return out;
}

/**
 * Writing the hits into a part's notes: `replace` takes away the key's
 * notes between `from` and `to` first; otherwise the hits are added (a hit
 * already on the key at the same tick is kept, not doubled).
 */
export function placeEuclid(notes: readonly Note[], hits: readonly Note[], pitch: number, from: number, to: number, replace: boolean): Note[] {
  const kept = replace ? notes.filter((n) => n.pitch !== pitch || n.start < from || n.start >= to) : [...notes];
  const taken = new Set(kept.filter((n) => n.pitch === pitch).map((n) => n.start));
  return [...kept, ...hits.filter((h) => !taken.has(h.start))];
}
