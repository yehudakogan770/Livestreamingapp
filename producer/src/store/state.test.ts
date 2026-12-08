import { beforeEach, describe, expect, it, vi } from 'vitest';

const saved: unknown[] = [];
vi.mock('./library', () => ({ saveStyle: vi.fn(async (s: unknown) => void saved.push(s)) }));

import { change, getState, openStyle, redo, undo, flush, setNotes, closeStyle } from './state';
import { blankStyle } from '../app/files';

describe('the open style', () => {
  beforeEach(() => {
    closeStyle();
    saved.length = 0;
  });

  it('undoes and redoes changes, and saves after each', async () => {
    openStyle(blankStyle('A'));
    change((s) => ({ ...s, tempo: 90 }));
    change((s) => ({ ...s, tempo: 100 }));
    expect(getState().style!.tempo).toBe(100);
    undo();
    expect(getState().style!.tempo).toBe(90);
    undo();
    expect(getState().style!.tempo).toBe(120);
    expect(getState().canUndo).toBe(false);
    redo();
    expect(getState().style!.tempo).toBe(90);
    await flush();
    expect((saved.at(-1) as { tempo: number }).tempo).toBe(90);
  });

  it('a slider dragged is one undo step', () => {
    openStyle(blankStyle('B'));
    for (let t = 121; t < 140; t++) change((s) => ({ ...s, tempo: t }), 'tempo');
    undo();
    expect(getState().style!.tempo).toBe(120);
  });

  it('notes go into the section and part given', () => {
    const s = blankStyle('C');
    s.sections.mainA = { bars: 2, notes: {} };
    openStyle(s);
    const t = s.tracks[2]!.id;
    setNotes('mainA', t, (ns) => [...ns, { id: 'n1', pitch: 36, start: 0, length: 240, velocity: 100 }]);
    expect(getState().style!.sections.mainA!.notes[t]).toHaveLength(1);
    // A section that isn't there is left alone.
    setNotes('mainB', t, () => [{ id: 'n2', pitch: 36, start: 0, length: 240, velocity: 100 }]);
    expect(getState().style!.sections.mainB).toBeUndefined();
  });
});
