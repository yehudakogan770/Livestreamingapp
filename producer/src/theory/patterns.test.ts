import { describe, expect, it } from 'vitest';
import type { Chord } from '../model';
import { CHORD_TYPES, PPQ } from '../model';
import { chordPitchClasses } from './chords';
import { GM_DRUMS, autoPad, basicBeat, basicBeats, guitarVoicing, snareBuildUp, strum } from './patterns';

const x = null;
const pc = (p: number) => ((p % 12) + 12) % 12;

describe('snareBuildUp', () => {
  it('goes quarters → eighths → 16ths → 32nds over four bars', () => {
    const b = snareBuildUp({ bars: 4 });
    expect(b.plan.map((s) => [s.start, s.end, s.division, s.count])).toEqual([
      [0, 1920, 4, 4],
      [1920, 3840, 8, 8],
      [3840, 5760, 16, 16],
      [5760, 7680, 32, 32],
    ]);
    expect(b.notes).toHaveLength(60);
    expect(b.notes.every((n) => n.pitch === 38)).toBe(true);
    expect(b.notes.slice(0, 5).map((n) => n.start)).toEqual([0, 480, 960, 1440, 1920]);
    expect(b.notes[59]?.start).toBe(7620);
  });

  it('rises in velocity and, for the melodic sound, a semitone each beat', () => {
    const b = snareBuildUp({ bars: 4, pitch: 50 });
    expect(b.notes[0]?.velocity).toBe(60);
    expect(b.notes[59]?.velocity).toBe(127);
    for (let i = 1; i < 60; i++) expect((b.notes[i]?.velocity ?? 0) >= (b.notes[i - 1]?.velocity ?? 0)).toBe(true);
    expect(b.melodic[0]?.pitch).toBe(50);
    expect(b.melodic[4]?.pitch).toBe(54); // beat 5
    expect(b.melodic[59]?.pitch).toBe(65); // beat 16
    expect(snareBuildUp({ bars: 4, rising: false }).melodic.every((n) => n.pitch === 38)).toBe(true);
  });

  it('fits shorter build-ups', () => {
    expect(snareBuildUp({ bars: 1 }).plan.map((s) => s.count)).toEqual([1, 2, 4, 8]);
    expect(snareBuildUp({ bars: 2 }).notes).toHaveLength(2 + 4 + 8 + 16);
  });
});

describe('strum', () => {
  const E = [40, 47, 52, 56, 59, 64];
  it('down strums low to high, every string ending together', () => {
    const notes = strum([64, 40, 47, 52, 56, 59], 960, 'down', 10, 100, 480);
    expect(notes.map((n) => [n.pitch, n.start, n.length])).toEqual([
      [40, 960, 480],
      [47, 970, 470],
      [52, 980, 460],
      [56, 990, 450],
      [59, 1000, 440],
      [64, 1010, 430],
    ]);
    expect(notes.every((n) => n.start + n.length === 1440)).toBe(true);
  });

  it('up strums high to low', () => {
    expect(strum(E, 0, 'up', 15, 80, 240).map((n) => [n.pitch, n.start])).toEqual([
      [64, 0],
      [59, 15],
      [56, 30],
      [52, 45],
      [47, 60],
      [40, 75],
    ]);
  });

  it('gives fresh ids and keeps very short strums at least one tick long', () => {
    const notes = strum(E, 0, 'down', 30, 90, 60);
    expect(new Set(notes.map((n) => n.id)).size).toBe(6);
    expect(notes.every((n) => n.length >= 1)).toBe(true);
  });
});

describe('guitarVoicing', () => {
  const shape = (c: Chord, position?: number) => guitarVoicing(c, position).frets;
  it('plays the standard open chords', () => {
    expect(shape({ root: 0, type: 'maj' })).toEqual([x, 3, 2, 0, 1, 0]); // C
    expect(shape({ root: 7, type: 'maj' })).toEqual([3, 2, 0, 0, 0, 3]); // G
    expect(shape({ root: 2, type: 'maj' })).toEqual([x, x, 0, 2, 3, 2]); // D
    expect(shape({ root: 9, type: 'min' })).toEqual([x, 0, 2, 2, 1, 0]); // Am
    expect(shape({ root: 4, type: 'min' })).toEqual([0, 2, 2, 0, 0, 0]); // Em
    expect(shape({ root: 4, type: '7' })).toEqual([0, 2, 0, 1, 0, 0]); // E7
  });

  it('plays barre chords where there is no open one', () => {
    expect(shape({ root: 5, type: 'maj' })).toEqual([1, 3, 3, 2, 1, 1]); // F
    expect(shape({ root: 11, type: 'min' })).toEqual([x, 2, 4, 4, 3, 2]); // Bm
    expect(shape({ root: 10, type: 'maj' })).toEqual([x, 1, 3, 3, 3, 1]); // Bb
    expect(shape({ root: 6, type: 'min' })).toEqual([2, 4, 4, 2, 2, 2]); // F#m
  });

  it('gives the sounding pitches', () => {
    expect(guitarVoicing({ root: 0, type: 'maj' }).pitches).toEqual([48, 52, 55, 60, 64]);
    expect(guitarVoicing({ root: 5, type: 'maj' }).pitches).toEqual([41, 48, 53, 57, 60, 65]);
  });

  it('moves to a position when asked', () => {
    expect(shape({ root: 7, type: 'maj' }, 3)).toEqual([3, 5, 5, 4, 3, 3]);
    expect(shape({ root: 7, type: 'maj' }, 10)).toEqual([x, 10, 12, 12, 12, 10]);
  });

  it('puts a slash bass on the low strings', () => {
    expect(shape({ root: 0, type: 'maj', bass: 4 })).toEqual([0, 3, 2, 0, 1, 0]); // C/E
    expect(shape({ root: 7, type: 'maj', bass: 11 })).toEqual([x, 2, 0, 0, 0, 3]); // G/B
  });

  it('finds a playable voicing for every chord on every root', () => {
    for (let root = 0; root < 12; root++) {
      for (const type of CHORD_TYPES) {
        const v = guitarVoicing({ root, type });
        expect(v.pitches.length).toBeGreaterThanOrEqual(type === '1+8' ? 2 : 3);
        expect(pc(v.pitches[0] as number)).toBe(root); // the root in the bass
        const tones = chordPitchClasses({ root, type });
        expect(v.pitches.every((p) => tones.includes(pc(p)))).toBe(true);
        const fretted = v.frets.filter((f): f is number => f !== null && f > 0);
        if (fretted.length) expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(3);
      }
    }
  });
});

