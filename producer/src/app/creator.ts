// The Style Creator's edits, as on an arranger keyboard: quantize, velocity
// change, bar copy, bar clear, remove a drum, groove (swing and feel), and
// copying a part from another section or style (assembly). All pure: each
// returns new notes.

import type { Note } from '../model';
import { newId } from '../model';
import { humanize, quantize } from '../theory/quantize';

/** Bars are counted from 1, as on the keyboard's screen. */
export interface BarRange {
  from: number;
  to: number;
}

/** Ticks of a range of bars (from 1, both ends included). */
function ticksOf(range: BarRange, bar: number): [number, number] {
  const a = Math.max(1, Math.min(range.from, range.to));
  const b = Math.max(a, Math.max(range.from, range.to));
  return [(a - 1) * bar, b * bar];
}

/** Moves notes onto the grid (strength 0–100 %), optionally only in some bars. */
export function quantizeNotes(notes: Note[], grid: number, strength: number, bar?: number, range?: BarRange): Note[] {
  if (!range || !bar) return quantize(notes, grid, strength / 100);
  const [a, b] = ticksOf(range, bar);
  const inside = notes.filter((n) => n.start >= a && n.start < b);
  const moved = new Map(quantize(inside, grid, strength / 100).map((n) => [n.id, n]));
  return notes.map((n) => moved.get(n.id) ?? n);
}

/** Louder or softer by a percentage (−100…+100), staying within 1–127. */
export function changeVelocity(notes: Note[], percent: number): Note[] {
  const f = 1 + percent / 100;
  return notes.map((n) => ({ ...n, velocity: Math.max(1, Math.min(127, Math.round(n.velocity * f))) }));
}

/** Copies bars `range` so they start at bar `to`, replacing what was there (nothing goes past the section's end). */
export function copyBars(notes: Note[], range: BarRange, to: number, bar: number, sectionBars: number): Note[] {
  const [a, b] = ticksOf(range, bar);
  const shift = (Math.max(1, to) - 1) * bar - a;
  const end = sectionBars * bar;
  const destA = a + shift;
  const destB = Math.min(end, b + shift);
  if (destA >= end || shift === 0) return notes;
  const kept = notes.filter((n) => n.start < destA || n.start >= destB);
  const copies = notes
    .filter((n) => n.start >= a && n.start < b && n.start + shift < destB)
    .map((n) => ({ ...n, id: newId('n'), start: n.start + shift, length: Math.min(n.length, end - (n.start + shift)) }));
  return [...kept, ...copies].sort((x, y) => x.start - y.start);
}

/** Removes every note starting in the bars. */
export function clearBars(notes: Note[], range: BarRange, bar: number): Note[] {
  const [a, b] = ticksOf(range, bar);
  return notes.filter((n) => n.start < a || n.start >= b);
}

/** Removes one drum (every note of that key). */
export function removeKey(notes: Note[], pitch: number): Note[] {
  return notes.filter((n) => n.pitch !== pitch);
}

/** The drums (keys) used, lowest first. */
export function keysUsed(notes: Note[]): number[] {
  return [...new Set(notes.map((n) => n.pitch))].sort((a, b) => a - b);
}

/**
 * Groove: swing (0–100 %: every second step of the grid later, 66 % is a
 * triplet feel) and a human feel (0–100: small timing and loudness changes,
 * the same each time for the same notes).
 */
export function groove(notes: Note[], grid: number, swing: number, feel: number): Note[] {
  let out = swing > 0 ? quantize(notes, grid, 1, Math.min(1, swing / 100)) : notes.map((n) => ({ ...n }));
  if (feel > 0) out = humanize(out, Math.round((feel / 100) * 24), Math.round((feel / 100) * 18), 7);
  return out;
}

/**
 * Assembly: a part's notes copied from another section (or style), fitted to
 * this section's length: repeated when the source is shorter, cut when longer.
 */
export function assemble(source: Note[], sourceTicks: number, targetTicks: number): Note[] {
  if (!(sourceTicks > 0) || !(targetTicks > 0)) return [];
  const out: Note[] = [];
  for (let off = 0; off < targetTicks; off += sourceTicks) {
    for (const n of source) {
      const start = n.start + off;
      if (start >= targetTicks) continue;
      out.push({ ...n, id: newId('n'), start, length: Math.max(1, Math.min(n.length, targetTicks - start)) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
