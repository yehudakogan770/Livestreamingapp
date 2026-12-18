import { describe, expect, it } from 'vitest';
import { detectLoopBars, placeTake, sameness, takeBars, type TakeNote } from './capture';
import { CaptureMemory, type HeardNote } from '../play/capture';

const BAR = 1920;
const note = (pitch: number, start: number, length = 200, velocity = 100, source = 't1'): TakeNote => ({ source, pitch, velocity, start, length });

/** A two-bar phrase played `times` times from bar `fromBar`, each note a little off the grid. */
function phrase(times: number, fromBar = 0, jitter = 9): TakeNote[] {
  const shape: [number, number][] = [
    [60, 0],
    [63, 480],
    [67, 960],
    [70, 1440],
    [72, 1920],
    [67, 2880],
  ];
  const out: TakeNote[] = [];
  for (let r = 0; r < times; r++) shape.forEach(([p, t], i) => out.push(note(p, fromBar * BAR + r * 2 * BAR + t + (i % 2 ? jitter : -jitter))));
  return out;
}

describe('capture: finding the loop', () => {
  it('finds the bars a take covers', () => {
    expect(takeBars([], BAR)).toBeNull();
    // A note a hair before a bar line belongs to that bar.
    expect(takeBars([note(60, BAR * 3 - 20), note(62, BAR * 5 + 10)], BAR)).toEqual({ first: 3, last: 5 });
  });

  it('scores how alike two rounds are', () => {
    const a = [
      { pitch: 60, pos: 0 },
      { pitch: 62, pos: 480 },
    ];
    expect(sameness(a, a, 10)).toBe(1);
    expect(sameness(a, [{ pitch: 60, pos: 5 }], 10)).toBe(0.5);
    expect(sameness(a, [], 10)).toBe(0);
  });

  it('detects a two-bar phrase played round and round', () => {
    expect(detectLoopBars(phrase(3, 5), BAR)).toBe(2);
    expect(detectLoopBars(phrase(2), BAR)).toBe(2);
  });

  it('detects a one-bar loop and falls back to the take length when nothing repeats', () => {
    const oneBar = [0, 1, 2, 3].flatMap((b) => [note(36, b * BAR), note(38, b * BAR + 960)]);
    expect(detectLoopBars(oneBar, BAR)).toBe(1);
    const once = [note(60, 0), note(62, BAR + 10), note(64, 2 * BAR)];
    expect(detectLoopBars(once, BAR)).toBe(4);
  });
});

describe('capture: placing the take', () => {
  it('takes the last full round, on the grid, from the start of its bar', () => {
    const placed = placeTake(phrase(3, 4), { barT: BAR, grid: 120, sectionBars: 2 });
    expect(placed.loopBars).toBe(2);
    expect(placed.sectionBars).toBe(2);
    expect(placed.notes.map((n) => [n.pitch, n.start])).toEqual([
      [60, 0],
      [63, 480],
      [67, 960],
      [70, 1440],
      [72, 1920],
      [67, 2880],
    ]);
  });

  it('keeps the timing as played without a grid, a note played early landing at the start', () => {
    const placed = placeTake([note(60, BAR * 2 - 12), note(64, BAR * 2 + 500)], { barT: BAR, grid: 0, sectionBars: 1, loopBars: 1 });
    expect(placed.notes.map((n) => n.start)).toEqual([0, 500]);
  });

  it('repeats a short loop to fill the section, and lengthens a section shorter than the loop', () => {
    const twoBars = placeTake(phrase(2), { barT: BAR, grid: 120, sectionBars: 4 });
    expect(twoBars.notes).toHaveLength(12);
    expect(twoBars.notes[6]!.start).toBe(2 * BAR);
    expect(new Set(twoBars.notes.map((n) => n.id)).size).toBe(12);
    const longer = placeTake(phrase(2), { barT: BAR, grid: 120, sectionBars: 1 });
    expect(longer.sectionBars).toBe(2);
  });

  it('uses the round before when the last one was cut short', () => {
    const take = [...phrase(2), note(60, 4 * BAR + 3)];
    const placed = placeTake(take, { barT: BAR, grid: 120, sectionBars: 2, loopBars: 2 });
    expect(placed.notes).toHaveLength(6);
  });

  it('never stacks two notes on the same pitch and tick', () => {
    const placed = placeTake([note(60, 2), note(60, 8)], { barT: BAR, grid: 120, sectionBars: 1, loopBars: 1 });
    expect(placed.notes).toHaveLength(1);
  });
});

describe('capture memory', () => {
  const heard = (o: Partial<HeardNote>): HeardNote => ({
    source: 't1',
    pitch: 60,
    velocity: 100,
    run: 1,
    tick: 0,
    ticks: 100,
    at: 0,
    held: 0.1,
    tickSec: 0.001,
    section: 'mainA',
    ...o,
  });

  it('gives the last take: the same playing, after the last long rest', () => {
    const m = new CaptureMemory();
    expect(m.take(BAR)).toBeNull();
    m.add(heard({ run: 1, tick: 0, pitch: 40 }));
    m.add(heard({ run: 2, tick: 0, pitch: 50 }));
    m.add(heard({ run: 2, tick: 100 * BAR, pitch: 60 }));
    m.add(heard({ run: 2, tick: 100 * BAR + 480, pitch: 62, section: 'mainB' }));
    const t = m.take(BAR)!;
    expect(t.notes.map((n) => n.pitch)).toEqual([60, 62]);
    expect(t.section).toBe('mainB');
    expect(t.free).toBe(false);
  });

  it('times notes played while stopped from the first one', () => {
    const m = new CaptureMemory();
    m.add(heard({ run: null, at: 10, held: 0.2, section: null }));
    m.add(heard({ run: null, at: 20, held: 0.2, section: null }));
    m.add(heard({ run: null, at: 20.5, held: 0.25, section: null }));
    const t = m.take(BAR)!;
    expect(t.free).toBe(true);
    expect(t.notes.map((n) => [n.start, n.length])).toEqual([
      [0, 200],
      [500, 250],
    ]);
  });

  it('orders the take by when each note was played, not let go', () => {
    const m = new CaptureMemory();
    m.add(heard({ tick: 480, pitch: 62 }));
    m.add(heard({ tick: 0, pitch: 60, ticks: 900 }));
    expect(m.take(BAR)!.notes.map((n) => n.pitch)).toEqual([60, 62]);
  });
});
