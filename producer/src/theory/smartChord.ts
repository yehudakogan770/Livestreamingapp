// Smart Chord, as on the Genos2 (and the newer arranger keyboards): choose
// the key of the song and a kind of music, then one finger in the chord
// range plays the chord that fits that note of the key: in C major, D plays
// Dm (Dm7 for Jazz), G plays G (G7 for Jazz), B plays Bdim (Bm7b5). Notes
// outside the key play the chords songs usually borrow (Bb: Bb, the flat
// seventh; Ab: Ab). Three or more keys that make a chord play that chord.

import type { Chord, ChordType } from '../model';
import { detectChord, mod12, noteName } from './chords';

export const SMART_TYPES = ['pop', 'edm', 'jazz', 'simple'] as const;
export type SmartType = (typeof SMART_TYPES)[number];

export const SMART_TYPE_NAMES: Record<SmartType, string> = {
  pop: 'Pop & Rock',
  edm: 'EDM',
  jazz: 'Jazz',
  simple: 'Simple',
};

export interface SmartChordSettings {
  /** The key's root (0 = C … 11 = B). */
  key: number;
  minor: boolean;
  type: SmartType;
}

export const DEFAULT_SMART: SmartChordSettings = { key: 0, minor: false, type: 'pop' };

/**
 * The chord each of the twelve notes plays, counted up from the key's root,
 * for a major key and a minor key. Degrees in the key come first in each
 * table's comments; the rest are the borrowed chords.
 */
type Table = readonly ChordType[];

// Major: I ♭II ii ♭III iii IV ♯iv V ♭VI vi ♭VII vii
const MAJOR: Record<SmartType, Table> = {
  simple: ['maj', 'maj', 'min', 'maj', 'min', 'maj', 'dim', 'maj', 'maj', 'min', 'maj', 'dim'],
  pop: ['maj', 'maj', 'min', 'maj', 'min', 'maj', 'min7b5', 'maj', 'maj', 'min', 'maj', 'min7b5'],
  // EDM: open, airy chords (added ninths, sus on the fifth, minor sevenths), no dominant sevenths.
  edm: ['add9', 'maj', 'min7', 'maj', 'min7', 'add9', 'min7b5', 'sus4', 'maj', 'min7', 'add9', 'min7b5'],
  jazz: ['maj7', '7', 'min7', 'maj7', 'min7', 'maj7', 'min7b5', '7', 'maj7', 'min7', '7', 'min7b5'],
};

// Minor: i ♭II ii° ♭III III iv ♭v v ♭VI vi° ♭VII vii°
const MINOR: Record<SmartType, Table> = {
  simple: ['min', 'maj', 'dim', 'maj', 'maj', 'min', 'dim', 'maj', 'maj', 'dim', 'maj', 'dim'],
  pop: ['min', 'maj', 'dim', 'maj', 'maj', 'min', 'dim', 'maj', 'maj', 'min7b5', 'maj', 'dim'],
  // EDM in a minor key: the natural minor's i, ♭III, iv, v, ♭VI, ♭VII, colored (min7, add9, sus2 on the tonic's fifth).
  edm: ['min(9)', 'maj', 'min7b5', 'add9', 'maj', 'min7', 'dim', 'min7', 'add9', 'min7b5', 'sus2', 'dim'],
  jazz: ['min7', '7', 'min7b5', 'maj7', '7', 'min7', 'min7b5', '7', 'maj7', 'min7b5', '7', 'dim7'],
};

/** The chord one key `pitch` plays in the key and kind of music of `s`. */
export function smartChordFor(pitch: number, s: SmartChordSettings): Chord {
  const root = mod12(pitch);
  const degree = mod12(root - s.key);
  const table = (s.minor ? MINOR : MAJOR)[s.type] ?? MAJOR.pop;
  return { root, type: table[degree] ?? 'maj' };
}

/**
 * The chord the keys `held` play with Smart Chord: three or more different
 * notes that make a chord play it (as Fingered); otherwise the lowest key's
 * Smart Chord.
 */
export function readSmartChord(held: readonly number[], s: SmartChordSettings): Chord | null {
  const keys = [...new Set(held.map((p) => Math.round(p)))].sort((a, b) => a - b);
  if (!keys.length) return null;
  if (new Set(keys.map(mod12)).size >= 3) {
    const c = detectChord(keys, 'fingered');
    if (c && c.type !== '1+5' && c.type !== '1+8') return c;
  }
  return smartChordFor(keys[0]!, s);
}

/** "C major", "A minor". */
export function smartKeyName(s: Pick<SmartChordSettings, 'key' | 'minor'>): string {
  return `${noteName(s.key)} ${s.minor ? 'minor' : 'major'}`;
}

/** Repair a saved Smart Chord setting (anything missing: the default). */
export function repairSmart(x: unknown): SmartChordSettings | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  const key = typeof o.key === 'number' && Number.isFinite(o.key) ? mod12(Math.round(o.key)) : DEFAULT_SMART.key;
  const type = (SMART_TYPES as readonly unknown[]).includes(o.type) ? (o.type as SmartType) : DEFAULT_SMART.type;
  return { key, minor: o.minor === true, type };
}
