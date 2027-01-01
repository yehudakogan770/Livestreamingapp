import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import type { Note } from '../model';
import { ShaperPanel } from './ShaperPanel';
import { blankStyle } from '../app/files';
import { DEFAULT_SHAPER } from '../audio/shaper/settings';
import { openStyle } from '../store/state';

const note = (pitch: number): Note => ({ id: `n${pitch}`, pitch, start: 0, length: 120, velocity: 100 });
const part = () => screen.getByRole('combobox', { name: 'Part' }) as HTMLSelectElement;
const shown = () => part().selectedOptions[0]!.textContent;

const g = globalThis as { ResizeObserver?: unknown };
let had: unknown;
beforeAll(() => {
  had = g.ResizeObserver;
  g.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
});
afterAll(() => {
  g.ResizeObserver = had;
});

describe('Shaper trigger part', () => {
  it('says when the trigger part plays nothing here, or is gone (it restarts each bar then)', () => {
    const s = blankStyle('Shaper');
    const drums = s.tracks.find((t) => t.part === 'rhythm1')!;
    const bass = s.tracks.find((t) => t.part === 'bass')!;
    const pad = s.tracks.find((t) => t.part === 'pad')!;
    // The drums play a snare only (no kick), the bass nothing.
    s.sections = { mainA: { bars: 1, notes: { [drums.id]: [note(38)] } } };
    act(() => openStyle(s));
    const panel = (source: string) => (
      <ShaperPanel style={s} track={pad} fx={{ ...DEFAULT_SHAPER, on: true, retrigger: 'note', source }} color="#888" onChange={() => {}} />
    );
    const { rerender } = render(panel('kick'));
    expect(shown()).toBe('The kick (drum parts) (no notes here — restarts each bar)');
    rerender(panel(bass.id));
    expect(shown()).toMatch(/ \(no notes here — restarts each bar\)$/);
    rerender(panel('gone-part'));
    expect(part().value).toBe('gone-part');
    expect(shown()).toBe('Part removed (restarts each bar)');
    s.sections.mainA!.notes[drums.id] = [note(36)];
    s.sections.mainA!.notes[bass.id] = [note(40)];
    rerender(panel('kick'));
    expect(shown()).toBe('The kick (drum parts)');
    rerender(panel(bass.id));
    expect(shown()).not.toMatch(/restarts/);
  });
});
