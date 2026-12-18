import { describe, expect, it } from 'vitest';
import type { AudioTrack, SongPart } from '../../model';
import { blankStyle } from '../../app/files';
import { MAX_AUDIO_TRACKS, barSeconds, clipEnd, clipStart, makeAudioTrack, songTime } from '../../app/audioTracks';
import { isWarped } from '../../app/warp';
import { audioItem, type AudioItem } from './audioCatalog';
import { hearing, itemShift, keyShift, placeItem, stretchJob } from './audioPlace';

/** 4 bars at 128 BPM, then 4 at 100 (4/4). */
function song() {
  const style = blankStyle('Place');
  style.tempo = 128;
  style.sections = { mainA: { bars: 4, notes: {} } };
  const parts: SongPart[] = [
    { id: 'p1', section: 'mainA', bars: 4, chords: ['Am', '', '', ''] },
    { id: 'p2', section: 'mainA', bars: 4, chords: ['', '', '', ''], tempo: 100 },
  ];
  style.song = parts;
  return { style, t: songTime(style, parts) };
}

const drums = () => audioItem('aud-house-drums-1')!;
const bass = () => audioItem('aud-house-bass-1')!;

describe('the audio library in a song', () => {
  it('moves a key the shortest way, a minor loop to a major song’s relative minor', () => {
    expect(keyShift({ root: 9, minor: true }, { root: 9, minor: true })).toBe(0);
    expect(keyShift({ root: 5, minor: true }, { root: 9, minor: true })).toBe(4);
    expect(keyShift({ root: 9, minor: true }, { root: 2, minor: true })).toBe(5);
    expect(keyShift({ root: 9, minor: true }, { root: 4, minor: true })).toBe(-5);
    expect(keyShift({ root: 7, minor: true }, { root: 0, minor: false })).toBe(2); // G minor → A minor (C major's)
    expect(keyShift({ root: 0, minor: false }, { root: 9, minor: true })).toBe(0); // C major is A minor's relative major
    for (let a = 0; a < 12; a++)
      for (let b = 0; b < 12; b++) expect(Math.abs(keyShift({ root: a, minor: true }, { root: b, minor: true }))).toBeLessThanOrEqual(6);
  });

  it('transposes tonal loops and 808s, never drums', () => {
    const am = { root: 9, minor: true };
    expect(itemShift(drums(), am)).toBe(0);
    expect(itemShift(bass(), am)).toBe(keyShift(bass().key!, am));
    const sub = audioItem('aud-808-1')!; // a C 808
    expect(itemShift(sub, { root: 2, minor: true })).toBe(2);
    expect(itemShift(sub, null)).toBe(0);
    expect(hearing(drums(), 140, am)).toEqual({ bpm: 140, pitch: 0 });
    expect(hearing(sub, 140, am).bpm).toBe(sub.bpm);
  });

  it('stretches a loop to last its bars at the song’s tempo', () => {
    const x = drums();
    const rate = 48000;
    const secs = (x.bars * 4 * 60) / x.bpm;
    const ch = [new Float32Array(Math.round(secs * rate))];
    expect(stretchJob(x, ch, rate, { bpm: x.bpm, pitch: 0 })).toBeNull();
    const job = stretchJob(x, ch, rate, { bpm: 140, pitch: 0 })!;
    expect(job.length).toBeCloseTo((x.bars * 4 * 60) / 140, 3);
    expect(job.mode).toBe('beats');
    expect(job.points[1]).toEqual({ out: job.length, src: ch[0]!.length / rate });
    const shifted = stretchJob(bass(), ch, rate, { bpm: bass().bpm, pitch: -3 })!;
    expect(shifted.pitch).toBe(-3);
    expect(shifted.length).toBeCloseTo(ch[0]!.length / rate, 6);
    expect(shifted.mode).toBe('tones');
  });

  it('places a loop as warped clips one after another, each its bars long through a tempo change', () => {
    const { t } = song();
    const x: AudioItem = bass(); // 4 bars
    const seconds = (x.bars * 4 * 60) / x.bpm;
    const placed = placeItem([], t, x, 'au-lib-x', seconds, { track: null, bar: 2, times: 2, pitch: 3 })!;
    expect(placed.tracks).toHaveLength(1);
    expect(placed.tracks[0]!.name).toBe('House Bass');
    expect(placed.clips).toHaveLength(2);
    const [a, b] = placed.clips;
    for (const c of placed.clips) {
      expect(isWarped(c)).toBe(true);
      expect(c.pitch).toBe(3);
      expect(c.stretch).toBe('tones');
      expect(c.audio).toBe('au-lib-x');
      expect(c.length).toBeCloseTo(seconds, 6);
    }
    // Bars 3–6 (two at 128, two at 100), then bars 7–10.
    expect(clipStart(t, a!)).toBeCloseTo(barSeconds(t, 2), 6);
    expect(clipEnd(t, a!)).toBeCloseTo(barSeconds(t, 6), 4);
    expect(clipStart(t, b!)).toBeCloseTo(barSeconds(t, 6), 4);
    expect(clipEnd(t, b!)).toBeCloseTo(barSeconds(t, 10), 4);
  });

  it('places a one-shot once, at its own speed, on a track of the song', () => {
    const { t } = song();
    const track: AudioTrack = makeAudioTrack([], 'Hits');
    const kick = audioItem('aud-kick-house')!;
    const placed = placeItem([track], t, kick, 'au-lib-k', 0.5, { track: track.id, bar: 1, times: 8, pitch: 0 })!;
    expect(placed.track).toBe(track.id);
    expect(placed.clips).toHaveLength(1);
    expect(isWarped(placed.clips[0]!)).toBe(false);
    expect(placed.clips[0]!.pitch).toBeUndefined();
    expect(clipStart(t, placed.clips[0]!)).toBeCloseTo(barSeconds(t, 1), 6);
    expect(placed.tracks[0]!.clips).toHaveLength(1);
  });

  it('adds no track past the most a song may have', () => {
    const { t } = song();
    let tracks: AudioTrack[] = [];
    for (let i = 0; i < MAX_AUDIO_TRACKS; i++) tracks = [...tracks, makeAudioTrack(tracks)];
    expect(placeItem(tracks, t, drums(), 'au', 3, { track: null, bar: 0, times: 1, pitch: 0 })).toBeNull();
    expect(placeItem(tracks, t, drums(), 'au', 3, { track: tracks[0]!.id, bar: 0, times: 1, pitch: 0 })).not.toBeNull();
  });
});
