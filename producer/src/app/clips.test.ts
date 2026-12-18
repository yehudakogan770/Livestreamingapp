import { describe, expect, it } from 'vitest';
import type { AudioTrack, SectionId, Style } from '../model';
import { PPQ } from '../model';
import { BAR, block, clipStyle } from './clipsTestStyle';
import {
  chainBlocks,
  chainToken,
  copyBlocks,
  laneToAll,
  moveBlocks,
  parseChain,
  quantizeNotes,
  remapAudio,
  removeBlocks,
  repeatBlocks,
  resetLanes,
  resizeBlock,
  setLane,
  setPlayed,
  splitBlock,
  transposeNotes,
  withSong,
} from './clips';
import { laneSpan, repairSong, songNotes } from './song';
import { automationTimeline, songSpans } from './automation';
import { makeSongTrack, songTrackAsTrack, withSongTracks } from './songTracks';
import { repairStyle } from '../formats/project';
import { readMidi } from '../formats/midi';
import { songMidi } from './files';

const ids = (song: { id: string }[]) => song.map((p) => p.id);

describe('blocks', () => {
  const song = [block('introA', 1, [], 'i'), block('mainA', 4, [], 'a'), block('mainB', 2, [], 'b'), block('endingA', 2, [], 'e')];

  it('moves one block or a run of them, before or after where they are', () => {
    expect(ids(moveBlocks(song, 2, 2, 1))).toEqual(['i', 'b', 'a', 'e']);
    expect(ids(moveBlocks(song, 0, 0, 3))).toEqual(['a', 'b', 'i', 'e']);
    expect(ids(moveBlocks(song, 0, 0, 4))).toEqual(['a', 'b', 'e', 'i']);
    expect(ids(moveBlocks(song, 1, 2, 0))).toEqual(['a', 'b', 'i', 'e']);
    expect(ids(moveBlocks(song, 1, 2, 4))).toEqual(['i', 'e', 'a', 'b']);
    // Onto themselves: nothing moves.
    expect(ids(moveBlocks(song, 1, 2, 2))).toEqual(['i', 'a', 'b', 'e']);
  });

  it('copies, repeats and removes runs of blocks, the copies with new ids', () => {
    const copied = copyBlocks(song, 1, 2, 4);
    expect(copied.map((p) => p.section)).toEqual(['introA', 'mainA', 'mainB', 'endingA', 'mainA', 'mainB']);
    expect(new Set(ids(copied)).size).toBe(6);
    // A A B A: Main A twice, then B, then A again.
    const chain = repeatBlocks([block('mainA', 2, [], 'a')], 0, 0, 2);
    expect(chain.map((p) => p.section)).toEqual(['mainA', 'mainA']);
    const ab = repeatBlocks(song, 1, 2, 3);
    expect(ab.map((p) => p.section)).toEqual(['introA', 'mainA', 'mainB', 'mainA', 'mainB', 'mainA', 'mainB', 'endingA']);
    expect(ids(removeBlocks(song, 2, 1))).toEqual(['i', 'e']);
  });

  it('resizes a block, cutting or padding its chords', () => {
    const s = [block('mainA', 4, ['C', 'Am', 'F', 'G'], 'a')];
    expect(resizeBlock(s, 0, 2)[0]).toMatchObject({ bars: 2, chords: ['C', 'Am'] });
    expect(resizeBlock(s, 0, 6)[0]!.chords).toEqual(['C', 'Am', 'F', 'G', '', '']);
    expect(resizeBlock(s, 0, 0)[0]!.bars).toBe(1);
  });

  it('splits a block in two, sharing out its chords, lanes and played notes', () => {
    const s = [{ ...block('mainA', 4, ['C', '', 'F', ''], 'a'), lanes: { b: { from: 1, to: 3 } }, played: { j: [{ id: 'n1', pitch: 60, start: 0, length: 100, velocity: 90 }, { id: 'n2', pitch: 62, start: 3 * BAR, length: 100, velocity: 90 }] } }];
    const out = splitBlock(s, 0, 2, BAR);
    expect(out.map((p) => p.bars)).toEqual([2, 2]);
    expect(out[0]!.chords).toEqual(['C', '']);
    // The second half starts in the chord sounding there.
    expect(out[1]!.chords).toEqual(['F', '']);
    expect(out[0]!.lanes).toEqual({ b: { from: 1 } });
    expect(out[1]!.lanes).toEqual({ b: { to: 1 } });
    expect(out[0]!.played!.j!.map((n) => n.start)).toEqual([0]);
    expect(out[1]!.played!.j!.map((n) => n.start)).toEqual([BAR]);
    expect(splitBlock(s, 0, 0, BAR)).toEqual(s);
  });
});