describe('autoPad', () => {
  it('voices C in close position around middle C', () => {
    const pad = autoPad({ root: 0, type: 'maj' }, 0, 1920, 60);
    expect(pad.map((n) => n.pitch)).toEqual([60, 64, 67]);
    expect(pad.every((n) => n.start === 0 && n.length === 1920 && n.velocity === 60)).toBe(true);
  });

  it('uses 3–4 chord tones in a mid range for every chord', () => {
    for (let root = 0; root < 12; root++) {
      for (const type of CHORD_TYPES) {
        const pad = autoPad({ root, type }, 0, 480, 70);
        const tones = chordPitchClasses({ root, type });
        expect(pad.length).toBeGreaterThanOrEqual(type === '1+8' ? 2 : 3);
        expect(pad.length).toBeLessThanOrEqual(4);
        for (const n of pad) {
          expect(tones).toContain(pc(n.pitch));
          expect(n.pitch).toBeGreaterThanOrEqual(53);
          expect(n.pitch).toBeLessThanOrEqual(77);
        }
      }
    }
  });

  it('keeps the 3rd and 7th of a 9th chord, leaving out the 5th', () => {
    const pcs = autoPad({ root: 7, type: '7(9)' }, 0, 480, 70).map((n) => pc(n.pitch));
    expect(new Set(pcs)).toEqual(new Set([7, 11, 5, 9]));
  });
});

describe('basicBeats', () => {
  const beats = basicBeats();
  it('has the starter library', () => {
    expect(beats.map((b) => b.id)).toEqual(['house', 'trap', 'pop', 'reggaeton', 'boom-bap', 'dnb', 'hora', 'six-eight', 'waltz']);
  });

  it('keeps every note inside its bars on GM drum keys, with unique ids', () => {
    const keys = new Set<number>(Object.values(GM_DRUMS));
    for (const b of beats) {
      const len = (b.bars * b.beatsPerBar * PPQ * 4) / b.beatUnit;
      expect(b.notes.length).toBeGreaterThan(0);
      for (const n of b.notes) {
        expect(keys.has(n.pitch)).toBe(true);
        expect(n.start).toBeGreaterThanOrEqual(0);
        expect(n.start).toBeLessThan(len);
        expect(Number.isInteger(n.start)).toBe(true);
      }
      expect(new Set(b.notes.map((n) => n.id)).size).toBe(b.notes.length);
      expect(new Set(b.notes.map((n) => `${n.pitch}:${n.start}`)).size).toBe(b.notes.length);
    }
  });

  it('house is four on the floor; reggaeton is the dembow', () => {
    const house = basicBeat('house');
    expect(house?.notes.filter((n) => n.pitch === 36).map((n) => n.start)).toEqual([0, 480, 960, 1440]);
    const dembow = basicBeat('reggaeton');
    expect(dembow?.notes.filter((n) => n.pitch === 38).map((n) => n.start)).toEqual([360, 720, 1320, 1680]);
  });

  it('trap has hat rolls in its second bar', () => {
    const trap = basicBeat('trap');
    expect(trap?.bars).toBe(2);
    const roll = trap?.notes.filter((n) => n.pitch === 42 && n.start >= 1920 + 1440).map((n) => n.start);
    expect(roll).toEqual([3360, 3420, 3480, 3540, 3600, 3660, 3720, 3780]);
    const triplets = trap?.notes.filter((n) => n.pitch === 42 && n.start >= 2400 && n.start < 2880).map((n) => n.start);
    expect(triplets).toEqual([2400, 2480, 2560, 2640, 2720, 2800]);
  });

  it('6/8 and waltz have their own meters', () => {
    expect(basicBeat('six-eight')).toMatchObject({ beatsPerBar: 6, beatUnit: 8 });
    expect(basicBeat('waltz')).toMatchObject({ beatsPerBar: 3, beatUnit: 4 });
    expect(basicBeat('nope')).toBeNull();
  });
});
