import { describe, expect, it } from 'vitest';
import type { AudioClip, AudioTrack, SongPart, Style } from '../model';
import { blankStyle } from './files';
import {
  MIN_CLIP,
  addTake,
  anchorAt,
  audioHeard,
  audioIds,
  automateClip,
  barSeconds,
  carveOut,
  chooseTake,
  clipEnd,
  clipPlays,
  clipStart,
  fadeLevelAt,
  keepTake,
  makeAudioTrack,
  makeClip,
  moveClip,
  partsWithAudioSolo,
  placeTake,
  repairAudioTracks,
  secondsToBars,
  setFades,
  setGain,
  snapSeconds,
  songTime,
  splitClip,
  takesOf,
  trimEnd,
  trimStart,
} from './audioTracks';
import { FakeContext, FakeParam } from '../audio/fakeAudio';

/** A song of 4 bars at 120 BPM, then 4 at 60 BPM, then 4 at 120 again (4/4). */
function tempoSong(): { style: Style; song: SongPart[] } {
  const style = blankStyle('Audio');
  style.tempo = 120;
  style.sections = { mainA: { bars: 4, notes: {} } };
  const song: SongPart[] = [
    { id: 'p1', section: 'mainA', bars: 4, chords: ['', '', '', ''] },
    { id: 'p2', section: 'mainA', bars: 4, chords: ['', '', '', ''], tempo: 60 },
    { id: 'p3', section: 'mainA', bars: 4, chords: ['', '', '', ''] },
  ];
  style.song = song;
  return { style, song };
}

function clip(over: Partial<AudioClip> = {}): AudioClip {
  return { id: 'c1', name: 'Vocal', audio: 'au-1', bar: 0, offset: 0, in: 0, length: 4, gain: 0, fadeIn: 0, fadeOut: 0, mute: false, ...over };
}

describe('clip timing through the tempo map', () => {
  const { style, song } = tempoSong();
  const t = songTime(style, song);

  it('puts each bar where the parts’ tempos put it', () => {
    // 4 bars at 120 = 8 s, then bars of 4 s at 60.
    expect(barSeconds(t, 0)).toBe(0);
    expect(barSeconds(t, 4)).toBeCloseTo(8, 9);
    expect(barSeconds(t, 5)).toBeCloseTo(12, 9);
    expect(barSeconds(t, 8)).toBeCloseTo(24, 9);
    expect(barSeconds(t, 9)).toBeCloseTo(26, 9);
  });

  it('starts a clip its offset after its bar, and anchors any second back to a bar', () => {
    const c = clip({ bar: 5, offset: 1.5 });
    expect(clipStart(t, c)).toBeCloseTo(13.5, 9);
    expect(clipEnd(t, c)).toBeCloseTo(17.5, 9);
    expect(anchorAt(t, 13.5)).toEqual({ bar: 5, offset: expect.closeTo(1.5, 9) });
    expect(anchorAt(t, 8)).toEqual({ bar: 4, offset: expect.closeTo(0, 9) });
    expect(anchorAt(t, -3)).toEqual({ bar: 0, offset: 0 });
    // Past the song's end the last tempo goes on.
    expect(anchorAt(t, 30)).toEqual({ bar: 11, offset: expect.closeTo(0, 9) });
  });

  it('keeps a clip on its bar when a tempo before it changes (the audio is not stretched)', () => {
    const c = clip({ bar: 8, offset: 0.25, length: 3 });
    expect(clipStart(t, c)).toBeCloseTo(24.25, 9);
    const faster = song.map((p) => (p.id === 'p2' ? { ...p, tempo: 120 } : p));
    const t2 = songTime(style, faster);
    expect(clipStart(t2, c)).toBeCloseTo(16.25, 9);
    expect(clipEnd(t2, c) - clipStart(t2, c)).toBeCloseTo(3, 9);
  });

  it('draws seconds on the bars and back', () => {
    expect(secondsToBars(t, 10)).toBeCloseTo(4.5, 9);
    expect(secondsToBars(t, 25)).toBeCloseTo(8.5, 9);
  });

  it('snaps to the bar or beat at the tempo there', () => {
    // In the slow part a beat is 1 s; in the first, 0.5 s.
    expect(snapSeconds(t, 13.4, 'beat')).toBeCloseTo(13, 9);
    expect(snapSeconds(t, 1.3, 'beat')).toBeCloseTo(1.5, 9);
    expect(snapSeconds(t, 13.4, 'bar')).toBeCloseTo(12, 9);
    expect(snapSeconds(t, 14.1, 'bar')).toBeCloseTo(16, 9);
    expect(snapSeconds(t, 13.4, 'off')).toBe(13.4);
    expect(snapSeconds(t, -1, 'beat')).toBe(0);
  });

  it('moves a clip with snapping, anchored to its new bar', () => {
    const moved = moveClip(t, clip(), 12.9, 'beat');
    expect(moved.bar).toBe(5);
    expect(moved.offset).toBeCloseTo(1, 9);
    expect(moved.length).toBe(4);
  });

  it('plays the clips from any point, heard tracks only, cut to what is left', () => {
    const track: AudioTrack = { ...makeAudioTrack([]), id: 'a1', clips: [clip({ bar: 4, length: 6, fadeIn: 1 }), clip({ id: 'c2', bar: 0, offset: 1, length: 2, mute: true })] };
    const s = { ...style, audioTracks: [track] };
    const plays = clipPlays(s, t, 10);
    expect(plays).toHaveLength(1);
    expect(plays[0]).toMatchObject({ clip: 'c1', at: 10, from: 2, skipped: 2 });
    expect(plays[0]!.length).toBeCloseTo(4, 9);
    expect(clipPlays({ ...s, audioTracks: [{ ...track, mute: true }] }, t, 0)).toEqual([]);
  });
});

