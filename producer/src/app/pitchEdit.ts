// Note-by-note pitch editing on an audio clip (Edit pitch): the notes read
// from its line, each moved, centered, straightened or given more or less
// vibrato on its own. Pure; the edited audio is made by audio/tune/pitchEdit
// in play/warpBuffers.ts (before Tune and the stretcher), so it is heard in
// playback and in every export. The recording itself is never changed, and
// Bypass hears it as recorded with the edits kept.

import { newId, type AudioClip, type ClipPitchEdit, type PitchNote } from '../model';
import { editedPitch, noteChanged, type EditNote } from '../audio/tune/pitchCurve';
import type { PitchReading } from '../audio/tune/pitchEdit';
import { snapToScale as scaleNote, type ScaleId } from '../theory/scales';

/** Most notes a clip's edit keeps. */
export const MAX_PITCH_NOTES = 4000;
/** Shortest note (seconds): splitting and trimming stop there. */
export const MIN_NOTE = 0.03;
/** Ranges of the per-note amounts. */
export const MAX_DRIFT = 2;
export const MAX_SHIFT = 24;

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/** A pitch's name with its octave (C4 is MIDI 60). */
export function pitchName(m: number): string {
  const r = Math.round(m);
  return `${NAMES[((r % 12) + 12) % 12]!}${Math.floor(r / 12) - 1}`;
}

/** Cents (−50 … 50) `m` is from its nearest semitone. */
export function centsOff(m: number): number {
  return Math.round((m - Math.round(m)) * 100);
}

const round = (x: number, step: number) => Math.round(x / step) * step;

/** A clip's edit from a reading of its audio `audio` from `from` seconds on (the notes' times are then seconds into the audio). */
export function editFromReading(r: Pick<PitchReading, 'notes'>, audio: string, from: number): ClipPitchEdit {
  return {
    audio,
    on: true,
    formants: true,
    notes: r.notes.slice(0, MAX_PITCH_NOTES).map((n) => ({
      id: newId('n'),
      start: round(from + n.start, 0.001),
      end: round(from + n.end, 0.001),
      pitch: round(n.pitch, 0.001),
      shift: 0,
      center: 0,
      drift: 1,
      vibrato: 1,
    })),
  };
}

/** The pitch note `n` is heard at now. */
export function notePitch(n: PitchNote): number {
  return editedPitch(n);
}

/** The clip's edits, when they belong to the take heard. */
export function clipPitchEdit(c: Pick<AudioClip, 'pitchEdit' | 'audio'>): ClipPitchEdit | null {
  const e = c.pitchEdit;
  return e && e.audio === c.audio ? e : null;
}

/** Whether the clip's edits change what is heard (on, for the take heard, and some note changed). */
export function isPitchEdited(c: Pick<AudioClip, 'pitchEdit' | 'audio'>): boolean {
  const e = clipPitchEdit(c);
  return !!e && e.on && e.notes.some(noteChanged);
}

/** What the render is given for clip `c` (null: nothing to change). */
export function pitchEditSettings(c: Pick<AudioClip, 'pitchEdit' | 'audio'>): { notes: EditNote[]; formants: boolean } | null {
  if (!isPitchEdited(c)) return null;
  const e = c.pitchEdit!;
  return {
    formants: e.formants,
    notes: e.notes.filter(noteChanged).map(({ start, end, pitch, shift, center, drift, vibrato }) => ({ start, end, pitch, shift, center, drift, vibrato })),
  };
}

/** The part of a render's key that the edits add ('' when there are none). */
export function pitchEditKey(c: Pick<AudioClip, 'pitchEdit' | 'audio'>): string {
  const s = pitchEditSettings(c);
  if (!s) return '';
  const notes = s.notes.map(
    (n) =>
      `${n.start.toFixed(3)},${n.end.toFixed(3)},${n.pitch.toFixed(3)},${n.shift.toFixed(3)},${n.center.toFixed(3)},${n.drift.toFixed(3)},${n.vibrato.toFixed(3)}`,
  );
  return `|edit:${s.formants ? 1 : 0}:${notes.join(';')}`;
}

const num = (x: unknown, d: number, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d);

/** A clip's edit from anything stored (undefined when broken or absent). */
export function repairPitchEdit(x: unknown): ClipPitchEdit | undefined {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return undefined;
  const r = x as Record<string, unknown>;
  if (!Array.isArray(r.notes) || typeof r.audio !== 'string' || !r.audio) return undefined;
  const notes: PitchNote[] = [];
  const ids = new Set<string>();
  for (const v of r.notes.slice(0, MAX_PITCH_NOTES)) {
    if (typeof v !== 'object' || v === null) continue;
    const n = v as Record<string, unknown>;
    const start = num(n.start, NaN, 0, 1e6);
    const end = num(n.end, NaN, 0, 1e6);
    const pitch = num(n.pitch, NaN, 0, 127);
    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(pitch) || end - start < MIN_NOTE / 2) continue;
    let id = typeof n.id === 'string' && n.id ? n.id.slice(0, 40) : newId('n');
    if (ids.has(id)) id = newId('n');
    ids.add(id);
    notes.push({
      id,
      start,
      end,
      pitch,
      shift: num(n.shift, 0, -MAX_SHIFT, MAX_SHIFT),
      center: num(n.center, 0, 0, 1),
      drift: num(n.drift, 1, 0, MAX_DRIFT),
      vibrato: num(n.vibrato, 1, 0, MAX_DRIFT),
    });
  }
  notes.sort((a, b) => a.start - b.start);
  // Notes never overlap: a later one starts where the one before ends.
  for (let i = 1; i < notes.length; i++)
    if (notes[i]!.start < notes[i - 1]!.end) notes[i - 1]!.end = Math.max(notes[i - 1]!.start + MIN_NOTE / 2, notes[i]!.start);
  return { audio: r.audio.slice(0, 200), on: r.on !== false, formants: r.formants !== false, notes };
}

