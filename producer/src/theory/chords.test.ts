import { describe, expect, it } from 'vitest';
import type { Chord } from '../model';
import { CHORD_TYPES } from '../model';
import { CHORD_INTERVALS, chordName, chordPitchClasses, chordReadings, detectChord, normalizeBar, parseBar, parseChart, parseChord } from './chords';

/** Keys for C-rooted `type`, with the pitch classes rotated so the `inv`-th one is lowest, stacked upward from C3. */
function voicing(pcs: number[], inv: number): number[] {
  const order = [...pcs.slice(inv), ...pcs.slice(0, inv)];
  const keys: number[] = [];
  let p = 48;
  for (const pc of order) {
    while (p % 12 !== pc) p++;
    keys.push(p);
    p++;
  }
  return keys;
}

/**
 * Inversions whose keys are exactly another chord (same notes): what Fingered
 * reads instead. A reading rooted on the lowest key wins; otherwise the more
 * common type wins.
 */
const AMBIGUOUS: Record<string, string> = {
  'maj6 inv1': 'Am7', // E G A C: no reading on E, m7 is more common than 6
  'maj6 inv2': 'Am7', // G A C E
  'maj6 inv3': 'Am7', // A C E G: Am7 in root position
  'maj6(9) inv3': 'Am11', // A D C E G
  'aug inv1': 'Eaug', // aug is symmetric: the bass names it
  'aug inv2': 'Abaug',
  'min6 inv3': 'Am7b5', // A C Eb G
  'min7 inv1': 'Eb6', // Eb G Bb C
  'min7b5 inv1': 'Ebm6', // Eb Gb Bb C
  'min7b5 inv2': 'Ebm6', // Gb Bb C Eb: no reading on Gb, m6 is more common than m7b5
  'min7b5 inv3': 'Ebm6',
  'dim7 inv1': 'Ebdim7', // dim7 is symmetric: the bass names it
  'dim7 inv2': 'F#dim7',
  'dim7 inv3': 'Adim7',
  '7b5 inv2': 'F#7b5', // C7b5 and F#7b5 are the same notes
  'sus4 inv1': 'Fsus2', // F G C
  'sus2 inv1': 'Gsus4', // D G C: no reading on D, sus4 is more common
  'sus2 inv2': 'Gsus4', // G C D
};

describe('detectChord (fingered)', () => {
  for (const type of CHORD_TYPES) {
    const pcs = [...new Set(CHORD_INTERVALS[type].map((i) => i % 12))];
    it(`reads C${type} in root position`, () => {
      const keys = type === '1+8' ? [48, 60] : voicing(pcs, 0);
      expect(detectChord(keys, 'fingered')).toEqual({ root: 0, type });
    });
    it(`reads C${type} in every inversion (or its documented twin)`, () => {
      for (let inv = 1; inv < pcs.length; inv++) {
        const got = detectChord(voicing(pcs, inv), 'fingered');
        const twin = AMBIGUOUS[`${type} inv${inv}`];
        if (twin) expect(chordName(got as Chord)).toBe(twin);
        else expect(got).toEqual({ root: 0, type });
      }
    });
  }

  it('reads every type on every root', () => {
    for (let root = 0; root < 12; root++) {
      for (const type of CHORD_TYPES) {
        const keys = CHORD_INTERVALS[type].map((i) => 48 + root + i);
        expect(detectChord(keys, 'fingered')).toEqual({ root, type });
      }
    }
  });

  it('settles the classic ambiguous cases', () => {
    expect(detectChord([60, 64, 67, 69], 'fingered')).toEqual({ root: 0, type: 'maj6' }); // C E G A
    expect(detectChord([57, 60, 64, 67], 'fingered')).toEqual({ root: 9, type: 'min7' }); // A C E G
    expect(detectChord([52, 55, 57, 60], 'fingered')).toEqual({ root: 9, type: 'min7' }); // E G A C
    expect(detectChord([60, 63, 67, 69], 'fingered')).toEqual({ root: 0, type: 'min6' }); // C Eb G A
    expect(detectChord([57, 60, 63, 67], 'fingered')).toEqual({ root: 9, type: 'min7b5' });
    expect(detectChord([60, 65, 67], 'fingered')).toEqual({ root: 0, type: 'sus4' });
    expect(detectChord([53, 60, 67], 'fingered')).toEqual({ root: 5, type: 'sus2' }); // F C G
  });

  it('reads chords with the notes the chart lets you leave out', () => {
    expect(detectChord([60, 64, 70], 'fingered')).toEqual({ root: 0, type: '7' }); // C E Bb
    expect(detectChord([60, 63, 70], 'fingered')).toEqual({ root: 0, type: 'min7' }); // C Eb Bb
    expect(detectChord([60, 64, 71], 'fingered')).toEqual({ root: 0, type: 'maj7' }); // C E B
    expect(detectChord([60, 62, 64, 70], 'fingered')).toEqual({ root: 0, type: '7(9)' }); // C D E Bb
    expect(detectChord([60, 63, 65, 67], 'fingered')).toEqual({ root: 0, type: 'min7(11)' }); // C Eb F G
  });

  it('reads two keys: fifth → 1+5, octave → 1+8, anything else → nothing', () => {
    expect(detectChord([48, 55], 'fingered')).toEqual({ root: 0, type: '1+5' });
    expect(detectChord([43, 48], 'fingered')).toEqual({ root: 0, type: '1+5' }); // G below C: still C 1+5
    expect(detectChord([48, 60], 'fingered')).toEqual({ root: 0, type: '1+8' });
    expect(detectChord([48, 60, 72], 'fingered')).toEqual({ root: 0, type: '1+8' });
    expect(detectChord([48, 52], 'fingered')).toBeNull();
  });

  it('gives nothing for a lone key or a cluster that is no chord', () => {
    expect(detectChord([60], 'fingered')).toBeNull();
    expect(detectChord([], 'fingered')).toBeNull();
    expect(detectChord([60, 61, 62], 'fingered')).toBeNull();
  });

  it('ranks readings with the bass as root first', () => {
    const r = chordReadings([0, 4, 7, 9], 0);
    expect(r[0]).toMatchObject({ root: 0, type: 'maj6' });
    expect(r[1]).toMatchObject({ root: 9, type: 'min7' });
  });
});

