// Every chord a musician can write, read exactly: "C13(b9)", "F#m7b5",
// "Bbmaj9#11", "Ebm(maj9)", "G7alt", "D/C", "A5", "Csus2", "E♭Δ7", "cm6/9".
//
// A chord read here keeps its exact notes (`tones`, semitones above the root;
// tensions above the octave, so 14 is the 9th) and its name as written, and
// also names the nearest of the keyboard's 34 chord types (`type`), which is
// what a Yamaha keyboard plays when the chord is sent to it. The app itself
// plays the exact notes (theory/follow.ts).
//
// Chord charts are read here too: bars with several chords ("F G"), holds
// ("C . . G7") and whole charts ("| C | Am | F G | G7 |").

import type { Chord, ChordType } from '../model';
import { CHORD_TYPES } from '../model';
import { CHORD_INTERVALS, chordName, mod12, noteName } from './chords';

/** A chord with its exact notes and its written name (still a Chord: `type` is the nearest keyboard type). */
export interface ExactChord extends Chord {
  /** Semitones above the root, low to high (tensions above 12: 13 = b9, 14 = 9, 17 = 11, 21 = 13). */
  tones: number[];
  /** The name as it is shown and stored ("C13(b9)", "Bb/D"). */
  name: string;
}

/** Why text is not a chord: the part that couldn't be read. */
export interface ChordError {
  error: string;
  /** The part of the text that was not understood. */
  unread: string;
}

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** A note name at the start of `t` ("C", "f#", "Bb", "E♭", "Cb", "E#"): its pitch class, its spelling and length. */
function readRoot(t: string): { pc: number; text: string; used: number } | null {
  const letter = t.charAt(0).toUpperCase();
  const base = LETTERS[letter];
  if (base === undefined) return null;
  let pc = base;
  let text = letter;
  let used = 1;
  for (;;) {
    const c = t.charAt(used);
    if (c === '#' || c === '♯') {
      pc += 1;
      text += '#';
    } else if (c === 'b' || c === '♭') {
      pc -= 1;
      text += 'b';
    } else break;
    used++;
  }
  return { pc: mod12(pc), text, used };
}

/** The numbers a tension can be written with, as semitones above the root. */
const TENSION: Record<string, number> = {
  b9: 13,
  '9': 14,
  '#9': 15,
  '11': 17,
  '#11': 18,
  b13: 20,
  '13': 21,
  b5: 6,
  '#5': 8,
};

interface Parsed {
  quality: 'maj' | 'min' | 'dim' | 'hdim' | 'aug' | 'power';
  majSeventh: boolean;
  ext: 0 | 6 | 7 | 9 | 11 | 13;
  sixNine: boolean;
  sus: 0 | 2 | 4;
  adds: number[];
  alters: number[];
  alt: boolean;
  omit3: boolean;
  omit5: boolean;
}