describe('chains', () => {
  const style = clipStyle();
  const has = (s: SectionId) => !!style.sections[s];

  it('reads letters, names and repeats', () => {
    expect(parseChain('A A B A', has).steps.map((s) => s.section)).toEqual(['mainA', 'mainA', 'mainB', 'mainA']);
    const r = parseChain('I, A x4 F B*2 3xA E', has);
    expect(r.steps).toEqual([
      { section: 'introA', times: 1 },
      { section: 'mainA', times: 4 },
      { section: 'fillA', times: 1 },
      { section: 'mainB', times: 2 },
      { section: 'mainA', times: 3 },
      { section: 'endingA', times: 1 },
    ]);
    expect(parseChain('Intro 1 - Main A - Main B - Ending 1', has).steps.map((s) => s.section)).toEqual(['introA', 'mainA', 'mainB', 'endingA']);
    // Main C doesn't exist; "Q" means nothing.
    expect(parseChain('A C Q', has)).toEqual({ steps: [{ section: 'mainA', times: 1 }], unread: ['C', 'Q'] });
  });

  it('makes one block a step, its pattern played the times asked', () => {
    const blocks = chainBlocks(style, parseChain('A x3 B', has).steps);
    expect(blocks.map((p) => [p.section, p.bars])).toEqual([
      ['mainA', 6],
      ['mainB', 1],
    ]);
    expect(chainToken('mainB')).toBe('B');
    expect(chainToken('break')).toBe('BR');
    expect(chainToken('endingB')).toBe('E2');
  });
});

describe('lanes', () => {
  it('silences a track, plays another section on it, or only some bars, as heard and saved', () => {
    const style = clipStyle();
    let song = [block('mainA', 4, [], 'a')];
    const notesOf = (track: string) =>
      songNotes(style, song)
        .filter((n) => n.track === track)
        .map((n) => [n.start, n.pitch]);
    expect(notesOf('d')).toEqual([
      [0, 36],
      [BAR, 36],
      [2 * BAR, 36],
      [3 * BAR, 36],
    ]);
    song = setLane(song, 0, 'd', (l) => ({ ...l, off: true }));
    expect(notesOf('d')).toEqual([]);
    expect(laneSpan(song[0]!, 'd')).toBeNull();
    song = setLane(song, 0, 'd', () => ({ section: 'mainB', from: 1, to: 3 }));
    // Main B (one bar) loops from the block's start; only bars 2 and 3 play.
    expect(notesOf('d')).toEqual([
      [BAR, 38],
      [BAR + PPQ, 38],
      [BAR + 2 * PPQ, 38],
      [2 * BAR, 38],
      [2 * BAR + PPQ, 38],
      [2 * BAR + 2 * PPQ, 38],
    ]);
    // Other tracks keep playing the block's section.
    expect(notesOf('b')).toEqual([
      [0, 36],
      [2 * BAR, 36],
    ]);
    // A lane set back to what the block plays anyway is kept as nothing.
    expect(setLane(song, 0, 'd', () => ({ section: 'mainA' }))[0]!.lanes).toBeUndefined();
    expect(resetLanes(song, 0)[0]!.lanes).toBeUndefined();
  });

  it('copies a lane to every block of the same section', () => {
    let song = [block('mainA', 2, [], 'a'), block('mainB', 1, [], 'b'), block('mainA', 2, [], 'c')];
    song = setLane(song, 0, 'b', () => ({ off: true }));
    song = laneToAll(song, 0, 'b');
    expect(song.map((p) => p.lanes?.b?.off ?? false)).toEqual([true, false, true]);
  });

  it('follows the lane section with automation, and rests a silent lane at neutral', () => {
    const style = clipStyle();
    style.sections.mainB!.automation = { b: { lowpass: [{ tick: 0, value: 0.2 }] } };
    const song = setLane([block('mainA', 2, [], 'a')], 0, 'b', () => ({ section: 'mainB' }));
    const spans = songSpans(style, song);
    expect(spans.filter((s) => s.track === 'b').map((s) => s.section)).toEqual(['mainB', 'mainB']);
    const line = automationTimeline(style, spans).get('b')?.get('lowpass');
    expect(line?.[0]).toMatchObject({ tick: 0, value: 0.2 });
    const silent = automationTimeline(style, songSpans(style, setLane(song, 0, 'b', () => ({ off: true }))));
    expect(silent.get('b')).toBeUndefined();
  });

  it('keeps lanes and played notes through a project file, dropping what names nothing', () => {
    const style = clipStyle();
    const jam = makeSongTrack('Jam 1: Right 1', 's-pro-grand');
    style.songTracks = [jam];
    style.song = [
      {
        ...block('mainA', 2, ['C'], 'a'),
        lanes: { d: { off: true }, b: { section: 'mainB', from: 1 }, gone: { off: true } },
        played: { [jam.id]: [{ id: 'n', pitch: 64, start: 10, length: 200, velocity: 99 }], nobody: [{ id: 'x', pitch: 1, start: 0, length: 1, velocity: 1 }] },
      },
    ];
    const back = repairStyle(JSON.parse(JSON.stringify(style)))!;
    expect(back.songTracks).toEqual([jam]);
    expect(back.song![0]!.lanes).toEqual({ d: { off: true }, b: { section: 'mainB', from: 1 } });
    expect(back.song![0]!.played).toEqual({ [jam.id]: [{ id: 'n', pitch: 64, start: 10, length: 200, velocity: 99 }] });
    // Junk is read safely.
    expect(repairSong([{ section: 'mainA', bars: 2, lanes: { d: { off: 'yes', from: -3, section: 'nope' } }, played: { j: [{ pitch: 500 }] } }])).toEqual([
      { id: expect.any(String), section: 'mainA', bars: 2, chords: ['', ''] },
    ]);
  });
});

