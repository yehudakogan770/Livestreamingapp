import { describe, expect, it } from 'vitest';
import { ClipGrid, nextBarLine } from './clipGrid';
import { snapsToParts, recordIntoSong } from '../app/clipRecord';
import { blankStyle } from '../app/files';
import { songNotes } from '../app/song';
import type { Style } from '../model';

const BAR = 1920;

describe('the clip grid', () => {
  it('waits for the next bar line not yet scheduled', () => {
    expect(nextBarLine(0, BAR)).toBe(0);
    expect(nextBarLine(1, BAR)).toBe(BAR);
    expect(nextBarLine(BAR, BAR)).toBe(BAR);
    expect(nextBarLine(BAR * 2 + 5, BAR)).toBe(BAR * 3);
  });

  it('launches at once while stopped, at the bar line while playing, and cuts the column there', () => {
    const g = new ClipGrid();
    g.launch('bass', 'mainA', null);
    expect(g.playing('bass')).toEqual({ section: 'mainA', start: 0 });
    g.launch('bass', 'mainB', BAR * 2);
    expect(g.playing('bass')?.section).toBe('mainA');
    expect(g.queued('bass')).toEqual({ at: BAR * 2, section: 'mainB' });
    expect(g.segments('bass', BAR, BAR * 3)).toEqual([
      { from: BAR, to: BAR * 2, clip: { section: 'mainA', start: 0 } },
      { from: BAR * 2, to: BAR * 3, clip: { section: 'mainB', start: BAR * 2 } },
    ]);
    // Not there yet: nothing changes.
    expect(g.promote(BAR * 2 - 1)).toEqual([]);
    expect(g.promote(BAR * 2)).toEqual(['bass']);
    expect(g.playing('bass')).toEqual({ section: 'mainB', start: BAR * 2 });
    expect(g.queued('bass')).toBeNull();
  });

  it('stops a column (an empty slot) and every column', () => {
    const g = new ClipGrid();
    g.launchScene('mainA', { bass: 'mainA', drums: 'mainA', pad: null }, null);
    expect(g.scene).toBe('mainA');
    expect(g.playing('pad')).toBeNull();
    g.launch('bass', null, BAR);
    expect(g.clipAt('bass', BAR - 1)?.section).toBe('mainA');
    expect(g.clipAt('bass', BAR)).toBeNull();
    g.stopAll(BAR);
    expect(g.queued('drums')).toEqual({ at: BAR, section: null });
    g.promote(BAR);
    expect(g.playing('drums')).toBeNull();
  });

  it('switches scenes at their bar line, and a new run starts every clip from its first bar', () => {
    const g = new ClipGrid();
    g.launchScene('mainA', { bass: 'mainA' }, null);
    g.launchScene('mainB', { bass: 'mainB' }, BAR * 4);
    expect(g.queuedScene()).toBe('mainB');
    expect(g.takeScene(BAR * 3)).toBeNull();
    expect(g.takeScene(BAR * 4)).toBe('mainB');
    expect(g.scene).toBe('mainB');
    g.restart(0);
    expect(g.playing('bass')).toEqual({ section: 'mainB', start: 0 });
  });

  it('records what every column plays at each bar line', () => {
    const g = new ClipGrid();
    const bars = () => 2;
    g.launchScene('mainA', { bass: 'mainA', drums: 'mainA' }, null);
    g.bar(0, 'C', ['bass', 'drums'], BAR, bars);
    expect(g.recordedBars()).toBe(0);
    g.startRecording();
    g.bar(BAR, 'C', ['bass', 'drums'], BAR, bars);
    g.bar(BAR, 'C', ['bass', 'drums'], BAR, bars); // the same bar line again is kept once
    g.launch('drums', 'mainB', BAR * 2);
    g.bar(BAR * 2, 'Am', ['bass', 'drums'], BAR, bars);
    const snaps = g.stopRecording();
    expect(snaps).toHaveLength(2);
    expect(snaps[0]!.clips.bass).toEqual({ section: 'mainA', phase: 1 });
    expect(snaps[1]!.clips.bass).toEqual({ section: 'mainA', phase: 0 });
    expect(snaps[1]!.clips.drums).toEqual({ section: 'mainB', phase: 0 });
    expect(snaps[1]!.chord).toBe('Am');
    expect(g.recording).toBe(false);
  });
});

