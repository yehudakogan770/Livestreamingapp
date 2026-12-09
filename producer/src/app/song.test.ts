import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SongPart, Style } from '../model';
import { PPQ, barTicks } from '../model';
import {
  MAX_PART_BARS,
  addPart,
  defaultChords,
  defaultSong,
  duplicatePart,
  makePart,
  movePart,
  partAt,
  partStarts,
  popProgression,
  removePart,
  repairSong,
  sectionKind,
  setBarChord,
  setPartBars,
  setPartSection,
  songBars,
  songChords,
  songMarkers,
  songNotes,
  songTicks,
} from './song';
import { GENRES, styleFromGenre } from './starter';
import { repairStyle, readProject, writeProject } from '../formats/project';
import { readMidi } from '../formats/midi';
import { songMidi } from './files';
import { Transport } from '../play/transport';
import type { SoundEngine } from '../audio/types';

const BAR = 4 * PPQ;

function testStyle(): Style {
  return {
    v: 1,
    id: 's1',
    name: 'Song test',
    tempo: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [
      { id: 'd', part: 'rhythm1', name: 'Drums', voice: 'kit', follow: 'fixed', volume: 1, pan: 0, reverb: 0, mute: false, solo: false },
      { id: 'b', part: 'bass', name: 'Bass', voice: 'bass', follow: 'bass', volume: 1, pan: 0, reverb: 0, mute: false, solo: false },
      { id: 'p', part: 'pad', name: 'Pad', voice: 'pad', follow: 'chord', volume: 1, pan: 0, reverb: 0, mute: false, solo: false },
    ],
    sections: {
      introA: { bars: 1, notes: { d: [{ id: 'i1', pitch: 49, start: 0, length: 120, velocity: 100 }] } },
      mainA: {
        bars: 2,
        notes: {
          d: [{ id: 'k', pitch: 36, start: 0, length: 120, velocity: 100 }],
          b: [{ id: 'b1', pitch: 36, start: 0, length: 480, velocity: 90 }],
          // A pad note held over both bars of the section (E, the 3rd of C).
          p: [{ id: 'p1', pitch: 64, start: 0, length: 2 * BAR, velocity: 80 }],
        },
      },
      mainB: { bars: 4, notes: { d: [{ id: 'k2', pitch: 38, start: 0, length: 120, velocity: 100 }] } },
      fillA: { bars: 1, notes: { d: [{ id: 'f', pitch: 40, start: 0, length: 120, velocity: 100 }] } },
      endingA: { bars: 2, notes: {} },
    },
    keyboard: 'psr-sx720',
    notes: '',
    created: 0,
    updated: 0,
  };
}

const part = (section: SongPart['section'], bars: number, chords: string[] = [], id = section + bars): SongPart => ({ id, section, bars, chords });

describe('song layout', () => {
  it('counts bars and finds the part of each bar', () => {
    const song = [part('introA', 1), part('mainA', 8), part('fillA', 1)];
    expect(songBars(song)).toBe(10);
    expect(songBars([])).toBe(0);
    expect(partStarts(song)).toEqual([0, 1, 9]);
    expect(partAt(song, 0)).toEqual({ index: 0, offset: 0 });
    expect(partAt(song, 1)).toEqual({ index: 1, offset: 0 });
    expect(partAt(song, 8.5)).toEqual({ index: 1, offset: 7 });
    expect(partAt(song, 9)).toEqual({ index: 2, offset: 0 });
    expect(partAt(song, 10)).toBeNull();
    expect(partAt(song, -1)).toBeNull();
    expect(songTicks(testStyle(), song)).toBe(10 * BAR);
    expect(songMarkers(testStyle(), song)).toEqual([
      { tick: 0, section: 'introA' },
      { tick: BAR, section: 'mainA' },
      { tick: 9 * BAR, section: 'fillA' },
    ]);
  });

  it('carries a chord on until the next one, starting from the source chord', () => {
    const chords = songChords([part('mainA', 3, ['', 'Am', '']), part('fillA', 2, ['bad', 'G7'])], { root: 0, type: 'maj7' });
    expect(chords).toMatchObject([
      { root: 0, type: 'maj7' },
      { root: 9, type: 'min' },
      { root: 9, type: 'min' },
      { root: 9, type: 'min' },
      { root: 7, type: '7' },
    ]);
  });

  it('names sections by kind', () => {
    expect(sectionKind('introB')).toBe('intro');
    expect(sectionKind('mainD')).toBe('main');
    expect(sectionKind('fillC')).toBe('fill');
    expect(sectionKind('break')).toBe('break');
    expect(sectionKind('endingC')).toBe('ending');
  });
});

