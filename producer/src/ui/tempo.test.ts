import { describe, expect, it } from 'vitest';
import { clampTempo, tap, typedTempo } from './tempo';

describe('typing a tempo', () => {
  it('keeps what was typed, in range', () => {
    expect(typedTempo('128', 120)).toBe(128);
    expect(typedTempo(' 95 ', 120)).toBe(95);
    expect(typedTempo('99.6', 120)).toBe(100);
  });
  it('clamps out-of-range tempos instead of refusing them', () => {
    // Typing "2" on the way to "200" is no longer thrown away: it is set when the typing ends.
    expect(typedTempo('2', 120)).toBe(30);
    expect(typedTempo('1000', 120)).toBe(300);
    expect(clampTempo(12)).toBe(30);
    expect(clampTempo(301)).toBe(300);
  });
  it('keeps the tempo when nothing usable was typed', () => {
    expect(typedTempo('', 120)).toBe(120);
    expect(typedTempo('abc', 97)).toBe(97);
  });
});

describe('tap tempo', () => {
  it('needs two taps, then follows the average of the taps', () => {
    let r = tap([], 1000);
    expect(r.tempo).toBeNull();
    r = tap(r.taps, 1500);
    expect(r.tempo).toBe(120);
    r = tap(r.taps, 2000);
    r = tap(r.taps, 2520);
    expect(r.tempo).toBe(118); // 1520 ms over 3 beats
  });
  it('starts again after a pause', () => {
    let r = tap([0, 500, 1000], 5000);
    expect(r.taps).toEqual([5000]);
    expect(r.tempo).toBeNull();
    r = tap(r.taps, 5400);
    expect(r.tempo).toBe(150);
  });
  it('keeps the latest eight taps and stays in range', () => {
    let taps: number[] = [];
    for (let i = 0; i < 20; i++) taps = tap(taps, i * 100).taps;
    expect(taps).toHaveLength(8);
    expect(tap(taps, 1950).tempo).toBe(300);
  });
});
