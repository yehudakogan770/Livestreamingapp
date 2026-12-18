import { describe, expect, it } from 'vitest';
import { styleFromGenre } from './starter';
import { ENDINGS, FILLS, INTROS, density, hasNotes, makeSections } from './variations';
import { humanizePart, humanizeStyle } from './humanize';
import { SECTIONS, barTicks, sectionTicks, type SectionId, type Style } from '../model';
import { repairStyle } from '../formats/project';

/** A style with only Main A (as someone who made one Main has). */
function onlyMainA(genre: string): Style {
  const s = styleFromGenre(genre);
  return { ...s, sections: { mainA: s.sections.mainA! }, song: undefined };
}
const ALL: SectionId[] = SECTIONS.filter((s) => s !== 'mainA');
const kit = (s: Style) => s.tracks.find((t) => t.part === 'rhythm1')!;

function expectInside(s: Style) {
  const ids = new Set<string>();
  for (const id of SECTIONS) {
    const sec = s.sections[id];
    if (!sec) continue;
    const len = sectionTicks(s, sec);
    for (const ns of Object.values(sec.notes))
      for (const n of ns) {
        expect(ids.has(n.id), `${id} duplicate id`).toBe(false);
        ids.add(n.id);
        expect(n.start, id).toBeGreaterThanOrEqual(0);
        expect(n.start + n.length, id).toBeLessThanOrEqual(len);
        expect(n.length).toBeGreaterThan(0);
        expect(n.velocity >= 1 && n.velocity <= 127).toBe(true);
        expect(n.pitch >= 0 && n.pitch <= 127).toBe(true);
      }
  }
  expect(repairStyle(JSON.parse(JSON.stringify(s)))).toBeTruthy();
}

describe('making sections from Main A', () => {
  for (const genre of ['house', 'pop', 'trap', 'waltz', 'bossa', 'dnb']) {
    it(`${genre}: Main B, C and D get busier, keep the sounds and the length`, () => {
      const base = onlyMainA(genre);
      const { style, made } = makeSections(base, ['mainB', 'mainC', 'mainD']);
      expect(made).toEqual(['mainB', 'mainC', 'mainD']);
      const d = (['mainA', 'mainB', 'mainC', 'mainD'] as const).map((id) => density(style, id));
      for (let i = 1; i < 4; i++) expect(d[i]!, `${genre} ${i}`).toBeGreaterThan(d[i - 1]!);
      for (const id of ['mainB', 'mainC', 'mainD'] as const) expect(style.sections[id]!.bars).toBe(base.sections.mainA!.bars);
      expect(style.tracks).toEqual(base.tracks);
      // The hats get busier on the kit.
      const hats = (id: SectionId) => (style.sections[id]!.notes[kit(style).id] ?? []).filter((n) => n.pitch === 42 || n.pitch === 44 || n.pitch === 46).length;
      expect(hats('mainC')).toBeGreaterThan(hats('mainA'));
      expectInside(style);
    });
  }

  it('fills are one bar, keep the groove first and put the fill in the last bar, with a pickup', () => {
    const { style } = makeSections(onlyMainA('house'), ALL);
    const barT = barTicks(style);
    for (const id of [...FILLS, 'break'] as const) expect(style.sections[id]!.bars).toBe(1);
    for (const id of FILLS) {
      const drums = style.sections[id]!.notes[kit(style).id]!;
      const late = drums.filter((n) => n.start >= barT / 2);
      // The fill: snares or toms in the second half, the busiest at the end.
      expect(late.filter((n) => [37, 38, 39, 40, 41, 43, 45, 47, 48, 50].includes(n.pitch)).length, id).toBeGreaterThanOrEqual(4);
      const lastBeat = drums.filter((n) => n.start >= barT - barT / 4);
      expect(lastBeat.length).toBeGreaterThanOrEqual(3);
      expect(Math.max(...lastBeat.map((n) => n.velocity))).toBeGreaterThan(100);
    }
    // Fill C and D run down the toms.
    for (const id of ['fillC', 'fillD'] as const)
      expect(style.sections[id]!.notes[kit(style).id]!.some((n) => [41, 43, 45, 47, 48, 50].includes(n.pitch))).toBe(true);
    // The bass walks into the next bar on its last beat.
    const bass = style.tracks.find((t) => t.part === 'bass')!;
    expect(style.sections.fillB!.notes[bass.id]!.filter((n) => n.start >= barT - barT / 4).length).toBe(3);
    expectInside(style);
  });

  it('intros build in and endings land on one final hit', () => {
    const { style, made } = makeSections(onlyMainA('pop'), ALL);
    expect(made.sort()).toEqual([...ALL].sort());
    expect([...INTROS].map((id) => style.sections[id]!.bars)).toEqual([2, 4, 4]);
    expect([...ENDINGS].map((id) => style.sections[id]!.bars)).toEqual([2, 3, 4]);
    const barT = barTicks(style);
    for (const id of ENDINGS) {
      const sec = style.sections[id]!;
      const lastBarNotes = Object.values(sec.notes)
        .flat()
        .filter((n) => n.start >= (sec.bars - 1) * barT);
      expect(new Set(lastBarNotes.map((n) => n.start)).size, id).toBe(1);
      expect(lastBarNotes[0]!.start).toBe((sec.bars - 1) * barT);
    }
    // Intro B: the bass comes in halfway, not on the first bar.
    const bass = style.tracks.find((t) => t.part === 'bass')!;
    expect(style.sections.introB!.notes[bass.id]!.every((n) => n.start >= 2 * barT)).toBe(true);
    expectInside(style);
  });

  it('only makes what was chosen, says what had notes, and leaves a style with no Main A as it is', () => {
    const base = onlyMainA('house');
    const { style } = makeSections(base, ['fillA']);
    expect(Object.keys(style.sections).sort()).toEqual(['fillA', 'mainA']);
    expect(hasNotes(style, 'fillA')).toBe(true);
    expect(hasNotes(style, 'fillB')).toBe(false);
    const empty = { ...base, sections: {} };
    expect(makeSections(empty, ALL).made).toEqual([]);
    expect(makeSections(empty, ALL).style).toBe(empty);
  });

  it('a crash on the next 1 goes on the Main each fill leads into', () => {
    const base = onlyMainA('house');
    const cymbalAt0 = (s: Style) => s.sections.mainA!.notes[kit(s).id]!.some((n) => n.start === 0 && n.pitch === 49);
    expect(cymbalAt0(base)).toBe(false);
    expect(cymbalAt0(makeSections(base, ['fillA'], { crashOnNext: true }).style)).toBe(true);
    expect(cymbalAt0(makeSections(base, ['fillA']).style)).toBe(false);
  });
});

