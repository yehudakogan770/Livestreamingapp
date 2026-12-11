// Chord progressions by mood and kind of music, written as Roman numerals
// (vi–IV–I–V) so they play in any key: they fill a song part's chords
// (Song mode) or are written as chord and bass notes into a section's parts.
//
// A progression is written in a major or a minor key; played in the other
// kind of key it uses the relative key (the EDM anthem vi–IV–I–V in A minor
// is Am–F–C–G, the same chords as in C major).

import type { Chord, ChordType, Note } from '../model';
import { newId } from '../model';
import { CHORD_INTERVALS, chordName, mod12, noteName } from './chords';

export type KeyMode = 'major' | 'minor';

export const MOODS = ['EDM', 'Emotional', 'Uplifting', 'Dark', 'Trance', 'Future bass', 'House', 'Chill', 'Pop', 'Latin', 'Hip hop'] as const;
export type Mood = (typeof MOODS)[number];

export interface Progression {
  id: string;
  name: string;
  moods: readonly Mood[];
  /** The key it is written in. */
  mode: KeyMode;
  /** One bar each; two numerals in a bar change on its middle beat ("I V"). */
  bars: readonly string[];
}

export const PROGRESSIONS: readonly Progression[] = [
  { id: 'edm-anthem', name: 'EDM anthem', moods: ['EDM', 'Pop', 'Uplifting'], mode: 'major', bars: ['vi', 'IV', 'I', 'V'] },
  { id: 'festival', name: 'Festival', moods: ['EDM', 'Pop'], mode: 'major', bars: ['I', 'V', 'vi', 'IV'] },
  { id: 'big-room', name: 'Big room', moods: ['EDM', 'Dark'], mode: 'minor', bars: ['i', 'i', 'bVI', 'bVII'] },
  { id: 'progressive', name: 'Progressive house', moods: ['EDM', 'House', 'Uplifting'], mode: 'major', bars: ['IV', 'V', 'vi', 'vi'] },
  { id: 'emotional', name: 'Emotional', moods: ['Emotional', 'Pop'], mode: 'major', bars: ['IV', 'I', 'V', 'vi'] },
  { id: 'heartbreak', name: 'Heartbreak', moods: ['Emotional', 'Chill'], mode: 'major', bars: ['vi', 'V', 'IV', 'V'] },
  { id: 'bittersweet', name: 'Bittersweet', moods: ['Emotional'], mode: 'major', bars: ['I', 'iii', 'vi', 'IV'] },
  { id: 'uplifting', name: 'Uplifting', moods: ['Uplifting', 'Pop'], mode: 'major', bars: ['I', 'IV', 'vi', 'V'] },
  { id: 'sunrise', name: 'Sunrise', moods: ['Uplifting', 'Chill'], mode: 'major', bars: ['IVmaj7', 'I', 'V', 'Vsus4 V'] },
  { id: 'epic-minor', name: 'Epic minor', moods: ['Dark', 'Trance', 'EDM'], mode: 'minor', bars: ['i', 'bVI', 'bIII', 'bVII'] },
  { id: 'dark-phrygian', name: 'Dark (Phrygian)', moods: ['Dark', 'Hip hop'], mode: 'minor', bars: ['i', 'bII', 'i', 'bVII'] },
  { id: 'dark-techno', name: 'Dark techno', moods: ['Dark', 'House'], mode: 'minor', bars: ['i', 'i', 'iv', 'bVI'] },
  { id: 'villain', name: 'Villain', moods: ['Dark', 'Hip hop'], mode: 'minor', bars: ['i', 'bVI', 'V', 'V'] },
  { id: 'trance-classic', name: 'Classic trance', moods: ['Trance', 'Uplifting'], mode: 'minor', bars: ['i', 'bVI', 'bIII', 'bVII'] },
  { id: 'trance-anthem', name: 'Trance anthem', moods: ['Trance'], mode: 'minor', bars: ['bVI', 'bVII', 'i', 'i'] },
  { id: 'uplifting-trance', name: 'Uplifting trance', moods: ['Trance', 'Uplifting'], mode: 'minor', bars: ['i', 'bVII', 'bVI', 'bVII'] },
  { id: 'future-royal', name: 'Future bass (royal road)', moods: ['Future bass', 'Emotional'], mode: 'major', bars: ['IVmaj7', 'V7', 'iii7', 'vi7'] },
  { id: 'future-dreamy', name: 'Future bass (dreamy)', moods: ['Future bass', 'Chill'], mode: 'major', bars: ['Imaj7', 'iii7', 'vi7', 'IVmaj7'] },
  { id: 'future-lift', name: 'Future bass (lift)', moods: ['Future bass', 'Uplifting'], mode: 'major', bars: ['vi7', 'IVmaj7', 'Iadd9', 'V'] },
  { id: 'deep-house', name: 'Deep house', moods: ['House', 'Chill'], mode: 'minor', bars: ['i7', 'iv7', 'bVII7', 'bIIImaj7'] },
  { id: 'house-two', name: 'House two-chord', moods: ['House'], mode: 'minor', bars: ['i7', 'i7', 'iv7', 'iv7'] },
  { id: 'lofi', name: 'Lo-fi', moods: ['Chill', 'Hip hop'], mode: 'major', bars: ['ii7', 'V7', 'Imaj7', 'vi7'] },
  { id: 'pop-50s', name: 'Classic pop', moods: ['Pop'], mode: 'major', bars: ['I', 'vi', 'IV', 'V'] },
  { id: 'reggaeton', name: 'Reggaeton', moods: ['Latin', 'Pop'], mode: 'minor', bars: ['i', 'bVI', 'bIII', 'bVII'] },
  { id: 'andalusian', name: 'Andalusian', moods: ['Latin', 'Dark'], mode: 'minor', bars: ['i', 'bVII', 'bVI', 'V'] },
  { id: 'trap', name: 'Trap', moods: ['Hip hop', 'Dark'], mode: 'minor', bars: ['i', 'i', 'bVI', 'bVII'] },
  { id: 'synthwave', name: 'Synthwave', moods: ['EDM', 'Chill'], mode: 'minor', bars: ['i', 'bVII', 'bVI', 'bVII'] },
];

