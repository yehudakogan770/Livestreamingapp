// Timing tools for recorded notes: quantize (with swing), humanize, and
// wrapping notes played past the end of a loop back to its start.

import type { Note } from '../model';

/** The tick of grid step `k`: every second step is pushed late by swing × grid / 2. */
function gridTick(k: number, grid: number, swing: number): number {
  return k * grid + (k % 2 === 1 ? (swing * grid) / 2 : 0);
}

/** The grid tick (swung) nearest `tick`, never before 0. */
function nearestGrid(tick: number, grid: number, swing: number): number {
  const k0 = Math.floor(tick / grid);
  let best = gridTick(Math.max(0, k0), grid, swing);
  for (let k = Math.max(0, k0 - 1); k <= k0 + 1; k++) {
    const t = gridTick(k, grid, swing);
    if (Math.abs(t - tick) < Math.abs(best - tick)) best = t;
  }
  return best;
}

export interface QuantizeOptions {
  /** Also snap where each note ends (its length). */
  lengths?: boolean;
}

/**
 * Moves each note's start toward the nearest grid line.
 *
 * - `grid`: ticks between grid lines (PPQ / 4 = 120 for 16ths).
 * - `strength` 0–1: 1 snaps exactly, 0.5 moves half way, 0 leaves notes alone.
 * - `swing` 0–1: delays every second grid line by swing × grid / 2 (0.5 on a
 *   16th grid moves the off 16ths 30 ticks late).
 * - `lengths`: also snaps each note's end the same way (a note always keeps at
 *   least one grid step when fully snapped).
 *
 * Results are whole ticks. Returns new notes; ids are kept.
 */
export function quantize(notes: Note[], grid: number, strength = 1, swing = 0, opts: QuantizeOptions = {}): Note[] {
  if (!(grid > 0)) return notes.map((n) => ({ ...n }));
  const s = Math.min(1, Math.max(0, strength));
  const sw = Math.min(1, Math.max(0, swing));
  return notes.map((n) => {
    const target = nearestGrid(n.start, grid, sw);
    const start = Math.max(0, Math.round(n.start + (target - n.start) * s));
    let length = n.length;
    if (opts.lengths) {
      let end = nearestGrid(n.start + n.length, grid, sw);
      if (end <= target) end = nearestGrid(target + grid, grid, sw);
      const targetLength = end - target;
      length = Math.round(n.length + (targetLength - n.length) * s);
    }
    return { ...n, start, length: Math.max(1, length) };
  });
}

/** A seeded random number generator (mulberry32): the same seed always gives the same numbers in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Makes notes feel played by a person: each start moves up to ±`timing` ticks
 * and each velocity up to ±`velocity`, at random but the same every time for
 * the same `seed`. Starts stay at 0 or later; velocities stay 1–127.
 */
export function humanize(notes: Note[], timing: number, velocity: number, seed = 1): Note[] {
  const rand = seededRandom(seed);
  return notes.map((n) => {
    const dt = Math.round((rand() * 2 - 1) * timing);
    const dv = Math.round((rand() * 2 - 1) * velocity);
    return {
      ...n,
      start: Math.max(0, n.start + dt),
      velocity: Math.min(127, Math.max(1, n.velocity + dv)),
    };
  });
}

/**
 * For overdub recording on a loop: a note that starts at or past the loop's
 * end (or before its start) is moved into the loop by whole loops. A note can
 * last at most one loop; one that starts inside the loop and rings over its
 * end keeps its length (the player sustains it across the loop point).
 */
export function loopWrap(note: Note, loopTicks: number): Note {
  if (!(loopTicks > 0)) return { ...note };
  const start = ((note.start % loopTicks) + loopTicks) % loopTicks;
  return { ...note, start, length: Math.min(note.length, loopTicks) };
}