describe('humanize', () => {
  const s = styleFromGenre('house');
  const barT = barTicks(s);
  const beatT = barT / 4;

  it('moves hats more than the kick, and the same seed gives the same result', () => {
    const notes = Array.from({ length: 64 }, (_, i) => ({ id: `n${i}`, pitch: i % 2 ? 42 : 36, start: (i >> 1) * (beatT / 2), length: 60, velocity: 90 }));
    const o = { drums: true, barT, beatT, len: 16 * beatT, seed: 'x' };
    const a = humanizePart(notes, { timing: 100, velocity: 100, accents: 'none', accentAmount: 0 }, o);
    expect(humanizePart(notes, { timing: 100, velocity: 100, accents: 'none', accentAmount: 0 }, o)).toEqual(a);
    const spread = (pitch: number, f: (n: (typeof a)[number], i: number) => number) => {
      const xs = a
        .map((n, i) => [n, i] as const)
        .filter(([n]) => n.pitch === pitch)
        .map(([n, i]) => Math.abs(f(n, i)));
      return xs.reduce((x, y) => x + y, 0) / xs.length;
    };
    expect(spread(42, (n) => n.velocity - 90)).toBeGreaterThan(spread(36, (n) => n.velocity - 90));
    expect(spread(42, (n, i) => n.start - notes[i]!.start)).toBeGreaterThan(spread(36, (n, i) => n.start - notes[i]!.start));
    // Nothing moves at zero.
    expect(humanizePart(notes, { timing: 0, velocity: 0, accents: 'none', accentAmount: 0 }, o)).toEqual(notes);
  });

  it('accents the backbeat or the downbeat', () => {
    const notes = [0, 1, 2, 3].map((b) => ({ id: `n${b}`, pitch: 38, start: b * beatT, length: 60, velocity: 80 }));
    const o = { drums: true, barT, beatT, len: barT, seed: 'y' };
    const back = humanizePart(notes, { timing: 0, velocity: 0, accents: 'backbeats', accentAmount: 100 }, o);
    expect(back[1]!.velocity).toBeGreaterThan(back[0]!.velocity);
    expect(back[3]!.velocity).toBeGreaterThan(back[2]!.velocity);
    const down = humanizePart(notes, { timing: 0, velocity: 0, accents: 'downbeats', accentAmount: 100 }, o);
    expect(down[0]!.velocity).toBeGreaterThan(down[1]!.velocity);
  });

  it('a whole section or one part, keeping chords together and notes inside', () => {
    const one = humanizeStyle(s, { section: 'mainA', trackId: kit(s).id }, { timing: 80, velocity: 80, accents: 'both', accentAmount: 50 });
    for (const t of s.tracks) {
      const before = s.sections.mainA!.notes[t.id];
      if (t.id === kit(s).id) expect(one.sections.mainA!.notes[t.id]).not.toEqual(before);
      else expect(one.sections.mainA!.notes[t.id]).toBe(before);
    }
    expect(one.sections.mainB).toBe(s.sections.mainB);
    const all = humanizeStyle(s, { allSections: true }, { timing: 100, velocity: 50, accents: 'none', accentAmount: 0 });
    const chord = s.tracks.find((t) => t.part === 'chord1')!;
    const byStart = new Map<number, number[]>();
    for (const n of s.sections.mainA!.notes[chord.id]!) byStart.set(n.start, [...(byStart.get(n.start) ?? []), n.id as unknown as number]);
    const moved = new Map(all.sections.mainA!.notes[chord.id]!.map((n) => [n.id, n.start]));
    for (const ids of byStart.values()) expect(new Set(ids.map((id) => moved.get(id as unknown as string))).size).toBe(1);
    expectInside(all);
  });
});