const NUMERALS: Record<string, number> = { I: 0, II: 2, III: 4, IV: 5, V: 7, VI: 9, VII: 11 };

/** Chord suffixes after a numeral: for an upper-case (major) numeral, then a lower-case (minor) one. */
const SUFFIXES: Record<string, [ChordType, ChordType]> = {
  '': ['maj', 'min'],
  '7': ['7', 'min7'],
  maj7: ['maj7', 'maj7'],
  '9': ['7(9)', 'min7(9)'],
  add9: ['add9', 'min(9)'],
  '6': ['maj6', 'min6'],
  sus2: ['sus2', 'sus2'],
  sus4: ['sus4', 'sus4'],
  dim: ['dim', 'dim'],
  m7b5: ['min7b5', 'min7b5'],
};

/** A numeral read: semitones above the key's root, and the chord type. Null when it isn't one. */
export function readNumeral(text: string): { degree: number; type: ChordType } | null {
  const m = /^([b#]?)(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)(.*)$/.exec(text.trim());
  if (!m) return null;
  const upper = m[2] === m[2]!.toUpperCase();
  const base = NUMERALS[m[2]!.toUpperCase()]!;
  const suffix = SUFFIXES[m[3]!];
  if (!suffix) return null;
  return { degree: mod12(base + (m[1] === 'b' ? -1 : m[1] === '#' ? 1 : 0)), type: suffix[upper ? 0 : 1] };
}

/** The root a progression written in `mode` starts from in the key `root` `keyMode`: the relative key when they differ. */
export function tonicFor(prog: Pick<Progression, 'mode'>, root: number, keyMode: KeyMode): number {
  if (prog.mode === keyMode) return mod12(root);
  return mod12(prog.mode === 'major' ? root + 3 : root - 3);
}

/** The chords of each bar of `prog` in a key (one or two a bar). */
export function progressionChords(prog: Pick<Progression, 'mode' | 'bars'>, root: number, keyMode: KeyMode): Chord[][] {
  const tonic = tonicFor(prog, root, keyMode);
  return prog.bars.map((bar) =>
    bar
      .split(/\s+/)
      .filter(Boolean)
      .map((n) => {
        const r = readNumeral(n);
        return r ? { root: mod12(tonic + r.degree), type: r.type } : { root: tonic, type: 'maj' as ChordType };
      }),
  );
}

/** The chord names of each bar ("Am", "F", "C", "G"; "Gsus4 G" for a bar with two), as Song mode stores them. */
export function progressionBars(prog: Pick<Progression, 'mode' | 'bars'>, root: number, keyMode: KeyMode): string[] {
  return progressionChords(prog, root, keyMode).map((bar) => bar.map(chordName).join(' '));
}

/** "vi – IV – I – V". */
export function numeralsText(prog: Pick<Progression, 'bars'>): string {
  return prog.bars.join(' – ');
}

/** "A minor". */
export function keyName(root: number, mode: KeyMode): string {
  return `${noteName(root)} ${mode}`;
}

// ---- Writing a progression as notes --------------------------------------------

export type ChordRhythm = 'hold' | 'eighths' | 'offbeat';
export type BassRhythm = 'hold' | 'eighths' | 'offbeat';

export const CHORD_RHYTHMS: readonly [ChordRhythm, string][] = [
  ['hold', 'Held'],
  ['eighths', 'Pumping 8ths'],
  ['offbeat', 'Off-beat stabs'],
];
export const BASS_RHYTHMS: readonly [BassRhythm, string][] = [
  ['hold', 'Held'],
  ['eighths', 'Driving 8ths'],
  ['offbeat', 'Off-beat (house)'],
];

export interface NotesOptions {
  /** Bars to fill (the progression repeats, or stops early). */
  bars: number;
  barTicks: number;
  beatsPerBar: number;
  chordRhythm: ChordRhythm;
  bassRhythm: BassRhythm;
  velocity?: number;
}

/** The chord's notes as pitch classes, each once (at most four: a tension before the 5th). */
function voiceClasses(c: Chord): number[] {
  const ivs = CHORD_INTERVALS[c.type].map((i) => i % 12);
  const unique = [...new Set(ivs)];
  if (unique.length > 4 && unique.includes(7)) unique.splice(unique.indexOf(7), 1);
  // Still more: the root, 3rd and 7th, and the first tension.
  if (unique.length > 4) unique.length = 4;
  return unique.map((i) => mod12(c.root + i));
}

/**
 * A voicing of `c` near `prev` (the fewest semitones moved from it), kept
 * between E3 and C5; with none before, the root position nearest middle C.
 */
export function voiceChord(c: Chord, prev: readonly number[] | null): number[] {
  const pcs = voiceClasses(c);
  const options: number[][] = [];
  for (let low = 52; low <= 64; low++) {
    if (!pcs.includes(mod12(low))) continue;
    const v = [low];
    for (const pc of pcs) if (pc !== mod12(low)) v.push(low + mod12(pc - low));
    v.sort((a, b) => a - b);
    if (v[v.length - 1]! <= 76) options.push(v);
  }
  const cost = (v: number[]) => {
    if (!prev?.length) return Math.abs(v[0]! - 57) + (mod12(v[0]!) === c.root ? 0 : 12);
    const centerV = v.reduce((a, b) => a + b, 0) / v.length;
    const centerP = prev.reduce((a, b) => a + b, 0) / prev.length;
    let moved = 0;
    for (const p of v) moved += Math.min(...prev.map((q) => Math.abs(q - p)));
    return moved + Math.abs(centerV - centerP) * 0.5;
  };
  return options.reduce((best, v) => (cost(v) < cost(best) ? v : best), options[0] ?? [60]);
}

/** The bass note of `c` (its slash bass, else its root) between C2 and B2. */
export function bassPitch(c: Chord): number {
  return 36 + mod12(c.bass ?? c.root);
}

/** One chord's place in a bar: its start and length in ticks. */
function slotsOf(count: number, barTicks: number, beatsPerBar: number): { at: number; len: number }[] {
  if (count <= 1) return [{ at: 0, len: barTicks }];
  const beat = barTicks / beatsPerBar;
  const half = Math.ceil(beatsPerBar / 2) * beat;
  return [
    { at: 0, len: half },
    { at: half, len: barTicks - half },
  ];
}

/** Notes in a slot by rhythm: whole, every 8th, or on each off-beat 8th. */
function rhythmHits(rhythm: ChordRhythm | BassRhythm, len: number, beat: number): { at: number; len: number }[] {
  if (rhythm === 'hold') return [{ at: 0, len }];
  const eighth = beat / 2;
  const out: { at: number; len: number }[] = [];
  for (let t = rhythm === 'offbeat' ? eighth : 0; t < len - 1; t += rhythm === 'offbeat' ? beat : eighth) {
    out.push({ at: t, len: Math.min(Math.round(eighth * 0.85), len - t) });
  }
  return out;
}

/**
 * `prog` in a key as notes for a section: chord notes (voiced smoothly from
 * one chord to the next) and a bass line, `bars` bars long, the progression
 * repeated to fill them.
 */
export function progressionNotes(prog: Pick<Progression, 'mode' | 'bars'>, root: number, keyMode: KeyMode, o: NotesOptions): { chords: Note[]; bass: Note[] } {
  const bars = progressionChords(prog, root, keyMode);
  const chords: Note[] = [];
  const bass: Note[] = [];
  const beat = o.barTicks / o.beatsPerBar;
  const vel = o.velocity ?? 92;
  let prev: number[] | null = null;
  for (let b = 0; b < o.bars && bars.length; b++) {
    const inBar = bars[b % bars.length]!;
    const slots = slotsOf(inBar.length, o.barTicks, o.beatsPerBar);
    inBar.forEach((c, i) => {
      const slot = slots[i] ?? slots[0]!;
      const start = b * o.barTicks + slot.at;
      const voicing = voiceChord(c, prev);
      prev = voicing;
      for (const h of rhythmHits(o.chordRhythm, slot.len, beat)) {
        for (const p of voicing) chords.push({ id: newId('n'), pitch: p, start: start + h.at, length: h.len, velocity: vel - 8 });
      }
      for (const h of rhythmHits(o.bassRhythm, slot.len, beat)) {
        bass.push({ id: newId('n'), pitch: bassPitch(c), start: start + h.at, length: h.len, velocity: vel });
      }
    });
  }
  return { chords, bass };
}
