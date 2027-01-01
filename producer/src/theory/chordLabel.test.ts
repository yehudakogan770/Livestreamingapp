import { describe, expect, it } from 'vitest';
import { chordOfPitches, nameKey, nameOfPitches, pitchesAt, spellNote, spelledChordName } from './chordLabel';

const none = null;
const D = nameKey({ root: 2, scale: 'major' });
const F = nameKey({ root: 5, scale: 'major' });
const Am = nameKey({ root: 9, scale: 'minor' });
const Fs = nameKey({ root: 6, scale: 'major' });

describe('naming chosen notes', () => {
  it('names chords in root position and inversions, as slash chords', () => {
    expect(nameOfPitches([60, 64, 67], none)).toBe('C');
    expect(nameOfPitches([64, 67, 72], none)).toBe('C/E');
    expect(nameOfPitches([55, 60, 64], none)).toBe('C/G');
    expect(nameOfPitches([57, 60, 64, 67], none)).toBe('Am7');
    expect(nameOfPitches([52, 57, 60, 67], none)).toBe('Am7/E');
    // As the keyboard reads it: A C E G over C is C6.
    expect(nameOfPitches([48, 57, 60, 64, 67], none)).toBe('C6');
  });

  it('names a chord over another bass note', () => {
    // D F# A over C.
    expect(nameOfPitches([48, 62, 66, 69], none)).toBe('D7/C');
    expect(nameOfPitches([50, 60, 64, 67], none)).toBe('C/D');
  });

  it('names power chords, and nothing for one note or octaves', () => {
    expect(nameOfPitches([60, 67], none)).toBe('C5');
    expect(nameOfPitches([60], none)).toBeNull();
    expect(nameOfPitches([48, 60, 72], none)).toBeNull();
    expect(chordOfPitches([])).toBeNull();
  });

  it('spells as the key does', () => {
    // No key: chart spelling.
    expect(nameOfPitches([61, 65, 68], none)).toBe('Db');
    expect(nameOfPitches([66, 70, 73], none)).toBe('F#');
    // In D major C# is the key's own note; F# major's F# stays sharp; F major spells flats.
    expect(nameOfPitches([61, 65, 68], D)).toBe('C#');
    expect(nameOfPitches([66, 70, 73], Fs)).toBe('F#');
    expect(nameOfPitches([70, 74, 77], F)).toBe('Bb');
    // Borrowed chords in D major: the bVI and bVII are flats.
    expect(nameOfPitches([70, 74, 77], D)).toBe('Bb');
    expect(nameOfPitches([60, 64, 67], D)).toBe('C');
    // A minor's V chord and its inversion: G#, never Ab.
    expect(nameOfPitches([56, 64, 71], Am)).toBe('E/G#');
    expect(nameOfPitches([68, 71, 76], Am)).toBe('E/G#');
    // D major's V of V over its 3rd: E/G#.
    expect(nameOfPitches([56, 59, 64], D)).toBe('E/G#');
  });

  it('spells single notes and chords in a key', () => {
    expect(spellNote(10, F)).toBe('Bb');
    expect(spellNote(6, D)).toBe('F#');
    expect(spelledChordName({ root: 3, type: 'maj7' }, nameKey({ root: 10, scale: 'major' }))).toBe('Ebmaj7');
    expect(spelledChordName({ root: 2, type: 'maj', bass: 6 }, D)).toBe('D/F#');
  });
});

describe('the notes under the playhead', () => {
  it('takes the notes sounding at a tick', () => {
    const notes = [
      { id: 'a', pitch: 60, start: 0, length: 480, velocity: 90 },
      { id: 'b', pitch: 64, start: 240, length: 480, velocity: 90 },
      { id: 'c', pitch: 67, start: 480, length: 480, velocity: 90 },
    ];
    expect(pitchesAt(notes, 300)).toEqual([60, 64]);
    expect(pitchesAt(notes, 480)).toEqual([64, 67]);
  });
});
