import { describe, expect, it } from 'vitest';
import { alignTake, joinChunks } from './recorder';

describe('lining a take up with the song', () => {
  it('joins the blocks by their clock frames, filling a dropped block with silence', () => {
    const cap = joinChunks(
      [
        { frame: 1000, data: new Float32Array([1, 2]) },
        { frame: 1002, data: new Float32Array([3]) },
        { frame: 1005, data: new Float32Array([6]) },
      ],
      1000,
    );
    expect([...cap.samples]).toEqual([1, 2, 3, 0, 0, 6]);
    expect(cap.time).toBe(1);
  });

  it('cuts off the count-in and takes the latency off', () => {
    const rate = 1000;
    // Recording began at clock 10 s; the song's second 0 was at clock 11 s (one bar of count-in); 50 ms of latency.
    const samples = new Float32Array(5000).map((_, i) => i);
    const take = alignTake({ samples, rate, time: 10 }, 11, 0, 0.05);
    // Sample i belongs at 10 + i/1000 − 0.05 − 11 song seconds: song second 0 is sample 1050.
    expect(take.samples[0]).toBe(1050);
    expect(take.at).toBeCloseTo(0, 9);
    // Recording from song second 8 (a later bar): the song's start was 8 s earlier on the clock.
    const later = alignTake({ samples, rate, time: 10 }, 3, 8, 0.05);
    expect(later.samples[0]).toBe(1050);
    expect(later.at).toBeCloseTo(8, 9);
    // Nothing after the start: an empty take.
    expect(alignTake({ samples, rate, time: 10 }, 20, 0, 0).samples.length).toBe(0);
  });
});