describe('default song', () => {
  it('plays intro, Main A, fill, Main B, fill, Main A and the ending, using only sections that exist', () => {
    const song = defaultSong(testStyle());
    expect(song.map((p) => [p.section, p.bars])).toEqual([
      ['introA', 1],
      ['mainA', 8],
      ['fillA', 1],
      ['mainB', 8],
      ['mainA', 8],
      ['endingA', 2],
    ]);
    expect(new Set(song.map((p) => p.id)).size).toBe(song.length);
    for (const p of song) expect(p.chords).toHaveLength(p.bars);
    // Mains loop C–Am–F–G; the intro and ending start at home; fills keep the chord.
    expect(song[1]!.chords).toEqual(['C', 'Am', 'F', 'G', 'C', 'Am', 'F', 'G']);
    expect(song[0]!.chords).toEqual(['C']);
    expect(song[2]!.chords).toEqual(['']);
    expect(song[5]!.chords).toEqual(['C', '']);
  });

  it('follows the source key', () => {
    expect(popProgression(7)).toEqual(['G', 'Em', 'C', 'D']);
    expect(defaultChords({ source: { root: 2, type: 'maj7' } }, 'mainB', 5)).toEqual(['D', 'Bm', 'G', 'A', 'D']);
  });

  it('makes whole loops of a Main of an odd length', () => {
    const s = testStyle();
    s.sections.mainA!.bars = 3;
    expect(makePart(s, 'mainA').bars).toBe(9);
    expect(makePart(s, 'fillA').bars).toBe(1);
    expect(makePart(s, 'mainA', 5).bars).toBe(5);
  });

  it('with one Main, plays it three times; with none, every section once', () => {
    const s = testStyle();
    delete s.sections.mainB;
    expect(defaultSong(s).map((p) => p.section)).toEqual(['introA', 'mainA', 'fillA', 'mainA', 'fillA', 'mainA', 'endingA']);
    const none = testStyle();
    delete none.sections.mainA;
    delete none.sections.mainB;
    expect(defaultSong(none).map((p) => p.section)).toEqual(['introA', 'fillA', 'endingA']);
    expect(defaultSong({ source: { root: 0, type: 'maj' }, sections: {} })).toEqual([]);
  });

  it('works for every starting style', () => {
    const s = styleFromGenre(GENRES[0]!.id);
    const song = defaultSong(s);
    expect(song.length).toBeGreaterThan(3);
    expect(songNotes(s, song).length).toBeGreaterThan(100);
  });
});

