// Capture MIDI: what was played on the keys and pads (the computer's keys,
// the screen's, a MIDI keyboard) is always kept, recording or not, and the
// last take can be turned into notes afterwards, as Ableton Live, Logic, FL
// Studio and the MPC do. Here the math: finding the loop the player went
// round (a phrase played again and again), cutting one round of it out on
// bar lines, putting it on the grid and fitting it to the section.
//
// A take's times are ticks on one bar grid for the whole time the style
// played (play/capture.ts keeps them; sections change at bar lines, so the
// grid holds across a fill or a new Main). Played while stopped, the first
// note is the start of the first bar.

import type { Note } from '../model';
import { newId } from '../model';

/** One played note of a take. */
export interface TakeNote {
  /** Where it came from: a part's id, or a Play live hand ("right1"). */
  source: string;
  pitch: number;
  velocity: number;
  /** Ticks on the take's bar grid (not rounded). */
  start: number;
  length: number;
}

/** Loop lengths tried, in bars. */
export const LOOP_BARS = [1, 2, 4, 8, 16] as const;

/** How alike two windows of notes are (0–1): notes on the same pitch at about the same place in the window. */
export function sameness(a: readonly { pitch: number; pos: number }[], b: readonly { pitch: number; pos: number }[], tolerance: number): number {
  if (!a.length && !b.length) return 1;
  if (!a.length || !b.length) return 0;
  const used = new Set<number>();
  let hits = 0;
  for (const x of a) {
    let best = -1;
    let bestD = tolerance + 1;
    b.forEach((y, i) => {
      if (used.has(i) || y.pitch !== x.pitch) return;
      const d = Math.abs(y.pos - x.pos);
      if (d <= tolerance && d < bestD) {
        best = i;
        bestD = d;
      }
    });
    if (best >= 0) {
      used.add(best);
      hits++;
    }
  }
  return hits / Math.max(a.length, b.length);
}

/** The notes in the window of `bars` bars starting at bar `fromBar`, with their place in it (a note played a hair early counts as on the bar line). */
function windowOf(notes: readonly TakeNote[], fromBar: number, bars: number, barT: number, early: number) {
  const w0 = fromBar * barT;
  const len = bars * barT;
  return notes.filter((n) => n.start >= w0 - early && n.start < w0 + len - early).map((n) => ({ pitch: n.pitch, pos: Math.max(0, n.start - w0) }));
}

/** The bars the take covers: the first and the last bar with a note starting in it. */
export function takeBars(notes: readonly TakeNote[], barT: number): { first: number; last: number } | null {
  if (!notes.length) return null;
  const early = barT / 32;
  const starts = notes.map((n) => Math.floor((n.start + early) / barT));
  return { first: Math.min(...starts), last: Math.max(...starts) };
}

/**
 * The loop the take goes round, in bars: the shortest of 1, 2, 4, 8 or 16
 * bars whose last round sounds like the round before it. When nothing
 * repeats, the take's own length rounded up to one of them (at most 16).
 */
export function detectLoopBars(notes: readonly TakeNote[], barT: number): number {
  const span = takeBars(notes, barT);
  if (!span) return 1;
  const bars = span.last - span.first + 1;
  const early = barT / 32;
  const tol = barT / 16;
  for (const L of LOOP_BARS) {
    if (bars < 2 * L) break;
    const last = windowOf(notes, span.last - L + 1, L, barT, early);
    const before = windowOf(notes, span.last - 2 * L + 1, L, barT, early);
    // A last round cut short (playing stopped half way): compare the two rounds before it.
    const short = last.length < before.length * 0.7 && bars >= 3 * L;
    const a = short ? before : last;
    const b = short ? windowOf(notes, span.last - 3 * L + 1, L, barT, early) : before;
    if (a.length >= 2 && sameness(a, b, tol) >= 0.6) return L;
  }
  return LOOP_BARS.find((L) => L >= bars) ?? 16;
}

export interface PlaceOptions {
  /** Loop length in bars (detectLoopBars when not given). */
  loopBars?: number;
  barT: number;
  /** Grid to move starts onto, in ticks (0: as played). */
  grid: number;
  /** The section's length in bars now. */
  sectionBars: number;
}

export interface Placed {
  notes: Note[];
  /** The loop's length in bars. */
  loopBars: number;
  /** The bars the section should have (longer than now when the loop is longer). */
  sectionBars: number;
}

/**
 * One round of the take's loop as notes of a section: the last full round
 * (the one before when the last was cut short), each start on the grid,
 * repeated to fill the section (a loop longer than the section makes it
 * longer).
 */
export function placeTake(notes: readonly TakeNote[], o: PlaceOptions): Placed {
  const span = takeBars(notes, o.barT);
  const L = Math.max(1, Math.min(16, Math.round(o.loopBars ?? detectLoopBars(notes, o.barT))));
  if (!span) return { notes: [], loopBars: L, sectionBars: o.sectionBars };
  const loopT = L * o.barT;
  const early = o.barT / 32;
  let from = Math.max(span.first, span.last - L + 1);
  const inWindow = (f: number) => notes.filter((n) => n.start >= f * o.barT - early && n.start < f * o.barT + loopT - early);
  let picked = inWindow(from);
  // The last round cut short: take the full one before it.
  if (from - L >= span.first) {
    const before = inWindow(from - L);
    if (picked.length < before.length * 0.7) {
      from -= L;
      picked = before;
    }
  }
  const w0 = from * o.barT;
  const round: Note[] = [];
  const seen = new Set<string>();
  for (const n of picked) {
    // A note played a hair before the round's first bar line belongs on it.
    let start = Math.max(0, n.start - w0);
    if (o.grid > 0) start = Math.round(start / o.grid) * o.grid;
    start = Math.round(((start % loopT) + loopT) % loopT);
    const key = `${start}:${n.pitch}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const length = Math.max(15, Math.min(Math.round(n.length), loopT - start));
    round.push({ id: newId('n'), pitch: n.pitch, start, length, velocity: Math.max(1, Math.min(127, Math.round(n.velocity))) });
  }
  round.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const bars = Math.max(o.sectionBars, L);
  const out: Note[] = [];
  for (let at = 0; at < bars * o.barT; at += loopT)
    for (const n of round)
      if (at + n.start < bars * o.barT)
        out.push({ ...n, id: at === 0 ? n.id : newId('n'), start: at + n.start, length: Math.min(n.length, bars * o.barT - at - n.start) });
  return { notes: out, loopBars: L, sectionBars: bars };
}
