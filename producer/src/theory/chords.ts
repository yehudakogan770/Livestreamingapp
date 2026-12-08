// Chords: what notes each chord type has, how a chord is named and read back
// from text, and how the arranger reads a chord from the keys the left hand
// holds (Yamaha's Fingered, Fingered On Bass, Single Finger and AI Fingered).
//
// Pitch classes run 0 = C … 11 = B. Intervals are semitones above the root;
// tensions (9ths, 11ths, 13ths) are written above the octave (14 = 9th) so a
// voicing built from them sounds right, and `% 12` gives the pitch class.

import type { Chord, ChordType } from '../model';
import { CHORD_TYPES } from '../model';

/** Each chord type's notes, in semitones above the root. */
export const CHORD_INTERVALS: Record<ChordType, number[]> = {
  maj: [0, 4, 7],
  maj6: [0, 4, 7, 9],
  maj7: [0, 4, 7, 11],
  'maj7#11': [0, 4, 7, 11, 18],
  add9: [0, 4, 7, 14],
  'maj7(9)': [0, 4, 7, 11, 14],
  'maj6(9)': [0, 4, 7, 9, 14],
  aug: [0, 4, 8],
  min: [0, 3, 7],
  min6: [0, 3, 7, 9],
  min7: [0, 3, 7, 10],
  min7b5: [0, 3, 6, 10],
  'min(9)': [0, 3, 7, 14],
  'min7(9)': [0, 3, 7, 10, 14],
  'min7(11)': [0, 3, 7, 10, 14, 17],
  minMaj7: [0, 3, 7, 11],
  'minMaj7(9)': [0, 3, 7, 11, 14],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  '7': [0, 4, 7, 10],
  '7sus4': [0, 5, 7, 10],
  '7b5': [0, 4, 6, 10],
  '7(9)': [0, 4, 7, 10, 14],
  '7#11': [0, 4, 7, 10, 18],
  '7(13)': [0, 4, 7, 10, 21],
  '7(b9)': [0, 4, 7, 10, 13],
  '7(b13)': [0, 4, 7, 10, 20],
  '7(#9)': [0, 4, 7, 10, 15],
  maj7aug: [0, 4, 8, 11],
  '7aug': [0, 4, 8, 10],
  // The root in two octaves: as a chord, the root alone.
  '1+8': [0, 12],
  // A power chord: root and fifth, no third.
  '1+5': [0, 7],
  sus4: [0, 5, 7],
  sus2: [0, 2, 7],
};

/** The pitch classes (0–11, no repeats, root first) of `chord`'s type built on its root. */
export function chordPitchClasses(chord: Chord): number[] {
  const out: number[] = [];
  for (const i of CHORD_INTERVALS[chord.type]) {
    const pc = mod12(chord.root + i);
    if (!out.includes(pc)) out.push(pc);
  }
  return out;
}

export function mod12(n: number): number {
  return ((n % 12) + 12) % 12;
}

