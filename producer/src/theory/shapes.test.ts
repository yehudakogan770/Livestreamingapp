import { describe, expect, it } from 'vitest';
import type { Chord } from '../model';
import { mod12 } from './chords';
import { evenSlots, rhythmHits, shapeNotes, shapeVoicing, toScale } from './shapes';

const C: Chord = { root: 0, type: 'maj' };
const Am: Chord = { root: 9, type: 'min' };
const F: Chord = { root: 5, type: 'maj' };
const G: Chord = { root: 7, type: 'maj' };
const pcs = (ps: number[]) => ps.map(mod12);

describe('shapeVoicing', () => {
  it('voices a triad in close position near middle C, root first with nothing before', () => {
    expect(shapeVoicing(Am, 'triad')).toEqual([57, 60, 64]);
    expect(shapeVoicing(C, 'triad')).toEqual([60, 64, 67]);
  });

  it('adds the chord’s own 7th, or a major 7th to a major chord and a minor 7th to a minor one', () => {
    expect(pcs(shapeVoicing({ root: 7, type: '7' }, 'seventh'))).toEqual([7, 11, 2, 5]);
    expect(pcs(shapeVoicing(C, 'seventh')).sort((a, b) => a - b)).toEqual([0, 4, 7, 11]);
    expect(pcs(shapeVoicing(Am, 'seventh')).sort((a, b) => a - b)).toEqual([0, 4, 7, 9]);
  });

  it('moves a close shape to the nearest inversion of the next chord', () => {
    const c = shapeVoicing(C, 'triad');
    const f = shapeVoicing(F, 'triad', c);
    // C E G → C F A: the C stays, the others move a step.
    expect(f).toEqual([60, 65, 69]);
    const g = shapeVoicing(G, 'triad', f);
    expect(g).toEqual([59, 62, 67]);
  });

  it('opens the chord: root, 5th, 10th and its own 7th', () => {
    expect(shapeVoicing(Am, 'open')).toEqual([45, 52, 60]);
    expect(shapeVoicing({ root: 9, type: 'min7' }, 'open')).toEqual([45, 52, 60, 67]);
  });

  it('spreads the chord over two and a half octaves, with a tension when it has one', () => {
    expect(shapeVoicing(Am, 'spread')).toEqual([45, 57, 64, 72, 76]);
    expect(shapeVoicing({ root: 9, type: 'min7(9)' }, 'spread')).toContain(71);
  });

  it('stabs high with the top note doubled below', () => {
    const v = shapeVoicing(Am, 'stab');
    expect(v[v.length - 1]! - 12).toBe(v[0]);
    expect(v.every((p) => p >= 60)).toBe(true);
  });

  it('stacks a supersaw chord: root and octaves, fifths, the 3rd high', () => {
    expect(shapeVoicing(Am, 'supersaw')).toEqual([45, 57, 64, 69, 72, 76, 81]);
  });

  it('puts a slash chord’s bass under every shape', () => {
    for (const shape of ['triad', 'seventh', 'open', 'spread', 'stab', 'supersaw'] as const) {
      const v = shapeVoicing({ root: 0, type: 'maj', bass: 4 }, shape);
      expect(mod12(v[0]!), shape).toBe(4);
      expect(
        v.slice(1).every((p) => p > v[0]!),
        shape,
      ).toBe(true);
    }
  });

  it('keeps every note to Scale lock', () => {
    // E major's G# is not in A minor: it becomes G.
    expect(toScale(shapeVoicing({ root: 4, type: 'maj' }, 'triad'), { root: 9, scale: 'minor' }).map(mod12)).not.toContain(8);
    expect(toScale([60, 61], { root: 0, scale: 'major' })).toEqual([60]);
  });
});

describe('shapeNotes', () => {
  const o = { shape: 'triad' as const, rhythm: 'hold' as const, bars: 4, barTicks: 1920, beatsPerBar: 4, velocity: 96, scale: null };

  it('writes a chord a bar, repeating the list to fill the bars', () => {
    const notes = shapeNotes(evenSlots([[Am], [F]], 4), o);
    expect(notes.length).toBe(12);
    expect([...new Set(notes.map((n) => n.start))]).toEqual([0, 1920, 3840, 5760]);
    expect(notes.every((n) => n.length === 1920)).toBe(true);
  });

  it('shares a bar between its chords', () => {
    const notes = shapeNotes(evenSlots([[F, G]], 4), { ...o, bars: 1 });
    expect([...new Set(notes.map((n) => n.start))]).toEqual([0, 960]);
  });

  it('plays the rhythm chosen', () => {
    expect(rhythmHits('beats', 0, 1920, 480, 0).map((h) => h.at)).toEqual([0, 480, 960, 1440]);
    expect(rhythmHits('offbeat', 0, 1920, 480, 0).map((h) => h.at)).toEqual([240, 720, 1200, 1680]);
    expect(rhythmHits('tresillo', 0, 1920, 480, 0).map((h) => h.at)).toEqual([0, 720, 1440]);
    expect(rhythmHits('eighths', 0, 960, 480, 0)).toHaveLength(4);
    expect(rhythmHits('sixteenths', 0, 1920, 480, 0)).toHaveLength(16);
    // A chord starting mid-bar keeps the bar's 3-3-2.
    expect(rhythmHits('tresillo', 960, 960, 480, 0).map((h) => h.at)).toEqual([1440]);
  });
});