function style(): Style {
  const s = blankStyle();
  const note = (start: number, pitch: number) => ({ start, length: 240, pitch, velocity: 100 });
  const bass = s.tracks.find((t) => t.part === 'bass')!.id;
  const drums = s.tracks.find((t) => t.part === 'rhythm1')!.id;
  s.sections = {
    mainA: { bars: 2, notes: { [bass]: [note(0, 36), note(BAR, 38)], [drums]: [note(0, 36)] } },
    mainB: { bars: 1, notes: { [bass]: [note(0, 43)], [drums]: [note(0, 38)] } },
  } as Style['sections'];
  return s;
}

describe('recording the grid into the song', () => {
  it('makes a block a change, lanes for the columns playing other clips, and chords', () => {
    const s = style();
    const bass = s.tracks.find((t) => t.part === 'bass')!.id;
    const drums = s.tracks.find((t) => t.part === 'rhythm1')!.id;
    const others = Object.fromEntries(s.tracks.filter((t) => t.id !== bass && t.id !== drums).map((t) => [t.id, null]));
    const snap = (at: number, scene: 'mainA' | 'mainB', b: [string, number] | null, d: [string, number] | null, chord: string) => ({
      at: at * BAR,
      scene,
      chord,
      clips: {
        ...others,
        [bass]: b ? { section: b[0] as 'mainA', phase: b[1] } : null,
        [drums]: d ? { section: d[0] as 'mainA', phase: d[1] } : null,
      },
    });
    const parts = snapsToParts(s, [
      snap(0, 'mainA', ['mainA', 0], ['mainA', 0], 'C'),
      snap(1, 'mainA', ['mainA', 1], ['mainA', 1], 'C'),
      // The drums go to Main B halfway through Main A's loop.
      snap(2, 'mainA', ['mainA', 0], ['mainB', 0], 'Am'),
      snap(3, 'mainA', ['mainA', 1], ['mainB', 0], 'Am'),
      // Everything stopped at the end: left out.
      snap(4, 'mainA', null, null, 'Am'),
    ]);
    expect(parts.map((p) => p.bars)).toEqual([2, 2]);
    expect(parts[0]!.section).toBe('mainA');
    expect(parts[0]!.chords).toEqual(['C', '']);
    expect(parts[0]!.lanes?.[bass]).toBeUndefined();
    expect(parts[1]!.lanes?.[drums]).toEqual({ section: 'mainB' });
    expect(parts[1]!.chords).toEqual(['Am', '']);
    // The parts not playing rest.
    const other = Object.keys(others)[0]!;
    expect(parts[0]!.lanes?.[other]).toEqual({ off: true });
  });

  it('starts a lane partway through its loop when the clip was launched before the block', () => {
    const s = style();
    const bass = s.tracks.find((t) => t.part === 'bass')!.id;
    const ids = s.tracks.map((t) => t.id);
    const clips = (phase: number, drums: 'mainA' | 'mainB') =>
      Object.fromEntries(
        ids.map((id) => [
          id,
          id === bass ? { section: 'mainA' as const, phase } : s.tracks.find((t) => t.id === id)!.part === 'rhythm1' ? { section: drums, phase: 0 } : null,
        ]),
      );
    const parts = snapsToParts(s, [
      { at: 0, scene: 'mainA', chord: 'C', clips: clips(0, 'mainB') },
      { at: BAR, scene: 'mainB', chord: 'C', clips: clips(1, 'mainB') },
    ]);
    expect(parts).toHaveLength(2);
    expect(parts[1]!.section).toBe('mainB');
    expect(parts[1]!.lanes?.[bass]).toEqual({ section: 'mainA', start: 1 });
    // Played back, the bass in the second block plays Main A's second bar.
    const notes = songNotes(s, parts).filter((n) => n.track === bass);
    expect(notes.map((n) => Math.round(n.start / BAR))).toEqual([0, 1]);
  });

  it('adds the blocks to the end of the song, or nothing when nothing played', () => {
    const s = style();
    s.song = [{ id: 'p1', section: 'mainA', bars: 2, chords: ['C'] }];
    const ids = s.tracks.map((t) => t.id);
    const on = Object.fromEntries(ids.map((id) => [id, { section: 'mainB' as const, phase: 0 }]));
    const done = recordIntoSong(s, [{ at: 0, scene: 'mainB', chord: 'G', clips: on }]);
    expect(done?.first).toBe(1);
    expect(done?.style.song?.map((p) => p.section)).toEqual(['mainA', 'mainB']);
    const off = Object.fromEntries(ids.map((id) => [id, null]));
    expect(recordIntoSong(s, [{ at: 0, scene: 'mainA', chord: '', clips: off }])).toBeNull();
  });
});
