// The arranger engine: moves the notes of a part, written over a source chord
// (Yamaha writes every part over CMaj7), to the chord the left hand plays, the
// way Yamaha's note transposition rules (NTR) and tables (NTT) do.
//
// Four ways a part can follow (model.Follow):
// - fixed: drums. Never moved.
// - bass: moves by the root (or to the slash bass), keeps the line's shape,
//   bends scale notes to the new chord, and wraps into the bass range.
// - chord: each chord tone goes to the same role in the new chord (root, 3rd,
//   5th, 7th) at the octave nearest where it was written, so voices move
//   smoothly (never more than 6 semitones). Other notes are passing tones and
//   move by scale degree.
// - melody: moves by the root, then bends scale degrees to the new chord's
//   scale (minor lowers the 3rd, 6th and 7th; dominant lowers the 7th; …).

import type { Chord, ChordType, Follow, Note } from '../model';
import { CHORD_INTERVALS, mod12 } from './chords';
import { MEGA_NOISE_LOW, MEGA_TOP, isMegaVoice } from './megaVoice';

/** The chord Yamaha writes styles over. */
export const SOURCE_CHORD: Chord = { root: 0, type: 'maj7' };

/** The bass range notes are wrapped into: E1 (28, a 4-string bass's lowest note) to G3 (55). */
export const BASS_LOW = 28;
export const BASS_HIGH = 55;

/**
 * The seven-note scale each chord type implies, in semitones above its root.
 * A note on degree N of the source chord's scale goes to degree N of the
 * target chord's scale.
 */
export const CHORD_SCALES: Record<ChordType, readonly number[]> = (() => {
  const ionian = [0, 2, 4, 5, 7, 9, 11];
  const lydian = [0, 2, 4, 6, 7, 9, 11];
  const mixolydian = [0, 2, 4, 5, 7, 9, 10];
  const aeolian = [0, 2, 3, 5, 7, 8, 10];
  const dorian = [0, 2, 3, 5, 7, 9, 10];
  const melodicMinor = [0, 2, 3, 5, 7, 9, 11];
  const locrianNat2 = [0, 2, 3, 5, 6, 8, 10];
  const diminished = [0, 2, 3, 5, 6, 8, 9];
  const augmented = [0, 2, 4, 5, 8, 9, 11];
  return {
    maj: ionian,
    maj6: ionian,
    maj7: ionian,
    'maj7#11': lydian,
    add9: ionian,
    'maj7(9)': ionian,
    'maj6(9)': ionian,
    aug: augmented,
    maj7aug: augmented,
    min: aeolian,
    min6: dorian,
    min7: aeolian,
    min7b5: locrianNat2,
    'min(9)': aeolian,
    'min7(9)': aeolian,
    'min7(11)': aeolian,
    minMaj7: melodicMinor,
    'minMaj7(9)': melodicMinor,
    dim: diminished,
    dim7: diminished,
    '7': mixolydian,
    '7sus4': mixolydian,
    '7b5': [0, 2, 4, 5, 6, 9, 10],
    '7(9)': mixolydian,
    '7#11': [0, 2, 4, 6, 7, 9, 10],
    '7(13)': mixolydian,
    '7(b9)': [0, 1, 4, 5, 7, 8, 10],
    '7(b13)': [0, 2, 4, 5, 7, 8, 10],
    '7(#9)': [0, 3, 4, 5, 7, 8, 10],
    '7aug': [0, 2, 4, 5, 8, 9, 10],
    '1+8': ionian,
    '1+5': ionian,
    sus4: ionian,
    sus2: ionian,
  };
})();

/** A chord tone's job in its chord. */
export type ChordRole = 'root' | 'third' | 'fifth' | 'seventh';

/**
 * The chord tones of a type by role, in semitones above the root (below the
 * octave only; tensions are not roles). The 2nd of sus2 and 4th of sus4 count
 * as the third; a 6th (6 chords, dim7) counts as the seventh.
 */
export function chordRoles(type: ChordType): Partial<Record<ChordRole, number>> {
  const roles: Partial<Record<ChordRole, number>> = {};
  for (const i of CHORD_INTERVALS[type]) {
    if (i >= 12) continue;
    if (i === 0) roles.root = 0;
    else if (i >= 2 && i <= 5) roles.third ??= i;
    else if (i >= 6 && i <= 8) roles.fifth ??= i;
    else if (i >= 9) roles.seventh ??= i;
  }
  return roles;
}