describe('detectChord (other modes)', () => {
  it('ai-fingered: a lone key is major, the rest as fingered', () => {
    expect(detectChord([62], 'ai-fingered')).toEqual({ root: 2, type: 'maj' });
    expect(detectChord([57, 60, 64], 'ai-fingered')).toEqual({ root: 9, type: 'min' });
  });

  it('single finger: Yamaha rules', () => {
    expect(detectChord([60], 'single-finger')).toEqual({ root: 0, type: 'maj' });
    expect(detectChord([58, 60], 'single-finger')).toEqual({ root: 0, type: 'min' }); // black key left of C
    expect(detectChord([59, 60], 'single-finger')).toEqual({ root: 0, type: '7' }); // white key left of C
    expect(detectChord([57, 58, 60], 'single-finger')).toEqual({ root: 0, type: 'min7' }); // both
    expect(detectChord([54, 55], 'single-finger')).toEqual({ root: 7, type: 'min' }); // F# then G: Gm
    expect(detectChord([53, 55, 57, 60], 'single-finger')).toBeNull();
  });

  it('fingered on bass: the lowest key is the bass', () => {
    expect(detectChord([52, 55, 60], 'fingered-on-bass')).toEqual({ root: 0, type: 'maj', bass: 4 }); // C/E
    expect(detectChord([46, 52, 55, 60], 'fingered-on-bass')).toEqual({ root: 0, type: '7', bass: 10 }); // C7/Bb
    expect(detectChord([50, 60, 64, 67], 'fingered-on-bass')).toEqual({ root: 0, type: 'maj', bass: 2 }); // C/D
    expect(detectChord([41, 60, 64, 67], 'fingered-on-bass')).toEqual({ root: 0, type: 'maj', bass: 5 }); // F C E G: C/F
    expect(detectChord([48, 52, 55], 'fingered-on-bass')).toEqual({ root: 0, type: 'maj' });
    expect(detectChord([57, 60, 64, 67], 'fingered-on-bass')).toEqual({ root: 9, type: 'min7' });
  });
});

