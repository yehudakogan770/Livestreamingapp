import { describe, expect, it } from 'vitest';
import { PPQ } from '../model';
import { DEFAULT_EUCLID, bjorklund, euclidNotes, euclidText, fitEuclid, placeEuclid, rotate } from './euclid';

const text = (steps: number, pulses: number) =>
  bjorklund(steps, pulses)
    .map((on) => (on ? 'x' : '.'))
    .join('');

describe('Bjorklund', () => {
  // Toussaint, "The Euclidean algorithm generates traditional musical rhythms" (2005).
  it.each([
    [2, 3, 'x.x'],
    [2, 5, 'x.x..'],
    [3, 4, 'x.xx'],
    [3, 5, 'x.x.x'],
    [3, 7, 'x.x.x..'],
    [3, 8, 'x..x..x.'],
    [4, 7, 'x.x.x.x'],
    [4, 9, 'x.x.x.x..'],
    [4, 11, 'x..x..x..x.'],
    [5, 6, 'x.xxxx'],
    [5, 7, 'x.xx.xx'],
    [5, 8, 'x.xx.xx.'],
    [5, 9, 'x.x.x.x.x'],
    [5, 11, 'x.x.x.x.x..'],
    [5, 12, 'x..x.x..x.x.'],
    [5, 13, 'x..x.x..x.x..'],
    [5, 16, 'x..x..x..x..x...'],
    [7, 8, 'x.xxxxxx'],
    [7, 12, 'x.xx.x.xx.x.'],
    [7, 16, 'x..x.x.x..x.x.x.'],
    [9, 16, 'x.xx.x.x.xx.x.x.'],
    [11, 24, 'x..x.x.x.x.x..x.x.x.x.x.'],
    [13, 24, 'x.xx.x.x.x.x.xx.x.x.x.x.'],
  ])('E(%i,%i) is %s', (pulses, steps, want) => {
    expect(text(steps, pulses)).toBe(want);
  });

  it('has no hits, or all hits, at the ends', () => {
    expect(text(4, 0)).toBe('....');
    expect(text(4, 4)).toBe('xxxx');
    expect(text(4, 9)).toBe('xxxx');
    expect(text(0, 3)).toBe('');
  });

  it('turns a pattern by its rotation', () => {
    expect(rotate([1, 2, 3, 4], 1)).toEqual([4, 1, 2, 3]);
    expect(rotate([1, 2, 3, 4], -1)).toEqual([2, 3, 4, 1]);
    expect(euclidText({ steps: 8, pulses: 3, rotation: 2 })).toBe('x.x..x..');
  });
});

describe('euclidNotes', () => {
  it('repeats the pattern at its rate over the range, with the accent on each turn’s first hit', () => {
    const s = { ...DEFAULT_EUCLID, steps: 8, pulses: 3, rotation: 0, rate: PPQ / 2, velocity: 80, accentVelocity: 120, accent: 'first' as const, gate: 0.5 };
    const hits = euclidNotes(s, 36, 0, 2 * 4 * PPQ);
    expect(hits.map((n) => n.start)).toEqual([0, 720, 1440, 1920, 2640, 3360]);
    expect(hits.map((n) => n.velocity)).toEqual([120, 80, 80, 120, 80, 80]);
    expect(hits.every((n) => n.pitch === 36 && n.length === PPQ / 4)).toBe(true);
  });

  it('accents the hits on the beat, or none', () => {
    const s = { ...DEFAULT_EUCLID, steps: 8, pulses: 3, rate: PPQ / 2, accent: 'beats' as const };
    expect(euclidNotes(s, 36, 0, 4 * PPQ).map((n) => n.velocity === s.accentVelocity)).toEqual([true, false, true]);
    expect(euclidNotes({ ...s, accent: 'off' }, 36, 0, 4 * PPQ).every((n) => n.velocity === s.velocity)).toBe(true);
  });

  it('keeps settings in range', () => {
    const f = fitEuclid({ ...DEFAULT_EUCLID, steps: 99, pulses: 40, rotation: -1, rate: 7, velocity: 300 });
    expect(f).toMatchObject({ steps: 32, pulses: 32, rotation: 31, rate: DEFAULT_EUCLID.rate, velocity: 127 });
  });

  it('replaces the key’s notes in the range, or adds without doubling', () => {
    const old = [
      { id: 'a', pitch: 36, start: 0, length: 60, velocity: 100 },
      { id: 'b', pitch: 36, start: 240, length: 60, velocity: 100 },
      { id: 'c', pitch: 38, start: 480, length: 60, velocity: 100 },
      { id: 'd', pitch: 36, start: 4000, length: 60, velocity: 100 },
    ];
    const hits = [
      { id: 'h1', pitch: 36, start: 0, length: 60, velocity: 90 },
      { id: 'h2', pitch: 36, start: 360, length: 60, velocity: 90 },
    ];
    expect(
      placeEuclid(old, hits, 36, 0, 1920, true)
        .map((n) => n.id)
        .sort(),
    ).toEqual(['c', 'd', 'h1', 'h2']);
    expect(
      placeEuclid(old, hits, 36, 0, 1920, false)
        .map((n) => n.id)
        .sort(),
    ).toEqual(['a', 'b', 'c', 'd', 'h2']);
  });
});
