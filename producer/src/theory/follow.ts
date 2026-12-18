// Following an exact chord: the arranger engine (theory/transpose.ts) moves
// parts to the keyboard's 34 chord types; this moves them to any chord a
// musician writes (theory/chordSpec.ts), with its exact notes.
//
// A chord the keyboard has (or one with no exact notes) goes through
// fitNote unchanged, so styles play exactly as before. For any other chord:
// - chord tones keep their job (root, 3rd, 5th, 7th), taken from the exact
//   notes: C7b5 moves the 5th down, C11 (no 3rd) puts the 11th where the 3rd
//   was, C6/9 puts the 6th where the 7th was;
// - the chord's tensions (b9, 9, #9, 11, #11, b13, 13) are voiced: in the
//   upper voices (from middle C up), the root becomes the 9th (or the 11th
//   when there is no 9th) and a plain 5th becomes the 13th, as players voice
//   extended chords over a bass that has the root;
// - every other note (passing notes, melodies, bass lines) moves by scale
//   degree on a scale built from the exact notes: G7(b9) bends the 2nd of the
//   scale to Ab, C7#11 the 4th to F#.

import type { Chord, Follow } from '../model';
import { CHORD_INTERVALS, mod12 } from './chords';
import { CHORD_SCALES, BASS_HIGH, BASS_LOW, DEFAULT_HIGH_KEY, SOURCE_CHORD, chordRoles, fitNote, rootShift, type FitOptions } from './transpose';
import { chordTones } from './chordSpec';

/** Upper voices start here (middle C): they take the chord's tensions. */
export const TENSION_FROM = 60;

/** The exact chord's tones by job (semitones above its root, 0–11), its tensions and its scale. */
export interface ExactShape {
  third: number | null;
  fifth: number | null;
  seventh: number | null;
  /** Tensions not used as a chord tone, 9ths first (b9/9/#9), then 11ths, then 13ths: pitch classes above the root. */
  ninth: number | null;
  eleventh: number | null;
  thirteenth: number | null;
  scale: number[];
}

/** How an exact chord's notes are used (see the top of this file). */
export function exactShape(chord: Chord): ExactShape {
  const tones = chordTones(chord);
  const low = tones.filter((t) => t > 0 && t < 12);
  const high = tones.filter((t) => t >= 12).map(mod12);
  const pick = (from: number[], lo: number, hi: number) => from.find((t) => t >= lo && t <= hi) ?? null;
  let third = pick(low, 3, 4) ?? pick(low, 2, 5);
  let fifth = pick(low, 6, 8);
  const seventh = pick(low, 9, 11);
  // No 3rd below the octave (C11, C9sus written as tensions): the 11th (or 9th) takes its job.
  if (third === null) third = high.includes(5) ? 5 : null;
  if (fifth === null) fifth = high.find((t) => t === 6 || t === 8) ?? null;
  const used = new Set([0, third, fifth, seventh].filter((x): x is number => x !== null));
  const tensions = [...low.filter((t) => !used.has(t)), ...high.filter((t) => !used.has(t))];
  const ninth = tensions.find((t) => t >= 1 && t <= 3) ?? null;
  const eleventh = tensions.find((t) => t === 5 || t === 6) ?? null;
  const thirteenth = tensions.find((t) => t === 8 || t === 9) ?? null;
  // The scale: the keyboard type's scale, with each degree the exact chord names set to its note.
  const scale = [...CHORD_SCALES[chord.type]];
  if (ninth !== null && !(ninth === 3 && third === 3)) scale[1] = ninth;
  if (third !== null && third !== 5 && third !== 2) scale[2] = third;
  if (third === 5) scale[2] = 5;
  if (third === 2) scale[1] = 2;
  if (eleventh !== null) scale[3] = eleventh;
  if (fifth !== null) scale[4] = fifth;
  if (thirteenth !== null) scale[5] = thirteenth;
  if (seventh === 9) scale[5] = 9;
  else if (seventh !== null) scale[6] = seventh;
  return { third, fifth, seventh, ninth, eleventh, thirteenth, scale };
}