type Edit = ClipPitchEdit;
const chosen = (ids: readonly string[]) => {
  const s = new Set(ids);
  return (n: PitchNote) => s.has(n.id);
};

/**
 * The notes `ids` moved `by` semitones. `snap`: their move stays whole
 * semitones (a cents move made before is rounded off); otherwise by cents.
 */
export function shiftNotes(e: Edit, ids: readonly string[], by: number, snap = true): Edit {
  const is = chosen(ids);
  return {
    ...e,
    notes: e.notes.map((n) => {
      if (!is(n)) return n;
      const s = n.shift + by;
      return { ...n, shift: Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, snap ? Math.round(s) : round(s, 0.01))) };
    }),
  };
}

/** The notes `ids` with `patch` (Center, Drift, Vibrato), each kept in its range. */
export function setNotes(e: Edit, ids: readonly string[], patch: Partial<Pick<PitchNote, 'center' | 'drift' | 'vibrato' | 'shift'>>): Edit {
  const is = chosen(ids);
  return {
    ...e,
    notes: e.notes.map((n) =>
      is(n)
        ? {
            ...n,
            ...(patch.center !== undefined ? { center: Math.max(0, Math.min(1, patch.center)) } : {}),
            ...(patch.drift !== undefined ? { drift: Math.max(0, Math.min(MAX_DRIFT, patch.drift)) } : {}),
            ...(patch.vibrato !== undefined ? { vibrato: Math.max(0, Math.min(MAX_DRIFT, patch.vibrato)) } : {}),
            ...(patch.shift !== undefined ? { shift: Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, patch.shift)) } : {}),
          }
        : n,
    ),
  };
}

/** The notes `ids` as they were read (every edit taken off them). */
export function resetNotes(e: Edit, ids: readonly string[]): Edit {
  return setNotes(e, ids, { shift: 0, center: 0, drift: 1, vibrato: 1 });
}

/** The notes `ids` moved to the nearest note of the key (`root`, `scale`), centered on it. */
export function snapToScale(e: Edit, ids: readonly string[], root: number, scale: ScaleId): Edit {
  const is = chosen(ids);
  return {
    ...e,
    notes: e.notes.map((n) => {
      if (!is(n)) return n;
      const base = Math.round(n.pitch);
      const at = base + Math.round(n.shift);
      const to = scaleNote(at, root, scale);
      return { ...n, center: 1, shift: to - base };
    }),
  };
}

/** The notes `ids` with their slow drift taken out (their vibrato kept). */
export function straightenDrift(e: Edit, ids: readonly string[]): Edit {
  return setNotes(e, ids, { drift: 0 });
}

/** Note `id` cut in two at `at` seconds (null when too near its ends). */
export function splitNote(e: Edit, id: string, at: number): Edit | null {
  const i = e.notes.findIndex((n) => n.id === id);
  const n = e.notes[i];
  if (!n || at - n.start < MIN_NOTE || n.end - at < MIN_NOTE || e.notes.length >= MAX_PITCH_NOTES) return null;
  const t = round(at, 0.001);
  const notes = e.notes.slice();
  notes.splice(i, 1, { ...n, end: t }, { ...n, id: newId('n'), start: t });
  return { ...e, notes };
}

/**
 * The notes `ids` that follow one another (no other note between) joined
 * into one each run: from the first's start to the last's end, at their
 * pitch weighted by length, with the first's edits. Null when none join.
 */
export function joinNotes(e: Edit, ids: readonly string[]): Edit | null {
  const is = chosen(ids);
  const out: PitchNote[] = [];
  let joined = false;
  for (let i = 0; i < e.notes.length; i++) {
    const n = e.notes[i]!;
    const last = out[out.length - 1];
    const prev = e.notes[i - 1];
    if (last && prev && is(n) && is(prev) && last.end >= prev.end - 1e-9) {
      const a = last.end - last.start;
      const b = n.end - n.start;
      out[out.length - 1] = { ...last, end: n.end, pitch: round((last.pitch * a + n.pitch * b) / (a + b), 0.001) };
      joined = true;
    } else out.push(n);
  }
  return joined ? { ...e, notes: out } : null;
}

/**
 * Note `id`'s start or end moved to `at` seconds, within its neighbors: a
 * neighbor it touches gives way (the line between two notes moves).
 */
export function moveEdge(e: Edit, id: string, side: 'start' | 'end', at: number): Edit {
  const i = e.notes.findIndex((n) => n.id === id);
  const n = e.notes[i];
  if (!n) return e;
  const notes = e.notes.slice();
  const t = round(at, 0.001);
  if (side === 'start') {
    const prev = notes[i - 1];
    const lo = prev ? prev.start + MIN_NOTE : 0;
    const s = Math.max(lo, Math.min(n.end - MIN_NOTE, t));
    if (prev && (prev.end > s || Math.abs(prev.end - n.start) < 1e-6)) notes[i - 1] = { ...prev, end: s };
    notes[i] = { ...n, start: s };
  } else {
    const next = notes[i + 1];
    const hi = next ? next.end - MIN_NOTE : Infinity;
    const s = Math.min(hi, Math.max(n.start + MIN_NOTE, t));
    if (next && (next.start < s || Math.abs(next.start - n.end) < 1e-6)) notes[i + 1] = { ...next, start: s };
    notes[i] = { ...n, end: s };
  }
  return { ...e, notes };
}

/** The notes that start before `to` and end after `from` (seconds into the audio). */
export function notesIn(e: Edit, from: number, to: number): PitchNote[] {
  return e.notes.filter((n) => n.start < to && n.end > from);
}
