// Scales and Scale lock: a key and a scale chosen for the style. The note
// editor shades the rows of the scale's notes and can move notes drawn or
// moved onto the nearest scale note; the on-screen keys can fold to the
// scale's notes only (no wrong notes to hit).
//
// Pitch classes run 0 = C … 11 = B, as everywhere in theory/.

import type { Style } from '../model';
import { NOTE_NAMES, mod12 } from './chords';

export const SCALE_IDS = [
  'major',
  'minor',
  'harmonicMinor',
  'melodicMinor',
  'dorian',
  'phrygian',
  'lydian',
  'mixolydian',
  'locrian',
  'majorPentatonic',
  'minorPentatonic',
  'blues',
  'majorBlues',
  'phrygianDominant',
  'hungarianMinor',
  'wholeTone',
  'chromatic',
] as const;
export type ScaleId = (typeof SCALE_IDS)[number];

/** Each scale's notes, in semitones above its root (the root first). */
export const SCALE_STEPS: Record<ScaleId, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  majorPentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  majorBlues: [0, 2, 3, 4, 7, 9],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10],
  hungarianMinor: [0, 2, 3, 6, 7, 8, 11],
  wholeTone: [0, 2, 4, 6, 8, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

export const SCALE_NAMES: Record<ScaleId, string> = {
  major: 'Major',
  minor: 'Minor',
  harmonicMinor: 'Harmonic minor',
  melodicMinor: 'Melodic minor',
  dorian: 'Dorian',
  phrygian: 'Phrygian',
  lydian: 'Lydian',
  mixolydian: 'Mixolydian',
  locrian: 'Locrian',
  majorPentatonic: 'Major pentatonic',
  minorPentatonic: 'Minor pentatonic',
  blues: 'Blues',
  majorBlues: 'Major blues',
  phrygianDominant: 'Phrygian dominant',
  hungarianMinor: 'Hungarian minor',
  wholeTone: 'Whole tone',
  chromatic: 'Chromatic',
};

/** Scales whose third is minor (a key "A minor" rather than "A major"). */
export function isMinorScale(scale: ScaleId): boolean {
  return SCALE_STEPS[scale].includes(3) && !SCALE_STEPS[scale].includes(4);
}

/** The style's Scale lock: the key, the scale, and what it does. */
export interface ScaleLock {
  /** The key's root (0 = C … 11 = B). */
  root: number;
  scale: ScaleId;
  /** Notes drawn or moved in the note editor land on the nearest scale note. */
  snap: boolean;
  /** The on-screen piano shows only the scale's notes. */
  fold: boolean;
}

export const DEFAULT_SCALE_LOCK: ScaleLock = { root: 9, scale: 'minor', snap: false, fold: false };

/** The style's Scale lock, or null when it has none (the editor shows every row alike). */
export function scaleLockOf(style: Pick<Style, 'scale'> | null | undefined): ScaleLock | null {
  return style?.scale ?? null;
}

/** The pitch classes of `scale` on `root`, lowest first from the root. */
export function scalePitchClasses(root: number, scale: ScaleId): number[] {
  return SCALE_STEPS[scale].map((s) => mod12(root + s));
}

/** True when `pitch` is a note of `scale` on `root`. */
export function inScale(pitch: number, root: number, scale: ScaleId): boolean {
  return SCALE_STEPS[scale].includes(mod12(pitch - root));
}

/**
 * The scale note nearest `pitch` (`pitch` itself when it is one). Halfway
 * between two scale notes, it goes down, unless `prefer` is 'up' (a note
 * moved up by an arrow key keeps going up). Kept within 0–127.
 */
export function snapToScale(pitch: number, root: number, scale: ScaleId, prefer: 'down' | 'up' = 'down'): number {
  if (inScale(pitch, root, scale)) return pitch;
  for (let d = 1; d < 12; d++) {
    const first = prefer === 'up' ? pitch + d : pitch - d;
    const second = prefer === 'up' ? pitch - d : pitch + d;
    if (first >= 0 && first <= 127 && inScale(first, root, scale)) return first;
    if (second >= 0 && second <= 127 && inScale(second, root, scale)) return second;
  }
  return pitch;
}

/** Every note of `scale` on `root` from `low` to `high` (MIDI, both included), lowest first. */
export function scaleNotes(root: number, scale: ScaleId, low: number, high: number): number[] {
  const out: number[] = [];
  for (let p = Math.max(0, low); p <= Math.min(127, high); p++) if (inScale(p, root, scale)) out.push(p);
  return out;
}

/** "A minor", "F# dorian". */
export function scaleTitle(root: number, scale: ScaleId): string {
  return `${NOTE_NAMES[mod12(root)]} ${SCALE_NAMES[scale].toLowerCase()}`;
}

/** The scale a name means ("harmonic minor", "Dorian", "minorPentatonic"), or null. */
export function scaleIdFromName(name: string): ScaleId | null {
  const key = name.toLowerCase().replace(/[^a-z]/g, '');
  return SCALE_IDS.find((id) => id.toLowerCase() === key) ?? null;
}

/** A clean Scale lock from anything stored, or undefined when there is none. */
export function repairScaleLock(x: unknown): ScaleLock | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  if (typeof o.scale !== 'string' || !(SCALE_IDS as readonly string[]).includes(o.scale)) return undefined;
  const root = typeof o.root === 'number' && Number.isFinite(o.root) ? mod12(Math.round(o.root)) : 0;
  return { root, scale: o.scale as ScaleId, snap: o.snap === true, fold: o.fold === true };
}
