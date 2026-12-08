// Editing chosen notes in the note and drum editors: copy, cut, paste,
// duplicate, move, transpose, nudge, quantize, humanize and velocity. All
// pure: each takes a part's notes and the ids of the chosen ones and returns
// new notes (and, where notes are made, their ids), so every action is one
// change and one undo step.

import type { Note } from '../model';
import { newId } from '../model';
import { humanize, quantize } from '../theory/quantize';
import { quantizeTo } from './creator';

/** Notes kept by Copy and Cut, with starts counted from the earliest of them. */
export interface Clip {
  notes: Omit<Note, 'id'>[];
  /** Ticks from the first note's start to the last one's end. */
  span: number;
}

export interface Edited {
  notes: Note[];
  /** The notes to show as chosen afterwards (new ones after paste and duplicate). */
  ids: Set<string>;
}

const clampVelocity = (v: number) => Math.max(1, Math.min(127, Math.round(v)));

function chosen(notes: readonly Note[], ids: ReadonlySet<string>): Note[] {
  return notes.filter((n) => ids.has(n.id));
}

/** Notes overlapping ticks `t0`–`t1` with a pitch from `p0` to `p1` (either way round): a box drawn over the editor. */
export function notesInBox(notes: readonly Note[], t0: number, t1: number, p0: number, p1: number): Set<string> {
  const [a, b] = t0 <= t1 ? [t0, t1] : [t1, t0];
  const [lo, hi] = p0 <= p1 ? [p0, p1] : [p1, p0];
  return new Set(notes.filter((n) => n.start + n.length > a && n.start < b && n.pitch >= lo && n.pitch <= hi).map((n) => n.id));
}

/** The chosen notes as a clip, or null when none are chosen. */
export function copyNotes(notes: readonly Note[], ids: ReadonlySet<string>): Clip | null {
  const sel = chosen(notes, ids);
  if (!sel.length) return null;
  const from = Math.min(...sel.map((n) => n.start));
  const to = Math.max(...sel.map((n) => n.start + n.length));
  return {
    notes: sel
      .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
      .map(({ pitch, start, length, velocity }) => ({ pitch, start: start - from, length, velocity })),
    span: to - from,
  };
}

/** The notes without the chosen ones. */
export function deleteNotes(notes: readonly Note[], ids: ReadonlySet<string>): Note[] {
  return notes.filter((n) => !ids.has(n.id));
}

/**
 * The clip's notes added with the first at tick `at`. Nothing goes past the
 * part's end (`len`): notes that would start there are left out and the
 * others are cut short. A note already on the same pitch at the same tick is
 * replaced, so pasting twice never stacks notes.
 */
export function pasteNotes(notes: readonly Note[], clip: Clip, at: number, len: number): Edited {
  const start = Math.max(0, Math.round(at));
  const added: Note[] = [];
  for (const n of clip.notes) {
    const s = start + n.start;
    if (s >= len) continue;
    added.push({ id: newId('n'), pitch: n.pitch, start: s, length: Math.max(1, Math.min(n.length, len - s)), velocity: n.velocity });
  }
  const taken = new Set(added.map((n) => `${n.start}:${n.pitch}`));
  return { notes: [...notes.filter((n) => !taken.has(`${n.start}:${n.pitch}`)), ...added], ids: new Set(added.map((n) => n.id)) };
}

/**
 * A copy of the chosen notes placed right after them: moved on by their span
 * rounded up to a whole `step` (a beat, so a figure repeats in time).
 */
export function duplicateNotes(notes: readonly Note[], ids: ReadonlySet<string>, len: number, step: number): Edited {
  const clip = copyNotes(notes, ids);
  if (!clip) return { notes: [...notes], ids: new Set(ids) };
  const from = Math.min(...chosen(notes, ids).map((n) => n.start));
  const by = step > 0 ? Math.max(step, Math.ceil(clip.span / step) * step) : clip.span;
  return pasteNotes(notes, clip, from + by, len);
}

/**
 * Moves the chosen notes by `dt` ticks and `dp` semitones, as one block: the
 * move is limited so none goes before 0, past the part's end or off the
 * keyboard (0–127).
 */