describe('trimming, splitting and fades', () => {
  const { style, song } = tempoSong();
  const t = songTime(style, song);

  it('trims the start, keeping the end where it was', () => {
    const c = clip({ bar: 1, offset: 0, in: 0.5, length: 4 });
    const start = clipStart(t, c);
    const out = trimStart(t, c, start + 1, 'off');
    expect(clipStart(t, out)).toBeCloseTo(start + 1, 9);
    expect(out.in).toBeCloseTo(1.5, 9);
    expect(clipEnd(t, out)).toBeCloseTo(clipEnd(t, c), 9);
    // Never before its audio's start.
    const back = trimStart(t, c, start - 5, 'off');
    expect(back.in).toBe(0);
    expect(clipStart(t, back)).toBeCloseTo(start - 0.5, 9);
    // Never shorter than the shortest clip.
    expect(trimStart(t, c, start + 10, 'off').length).toBeCloseTo(MIN_CLIP, 9);
  });

  it('trims the end up to the end of the audio', () => {
    const c = clip({ in: 1, length: 2 });
    expect(trimEnd(t, c, 2.5, 10, 'off').length).toBeCloseTo(2.5, 9);
    expect(trimEnd(t, c, 50, 10, 'off').length).toBeCloseTo(9, 9);
    expect(trimEnd(t, c, 2.3, 10, 'beat').length).toBeCloseTo(2.5, 9);
  });

  it('splits in two that play exactly what the clip played', () => {
    const c = clip({ bar: 3, offset: 0.5, in: 2, length: 6, fadeIn: 0.5, fadeOut: 1, gain: -3 });
    const start = clipStart(t, c);
    const parts = splitClip(t, c, start + 2.5)!;
    expect(parts).not.toBeNull();
    const [a, b] = parts;
    expect(a.length).toBeCloseTo(2.5, 9);
    expect(a.fadeIn).toBe(0.5);
    expect(a.fadeOut).toBe(0);
    expect(clipStart(t, b)).toBeCloseTo(start + 2.5, 9);
    expect(b.in).toBeCloseTo(4.5, 9);
    expect(b.length).toBeCloseTo(3.5, 9);
    expect(b.fadeIn).toBe(0);
    expect(b.fadeOut).toBe(1);
    expect(b.gain).toBe(-3);
    expect(b.id).not.toBe(a.id);
    // The cut lands in the slow part: anchored to its own bar there.
    expect(b.bar).toBe(4);
    expect(splitClip(t, c, start)).toBeNull();
    expect(splitClip(t, c, start + 6.5)).toBeNull();
  });

  it('keeps fades within the clip, and gain within range', () => {
    const c = clip({ length: 2 });
    const f = setFades(c, 1.5, 1.5);
    expect(f.fadeIn).toBe(1.5);
    expect(f.fadeOut).toBeCloseTo(0.5, 9);
    expect(setGain(c, 40).gain).toBe(12);
    expect(setGain(c, -100).gain).toBe(-48);
    expect(fadeLevelAt({ length: 4, fadeIn: 1, fadeOut: 2 }, 0.5)).toBeCloseTo(0.5, 9);
    expect(fadeLevelAt({ length: 4, fadeIn: 1, fadeOut: 2 }, 2)).toBeCloseTo(1, 9);
    expect(fadeLevelAt({ length: 4, fadeIn: 1, fadeOut: 2 }, 3.5)).toBeCloseTo(0.25, 9);
  });

  it('puts the gain and fades on a gain parameter as ramps', () => {
    const p = new FakeParam(new FakeContext(), 1);
    automateClip(p as unknown as AudioParam, { track: 'a', clip: 'c', audio: 'x', at: 0, from: 0, length: 4, gain: 0.5, fadeIn: 1, fadeOut: 1, skipped: 0 }, 10);
    expect(p.events).toEqual([
      { type: 'set', value: 0, time: 10 },
      { type: 'linear', value: 0.5, time: 11 },
      { type: 'set', value: 0.5, time: 13 },
      { type: 'linear', value: 0, time: 14 },
    ]);
    // Started halfway through the fade-in.
    const q = new FakeParam(new FakeContext(), 1);
    automateClip(q as unknown as AudioParam, { track: 'a', clip: 'c', audio: 'x', at: 0, from: 0, length: 3.5, gain: 1, fadeIn: 1, fadeOut: 0, skipped: 0.5 }, 2);
    expect(q.events[0]).toEqual({ type: 'set', value: 0.5, time: 2 });
    expect(q.events[1]).toEqual({ type: 'linear', value: 1, time: 2.5 });
  });

  it('cuts a stretch out of the clips under a new take', () => {
    const c = clip({ bar: 0, length: 10, fadeIn: 0.2, fadeOut: 0.3 });
    const out = carveOut(t, [c], 3, 5);
    expect(out).toHaveLength(2);
    expect(out[0]!.length).toBeCloseTo(3, 9);
    expect(out[0]!.fadeOut).toBe(0);
    expect(clipStart(t, out[1]!)).toBeCloseTo(5, 9);
    expect(out[1]!.in).toBeCloseTo(5, 9);
    expect(out[1]!.length).toBeCloseTo(5, 9);
    expect(carveOut(t, [c], 20, 22)).toEqual([c]);
    expect(carveOut(t, [c], -1, 11)).toEqual([]);
  });
});

