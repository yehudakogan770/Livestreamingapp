import { describe, expect, it } from 'vitest';
import { PPQ, type AudioClip, type Style } from '../model';
import { BAR, block, clipStyle } from './clipsTestStyle';
import { songTime } from './audioTracks';
import { songOf } from './song';
import { DEFAULT_PLACE, chordVoicing, clipGrid, placeFound, sectionFit, writeNotes } from './toNotes';
import type { NotesFound } from '../brain/notes/read';

function withSong(): Style {
  return { ...clipStyle(), song: [block('introA', 1), block('mainA', 2), block('mainB', 1)] };
}

const clip = (over: Partial<AudioClip> = {}): AudioClip => ({
  id: 'c1',
  name: 'Vocal',
  audio: 'a1',
  bar: 1,
  offset: 0,
  in: 0,
  length: 4,
  gain: 0,
  fadeIn: 0,
  fadeOut: 0,
  mute: false,
  ...over,
});

const melody = (notes: [number, number, number][]): NotesFound => ({
  mode: 'melody',
  notes: notes.map(([start, end, pitch]) => ({ start, end, pitch, velocity: 100 })),
  key: null,
  sound: 'tonal',
});

describe('placing notes on the song', () => {
  const s = withSong();
  const t = songTime(s, songOf(s));

  it('lays the song’s 16ths over the clip, from the beat it starts in', () => {
    const g = clipGrid(t, clip({ offset: 0.3 }));
    // 120 BPM: a 16th is 0.125 s; the clip starts 0.3 s into bar 2, so the grid starts 0.3 s before its audio.
    expect(g.grid[0]).toBeCloseTo(-0.3, 6);
    expect(g.grid[1]! - g.grid[0]!).toBeCloseTo(0.125, 6);
    expect(g.tick0).toBe(BAR);
    expect(g.phase).toBe(0);
    expect(g.barSteps).toBe(16);
  });

  it('places a melody in song ticks, quantized, one note at a time', () => {
    const notes = placeFound(
      melody([
        [0.02, 0.5, 60],
        [0.49, 1.0, 62],
        [1.0, 1.24, 63],
      ]),
      t,
      clip(),
      DEFAULT_PLACE,
    );
    expect(notes.map((n) => [n.tick - BAR, n.length, n.pitch])).toEqual([
      [0, 480, 60],
      [480, 480, 62],
      [960, 240, 63],
    ]);
  });

  it('snaps to the scale, moves octaves and follows the clip’s transpose', () => {
    const f = melody([[0, 0.5, 61]]);
    expect(placeFound(f, t, clip(), { ...DEFAULT_PLACE, scale: { root: 0, scale: 'major' } })[0]!.pitch).toBe(60);
    expect(placeFound(f, t, clip({ pitch: 2 }), { ...DEFAULT_PLACE, octave: -1 })[0]!.pitch).toBe(51);
    // As played: the exact tick.
    expect(placeFound(melody([[0.1, 0.5, 60]]), t, clip(), { ...DEFAULT_PLACE, quantize: 0 })[0]!.tick).toBe(BAR + 96);
  });

  it('writes chords as close voicings with the bass under them', () => {
    expect(chordVoicing(9, 'min', 9)).toEqual([45, 57, 60, 64]);
    expect(chordVoicing(7, '7', null)).toEqual([55, 59, 62, 65]);
    const f: NotesFound = { mode: 'chords', chords: [{ start: 0, end: 2, root: 9, kind: 'min', confidence: 0.9 }], sound: 'tonal' };
    const notes = placeFound(f, t, clip(), DEFAULT_PLACE);
    expect(notes.map((n) => n.pitch)).toEqual([45, 57, 60, 64]);
    expect(notes.every((n) => n.tick === BAR && n.length === BAR)).toBe(true);
  });

  it('writes drum hits on the drum keys', () => {
    const f: NotesFound = {
      mode: 'drums',
      hits: [
        { start: 0.01, step: 0, role: 'kick', pitch: 36, velocity: 110 },
        { start: 0.5, step: 4, role: 'clap', pitch: 39, velocity: 100 },
        { start: 0.5, step: 4, role: 'clap', pitch: 39, velocity: 90 },
      ],
      sound: 'drums',
    };
    const notes = placeFound(f, t, clip(), DEFAULT_PLACE);
    expect(notes.map((n) => [n.tick - BAR, n.pitch, n.velocity])).toEqual([
      [0, 36, 110],
      [PPQ, 39, 100],
    ]);
  });
});

describe('writing the notes', () => {
  const s = withSong();
  const t = songTime(s, songOf(s));
  const notes = [
    { tick: BAR, length: 480, pitch: 60, velocity: 100 },
    { tick: BAR + 480, length: 480, pitch: 62, velocity: 100 },
    { tick: 3 * BAR + 240, length: 480, pitch: 64, velocity: 100 },
  ];

  it('makes a new row over the song, each note in the part it starts in', () => {
    const out = writeNotes(s, notes, { kind: 'row', name: 'Vocal notes', voice: 's-lead-saw' }, t)!;
    expect(out.songTracks).toHaveLength(1);
    const row = out.songTracks![0]!;
    expect(row.name).toBe('Vocal notes');
    expect(out.song![0]!.played).toBeUndefined();
    expect(out.song![1]!.played![row.id]!.map((n) => [n.start, n.pitch])).toEqual([
      [0, 60],
      [480, 62],
    ]);
    expect(out.song![2]!.played![row.id]!.map((n) => [n.start, n.pitch])).toEqual([[240, 64]]);
  });

  it('writes to a part from its section’s first bar, replacing or adding, lengthening when asked', () => {
    expect(sectionFit(s, notes, 'mainA', t)).toEqual({ bars: 2, need: 3, past: 1 });
    const kept = writeNotes(s, notes, { kind: 'part', track: 'p', section: 'mainA', replace: true, lengthen: false }, t)!;
    expect(kept.sections.mainA!.bars).toBe(2);
    expect(kept.sections.mainA!.notes.p!.map((n) => n.start)).toEqual([0, 480]);
    const longer = writeNotes(s, notes, { kind: 'part', track: 'b', section: 'mainA', replace: false, lengthen: true }, t)!;
    expect(longer.sections.mainA!.bars).toBe(3);
    // Added to the bass note already there (it is on the same start and pitch as none of them).
    expect(longer.sections.mainA!.notes.b!.map((n) => [n.start, n.pitch])).toEqual([
      [0, 36],
      [0, 60],
      [480, 62],
      [2 * BAR + 240, 64],
    ]);
  });

  it('writes nothing when there is nothing to write', () => {
    expect(writeNotes(s, [], { kind: 'row', name: 'x', voice: 's-lead-saw' }, t)).toBeNull();
    expect(writeNotes(s, notes, { kind: 'part', track: 'nope', section: 'mainA', replace: true, lengthen: false }, t)).toBeNull();
  });
});