describe('chord names', () => {
  it('names chords as charts do', () => {
    expect(chordName({ root: 0, type: 'maj' })).toBe('C');
    expect(chordName({ root: 9, type: 'min7' })).toBe('Am7');
    expect(chordName({ root: 6, type: 'maj7' })).toBe('F#maj7');
    expect(chordName({ root: 10, type: '7(b9)' })).toBe('Bb7(b9)');
    expect(chordName({ root: 0, type: 'maj', bass: 4 })).toBe('C/E');
    expect(chordName({ root: 1, type: 'min' })).toBe('Dbm');
    expect(chordName({ root: 3, type: 'maj6(9)' })).toBe('Eb6(9)');
    expect(chordName({ root: 8, type: '1+5' })).toBe('Ab1+5');
    expect(chordName({ root: 0, type: 'maj', bass: 0 })).toBe('C');
  });

  it('reads every chord it prints (round trip)', () => {
    for (let root = 0; root < 12; root++) {
      for (const type of CHORD_TYPES) {
        const c: Chord = { root, type };
        expect(parseChord(chordName(c))).toEqual(c);
        const slash: Chord = { root, type, bass: (root + 4) % 12 };
        expect(parseChord(chordName(slash))).toEqual(slash);
      }
    }
  });

  it('reads common spellings', () => {
    expect(parseChord('Cmaj9')).toEqual({ root: 0, type: 'maj7(9)' });
    expect(parseChord('G9')).toEqual({ root: 7, type: '7(9)' });
    expect(parseChord('C#m7b5')).toEqual({ root: 1, type: 'min7b5' });
    expect(parseChord('E5')).toEqual({ root: 4, type: '1+5' });
    expect(parseChord('C6/9')).toEqual({ root: 0, type: 'maj6(9)' });
    expect(parseChord('Am/G')).toEqual({ root: 9, type: 'min', bass: 7 });
    expect(parseChord('BbM7')).toEqual({ root: 10, type: 'maj7' });
    expect(parseChord('Bbm7')).toEqual({ root: 10, type: 'min7' });
    expect(parseChord('Dsus')).toEqual({ root: 2, type: 'sus4' });
    expect(parseChord(' F# ')).toEqual({ root: 6, type: 'maj' });
    expect(parseChord('Cb')).toEqual({ root: 11, type: 'maj' });
    expect(parseChord('H')).toBeNull();
    expect(parseChord('Cxyz')).toBeNull();
    expect(parseChord('')).toBeNull();
  });

  it('lists pitch classes root first', () => {
    expect(chordPitchClasses({ root: 7, type: '7' })).toEqual([7, 11, 2, 5]);
    expect(chordPitchClasses({ root: 0, type: '1+8' })).toEqual([0]);
  });
});

