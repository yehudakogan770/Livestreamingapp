import { beforeEach, describe, expect, it } from 'vitest';
import { SECTIONS } from '../model';
import { BUILT_IN_TEMPLATES, styleFromBuiltIn, styleFromTemplate, templateFrom } from './templates';
import { blankStyle } from './files';
import { memoryKept } from '../store/kept';
import { deleteTemplate, listTemplates, renameTemplate, saveTemplate, setTemplateStore } from '../store/templates';
import { favorites, isFavorite, reloadFavorites, setFavorites, toggleFavorite } from '../store/favorites';

describe('the EDM templates', () => {
  const tempos: Record<string, number> = { 'tpl-house': 124, 'tpl-future-bass': 150, 'tpl-dubstep': 140, 'tpl-trap': 140, 'tpl-techno': 132 };

  it('are house, future bass, dubstep, trap and techno', () => {
    expect(BUILT_IN_TEMPLATES.map((t) => t.name)).toEqual(['House', 'Future bass', 'Dubstep', 'Trap', 'Techno']);
  });

  for (const t of BUILT_IN_TEMPLATES)
    it(`${t.name}: its tempo, all eight parts, full sections and a song`, () => {
      const s = styleFromBuiltIn(t);
      expect(s.name).toBe(t.name);
      expect(s.tempo).toBe(tempos[t.id]);
      expect(s.tracks).toHaveLength(8);
      const secs = SECTIONS.filter((id) => s.sections[id]);
      expect(secs).toEqual(expect.arrayContaining(['introA', 'mainA', 'mainB', 'mainC', 'mainD', 'fillA', 'break', 'endingA']));
      const notes = Object.values(s.sections.mainA!.notes).reduce((n, ns) => n + ns.length, 0);
      expect(notes).toBeGreaterThan(20);
      expect(s.song!.length).toBeGreaterThanOrEqual(6);
      expect(s.song!.some((p) => p.section.startsWith('intro'))).toBe(true);
      expect(s.song!.some((p) => p.section.startsWith('ending'))).toBe(true);
      // Every song part plays a section the style has.
      for (const p of s.song!) expect(s.sections[p.section]).toBeTruthy();
    });

  it('makes a new style each time', () => {
    const a = styleFromBuiltIn(BUILT_IN_TEMPLATES[0]!);
    const b = styleFromBuiltIn(BUILT_IN_TEMPLATES[0]!);
    expect(a.id).not.toBe(b.id);
  });
});

describe('your own templates', () => {
  const style = () => {
    const s = blankStyle('Club tool');
    s.tempo = 126;
    s.sections.mainA = { bars: 4, notes: { [s.tracks[0]!.id]: [{ id: 'n1', pitch: 36, start: 0, length: 60, velocity: 100 }] }, automation: {} };
    s.audioTracks = [];
    return s;
  };

  it('keeps notes, or only the layout', () => {
    const withNotes = templateFrom(style(), 'House tool', true, 5);
    expect(withNotes.name).toBe('House tool');
    expect(withNotes.about).toBe('126 BPM · 1 section · with notes');
    expect(withNotes.style.sections.mainA!.notes[withNotes.style.tracks[0]!.id]).toHaveLength(1);
    expect(withNotes.style.audioTracks).toBeUndefined();
    const layout = templateFrom(style(), '  ', false);
    expect(layout.name).toBe('Club tool');
    expect(layout.style.sections.mainA).toEqual({ bars: 4, notes: {} });
    expect(layout.about).toContain('layout only');
  });

  it('starts a new style: its own id and note ids, the template unchanged', () => {
    const t = templateFrom(style(), 'House tool', true);
    const s = styleFromTemplate(t, 99);
    expect(s.id).not.toBe(t.style.id);
    expect(s.name).toBe('House tool');
    expect(s.created).toBe(99);
    const note = s.sections.mainA!.notes[s.tracks[0]!.id]![0]!;
    expect(note.id).not.toBe('n1');
    expect(t.style.sections.mainA!.notes[t.style.tracks[0]!.id]![0]!.id).toBe('n1');
  });

  it('are kept on the device, renamed and deleted', async () => {
    setTemplateStore(memoryKept());
    const a = templateFrom(style(), 'One', true, 1);
    const b = templateFrom(style(), 'Two', false, 2);
    await saveTemplate(a);
    await saveTemplate(b);
    expect((await listTemplates()).map((t) => t.name)).toEqual(['Two', 'One']);
    await renameTemplate(a.key, 'First');
    expect((await listTemplates()).map((t) => t.name)).toEqual(['Two', 'First']);
    await deleteTemplate(b.key);
    expect((await listTemplates()).map((t) => t.name)).toEqual(['First']);
  });
});

describe('favorites', () => {
  beforeEach(() => {
    localStorage.clear();
    reloadFavorites();
  });

  it('are starred and unstarred by kind, and kept', () => {
    expect(toggleFavorite('loop', 'l1')).toBe(true);
    expect(toggleFavorite('fx', 'f1')).toBe(true);
    expect(isFavorite('loop', 'l1')).toBe(true);
    expect(isFavorite('fx', 'l1')).toBe(false);
    reloadFavorites();
    expect(favorites('loop')).toEqual(['l1']);
    expect(toggleFavorite('loop', 'l1')).toBe(false);
    expect(favorites('loop')).toEqual([]);
  });

  it('keep the sounds starred before (same storage)', () => {
    localStorage.setItem('lumora.producer.favoriteVoices', JSON.stringify(['s-pro-grand', 7, 's-pro-grand']));
    reloadFavorites();
    expect(favorites('sound')).toEqual(['s-pro-grand']);
    setFavorites('style', ['a', 'b', 'a']);
    expect(JSON.parse(localStorage.getItem('lumora.producer.favoriteStyles')!)).toEqual(['a', 'b']);
  });
});
