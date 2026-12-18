import { describe, expect, it, vi } from 'vitest';
import type { Style } from '../model';
import { blankStyle } from './files';
import { AUTO_EVERY_MS, autoDue, changeList, describeChange, overCap, sameContent } from './history';

vi.mock('../store/library', () => ({ listBackups: async () => [], saveStyle: async () => {} }));

function withNotes(s: Style, track: number, count: number, section: 'mainA' | 'mainB' = 'mainA'): Style {
  const t = s.tracks[track]!;
  const sec = s.sections[section] ?? { bars: 4, notes: {} };
  const notes = Array.from({ length: count }, (_, i) => ({ id: `n${track}-${i}`, pitch: 36 + i, start: i * 120, length: 60, velocity: 100 }));
  return { ...s, sections: { ...s.sections, [section]: { ...sec, notes: { ...sec.notes, [t.id]: notes } } } };
}

describe('what changed between versions', () => {
  const base = withNotes(blankStyle('Night drive'), 2, 4);

  it('names tempo, sections and notes by part', () => {
    const after = { ...withNotes(base, 2, 10), tempo: 128, sections: { ...withNotes(base, 2, 10).sections, mainB: { bars: 8, notes: {} } } };
    const list = changeList(base, after);
    expect(list).toContain('Tempo 120 → 128');
    expect(list).toContain('Main B added');
    expect(list).toContain('Bass: 6 notes added');
  });

  it('tells removed, edited and redrawn notes apart', () => {
    const fewer = withNotes(base, 2, 1);
    expect(changeList(base, fewer)).toContain('Bass: 3 removed');
    const t = base.tracks[2]!.id;
    const edited = structuredClone(base);
    edited.sections.mainA!.notes[t]![0]!.velocity = 40;
    expect(changeList(base, edited)).toContain('Bass: 1 edited');
    const redrawn = structuredClone(base);
    redrawn.sections.mainA!.notes[t]![0]!.id = 'new';
    expect(changeList(base, redrawn)).toContain('Bass: 1 note changed');
  });

  it('names sounds, mix, song, name and section length', () => {
    const after = structuredClone(base);
    after.tracks[0]!.voice = 's-kit-trap-modern';
    after.tracks[1]!.volume = 0.2;
    after.name = 'Night drive 2';
    after.sections.mainA!.bars = 8;
    after.song = [];
    const list = changeList(base, after);
    expect(list).toEqual(expect.arrayContaining(['Renamed to “Night drive 2”', 'Rhythm 1: new sound', 'Mix changed', 'Song changed', 'Main A 4 → 8 bars']));
  });

  it('keeps the line short', () => {
    const after = { ...structuredClone(base), tempo: 90, name: 'X', beatsPerBar: 3 };
    after.tracks[0]!.voice = 'other';
    expect(describeChange(base, after)).toMatch(/; and 1 more$/);
    expect(describeChange(null, base)).toBe('First version');
    expect(describeChange(base, { ...base, updated: base.updated + 5 })).toBe('No changes');
  });

  it('counts two versions differing only in when they were saved as the same', () => {
    expect(sameContent(base, { ...base, updated: 1, created: 2 })).toBe(true);
    expect(sameContent(base, { ...base, tempo: 99 })).toBe(false);
  });
});

describe('which versions are kept', () => {
  const v = (i: number, reason: 'auto' | 'saved' = 'auto') => ({ key: `k${i}`, time: i, reason });

  it('lets the oldest kept while working go first, keeping saved ones', () => {
    const list = [v(1, 'saved'), v(2), v(3), v(4, 'saved'), v(5)];
    expect(overCap(list, 3)).toEqual(['k2', 'k3']);
    expect(overCap(list, 5)).toEqual([]);
  });

  it('lets the oldest saved ones go when only those are left', () => {
    const list = [v(1, 'saved'), v(2, 'saved'), v(3, 'saved'), v(4)];
    expect(overCap(list, 2)).toEqual(['k4', 'k1']);
  });

  it('keeps one every few minutes of editing, never for time alone', () => {
    expect(autoDue(10 * AUTO_EVERY_MS, 0, null)).toBe(false);
    expect(autoDue(1000 + AUTO_EVERY_MS - 1, 0, 1000)).toBe(false);
    expect(autoDue(1000 + AUTO_EVERY_MS, 0, 1000)).toBe(true);
  });
});

describe('the history kept on the device', () => {
  it('keeps a version only when it differs from the last, at most the cap, and lists them newest first with the library’s', async () => {
    const { memoryKept } = await import('../store/kept');
    const h = await import('../store/history');
    h.setHistoryStore(memoryKept());
    const s = blankStyle('Kept');
    expect(await h.keepVersion(s, 'opened', 1000)).not.toBeNull();
    expect(await h.keepVersion({ ...s, updated: 5 }, 'auto', 2000)).toBeNull();
    for (let i = 0; i < 60; i++) await h.keepVersion({ ...s, tempo: 60 + i }, i % 10 === 0 ? 'saved' : 'auto', 3000 + i);
    const list = await h.listVersions(s.id);
    expect(list.length).toBe(50);
    expect(list[0]!.style.tempo).toBe(119);
    expect(list.every((x, i) => i === 0 || x.time < list[i - 1]!.time)).toBe(true);
    // Every saved one survived the cap.
    expect(list.filter((x) => x.reason === 'saved').length).toBe(6);
    // Another style's versions are its own.
    expect(await h.listVersions('nothing')).toEqual([]);
  });
});