describe('changing the song', () => {
  const song = [part('introA', 1, ['C'], 'a'), part('mainA', 4, ['C', 'Am', 'F', 'G'], 'b'), part('endingA', 2, ['C', ''], 'c')];

  it('adds a part where asked, never changing the song given', () => {
    const before = JSON.stringify(song);
    const added = addPart(song, part('fillA', 1, [], 'f'), 1);
    expect(added.map((p) => p.id)).toEqual(['a', 'f', 'b', 'c']);
    expect(added[1]!.chords).toEqual(['']);
    expect(addPart(song, part('fillA', 1, [], 'f')).map((p) => p.id)).toEqual(['a', 'b', 'c', 'f']);
    expect(addPart(song, part('fillA', 1, [], 'f'), 99).at(-1)!.id).toBe('f');
    expect(JSON.stringify(song)).toBe(before);
  });

  it('moves parts left and right, stopping at the ends', () => {
    expect(movePart(song, 1, -1).map((p) => p.id)).toEqual(['b', 'a', 'c']);
    expect(movePart(song, 1, 1).map((p) => p.id)).toEqual(['a', 'c', 'b']);
    expect(movePart(song, 0, -1).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(movePart(song, 2, 5).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(movePart(song, 7, 1).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });

  it('duplicates a part right after it with a new id and its own chords', () => {
    const d = duplicatePart(song, 1);
    expect(d.map((p) => p.section)).toEqual(['introA', 'mainA', 'mainA', 'endingA']);
    expect(d[2]!.id).not.toBe('b');
    expect(d[2]!.chords).toEqual(d[1]!.chords);
    expect(d[2]!.chords).not.toBe(d[1]!.chords);
    expect(duplicatePart(song, 9)).toEqual(song);
  });

  it('removes a part', () => {
    expect(removePart(song, 0).map((p) => p.id)).toEqual(['b', 'c']);
    expect(removePart(song, 5)).toEqual(song);
  });

  it('changes bars, keeping chords in step', () => {
    expect(setPartBars(song, 1, 6)[1]).toMatchObject({ bars: 6, chords: ['C', 'Am', 'F', 'G', '', ''] });
    expect(setPartBars(song, 1, 2)[1]).toMatchObject({ bars: 2, chords: ['C', 'Am'] });
    expect(setPartBars(song, 1, 0)[1]!.bars).toBe(1);
    expect(setPartBars(song, 1, 1e9)[1]!.bars).toBe(MAX_PART_BARS);
    expect(setPartSection(song, 1, 'mainB')[1]).toMatchObject({ section: 'mainB', bars: 4 });
  });

  it('sets the chord of a song bar, tidying its name', () => {
    const s = setBarChord(song, 3, 'Dm7');
    expect(s[1]!.chords).toEqual(['C', 'Am', 'Dm7', 'G']);
    expect(setBarChord(song, 6, 'F#maj7')[2]!.chords).toEqual(['C', 'F#maj7']);
    expect(setBarChord(song, 1, 'amin')[1]!.chords[0]).toBe('Amin');
    expect(setBarChord(song, 1, 'G13b9')[1]!.chords[0]).toBe('G13b9');
    expect(setBarChord(song, 1, '')[1]!.chords[0]).toBe('');
    expect(setBarChord(song, 1, 'nonsense')[1]!.chords[0]).toBe('');
    expect(setBarChord(song, 50, 'C')).toEqual(song);
  });
});

describe('stored songs', () => {
  it('keeps the song through a project file and repairs a damaged one', () => {
    const s = testStyle();
    s.song = defaultSong(s);
    const back = readProject(writeProject(s));
    expect(back?.song).toEqual(s.song);
    const bad = repairStyle({
      ...s,
      song: [
        { id: 'x', section: 'mainA', bars: '3', chords: ['Am', 7, 'zz'] },
        { id: 'x', section: 'nope', bars: 2, chords: [] },
        { section: 'fillA', bars: -4 },
        'junk',
        { id: '__proto__', section: 'endingA', bars: 2.6, chords: ['C', 'G', 'F', 'E'] },
      ],
    });
    expect(bad?.song?.map((p) => [p.section, p.bars, p.chords])).toEqual([
      ['mainA', 3, ['Am', '', '']],
      ['fillA', 1, ['']],
      ['endingA', 3, ['C', 'G', 'F']],
    ]);
    const ids = bad!.song!.map((p) => p.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids).not.toContain('__proto__');
  });

  it('loads a style made before Song mode without one', () => {
    const s = testStyle();
    const back = repairStyle(JSON.parse(JSON.stringify(s)));
    expect(back).not.toHaveProperty('song');
    expect(repairStyle({ ...s, song: 'x' })).not.toHaveProperty('song');
  });
});

describe('the song notes', () => {
  it('loops each section to fill its part and stops at the part end', () => {
    const s = testStyle();
    // Main A is 2 bars: 3 bars play it once and a half.
    const notes = songNotes(s, [part('mainA', 3), part('fillA', 1)]).filter((n) => n.track === 'd');
    expect(notes.map((n) => [n.start, n.pitch])).toEqual([
      [0, 36],
      [2 * BAR, 36],
      [3 * BAR, 40],
    ]);
  });

  it('fits each bar to its chord and plays a held note again where the chord changes', () => {
    const s = testStyle();
    const notes = songNotes(s, [part('mainA', 2, ['Am', 'F'])]);
    const bass = notes.filter((n) => n.track === 'b');
    expect(bass).toHaveLength(1);
    expect(bass[0]!.pitch % 12).toBe(9);
    // The pad's E (3rd of C) is C over Am (its 3rd), then A over F.
    const pad = notes.filter((n) => n.track === 'p');
    expect(pad.map((n) => [n.start, n.length, n.pitch % 12])).toEqual([
      [0, BAR, 0],
      [BAR, BAR, 9],
    ]);
    // Same chord in both bars: one long note.
    const held = songNotes(s, [part('mainA', 2, ['Am', ''])]).filter((n) => n.track === 'p');
    expect(held.map((n) => [n.start, n.length])).toEqual([[0, 2 * BAR]]);
  });

  it('cuts a held note at the part end and skips a part whose section is gone', () => {
    const s = testStyle();
    const notes = songNotes(s, [part('mainA', 1, ['C']), part('mainD', 4), part('fillA', 1)]);
    const pad = notes.filter((n) => n.track === 'p');
    expect(pad.map((n) => [n.start, n.length])).toEqual([[0, BAR]]);
    expect(notes.filter((n) => n.track === 'd').map((n) => n.start)).toEqual([0, 5 * BAR]);
    for (let i = 1; i < notes.length; i++) expect(notes[i]!.start).toBeGreaterThanOrEqual(notes[i - 1]!.start);
  });

  it('exports the whole song as one General MIDI file with a marker at each part', () => {
    const s = testStyle();
    s.song = [part('introA', 1), part('mainA', 4, ['C', 'Am', 'F', 'G']), part('endingA', 2)];
    const file = readMidi(songMidi(s));
    expect(file.format).toBe(1);
    expect(file.tracks).toHaveLength(4);
    const text = (d: Uint8Array) => new TextDecoder().decode(d);
    const markers = file.tracks[0]!.filter((e) => e.type === 'meta' && e.meta === 6);
    expect(markers.map((e) => [e.tick, e.type === 'meta' ? text(e.data) : ''])).toEqual([
      [0, 'Intro 1'],
      [BAR, 'Main A'],
      [5 * BAR, 'Ending 1'],
    ]);
    const end = file.tracks[0]!.at(-1)!;
    expect(end.tick).toBe(7 * BAR);
    // Drums on channel 10, the bass follows the chords.
    const drumOns = file.tracks[1]!.filter((e) => e.type === 'noteOn');
    expect(drumOns.every((e) => e.type === 'noteOn' && e.channel === 9)).toBe(true);
    const bassOns = file.tracks[2]!.filter((e) => e.type === 'noteOn').map((e) => (e.type === 'noteOn' ? [e.tick, e.note % 12] : []));
    expect(bassOns).toEqual([
      [BAR, 0],
      [3 * BAR, 5],
    ]);
  });

  it('uses the bar length of the style', () => {
    const s = { ...testStyle(), beatsPerBar: 3 };
    expect(barTicks(s)).toBe(3 * PPQ);
    expect(songTicks(s, [part('mainA', 2)])).toBe(6 * PPQ);
  });
});

describe('playing the song', () => {
  afterEach(() => vi.useRealTimers());

  function rig(style: Style) {
    vi.useFakeTimers();
    const t = new Transport();
    const played: { pitch: number; when: number; track: string }[] = [];
    const engine = {
      noteOn: (track: string, _s: string, pitch: number, _v: number, when: number) => {
        played.push({ pitch, when, track });
        return { stop() {} };
      },
      play() {},
      mix() {},
      silence() {},
      preload() {},
      ready: async () => {},
    } as unknown as SoundEngine;
    const ctx = { currentTime: 1, state: 'running', resume: async () => {} };
    t.ctx = ctx as unknown as AudioContext;
    t.engine = engine;
    t.setStyle(style);
    const run = (to: number) => {
      while (ctx.currentTime < to) {
        ctx.currentTime += 0.025;
        vi.advanceTimersByTime(25);
      }
    };
    return { t, played, ctx, run };
  }

  it('plays every part in order, in its chords, reports the song bar, and stops at the end', async () => {
    const s = testStyle();
    s.song = [part('introA', 1), part('mainA', 2, ['Am', 'F'])];
    const { t, played, ctx, run } = rig(s);
    await t.playSong();
    expect(t.isSong()).toBe(true);
    // 120 bpm 4/4: a bar is 2 seconds; the song starts at 1.06.
    run(2);
    expect(t.position().songBar).toBeCloseTo((2 - 1.06) / 2, 1);
    expect(t.position().section).toBe('introA');
    run(3.5);
    expect(t.position().section).toBe('mainA');
    expect(t.position().songTick).toBeGreaterThan(BAR);
    expect(t.chord).toMatchObject({ root: 9, type: 'min' });
    run(8);
    expect(t.position().state).toBe('stopped');
    expect(t.position().songTick).toBeUndefined();
    expect(played.map((p) => [p.track, Math.round((p.when - 1.06) * 100) / 100])).toEqual([
      ['d', 0],
      ['d', 2],
      ['b', 2],
      ['p', 2],
      ['p', 4],
    ]);
    expect(played.filter((p) => p.track === 'p').map((p) => p.pitch % 12)).toEqual([0, 9]);
    expect(ctx.currentTime).toBeGreaterThan(7);
  });

  it('starts from a chosen bar and can loop the whole song', async () => {
    const s = testStyle();
    s.song = [part('introA', 1), part('fillA', 1)];
    const { t, played, run } = rig(s);
    t.loopSong = true;
    await t.playSong(1);
    run(6.5);
    expect(t.position().state).toBe('playing');
    // Fill (bar 1) at 1.06, then the loop: intro at 3.06, fill at 5.06.
    expect(played.map((p) => [p.pitch, Math.round((p.when - 1.06) * 100) / 100])).toEqual([
      [40, 0],
      [49, 2],
      [40, 4],
    ]);
    t.stop();
    expect(t.position().state).toBe('stopped');
  });

  it('goes back to section playing with play()', async () => {
    const s = testStyle();
    s.song = [part('mainA', 2)];
    const { t, run } = rig(s);
    await t.playSong();
    run(1.5);
    await t.play('mainB');
    expect(t.isSong()).toBe(false);
    expect(t.position().songTick).toBeUndefined();
    expect(t.position().section).toBe('mainB');
    t.stop();
  });
});

describe('several chords in a bar', () => {
  it('spreads the chords of a bar over its beats', async () => {
    const { slotBeats } = await import('./song');
    expect(slotBeats(1, 4)).toEqual([0]);
    expect(slotBeats(2, 4)).toEqual([0, 2]);
    expect(slotBeats(4, 4)).toEqual([0, 1, 2, 3]);
    expect(slotBeats(3, 3)).toEqual([0, 1, 2]);
    expect(slotBeats(6, 4)).toEqual([0, 1, 2, 3]);
  });

  it('lists each change with its beat, and carries the last chord on', async () => {
    const { songChordSlots, songChordChanges } = await import('./song');
    const song = [part('mainA', 3, ['F G', '', 'C . . G7'])];
    const slots = songChordSlots(song, { root: 0, type: 'maj7' }, 4);
    expect(slots[0]).toMatchObject([
      { beat: 0, chord: { root: 5, type: 'maj' } },
      { beat: 2, chord: { root: 7, type: 'maj' } },
    ]);
    expect(slots[1]).toMatchObject([{ beat: 0, chord: { root: 7, type: 'maj' } }]);
    expect(slots[2]).toMatchObject([
      { beat: 0, chord: { root: 0, type: 'maj' } },
      { beat: 3, chord: { root: 7, type: '7' } },
    ]);
    // The chord on each bar's first beat, as before.
    expect(songChords(song, { root: 0, type: 'maj7' }).map((c) => c.root)).toEqual([5, 7, 0]);
    expect(songChordChanges(testStyle(), song).map((c) => c.tick)).toEqual([0, 2 * PPQ, BAR, 2 * BAR, 2 * BAR + 3 * PPQ]);
  });

  it('plays a held note again in the new chord when the bar changes chord on beat 3', () => {
    const s = testStyle();
    // The pad holds E (the 3rd over CMaj7) through both bars.
    const pad = songNotes(s, [part('mainA', 2, ['F G', 'Am'])]).filter((n) => n.track === 'p');
    expect(pad.map((n) => [n.pitch % 12, n.start, n.length])).toEqual([
      [9, 0, 2 * PPQ], // A, the 3rd of F
      [11, 2 * PPQ, 2 * PPQ], // B, the 3rd of G
      [0, BAR, BAR], // C, the 3rd of Am
    ]);
    // The bass plays on beat 1 only, so it follows the first chord of the bar.
    const bass = songNotes(s, [part('mainA', 2, ['F G', 'Am'])]).filter((n) => n.track === 'b');
    expect(bass[0]!.pitch % 12).toBe(5);
  });

  it('plays the exact chord written, not only its keyboard type', () => {
    const s = testStyle();
    // The pad holds E (the 3rd over CMaj7): over C11 (no 3rd) the 11th, F, takes its place.
    const pad = songNotes(s, [part('mainA', 2, ['C11', 'C7'])]).filter((n) => n.track === 'p');
    expect(pad.map((n) => n.pitch % 12)).toEqual([5, 4]);
  });

  it('stores bars with several chords, and keeps reading old one-chord songs', () => {
    let song = [part('mainA', 2, ['C', ''])];
    song = setBarChord(song, 0, 'f  g');
    expect(song[0]!.chords).toEqual(['F G', '']);
    song = setBarChord(song, 0, 'F Xyz');
    expect(song[0]!.chords).toEqual(['', '']);
    song = setBarChord(song, 0, 'F G');
    song = setBarChord(song, 1, 'C/E . Dm7 G7');
    expect(song[0]!.chords).toEqual(['F G', 'C/E . Dm7 G7']);
    expect(repairSong([{ section: 'mainA', bars: 2, chords: ['Am7(9)', 'F G .'] }])![0]!.chords).toEqual(['Am7(9)', 'F G']);
    // Old songs' chord names read as before, and play their keyboard types.
    const old = songChords([part('mainA', 4, ['Am7(11)', 'C7(9)', 'Am(9)', 'Cmaj7(#11)'])], { root: 0, type: 'maj7' });
    expect(old.map((c) => c.type)).toEqual(['min7(11)', '7(9)', 'min(9)', 'maj7#11']);
  });

  it('changes one half of a split bar', async () => {
    const { setSlot, barSlots } = await import('./song');
    expect(barSlots('F G')).toEqual(['F', 'G']);
    expect(barSlots('')).toEqual(['']);
    expect(setSlot('F', 1, 2, 'G7')).toBe('F G7');
    expect(setSlot('F G', 0, 2, 'Dm')).toBe('Dm G');
    expect(setSlot('F G', 1, 2, '')).toBe('F');
    expect(setSlot('', 1, 2, 'G')).toBe('. G');
  });

  it('fills a part from a chord chart, repeating a short chart and growing for a long one', async () => {
    const { setPartChords } = await import('./song');
    const song = [part('mainA', 8), part('fillA', 1)];
    const looped = setPartChords(song, 0, ['C', 'Am', 'F G', 'G7']);
    expect(looped[0]!.bars).toBe(8);
    expect(looped[0]!.chords).toEqual(['C', 'Am', 'F G', 'G7', 'C', 'Am', 'F G', 'G7']);
    const grown = setPartChords(song, 1, ['C', 'F', 'G']);
    expect(grown[1]!.bars).toBe(3);
    expect(grown[1]!.chords).toEqual(['C', 'F', 'G']);
    expect(setPartChords(song, 0, [])).toEqual(song);
  });
});

describe('the chord shown while the song plays', () => {
  it('shows both chords of a split bar, each on its beat', async () => {
    vi.useFakeTimers();
    try {
      const s = testStyle();
      s.song = [part('mainA', 2, ['F G', 'Am'])];
      const t = new Transport();
      const engine = { noteOn: () => ({ stop() {} }), play() {}, mix() {}, silence() {}, preload() {}, ready: async () => {} } as unknown as SoundEngine;
      const ctx = { currentTime: 1, state: 'running', resume: async () => {} };
      t.ctx = ctx as unknown as AudioContext;
      t.engine = engine;
      t.setStyle(s);
      const run = (to: number) => {
        while (ctx.currentTime < to) {
          ctx.currentTime += 0.025;
          vi.advanceTimersByTime(25);
        }
      };
      await t.playSong();
      // 120 bpm: a bar is 2 s, from 1.06. F on beat 1, G on beat 3 (1 s in), Am on bar 2.
      run(1.5);
      expect(t.chord).toMatchObject({ root: 5, type: 'maj' });
      run(2.3);
      expect(t.chord).toMatchObject({ root: 7, type: 'maj' });
      run(3.3);
      expect(t.chord).toMatchObject({ root: 9, type: 'min' });
      t.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a tempo for each part', () => {
  it('is kept by repairSong (in range), and left out when there is none', () => {
    const fixed = repairSong([
      { id: 'a', section: 'mainA', bars: 2, chords: [], tempo: 96 },
      { id: 'b', section: 'mainA', bars: 2, chords: [], tempo: 900 },
      { id: 'c', section: 'mainA', bars: 2, chords: [], tempo: 'fast' },
      { id: 'd', section: 'mainA', bars: 2, chords: [] },
    ])!;
    expect(fixed.map((p) => p.tempo)).toEqual([96, 300, undefined, undefined]);
    expect('tempo' in fixed[3]!).toBe(false);
  });

  it('setPartTempo sets one part (clamped) and puts it back to the style tempo', async () => {
    const { setPartTempo } = await import('./song');
    const song = [part('mainA', 2), part('mainB', 2)];
    const fast = setPartTempo(song, 1, 140.4);
    expect(fast[1]!.tempo).toBe(140);
    expect(fast[0]).toBe(song[0]);
    expect(setPartTempo(fast, 1, 10)[1]!.tempo).toBe(30);
    expect('tempo' in setPartTempo(fast, 1, undefined)[1]!).toBe(false);
  });

  it('makes a tempo map, and turns ticks into seconds and back', async () => {
    const { songTempoMap, tempoSeconds, tempoTick, songSeconds } = await import('./song');
    const s = testStyle();
    // Old songs: one tempo, the style's.
    expect(songTempoMap(s, [part('mainA', 2)])).toEqual([{ tick: 0, tempo: 120, sec: 0 }]);
    const song = [part('mainA', 2), { ...part('mainB', 2), tempo: 60 }, part('mainA', 1)];
    const map = songTempoMap(s, song);
    expect(map).toEqual([
      { tick: 0, tempo: 120, sec: 0 },
      { tick: 2 * BAR, tempo: 60, sec: 4 },
      { tick: 4 * BAR, tempo: 120, sec: 12 },
    ]);
    expect(tempoSeconds(map, 3 * BAR)).toBeCloseTo(8);
    expect(tempoTick(map, 8)).toBeCloseTo(3 * BAR);
    expect(tempoTick(map, 13)).toBeCloseTo(4.5 * BAR);
    expect(songSeconds(s, song)).toBeCloseTo(14);
    // The same tempo in a row is one entry; a first part with its own tempo starts the map.
    expect(songTempoMap(s, [{ ...part('mainA', 1), tempo: 90 }, { ...part('mainB', 1), tempo: 90 }])).toEqual([{ tick: 0, tempo: 90, sec: 0 }]);
  });

  it('plays each part at its tempo', async () => {
    vi.useFakeTimers();
    try {
      const s = testStyle();
      s.song = [part('fillA', 1), { ...part('fillA', 1, [], 'slow'), tempo: 60 }, part('fillA', 1, [], 'again')];
      const t = new Transport();
      const played: number[] = [];
      const engine = {
        noteOn: (_t: string, _s: string, _p: number, _v: number, when: number) => {
          played.push(when);
          return { stop() {} };
        },
        play() {},
        mix() {},
        silence() {},
        preload() {},
        ready: async () => {},
      } as unknown as SoundEngine;
      const ctx = { currentTime: 1, state: 'running', resume: async () => {} };
      t.ctx = ctx as unknown as AudioContext;
      t.engine = engine;
      t.setStyle(s);
      await t.playSong();
      while (ctx.currentTime < 10) {
        ctx.currentTime += 0.025;
        vi.advanceTimersByTime(25);
      }
      // Bar 1 at 120 (2 s), bar 2 at 60 (4 s), bar 3 at 120 again.
      expect(played.map((w) => Math.round((w - 1.06) * 100) / 100)).toEqual([0, 2, 6]);
      expect(t.position().state).toBe('stopped');
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes a tempo event at each part with its own tempo in the MIDI file, and old songs keep one', () => {
    const s = testStyle();
    s.song = [part('mainA', 2), { ...part('mainB', 2), tempo: 90 }];
    const tempos = (f: ReturnType<typeof readMidi>) =>
      f.tracks[0]!.filter((e) => e.type === 'meta' && e.meta === 0x51).map((e) => [e.tick, e.type === 'meta' ? (e.data[0]! << 16) | (e.data[1]! << 8) | e.data[2]! : 0]);
    expect(tempos(readMidi(songMidi(s)))).toEqual([
      [0, 500000],
      [2 * BAR, 666667],
    ]);
    s.song = [part('mainA', 2)];
    expect(tempos(readMidi(songMidi(s)))).toEqual([[0, 500000]]);
  });

  it('writes every chord change as an XF chord event (FF 7F 07 43 7B 01 …)', () => {
    const s = testStyle();
    s.song = [part('mainA', 2, ['C', 'F G'])];
    const file = readMidi(songMidi(s));
    const xf = file.tracks[0]!.filter((e) => e.type === 'meta' && e.meta === 0x7f).map((e) => [e.tick, ...(e.type === 'meta' ? [...e.data] : [])]);
    // C major on 1, F major on bar 2, G major on beat 3 of bar 2 (0x31 = C natural, 0x34 = F, 0x35 = G; type 0 = major; 7F no bass).
    expect(xf).toEqual([
      [0, 0x43, 0x7b, 0x01, 0x31, 0, 0x7f, 0x7f],
      [BAR, 0x43, 0x7b, 0x01, 0x34, 0, 0x7f, 0x7f],
      [BAR + 2 * PPQ, 0x43, 0x7b, 0x01, 0x35, 0, 0x7f, 0x7f],
    ]);
    // The bytes on disk: delta, FF 7F 07, then the seven data bytes.
    const bytes = songMidi(s);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
    expect(hex).toContain('ff 7f 07 43 7b 01 35 00 7f 7f');
  });

  it('a project file keeps the part tempos', () => {
    const s = testStyle();
    s.song = [{ ...part('mainA', 2), tempo: 132 }, part('mainB', 2)];
    const back = readProject(writeProject(s))!;
    expect(back.song!.map((p) => p.tempo)).toEqual([132, undefined]);
  });
});
