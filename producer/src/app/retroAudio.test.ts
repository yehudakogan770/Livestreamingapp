import { describe, expect, it } from 'vitest';
import { cutChannels, cutToBars, playedRange } from './retroAudio';
import type { BarGrid } from '../play/transport';

const RATE = 1000;

/** Silence with sound between frames a and b. */
function kept(n: number, a: number, b: number): Float32Array {
  const x = new Float32Array(n);
  for (let i = a; i < b; i++) x[i] = 0.3 * Math.sin(i);
  return x;
}

/** 120 BPM in 4/4 with 480 ticks a beat: a bar is 2 s, from audio-clock 10 s on. */
const grid = (song = false): BarGrid => ({
  song,
  barTicks: 1920,
  from: 10,
  to: Infinity,
  tickAt: (t) => ((t - 10) / 2) * 1920,
  timeAt: (k) => 10 + (k / 1920) * 2,
});

describe('Capture audio', () => {
  it('trims the silence before and after', () => {
    const x = kept(5000, 1200, 3000);
    const r = playedRange(x, new Float32Array(5000), RATE)!;
    expect(r.from).toBeGreaterThanOrEqual(1190);
    expect(r.from).toBeLessThanOrEqual(1201);
    expect(r.to).toBeGreaterThanOrEqual(3000);
    expect(r.to).toBeLessThanOrEqual(3060);
    expect(playedRange(new Float32Array(100), new Float32Array(100), RATE)).toBeNull();
  });

  it('widens the cut to whole bars when the transport played', () => {
    // 20 s kept, ending at audio-clock 30 s: frame 0 is at 10 s (the playing's start, bar 0).
    const snap = { frames: 20000, rate: RATE, end: 30, contiguous: 20000 };
    // Sound from 13.3 s to 16.9 s: bars 1 (12 s) to 4 (18 s).
    const cut = cutToBars({ from: 3300, to: 6900 }, snap, grid(true));
    expect(cut).toEqual({ from: 2000, to: 8000, bar: 1, bars: 3, song: true });
    // Past the end of what was kept: the rest is silence added.
    const late = cutToBars({ from: 19000, to: 19900 }, snap, grid());
    expect(late.from).toBe(18000);
    expect(late.to).toBe(20000);
    expect(late.bar).toBe(9);
    const [l] = cutChannels(kept(20000, 0, 20000), new Float32Array(20000), 19000, 21000);
    expect(l.length).toBe(2000);
    expect(l[1500]).toBe(0);
    expect(l[500]).not.toBe(0);
  });

  it('is not lined up when the sound came before the playing, or silence was left out', () => {
    const snap = { frames: 20000, rate: RATE, end: 30, contiguous: 20000 };
    expect(cutToBars({ from: 3300, to: 6900 }, snap, { ...grid(), from: 14 }).bar).toBeNull();
    expect(cutToBars({ from: 3300, to: 6900 }, { ...snap, contiguous: 1000 }, grid()).bar).toBeNull();
    expect(cutToBars({ from: 3300, to: 6900 }, snap, null)).toEqual({ from: 3300, to: 6900, bar: null, bars: 0, song: false });
  });

  it('cuts with silence before the start when the bar line is before what was kept', () => {
    const [l, r] = cutChannels(kept(100, 0, 100), kept(100, 0, 100), -20, 50);
    expect(l.length).toBe(70);
    expect(l[10]).toBe(0);
    expect(r[25]).toBeCloseTo(0.3 * Math.sin(5), 6);
  });
});