// ---------------------------------------------------------------- names

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** How each root is spelled: the spelling most chord charts use (Db Eb F# Ab Bb). */
export const NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/** The name of pitch class `pc` (0 = C), spelled as in NOTE_NAMES. */
export function noteName(pc: number): string {
  return NOTE_NAMES[mod12(pc)] ?? 'C';
}

/** The name of MIDI note `pitch` with its octave, e.g. 60 → "C4". */
export function pitchName(pitch: number): string {
  return `${noteName(pitch)}${Math.floor(pitch / 12) - 1}`;
}

/**
 * What follows the root in a chord's name, by type: the way chord charts
 * write it (C9, Am9, Cmaj9, G13). The keyboard's own spellings (C7(9),
 * Am7(9), CM7(9)) are read too.
 */
export const CHORD_SUFFIX: Record<ChordType, string> = {
  maj: '',
  maj6: '6',
  maj7: 'maj7',
  'maj7#11': 'maj7(#11)',
  add9: 'add9',
  'maj7(9)': 'maj9',
  'maj6(9)': '6(9)',
  aug: 'aug',
  min: 'm',
  min6: 'm6',
  min7: 'm7',
  min7b5: 'm7b5',
  'min(9)': 'madd9',
  'min7(9)': 'm9',
  'min7(11)': 'm11',
  minMaj7: 'mMaj7',
  'minMaj7(9)': 'mMaj7(9)',
  dim: 'dim',
  dim7: 'dim7',
  '7': '7',
  '7sus4': '7sus4',
  '7b5': '7b5',
  '7(9)': '9',
  '7#11': '7(#11)',
  '7(13)': '13',
  '7(b9)': '7(b9)',
  '7(b13)': '7(b13)',
  '7(#9)': '7(#9)',
  maj7aug: 'maj7aug',
  '7aug': '7aug',
  '1+8': '1+8',
  '1+5': '1+5',
  sus4: 'sus4',
  sus2: 'sus2',
};

/** A chord's name as a chart shows it: "C", "Am7", "F#maj7", "Bb7(b9)", "C/E". */
export function chordName(chord: Chord): string {
  const name = noteName(chord.root) + CHORD_SUFFIX[chord.type];
  return chord.bass !== undefined && mod12(chord.bass) !== mod12(chord.root) ? `${name}/${noteName(chord.bass)}` : name;
}

// Other ways people write each chord type (the names above and the type ids
// themselves are read too). Case matters: "M7" is major seventh, "m7" minor.
const SUFFIX_ALIASES: Record<string, ChordType> = {
  M: 'maj',
  major: 'maj',
  M6: 'maj6',
  add6: 'maj6',
  M7: 'maj7',
  ma7: 'maj7',
  Maj7: 'maj7',
  Δ: 'maj7',
  Δ7: 'maj7',
  'maj7#11': 'maj7#11',
  'M7#11': 'maj7#11',
  'M7(#11)': 'maj7#11',
  add2: 'add9',
  '(9)': 'add9',
  '2': 'add9',
  maj9: 'maj7(9)',
  M9: 'maj7(9)',
  Maj9: 'maj7(9)',
  ma9: 'maj7(9)',
  'M7(9)': 'maj7(9)',
  'maj7(9)': 'maj7(9)',
  'Δ9': 'maj7(9)',
  '6/9': 'maj6(9)',
  '69': 'maj6(9)',
  '+': 'aug',
  '#5': 'aug',
  '(#5)': 'aug',
  min: 'min',
  '-': 'min',
  minor: 'min',
  '-6': 'min6',
  min6: 'min6',
  '-7': 'min7',
  min7: 'min7',
  'm7(b5)': 'min7b5',
  ø: 'min7b5',
  ø7: 'min7b5',
  madd9: 'min(9)',
  'm(9)': 'min(9)',
  'm(add9)': 'min(9)',
  madd2: 'min(9)',
  m9: 'min7(9)',
  'm7(9)': 'min7(9)',
  min9: 'min7(9)',
  '-9': 'min7(9)',
  m11: 'min7(11)',
  'm7(11)': 'min7(11)',
  min11: 'min7(11)',
  '-11': 'min7(11)',
  mM7: 'minMaj7',
  'm(maj7)': 'minMaj7',
  mmaj7: 'minMaj7',
  'mMaj7': 'minMaj7',
  'm(M7)': 'minMaj7',
  mMaj9: 'minMaj7(9)',
  mM9: 'minMaj7(9)',
  'mM7(9)': 'minMaj7(9)',
  '°': 'dim',
  o: 'dim',
  '°7': 'dim7',
  dim7: 'dim7',
  'm7-5': 'min7b5',
  o7: 'dim7',
  '7sus': '7sus4',
  '7(b5)': '7b5',
  '9': '7(9)',
  '7(9)': '7(9)',
  dom9: '7(9)',
  // An 11th chord: the arranger has no such type (its 34 types are fixed by
  // the style file format), and plays it as 7sus4, the 3rd giving way to the
  // 11th as players voice it (C11 = Bb/C).
  '11': '7sus4',
  '9sus4': '7sus4',
  '9sus': '7sus4',
  '7sus2': '7sus4',
  '7(#11)': '7#11',
  '13': '7(13)',
  '7(13)': '7(13)',
  '9(13)': '7(13)',
  '7(9,13)': '7(13)',
  '7b9': '7(b9)',
  '7-9': '7(b9)',
  '7b13': '7(b13)',
  '7#9': '7(#9)',
  '7+9': '7(#9)',
  M7aug: 'maj7aug',
  'maj7#5': 'maj7aug',
  'maj7(#5)': 'maj7aug',
  'M7#5': 'maj7aug',
  aug7: '7aug',
  '7#5': '7aug',
  '7(#5)': '7aug',
  '+7': '7aug',
  '5': '1+5',
  sus: 'sus4',
};

const SUFFIX_TO_TYPE: Map<string, ChordType> = (() => {
  const map = new Map<string, ChordType>();
  for (const t of CHORD_TYPES) map.set(t, t);
  for (const [k, t] of Object.entries(SUFFIX_ALIASES)) map.set(k, t);
  for (const t of CHORD_TYPES) map.set(CHORD_SUFFIX[t], t);
  return map;
})();

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Reads a note name ("C", "F#", "Bb", "E♭") at the start of `text`: its pitch class and how many characters it used. */
function readNote(text: string): { pc: number; used: number } | null {
  const letter = LETTER_PC[text.charAt(0).toUpperCase()];
  if (letter === undefined) return null;
  let pc = letter;
  let used = 1;
  for (;;) {
    const c = text.charAt(used);
    if (c === '#' || c === '♯') pc += 1;
    else if (c === 'b' || c === '♭') pc -= 1;
    else break;
    used++;
  }
  return { pc: mod12(pc), used };
}

/** Reads a chord name back ("Am7", "F#maj7", "Bb7(b9)", "C/E", "Cmaj9", "G5"). Null when it isn't one. */
export function parseChord(text: string): Chord | null {
  const t = text.trim().replace(/\s+/g, '');
  if (!t) return null;
  // The root must be a capital letter (a lowercase "b" would read as a flat).
  if (!/^[A-G]/.test(t)) return null;
  const root = readNote(t);
  if (!root) return null;
  let rest = t.slice(root.used);
  let bass: number | undefined;
  // A slash followed by a note name is a bass note ("6/9" is not).
  const slash = rest.lastIndexOf('/');
  if (slash >= 0) {
    const after = rest.slice(slash + 1);
    const b = /^[A-G]/.test(after) ? readNote(after) : null;
    if (b && b.used === after.length) {
      bass = b.pc;
      rest = rest.slice(0, slash);
    }
  }
  const type = SUFFIX_TO_TYPE.get(rest);
  if (!type) return null;
  const chord: Chord = { root: root.pc, type };
  if (bass !== undefined && bass !== root.pc) chord.bass = bass;
  return chord;
}

// ---------------------------------------------------------------- bars and charts

/** What holds the chord before for a beat in a bar ("C . . G": C for three beats, G on the fourth). */
export const HOLD = '.';

/**
 * Reads the chords of one bar as written: names separated by spaces ("F G"),
 * with "." or "/" holding the chord before for that slot. Each slot is one of
 * the bar's chords; the song spreads them evenly over its beats. Returns the
 * slots (a Chord, or null for a hold) or null when a name can't be read.
 */
export function parseBar(text: string): (Chord | null)[] | null {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const out: (Chord | null)[] = [];
  for (const t of tokens) {
    if (t === '.' || t === '/' || t === '-') {
      out.push(null);
      continue;
    }
    const c = parseChord(t);
    if (!c) return null;
    out.push(c);
  }
  return out;
}

/**
 * A bar's chords written the standard way ("F G", "C . . G7", "C/E"), or ""
 * for a bar that only holds the chord before (or can't be read). Holds at the
 * end are dropped, so "C ." is just "C"; at most `maxSlots` slots are kept.
 */
export function normalizeBar(text: string, maxSlots = 8): string {
  const slots = parseBar(text);
  if (!slots) return '';
  const kept = slots.slice(0, Math.max(1, maxSlots));
  while (kept.length && kept[kept.length - 1] === null) kept.pop();
  if (!kept.length) return '';
  return kept.map((c) => (c ? chordName(c) : HOLD)).join(' ');
}

export interface ChartReading {
  /** One entry a bar, written as normalizeBar writes it ("" keeps the chord before). */
  bars: string[];
  /** Words that are not chords (left out). */
  unread: string[];
}

/**
 * Reads a chord chart pasted as text. Bars are separated by "|" ("| C | Am |
 * F G | G7 |"), chords in a bar by spaces; an empty bar keeps the chord
 * before and "%" repeats the bar before. Repeat signs ("|:", ":|", "||") are
 * read as bar lines. A line with no bar lines at all ("C G Am F") is one bar
 * a chord. Lines can be joined or separate; anything that isn't a chord is
 * listed in `unread` and skipped.
 */
export function parseChart(text: string): ChartReading {
  const bars: string[] = [];
  const unread: string[] = [];
  const readBar = (raw: string) => {
    const words: string[] = [];
    for (const w of raw.trim().split(/\s+/).filter(Boolean)) {
      if (w === '%') {
        words.length = 0;
        words.push(bars[bars.length - 1] ?? '');
        continue;
      }
      if (w === '.' || w === '/' || w === '-') {
        words.push(HOLD);
        continue;
      }
      const c = parseChord(w.replace(/^[([]+|[)\],;]+$/g, '') || w);
      if (c) words.push(chordName(c));
      else unread.push(w);
    }
    return normalizeBar(words.join(' '));
  };
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const clean = line.replace(/:?\|\|?:?/g, '|').trim();
    if (!clean) continue;
    if (!clean.includes('|')) {
      for (const w of clean.split(/\s+/)) {
        const before = unread.length;
        const bar = readBar(w);
        if (unread.length === before) bars.push(bar);
      }
      continue;
    }
    const parts = clean.split('|');
    // The text before the first bar line and after the last is not a bar unless it has chords.
    parts.forEach((p, i) => {
      if ((i === 0 || i === parts.length - 1) && !p.trim()) return;
      bars.push(readBar(p));
    });
  }
  return { bars, unread };
}