describe('takes', () => {
  const { style, song } = tempoSong();
  const t = songTime(style, song);

  it('records a new take where a clip starts as one of its takes, elsewhere as a new clip', () => {
    const track = { ...makeAudioTrack([]), id: 'a1' };
    let tracks = [track];
    const first = placeTake(tracks, 'a1', t, 'au-1', 'Vocal 1', 8, 2);
    tracks = first.tracks;
    expect(tracks[0]!.clips).toHaveLength(1);
    const again = placeTake(tracks, 'a1', t, 'au-2', 'Vocal 2', 6, 2.01);
    tracks = again.tracks;
    expect(again.clip).toBe(first.clip);
    const c = tracks[0]!.clips[0]!;
    expect(c.audio).toBe('au-2');
    expect(takesOf(c)).toEqual(['au-1', 'au-2']);
    expect(c.length).toBe(6);
    // Back to the first take: kept as long as the clip was.
    const back = chooseTake(c, 'au-1', 8);
    expect(back.audio).toBe('au-1');
    expect(keepTake(back).takes).toBeUndefined();
    expect(takesOf(keepTake(back))).toEqual(['au-1']);
    // Elsewhere: a new clip, cut out of the one it covers.
    const other = placeTake(tracks, 'a1', t, 'au-3', 'Vocal 3', 1, 4);
    expect(other.clip).not.toBe(first.clip);
    expect(other.tracks[0]!.clips).toHaveLength(3);
    expect(audioIds({ audioTracks: other.tracks }).sort()).toEqual(['au-1', 'au-2', 'au-3']);
    expect(addTake(c, 'au-2', 6).takes).toEqual(['au-1', 'au-2']);
  });
});

