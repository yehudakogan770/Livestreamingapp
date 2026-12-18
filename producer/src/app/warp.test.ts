import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioClip, SongPart, Style } from '../model';
import { blankStyle } from './files';
import {
  audioToSong,
  clipEnd,
  clipPlays,
  clipRender,
  clipStart,
  clipZero,
  fullLength,
  makeAudioTrack,
  renderTimeline,
  repairAudioTracks,
  rewarp,
  songTime,
  songToAudio,
  splitClip,
  trimEnd,
  trimStart,
  warpOn,
  type SongTime,
} from './audioTracks';
import {
  addWarpMarker,
  audioBeat,
  beatAudio,
  isWarped,
  moveWarpMarker,
  pitchLabel,
  removeWarpMarker,
  setWarpTempo,
  splitPitch,
  steadyWarp,
  warpFromReading,
} from './warp';
import { stretchAudio } from '../audio/stretch/stretch';
import { loopTempo, readClipTempo } from '../audio/stretch/tempo';
import { loadSongAudio, bufferKey } from './audioMix';
import { FakeBuffer } from '../audio/fakeAudio';
import { forgetAudio, keepLoaded } from '../play/audioBuffers';
import { forgetRenders } from '../play/warpBuffers';
import { memoryAudioStore, setAudioStore } from '../store/audioStore';

const RATE = 44100;

/** Short noise hits (sharp start) at `times` seconds. */
function hits(times: number[], seconds: number, rate = RATE): Float32Array {
  const x = new Float32Array(Math.round(seconds * rate));
  let seed = 3;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  for (const t of times) {
    const s = Math.round(t * rate);
    for (let i = 0; i < 0.05 * rate && s + i < x.length; i++) x[s + i]! += 1.4 * rnd() * Math.exp(-i / (0.01 * rate));
  }
  return x;
}

function hitStart(x: Float32Array, t: number, rate = RATE): number {
  const a = Math.max(0, Math.round((t - 0.03) * rate));
  const b = Math.min(x.length, Math.round((t + 0.03) * rate));
  let pk = 0;
  for (let i = a; i < b; i++) pk = Math.max(pk, Math.abs(x[i]!));
  for (let i = a; i < b; i++) if (Math.abs(x[i]!) > pk * 0.2) return i / rate;
  return NaN;
}

/** A drum loop: a kick on each beat (a falling low thump), a hat between, `bars` bars at `bpm` from `start` seconds. */
function drumLoop(bpm: number, bars: number, start = 0, rate = 22050, drift = 0): Float32Array {
  const beat = 60 / bpm;
  const beats = bars * 4;
  const total = start + beats * beat * (1 + drift) + 0.05;
  const x = new Float32Array(Math.round(total * rate));
  let seed = 11;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  // With drift, each beat a little longer than the one before (the playing slows).
  let t = start;
  for (let b = 0; b < beats; b++) {
    const len = beat * (1 + (drift * 2 * b) / beats);
    const k = Math.round(t * rate);
    const accent = b % 4 === 0 ? 1 : 0.7;
    for (let i = 0; i < 0.15 * rate && k + i < x.length; i++) {
      const s = i / rate;
      x[k + i]! += accent * 0.8 * Math.sin(2 * Math.PI * (50 * s + (60 * (1 - Math.exp(-s * 30))) / 30)) * Math.exp(-s * 18);
    }
    // The hat: bright noise (each sample less the one before).
    const h = Math.round((t + len / 2) * rate);
    let last = 0;
    for (let i = 0; i < 0.03 * rate && h + i < x.length; i++) {
      const v = rnd();
      x[h + i]! += 0.2 * (v - last) * Math.exp(-i / (0.006 * rate));
      last = v;
    }
    t += len;
  }
  return x;
}

/** 2 bars at 128 BPM, then 2 at 100 (4/4). */
function tempoSong(): { style: Style; song: SongPart[]; t: SongTime } {
  const style = blankStyle('Warp');
  style.tempo = 128;
  style.sections = { mainA: { bars: 2, notes: {} } };
  const song: SongPart[] = [
    { id: 'p1', section: 'mainA', bars: 2, chords: ['', ''] },
    { id: 'p2', section: 'mainA', bars: 2, chords: ['', ''], tempo: 100 },
  ];
  style.song = song;
  return { style, song, t: songTime(style, song) };
}

function clip(over: Partial<AudioClip> = {}): AudioClip {
  return { id: 'c1', name: 'Loop', audio: 'au-loop', bar: 0, offset: 0, in: 0, length: 8, gain: 0, fadeIn: 0, fadeOut: 0, mute: false, ...over };
}

