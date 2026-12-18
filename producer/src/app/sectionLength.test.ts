import { describe, expect, it } from 'vitest';
import type { Note } from '../model';
import { resizeNotes, resizeSection } from './sectionLength';

const BAR = 1920;
const n = (start: number, pitch = 36, length = 240): Note => ({ id: `n${start}-${pitch}`, pitch, start, length, velocity: 100 });

describe('changing a section length', () => {
  it('repeats a one-bar beat into every new bar', () => {
    const out = resizeNotes([n(0), n(960, 38)], 1, 4, BAR);
    expect(out.map((x) => [x.start, x.pitch])).toEqual([
      [0, 36],
      [960, 38],
      [1920, 36],
      [2880, 38],
      [3840, 36],
      [4800, 38],
      [5760, 36],
      [6720, 38],
    ]);
    expect(new Set(out.map((x) => x.id)).size).toBe(out.length);
  });

  it('repeats a 2-bar beat to 8 bars and a 3-bar beat to 8 bars, cutting the last copy', () => {
    expect(resizeNotes([n(0), n(BAR + 100)], 2, 8, BAR)).toHaveLength(8);
    const three = resizeNotes([n(0), n(BAR), n(2 * BAR)], 3, 8, BAR);
    expect(three.map((x) => x.start / BAR)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('keeps a note that runs to the end from going past the new end', () => {
    const out = resizeNotes([n(BAR - 240, 40, 480)], 1, 2, BAR);
    expect(out[1]!.start + out[1]!.length).toBe(2 * BAR);
  });

  it('drops notes after the end when made shorter, and does not repeat hidden ones', () => {
    const notes = [n(0), n(BAR), n(3 * BAR)];
    const short = resizeNotes(notes, 4, 1, BAR);
    expect(short.map((x) => x.start)).toEqual([0]);
    expect(resizeNotes(short, 1, 2, BAR).map((x) => x.start)).toEqual([0, BAR]);
  });

  it('resizes every track and leaves an unchanged length alone', () => {
    const sec = { bars: 1, notes: { a: [n(0)], b: [n(480, 60)] } };
    const out = resizeSection(sec, 2, BAR);
    expect(out.bars).toBe(2);
    expect(out.notes.a!.map((x) => x.start)).toEqual([0, BAR]);
    expect(out.notes.b!.map((x) => x.start)).toEqual([480, BAR + 480]);
    expect(resizeSection(sec, 1, BAR)).toBe(sec);
  });
});
