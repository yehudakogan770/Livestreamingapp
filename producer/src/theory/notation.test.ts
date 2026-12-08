import { describe, expect, it } from 'vitest';
import { PPQ } from '../model';
import { STRAIGHT, degreeShift, drumNotes, fitInside, lineNotes, parseBars, pitchOf, seeded, shiftDiatonic, swingTick, type LineOptions } from './notation';

const bar = PPQ * 4;
const opts = (over: Partial<LineOptions> = {}): LineOptions => ({ barT: bar, beatT: PPQ, bars: 1, feel: STRAIGHT, rnd: seeded('t'), ...over });

describe('notation', () => {
  it('reads note names', () => {
    expect(pitchOf('C4')).toBe(60);
    expect(pitchOf('C2')).toBe(36);
    expect(pitchOf('F#4')).toBe(66);
    expect(pitchOf('Bb3')).toBe(58);
    expect(pitchOf('H2')).toBeNull();
    expect(parseBars('C2 . G1 - | E2')).toEqual([['C2', '.', 'G1', '-'], ['E2']]);
  });

  it('moves notes along the C major scale (a bar on V plays the shape a 5th up, down a 4th)', () => {
    expect(shiftDiatonic(60, 4)).toBe(67);
    expect(shiftDiatonic(64, 4)).toBe(71);
    expect(shiftDiatonic(71, 4)).toBe(77);
    expect(shiftDiatonic(60, -3)).toBe(55);
    expect(shiftDiatonic(71, -3)).toBe(65); // B → F: the 7th of G7
    expect(shiftDiatonic(61, 1)).toBe(63); // a chromatic note keeps its distance
    expect([0, 1, 3, 4, 5].map(degreeShift)).toEqual([0, 1, 3, -3, -2]);
    // CMaj7 written on V is G7, on IV Fmaj7, on vi Am7.
    const v = [55, 60, 64, 71];
    expect(v.map((p) => shiftDiatonic(p, degreeShift(4)))).toEqual([50, 55, 59, 65]);
    expect(v.map((p) => shiftDiatonic(p, degreeShift(5)) % 12).sort()).toEqual([0, 4, 7, 9]);
  });

  it('swings the off-beats and keeps the beat', () => {
    const f = { swing: 2 / 3, swingGrid: 8 as const };
    expect(swingTick(0, PPQ, f)).toBe(0);
    expect(swingTick(240, PPQ, f)).toBe(320);
    expect(swingTick(480, PPQ, f)).toBe(480);
    expect(swingTick(240, PPQ, { swing: 0.5, swingGrid: 8 })).toBe(240);
  });

  it('plays drum steps at their velocities, swung and humanized but never early on a bar line', () => {
    const notes = drumNotes([[36, 'X...x...o...g...']], opts({ bars: 2, feel: { swing: 0.6, swingGrid: 16, humanize: 8, velocityJitter: 0 } }));
    expect(notes).toHaveLength(8);
    expect(notes.map((n) => n.velocity).slice(0, 4)).toEqual([118, 96, 56, 40]);
    const downbeats = notes.filter((_, i) => i % 4 === 0).map((n) => n.start);
    expect(downbeats[0]).toBeGreaterThanOrEqual(0);
    expect(downbeats[1]).toBeGreaterThanOrEqual(bar);
    for (const n of notes) expect(Math.abs(n.start - Math.round(n.start / 480) * 480)).toBeLessThanOrEqual(8);
  });

  it('plays lines with holds and rests, and chord parts on a voicing', () => {
    const line = lineNotes('C2 - - G1 . . E2~ -', opts({ gate: 1 }));
    expect(line.map((n) => [n.pitch, n.start, n.length])).toEqual([
      [36, 0, 720],
      [31, 720, 240],
      [40, 1440, 480],
    ]);
    expect(line[2]!.velocity).toBe(72);
    const chords = lineNotes('* . 13 . D . U .', opts({ strum: 10 }), [48, 52, 55, 59, 64]);
    expect(chords.filter((n) => n.start < 240).map((n) => n.pitch)).toEqual([48, 52, 55, 59, 64]);
    expect(chords.filter((n) => n.start >= 480 && n.start < 900).map((n) => n.pitch)).toEqual([52, 59]);
    const down = chords.filter((n) => n.start >= 960 && n.start < 1400);
    expect(down.map((n) => n.start)).toEqual([960, 970, 980, 990, 1000]);
    const up = chords.filter((n) => n.start >= 1440);
    expect(up.map((n) => n.pitch)).toEqual([64, 59, 55, 52]);
    expect(() => lineNotes('Q9', opts())).toThrow();
  });

  it('moves a line to the written chord of each bar', () => {
    const ns = lineNotes('C2 . . .', opts({ bars: 3, degrees: [0, 5, 4] }));
    expect(ns.map((n) => n.pitch)).toEqual([36, 33, 31]);
  });

  it('keeps notes inside a section', () => {
    const ns = fitInside([{ id: 'a', pitch: 60, start: 100, length: 500 }, { id: 'b', pitch: 60, start: 600, length: 10 }].map((n) => ({ ...n, velocity: 90 })), 400);
    expect(ns).toHaveLength(1);
    expect(ns[0]!.length).toBe(300);
  });

  it('is repeatable', () => {
    const a = seeded('x');
    const b = seeded('x');
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
