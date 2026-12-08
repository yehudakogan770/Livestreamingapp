import { describe, expect, it } from 'vitest';
import type { Chord } from '../model';
import { CHORD_TYPES } from '../model';
import { CHORD_INTERVALS, chordName } from './chords';
import {
  ALL_CHORDS,
  exactName,
  exactPitchClasses,
  keyboardName,
  nearestType,
  normalizeBar,
  parseBar,
  parseChart,
  parseExact,
  playsExactly,
  readChord,
  suggestChords,
  toneNames,
  xfChordEvent,
} from './chordSpec';
import { fitExact } from './follow';
import { fitNote } from './transpose';

/** Every spelling and its exact notes (semitones above the root). */
const SPELLINGS: [string, number[]][] = [
  ['', [0, 4, 7]],
  ['M', [0, 4, 7]],
  ['maj', [0, 4, 7]],
  ['major', [0, 4, 7]],
  ['5', [0, 7]],
  ['(no3)', [0, 7]],
  ['omit3', [0, 7]],
  ['6', [0, 4, 7, 9]],
  ['6/9', [0, 4, 7, 9, 14]],
  ['69', [0, 4, 7, 9, 14]],
  ['6(9)', [0, 4, 7, 9, 14]],
  ['add2', [0, 2, 4, 7]],
  ['add4', [0, 4, 5, 7]],
  ['add9', [0, 4, 7, 14]],
  ['2', [0, 4, 7, 14]],
  ['add11', [0, 4, 7, 17]],
  ['maj7', [0, 4, 7, 11]],
  ['M7', [0, 4, 7, 11]],
  ['Maj7', [0, 4, 7, 11]],
  ['MAJ7', [0, 4, 7, 11]],
  ['ma7', [0, 4, 7, 11]],
  ['Δ', [0, 4, 7, 11]],
  ['Δ7', [0, 4, 7, 11]],
  ['^7', [0, 4, 7, 11]],
  ['maj9', [0, 4, 7, 11, 14]],
  ['Δ9', [0, 4, 7, 11, 14]],
  ['maj11', [0, 4, 7, 11, 14, 17]],
  ['maj13', [0, 4, 7, 11, 14, 21]],
  ['maj7#11', [0, 4, 7, 11, 18]],
  ['maj7(#11)', [0, 4, 7, 11, 18]],
  ['maj9#11', [0, 4, 7, 11, 14, 18]],
  ['maj7#5', [0, 4, 8, 11]],
  ['m', [0, 3, 7]],
  ['min', [0, 3, 7]],
  ['mi', [0, 3, 7]],
  ['-', [0, 3, 7]],
  ['minor', [0, 3, 7]],
  ['MIN', [0, 3, 7]],
  ['m6', [0, 3, 7, 9]],
  ['-6', [0, 3, 7, 9]],
  ['m6/9', [0, 3, 7, 9, 14]],
  ['m7', [0, 3, 7, 10]],
  ['-7', [0, 3, 7, 10]],
  ['min7', [0, 3, 7, 10]],
  ['m9', [0, 3, 7, 10, 14]],
  ['m7(9)', [0, 3, 7, 10, 14]],
  ['m11', [0, 3, 7, 10, 14, 17]],
  ['m13', [0, 3, 7, 10, 14, 17, 21]],
  ['madd9', [0, 3, 7, 14]],
  ['m(add9)', [0, 3, 7, 14]],
  ['m(9)', [0, 3, 7, 14]],
  ['m(maj7)', [0, 3, 7, 11]],
  ['mM7', [0, 3, 7, 11]],
  ['mMaj7', [0, 3, 7, 11]],
  ['-Δ7', [0, 3, 7, 11]],
  ['minmaj7', [0, 3, 7, 11]],
  ['m(maj9)', [0, 3, 7, 11, 14]],
  ['mMaj7(9)', [0, 3, 7, 11, 14]],
  ['m7b5', [0, 3, 6, 10]],
  ['m7(b5)', [0, 3, 6, 10]],
  ['m7-5', [0, 3, 6, 10]],
  ['ø', [0, 3, 6, 10]],
  ['ø7', [0, 3, 6, 10]],
  ['m9b5', [0, 3, 6, 10, 14]],
  ['dim', [0, 3, 6]],
  ['°', [0, 3, 6]],
  ['o', [0, 3, 6]],
  ['dim7', [0, 3, 6, 9]],
  ['°7', [0, 3, 6, 9]],
  ['o7', [0, 3, 6, 9]],
  ['aug', [0, 4, 8]],
  ['+', [0, 4, 8]],
  ['(#5)', [0, 4, 8]],
  ['aug7', [0, 4, 8, 10]],
  ['+7', [0, 4, 8, 10]],
  ['7#5', [0, 4, 8, 10]],
  ['7+5', [0, 4, 8, 10]],
  ['7aug', [0, 4, 8, 10]],
  ['augmaj7', [0, 4, 8, 11]],
  ['+maj7', [0, 4, 8, 11]],
  ['maj7aug', [0, 4, 8, 11]],
  ['aug9', [0, 4, 8, 10, 14]],
  ['sus2', [0, 2, 7]],
  ['sus4', [0, 5, 7]],
  ['sus', [0, 5, 7]],
  ['7sus4', [0, 5, 7, 10]],
  ['7sus', [0, 5, 7, 10]],
  ['7sus2', [0, 2, 7, 10]],
  ['9sus4', [0, 5, 7, 10, 14]],
  ['9sus', [0, 5, 7, 10, 14]],
  ['13sus4', [0, 5, 7, 10, 14, 21]],
  ['7', [0, 4, 7, 10]],
  ['9', [0, 4, 7, 10, 14]],
  ['7(9)', [0, 4, 7, 10, 14]],
  ['11', [0, 7, 10, 14, 17]],
  ['13', [0, 4, 7, 10, 14, 21]],
  ['7(13)', [0, 4, 7, 10, 21]],
  ['7b5', [0, 4, 6, 10]],
  ['7(b5)', [0, 4, 6, 10]],
  ['7-5', [0, 4, 6, 10]],
  ['7b9', [0, 4, 7, 10, 13]],
  ['7(b9)', [0, 4, 7, 10, 13]],
  ['7-9', [0, 4, 7, 10, 13]],
  ['7♭9', [0, 4, 7, 10, 13]],
  ['7#9', [0, 4, 7, 10, 15]],
  ['7♯9', [0, 4, 7, 10, 15]],
  ['7+9', [0, 4, 7, 10, 15]],
  ['7#11', [0, 4, 7, 10, 18]],
  ['7(#11)', [0, 4, 7, 10, 18]],
  ['7b13', [0, 4, 7, 10, 20]],
  ['7(b13)', [0, 4, 7, 10, 20]],
  ['9b5', [0, 4, 6, 10, 14]],
  ['9#5', [0, 4, 8, 10, 14]],
  ['9#11', [0, 4, 7, 10, 14, 18]],
  ['13b9', [0, 4, 7, 10, 13, 21]],
  ['13(b9)', [0, 4, 7, 10, 13, 21]],
  ['13#11', [0, 4, 7, 10, 14, 18, 21]],
  ['7b9#9', [0, 4, 7, 10, 13, 15]],
  ['7(b9,#11)', [0, 4, 7, 10, 13, 18]],
  ['7b9b13', [0, 4, 7, 10, 13, 20]],
  ['7alt', [0, 4, 10, 13, 15, 18, 20]],
  ['alt', [0, 4, 10, 13, 15, 18, 20]],
  ['7(no3)', [0, 7, 10]],
  ['7no5', [0, 4, 10]],
  ['1+8', [0, 12]],
  ['1+5', [0, 7]],
];