describe('chord types for charts', () => {
  const pcs = (name: string) => {
    const c = parseChord(name);
    return c ? chordPitchClasses(c) : null;
  };
  it('reads every common chart chord with the right notes', () => {
    expect(pcs('C6')).toEqual([0, 4, 7, 9]);
    expect(pcs('Cm6')).toEqual([0, 3, 7, 9]);
    expect(pcs('C9')).toEqual([0, 4, 7, 10, 2]);
    expect(pcs('Cm9')).toEqual([0, 3, 7, 10, 2]);
    expect(pcs('Cmaj9')).toEqual([0, 4, 7, 11, 2]);
    expect(pcs('Cadd9')).toEqual([0, 4, 7, 2]);
    expect(pcs('C7sus4')).toEqual([0, 5, 7, 10]);
    expect(pcs('Csus2')).toEqual([0, 2, 7]);
    expect(pcs('Caug')).toEqual([0, 4, 8]);
    expect(pcs('C+')).toEqual([0, 4, 8]);
    expect(pcs('Cdim7')).toEqual([0, 3, 6, 9]);
    expect(pcs('Cm7b5')).toEqual([0, 3, 6, 10]);
    expect(pcs('Cø')).toEqual([0, 3, 6, 10]);
    expect(pcs('C7b9')).toEqual([0, 4, 7, 10, 1]);
    expect(pcs('C7#9')).toEqual([0, 4, 7, 10, 3]);
    expect(pcs('C11')).toEqual([0, 5, 7, 10]);
    expect(pcs('C13')).toEqual([0, 4, 7, 10, 9]);
    expect(pcs('CmMaj7')).toEqual([0, 3, 7, 11]);
    expect(pcs('Cm(maj7)')).toEqual([0, 3, 7, 11]);
    expect(pcs('Cm11')).toEqual([0, 3, 7, 10, 2, 5]);
  });

  it('names chords the way charts write them, and reads the keyboard spellings back', () => {
    expect(chordName({ root: 7, type: '7(9)' })).toBe('G9');
    expect(chordName({ root: 9, type: 'min7(9)' })).toBe('Am9');
    expect(chordName({ root: 0, type: 'maj7(9)' })).toBe('Cmaj9');
    expect(chordName({ root: 7, type: '7(13)' })).toBe('G13');
    expect(chordName({ root: 9, type: 'min7(11)' })).toBe('Am11');
    expect(parseChord('G7(9)')).toEqual({ root: 7, type: '7(9)' });
    expect(parseChord('Am7(9)')).toEqual({ root: 9, type: 'min7(9)' });
    expect(parseChord('Am7(11)')).toEqual({ root: 9, type: 'min7(11)' });
    expect(parseChord('Am(9)')).toEqual({ root: 9, type: 'min(9)' });
    // Every type's name reads back as itself, on every root, with and without a bass note.
    for (const type of CHORD_TYPES) {
      for (let root = 0; root < 12; root++) {
        expect(parseChord(chordName({ root, type }))).toEqual({ root, type });
        const bass = (root + 4) % 12;
        expect(parseChord(chordName({ root, type, bass }))).toEqual({ root, type, bass });
      }
    }
  });

  it('reads slash chords', () => {
    expect(parseChord('C/E')).toEqual({ root: 0, type: 'maj', bass: 4 });
    expect(parseChord('Am7/G')).toEqual({ root: 9, type: 'min7', bass: 7 });
    expect(parseChord('F/C')).toEqual({ root: 5, type: 'maj', bass: 0 });
    expect(parseChord('C6/9')).toEqual({ root: 0, type: 'maj6(9)' });
    expect(parseChord('C/C')).toEqual({ root: 0, type: 'maj' });
    expect(parseChord('C/H')).toBeNull();
  });
});

describe('bars and chord charts', () => {
  it('reads the chords of one bar', () => {
    expect(parseBar('F G')).toEqual([
      { root: 5, type: 'maj' },
      { root: 7, type: 'maj' },
    ]);
    expect(parseBar('C . . G7')).toEqual([{ root: 0, type: 'maj' }, null, null, { root: 7, type: '7' }]);
    expect(parseBar('C Xyz')).toBeNull();
    expect(normalizeBar(' am7   d9 ')).toBe('');
    expect(normalizeBar(' Am7   D9 ')).toBe('Am7 D9');
    expect(normalizeBar('C . .')).toBe('C');
    expect(normalizeBar('. . G')).toBe('. . G');
    expect(normalizeBar('')).toBe('');
  });

  it('reads a pasted chart', () => {
    expect(parseChart('| C | Am | F G | G7 |')).toEqual({ bars: ['C', 'Am', 'F G', 'G7'], unread: [] });
    expect(parseChart('|: C | % | Dm7 G7 :|\n| C/E | | F | Fm6 ||')).toEqual({
      bars: ['C', 'C', 'Dm7 G7', 'C/E', '', 'F', 'Fm6'],
      unread: [],
    });
    expect(parseChart('C G Am F')).toEqual({ bars: ['C', 'G', 'Am', 'F'], unread: [] });
    expect(parseChart('Verse:\n| C | Hmm |')).toEqual({ bars: ['C', ''], unread: ['Verse:', 'Hmm'] });
    expect(parseChart('  ')).toEqual({ bars: [], unread: [] });
  });
});

describe('following new chords', () => {
  it('moves a part written over CMaj7 onto chord tones of every type, on every root, slash chords included', async () => {
    const { fitNote } = await import('./transpose');
    const voicing = [48, 52, 55, 59, 60, 64]; // C E G B C E
    for (const type of CHORD_TYPES) {
      for (let root = 0; root < 12; root++) {
        const target = { root, type, bass: (root + 7) % 12 };
        const tones = new Set(chordPitchClasses(target));
        for (const p of voicing) {
          const got = fitNote(p, { root: 0, type: 'maj7' }, target, 'chord');
          if (got !== null) expect(tones.has(got % 12)).toBe(true);
        }
        // The bass line's root goes to the slash bass.
        expect((fitNote(36, { root: 0, type: 'maj7' }, target, 'bass') as number) % 12).toBe((root + 7) % 12);
      }
    }
  });
});
