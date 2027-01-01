// Soloing a part with a vocoder: the part it listens to still plays into it
// (its own sound stays out), in files as when playing.

import { describe, expect, it } from 'vitest';
import { blankStyle, playNotes } from './files';
import { soloFeeds, vocoderHiddenAudio } from './vocoderRoutes';
import { clipPlays, makeAudioTrack, songTime } from './audioTracks';
import { DEFAULT_VOCODER } from '../audio/vocoder/settings';
import type { SoundEngine, TrackMix } from '../audio/types';
import type { Style } from '../model';

function soloedVocoder(): { style: Style; voc: string; mod: string; other: string } {
  const s = blankStyle('Solo');
  const [a, b, c] = s.tracks;
  const vocoder = { ...DEFAULT_VOCODER, on: true, source: `part:${b!.id}`, heard: true };
  const style = { ...s, tracks: s.tracks.map((t) => (t.id === a!.id ? { ...t, solo: true, fx: { vocoder } } : t)) };
  return { style, voc: a!.id, mod: b!.id, other: c!.id };
}

describe('a soloed vocoder part', () => {
  it('still hears its modulator part, whose own sound stays out', () => {
    const { style, voc, mod, other } = soloedVocoder();
    expect([...soloFeeds(style)]).toEqual([mod]);
    const played: string[] = [];
    const mixes = new Map<string, TrackMix>();
    const engine = { play: (track: string) => played.push(track), mix: (id: string, m: TrackMix) => mixes.set(id, m) } as unknown as SoundEngine;
    const note = (track: string) => ({ track, pitch: 60, velocity: 100, start: 0, length: 120 });
    playNotes(engine, style, [note(voc), note(mod), note(other)], 0);
    expect(played.sort()).toEqual([mod, voc].sort());
    expect(mixes.get(mod)!.mute).toBe(true);
    expect(mixes.get(voc)!.mute).toBe(false);
  });

  it('feeds nothing when no part is soloed, or the soloed part is muted', () => {
    const { style } = soloedVocoder();
    expect(soloFeeds({ tracks: style.tracks.map((t) => ({ ...t, solo: false })) }).size).toBe(0);
    expect(soloFeeds({ tracks: style.tracks.map((t) => ({ ...t, mute: t.solo })) }).size).toBe(0);
  });
});

describe('a soloed vocoder part listening to an audio track', () => {
  it('still gets the track’s clips, with the track’s own sound left out', () => {
    const { style: s0, voc } = soloedVocoder();
    const vocal = {
      ...makeAudioTrack([]),
      id: 'a1',
      clips: [{ id: 'c1', name: 'Vocal', audio: 'au-1', bar: 0, offset: 0, in: 0, length: 4, gain: 0, fadeIn: 0, fadeOut: 0, mute: false }],
    };
    const style: Style = {
      ...s0,
      audioTracks: [vocal],
      tracks: s0.tracks.map((t) => (t.id === voc ? { ...t, fx: { vocoder: { ...t.fx!.vocoder!, source: 'audio:a1', heard: true } } } : t)),
    };
    const t = songTime(style, style.song ?? []);
    expect(clipPlays(style, t, 0).map((p) => p.track)).toEqual(['a1']);
    expect([...vocoderHiddenAudio(style)]).toEqual(['a1']);
    // Unsoloed: heard as usual.
    const plain = { ...style, tracks: style.tracks.map((x) => ({ ...x, solo: false })) };
    expect(clipPlays(plain, t, 0)).toHaveLength(1);
    expect(vocoderHiddenAudio(plain).size).toBe(0);
    // Muted: not played at all.
    expect(clipPlays({ ...style, audioTracks: [{ ...vocal, mute: true }] }, t, 0)).toEqual([]);
  });
});