describe('notes played over a block (song tracks)', () => {
  it('plays them as played (never fitted to the chords), in the song and in its MIDI file, on a track of their own', () => {
    const style = clipStyle();
    const jam = makeSongTrack('Jam 1: Right 1', 's-pro-grand', 0.7);
    style.songTracks = [jam];
    style.song = [
      block('mainA', 2, ['Am'], 'a'),
      { ...block('mainB', 1, ['F'], 'b'), played: { [jam.id]: [{ id: 'n', pitch: 61, start: PPQ, length: PPQ, velocity: 100 }] } },
    ];
    const notes = songNotes(style).filter((n) => n.track === jam.id);
    expect(notes).toEqual([{ track: jam.id, pitch: 61, velocity: 100, start: 2 * BAR + PPQ, length: PPQ }]);
    expect(withSongTracks(style).tracks.map((t) => t.id)).toEqual(['d', 'b', 'p', jam.id]);
    expect(songTrackAsTrack(jam)).toMatchObject({ follow: 'melody', volume: 0.7, groove: { swing: 50 } });
    const file = readMidi(songMidi(style));
    // Conductor, three parts and the Jam.
    expect(file.tracks).toHaveLength(5);
    const ons = file.tracks[4]!.filter((e) => e.type === 'noteOn');
    expect(ons.map((e) => (e.type === 'noteOn' ? [e.tick, e.note] : []))).toEqual([[2 * BAR + PPQ, 61]]);
  });

  it('quantizes, transposes and clears them', () => {
    const notes = [
      { id: 'a', pitch: 60, start: 130, length: 100, velocity: 90 },
      { id: 'b', pitch: 127, start: 470, length: 100, velocity: 90 },
    ];
    expect(quantizeNotes(notes, PPQ / 4).map((n) => n.start)).toEqual([120, 480]);
    expect(quantizeNotes(notes, PPQ / 4, 0.5).map((n) => n.start)).toEqual([125, 475]);
    expect(transposeNotes(notes, 2).map((n) => n.pitch)).toEqual([62, 127]);
    const song = [{ ...block('mainA', 1, [], 'a'), played: { j: notes } }];
    expect(setPlayed(song, 0, 'j', () => [])[0]!.played).toBeUndefined();
  });
});

describe('audio stays with its block', () => {
  const clip = (id: string, bar: number) => ({ id, name: id, audio: id, bar, offset: 0.25, in: 0, length: 1, gain: 0, fadeIn: 0, fadeOut: 0, mute: false });
  const tracks: AudioTrack[] = [{ id: 't', name: 'Vox', volume: 1, pan: 0, mute: false, solo: false, clips: [clip('x', 1), clip('y', 6), clip('z', 9)] }];
  const song = [block('introA', 1, [], 'i'), block('mainA', 4, [], 'a'), block('mainB', 2, [], 'b')];

  it('moves clips with the block they start in, and the ones past the end with the end', () => {
    const moved = moveBlocks(song, 2, 2, 0);
    const out = remapAudio(tracks, song, moved)!;
    // Main A now starts on bar 3 (x was its first bar), Main B on bar 0 (y was its second bar).
    expect(out[0]!.clips.map((c) => [c.id, c.bar, c.offset])).toEqual([
      ['x', 3, 0.25],
      ['y', 1, 0.25],
      ['z', 9, 0.25],
    ]);
    const shorter = remapAudio(tracks, song, resizeBlock(song, 1, 2))!;
    expect(shorter[0]!.clips.map((c) => c.bar)).toEqual([1, 4, 7]);
    expect(remapAudio(tracks, song, song)).toBe(tracks);
    const s: Style = { ...clipStyle(), song, audioTracks: tracks };
    expect(withSong(s, song, moved).audioTracks![0]!.clips[1]!.bar).toBe(1);
  });
});
