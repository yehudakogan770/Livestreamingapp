import { describe, expect, it } from 'vitest';
import type { Chord, Note } from '../model';
import { CHORD_TYPES } from '../model';
import { BASS_HIGH, BASS_LOW, SOURCE_CHORD, chordRoles, fitNote, fitSection, rootShift } from './transpose';
import { chordPitchClasses } from './chords';

const C = (type: Chord['type'], root = 0, bass?: number): Chord => (bass === undefined ? { root, type } : { root, type, bass });
const Am7 = C('min7', 9);
const G7 = C('7', 7);
const F = C('maj', 5);
const Dm7b5 = C('min7b5', 2);

/** A CMaj7 voicing: C4 E4 G4 B4. */
const CMAJ7 = [60, 64, 67, 71];
/** The C major scale from C4. */
const SCALE = [60, 62, 64, 65, 67, 69, 71];

const fit = (pitches: number[], target: Chord, follow: 'chord' | 'melody' | 'bass') => pitches.map((p) => fitNote(p, SOURCE_CHORD, target, follow));

describe('fitNote: fixed', () => {
  it('never moves drums', () => {
    expect(fitNote(38, SOURCE_CHORD, G7, 'fixed')).toBe(38);
    expect(fitNote(42, undefined, C('1+5', 3), 'fixed')).toBe(42);
  });
});

describe('fitNote: chord', () => {
  it('maps CMaj7 voicings by role at the nearest octave', () => {
    expect(fit(CMAJ7, Am7, 'chord')).toEqual([57, 60, 64, 67]); // A3 C4 E4 G4
    expect(fit(CMAJ7, G7, 'chord')).toEqual([55, 59, 62, 65]); // G3 B3 D4 F4
    expect(fit(CMAJ7, F, 'chord')).toEqual([65, 69, 72, 77]); // F4 A4 C5 F5: a triad has no 7th, so B goes to the root
    expect(fit(CMAJ7, C('maj7', 5), 'chord')).toEqual([65, 69, 72, 76]); // Fmaj7: F4 A4 C5 E5
    expect(fit(CMAJ7, Dm7b5, 'chord')).toEqual([62, 65, 68, 72]); // D4 F4 Ab4 C5
    expect(fit(CMAJ7, C('maj7'), 'chord')).toEqual(CMAJ7);
    expect(fit(CMAJ7, C('maj'), 'chord')).toEqual([60, 64, 67, 72]); // the 7th becomes the root
    expect(fit(CMAJ7, C('min'), 'chord')).toEqual([60, 63, 67, 72]);
    expect(fit(CMAJ7, C('7'), 'chord')).toEqual([60, 64, 67, 70]);
    expect(fit(CMAJ7, C('maj6'), 'chord')).toEqual([60, 64, 67, 69]);
    expect(fit(CMAJ7, C('sus4'), 'chord')).toEqual([60, 65, 67, 72]);
    expect(fit(CMAJ7, C('dim7'), 'chord')).toEqual([60, 63, 66, 69]);
  });

  it('drops the 3rd and 7th over 1+5, all but the root over 1+8', () => {
    expect(fit(CMAJ7, C('1+5'), 'chord')).toEqual([60, null, 67, null]);
    expect(fit(CMAJ7, C('1+8', 2), 'chord')).toEqual([62, null, null, null]);
  });

  it('moves passing tones by scale degree', () => {
    // D over CMaj7 is the 2nd degree: B over Am7, A over G7.
    expect(fitNote(62, SOURCE_CHORD, Am7, 'chord')).toBe(59);
    expect(fitNote(62, SOURCE_CHORD, G7, 'chord')).toBe(57);
    // A (6th degree) over Am7 is F (aeolian lowers the 6th).
    expect(fitNote(69, SOURCE_CHORD, Am7, 'chord')).toBe(65);
  });

  it('keeps every voice within 6 semitones for every chord on every root', () => {
    for (let root = 0; root < 12; root++) {
      for (const type of CHORD_TYPES) {
        const target = C(type, root);
        const pcs = chordPitchClasses(target);
        for (const p of [...CMAJ7, 62, 65, 69, 48, 52, 55, 59]) {
          const out = fitNote(p, SOURCE_CHORD, target, 'chord');
          if (out === null) continue;
          expect(Math.abs(out - p)).toBeLessThanOrEqual(6);
          // Chord tones land on chord tones.
          if (CMAJ7.includes(p)) expect(pcs).toContain(((out % 12) + 12) % 12);
        }
      }
    }
  });

  it('respects range limits', () => {
    expect(fitNote(71, SOURCE_CHORD, C('maj'), 'chord', { highLimit: 70 })).toBe(60);
    expect(fitNote(60, SOURCE_CHORD, G7, 'chord', { lowLimit: 60 })).toBe(67);
  });

  it('breaks ties toward the previous pitch', () => {
    // B over G7 → F: 65 and 77 are both 6 away.
    expect(fitNote(71, SOURCE_CHORD, G7, 'chord')).toBe(65);
    expect(fitNote(71, SOURCE_CHORD, G7, 'chord', { prev: 76 })).toBe(77);
  });
});

