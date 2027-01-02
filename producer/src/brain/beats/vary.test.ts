import { describe, expect, it } from 'vitest';
import { styleFromGenre } from '../../app/starter';
import type { Style } from '../../model';
import { chances, gridOf, isDrumTrack, ROLES, stepsPerBar } from './beatModel';
import { baseBeatModel, myBeatModel } from './models';
import { hasDrums, sameDrums, varyDrums } from './vary';

const style = styleFromGenre('house');
const drumNotes = (s: Style) => s.tracks.filter(isDrumTrack).flatMap((t) => s.sections.mainA!.notes[t.id] ?? []);
const models = { base: baseBeatModel(), mine: null };

describe('beat model', () => {
  it('learns where hits go: kicks on the beats more than between them', () => {
    const on = (step: number) => 1 - chances([{ m: models.base, w: 1 }], ['kick', 'kick|16|' + step])[0]!;
    expect(on(0)).toBeGreaterThan(0.4);
    expect(on(4)).toBeGreaterThan(on(3) * 2);
    expect(on(3)).toBeLessThan(0.2);
  });

  it('reads drums onto the grid and back', () => {
    const t = style.tracks.find(isDrumTrack)!;
    const g = gridOf(style.sections.mainA!.notes[t.id]!, style.sections.mainA!.bars, stepsPerBar(style));
    expect(g.hits.kick.filter(Boolean).length).toBeGreaterThan(0);
    expect(ROLES.reduce((n, r) => n + g.hits[r].filter(Boolean).length, 0) + g.off.length).toBe(style.sections.mainA!.notes[t.id]!.length);
  });
});

describe('varying a section', () => {
  it('has drums to vary', () => expect(hasDrums(style, 'mainA')).toBe(true));

  it('less busy takes hits out, keeping the kick on the beat', () => {
    const before = drumNotes(style);
    const after = drumNotes(varyDrums(style, 'mainA', 'less', models, 1));
    expect(after.length).toBeLessThan(before.length);
    expect(after.some((n) => (n.pitch === 36 || n.pitch === 35) && n.start === 0)).toBe(true);
  });

  it('busier adds hits', () => {
    expect(drumNotes(varyDrums(style, 'mainA', 'busier', models, 2)).length).toBeGreaterThan(drumNotes(style).length);
  });

  it('more like this changes some hits and keeps most', () => {
    const before = drumNotes(style);
    const after = drumNotes(varyDrums(style, 'mainA', 'more', models, 3));
    const key = (n: { pitch: number; start: number }) => `${n.pitch}:${n.start}`;
    const was = new Set(before.map(key));
    const same = after.filter((n) => was.has(key(n))).length;
    expect(same).toBeLessThan(Math.max(before.length, after.length));
    expect(same).toBeGreaterThan(before.length * 0.5);
  });

  it('hit harder plays every hit at least as hard', () => {
    const before = drumNotes(style);
    const after = drumNotes(varyDrums(style, 'mainA', 'harder', models));
    expect(after).toHaveLength(before.length);
    expect(after.reduce((a, n) => a + n.velocity, 0)).toBeGreaterThan(before.reduce((a, n) => a + n.velocity, 0));
    expect(after.every((n) => n.velocity <= 127)).toBe(true);
  });

  it('sounds like my beats: writes hats where the saved beats have them', () => {
    // "My" beats: hats on the 'e' and 'a' sixteenths, never where house has them.
    const mine = styleFromGenre('house');
    const t = mine.tracks.find(isDrumTrack)!;
    const sec = mine.sections.mainA!;
    const bars = sec.bars;
    const notes = [];
    for (let b = 0; b < bars; b++)
      for (let s = 0; s < 16; s++) {
        if (s % 4 === 0) notes.push({ id: `k${b}${s}`, pitch: 36, start: (b * 16 + s) * 120, length: 120, velocity: 110 });
        if (s % 2 === 1) notes.push({ id: `h${b}${s}`, pitch: 42, start: (b * 16 + s) * 120, length: 60, velocity: 90 });
      }
    mine.sections = { mainA: { ...sec, notes: { [t.id]: notes } } };
    const m = myBeatModel([mine, mine, mine])!;
    const varied = varyDrums(style, 'mainA', 'mine', { base: models.base, mine: m }, 5);
    const hats = drumNotes(varied).filter((n) => n.pitch === 42 || n.pitch === 44);
    expect(hats.length).toBeGreaterThan(0);
    expect(hats.filter((n) => Math.round(n.start / 120) % 2 === 1).length / hats.length).toBeGreaterThan(0.8);
  });
});

describe('telling whether a variation changed anything', () => {
  it('sees the same drums with new note ids as the same, and harder hits as a change', () => {
    const copy: Style = structuredClone(style);
    for (const notes of Object.values(copy.sections.mainA!.notes)) for (const n of notes ?? []) n.id = `x${n.id}`;
    expect(sameDrums(style, copy, 'mainA')).toBe(true);
    expect(sameDrums(style, varyDrums(style, 'mainA', 'harder', models), 'mainA')).toBe(false);
  });
});