/** Reads what follows the root. Returns the parse, or the text that couldn't be read. */
function readSuffix(raw: string): Parsed | { unread: string } {
  // Unicode and other spellings to plain text; brackets and commas only separate.
  let s = raw
    .replace(/♭/g, 'b')
    .replace(/♯/g, '#')
    .replace(/[−–]/g, '-')
    .replace(/Δ/g, '^')
    .replace(/°/g, 'o')
    .replace(/ø/g, '%')
    .replace(/\s/g, '')
    // Words in capitals ("MAJ7", "SUS4", "Dim"): the same as in small letters ("M" alone still means major).
    .replace(/[A-Z]{2,}/g, (w) => w.toLowerCase())
    .replace(/(Sus|Dim|Aug|Add|Min|Alt|Omit|No)/g, (w) => w.toLowerCase());
  const p: Parsed = { quality: 'maj', majSeventh: false, ext: 0, sixNine: false, sus: 0, adds: [], alters: [], alt: false, omit3: false, omit5: false };
  // The keyboard's own names for its two special types.
  if (s === '1+8') return { ...p, quality: 'power', adds: [12] };
  if (s === '1+5' || s === '5' || s === '(5)') return { ...p, quality: 'power' };
  if (/^1\+2\+5$/.test(s)) return { ...p, sus: 2 };

  let i = 0;
  const rest = () => s.slice(i);
  const take = (re: RegExp): string | null => {
    const m = re.exec(rest());
    if (!m) return null;
    i += m[0].length;
    return m[0];
  };
  const skipSeps = () => {
    while (i < s.length && '(),/ '.includes(s[i]!)) i++;
  };
  const majMark = () => take(/^(major|maj|Maj|MAJ|ma|Ma|M|\^)/) !== null;

  // 1. The quality.
  if (take(/^(minor|min|mi|-)/) || (s[0] === 'm' && !/^ma(j|\d|\^)/i.test(s) && take(/^m/))) {
    p.quality = 'min';
    if (majMark()) p.majSeventh = true;
  } else if (take(/^(dim|o(?!mit))/)) p.quality = 'dim';
  else if (take(/^%/)) p.quality = 'hdim';
  else if (take(/^(aug|\+)/)) {
    p.quality = 'aug';
    if (majMark()) p.majSeventh = true;
  } else if (majMark()) p.majSeventh = true;

  // 2. The first number: 5 (power), 6, 6/9, 7, 9, 11, 13 (a 2 or 4 alone: an added note).
  const before = i;
  skipSeps();
  const bracketed = i > before;
  let num = take(/^(6\/9|69|6|7|9|11|13|5|2|4)(?!\d)/);
  // "m(9)", "C(11)": a bracketed 9, 11 or 13 straight after the quality is an added note, not a 9th chord.
  if (num && bracketed && /^(9|11|13)$/.test(num)) {
    p.adds.push(TENSION[num]!);
    num = null;
  }
  if (num) {
    if (num === '6/9' || num === '69') {
      p.ext = 6;
      p.sixNine = true;
    } else if (num === '6') p.ext = 6;
    else if (num === '5') {
      if (p.quality !== 'maj' || p.majSeventh) return { unread: num };
      p.quality = 'power';
    } else if (num === '2') p.adds.push(14);
    else if (num === '4') p.sus = 4;
    else p.ext = Number(num) as Parsed['ext'];
  }
  // "Δ" or "M" alone (CΔ, CM7 written as CM): Δ alone is a major 7th.
  if (p.majSeventh && !num && s.includes('^') && p.ext === 0) p.ext = 7;
  if (p.majSeventh && p.ext === 0 && !/\d/.test(rest())) p.majSeventh = false; // "Cmaj", "CM": a major triad
  if (p.quality === 'hdim' && p.ext === 0) p.ext = 7;

  // 3. Everything after it, in any order.
  while (i < s.length) {
    skipSeps();
    if (i >= s.length) break;
    if (take(/^sus2/)) p.sus = 2;
    else if (take(/^sus4?/)) p.sus = 4;
    else if (take(/^alt/)) p.alt = true;
    else if (take(/^(omit|no)3/)) p.omit3 = true;
    else if (take(/^(omit|no)5/)) p.omit5 = true;
    else if (take(/^(maj|Maj|M|\^)/)) {
      // "m(maj7)", "mM7", "-Δ7", "+maj7" after a quality, or "7maj"? Only before a number.
      p.majSeventh = true;
      const n = take(/^(7|9|11|13)(?!\d)/);
      if (n) p.ext = Math.max(p.ext, Number(n)) as Parsed['ext'];
      else if (p.ext === 0) p.ext = 7;
    } else if (take(/^aug/) || take(/^\+(?![0-9])/)) p.alters.push(8);
    else {
      const add = take(/^add(b9|#9|#11|b13|2|4|6|9|11|13)(?!\d)/);
      if (add) {
        const n = add.slice(3);
        p.adds.push(n === '2' ? 2 : n === '4' ? 5 : n === '6' ? 9 : TENSION[n]!);
        continue;
      }
      const alter = take(/^([b#+-])(5|9|11|13)(?!\d)/);
      if (alter) {
        const sign = alter[0] === '+' ? '#' : alter[0] === '-' ? 'b' : alter[0]!;
        const key = sign + alter.slice(1);
        const t = TENSION[key];
        if (t === undefined) return { unread: alter };
        p.alters.push(t);
        continue;
      }
      // A plain tension after the chord: "7(9)", "7(13)", "m7(11)", "9(13)".
      const plain = take(/^(9|11|13)(?!\d)/);
      if (plain) {
        p.adds.push(TENSION[plain]!);
        continue;
      }
      return { unread: rest() };
    }
  }
  return p;
}

/** The notes of a parse, as semitones above the root. */
function tonesOf(p: Parsed): number[] {
  if (p.quality === 'power') return p.adds.includes(12) ? [0, 12] : [0, 7];
  let third: number | null = p.quality === 'min' || p.quality === 'dim' || p.quality === 'hdim' ? 3 : 4;
  let fifth: number | null = p.quality === 'dim' || p.quality === 'hdim' ? 6 : p.quality === 'aug' ? 8 : 7;
  let seventh: number | null = null;
  const upper = new Set<number>();
  const hasSeventh = p.ext >= 7 || p.alt;
  if (hasSeventh) seventh = p.quality === 'dim' ? 9 : p.majSeventh ? 11 : 10;
  if (p.ext === 6) upper.add(9);
  if (p.sixNine) upper.add(14);
  if (p.ext >= 9) upper.add(14);
  if (p.ext >= 11) upper.add(17);
  if (p.ext >= 13) upper.add(21);
  // A dominant 11th is written without its 3rd (the 11th takes its place); a 13th leaves out the 11th unless minor.
  if (p.ext === 11 && p.quality === 'maj' && !p.majSeventh && !p.sus) third = null;
  if (p.ext === 13 && p.quality !== 'min') upper.delete(17);
  if (p.sus === 2) third = 2;
  if (p.sus === 4) third = 5;
  for (const a of p.adds) upper.add(a);
  // Alterations replace the plain note of the same degree.
  for (const a of p.alters) {
    if (a === 6 || a === 8) fifth = a;
    else if (a === 13 || a === 15) {
      upper.delete(14);
      upper.add(a);
    } else if (a === 18) {
      upper.delete(17);
      upper.add(18);
    } else if (a === 20) {
      upper.delete(21);
      upper.add(20);
    }
  }
  // Altered dominant: 3rd, b7, b9, #9, #11, b13; no 5th, no natural tensions.
  if (p.alt) {
    third = 4;
    seventh = 10;
    fifth = null;
    for (const n of [14, 17, 21]) upper.delete(n);
    for (const n of [13, 15, 18, 20]) upper.add(n);
  }
  if (p.omit3) third = null;
  if (p.omit5) fifth = null;
  const out = [0];
  for (const n of [third, fifth, seventh, ...upper]) if (n !== null && n !== undefined) out.push(n);
  // One note for each pitch class (the lower one kept).
  const seen = new Set<number>();
  return out
    .sort((a, b) => a - b)
    .filter((n) => {
      const pc = mod12(n);
      if (seen.has(pc) && n !== 12) return false;
      seen.add(pc);
      return true;
    });
}

/**
 * Reads any chord name. Root and bass: C D E F G A B in either case, with
 * #, b, ♯ or ♭ (Bb, A#, Cb, E#). Suffix: m, min, -, maj, M, Δ, dim, °, ø,
 * aug, +, 5, 6, 6/9, 7, 9, 11, 13, sus, sus2, sus4, add2/4/6/9/11/13,
 * b5, #5, b9, #9, #11, b13, alt, omit3/no3, omit5/no5, in any order, with or
 * without brackets ("C7(b9,#11)"). A slash and a note is the bass ("C/E",
 * and "D/C" for a chord over a bass note). Returns the chord, or why not.
 */
export function readChord(text: string): ExactChord | ChordError {
  const t = text.trim().replace(/\s+/g, '');
  if (!t) return { error: 'Empty', unread: '' };
  const root = readRoot(t);
  if (!root) return { error: 'A chord starts with its root, A to G', unread: t };
  let rest = t.slice(root.used);
  let bass: { pc: number; text: string } | null = null;
  const slash = rest.lastIndexOf('/');
  if (slash >= 0) {
    const after = rest.slice(slash + 1);
    const b = readRoot(after);
    if (b && b.used === after.length) {
      bass = b;
      rest = rest.slice(0, slash);
    } else if (!/^6\/9/.test(rest.slice(Math.max(0, slash - 1)))) return { error: 'Not a bass note', unread: '/' + after };
  }
  const p = readSuffix(rest);
  if ('unread' in p) return { error: 'Not part of a chord name', unread: p.unread };
  const tones = tonesOf(p);
  const type = nearestType(tones);
  const chord: ExactChord = { root: root.pc, type, tones, name: '' };
  if (bass && bass.pc !== root.pc) chord.bass = bass.pc;
  chord.name = root.text + cleanSuffix(rest) + (chord.bass !== undefined ? '/' + bass!.text : '');
  return chord;
}

/** The chord written in `text`, or null. */
export function parseExact(text: string): ExactChord | null {
  const c = readChord(text);
  return 'error' in c ? null : c;
}

/** The suffix as shown: unicode signs kept, spaces dropped. */
function cleanSuffix(s: string): string {
  return s.replace(/\s+/g, '');
}

// ---------------------------------------------------------------- the keyboard's types

/**
 * The nearest of the keyboard's 34 chord types to an exact chord, the way a
 * player would simplify it for an arranger: the 3rd, 5th and 7th decide the
 * family, then the most telling tension is kept (an altered 9th before an
 * #11 or b13, those before a plain 13th or 9th). Examples: C13(b9) → C7(b9),
 * C7alt → C7(#9), C9sus4 and C11 → C7sus4, Cmaj13 → Cmaj7(9), Cm13 →
 * Cm7(11), C6/9 → C6(9), Cm6/9 → Cm6, Cadd11 → C, C7(no3) → C7.
 */
export function nearestType(tones: readonly number[]): ChordType {
  const pcs = new Set(tones.map(mod12));
  const has = (n: number) => pcs.has(n);
  const low = new Set(tones.filter((t) => t < 12));
  if (tones.length === 1 || (tones.length === 2 && tones.includes(12))) return '1+8';
  const maj3 = low.has(4) || (has(4) && !low.has(3));
  const min3 = !maj3 && has(3);
  const sus4 = !maj3 && !min3 && has(5);
  const sus2 = !maj3 && !min3 && !sus4 && has(2);
  const p5 = has(7);
  const b5 = has(6) && !p5;
  const s5 = has(8) && !p5;
  const b7 = has(10);
  const M7 = has(11);
  const six = has(9) && !b7 && !M7;
  const nine = tones.includes(14) || (low.has(2) && (maj3 || min3));
  const b9 = has(1);
  const s9 = maj3 && has(3);
  const eleven = (maj3 || min3) && has(5);
  const s11 = has(6) && p5;
  const b13 = has(8) && p5;
  const thirteen = has(9) && (b7 || M7);

  if (!maj3 && !min3 && !sus4 && !sus2) {
    if (b7) return '7';
    if (M7) return 'maj7';
    return '1+5';
  }
  if (sus4 || sus2) {
    if (b7) return '7sus4';
    if (M7) return 'maj7';
    return sus4 ? 'sus4' : 'sus2';
  }
  if (min3) {
    if (b5 && has(9) && !b7) return 'dim7';
    if (b5 && b7) return 'min7b5';
    if (b5) return 'dim';
    if (M7) return nine ? 'minMaj7(9)' : 'minMaj7';
    if (b7) return eleven ? 'min7(11)' : nine || thirteen ? 'min7(9)' : 'min7';
    if (six) return 'min6';
    return nine ? 'min(9)' : 'min';
  }
  // A major 3rd.
  if (b7) {
    if (s9) return '7(#9)';
    if (b9) return '7(b9)';
    if (s5) return '7aug';
    if (b5) return '7b5';
    if (s11) return '7#11';
    if (b13) return '7(b13)';
    if (thirteen) return '7(13)';
    if (nine) return '7(9)';
    return '7';
  }
  if (M7) {
    if (s5) return 'maj7aug';
    if (s11) return 'maj7#11';
    if (nine) return 'maj7(9)';
    return 'maj7';
  }
  if (s5) return 'aug';
  if (six) return nine ? 'maj6(9)' : 'maj6';
  if (nine) return 'add9';
  return 'maj';
}

/** The chord a Yamaha keyboard plays for `chord`: the nearest type, the same root and bass. */
export function keyboardChord(chord: Chord): Chord {
  const out: Chord = { root: chord.root, type: chord.type };
  if (chord.bass !== undefined) out.bass = chord.bass;
  return out;
}

/** The notes of `chord` (semitones above its root): its exact notes, or its keyboard type's. */
export function chordTones(chord: Chord): number[] {
  const t = (chord as Partial<ExactChord>).tones;
  return t ? [...t] : [...CHORD_INTERVALS[chord.type]];
}

/** Does `chord` sound the same as its keyboard type (so the keyboard plays it exactly)? */
export function playsExactly(chord: Chord): boolean {
  const a = new Set(chordTones(chord).map(mod12));
  const b = new Set(CHORD_INTERVALS[chord.type].map(mod12));
  return a.size === b.size && [...a].every((x) => b.has(x));
}

/** A chord's name: as written, or its keyboard type's name. */
export function exactName(chord: Chord): string {
  return (chord as Partial<ExactChord>).name || chordName(chord);
}

/** The name the keyboard shows for `chord` ("C7(b9)"). */
export function keyboardName(chord: Chord): string {
  return chordName(keyboardChord(chord));
}

/** Two chords sound the same (root, bass and notes). */
export function sameNotes(a: Chord, b: Chord): boolean {
  if (a.root !== b.root || a.bass !== b.bass) return false;
  const x = chordTones(a);
  const y = chordTones(b);
  return x.length === y.length && x.every((n, i) => n === y[i]);
}

/** The pitch classes of `chord` (root first), with the bass note first when there is one. */
export function exactPitchClasses(chord: Chord): number[] {
  const out: number[] = [];
  for (const i of chordTones(chord)) {
    const pc = mod12(chord.root + i);
    if (!out.includes(pc)) out.push(pc);
  }
  if (chord.bass !== undefined && !out.includes(mod12(chord.bass))) out.unshift(mod12(chord.bass));
  return out;
}

/** The notes of a chord spelled for the screen ("C E G Bb Db"). */
export function toneNames(chord: Chord): string[] {
  return chordTones(chord).map((i) => noteName(chord.root + i));
}

// ---------------------------------------------------------------- every chord, for the picker

/** Every chord suffix the picker lists, by group (each one reads back with readChord). */
export const ALL_CHORDS: { title: string; suffixes: string[] }[] = [
  { title: 'Major', suffixes: ['', '6', '6/9', 'maj7', 'maj9', 'maj11', 'maj13', 'maj7#11', 'maj9#11', 'add9', 'add2', 'add4', 'add11', '5'] },
  { title: 'Minor', suffixes: ['m', 'm6', 'm6/9', 'm7', 'm9', 'm11', 'm13', 'madd9', 'm(maj7)', 'm(maj9)', 'm7b9', 'm7#5'] },
  {
    title: 'Dominant',
    suffixes: ['7', '9', '11', '13', '7b5', '7#5', '7b9', '7#9', '7#11', '7b13', '9b5', '9#5', '9#11', '13b9', '13#11', '7b9#9', '7b9b13', '7alt'],
  },
  { title: 'Suspended', suffixes: ['sus2', 'sus4', '7sus4', '9sus4', '13sus4', '7sus2', '7(no3)'] },
  { title: 'Dim / Aug', suffixes: ['dim', 'dim7', 'm7b5', 'm9b5', 'aug', 'aug7', 'augmaj7', 'aug9'] },
];

/**
 * Chord names that start like `text` (the root and the start of the suffix):
 * suggestions while typing. "Am" → Am, Am6, Am7, Am9, …; "G7" → G7, G7b5, ….
 */
export function suggestChords(text: string, limit = 8): string[] {
  const t = text.trim();
  const root = readRoot(t);
  if (!root) return [];
  const slash = t.indexOf('/', root.used);
  if (slash >= 0 && !/6\/9?$/.test(t.slice(0, slash + 2))) return [];
  const raw = t.slice(root.used);
  const typed = raw.toLowerCase();
  // A lone "m" is minor: don't offer the "maj" chords for it.
  const minor = /^(m|-)$/.test(raw);
  const out: string[] = [];
  for (const g of ALL_CHORDS)
    for (const s of g.suffixes)
      if ((s.toLowerCase().startsWith(typed) || (raw === '-' && s.startsWith('m'))) && !(minor && /^maj/.test(s)) && !out.includes(root.text + s)) {
        out.push(root.text + s);
        if (out.length >= limit) return out;
      }
  return out;
}

// ---------------------------------------------------------------- bars and charts

/** What holds the chord before for a beat in a bar ("C . . G": C for three beats, G on the fourth). */
export const HOLD = '.';

/**
 * Reads the chords of one bar as written: names separated by spaces ("F G"),
 * with "." or "/" holding the chord before for that slot. Each slot is one of
 * the bar's chords; the song spreads them evenly over its beats. Returns the
 * slots (a chord, or null for a hold) or null when a name can't be read.
 */
export function parseBar(text: string): (ExactChord | null)[] | null {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const out: (ExactChord | null)[] = [];
  for (const t of tokens) {
    if (t === '.' || t === '/' || t === '-') {
      out.push(null);
      continue;
    }
    const c = parseExact(t);
    if (!c) return null;
    out.push(c);
  }
  return out;
}

/**
 * A bar's chords written the standard way ("F G", "C . . G7", "C/E"), or ""
 * for a bar that only holds the chord before (or can't be read). Each name
 * keeps its spelling (its root capitalized: "am7" → "Am7"); holds at the end
 * are dropped, so "C ." is just "C"; at most `maxSlots` slots are kept.
 */
export function normalizeBar(text: string, maxSlots = 8): string {
  const slots = parseBar(text);
  if (!slots) return '';
  const kept = slots.slice(0, Math.max(1, maxSlots));
  while (kept.length && kept[kept.length - 1] === null) kept.pop();
  if (!kept.length) return '';
  return kept.map((c) => (c ? c.name : HOLD)).join(' ');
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
      const c = parseExact(w) ?? parseExact(w.replace(/^[[]+|[\],;]+$/g, ''));
      if (c) words.push(c.name);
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

// ---------------------------------------------------------------- the keyboard's chord events

/**
 * A Yamaha XF chord meta event for `chord` (its nearest keyboard type), for
 * a MIDI song file: FF 7F 07 43 7B 01 cr ct bn bt. A Yamaha keyboard shows
 * the chord on its screen while the song plays. cr / bn: the note (C = 1 …
 * B = 7) with its sharp or flat in the high nibble (2 = b, 3 = natural, 4 =
 * #); ct: the chord type (the model's CHORD_TYPES order, 0 = major … 33 =
 * 1+2+5, as in the style file's CASM); bn / bt are 7F when there is no
 * different bass note, bt is 7F (a bass note alone) otherwise.
 */
export function xfChordEvent(chord: Chord): number[] {
  const note = (pc: number) => {
    const name = noteName(pc);
    const letter = 'CDEFGAB'.indexOf(name.charAt(0)) + 1;
    const acc = name.length > 1 ? (name.charAt(1) === '#' ? 4 : 2) : 3;
    return (acc << 4) | letter;
  };
  const bass = chord.bass !== undefined && mod12(chord.bass) !== mod12(chord.root) ? note(chord.bass) : 0x7f;
  return [0xff, 0x7f, 0x07, 0x43, 0x7b, 0x01, note(chord.root), CHORD_TYPES.indexOf(chord.type), bass, 0x7f];
}