describe('a clip’s own beats', () => {
  it('reads beats from seconds and back, between markers and past them', () => {
    const w = {
      on: true,
      bpm: 120,
      markers: [
        { at: 0.5, beat: 0 },
        { at: 2.5, beat: 2 },
      ],
    };
    expect(audioBeat(w, 0.5)).toBeCloseTo(0);
    // Between the markers: 2 beats in 2 s.
    expect(audioBeat(w, 1.5)).toBeCloseTo(1);
    // Past them: the tempo between them goes on.
    expect(audioBeat(w, 3)).toBeCloseTo(2.5);
    expect(audioBeat(w, 0)).toBeCloseTo(-0.5);
    // One marker: the clip's tempo (2 beats a second).
    expect(audioBeat(steadyWarp(120, 0.5), 0)).toBeCloseTo(-1);
    for (const b of [-1, 0, 0.7, 1, 2, 3.4]) expect(audioBeat(w, beatAudio(w, b))).toBeCloseTo(b, 9);
  });

  it('moves, adds and removes markers, kept in order', () => {
    let w = steadyWarp(120, 0);
    w = addWarpMarker(w, 1)!;
    expect(w.markers).toEqual([
      { at: 0, beat: 0 },
      { at: 1, beat: 2 },
    ]);
    expect(addWarpMarker(w, 1.005)).toBeNull();
    // Kept past its neighbor no further than a 32nd of a beat.
    expect(moveWarpMarker(w, 1, -5).markers[1]!.beat).toBeCloseTo(1 / 32);
    w = moveWarpMarker(w, 1, 2.5);
    expect(audioBeat(w, 0.5)).toBeCloseTo(1.25);
    expect(removeWarpMarker(w, 0).markers).toEqual([{ at: 1, beat: 2.5 }]);
    expect(removeWarpMarker(steadyWarp(120), 0).markers.length).toBe(1);
    // A typed tempo: a steady grid from the first marker.
    expect(setWarpTempo(w, 90)).toEqual({ on: true, bpm: 90, markers: [{ at: 0, beat: 0 }] });
  });

  it('shows transpose in semitones and cents', () => {
    expect(pitchLabel(3)).toBe('+3 st');
    expect(pitchLabel(-1.25)).toBe('−1 st 25 ct');
    expect(pitchLabel(0.15)).toBe('+15 ct');
    expect(splitPitch(-1.25)).toEqual({ st: -1, ct: -25 });
  });
});