describe('mute and solo with the parts', () => {
  it('a soloed audio track silences the parts not soloed, and the other audio tracks', () => {
    const style = blankStyle('Solo');
    const a = { ...makeAudioTrack([]), id: 'a1', solo: true };
    const b = { ...makeAudioTrack([a]), id: 'a2' };
    const s = { ...style, audioTracks: [a, b] };
    expect(audioHeard(s, a)).toBe(true);
    expect(audioHeard(s, b)).toBe(false);
    expect(partsWithAudioSolo(s).tracks.every((t) => t.mute)).toBe(true);
    expect(partsWithAudioSolo(style)).toBe(style);
    // A soloed part silences unsoloed audio tracks.
    const p = { ...style, tracks: style.tracks.map((t, i) => (i === 0 ? { ...t, solo: true } : t)), audioTracks: [b] };
    expect(audioHeard(p, b)).toBe(false);
  });
});

describe('reading stored audio tracks', () => {
  it('keeps good tracks and clips, and drops or clamps the rest', () => {
    const out = repairAudioTracks([
      {
        id: 'a1',
        name: 'Lead',
        volume: 3,
        pan: -2,
        solo: true,
        clips: [
          { id: 'c1', name: 'Take', audio: 'au-1', takes: ['au-0', 'au-1', 'bad id!'], bar: 2.4, offset: 0.5, in: 0, length: 3, gain: 99, fadeIn: 5, fadeOut: 5, mute: true },
          { id: 'c2', audio: '<script>', length: 2 },
          { id: 'c3', audio: 'au-2' },
          'nonsense',
        ],
      },
      { id: 'a1', clips: 'no' },
      null,
    ])!;
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: 'a1', name: 'Lead', volume: 1, pan: -1, solo: true, mute: false });
    expect(out[0]!.clips).toHaveLength(1);
    const c = out[0]!.clips[0]!;
    expect(c).toMatchObject({ bar: 2, gain: 12, fadeIn: 3, fadeOut: 0, mute: true, takes: ['au-0', 'au-1'] });
    expect(out[1]!.id).not.toBe('a1');
    expect(out[1]!.clips).toEqual([]);
    expect(repairAudioTracks('x')).toBeUndefined();
  });

  it('a clip made from a file starts where it is put', () => {
    const { style, song } = tempoSong();
    const t = songTime(style, song);
    const c = makeClip(t, 'au-9', '  guitar ', 12.5, 13);
    expect(c).toMatchObject({ name: 'guitar', bar: 5, in: 0, length: 12.5 });
    expect(c.offset).toBeCloseTo(1, 9);
  });
});
