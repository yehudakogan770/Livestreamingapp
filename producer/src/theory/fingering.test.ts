import { describe, expect, it } from 'vitest';
import { readChord } from './fingering';
import { chordName } from './chords';
import type { Chord, Fingering } from '../model';

// MIDI pitches: C2 (Yamaha's C1) = 36, C3 (Yamaha's C2) = 48.
const C = 48;
const name = (keys: number[], f: Fingering, prev: Chord | null = null) => {
  const c = readChord(keys, f, prev);
  return c ? chordName(c) : null;
};

describe('Single Finger (Yamaha rules)', () => {
  it('reads one key as major', () => expect(name([C], 'single-finger')).toBe('C'));
  it('reads a black key to the left as minor', () => expect(name([C - 2, C], 'single-finger')).toBe('Cm'));
  it('reads a white key to the left as 7th', () => expect(name([C - 3, C], 'single-finger')).toBe('C7'));
  it('reads a white and a black key to the left as minor 7th', () => expect(name([C - 3, C - 2, C], 'single-finger')).toBe('Cm7'));
  it('takes the highest key as the root', () => expect(name([C + 5], 'single-finger')).toBe('F'));
});

describe('Fingered', () => {
  it('reads full chords in any inversion', () => {
    expect(name([C, C + 4, C + 7], 'fingered')).toBe('C');
    expect(name([C + 4, C + 7, C + 12], 'fingered')).toBe('C');
    expect(name([C + 9, C + 12, C + 16], 'fingered')).toBe('Am');
  });
  it('gives no chord for one key', () => expect(name([C], 'fingered')).toBeNull());
});

describe('Fingered On Bass', () => {
  it('keeps the lowest key as the bass (slash chords)', () => {
    expect(name([C + 4, C + 7, C + 12], 'fingered-on-bass')).toBe('C/E');
    expect(name([C - 2, C, C + 4, C + 7], 'fingered-on-bass')).toBe('C7/Bb');
  });
  it('reads a root-position chord plainly', () => expect(name([C, C + 4, C + 7], 'fingered-on-bass')).toBe('C'));
});

describe('Multi Finger', () => {
  it('reads one key as major', () => expect(name([C + 7], 'multi-finger')).toBe('G'));
  it('reads Single Finger shapes', () => {
    expect(name([C - 2, C], 'multi-finger')).toBe('Cm');
    expect(name([C - 3, C], 'multi-finger')).toBe('C7');
    expect(name([C - 3, C - 2, C], 'multi-finger')).toBe('Cm7');
  });
  it('reads full chords as Fingered', () => {
    expect(name([C, C + 3, C + 7], 'multi-finger')).toBe('Cm');
    expect(name([C, C + 4, C + 7, C + 10], 'multi-finger')).toBe('C7');
  });
});

describe('AI Fingered', () => {
  it('reads full chords as Fingered', () => expect(name([C, C + 4, C + 7], 'ai-fingered')).toBe('C'));
  it('keeps the chord before when the keys belong to it', () => {
    expect(name([C + 4], 'ai-fingered', { root: 0, type: 'maj7' })).toBe('Cmaj7');
    expect(name([C, C + 7], 'ai-fingered', { root: 0, type: 'min' })).toBe('Cm');
  });
  it('reads one or two keys by their interval', () => {
    expect(name([C + 2], 'ai-fingered')).toBe('D');
    expect(name([C, C + 4], 'ai-fingered')).toBe('C');
    expect(name([C, C + 3], 'ai-fingered')).toBe('Cm');
    expect(name([C + 4, C + 12], 'ai-fingered')).toBe('C');
    expect(name([C, C + 10], 'ai-fingered')).toBe('C7');
  });
});

describe('AI Full Keyboard', () => {
  it('reads a bass in the left hand and the chord in the right', () => {
    expect(name([C - 12, 64, 67, 72], 'ai-full-keyboard')).toBe('C');
    expect(name([45, 60, 64, 69], 'ai-full-keyboard')).toBe('Am');
  });
  it('leaves out a melody note on top that is not in the chord', () => {
    expect(name([C, C + 4, C + 7, 74], 'ai-full-keyboard')).toBe('C');
  });
  it('reads no 9th chords', () => {
    const c = readChord([C, C + 4, C + 7, C + 10, C + 14], 'ai-full-keyboard');
    expect(c?.type).not.toBe('7(9)');
  });
  it('reads one or two keys with the chord before', () => {
    expect(name([72], 'ai-full-keyboard', { root: 9, type: 'min' })).toBe('Am');
  });
});