describe('warped clips on the song', () => {
  const { t } = tempoSong();
  const warped = (over: Partial<AudioClip> = {}) => clip({ warp: steadyWarp(120, 0), ...over });

  it('plays its beats on the song’s beats, through a tempo change', () => {
    const c = warped();
    // 8 s at 120 BPM is 16 beats: 2 bars at 128 and 2 at 100.
    expect(clipEnd(t, c)).toBeCloseTo((8 * 60) / 128 + (8 * 60) / 100, 6);
    // Beat 10 of the audio (5 s in) is the song's beat 10: the 2nd beat of bar 3, at 100 BPM.
    expect(audioToSong(t, c, 5)).toBeCloseTo((8 * 60) / 128 + (2 * 60) / 100, 6);
    expect(songToAudio(t, c, audioToSong(t, c, 6.3))).toBeCloseTo(6.3, 9);
    // Unwarped it plays at its own speed.
    expect(clipEnd(t, clip())).toBe(8);
  });

  it('lines its first downbeat up with the nearest bar when warping starts', () => {
    // The downbeat 0.3 s into the audio; the clip starts 0.2 s into bar 2.
    const c = warpOn(t, clip({ bar: 1, offset: 0.2 }), steadyWarp(120, 0.3));
    expect(clipZero(t, c as AudioClip & { warp: NonNullable<AudioClip['warp']> })).toBeCloseTo(4);
    expect(audioToSong(t, c, 0.3)).toBeCloseTo((4 * 60) / 128, 6);
    // Its pickup (before the downbeat) still plays, before the bar.
    expect(clipStart(t, c)).toBeCloseTo((4 * 60) / 128 - (0.6 * 60) / 128, 6);
    // At the song's start, the pickup is trimmed off.
    const first = warpOn(t, clip({ bar: 0, offset: 0 }), steadyWarp(120, 0.3));
    expect(first.in).toBeCloseTo(0.3);
    expect(clipStart(t, first)).toBeCloseTo(0, 6);
  });

  it('keeps its audio on the song’s beats when trimmed, split, given a marker or a new tempo', () => {
    const c = warped({ bar: 1 });
    const at5 = audioToSong(t, c, 5);
    const a = trimStart(t, c, audioToSong(t, c, 2));
    expect(a.in).toBeCloseTo(2);
    expect(audioToSong(t, a, 5)).toBeCloseTo(at5, 6);
    const b = trimEnd(t, c, audioToSong(t, c, 6), 8);
    expect(b.length).toBeCloseTo(6);
    const parts = splitClip(t, c, audioToSong(t, c, 3))!;
    expect(parts[0].length).toBeCloseTo(3);
    expect(parts[1].in).toBeCloseTo(3);
    expect(audioToSong(t, parts[1], 5)).toBeCloseTo(at5, 6);
    // A marker dragged: the audio on it moves, the beat-0 pin stays.
    const m = rewarp(t, c, (w) => moveWarpMarker(addWarpMarker(w, 4)!, 1, 8.5));
    expect(audioToSong(t, m, 4)).toBeCloseTo(audioToSong(t, c, 4.25), 6);
    expect(audioToSong(t, m, 0)).toBeCloseTo(audioToSong(t, c, 0), 6);
    // The only marker dragged: the whole clip moves with it.
    const moved = rewarp(t, c, (w) => moveWarpMarker(w, 0, -1));
    expect(audioToSong(t, moved, 0.5)).toBeCloseTo(audioToSong(t, c, 0), 6);
    // Full length again.
    expect(fullLength(t, a, 8).in).toBe(0);
    expect(audioToSong(t, fullLength(t, a, 8), 5)).toBeCloseTo(at5, 6);
  });

  it('shares its stretched audio when moved within one tempo, and makes it anew across a tempo change', () => {
    const style = blankStyle('Steady');
    style.tempo = 124;
    style.sections = { mainA: { bars: 8, notes: {} } };
    style.song = [{ id: 'p', section: 'mainA', bars: 8, chords: Array(8).fill('') }];
    const steady = songTime(style, style.song);
    expect(clipRender(steady, warped())!.key).toBe(clipRender(steady, warped({ bar: 3 }))!.key);
    expect(clipRender(t, warped())!.key).not.toBe(clipRender(t, warped({ bar: 1 }))!.key);
    expect(clipRender(t, clip())).toBeNull();
    expect(clipRender(t, clip({ pitch: 2 }))!.warp).toBeNull();
  });

  it('follows the song’s tempo and tempo change in the stretched audio (every hit within 2 ms)', () => {
    const audio = hits(
      Array.from({ length: 16 }, (_, k) => k * 0.5),
      8,
    );
    const c = warped();
    for (const mode of ['beats', 'complex'] as const) {
      const r = clipRender(t, { ...c, stretch: mode })!;
      const { points, length } = renderTimeline(r, 8);
      const y = stretchAudio({ channels: [audio], rate: RATE, points, length, pitch: 0, mode })[0]!;
      expect(Math.abs(y.length / RATE - clipEnd(t, c))).toBeLessThan(1 / RATE);
      for (let k = 0; k < 16; k++) {
        const want = audioToSong(t, c, k * 0.5);
        expect(Math.abs(hitStart(y, want) - want)).toBeLessThan(0.002);
      }
    }
  });

  it('plays from the right place in the stretched audio', () => {
    const style = tempoSong().style;
    const c = warped({ bar: 1, in: 1, length: 6 });
    style.audioTracks = [{ ...makeAudioTrack([]), id: 'a', clips: [c] }];
    const [p] = clipPlays(style, t, 0);
    // The stretched audio starts where the clip's audio starts in the song.
    expect(p!.at).toBeCloseTo(clipStart(t, c));
    expect(p!.from).toBeCloseTo(clipStart(t, c) - audioToSong(t, c, 0));
    expect(p!.length).toBeCloseTo(clipEnd(t, c) - clipStart(t, c));
  });

  it('keeps warp, transpose and mode in a stored song, and drops a broken warp', () => {
    const [tr] = repairAudioTracks([
      {
        id: 'a',
        clips: [
          { ...warped(), pitch: 3.456, stretch: 'beats' },
          { ...clip({ id: 'c2' }), warp: { on: true, bpm: 'x', markers: [] }, pitch: 99, stretch: 'nope' },
        ],
      },
    ])!;
    expect(tr!.clips[0]).toMatchObject({ warp: steadyWarp(120, 0), pitch: 3.46, stretch: 'beats' });
    expect(tr!.clips[1]!.warp).toBeUndefined();
    expect(tr!.clips[1]!.pitch).toBe(24);
    expect(tr!.clips[1]!.stretch).toBeUndefined();
    expect(isWarped(tr!.clips[0]!)).toBe(true);
  });
});

