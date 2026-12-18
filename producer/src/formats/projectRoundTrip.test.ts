// A style using every feature of the last builds (players, build-up
// automation, glide, layered keys, clips, jam tracks, warped and tuned audio,
// Multi Pads, mixer and mastering, groove, scale lock, arpeggiator) comes
// back from a project file exactly as it was saved.

import { describe, expect, it } from 'vitest';
import { readProject, writeProject } from './project';
import { BUILT_IN_TEMPLATES, styleFromBuiltIn } from '../app/templates';
import { newPlayer, setPlayer } from '../app/players';
import { defaultBuildUp, makeBuildUp } from '../app/buildup';
import { planArrangement } from '../app/arrangeTemplates';
import { padFromPart, padsOf, setPad } from '../app/multiPad';
import { makeSongTrack } from '../app/songTracks';
import { defaultTune } from '../app/tune';
import { steadyWarp } from '../app/warp';
import { DEFAULT_ARP } from '../theory/arp';
import { GROOVE_PRESETS } from '../theory/groove';
import { DEFAULT_SCALE_LOCK } from '../theory/scales';
import { MASTER_PRESETS, TRACK_PRESETS } from '../audio/mixFx';
import type { Style } from '../model';

function everything(): Style {
  let s = styleFromBuiltIn(BUILT_IN_TEMPLATES[0]!);
  const bass = s.tracks.find((t) => t.part === 'bass')!;
  const drums = s.tracks.find((t) => t.part === 'rhythm1')!;
  const pad = s.tracks.find((t) => t.part === 'pad')!;
  s = setPlayer(s, 'mainA', bass.id, newPlayer('bass', 'bass', 'house'));
  s = makeBuildUp(s, defaultBuildUp(s, 'mainB'));
  const plan = planArrangement(s, 'house', { tempo: false, buildUps: true, chords: true });
  if (plan) s = plan.style;
  s = {
    ...s,
    groove: GROOVE_PRESETS[2]!.groove,
    scale: { ...DEFAULT_SCALE_LOCK, snap: true },
    mixer: { delay: { time: '1/8', feedback: 0.3, lowCut: 200, highCut: 8000, pingPong: true }, master: structuredClone(MASTER_PRESETS[0]!.master) },
    tracks: s.tracks.map((t) =>
      t.id === bass.id
        ? { ...t, glide: { on: true, time: 120 }, arp: { ...DEFAULT_ARP, on: true }, fx: structuredClone(TRACK_PRESETS[0]!.fx) }
        : t.id === drums.id
          ? { ...t, keyLayers: { 36: [{ voice: t.voice, pitch: 38, level: 0.5, tune: 2, delay: 10 }] } }
          : t.id === pad.id
            ? { ...t, groove: GROOVE_PRESETS[1]!.groove }
            : t,
    ),
  };
  const sec = s.sections.mainA!;
  const bassNotes = sec.notes[bass.id] ?? [];
  if (bassNotes[0]) bassNotes[0] = { ...bassNotes[0], slide: 80 };
  const jam = makeSongTrack('Jam keys', 's-pro-grand');
  const song = (s.song ?? []).map((p, i) =>
    i === 0
      ? {
          ...p,
          lanes: { [pad.id]: { off: true }, [bass.id]: { section: 'mainB' as const, from: 1, to: 3 } },
          played: { [jam.id]: [{ id: 'j1', pitch: 60, start: 0, length: 240, velocity: 90 }] },
        }
      : p,
  );
  const fromPart = padFromPart(s, { section: 'mainA', track: drums.id, fromBar: 0, bars: 1 });
  return {
    ...s,
    song,
    songTracks: [jam],
    pads: fromPart ? setPad(padsOf(s), 0, fromPart) : undefined,
    audioTracks: [
      {
        id: 'a1',
        name: 'Vocal',
        volume: 0.9,
        pan: 0,
        mute: false,
        solo: false,
        clips: [
          {
            id: 'c1',
            name: 'Take',
            audio: 'blob1',
            bar: 2,
            offset: 0,
            in: 0.5,
            length: 4,
            gain: 1,
            fadeIn: 0.01,
            fadeOut: 0.02,
            mute: false,
            warp: steadyWarp(98, 0.12),
            pitch: 3.5,
            stretch: 'complex',
            tune: { ...defaultTune(s), on: true },
          },
        ],
      },
    ],
  };
}

/** Plain JSON, with empty note lists left out and notes in time order (as a file reads them). */
function plain(s: Style): unknown {
  return JSON.parse(JSON.stringify(s), (k, v) => {
    if (k === 'notes' && v && typeof v === 'object' && !Array.isArray(v)) {
      type N = { start: number; pitch: number; id: string };
      const order = (a: N, b: N) => a.start - b.start || a.pitch - b.pitch || a.id.localeCompare(b.id);
      return Object.fromEntries(
        Object.entries(v as Record<string, N[]>)
          .filter(([, n]) => n.length > 0)
          .map(([k2, n]) => [k2, [...n].sort(order)]),
      );
    }
    return v;
  });
}

/** The paths where two JSON values differ (for a readable failure). */
function diffs(a: unknown, b: unknown, path = ''): string[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].flatMap((k) => diffs((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`));
  }
  return [`${path}: ${JSON.stringify(a)?.slice(0, 80)} → ${JSON.stringify(b)?.slice(0, 80)}`];
}

describe('project round trip of every feature', () => {
  it('keeps every field of a style that uses all of them', () => {
    const s = everything();
    // Make sure the pieces are really there before checking them.
    expect(s.song?.some((p) => p.lanes)).toBe(true);
    expect(Object.values(s.sections).some((x) => x?.automation)).toBe(true);
    expect(Object.values(s.sections).some((x) => x?.players)).toBe(true);
    expect(s.pads?.pads[0]).toBeTruthy();
    expect(s.starter).toBeTruthy();
    const back = readProject(writeProject(s))!;
    expect(diffs(plain(s), plain(back))).toEqual([]);
  });
});