/** Every way to write each of the 12 roots. */
const ROOTS: [string, number][] = [
  ['C', 0],
  ['c', 0],
  ['B#', 0],
  ['C#', 1],
  ['Db', 1],
  ['D♭', 1],
  ['D', 2],
  ['d', 2],
  ['D#', 3],
  ['Eb', 3],
  ['eb', 3],
  ['E', 4],
  ['Fb', 4],
  ['F', 5],
  ['E#', 5],
  ['F#', 6],
  ['F♯', 6],
  ['Gb', 6],
  ['G', 7],
  ['G#', 8],
  ['Ab', 8],
  ['A', 9],
  ['a', 9],
  ['A#', 10],
  ['Bb', 10],
  ['bb', 10],
  ['B', 11],
  ['Cb', 11],
];

const pcsOf = (root: number, tones: number[]) => tones.map((t) => (root + t) % 12);

describe('reading every chord a musician writes', () => {
  for (const [suffix, tones] of SPELLINGS) {
    it(`reads "C${suffix}" exactly`, () => {
      const c = readChord('C' + suffix);
      expect('error' in c ? c : c.tones).toEqual(tones);
    });
  }

  it('reads every spelling on every root, in every way of writing the root', () => {
    for (const [r, pc] of ROOTS) {
      for (const [suffix, tones] of SPELLINGS) {
        const c = parseExact(r + suffix);
        expect(c, r + suffix).not.toBeNull();
        expect(c!.root).toBe(pc);
        expect(exactPitchClasses(c!)).toEqual([...new Set(pcsOf(pc, tones))]);
      }
    }
  });

  it('reads slash chords and chords over a bass note', () => {
    expect(parseExact('C/E')).toMatchObject({ root: 0, bass: 4, tones: [0, 4, 7], name: 'C/E' });
    expect(parseExact('D/C')).toMatchObject({ root: 2, bass: 0, tones: [0, 4, 7] });
    expect(parseExact('Am7/G')).toMatchObject({ root: 9, bass: 7, type: 'min7' });
    expect(parseExact('C6/9/E')).toMatchObject({ root: 0, bass: 4, tones: [0, 4, 7, 9, 14] });
    expect(parseExact('Bbmaj7/f')).toMatchObject({ root: 10, bass: 5, name: 'Bbmaj7/F' });
    expect(parseExact('C/C')).not.toHaveProperty('bass');
    expect(exactPitchClasses(parseExact('D/C')!)).toEqual([0, 2, 6, 9]);
  });

  it('keeps the name as written, its root in capitals', () => {
    expect(parseExact('cmaj7')!.name).toBe('Cmaj7');
    expect(parseExact('bbm7')!.name).toBe('Bbm7');
    expect(parseExact('E♭Δ7')!.name).toBe('EbΔ7');
    expect(parseExact('F#m7b5')!.name).toBe('F#m7b5');
    expect(parseExact(' G 7 ( b9 ) ')!.name).toBe('G7(b9)');
  });

  it('says what could not be read', () => {
    expect(readChord('Cxyz')).toMatchObject({ unread: 'xyz' });
    expect(readChord('C7(b9,x)')).toMatchObject({ unread: 'x)' });
    expect(readChord('Hm7')).toMatchObject({ error: 'A chord starts with its root, A to G' });
    expect(readChord('C/Q')).toMatchObject({ unread: '/Q' });
    expect(readChord('')).toMatchObject({ error: 'Empty' });
    expect(parseExact('Verse:')).toBeNull();
  });

  it('reads every name the picker lists, and every keyboard type by its own name', () => {
    for (const g of ALL_CHORDS) for (const s of g.suffixes) expect(parseExact('C' + s), 'C' + s).not.toBeNull();
    for (const type of CHORD_TYPES) {
      for (let root = 0; root < 12; root++) {
        const c = parseExact(chordName({ root, type }))!;
        expect(c.type).toBe(type);
        expect(c.tones).toEqual(CHORD_INTERVALS[type]);
        expect(playsExactly(c)).toBe(true);
      }
    }
  });

  it('spells the notes', () => {
    expect(toneNames(parseExact('G13b9')!)).toEqual(['G', 'B', 'D', 'F', 'Ab', 'E']);
    expect(exactName(parseExact('G13b9')!)).toBe('G13b9');
    expect(exactName({ root: 9, type: 'min7' })).toBe('Am7');
  });

  it('suggests chords while typing', () => {
    expect(suggestChords('Am')).toEqual(['Am', 'Am6', 'Am6/9', 'Am7', 'Am9', 'Am11', 'Am13', 'Amadd9']);
    expect(suggestChords('G7', 4)).toEqual(['G7', 'G7b5', 'G7#5', 'G7b9']);
    expect(suggestChords('x')).toEqual([]);
  });
});