// ---------------------------------------------------------------- detection

/** How the arranger reads chords from the left hand. */
export type FingeringMode = 'fingered' | 'fingered-on-bass' | 'single-finger' | 'ai-fingered';

/**
 * The key sets Fingered accepts for each type, as pitch classes above the
 * root: the full chord, then the forms Yamaha's chord chart lets you play with
 * a note left out (the notes in brackets in the chart: the 5th of most 7th and
 * 9th chords, the 3rd of 6 / maj7 / 7, the 9th and 7th of m7(11)). The #11
 * chords also accept the 9th, as the chart shows.
 */
const RECOGNIZED: Record<ChordType, number[][]> = {
  maj: [[0, 4, 7]],
  add9: [[0, 2, 4, 7]],
  maj6: [
    [0, 4, 7, 9],
    [0, 7, 9],
  ],
  'maj6(9)': [
    [0, 2, 4, 7, 9],
    [0, 2, 4, 9],
  ],
  maj7: [
    [0, 4, 7, 11],
    [0, 4, 11],
    [0, 7, 11],
  ],
  'maj7(9)': [
    [0, 2, 4, 7, 11],
    [0, 2, 4, 11],
  ],
  'maj7#11': [
    [0, 4, 6, 7, 11],
    [0, 2, 4, 6, 7, 11],
    [0, 2, 4, 6, 11],
  ],
  aug: [[0, 4, 8]],
  maj7aug: [
    [0, 4, 8, 11],
    [0, 8, 11],
  ],
  sus4: [[0, 5, 7]],
  sus2: [[0, 2, 7]],
  min: [[0, 3, 7]],
  'min(9)': [[0, 2, 3, 7]],
  min6: [[0, 3, 7, 9]],
  min7: [
    [0, 3, 7, 10],
    [0, 3, 10],
  ],
  'min7(9)': [
    [0, 2, 3, 7, 10],
    [0, 2, 3, 10],
  ],
  'min7(11)': [
    [0, 2, 3, 5, 7, 10],
    [0, 3, 5, 7, 10],
    [0, 2, 3, 5, 7],
    [0, 3, 5, 7],
  ],
  minMaj7: [
    [0, 3, 7, 11],
    [0, 3, 11],
  ],
  'minMaj7(9)': [
    [0, 2, 3, 7, 11],
    [0, 2, 3, 11],
  ],
  min7b5: [[0, 3, 6, 10]],
  dim: [[0, 3, 6]],
  dim7: [[0, 3, 6, 9]],
  '7': [
    [0, 4, 7, 10],
    [0, 4, 10],
    [0, 7, 10],
  ],
  '7(b9)': [
    [0, 1, 4, 7, 10],
    [0, 1, 4, 10],
  ],
  '7(b13)': [[0, 4, 7, 8, 10]],
  '7(9)': [
    [0, 2, 4, 7, 10],
    [0, 2, 4, 10],
  ],
  '7#11': [
    [0, 4, 6, 7, 10],
    [0, 2, 4, 6, 7, 10],
    [0, 2, 4, 6, 10],
  ],
  '7(13)': [
    [0, 4, 7, 9, 10],
    [0, 4, 9, 10],
  ],
  '7(#9)': [
    [0, 3, 4, 7, 10],
    [0, 3, 4, 10],
  ],
  '7b5': [[0, 4, 6, 10]],
  '7aug': [[0, 4, 8, 10]],
  '7sus4': [[0, 5, 7, 10]],
  '1+5': [[0, 7]],
  '1+8': [[0]],
};

