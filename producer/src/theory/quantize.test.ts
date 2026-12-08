import { describe, expect, it } from 'vitest';
import type { Note } from '../model';
import { humanize, loopWrap, quantize, seededRandom } from './quantize';

const n = (start: number, length = 100, velocity = 100, id = `n${start}`): Note => ({ id, pitch: 60, start, length, velocity });
const starts = (notes: Note[]) => notes.map((x) => x.start);

describe('quantize', () => {
  it('snaps starts to the nearest grid line', () => {
    expect(starts(quantize([n(10), n(70), n(130), n(470), n(0)], 120))).toEqual([0, 120, 120, 480, 0]);
  });

  it('moves part way with strength', () => {
    expect(starts(quantize([n(100), n(10)], 120, 0.5))).toEqual([110, 5]);
    expect(starts(quantize([n(100)], 120, 0))).toEqual([100]);
  });

  it('delays every second grid line by swing × grid / 2', () => {
    // 16th grid (120), swing 0.5: off 16ths at 150, 390, …
    expect(starts(quantize([n(0), n(130), n(240), n(370), n(100)], 120, 1, 0.5))).toEqual([0, 150, 240, 390, 150]);
    // 8th grid (240), full swing: the "and" moves to 360.
    expect(starts(quantize([n(250), n(470)], 240, 1, 1))).toEqual([360, 480]);
  });

  it('snaps lengths when asked, never to nothing', () => {
    const out = quantize([n(10, 200), n(500, 20)], 120, 1, 0, { lengths: true });
    expect(out.map((x) => [x.start, x.length])).toEqual([
      [0, 240],
      [480, 120],
    ]);
    expect(quantize([n(10, 200)], 120).map((x) => x.length)).toEqual([200]);
  });

  it('keeps ids and leaves the input alone', () => {
    const input = [n(10)];
    const out = quantize(input, 120);
    expect(out[0]?.id).toBe('n10');
    expect(input[0]?.start).toBe(10);
  });
});

describe('humanize', () => {
  const notes = Array.from({ length: 50 }, (_, i) => n(i * 120 + 20, 100, 100));
  it('is the same for the same seed and different for another', () => {
    expect(humanize(notes, 10, 8, 42)).toEqual(humanize(notes, 10, 8, 42));
    expect(humanize(notes, 10, 8, 42)).not.toEqual(humanize(notes, 10, 8, 7));
  });

  it('stays within the amounts given', () => {
    const out = humanize(notes, 10, 8, 3);
    out.forEach((x, i) => {
      expect(Math.abs(x.start - (notes[i] as Note).start)).toBeLessThanOrEqual(10);
      expect(Math.abs(x.velocity - 100)).toBeLessThanOrEqual(8);
    });
    expect(out.some((x, i) => x.start !== (notes[i] as Note).start)).toBe(true);
  });

  it('keeps starts at 0 or later and velocities 1–127', () => {
    const out = humanize([n(0, 100, 127), n(2, 100, 1)], 50, 50, 9);
    for (const x of out) {
      expect(x.start).toBeGreaterThanOrEqual(0);
      expect(x.velocity).toBeGreaterThanOrEqual(1);
      expect(x.velocity).toBeLessThanOrEqual(127);
    }
  });

  it('seeded random numbers are in [0, 1)', () => {
    const r = seededRandom(1);
    for (let i = 0; i < 1000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('loopWrap', () => {
  it('wraps notes past the loop end to the start', () => {
    expect(loopWrap(n(7700), 7680).start).toBe(20);
    expect(loopWrap(n(7680), 7680).start).toBe(0);
    expect(loopWrap(n(7680 * 3 + 5), 7680).start).toBe(5);
    expect(loopWrap(n(-10), 7680).start).toBe(7670);
    expect(loopWrap(n(100), 7680).start).toBe(100);
  });

  it('caps a note at one loop and keeps one that rings over the loop point', () => {
    expect(loopWrap(n(0, 9000), 7680).length).toBe(7680);
    expect(loopWrap(n(7600, 200), 7680)).toMatchObject({ start: 7600, length: 200 });
  });
});