/** The High Key Lumora plays with when a part has none set: F# (roots up to F# go up, from G down). */
export const DEFAULT_HIGH_KEY = 6;

/**
 * The root interval from `from` to `to`: roots are ordered C … B as on the
 * keyboard, and a root above `highKey` (Yamaha's High Key) plays an octave
 * down. The default (F#) gives −5…+6.
 */
export function rootShift(from: number, to: number, highKey = DEFAULT_HIGH_KEY): number {
  const d = mod12(to - from);
  if (highKey === DEFAULT_HIGH_KEY) return d > 6 ? d - 12 : d;
  // Roots are ordered C … B as on the keyboard: a root above the high key plays an octave down.
  return mod12(to) - mod12(from) - (mod12(to) > mod12(highKey) ? 12 : 0);
}

/** Moves the semitones-above-root `rel` (0–11) from one scale to the other by degree; chromatic notes keep their offset from the degree below. */
function bendDegree(rel: number, from: readonly number[], to: readonly number[]): number {
  let d = 0;
  for (let i = 0; i < from.length; i++) if ((from[i] as number) <= rel) d = i;
  return (to[d] as number) + rel - (from[d] as number);
}

/** The pitch with pitch class `pc` nearest `near`; a tie goes toward `tieDir` (−1 down, +1 up). */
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
    // A range narrower than an octave: get as close as possible.
    while (p < low) p += 12;
    while (p - 12 >= low && p > high) p -= 12;
    return p;
  }
  if (low !== undefined) while (p < low) p += 12;
  if (high !== undefined) while (p > high) p -= 12;
  return p;
}

export interface FitOptions {
  /** Lowest pitch the result may have (bass default BASS_LOW). Notes below are raised by octaves. */
  lowLimit?: number;
  /** Highest pitch the result may have (bass default BASS_HIGH). Notes above are lowered by octaves. */
  highLimit?: number;
  /** The previous fitted pitch in the same voice: when two octaves are equally near, the one nearer this wins. */
  prev?: number;
  /** Yamaha's High Key (0–11) for parts that move with the root (bass, melody). Default F#. */
  highKey?: number;
  /** Notes at or above this pitch play as written (a Mega Voice's noise keys, theory/megaVoice.ts). */
  asIs?: number;
}

/** A track's SFF settings (High Key, Note Limit) as fitting options. */
export function trackFit(track: { highKey?: number; noteLow?: number; noteHigh?: number; voice?: string }): FitOptions {
  const o: FitOptions = {};
  if (track.highKey !== undefined) o.highKey = track.highKey;
  if (track.noteLow !== undefined) o.lowLimit = track.noteLow;
  if (track.noteHigh !== undefined) o.highLimit = track.noteHigh;
  // A Mega guitar: its noise keys stay where they are, and its notes stay below them.
  if (isMegaVoice(track.voice)) {
    o.asIs = MEGA_NOISE_LOW;
    o.highLimit = Math.min(o.highLimit ?? MEGA_TOP, MEGA_TOP);
  }
  return o;
}

/**
 * RTR "Retrigger To Root": a note held over a chord change starts again on
 * the new chord's root (the slash bass for a slash chord) in the octave it
 * was sounding in.
 */
export function rootInOctave(pitch: number, chord: Chord): number {
  return Math.floor(pitch / 12) * 12 + mod12(chord.bass ?? chord.root);
}

/** The target of a note `rel` semitones above the source root, by scale degree, as semitones above the target root. */
function scaleTarget(rel: number, source: Chord, target: Chord): number {
  return bendDegree(mod12(rel), CHORD_SCALES[source.type], CHORD_SCALES[target.type]);
}

/** Which role (if any) `rel` (0–11 above the source root) plays in the source chord. */
function roleOf(rel: number, source: Chord): ChordRole | null {
  const roles = chordRoles(source.type);
  for (const r of ['root', 'third', 'fifth', 'seventh'] as const) if (roles[r] === rel) return r;
  return null;
}