/**
 * How common each type is, used to choose between readings of the same keys.
 * Higher wins. Only the order matters.
 */
export const CHORD_COMMONNESS: Record<ChordType, number> = {
  maj: 100,
  '1+8': 99,
  min: 95,
  '7': 90,
  min7: 88,
  maj7: 85,
  '1+5': 80,
  sus4: 75,
  maj6: 70,
  '7sus4': 65,
  sus2: 62,
  min6: 60,
  add9: 59,
  min7b5: 58,
  dim7: 57,
  dim: 56,
  aug: 55,
  '7(9)': 50,
  'min7(9)': 48,
  'maj7(9)': 47,
  'min(9)': 45,
  'maj6(9)': 44,
  '7(13)': 42,
  '7(b9)': 40,
  '7(#9)': 38,
  '7aug': 36,
  minMaj7: 35,
  'min7(11)': 34,
  'maj7#11': 33,
  '7#11': 32,
  '7b5': 30,
  '7(b13)': 30,
  maj7aug: 28,
  'minMaj7(9)': 25,
};

/** Points for a reading whose root is the lowest key held (beats any commonness). */
const ROOT_IN_BASS_BONUS = 1000;
/** Points taken off for each chord note left out of the reading. */
const OMITTED_NOTE_COST = 10;

