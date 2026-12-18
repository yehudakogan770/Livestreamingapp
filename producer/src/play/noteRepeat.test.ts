import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '../model';
import { NoteRepeat, type RepeatOutput } from './noteRepeat';
import type { RollRate } from '../theory/roll';

const drums = { id: 'd', part: 'rhythm1' } as Track;
const TICK = 60 / 120 / 480; // 120 bpm
/** How far `t` is from the nearest step of the grid (in steps). */
const offGrid = (t: number, step: number) => Math.abs(t / step - Math.round(t / step));

function rig(clock: { origin: number; tickSec: number } | null, rate: RollRate = '1/16') {
  vi.useFakeTimers();
  const now = { t: 10 };
  const firsts: number[] = [];
  const hits: { pitch: number; at: number; dur: number }[] = [];
  const out: RepeatOutput = {
    now: () => now.t,
    ready: async () => {},
    clock: () => clock,
    tickSec: () => TICK,
    first: (_t, pitch) => firsts.push(pitch),
    hit: (_t, pitch, _v, at, dur) => hits.push({ pitch, at, dur }),
  };
  const r = new NoteRepeat(out, () => rate);
  const run = (to: number) => {
    while (now.t < to) {
      now.t += 0.02;
      vi.advanceTimersByTime(20);
    }
  };
  return { r, firsts, hits, run, now };
}

describe('note repeat', () => {
  afterEach(() => vi.useRealTimers());

  it('strikes at once, then on the beat’s grid while held, and stops when let go', () => {
    // The style plays: its beat started at 9.9 s.
    const { r, firsts, hits, run } = rig({ origin: 9.9, tickSec: TICK });
    r.down(drums, 38, 100);
    expect(firsts).toEqual([38]);
    run(11);
    r.up(38);
    run(12);
    const step = 120 * TICK; // a 1/16 at 120 bpm: 0.125 s
    expect(hits.length).toBeGreaterThanOrEqual(7);
    // On the grid, a step apart, none within half a step of the press, none after letting go (scheduled 0.1 s ahead).
    hits.forEach((h) => expect(offGrid(h.at - 9.9, step)).toBeCloseTo(0, 6));
    expect(hits[0]!.at).toBeGreaterThanOrEqual(10 + step / 2 - 1e-9);
    expect(hits.at(-1)!.at).toBeLessThanOrEqual(11.1 + 1e-9);
    expect(hits.every((h) => h.dur === step / 2)).toBe(true);
  });

  it('runs free from the first press when stopped, and repeats several pads together', () => {
    const { r, hits, run } = rig(null, '1/8T');
    r.down(drums, 36, 100);
    r.down(drums, 42, 80);
    run(11);
    r.allOff();
    const step = 160 * TICK;
    const kicks = hits.filter((h) => h.pitch === 36).map((h) => h.at);
    const hats = hits.filter((h) => h.pitch === 42).map((h) => h.at);
    expect(kicks.length).toBe(hats.length);
    kicks.forEach((at) => expect(offGrid(at - 10, step)).toBeCloseTo(0, 6));
    expect(r.keys()).toEqual([]);
  });
});