describe('reading a clip’s tempo', () => {
  it('gives a loop cut to whole bars its exact tempo, its downbeat at the start', async () => {
    const x = drumLoop(124, 4).subarray(0, Math.round(((4 * 4 * 60) / 124) * 22050));
    const r = (await readClipTempo(x, 22050))!;
    expect(r.bpm).toBe(124);
    expect(r.downbeat).toBeLessThan(0.02);
    expect(r.markers.length).toBe(1);
    expect(loopTempo(7.742, 124)).toBe(124);
    expect(loopTempo(5, 120)).toBeNull();
  });

  it('finds the tempo and first downbeat of a recording that starts late', async () => {
    const x = drumLoop(126, 6, 0.4);
    const r = (await readClipTempo(x, 22050))!;
    expect(Math.abs(r.bpm - 126)).toBeLessThan(0.6);
    expect(Math.abs(r.downbeat - 0.4)).toBeLessThan(0.03);
  });

  it('puts a marker on each bar of playing that drifts, each on its bar', async () => {
    // 12 bars slowing by 6% across.
    const x = drumLoop(110, 12, 0, 22050, 0.06);
    const r = (await readClipTempo(x, 22050))!;
    expect(r.markers.length).toBeGreaterThan(6);
    const w = warpFromReading(r);
    // Every true beat lands within 25 ms of a whole beat of the warp.
    const beat = 60 / 110;
    let t = 0;
    let worst = 0;
    for (let b = 0; b < 48; b++) {
      const at = audioBeat(w, t);
      worst = Math.max(worst, Math.abs(at - Math.round(at)) * beat);
      t += beat * (1 + (0.06 * 2 * b) / 48);
    }
    expect(worst).toBeLessThan(0.025);
  });
});

/** An AudioBuffer for jsdom. */
class FakeAudioBuffer extends FakeBuffer {
  constructor(o: { numberOfChannels: number; length: number; sampleRate: number }) {
    super(o.numberOfChannels, o.length, o.sampleRate);
  }
}

describe('warped clips in the exports', () => {
  beforeEach(() => {
    vi.stubGlobal('AudioBuffer', FakeAudioBuffer);
    setAudioStore(memoryAudioStore());
    const b = new FakeBuffer(1, 4 * 48000, 48000);
    b.getChannelData(0).set(hits([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], 4, 48000));
    keepLoaded('au-loop', b as unknown as AudioBuffer);
  });
  afterEach(() => {
    setAudioStore(null);
    forgetAudio('au-loop');
    forgetRenders();
    vi.unstubAllGlobals();
  });

  it('draws a warped, transposed clip from its stretched audio, at the song’s tempo', async () => {
    const { style, song, t } = tempoSong();
    const c = clip({ length: 4, warp: steadyWarp(120, 0), pitch: -2, stretch: 'beats' });
    style.audioTracks = [{ ...makeAudioTrack([]), id: 'a', clips: [c] }];
    const audio = (await loadSongAudio(style, song))!;
    const [p] = clipPlays(style, t, 0);
    const buf = audio.buffers.get(bufferKey(p!))!;
    // 8 beats at 128 BPM.
    expect(buf.duration).toBeCloseTo((8 * 60) / 128, 3);
    expect(audio.end).toBeCloseTo((8 * 60) / 128, 6);
    const y = buf.getChannelData(0);
    for (let k = 0; k < 8; k++) {
      const want = (k * 60) / 128;
      expect(Math.abs(hitStart(y, want, 48000) - want)).toBeLessThan(0.002);
    }
  });
});

describe('takes and warping', () => {
  it('lets a new take play as recorded (an earlier take’s warp is not its own)', async () => {
    const { addTake, chooseTake } = await import('./audioTracks');
    const c = clip({ warp: steadyWarp(120, 0), takes: ['au-loop', 'au-2'] });
    expect(addTake(c, 'au-3', 4).warp).toBeUndefined();
    expect(chooseTake(c, 'au-2', 8).warp).toBeUndefined();
    expect(chooseTake(c, 'au-loop', 8).warp).toEqual(c.warp);
  });
});