export interface ChordReading {
  root: number;
  type: ChordType;
  /** How many of the type's notes are not held (the 5th left out of a 7th, …). */
  omitted: number;
  score: number;
}

/**
 * Every way Fingered can read the pitch classes `pcs` (with `lowestPc` the
 * lowest key held), best first.
 *
 * Scoring: commonness (CHORD_COMMONNESS) + 1000 when the reading's root is the
 * lowest key − 10 for each left-out note. The bass bonus follows Yamaha's
 * chart, which reads 6, m6, m7, m7b5, 6(9), m7(11), sus2, aug and dim7 only in
 * root position: so C E G A is C6 and A C E G is Am7; C Eb G A is Cm6 and
 * A C Eb G is Am7b5; C F G is Csus4 and F C G is Fsus2; the symmetric aug and
 * dim7 take their root from the bass. When no reading has the bass as its root
 * (E G A C), the more common type wins (Am7 over C6).
 */
export function chordReadings(pcs: Iterable<number>, lowestPc: number): ChordReading[] {
  const held = new Set<number>();
  for (const p of pcs) held.add(mod12(p));
  const out: ChordReading[] = [];
  for (const root of held) {
    for (const type of CHORD_TYPES) {
      const full = RECOGNIZED[type][0]?.length ?? 0;
      for (const form of RECOGNIZED[type]) {
        if (form.length !== held.size) continue;
        if (!form.every((i) => held.has(mod12(root + i)))) continue;
        const omitted = Math.max(0, full - form.length);
        const score = CHORD_COMMONNESS[type] + (root === mod12(lowestPc) ? ROOT_IN_BASS_BONUS : 0) - OMITTED_NOTE_COST * omitted;
        out.push({ root, type, omitted, score });
        break;
      }
    }
  }
  out.sort((a, b) => b.score - a.score || a.root - b.root);
  return out;
}

