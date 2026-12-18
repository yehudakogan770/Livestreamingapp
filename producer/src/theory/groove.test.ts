import { describe, expect, it } from 'vitest';
import type { Note, Style } from '../model';
import { blankStyle } from '../app/files';
import {
  GROOVE_PRESETS,
  STRAIGHT_GROOVE,
  applyGroove,
  grooveFor,
  grooveNote,
  grooveTick,
  grooveTimed,
  grooveVelocity,
  isStraight,
  presetOf,
  repairGroove,
  type Groove,
} from './groove';

const BAR = 1920;
const g = (swing: number, grid: 8 | 16 = 16, feel: Groove['feel'] = 'none'): Groove => ({ swing, grid, feel });
const n = (start: number, length = 60, velocity = 100, pitch = 60): Note => ({ id: `n${start}-${pitch}`, pitch, start, length, velocity });

describe('groove timing', () => {
  it('leaves straight time alone', () => {
    for (const t of [0, 60, 120, 333, 1919, 5000]) expect(grooveTick(t, STRAIGHT_GROOVE, BAR)).toBe(t);
    expect(isStraight(STRAIGHT_GROOVE)).toBe(true);
    expect(isStraight(null)).toBe(true);
  });

  it('swings the off 16ths by the swing amount (MPC style)', () => {
    // 66%: the 2nd 16th of each pair lands at 0.66 of the pair (240 ticks) = 158.4.
    expect(grooveTick(120, g(66), BAR)).toBeCloseTo(158.4, 6);
    expect(grooveTick(240, g(66), BAR)).toBe(240);
    expect(grooveTick(360, g(66), BAR)).toBeCloseTo(398.4, 6);
    expect(grooveTick(120, g(54), BAR)).toBeCloseTo(129.6, 6);
    expect(grooveTick(120, g(75), BAR)).toBeCloseTo(180, 6);
  });

  it('swings the off 8ths at 1/8, moving the 16ths between in proportion', () => {
    // 75% on 8ths: the "and" (240) moves to 0.75 × 480 = 360.
    expect(grooveTick(240, g(75, 8), BAR)).toBeCloseTo(360, 6);
    expect(grooveTick(120, g(75, 8), BAR)).toBeCloseTo(180, 6);
    expect(grooveTick(360, g(75, 8), BAR)).toBeCloseTo(420, 6);
    expect(grooveTick(480, g(75, 8), BAR)).toBe(480);
    // A triplet shuffle puts the "and" on the third triplet.
    expect(grooveTick(240, g(100 * (2 / 3), 8), BAR)).toBeCloseTo(320, 6);
  });

  it('repeats in every bar and keeps bar lines and beats in place', () => {
    for (const bar of [0, 1, 7]) {
      expect(grooveTick(bar * BAR, g(70), BAR)).toBe(bar * BAR);
      expect(grooveTick(bar * BAR + 120, g(70), BAR)).toBeCloseTo(bar * BAR + 168, 6);
    }
    for (let beat = 0; beat < 4; beat++) expect(grooveTick(beat * 480, g(62, 8), BAR)).toBeCloseTo(beat * 480, 6);
  });

  it('never changes the order of notes', () => {
    for (const preset of GROOVE_PRESETS) {
      let last = -Infinity;
      for (let t = 0; t < 2 * BAR; t += 7) {
        const v = grooveTick(t, preset.groove, BAR);
        expect(v).toBeGreaterThan(last);
        last = v;
      }
    }
  });

  it('works in other time signatures', () => {
    const bar34 = 1440;
    expect(grooveTick(120, g(66), bar34)).toBeCloseTo(158.4, 6);
    expect(grooveTick(bar34, g(66), bar34)).toBe(bar34);
    // 7/8: an odd 8th at the end of the bar still lands before the next bar line.
    const bar78 = 1680;
    expect(grooveTick(1560, g(75, 8), bar78)).toBeLessThan(bar78);
  });

  it('moves the feel templates early or late and shades their velocity', () => {
    const laid = g(50, 16, 'laidBack');
    expect(grooveTick(480, laid, BAR)).toBeGreaterThan(480);
    expect(grooveTick(0, laid, BAR)).toBe(0);
    const push = g(50, 16, 'push');
    expect(grooveTick(240, push, BAR)).toBeLessThan(240);
    expect(grooveVelocity(120, laid, BAR)).toBeLessThan(1);
    expect(grooveVelocity(0, laid, BAR)).toBe(1);
    const dembow = g(50, 16, 'dembow');
    expect(grooveVelocity(360, dembow, BAR)).toBeGreaterThan(1);
    expect(grooveVelocity(120, dembow, BAR)).toBeLessThan(1);
    expect(grooveVelocity(100, g(66), BAR)).toBe(1);
  });

  it('moves a note’s start and end, keeping it at least a tick long, its velocity 1–127', () => {
    const m = grooveNote(n(120, 120), g(66), BAR);
    expect(m.start).toBe(158);
    expect(m.start + m.length).toBe(240);
    const loud = grooveNote(n(360, 60, 127), g(50, 16, 'dembow'), BAR);
    expect(loud.velocity).toBe(127);
    expect(grooveNote(n(0), STRAIGHT_GROOVE, BAR)).toEqual(n(0));
  });

  it('finds each part’s groove: its own over the style’s', () => {
    const style = { groove: g(60) } as Pick<Style, 'groove'>;
    expect(grooveFor(style, {})).toEqual(g(60));
    expect(grooveFor(style, { groove: g(66, 8) })).toEqual(g(66, 8));
    expect(grooveFor(style, { groove: STRAIGHT_GROOVE })).toBeNull();
    expect(grooveFor({}, {})).toBeNull();
  });

  it('applies the grooves to notes laid out in time (songs, sound files)', () => {
    const style = blankStyle();
    const [a, b] = style.tracks;
    style.groove = g(66);
    style.tracks = style.tracks.map((t) => (t.id === b!.id ? { ...t, groove: STRAIGHT_GROOVE } : t));
    const out = grooveTimed(style, [
      { track: a!.id, pitch: 36, start: BAR + 120, length: 60, velocity: 100 },
      { track: b!.id, pitch: 38, start: BAR + 120, length: 60, velocity: 100 },
      { track: a!.id, pitch: 36, start: 0, length: 60, velocity: 100 },
    ]);
    expect(out.map((x) => x.start)).toEqual([0, BAR + 120, BAR + 158]);
  });

  it('“Apply to notes” writes the groove into every section and turns it off', () => {
    const style = blankStyle();
    const t = style.tracks[0]!;
    const other = style.tracks[1]!;
    style.sections = {
      mainA: { bars: 1, notes: { [t.id]: [n(0), n(120), n(1800, 120)], [other.id]: [n(120)] } },
      mainB: { bars: 2, notes: { [t.id]: [n(BAR + 360)] } },
    };
    style.groove = g(66);
    const done = applyGroove(style);
    expect(done.groove).toBeUndefined();
    expect(done.sections.mainA!.notes[t.id]!.map((x) => x.start)).toEqual([0, 158, 1838]);
    expect(done.sections.mainA!.notes[other.id]!.map((x) => x.start)).toEqual([158]);
    expect(done.sections.mainB!.notes[t.id]![0]!.start).toBe(BAR + 398);
    // Nothing is left past the section's end.
    for (const x of done.sections.mainA!.notes[t.id]!) expect(x.start + x.length).toBeLessThanOrEqual(BAR);

    // One part: only its notes, and it plays straight from then on.
    const one = applyGroove(style, t.id);
    expect(one.groove).toEqual(g(66));
    expect(one.tracks.find((x) => x.id === t.id)!.groove).toEqual(STRAIGHT_GROOVE);
    expect(one.sections.mainA!.notes[other.id]![0]!.start).toBe(120);
    expect(grooveFor(one, one.tracks.find((x) => x.id === t.id)!)).toBeNull();
  });

  it('names presets and repairs stored grooves', () => {
    expect(presetOf(g(58))).toBe('mpc58');
    expect(presetOf(g(57))).toBeNull();
    expect(repairGroove(null)).toBeUndefined();
    expect(repairGroove({ swing: 90, grid: 8, feel: 'dembow' })).toEqual(g(75, 8, 'dembow'));
    expect(repairGroove({ swing: 'x', grid: 3, feel: '??' })).toEqual(STRAIGHT_GROOVE);
  });
});
