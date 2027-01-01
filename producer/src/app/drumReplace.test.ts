import { describe, expect, it } from 'vitest';
import { PPQ, type AudioClip, type Style } from '../model';
import { BAR, block, clipStyle } from './clipsTestStyle';
import { songTime } from './audioTracks';
import { songNotes, songOf, tempoSeconds } from './song';
import { withSongTracks } from './songTracks';
import { applyReplace, defaultSettings, partNotes, rowNotes, rowsToAdd, triggered, type ReplaceSettings } from './drumReplace';
import { writeNotes } from './toNotes';
import type { ReplaceHit } from '../brain/notes/drumReplace';

const KIT = 's-kit-edm';

const clip = (over: Partial<AudioClip> = {}): AudioClip => ({
  id: 'c1',
  name: 'Drum loop',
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

function withClip(c: AudioClip = clip()): Style {
  return {
    ...clipStyle(),
    song: [block('introA', 1), block('mainA', 2), block('mainB', 1)],
    audioTracks: [{ id: 'a', name: 'Audio 1', volume: 0.8, pan: 0, mute: false, solo: false, clips: [c] }],
  };
}

// 120 BPM: a beat is 0.5 s. Hits a little off the grid (swung and pushed), one quiet.
const HITS: ReplaceHit[] = [
  { row: 'kick', at: 0.0013, level: 0, velocity: 127 },
  { row: 'hat', at: 0.0013, level: -3, velocity: 118 },
  { row: 'hat', at: 0.2817, level: -12, velocity: 89, open: true },
  { row: 'snare', at: 0.5021, level: -1, velocity: 124 },
  { row: 'snare', at: 0.7304, level: -36, velocity: 14, clap: true },
  { row: 'kick', at: 1.0, level: -2, velocity: 121 },
];

describe('replace drums on the song', () => {
  const s = withClip();
  const t = songTime(s, songOf(s));
  const settings = defaultSettings(KIT);

  it('triggers only the hits at or over each row’s threshold', () => {
    expect(triggered(HITS, 'snare', settings.snare).map((h) => h.at)).toEqual([0.5021]);
    expect(triggered(HITS, 'snare', { ...settings.snare, threshold: -40 })).toHaveLength(2);
    expect(triggered(HITS, 'kick', { ...settings.kick, on: false })).toEqual([]);
    expect(rowsToAdd(HITS, { ...settings, hat: { ...settings.hat, threshold: 0 } })).toEqual(['kick', 'snare']);
  });

  it('places each hit to the tick where the song plays it, velocity from its loudness, open hats open', () => {
    const notes = rowNotes(t, clip(), HITS, 'hat', settings.hat);
    // Bar 2 starts at 2 s; 0.2817 s is 270.4 ticks at 120 BPM.
    expect(notes.map((n) => [n.tick - BAR, n.pitch, n.velocity])).toEqual([
      [1, 42, 118],
      [270, 46, 89],
    ]);
    // A chosen open hat row plays open hats throughout.
    expect(rowNotes(t, clip(), HITS, 'hat', { ...settings.hat, key: 51 }).map((n) => n.pitch)).toEqual([51, 51]);
    // A warped or moved clip: the same hits follow where the song plays them.
    const moved = rowNotes(t, clip({ offset: 0.25 }), HITS, 'kick', settings.kick);
    expect(moved.map((n) => n.tick - BAR)).toEqual([Math.round(0.2513 * 2 * PPQ), Math.round(1.25 * 2 * PPQ)]);
  });

  it('Replace adds a row per drum row with the chosen kits and mutes the clip, in one change', () => {
    const chosen: ReplaceSettings = { ...settings, snare: { ...settings.snare, kit: 's-kit-trap', key: 39, level: 0.5 } };
    const r = applyReplace(s, 'c1', t, HITS, chosen, 'replace')!;
    expect(r).not.toBeNull();
    const rows = r.style.songTracks!;
    expect(rows.map((x) => [x.name, x.voice, x.volume, x.reverb])).toEqual([
      ['Kick (Drum loop)', KIT, 0.8, 0],
      ['Snare clap (Drum loop)', 's-kit-trap', 0.5, 0],
      ['Hats (Drum loop)', KIT, 0.8, 0],
    ]);
    expect(r.written).toEqual({ kick: 2, snare: 1, hat: 2 });
    expect(r.style.audioTracks![0]!.clips[0]!.mute).toBe(true);
    // The original is untouched (the change is a new style: one undo step puts it back).
    expect(s.audioTracks![0]!.clips[0]!.mute).toBe(false);
    expect(s.songTracks).toBeUndefined();
  });

  it('Layer keeps the clip playing, each row at its own level', () => {
    const r = applyReplace(s, 'c1', t, HITS, { ...settings, kick: { ...settings.kick, level: 0.35 } }, 'layer')!;
    expect(r.style.audioTracks![0]!.clips[0]!.mute).toBe(false);
    expect(r.style.songTracks![0]!.volume).toBe(0.35);
  });

  it('plays in the song (and so every export) within half a millisecond of each hit', () => {
    const r = applyReplace(s, 'c1', t, HITS, settings, 'replace')!;
    const played = withSongTracks(r.style);
    const rows = new Set(r.style.songTracks!.map((x) => x.id));
    const notes = songNotes(played).filter((n) => rows.has(n.track));
    expect(notes).toHaveLength(5);
    const heard = notes.map((n) => tempoSeconds(t.map, n.start) - 2).sort((a, b) => a - b);
    const want = [0.0013, 0.0013, 0.2817, 0.5021, 1.0];
    heard.forEach((h, i) => expect(Math.abs(h - want[i]!)).toBeLessThan(0.0006));
  });

  it('says no when there is nothing to add or no room', () => {
    expect(applyReplace(s, 'c1', t, [], settings, 'replace')).toBeNull();
    expect(applyReplace(s, 'nope', t, HITS, settings, 'replace')).toBeNull();
    let full = s;
    for (let i = 0; i < 11; i++)
      full = writeNotes(full, [{ tick: BAR, length: 10, pitch: 60, velocity: 90 }], { kind: 'row', name: `R${i}`, voice: 's-grand' }, t)!;
    expect(applyReplace(full, 'c1', t, HITS, settings, 'replace')).toBeNull();
  });

  it('writes the hits to a drum part as General MIDI keys, as played or quantized', () => {
    const all = { ...settings, snare: { ...settings.snare, threshold: -40 } };
    const asPlayed = partNotes(t, clip(), HITS, all, 0);
    expect(asPlayed.map((n) => [n.tick - BAR, n.pitch])).toEqual([
      [1, 36],
      [1, 42],
      [270, 46],
      [482, 38],
      [701, 39],
      [960, 36],
    ]);
    const q = partNotes(t, clip(), HITS, all, PPQ / 4);
    expect(q.map((n) => n.tick - BAR)).toEqual([0, 0, 240, 480, 720, 960]);
  });
});
