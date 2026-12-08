// A drum key's own sound (Track.keySounds): kept by the project file,
// honored by every way a style is played (sections, the song, the keys and
// pads, the WAV render) and loaded before playing.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Style, Track } from '../model';
import { soundAt, trackVoices } from '../model';
import { readProject, repairStyle, writeProject } from '../formats/project';
import { Transport } from '../play/transport';
import type { SoundEngine } from '../audio/types';
import type { KeyTone } from '../audio/drumParams';
import { playNotes } from './files';
import { copyChannel, initializeStyle } from './creator';

const drums = (extra: Partial<Track> = {}): Track => ({
  id: 'd',
  part: 'rhythm1',
  name: 'Drums',
  voice: 's-kit-standard',
  follow: 'fixed',
  volume: 1,
  pan: 0,
  reverb: 0,
  mute: false,
  solo: false,
  ...extra,
});

function testStyle(keySounds?: Track['keySounds']): Style {
  return {
    v: 1,
    id: 's1',
    name: 'Key sounds',
    tempo: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [
      drums(keySounds ? { keySounds } : {}),
      { id: 'b', part: 'bass', name: 'Bass', voice: 's-bass-finger', follow: 'bass', volume: 1, pan: 0, reverb: 0, mute: false, solo: false },
    ],
    sections: {
      mainA: {
        bars: 1,
        notes: {
          d: [
            { id: 'k', pitch: 36, start: 0, length: 120, velocity: 100 },
            { id: 's', pitch: 38, start: 480, length: 120, velocity: 100 },
            { id: 'c', pitch: 39, start: 960, length: 120, velocity: 90 },
          ],
          b: [{ id: 'b1', pitch: 36, start: 0, length: 480, velocity: 90 }],
        },
      },
    },
    keyboard: 'psr-sx720',
    notes: '',
    created: 0,
    updated: 0,
  };
}

const MAP = { 36: { voice: 's-kit-808', pitch: 36 }, 39: { voice: 's-kit-edm', pitch: 100 } };

describe('soundAt and trackVoices', () => {
  it('gives a mapped key its own sound and every other key the kit', () => {
    const t = drums({ keySounds: MAP });
    expect(soundAt(t, 36)).toEqual({ voice: 's-kit-808', pitch: 36 });
    expect(soundAt(t, 39)).toEqual({ voice: 's-kit-edm', pitch: 100 });
    expect(soundAt(t, 38)).toEqual({ voice: 's-kit-standard', pitch: 38 });
  });

  it('leaves parts that follow the chord alone', () => {
    const t = drums({ follow: 'melody', keySounds: MAP });
    expect(soundAt(t, 36)).toEqual({ voice: 's-kit-standard', pitch: 36 });
  });

  it('lists every sound to load once', () => {
    expect(trackVoices(testStyle(MAP).tracks).sort()).toEqual(['s-bass-finger', 's-kit-808', 's-kit-edm', 's-kit-standard']);
    expect(trackVoices(testStyle().tracks).sort()).toEqual(['s-bass-finger', 's-kit-standard']);
  });
});

describe('repairing key sounds', () => {
  it('keeps them through the project file', () => {
    const s = testStyle(MAP);
    expect(readProject(writeProject(s))!.tracks[0]!.keySounds).toEqual(MAP);
  });

  it('opens styles made before key sounds as they were', () => {
    const r = repairStyle(testStyle())!;
    expect(r.tracks[0]!.keySounds).toBeUndefined();
    expect('keySounds' in r.tracks[0]!).toBe(false);
  });

  it('keeps valid keys and drops the rest', () => {
    const raw = JSON.parse(JSON.stringify(testStyle())) as Record<string, unknown>;
    (raw.tracks as Record<string, unknown>[])[0]!.keySounds = {
      36: { voice: 's-kit-808', pitch: 36 },
      // A kit of an earlier version: the kit that took its place.
      38: { voice: 'kit-trap', pitch: 40 },
      // Not a drum kit, not a sound, no pitch, out of range, not an object.
      39: { voice: 's-grand', pitch: 60 },
      40: { voice: 'no-such-kit', pitch: 40 },
      41: { voice: 's-kit-edm' },
      42: { voice: 's-kit-edm', pitch: 200 },
      43: { voice: 's-kit-edm', pitch: 42.5 },
      44: 's-kit-edm',
      200: { voice: 's-kit-edm', pitch: 36 },
      abc: { voice: 's-kit-edm', pitch: 36 },
      __proto__: { voice: 's-kit-edm', pitch: 36 },
    };
    expect(repairStyle(raw)!.tracks[0]!.keySounds).toEqual({ 36: { voice: 's-kit-808', pitch: 36 }, 38: { voice: 's-kit-trap', pitch: 40 } });
  });

  it('drops an empty map, a map that is not an object, and maps on parts that are not drums', () => {
    const raw = JSON.parse(JSON.stringify(testStyle())) as Record<string, unknown>;
    const tracks = raw.tracks as Record<string, unknown>[];
    tracks[0]!.keySounds = { 39: { voice: 's-grand', pitch: 60 } };
    tracks[1]!.keySounds = { 36: { voice: 's-kit-808', pitch: 36 } };
    let r = repairStyle(raw)!;
    expect(r.tracks[0]!.keySounds).toBeUndefined();
    expect(r.tracks[1]!.keySounds).toBeUndefined();
    tracks[0]!.keySounds = [{ voice: 's-kit-808', pitch: 36 }];
    r = repairStyle(raw)!;
    expect(r.tracks[0]!.keySounds).toBeUndefined();
  });

  it('go with the channel on Assembly and stay on Initialize Style', () => {
    const src = testStyle(MAP);
    const to = copyChannel(testStyle(), 'mainA', 'd', src, 'mainA', 'd');
    expect(to.tracks[0]!.keySounds).toEqual(MAP);
    expect(initializeStyle(src).tracks[0]!.keySounds).toEqual(MAP);
  });
});

