// Play live's Chord Fingering types, as on the PSR-SX720 ([MENU] → Split &
// Fingering): how the keys the left hand holds (or, for AI Full Keyboard,
// every key held) become the chord the style plays in.
//
// Single Finger, Fingered and Fingered On Bass are read by theory/chords.ts
// (detectChord); this file adds Multi Finger and the two AI types, which can
// also lean on the chord played before.

import type { Chord, ChordType, Fingering } from '../model';
import { CHORD_INTERVALS, chordPitchClasses, chordReadings, detectChord, mod12 } from './chords';
import { DEFAULT_SMART, readSmartChord, type SmartChordSettings } from './smartChord';

/** The keys held, each once, lowest first. */
function sorted(held: readonly number[]): number[] {
  return [...new Set(held.filter((p) => Number.isFinite(p)).map((p) => Math.round(p)))].sort((a, b) => a - b);
}

const plain = (c: Chord): Chord => ({ root: c.root, type: c.type });

/**
 * Multi Finger: Single Finger and Fingered at once. One key is its major
 * chord; two or three keys that make no full chord but fit the Single Finger
 * rules (keys to the left of the root, within an octave) read as Single
 * Finger (C + Bb below: Cm, C + G below: C7); anything else reads as Fingered.
 */
function multiFinger(keys: number[]): Chord | null {
  if (keys.length === 1) return detectChord(keys, 'single-finger');
  const fingered = detectChord(keys, 'fingered');
  const full = fingered && fingered.type !== '1+5' && fingered.type !== '1+8';
  if (keys.length <= 3 && !full) {
    const root = keys[keys.length - 1]!;
    const close = keys.slice(0, -1).every((k) => root - k > 0 && root - k < 12);
    if (close) {
      const single = detectChord(keys, 'single-finger');
      if (single) return single;
    }
  }
  return fingered;
}

/**
 * Fewer than three different notes, read the way AI Fingered does: keys that
 * all belong to the chord played before keep it (the left hand thinning out a
 * chord); otherwise the interval names the chord (a major third: major on the
 * lower key; a minor third: minor; a minor sixth or major sixth: the upper
 * key's major or minor chord; a minor seventh or tritone: the lower key's 7th;
 * a fifth or octave: 1+5 or 1+8), and a lone key its major chord.
 */
function fewNotes(keys: number[], prev: Chord | null): Chord | null {
  const pcs = [...new Set(keys.map(mod12))];
  if (prev && pcs.every((pc) => chordPitchClasses(prev).includes(pc))) return plain(prev);
  const low = keys[0]!;
  if (pcs.length === 1) return { root: mod12(low), type: 'maj' };
  const high = keys.find((k) => mod12(k) !== mod12(low))!;
  const step = mod12(high - low);
  const on = (root: number, type: ChordType): Chord => ({ root: mod12(root), type });
  switch (step) {
    case 4:
      return on(low, 'maj');
    case 3:
      return on(low, 'min');
    case 8:
      return on(high, 'maj');
    case 9:
      return on(high, 'min');
    case 10:
    case 6:
      return on(low, '7');
    case 7:
      return on(low, '1+5');
    case 5:
      return on(high, '1+5');
    default:
      // A second or a seventh away: no chord to read; the last one stays.
      return null;
  }
}

/** AI Fingered: Fingered, and one or two notes are read with the chord before (fewNotes). */
function aiFingered(keys: number[], prev: Chord | null): Chord | null {
  const distinct = new Set(keys.map(mod12)).size;
  if (distinct < 3) return fewNotes(keys, prev);
  const c = detectChord(keys, 'fingered');
  if (c) return c;
  // Keys that only belong to the chord before keep it.
  if (prev && keys.every((k) => chordPitchClasses(prev).includes(mod12(k)))) return plain(prev);
  return null;
}

/** Chord types AI Full Keyboard reads: no 9ths, 11ths or 13ths (as the manual says). */
const NO_TENSIONS = new Set<ChordType>((Object.keys(CHORD_INTERVALS) as ChordType[]).filter((t) => t === '1+8' || CHORD_INTERVALS[t].every((i) => i < 12)));

/**
 * AI Full Keyboard: the chord from every key held, both hands (a bass note
 * with the left hand and the chord with the right, or a chord under a melody
 * note). The chord that holds the most keys wins, the lowest key counting as
 * its root when it can be; a melody note outside it is left out.
 */
function aiFullKeyboard(keys: number[], prev: Chord | null): Chord | null {
  const distinct = [...new Set(keys.map(mod12))];
  if (distinct.length < 3) return fewNotes(keys, prev);
  const low = keys[0]!;
  const tryKeys = (ks: number[]) => chordReadings(ks, low).filter((r) => NO_TENSIONS.has(r.type))[0] ?? null;
  const whole = tryKeys(keys);
  if (whole) return { root: whole.root, type: whole.type };
  // A melody note on top that is not in the chord: read the keys below it.
  for (let drop = 1; drop <= 2 && keys.length - drop >= 3; drop++) {
    const below = keys.slice(0, keys.length - drop);
    if (new Set(below.map(mod12)).size < 3) break;
    const r = tryKeys(below);
    if (r) return { root: r.root, type: r.type };
  }
  if (prev && keys.every((k) => chordPitchClasses(prev).includes(mod12(k)))) return plain(prev);
  return null;
}

/**
 * The chord `held` (MIDI pitches) makes under `fingering`, or null for keys
 * that make no chord (the keyboard keeps the chord before). `prev` is the
 * chord before, which the AI types use to read one or two keys; `smart` is
 * Smart Chord's key and kind of music.
 */
export function readChord(held: readonly number[], fingering: Fingering, prev: Chord | null = null, smart: SmartChordSettings = DEFAULT_SMART): Chord | null {
  const keys = sorted(held);
  if (keys.length === 0) return null;
  switch (fingering) {
    case 'single-finger':
      return detectChord(keys, 'single-finger');
    case 'fingered':
      return detectChord(keys, 'fingered');
    case 'fingered-on-bass':
      return detectChord(keys, 'fingered-on-bass');
    case 'multi-finger':
      return multiFinger(keys);
    case 'ai-fingered':
      return aiFingered(keys, prev);
    case 'ai-full-keyboard':
      return aiFullKeyboard(keys, prev);
    case 'smart-chord':
      return readSmartChord(keys, smart);
  }
}

/** One line on what each type asks of the left hand (shown under the choice). */
export const FINGERING_HINTS: Record<Fingering, string> = {
  'single-finger': 'One key: major. Add a black key to its left: minor; a white key: 7th; both: minor 7th.',
  'multi-finger': 'Single Finger or full chords, whichever you play.',
  fingered: 'Play every note of the chord.',
  'fingered-on-bass': 'As Fingered; the lowest key is the bass (slash chords).',
  'ai-fingered': 'As Fingered; one or two keys are enough, read with the chord before.',
  'ai-full-keyboard': 'Play anywhere with both hands: the chord is read from the whole keyboard.',
  'smart-chord': 'One key plays the chord that fits the key and kind of music chosen; a full chord plays as played.',
};