function bendDegree(rel: number, from: readonly number[], to: readonly number[]): number {
  let d = 0;
  for (let i = 0; i < from.length; i++) if ((from[i] as number) <= rel) d = i;
  return (to[d] as number) + rel - (from[d] as number);
}

function nearestPitch(pc: number, near: number, tieDir: number): number {
  const up = near + mod12(pc - near);
  const down = up - 12;
  if (up === near) return near;
  const du = up - near;
  const dd = near - down;
  if (du < dd) return up;
  if (dd < du) return down;
  return tieDir > 0 ? up : down;
}

function wrapInto(pitch: number, low?: number, high?: number): number {
  let p = pitch;
  if (low !== undefined && high !== undefined && high - low < 11) {
    while (p < low) p += 12;
    while (p - 12 >= low && p > high) p -= 12;
    return p;
  }
  if (low !== undefined) while (p < low) p += 12;
  if (high !== undefined) while (p > high) p -= 12;
  return p;
}

/**
 * Moves one note written over `source` (default CMaj7) to the exact chord
 * `target` (see the top of this file). Returns the new pitch, or null when
 * the note is dropped (a 3rd over a chord with none).
 */
export function fitExact(pitch: number, source: Chord | undefined, target: Chord, follow: Follow, opts: FitOptions = {}): number | null {
  if (follow === 'fixed') return pitch;
  if (opts.asIs !== undefined && pitch >= opts.asIs) return pitch;
  if (!hasExtraTones(target)) return fitNote(pitch, source, target, follow, opts);
  const src = source ?? SOURCE_CHORD;
  const shape = exactShape(target);
  const shift = rootShift(src.root, target.root, follow === 'chord' ? DEFAULT_HIGH_KEY : opts.highKey);
  const rel = pitch - src.root;
  const octave = Math.floor(rel / 12) * 12;
  const pcRel = mod12(rel);
  const targetRootBase = src.root + shift + octave;
  const srcScale = (CHORD_SCALES as Record<string, readonly number[]>)[src.type]!;
  const srcRoles = chordRoles(src.type);
  const role = (['root', 'third', 'fifth', 'seventh'] as const).find((r) => srcRoles[r] === pcRel) ?? null;

  if (follow === 'melody' || follow === 'bass') {
    let out = targetRootBase + bendDegree(pcRel, srcScale, shape.scale);
    if (follow === 'bass' && target.bass !== undefined && mod12(target.bass) !== mod12(target.root) && role === 'root') {
      out = nearestPitch(mod12(target.bass), targetRootBase, -1);
    }
    const low = opts.lowLimit ?? (follow === 'bass' ? BASS_LOW : undefined);
    const high = opts.highLimit ?? (follow === 'bass' ? BASS_HIGH : undefined);
    return wrapInto(out, low, high);
  }

  let targetRel: number;
  if (role) {
    const upper = pitch >= TENSION_FROM;
    if (role === 'root') targetRel = upper && (shape.ninth ?? shape.eleventh) !== null ? (shape.ninth ?? shape.eleventh)! : 0;
    else if (role === 'third') {
      if (shape.third === null) return null;
      targetRel = shape.third;
    } else if (role === 'fifth') targetRel = upper && shape.fifth === 7 && shape.thirteenth !== null ? shape.thirteenth : (shape.fifth ?? 0);
    else targetRel = shape.seventh ?? 0;
  } else targetRel = bendDegree(pcRel, srcScale, shape.scale);
  const pc = mod12(target.root + targetRel);
  let tieDir = shift > 0 ? 1 : -1;
  if (opts.prev !== undefined) {
    const up = nearestPitch(pc, pitch, 1);
    const down = nearestPitch(pc, pitch, -1);
    if (up !== down) tieDir = Math.abs(up - opts.prev) <= Math.abs(down - opts.prev) ? 1 : -1;
  }
  return wrapInto(nearestPitch(pc, pitch, tieDir), opts.lowLimit, opts.highLimit);
}

/** Does `chord` carry exact notes other than its keyboard type's? */
function hasExtraTones(chord: Chord): boolean {
  const t = chordTones(chord);
  const k = CHORD_INTERVALS[chord.type];
  return t.length !== k.length || t.some((n, i) => n !== k[i]);
}