describe('playing key sounds', () => {
  afterEach(() => vi.useRealTimers());

  function rig(style: Style) {
    vi.useFakeTimers();
    const t = new Transport();
    const played: { track: string; voice: string; pitch: number; velocity: number; gain?: number }[] = [];
    const loaded: string[][] = [];
    const engine = {
      noteOn: (track: string, voice: string, pitch: number, velocity: number) => {
        played.push({ track, voice, pitch, velocity });
        return { stop() {} };
      },
      play: (track: string, voice: string, pitch: number, velocity: number, _when: number, _len: number, tone?: KeyTone) => {
        played.push({ track, voice, pitch, velocity, ...(tone ? { gain: tone.gain } : {}) });
      },
      mix() {},
      silence() {},
      preload: (ids: string[]) => loaded.push([...ids]),
      ready: async (ids: string[]) => {
        loaded.push([...ids]);
      },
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
    return { t, played, loaded, run };
  }

  const drumHits = (played: { track: string; voice: string; pitch: number }[]) => played.filter((p) => p.track === 'd').map((p) => [p.voice, p.pitch]);

  it('plays each key with its own sound in a section, and loads those sounds first', async () => {
    const { t, played, loaded, run } = rig(testStyle(MAP));
    expect(loaded[0]).toEqual(expect.arrayContaining(['s-kit-standard', 's-kit-808', 's-kit-edm']));
    await t.play('mainA');
    expect(loaded.at(-1)).toEqual(expect.arrayContaining(['s-kit-808', 's-kit-edm']));
    run(2.9);
    t.stop();
    expect(drumHits(played)).toEqual([
      ['s-kit-808', 36],
      ['s-kit-standard', 38],
      ['s-kit-edm', 100],
    ]);
    // The bass is not a drum part: its key 36 is its own note.
    expect(played.find((p) => p.track === 'b')).toMatchObject({ voice: 's-bass-finger', pitch: 36 });
  });

  it('plays them in the song', async () => {
    const s = testStyle(MAP);
    s.song = [{ id: 'p', section: 'mainA', bars: 1, chords: ['Am'] }];
    const { t, played, loaded, run } = rig(s);
    await t.playSong();
    expect(loaded.at(-1)).toEqual(expect.arrayContaining(['s-kit-808', 's-kit-edm']));
    run(3.5);
    expect(drumHits(played)).toEqual([
      ['s-kit-808', 36],
      ['s-kit-standard', 38],
      ['s-kit-edm', 100],
    ]);
  });

  it('plays them on the keys and pads, with the key level of the key played', async () => {
    const s = testStyle(MAP);
    s.tracks[0]!.drumLevel = { 39: 64 };
    const { t, played } = rig(s);
    const track = s.tracks[0]!;
    await t.hit(track, 39, 127);
    await t.keyDown(track, 36, 100);
    t.keyUp(track, 36);
    await t.hit(track, 42, 100);
    // The level is a volume (the Drum Setup's gain), as on the keyboard: the velocity stays.
    expect(played.map((p) => [p.voice, p.pitch, p.velocity])).toEqual([
      ['s-kit-edm', 100, 127],
      ['s-kit-808', 36, 100],
      ['s-kit-standard', 42, 100],
    ]);
    expect(played[0]!.gain).toBeCloseTo((64 / 127) ** 2);
  });
});

describe('rendering key sounds', () => {
  it('draws each key with its own sound', () => {
    const s = testStyle(MAP);
    const played: [string, string, number][] = [];
    const engine = {
      play: (track: string, voice: string, pitch: number) => played.push([track, voice, pitch]),
      mix() {},
    } as unknown as SoundEngine;
    playNotes(
      engine,
      s,
      [
        { track: 'd', pitch: 36, velocity: 100, start: 0, length: 120 },
        { track: 'd', pitch: 38, velocity: 100, start: 480, length: 120 },
        { track: 'd', pitch: 39, velocity: 100, start: 960, length: 120 },
        { track: 'b', pitch: 36, velocity: 100, start: 0, length: 480 },
      ],
      0.05,
    );
    expect(played).toEqual([
      ['d', 's-kit-808', 36],
      ['d', 's-kit-standard', 38],
      ['d', 's-kit-edm', 100],
      ['b', 's-bass-finger', 36],
    ]);
  });

  it('leaves out muted parts', () => {
    const s = testStyle(MAP);
    s.tracks[0]!.mute = true;
    const played: string[] = [];
    const engine = { play: (track: string) => played.push(track), mix() {} } as unknown as SoundEngine;
    playNotes(engine, s, [{ track: 'd', pitch: 36, velocity: 100, start: 0, length: 120 }], 0);
    expect(played).toEqual([]);
  });
});