describe('the keyboard plays the nearest of its 34 types', () => {
  const near = (name: string) => keyboardName(parseExact(name)!);
  it('maps every keyboard type to itself', () => {
    for (const type of CHORD_TYPES) expect(nearestType(CHORD_INTERVALS[type])).toBe(type);
  });
  it('simplifies the way a player would', () => {
    expect(near('C13b9')).toBe('C7(b9)');
    expect(near('C7alt')).toBe('C7(#9)');
    expect(near('C7b9#9')).toBe('C7(#9)');
    expect(near('C9#5')).toBe('C7aug');
    expect(near('C9b5')).toBe('C7b5');
    expect(near('C9#11')).toBe('C7(#11)');
    expect(near('C13#11')).toBe('C7(#11)');
    expect(near('C13')).toBe('C7(13)');
    expect(near('C11')).toBe('C7sus4');
    expect(near('C9sus4')).toBe('C7sus4');
    expect(near('C13sus4')).toBe('C7sus4');
    expect(near('C7sus2')).toBe('C7sus4');
    expect(near('Cmaj13')).toBe('Cmaj9');
    expect(near('Cmaj11')).toBe('Cmaj9');
    expect(near('Cmaj9#11')).toBe('Cmaj7(#11)');
    expect(near('Cm13')).toBe('Cm11');
    expect(near('Cm6/9')).toBe('Cm6');
    expect(near('Cm(maj9)')).toBe('CmMaj7(9)');
    expect(near('Cm9b5')).toBe('Cm7b5');
    expect(near('Cm7#5')).toBe('Cm7');
    expect(near('Cadd2')).toBe('Cadd9');
    expect(near('Cadd11')).toBe('C');
    expect(near('Cadd4')).toBe('C');
    expect(near('C7(no3)')).toBe('C7');
    expect(near('C(no3)')).toBe('C1+5');
    expect(near('Caug9')).toBe('C7aug');
    expect(near('D/C')).toBe('D/C');
    expect(near('Bb13b9/Ab')).toBe('Bb7(b9)/Ab');
  });
  it('knows which chords the keyboard plays as written', () => {
    expect(playsExactly(parseExact('C7(b9)')!)).toBe(true);
    expect(playsExactly(parseExact('C13b9')!)).toBe(false);
    expect(playsExactly(parseExact('C11')!)).toBe(false);
  });
  it('writes Yamaha XF chord events', () => {
    expect(xfChordEvent({ root: 0, type: 'maj' })).toEqual([0xff, 0x7f, 0x07, 0x43, 0x7b, 0x01, 0x31, 0, 0x7f, 0x7f]);
    expect(xfChordEvent({ root: 10, type: 'min7', bass: 8 })).toEqual([0xff, 0x7f, 0x07, 0x43, 0x7b, 0x01, 0x27, 10, 0x26, 0x7f]);
    expect(xfChordEvent({ root: 6, type: '7(b9)' })).toEqual([0xff, 0x7f, 0x07, 0x43, 0x7b, 0x01, 0x44, 25, 0x7f, 0x7f]);
  });
});

