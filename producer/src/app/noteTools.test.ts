import { describe, expect, it } from 'vitest';
import type { Note } from '../model';
import { chopNotes, fillScale, flamNotes, invertNotes, legatoNotes, randomizeNotes, reverseNotes, splitNotes, strumNotes, targetIds } from './noteTools';
import { inScale } from '../theory/scales';

const n = (id: string, pitch: number, start: number, length: number, velocity = 100): Note => ({ id, pitch, start, length, velocity });
const none = new Set<string>();

describe('the note editor helpers', () => {
  it('work on the chosen notes, or every note when none is chosen', () => {
    const ns = [n('a', 60, 0, 480), n('b', 62, 480, 480)];
    expect([...targetIds(ns, new Set(['b']))]).toEqual(['b']);
    expect([...targetIds(ns, none)].sort()).toEqual(['a', 'b']);
  });

  it('chop a note into grid steps and split it into equal parts', () => {
    const ns = [n('a', 60, 0, 960), n('b', 64, 960, 100)];
    const chopped = chopNotes(ns, new Set(['a']), 240);
    const pieces = chopped.notes.filter((x) => x.pitch === 60);
    expect(pieces.map((x) => [x.start, x.length])).toEqual([
      [0, 240],
      [240, 240],
      [480, 240],
      [720, 240],
    ]);
    expect(chopped.ids.size).toBe(4);
    expect(chopped.notes.find((x) => x.id === 'b')).toEqual(ns[1]);
    const split = splitNotes([n('a', 60, 0, 900)], none, 3);
    expect(split.notes.map((x) => [x.start, x.length])).toEqual([
      [0, 300],
      [300, 300],
      [600, 300],
    ]);
  });

  it('keeps a slide only on the last piece', () => {
    const ns: Note[] = [{ ...n('a', 36, 0, 480), slide: 80 }];
    const r = chopNotes(ns, none, 240);
    expect(r.notes.map((x) => x.slide)).toEqual([undefined, 80]);
  });

  it('makes notes legato, chords together', () => {
    const ns = [n('a', 60, 0, 100), n('b', 64, 0, 50), n('c', 67, 480, 100), n('d', 72, 960, 10)];
    const r = legatoNotes(ns, none, 1920);
    expect(r.notes.map((x) => x.length)).toEqual([480, 480, 480, 960]);
    expect(legatoNotes(ns, none).notes[3]!.length).toBe(10);
  });

  it('strums chords up, down or turn about, each note ending where it did', () => {
    const chord = (s: number, id: string) => [n(`${id}1`, 60, s, 480), n(`${id}2`, 64, s, 480), n(`${id}3`, 67, s + 3, 480)];
    const ns = [...chord(0, 'a'), ...chord(960, 'b')];
    const up = strumNotes(ns, none, 20, 'up').notes;
    expect(up.slice(0, 3).map((x) => x.start)).toEqual([0, 20, 40]);
    expect(up[0]!.start + up[0]!.length).toBe(480);
    expect(up[2]!.start + up[2]!.length).toBe(483);
    const alt = strumNotes(ns, none, 20, 'alternate').notes;
    // The second chord goes down: its highest note first.
    expect(alt.slice(3).map((x) => x.start)).toEqual([1000, 980, 960]);
    const down = strumNotes(ns, none, 20, 'down').notes;
    expect(down.slice(0, 3).map((x) => x.start)).toEqual([40, 20, 0]);
  });

  it('adds a softer flam before each hit, never twice, none before the start', () => {
    const ns = [n('a', 38, 0, 60), n('b', 38, 480, 60, 120)];
    const r = flamNotes(ns, none, 30, 0.5);
    expect(r.notes).toHaveLength(3);
    const grace = r.notes[2]!;
    expect(grace).toMatchObject({ pitch: 38, start: 450, velocity: 60 });
    expect(r.ids.has(grace.id)).toBe(true);
    expect(flamNotes(r.notes, new Set(['b']), 30).notes).toHaveLength(3);
  });

  it('randomizes velocity and timing within the limits, the same for the same seed', () => {
    const ns = Array.from({ length: 40 }, (_, i) => n(`x${i}`, 60, i * 120 + 10, 60));
    const limits = { velLow: 70, velHigh: 90, timing: 8, velocity: true };
    const a = randomizeNotes(ns, none, limits, 4800, 7).notes;
    for (const [i, x] of a.entries()) {
      expect(x.velocity).toBeGreaterThanOrEqual(70);
      expect(x.velocity).toBeLessThanOrEqual(90);
      expect(Math.abs(x.start - ns[i]!.start)).toBeLessThanOrEqual(8);
      expect(x.start).toBeGreaterThanOrEqual(0);
    }
    expect(randomizeNotes(ns, none, limits, 4800, 7).notes).toEqual(a);
    expect(new Set(a.map((x) => x.velocity)).size).toBeGreaterThan(5);
    const timingOnly = randomizeNotes(ns, none, { ...limits, velocity: false }, 4800, 7).notes;
    expect(timingOnly.every((x) => x.velocity === 100)).toBe(true);
  });

  it('fills a scale run up, down, or up and down, in key', () => {
    const base = { from: 0, to: 960, step: 120, root: 9, scale: 'minor' as const, startPitch: 57, octaves: 1, velocity: 90 };
    const up = fillScale([], { ...base, shape: 'up' });
    expect(up.notes.map((x) => x.pitch)).toEqual([57, 59, 60, 62, 64, 65, 67, 69]);
    expect(up.notes.map((x) => x.start)).toEqual([0, 120, 240, 360, 480, 600, 720, 840]);
    expect(up.ids.size).toBe(8);
    const down = fillScale([], { ...base, shape: 'down' });
    expect(down.notes[0]!.pitch).toBe(57);
    expect(down.notes[1]!.pitch).toBe(55);
    const both = fillScale([], { ...base, to: 1920, shape: 'upDown' });
    expect(both.notes.every((x) => inScale(x.pitch, 9, 'minor'))).toBe(true);
    expect(both.notes[8]!.pitch).toBe(67);
  });

  it('inverts by scale steps in key, by semitones otherwise', () => {
    const ns = [n('a', 57, 0, 120), n('b', 60, 120, 120), n('c', 64, 240, 120)];
    expect(invertNotes(ns, none, { root: 9, scale: 'minor' }).notes.map((x) => x.pitch)).toEqual([64, 60, 57]);
    expect(invertNotes(ns, none).notes.map((x) => x.pitch)).toEqual([64, 61, 57]);
  });

  it('reverses notes within the time they take', () => {
    const ns = [n('a', 60, 0, 120), n('b', 62, 240, 240), n('c', 64, 960, 60)];
    const r = reverseNotes(ns, new Set(['a', 'b']));
    expect(r.notes.map((x) => [x.pitch, x.start])).toEqual([
      [60, 360],
      [62, 0],
      [64, 960],
    ]);
  });
});