describe('fitNote: melody', () => {
  it('moves by the root and bends degrees to the chord scale', () => {
    expect(fit(SCALE, Am7, 'melody')).toEqual([57, 59, 60, 62, 64, 65, 67]); // A aeolian
    expect(fit(SCALE, G7, 'melody')).toEqual([55, 57, 59, 60, 62, 64, 65]); // G mixolydian
    expect(fit(SCALE, F, 'melody')).toEqual([65, 67, 69, 70, 72, 74, 76]); // F ionian
    expect(fit(SCALE, Dm7b5, 'melody')).toEqual([62, 64, 65, 67, 68, 70, 72]);
    expect(fit(SCALE, C('min'), 'melody')).toEqual([60, 62, 63, 65, 67, 68, 70]); // minor lowers 3, 6, 7
    expect(fit(SCALE, C('dim'), 'melody')).toEqual([60, 62, 63, 65, 66, 68, 69]);
    expect(fit(SCALE, C('aug'), 'melody')).toEqual([60, 62, 64, 65, 68, 69, 71]);
  });

  it('keeps chromatic notes next to the degree below', () => {
    expect(fitNote(61, SOURCE_CHORD, G7, 'melody')).toBe(56); // C# → G#
    expect(fitNote(66, SOURCE_CHORD, Am7, 'melody')).toBe(63); // F# → D#
  });

  it('never drops a note', () => {
    expect(fit(SCALE, C('1+5', 4), 'melody').every((p) => p !== null)).toBe(true);
  });
});

describe('fitNote: bass', () => {
  const line = [36, 40, 43, 47, 48]; // C2 E2 G2 B2 C3
  it('moves the line by the root, bending scale notes', () => {
    expect(fit(line, Am7, 'bass')).toEqual([33, 36, 40, 43, 45]);
    expect(fit(line, G7, 'bass')).toEqual([31, 35, 38, 41, 43]);
    expect(fit(line, F, 'bass')).toEqual([41, 45, 48, 52, 53]);
  });

  it('plays the slash bass where the line plays the root', () => {
    expect(fit(line, C('maj', 0, 4), 'bass')).toEqual([40, 40, 43, 47, 52]); // C/E
    expect(fit(line, C('maj', 0, 7), 'bass')).toEqual([31, 40, 43, 47, 43]); // C/G
  });

  it('stays in the bass range E1–G3', () => {
    for (let root = 0; root < 12; root++) {
      for (const type of CHORD_TYPES) {
        for (const p of [24, 36, 43, 48, 55, 60, 72]) {
          const out = fitNote(p, SOURCE_CHORD, C(type, root, (root + 7) % 12), 'bass') as number;
          expect(out).toBeGreaterThanOrEqual(BASS_LOW);
          expect(out).toBeLessThanOrEqual(BASS_HIGH);
        }
      }
    }
  });
});

describe('fitSection', () => {
  const n = (id: string, pitch: number, start: number, length = 240): Note => ({ id, pitch, start, length, velocity: 100 });

  it('keeps ids, drops what the chord drops and removes duplicates at the same start', () => {
    const notes = [n('a', 60, 0), n('b', 64, 0), n('c', 67, 0), n('d', 71, 0, 480), n('e', 72, 0)];
    const out = fitSection(notes, 'chord', SOURCE_CHORD, C('maj'), {});
    // B → C5 lands on top of C5: one note, as long as the longer one.
    expect(out.map((x) => [x.id, x.pitch, x.length])).toEqual([
      ['a', 60, 240],
      ['b', 64, 240],
      ['c', 67, 240],
      ['d', 72, 480],
    ]);
    const power = fitSection(notes, 'chord', SOURCE_CHORD, C('1+5', 7), {});
    expect(power.map((x) => x.id)).toEqual(['a', 'c', 'e']);
    expect(notes[0]?.pitch).toBe(60); // the input is not changed
  });

  it('works with a source other than CMaj7', () => {
    const out = fitSection([n('a', 57, 0), n('b', 60, 0), n('c', 64, 0)], 'chord', C('min', 9), C('maj', 9), {});
    expect(out.map((x) => x.pitch)).toEqual([57, 61, 64]);
  });
});

describe('helpers', () => {
  it('root shift runs −5…+6', () => {
    expect(rootShift(0, 7)).toBe(-5);
    expect(rootShift(0, 6)).toBe(6);
    expect(rootShift(0, 5)).toBe(5);
    expect(rootShift(9, 0)).toBe(3);
  });

  it('names chord roles', () => {
    expect(chordRoles('maj7')).toEqual({ root: 0, third: 4, fifth: 7, seventh: 11 });
    expect(chordRoles('sus2')).toEqual({ root: 0, third: 2, fifth: 7 });
    expect(chordRoles('1+5')).toEqual({ root: 0, fifth: 7 });
  });
});
