// Layered drum keys (app/layers.ts): kept in project files, played in a
// section, the song, the pads and sound files, and the main sound only for
// the keyboard.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KeyLayer, Style, Track } from '../model';
import { trackVoices } from '../model';
import { cleanLayer, hasLayers, keyHits, layersOf, MAX_LAYERS, playKey, withLayers } from './layers';
import { readProject, repairStyle, writeProject } from '../formats/project';
import { Transport } from '../play/transport';
import type { NoteExtra, SoundEngine } from '../audio/types';
import { keyboardFileNotes, playNotes, sectionNotes } from './files';

const CLAP: KeyLayer = { voice: 's-kit-808', pitch: 39, level: 0.6, tune: -2, delay: 12 };
const KICK: KeyLayer = { voice: 's-kit-edm', pitch: 36, level: 1, tune: 0, delay: 0 };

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

function testStyle(keyLayers?: Track['keyLayers']): Style {
  return {
    v: 1,
    id: 's1',
    name: 'Layers',
    tempo: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [drums(keyLayers ? { keyLayers } : {})],
    sections: {
      mainA: {
        bars: 1,
        notes: {
          d: [
            { id: 'k', pitch: 36, start: 0, length: 120, velocity: 100 },
            { id: 's', pitch: 38, start: 480, length: 120, velocity: 100 },
          ],
        },
      },
    },
    keyboard: 'psr-sx720',
    notes: '',
    created: 0,
    updated: 0,
  };
}

/** An engine that keeps what it was asked to play. */
function recorder() {
  const played: { voice: string; pitch: number; velocity: number; when: number; extra?: NoteExtra; stop?: number }[] = [];
  const engine = {
    noteOn: (_t: string, voice: string, pitch: number, velocity: number, when: number, _tone: unknown, extra?: NoteExtra) => {
      const p: (typeof played)[number] = { voice, pitch, velocity, when, extra };
      played.push(p);
      return { stop: (at: number) => (p.stop ??= at) };
    },
    play: (_t: string, voice: string, pitch: number, velocity: number, when: number, dur: number, _tone: unknown, extra?: NoteExtra) =>
      played.push({ voice, pitch, velocity, when, extra, stop: when + dur }),
    mix() {},
    silence() {},
    preload() {},
    ready: async () => {},
  } as unknown as SoundEngine;
  return { engine, played };
}

describe('a layered key', () => {
  it('plays its main sound, then each layer at its level, tuning and delay', () => {
    const t = drums({ keyLayers: { 38: [CLAP] } });
    expect(keyHits(t, 38)).toEqual([
      { voice: 's-kit-standard', pitch: 38, gain: 1, cents: 0, delay: 0, layer: false },
      { voice: 's-kit-808', pitch: 39, gain: 0.6, cents: -200, delay: 0.012, layer: true },
    ]);
    expect(keyHits(t, 36)).toHaveLength(1);
    // Only on drums.
    expect(keyHits({ ...t, follow: 'bass' }, 38)).toHaveLength(1);
    expect(hasLayers(t)).toBe(true);
    expect(hasLayers(drums())).toBe(false);
  });

  it('keeps at most two layers with their values in range, and drops an empty key', () => {
    const t = drums();
    const map = withLayers(t, 36, [KICK, CLAP, KICK])!;
    expect(map[36]).toHaveLength(MAX_LAYERS);
    expect(withLayers({ keyLayers: map }, 36, [])).toBeUndefined();
    expect(cleanLayer({ voice: 'v', pitch: 300, level: 4, tune: -99, delay: 1000 })).toEqual({ voice: 'v', pitch: 127, level: 1, tune: -24, delay: 100 });
    expect(cleanLayer({ voice: 'v', pitch: 36, level: 0.333, tune: 1.26, delay: 7.6 })).toEqual({ voice: 'v', pitch: 36, level: 0.33, tune: 1.3, delay: 8 });
    expect(layersOf(drums({ keyLayers: { 36: [KICK, CLAP, KICK] } }), 36)).toHaveLength(2);
  });

  it('loads the layers’ sounds before playing', () => {
    expect(trackVoices([drums({ keyLayers: { 38: [CLAP], 36: [KICK] } })]).sort()).toEqual(['s-kit-808', 's-kit-edm', 's-kit-standard']);
  });

  it('starts every layer through the engine and stops them together, each as late as it began', () => {
    const { engine, played } = recorder();
    const h = playKey(engine, drums({ keyLayers: { 38: [CLAP] } }), 38, 100, 2);
    expect(played.map((p) => [p.voice, p.when])).toEqual([
      ['s-kit-standard', 2],
      ['s-kit-808', 2.012],
    ]);
    expect(played[1]!.extra).toEqual({ gain: 0.6, cents: -200, layer: true });
    h.stop(3);
    expect(played.map((p) => p.stop)).toEqual([3, 3.012]);
  });

  it('keeps layers through the project file, and drops bad ones', () => {
    const s = testStyle({ 38: [CLAP] });
    expect(readProject(writeProject(s))!.tracks[0]!.keyLayers).toEqual({ 38: [CLAP] });
    const raw = JSON.parse(JSON.stringify(s)) as { tracks: Record<string, unknown>[] };
    raw.tracks[0]!.keyLayers = {
      36: [{ voice: 's-grand', pitch: 60, level: 1, tune: 0, delay: 0 }, { voice: 'kit-trap', pitch: 36, level: 9, tune: 50, delay: -3 }, 'x'],
      38: 'clap',
      500: [CLAP],
    };
    expect(repairStyle(raw)!.tracks[0]!.keyLayers).toEqual({ 36: [{ voice: 's-kit-trap', pitch: 36, level: 1, tune: 24, delay: 0 }] });
    expect(repairStyle(testStyle())!.tracks[0]!.keyLayers).toBeUndefined();
  });

  it('plays in sound files, and tells that the keyboard plays the main sound', () => {
    const s = testStyle({ 38: [CLAP, KICK] });
    const { engine, played } = recorder();
    playNotes(engine, s, sectionNotes(s, ['mainA']).notes, 0.05);
    expect(played.map((p) => p.voice)).toEqual(['s-kit-standard', 's-kit-standard', 's-kit-808', 's-kit-edm']);
    expect(keyboardFileNotes(s)).toEqual(['Layered drum keys play their main sound.']);
  });
});

describe('layered keys while playing', () => {
  afterEach(() => vi.useRealTimers());

  function rig(style: Style) {
    vi.useFakeTimers();
    const t = new Transport();
    const { engine, played } = recorder();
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
    return { t, played, run };
  }

  it('plays them in a section and in the song', async () => {
    const s = testStyle({ 36: [KICK] });
    const a = rig(s);
    await a.t.play('mainA');
    a.run(2.9);
    a.t.stop();
    expect(a.played.map((p) => p.voice)).toEqual(['s-kit-standard', 's-kit-edm', 's-kit-standard']);
    s.song = [{ id: 'p', section: 'mainA', bars: 1, chords: ['C'] }];
    const b = rig(s);
    await b.t.playSong();
    b.run(3.5);
    b.t.stop();
    expect(b.played.map((p) => p.voice)).toEqual(['s-kit-standard', 's-kit-edm', 's-kit-standard']);
  });

  it('plays them on the pads and keys', async () => {
    const s = testStyle({ 38: [CLAP] });
    const { t, played } = rig(s);
    await t.hit(s.tracks[0]!, 38, 110);
    await t.keyDown(s.tracks[0]!, 38, 90);
    expect(played.map((p) => p.voice)).toEqual(['s-kit-standard', 's-kit-808', 's-kit-standard', 's-kit-808']);
  });
});
