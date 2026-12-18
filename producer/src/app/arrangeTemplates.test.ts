import { describe, expect, it } from 'vitest';
import type { SectionId, Style } from '../model';
import { SECTIONS } from '../model';
import { clipStyle } from './clipsTestStyle';
import { BUILD_UP_SLOTS, GENRE_TEMPLATES, findBuildUp, genreTemplate, planArrangement } from './arrangeTemplates';
import { partStarts, songBars, songNotes } from './song';
import { RISER_KEY } from './buildup';
import { styleFromGenre } from './starter';

const ALL = { buildUps: true, chords: true, tempo: false };

describe('arrangement templates', () => {
  it('lays out intro, build, drop, break, build, drop, outro from the style’s sections', () => {
    const style = clipStyle();
    const plan = planArrangement(style, 'house', ALL)!;
    expect(plan.roles.map((r) => r.role)).toEqual(['intro', 'build', 'drop', 'break', 'build', 'drop', 'outro']);
    // House: 16 8 16 16 8 16 16 bars.
    expect(plan.roles.map((r) => r.bars)).toEqual([16, 8, 16, 16, 8, 16, 16]);
    const song = plan.style.song!;
    expect(songBars(song)).toBe(96);
    // Starts with the intro, ends with the ending.
    expect(song[0]!.section).toBe('introA');
    expect(song[song.length - 1]!.section).toBe('endingA');
    // The busiest Main plays the drops, the quietest the break.
    const starts = partStarts(song);
    const at = (bar: number) => song[starts.filter((s) => s <= bar).length - 1]!;
    expect(at(plan.roles[2]!.start).section).toBe('mainB');
    expect(at(plan.roles[3]!.start).section).toBe('mainA');
  });

  it('writes a build-up into a free section and plays it at the end of each build', () => {
    const style = clipStyle();
    const plan = planArrangement(style, 'house', ALL)!;
    expect(plan.madeBuildUp).toBe(true);
    expect(plan.buildUp).toBe(BUILD_UP_SLOTS.find((s) => !style.sections[s]));
    const up = plan.style.sections[plan.buildUp!]!;
    expect(up.bars).toBe(4);
    // A riser on a drum part and a high-pass sweep.
    expect(Object.values(up.notes).some((ns) => ns.some((n) => n.pitch === RISER_KEY))).toBe(true);
    expect(findBuildUp(plan.style)).toBe(plan.buildUp);
    // Each build: its Main, then the build-up for the last four bars, then the drop.
    const song = plan.style.song!;
    const ups = song.map((p, i) => [p, i] as const).filter(([p]) => p.section === plan.buildUp);
    expect(ups).toHaveLength(2);
    for (const [, i] of ups) expect(song[i + 1]!.section).toBe('mainB');
    // The Mains it came from are as they were.
    expect(plan.style.sections.mainA).toBe(style.sections.mainA);
    // A build-up the style has is used, not made again.
    const again = planArrangement(plan.style, 'trap', ALL)!;
    expect(again.madeBuildUp).toBe(false);
    expect(again.buildUp).toBe(plan.buildUp);
  });

  it('drops the drums and bass out in the break and keeps the leads back in the intro', () => {
    const style = clipStyle();
    const plan = planArrangement(style, 'dubstep', ALL)!;
    const song = plan.style.song!;
    const starts = partStarts(song);
    const breakRole = plan.roles[3]!;
    const breakPart = song[starts.indexOf(breakRole.start)]!;
    expect(breakPart.lanes).toEqual({ d: { off: true }, b: { off: true } });
    const notes = songNotes(plan.style, song);
    const bar = 4 * 480;
    const inBreak = notes.filter((n) => n.start >= breakRole.start * bar && n.start < (breakRole.start + breakRole.bars) * bar);
    expect(inBreak.filter((n) => n.track === 'd' || n.track === 'b')).toEqual([]);
    const introMain = song.find((p) => p.section === 'mainA')!;
    expect(introMain.lanes).toEqual({ b: { off: true }, p: { off: true } });
  });

  it('fills the Mains with the genre’s progression in the key, and can set its tempo', () => {
    const style = { ...clipStyle(), scale: { root: 9, scale: 'minor' as const, snap: false, fold: false } };
    const plan = planArrangement(style, 'trap', { ...ALL, tempo: true })!;
    expect(plan.style.tempo).toBe(140);
    const drop = plan.style.song!.find((p) => p.section === 'mainB')!;
    // Trap: i i bVI bVII in A minor.
    expect(drop.chords.slice(0, 4)).toEqual(['Am', 'Am', 'F', 'G']);
    const plain = planArrangement(style, 'trap', { buildUps: false, chords: false, tempo: false })!;
    expect(plain.style.tempo).toBe(style.tempo);
    expect(plain.buildUp).toBeNull();
    expect(plain.style.sections).toBe(style.sections);
  });

  it('works with every genre and every starter style, and says so when no section is free', () => {
    for (const g of GENRE_TEMPLATES) {
      const plan = planArrangement(clipStyle(), g.id, ALL)!;
      const want = g.layout.reduce((s, r) => s + r.bars, 0);
      expect(songBars(plan.style.song!)).toBeGreaterThanOrEqual(want);
      expect(genreTemplate(g.id).name).toBe(g.name);
    }
    const full: Style = { ...clipStyle(), sections: Object.fromEntries(SECTIONS.map((s) => [s, { bars: 1, notes: {} }])) as Style['sections'] };
    const plan = planArrangement(full, 'house', ALL)!;
    expect(plan.buildUp).toBeNull();
    expect(plan.notes[0]).toMatch(/no build-up/);
    const starter = styleFromGenre('edm');
    expect(planArrangement(starter, 'future-bass', ALL)!.style.song!.length).toBeGreaterThan(6);
    const none: Style = { ...clipStyle(), sections: { introA: clipStyle().sections.introA } as Partial<Record<SectionId, never>> };
    expect(planArrangement(none, 'house', ALL)).toBeNull();
  });
});