/**
 * Where a source-chord role goes in the target chord, as semitones above the
 * target root, or null to drop the note. A target without a 7th takes the
 * root for the 7th (as Yamaha plays CMaj7 parts over a triad); 1+5 drops the
 * 3rd and 7th; 1+8 keeps only the root.
 */
function roleTarget(role: ChordRole, target: ChordType): number | null {
  const roles = chordRoles(target);
  if (target === '1+8') return role === 'root' ? 0 : null;
  if (target === '1+5') return role === 'root' ? 0 : role === 'fifth' ? 7 : null;
  switch (role) {
    case 'root':
      return 0;
    case 'third':
      return roles.third ?? null;
    case 'fifth':
      return roles.fifth ?? 0;
    case 'seventh':
      return roles.seventh ?? 0;
  }
}

/**
 * Moves one note written over `source` (default CMaj7) so it fits `target`,
 * following `follow`. Returns the new pitch, or null when the note is dropped
 * (only the chord follow drops notes: a 3rd or 7th over a 1+5 chord, anything
 * but the root over 1+8).
 */
export function fitNote(pitch: number, source: Chord | undefined, target: Chord, follow: Follow, opts: FitOptions = {}): number | null {
  const src = source ?? SOURCE_CHORD;
  if (follow === 'fixed') return pitch;
  if (opts.asIs !== undefined && pitch >= opts.asIs) return pitch;
  const shift = rootShift(src.root, target.root, follow === 'chord' ? DEFAULT_HIGH_KEY : opts.highKey);
  const rel = pitch - src.root;
  const octave = Math.floor(rel / 12) * 12;
  const pcRel = mod12(rel);
  // Where the target root lands in this note's octave.
  const targetRootBase = src.root + shift + octave;

  if (follow === 'melody' || follow === 'bass') {
    let out = targetRootBase + scaleTarget(pcRel, src, target);
    if (follow === 'bass' && target.bass !== undefined && mod12(target.bass) !== mod12(target.root) && roleOf(pcRel, src) === 'root') {
      // A slash chord: the bass line's roots become the slash bass, the nearest one to where the root would be.
      out = nearestPitch(mod12(target.bass), targetRootBase, -1);
    }
    const low = opts.lowLimit ?? (follow === 'bass' ? BASS_LOW : undefined);
    const high = opts.highLimit ?? (follow === 'bass' ? BASS_HIGH : undefined);
    return wrapInto(out, low, high);
  }

  // Chord follow: chord tones by role, everything else by scale degree.
  const role = roleOf(pcRel, src);
  let targetRel: number;
  if (role) {
    const t = roleTarget(role, target.type);
    if (t === null) return null;
    targetRel = t;
  } else {
    targetRel = scaleTarget(pcRel, src, target);
  }
  const pc = mod12(target.root + targetRel);
  let tieDir = shift > 0 ? 1 : -1;
  if (opts.prev !== undefined) {
    const up = nearestPitch(pc, pitch, 1);
    const down = nearestPitch(pc, pitch, -1);
    if (up !== down) tieDir = Math.abs(up - opts.prev) <= Math.abs(down - opts.prev) ? 1 : -1;
  }
  return wrapInto(nearestPitch(pc, pitch, tieDir), opts.lowLimit, opts.highLimit);
}

/**
 * Moves every note of a part to `target` (see fitNote). Notes keep their ids,
 * times and velocities; dropped notes are left out, and when two notes land on
 * the same pitch at the same start only the first is kept (made as long as the
 * longer of the two).
 */
export function fitSection(notes: Note[], follow: Follow, source: Chord | undefined, target: Chord, opts: Omit<FitOptions, 'prev'> = {}): Note[] {
  const out: Note[] = [];
  const seen = new Map<string, Note>();
  for (const n of notes) {
    const pitch = fitNote(n.pitch, source, target, follow, opts);
    if (pitch === null) continue;
    const key = `${n.start}:${pitch}`;
    const twin = seen.get(key);
    if (twin) {
      twin.length = Math.max(twin.length, n.length);
      continue;
    }
    const moved: Note = { ...n, pitch };
    seen.set(key, moved);
    out.push(moved);
  }
  return out;
}