function isBlackKey(pitch: number): boolean {
  return [1, 3, 6, 8, 10].includes(mod12(pitch));
}

/**
 * Yamaha Single Finger: the highest key is the root. Alone it is major; with
 * a black key to its left, minor; with a white key to its left, 7th; with both
 * a black and a white key to its left, m7. More than three keys: not a
 * single-finger chord (null).
 */
function singleFinger(keys: number[]): Chord | null {
  if (keys.length === 0 || keys.length > 3) return null;
  const root = keys[keys.length - 1] as number;
  const lower = keys.slice(0, -1);
  if (lower.some((k) => k === root)) return null;
  const black = lower.some(isBlackKey);
  const white = lower.some((k) => !isBlackKey(k));
  const type: ChordType = black && white ? 'min7' : black ? 'min' : white ? '7' : 'maj';
  return { root: mod12(root), type };
}

/** Fingered: the best reading of the held keys, or null. A lone key is not a chord. */
function fingered(keys: number[]): Chord | null {
  if (keys.length < 2) return null;
  const best = chordReadings(keys, keys[0] as number)[0];
  return best ? { root: best.root, type: best.type } : null;
}

/** Is `pc` a tension (9th, 11th, 13th, or a note the type lists above the octave) of `chord`, rather than a chord tone? */
function isTension(chord: Chord, pc: number): boolean {
  const rel = mod12(pc - chord.root);
  const intervals = CHORD_INTERVALS[chord.type];
  if (intervals.some((i) => i < 12 && i === rel) || rel === 0) return false;
  return true;
}

/**
 * Reads the chord the left hand holds.
 *
 * - `fingered`: any chord type in CHORD_TYPES, in any inversion (see
 *   chordReadings for how ties are settled). Two keys a fifth (or fourth)
 *   apart: 1+5; keys all the same note in different octaves: 1+8. A lone key,
 *   or keys that make no chord: null (the keyboard keeps the last chord).
 * - `fingered-on-bass`: as Fingered, but the lowest key is the bass: E G C →
 *   C/E, Bb C E G → C7/Bb, D C E G → C/D (a bass that would only be a tension
 *   of the full reading is taken as a slash bass under the chord above it).
 * - `single-finger`: Yamaha's one-finger rules (see singleFinger).
 * - `ai-fingered`: as Fingered, and a lone key plays its major chord.
 */
export function detectChord(heldPitches: number[], mode: FingeringMode): Chord | null {
  const keys = [...new Set(heldPitches.filter((p) => Number.isFinite(p)).map((p) => Math.round(p)))].sort((a, b) => a - b);
  if (keys.length === 0) return null;
  switch (mode) {
    case 'single-finger':
      return singleFinger(keys);
    case 'ai-fingered':
      if (keys.length === 1) return { root: mod12(keys[0] as number), type: 'maj' };
      return fingered(keys);
    case 'fingered':
      return fingered(keys);
    case 'fingered-on-bass':
      return fingeredOnBass(keys);
  }
}

function fingeredOnBass(keys: number[]): Chord | null {
  if (keys.length < 2) return null;
  const bass = mod12(keys[0] as number);
  const full = fingered(keys);
  // 1. The whole hand is a chord on the bass note.
  if (full && full.root === bass) return full;
  // 2. The whole hand is a chord in inversion, with a chord tone in the bass.
  if (full && !isTension(full, bass)) return { ...full, bass };
  // 3. A chord over a different bass note: read the keys above the bass.
  const upper = keys.slice(1).filter((k) => mod12(k) !== bass);
  const upperPcs = new Set(upper.map(mod12));
  if (upperPcs.size >= 3) {
    const best = chordReadings(upper, upper[0] as number)[0];
    if (best) return { root: best.root, type: best.type, bass };
  }
  if (full) return { ...full, bass };
  return null;
}
