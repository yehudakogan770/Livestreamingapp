import { describe, expect, it } from 'vitest';
import { styleFromGenre } from '../app/starter';
import { CHORDS_ONLY, isDrumPart, sheetFor, sheetParts } from '../app/sheetSource';
import { cursorAt, drawPages, drawSheet } from './sheetDraw';

const pop = styleFromGenre('pop');

describe('sheet music drawing', () => {
  it('draws every part of a starting style, section and song, as a whole SVG', () => {
    for (const scope of [{ kind: 'section', section: 'mainA' } as const, { kind: 'song' } as const]) {
      const parts = sheetParts(pop, scope);
      expect(parts.length).toBeGreaterThan(3);
      for (const p of [...parts.map((x) => x.id), ...(scope.kind === 'song' ? [CHORDS_ONLY] : [])]) {
        const data = sheetFor(pop, { scope, part: p, staff: 'auto', grid: 0 });
        expect(data.sheet.bars.length).toBeGreaterThan(0);
        if (p !== CHORDS_ONLY && isDrumPart(pop, p)) expect(data.sheet.clefs).toEqual(['percussion']);
        const drawn = drawSheet(data.sheet, { width: 900, space: 8, title: data.title, subtitle: data.subtitle, tempo: pop.tempo });
        expect(drawn.svg.startsWith('<svg')).toBe(true);
        expect(drawn.svg).not.toMatch(/NaN|undefined|Infinity/);
        expect(drawn.systems.length).toBeGreaterThan(0);
        for (const s of drawn.systems) for (const b of s.bars) expect(b.x1).toBeGreaterThan(b.x0);
      }
    }
  });

  it('puts the playback cursor in the bar being played, and splits pages for print', () => {
    const data = sheetFor(pop, { scope: { kind: 'song' }, part: CHORDS_ONLY, staff: 'auto', grid: 0 });
    const drawn = drawSheet(data.sheet, { width: 700, space: 8, title: data.title });
    const first = cursorAt(drawn, 0, data.barTicks)!;
    const later = cursorAt(drawn, data.barTicks * 2 + data.barTicks / 2, data.barTicks)!;
    const bar2 = drawn.systems.flatMap((s) => s.bars).find((b) => b.index === 2)!;
    expect(first.x).toBeLessThan(later.x);
    expect(later.x).toBeGreaterThan(bar2.x0);
    expect(later.x).toBeLessThan(bar2.x1);
    const pages = drawPages(data.sheet, { width: 690, space: 7, title: data.title, pageHeight: 930 });
    expect(pages.length).toBeGreaterThan(0);
    for (const p of pages) expect(p.startsWith('<svg')).toBe(true);
  });
});
