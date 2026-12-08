import { describe, expect, it } from 'vitest';
import { GENRES, makeParts, styleFromGenre } from './starter';
import { barTicks, sectionTicks, SECTIONS } from '../model';
import { repairStyle } from '../formats/project';
import { styleToSty, readSty } from '../formats/sty';

describe('starting styles', () => {
  it('every kind of music makes a whole style whose notes all fit their sections', () => {
    expect(GENRES.length).toBeGreaterThanOrEqual(8);
    for (const g of GENRES) {
      const s = styleFromGenre(g.id);
      expect(s.tempo).toBe(g.tempo);
      for (const id of ['introA', 'mainA', 'mainB', 'fillA', 'fillB', 'endingA'] as const) {
        const sec = s.sections[id];
        expect(sec, `${g.id} ${id}`).toBeTruthy();
        const len = sectionTicks(s, sec!);
        const all = Object.values(sec!.notes).flat();
        expect(all.length, `${g.id} ${id} has notes`).toBeGreaterThan(0);
        for (const n of all) {
          expect(n.start).toBeGreaterThanOrEqual(0);
          expect(n.start).toBeLessThan(len);
          expect(n.length).toBeGreaterThan(0);
          expect(n.velocity).toBeGreaterThanOrEqual(1);
          expect(n.velocity).toBeLessThanOrEqual(127);
        }
      }
      // It survives the app's own check unchanged in shape.
      const back = repairStyle(JSON.parse(JSON.stringify(s)));
      expect(back && Object.keys(back.sections).sort()).toEqual(Object.keys(s.sections).sort());
    }
  });

  it('slow music gets a soft pad in Main A, fast music does not', () => {
    const slow = GENRES.find((g) => g.slow);
    const fast = GENRES.find((g) => !g.slow);
    const padOf = (id: string) => {
      const s = styleFromGenre(id);
      const pad = s.tracks.find((t) => t.part === 'pad')!;
      return s.sections.mainA!.notes[pad.id]?.length ?? 0;
    };
    if (slow) expect(padOf(slow.id)).toBeGreaterThan(0);
    if (fast) expect(padOf(fast.id)).toBe(0);
  });

  it('fills end with a snare build-up: faster hits, louder, in the second half of the bar', () => {
    const s = styleFromGenre(GENRES[0]!.id);
    const drums = s.tracks.find((t) => t.part === 'rhythm1')!;
    const fill = s.sections.fillA!.notes[drums.id]!;
    const bar = barTicks(s);
    const snares = fill.filter((n) => n.pitch === 38 && n.start >= bar / 2).sort((a, b) => a.start - b.start);
    expect(snares.length).toBeGreaterThanOrEqual(4);
    expect(snares[snares.length - 1]!.velocity).toBeGreaterThan(snares[0]!.velocity);
  });

  it('a whole style goes to a keyboard style file and back with every section', () => {
    const s = styleFromGenre('house');
    const back = readSty(styleToSty(s, () => undefined)).style;
    for (const id of SECTIONS) expect(!!back.sections[id], id).toBe(!!s.sections[id]);
    expect(back.tempo).toBe(s.tempo);
  });

  it('"make parts for me" fills only the chosen parts and keeps the others', () => {
    const s = styleFromGenre('pop');
    const phrase = s.tracks.find((t) => t.part === 'phrase1')!;
    const bass = s.tracks.find((t) => t.part === 'bass')!;
    const before = s.sections.mainB!.notes[phrase.id];
    const next = makeParts(s, 'mainB', { beat: 'trap', drums: false, bass: true, chords: false, pad: false, phrase: false, buildUp: false });
    expect(next.sections.mainB!.notes[phrase.id]).toBe(before);
    expect(next.sections.mainB!.notes[bass.id]).not.toBe(s.sections.mainB!.notes[bass.id]);
    expect(next.sections.mainB!.notes[bass.id]!.length).toBeGreaterThan(0);
  });
});
