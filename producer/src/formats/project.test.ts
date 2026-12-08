import { describe, expect, it } from 'vitest';
import type { Style } from '../model';
import { readProject, repairStyle, writeProject } from './project';

function goodStyle(): Style {
  return {
    v: 1,
    id: 'style-1',
    name: 'Night Drive',
    tempo: 104,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [
      { id: 't1', part: 'rhythm1', name: 'Drums', voice: 'kit-standard', follow: 'fixed', volume: 0.9, pan: 0, reverb: 0.1, mute: false, solo: false },
      { id: 't2', part: 'bass', name: 'Bass', voice: 'finger-bass', follow: 'bass', volume: 0.7, pan: -0.2, reverb: 0, mute: true, solo: false },
    ],
    sections: {
      mainA: {
        bars: 2,
        notes: {
          t1: [{ id: 'n1', pitch: 36, start: 0, length: 120, velocity: 100 }],
          t2: [{ id: 'n2', pitch: 40, start: 480, length: 240, velocity: 90 }],
        },
      },
    },
    keyboard: 'psr-sx720',
    notes: 'For the Friday set',
    created: 1_700_000_000_000,
    updated: 1_700_000_100_000,
  };
}

describe('project files', () => {
  it('round-trips a good style unchanged', () => {
    const bytes = writeProject(goodStyle());
    const json = JSON.parse(new TextDecoder().decode(bytes));
    expect(json.app).toBe('lumora-producer');
    expect(json.v).toBe(1);
    expect(readProject(bytes)).toEqual(goodStyle());
    expect(readProject(new TextDecoder().decode(bytes))).toEqual(goodStyle());
  });

  it('accepts a byte-order mark and a bare style', () => {
    expect(readProject('﻿' + JSON.stringify({ app: 'lumora-producer', v: 1, style: goodStyle() }))?.name).toBe('Night Drive');
    expect(readProject(JSON.stringify(goodStyle()))?.name).toBe('Night Drive');
  });

  it('returns null for things that are not projects', () => {
    for (const bad of ['', 'not json', '{', 'null', '42', '"text"', '[1,2]', '{"app":"other"}', '{"style": 5}']) expect(readProject(bad)).toBeNull();
    expect(readProject(Uint8Array.from([0xff, 0xfe, 0x00]))).toBeNull();
  });

  it('fills in a near-empty style', () => {
    const s = readProject('{"style": {}}');
    expect(s).toMatchObject({
      v: 1,
      name: 'Untitled style',
      tempo: 120,
      beatsPerBar: 4,
      beatUnit: 4,
      source: { root: 0, type: 'maj7' },
      tracks: [],
      sections: {},
      keyboard: 'psr-sx720',
      notes: '',
    });
    expect(typeof s?.id).toBe('string');
    expect(s?.id.length).toBeGreaterThan(0);
  });
});