describe('bars and chord charts', () => {
  it('reads the chords of one bar', () => {
    expect(parseBar('F G')!.map((c) => c && [c.root, c.type])).toEqual([
      [5, 'maj'],
      [7, 'maj'],
    ]);
    expect(parseBar('C . . G7')!.map((c) => c && c.name)).toEqual(['C', null, null, 'G7']);
    expect(parseBar('C Xyz')).toBeNull();
    expect(normalizeBar(' am7   d9 ')).toBe('Am7 D9');
    expect(normalizeBar('C13b9 Bbmaj7#11/D')).toBe('C13b9 Bbmaj7#11/D');
    expect(normalizeBar('C . .')).toBe('C');
    expect(normalizeBar('. . G')).toBe('. . G');
    expect(normalizeBar('')).toBe('');
  });

  it('reads a pasted chart with any chords', () => {
    expect(parseChart('| C | Am | F G | G7 |')).toEqual({ bars: ['C', 'Am', 'F G', 'G7'], unread: [] });
    expect(parseChart('|: C | % | Dm7 G7 :|\n| C/E | | F | Fm6 ||')).toEqual({
      bars: ['C', 'C', 'Dm7 G7', 'C/E', '', 'F', 'Fm6'],
      unread: [],
    });
    expect(parseChart('| Cmaj9 | A7alt | Dm11 G13b9 | C6/9 |')).toEqual({ bars: ['Cmaj9', 'A7alt', 'Dm11 G13b9', 'C6/9'], unread: [] });
    expect(parseChart('| ebΔ7 | ab13 | dø G7#9 | cm(maj9) |').bars).toEqual(['EbΔ7', 'Ab13', 'Dø G7#9', 'Cm(maj9)']);
    expect(parseChart('C G Am F')).toEqual({ bars: ['C', 'G', 'Am', 'F'], unread: [] });
    expect(parseChart('Verse:\n| C | Hmm |')).toEqual({ bars: ['C', ''], unread: ['Verse:', 'Hmm'] });
    expect(parseChart('  ')).toEqual({ bars: [], unread: [] });
  });
});