export function moveNotes(notes: readonly Note[], ids: ReadonlySet<string>, dt: number, dp: number, len: number): Note[] {
  const sel = chosen(notes, ids);
  if (!sel.length) return [...notes];
  const minStart = Math.min(...sel.map((n) => n.start));
  const maxStart = Math.max(...sel.map((n) => n.start));
  const lo = Math.min(...sel.map((n) => n.pitch));
  const hi = Math.max(...sel.map((n) => n.pitch));
  const t = Math.round(Math.max(-minStart, Math.min(len - 1 - maxStart, dt)));
  const p = Math.round(Math.max(-lo, Math.min(127 - hi, dp)));
  if (t === 0 && p === 0) return [...notes];
  return notes.map((n) => (ids.has(n.id) ? { ...n, start: n.start + t, pitch: n.pitch + p } : n));
}

/** Transposes the chosen notes by `semitones` (an octave is 12), as a block that stays on the keyboard. */
export function transposeNotes(notes: readonly Note[], ids: ReadonlySet<string>, semitones: number): Note[] {
  return moveNotes(notes, ids, 0, semitones, Infinity);
}

/** Moves the chosen notes earlier (negative) or later by `ticks`, within the part. */
export function nudgeNotes(notes: readonly Note[], ids: ReadonlySet<string>, ticks: number, len: number): Note[] {
  return moveNotes(notes, ids, ticks, 0, len);
}

/**
 * Moves the chosen drum hits `rows` rows up (negative) or down the editor's
 * list of drum keys `rows`: a drum part moves from key to key rather than by
 * semitones.
 */
export function moveRows(notes: readonly Note[], ids: ReadonlySet<string>, by: number, rowList: readonly number[]): Note[] {
  const sel = chosen(notes, ids);
  if (!sel.length || !rowList.length) return [...notes];
  const idx = sel.map((n) => rowList.indexOf(n.pitch));
  if (idx.some((i) => i < 0)) return [...notes];
  const d = Math.max(-Math.min(...idx), Math.min(rowList.length - 1 - Math.max(...idx), by));
  if (d === 0) return [...notes];
  return notes.map((n) => (ids.has(n.id) ? { ...n, pitch: rowList[rowList.indexOf(n.pitch) + d]! } : n));
}

/** Quantizes the chosen notes (strength 0–1; see theory/quantize). The others stay where they are. */
export function quantizeChosen(notes: readonly Note[], ids: ReadonlySet<string>, grid: number, strength = 1, swing = 0, lengths = false): Note[] {
  const moved = new Map(quantize(chosen(notes, ids), grid, strength, swing, { lengths }).map((n) => [n.id, n]));
  return notes.map((n) => moved.get(n.id) ?? n);
}

/**
 * Quantizes the chosen notes to one of the keyboard's sizes (QUANTIZE_SIZES:
 * straight, triplet, mixed and swing), strength 0–100 %. A note snapped onto
 * the part's end goes to its start, as the loop plays it.
 */
export function quantizeChosenTo(notes: readonly Note[], ids: ReadonlySet<string>, sizeId: string, strength: number, len: number): Note[] {
  const moved = new Map(quantizeTo(chosen(notes, ids), sizeId, strength, len).map((n) => [n.id, n]));
  return notes.map((n) => moved.get(n.id) ?? n);
}

/**
 * Humanizes the chosen notes: each start moves up to ±`timing` ticks and each
 * velocity up to ±`velocity`, the same for the same `seed`. Starts stay
 * inside the part.
 */
export function humanizeChosen(notes: readonly Note[], ids: ReadonlySet<string>, timing: number, velocity: number, len: number, seed = 1): Note[] {
  const moved = new Map(humanize(chosen(notes, ids), timing, velocity, seed).map((n) => [n.id, n]));
  return notes.map((n) => {
    const m = moved.get(n.id);
    return m ? { ...m, start: Math.min(Math.max(0, len - 1), m.start) } : n;
  });
}

/** Sets the velocity of the notes in `ids` to `velocity` (1–127). */
export function setVelocity(notes: readonly Note[], ids: ReadonlySet<string>, velocity: number): Note[] {
  const v = clampVelocity(velocity);
  return notes.map((n) => (ids.has(n.id) && n.velocity !== v ? { ...n, velocity: v } : n));
}

/**
 * Scales the velocities of the notes in `ids` by `factor`, each from its
 * velocity in `orig` (where the drag began), so dragging one of several
 * chosen notes keeps their accents.
 */
export function scaleVelocities(notes: readonly Note[], orig: readonly Note[], ids: ReadonlySet<string>, factor: number): Note[] {
  const from = new Map(orig.map((n) => [n.id, n.velocity]));
  const f = Math.max(0, factor);
  return notes.map((n) => {
    const v0 = from.get(n.id);
    return ids.has(n.id) && v0 !== undefined ? { ...n, velocity: clampVelocity(v0 * f) } : n;
  });
}
