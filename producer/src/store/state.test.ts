import { beforeEach, describe, expect, it, vi } from 'vitest';

const saved: unknown[] = [];
vi.mock('./library', () => ({ saveStyle: vi.fn(async (s: unknown) => void saved.push(s)) }));

import { change, getState, openStyle, redo, undo, flush, setNotes, closeStyle, liveTrackFor } from './state';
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

  it('a note drawn and dragged longer is one undo step', () => {
    const s = blankStyle('D');
    s.sections.mainA = { bars: 1, notes: {} };
    openStyle(s);
    const t = s.tracks[2]!.id;
    // The piano roll adds the note and sizes it with the same key (noteMerge in PianoRoll.tsx).
    setNotes('mainA', t, (ns) => [...ns, { id: 'n9', pitch: 48, start: 0, length: 120, velocity: 100 }], 'edit-n9');
    for (const length of [240, 360, 480]) setNotes('mainA', t, (ns) => ns.map((n) => (n.id === 'n9' ? { ...n, length } : n)), 'edit-n9');
    expect(getState().style!.sections.mainA!.notes[t]![0]!.length).toBe(480);
    undo();
    expect(getState().style!.sections.mainA!.notes[t] ?? []).toHaveLength(0);
    expect(getState().canUndo).toBe(false);
  });
});

describe('the right hand when playing live', () => {
  it('plays Phrase 1 by default, not the part chosen in Make (often the drums)', () => {
    const s = blankStyle();
    const drums = s.tracks.find((t) => t.part === 'rhythm1')!;
    expect(liveTrackFor(s, null)?.part).toBe('phrase1');
    // What Make had chosen is not what Live is given: Live keeps its own choice.
    expect(liveTrackFor(s, 'no-such-track')?.part).toBe('phrase1');
    expect(liveTrackFor(s, drums.id)).toBe(drums);
  });

  it('falls back to the first part that is not drums', () => {
    const s = blankStyle();
    s.tracks = s.tracks.filter((t) => t.part !== 'phrase1');
    expect(liveTrackFor(s, null)?.part).toBe('bass');
  });

  it('starts with no part chosen for Live', () => {
    expect(getState().ui.liveTrack).toBeNull();
  });
});