describe('following the exact chord', () => {
  const CMAJ7 = { root: 0, type: 'maj7' } as const;
  const fit = (pitches: number[], name: string, follow: 'chord' | 'melody' | 'bass' = 'chord') =>
    pitches.map((p) => fitExact(p, CMAJ7, parseExact(name)!, follow));

  it('plays a keyboard type exactly as before', () => {
    for (const type of CHORD_TYPES) {
      const target: Chord = parseExact(chordName({ root: 2, type }))!;
      for (const p of [36, 48, 52, 55, 59, 60, 62, 64, 67, 71, 72])
        for (const f of ['chord', 'melody', 'bass'] as const) expect(fitExact(p, CMAJ7, target, f)).toBe(fitNote(p, CMAJ7, { root: 2, type }, f));
    }
  });

  it('voices every chord with only its own notes, on every root', () => {
    const voicing = [48, 52, 55, 59, 60, 64, 67, 71]; // C E G B in two octaves
    for (const [suffix] of SPELLINGS) {
      for (let root = 0; root < 12; root++) {
        const c = parseExact(chordName({ root, type: 'maj' }).replace(/^[A-G][#b]?/, (r) => r) + suffix)!;
        const tones = new Set(exactPitchClasses(c));
        for (const p of voicing) {
          const got = fitExact(p, CMAJ7, c, 'chord');
          if (got !== null) expect(tones.has(got % 12), `${c.name}: ${p} → ${got}`).toBe(true);
        }
      }
    }
  });

  it('puts the tensions in the upper voices', () => {
    // C E G B (C3) and C E G B (C4) over G13(b9): the upper root becomes Ab, the upper 5th becomes E.
    expect(fit([48, 52, 55, 59, 60, 64, 67, 71], 'G13b9')!.map((p) => p! % 12)).toEqual([7, 11, 2, 5, 8, 11, 4, 5]);
    // C11: no 3rd, the 11th takes its job; the upper root is the 9th.
    expect(fit([48, 52, 60], 'C11')!.map((p) => p! % 12)).toEqual([0, 5, 2]);
    // A 5th lowered (C7b5) and a 6th in place of the 7th (Cm6/9).
    expect(fit([55, 59], 'C7b5')!.map((p) => p! % 12)).toEqual([6, 10]);
    expect(fit([59, 60], 'Cm6/9')!.map((p) => p! % 12)).toEqual([9, 2]);
    // A power chord drops the 3rd.
    expect(fit([52], 'C5')).toEqual([null]);
  });

  it('bends melodies to the exact chord’s scale', () => {
    // D (the 2nd) over G7(b9) becomes Ab; F# (the #4 of C lydian? no: F, the 4th) over C7#11 becomes F#.
    expect(fit([62], 'C7b9', 'melody')[0]! % 12).toBe(1);
    expect(fit([65], 'C7#11', 'melody')[0]! % 12).toBe(6);
    // A slash chord's bass.
    expect(fit([36], 'C13/Bb', 'bass')[0]! % 12).toBe(10);
  });
});