describe('repairStyle', () => {
  it('returns null for non-objects', () => {
    for (const x of [null, undefined, 1, 'x', [], true]) expect(repairStyle(x)).toBeNull();
  });

  it('clamps numbers and drops what it cannot use', () => {
    const s = repairStyle({
      id: 7,
      name: 12,
      tempo: 9999,
      beatsPerBar: -3,
      beatUnit: 5,
      source: { root: -1, type: 'weird', bass: 14 },
      keyboard: 'casio',
      created: 'yesterday',
      tracks: [
        { id: 't1', part: 'rhythm1', volume: 3, pan: -9, reverb: NaN, follow: 'sideways', mute: 'yes' },
        { id: 't1', part: 'bass' }, // duplicate id: gets a new one
        { id: 'tx', part: 'vocals' }, // unknown part
        'nonsense',
        null,
      ],
      sections: {
        mainA: {
          bars: 1000,
          notes: {
            t1: [
              { id: 'a', pitch: 200, velocity: 0, start: -50, length: 0 },
              { id: 'a', pitch: -4, velocity: 500, start: 10.4, length: 1e12 },
              { pitch: 'x', start: 0 },
              { pitch: 60 }, // no start: dropped
              { pitch: 60, start: 1e15 }, // past the end: dropped
              null,
            ],
            ghost: [{ pitch: 60, start: 0 }],
          },
        },
        verse: { bars: 2, notes: {} },
        introA: 'broken',
        fillA: { notes: 'nope' },
      },
    });
    expect(s).not.toBeNull();
    if (!s) return;
    expect(s.name).toBe('Untitled style');
    expect(typeof s.id).toBe('string');
    expect(s.tempo).toBe(400);
    expect(s.beatsPerBar).toBe(1);
    expect(s.beatUnit).toBe(4);
    expect(s.source).toEqual({ root: 11, type: 'maj7', bass: 2 });
    expect(s.keyboard).toBe('psr-sx720');
    expect(s.tracks.map((t) => t.part)).toEqual(['rhythm1', 'bass']);
    expect(s.tracks[0]).toMatchObject({ id: 't1', name: 'Rhythm 1', follow: 'fixed', volume: 1, pan: -1, reverb: 0.2, mute: false });
    expect(s.tracks[1]?.id).not.toBe('t1');
    expect(s.tracks[1]?.follow).toBe('bass');
    expect(Object.keys(s.sections)).toEqual(['mainA', 'fillA']);
    const main = s.sections.mainA;
    expect(main?.bars).toBe(255);
    const notes = main?.notes.t1 ?? [];
    expect(notes.map((n) => [n.pitch, n.start, n.length, n.velocity])).toEqual([
      [127, 0, 1, 1],
      [0, 10, 255 * 480, 127], // 1/4 time: a bar is 480 ticks
    ]);
    expect(new Set(notes.map((n) => n.id)).size).toBe(2);
    expect(main?.notes[s.tracks[1]?.id ?? '']).toEqual([]);
    expect(Object.keys(main?.notes ?? {})).not.toContain('ghost');
    expect(s.sections.fillA).toEqual({ bars: 4, notes: { t1: [], [s.tracks[1]?.id ?? '']: [] } });
  });

  it('drops notes past the end of a shortened section', () => {
    const s = repairStyle({
      beatsPerBar: 3,
      beatUnit: 4,
      tracks: [{ id: 'a', part: 'pad' }],
      sections: {
        mainB: {
          bars: 1,
          notes: {
            a: [
              { pitch: 60, start: 1439, length: 10, velocity: 64 },
              { pitch: 60, start: 1440, length: 10, velocity: 64 },
            ],
          },
        },
      },
    });
    expect(s?.sections.mainB?.notes.a?.map((n) => n.start)).toEqual([1439]);
  });

  it('is not fooled by prototype keys', () => {
    const raw = JSON.parse(
      '{"tracks":[{"id":"__proto__","part":"bass"}],"sections":{"__proto__":{"bars":2},"mainA":{"bars":1,"notes":{"__proto__":[{"pitch":1,"start":0}]}}},"keyboard":"toString"}',
    );
    const s = repairStyle(raw);
    expect(s?.tracks[0]?.id).not.toBe('__proto__');
    expect(s?.keyboard).toBe('psr-sx720');
    expect(Object.keys(s?.sections ?? {})).toEqual(['mainA']);
    expect(Object.getPrototypeOf(s?.sections.mainA?.notes)).toBe(Object.prototype);
    expect(s?.sections.mainA?.notes[s.tracks[0]?.id ?? '']).toEqual([]);
  });

  it('copes with a huge, deeply wrong file without throwing', () => {
    const notes = Array.from({ length: 20000 }, (_, i) => ({ id: `n${i % 7}`, pitch: i, start: i * 3, length: -i, velocity: i }));
    const s = repairStyle({ tracks: [{ id: 'x', part: 'phrase2' }], sections: { endingC: { bars: 4, notes: { x: notes } } } });
    const kept = s?.sections.endingC?.notes.x ?? [];
    expect(kept.length).toBe(Math.ceil((4 * 1920) / 3));
    expect(kept.every((n) => n.pitch <= 127 && n.velocity >= 1 && n.velocity <= 127 && n.length >= 1)).toBe(true);
    expect(new Set(kept.map((n) => n.id)).size).toBe(kept.length);
  });
});
