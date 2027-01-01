import { describe, expect, it } from 'vitest';
import { readProject, writeProject } from './project';
import { blankStyle, playNotes, stemStyle } from '../app/files';
import { styleToSty } from './sty';
import { DEFAULT_DUCK, FLAT_EQ, MASTER_PRESETS, TRACK_PRESETS } from '../audio/mixFx';
import type { SoundEngine, TrackMix } from '../audio/types';
import { MULTIBAND_PRESETS, TRANSIENT_PRESETS } from '../audio/dynamics/settings';
import type { Style } from '../model';

function mixedStyle(): Style {
  const s = blankStyle('Mixed');
  const [drums, , bass, , , pad] = s.tracks;
  pad!.fx = { ...structuredClone(TRACK_PRESETS.find((p) => p.id === 'edm-pump')!.fx), multiband: { ...MULTIBAND_PRESETS[0]!.settings, on: true } };
  bass!.fx = { comp: { on: true, threshold: -20, ratio: 4, attack: 10, release: 100, makeup: 2 }, duck: { ...DEFAULT_DUCK, source: drums!.id }, delay: 0.2 };
  drums!.fx = { transient: { ...TRANSIENT_PRESETS[0]!.settings, on: true } };
  s.mixer = {
    delay: { time: '1/16', feedback: 0.4, lowCut: 300, highCut: 7000, pingPong: false },
    master: { ...structuredClone(MASTER_PRESETS[0]!.master), multiband: { ...MULTIBAND_PRESETS[1]!.settings, on: false } },
  };
  return s;
}

describe('mixer effects in files', () => {
  it('keeps every track and master effect through a project file', () => {
    const s = mixedStyle();
    const back = readProject(writeProject(s))!;
    expect(back.tracks.map((t) => t.fx)).toEqual(s.tracks.map((t) => t.fx));
    expect(back.mixer).toEqual(s.mixer);
  });

  it('opens a project from before the mixer effects with none (it plays as before)', () => {
    const s = blankStyle('Old');
    const back = readProject(JSON.stringify({ app: 'lumora-producer', v: 1, style: s }))!;
    expect(back.tracks.every((t) => t.fx === undefined)).toBe(true);
    expect(back.mixer).toBeUndefined();
    expect('mixer' in back).toBe(false);
  });

  it('follows a sidechain source to the new id of a track whose id was repaired', () => {
    const s = mixedStyle();
    const json = JSON.parse(new TextDecoder().decode(writeProject(s)));
    const drums = json.style.tracks[0];
    drums.id = '__proto__';
    json.style.tracks[2].fx.duck.source = '__proto__';
    const back = readProject(JSON.stringify(json))!;
    expect(back.tracks[2]!.fx!.duck!.source).toBe(back.tracks[0]!.id);
    expect(back.tracks[0]!.id).not.toBe('__proto__');
  });

  it('leaves the effects out of the style for the keyboard', () => {
    const plain = blankStyle('X');
    const mixed = {
      ...mixedStyle(),
      id: plain.id,
      tracks: mixedStyle().tracks.map((t, i) => ({ ...t, id: plain.tracks[i]!.id })),
      created: plain.created,
      updated: plain.updated,
    };
    const lookup = () => ({ program: 0, msb: 0, lsb: 0 });
    expect(styleToSty({ ...mixed, mixer: undefined, tracks: mixed.tracks.map(({ fx: _fx, ...t }) => t) }, lookup)).toEqual(styleToSty(mixed, lookup));
  });
});

describe('playNotes with the mixer', () => {
  function recorder() {
    const calls: { mix: [string, TrackMix][]; bus: unknown[]; play: string[]; cue: [string, number, number][] } = { mix: [], bus: [], play: [], cue: [] };
    const engine = {
      mix: (t: string, m: TrackMix) => calls.mix.push([t, m]),
      bus: (m: unknown) => calls.bus.push(m),
      play: (t: string) => calls.play.push(t),
      cue: (t: string, _s: string, p: number, when: number) => {
        calls.cue.push([t, p, when]);
        return { stop() {} };
      },
    } as unknown as SoundEngine;
    return { engine, calls };
  }

  it('gives the engine each track’s effects and the master section', () => {
    const s = mixedStyle();
    const { engine, calls } = recorder();
    playNotes(engine, s, [], 0);
    expect(calls.mix.map(([, m]) => m.fx)).toEqual(s.tracks.map((t) => t.fx));
    expect(calls.bus).toEqual([s.mixer]);
  });

  it('cues the notes of a muted part so the parts ducking from it still pump (and the stems pump as in the mix)', () => {
    const s = mixedStyle();
    const drums = s.tracks[0]!;
    drums.mute = true;
    const { engine, calls } = recorder();
    playNotes(engine, s, [{ track: drums.id, pitch: 36, velocity: 100, start: 480, length: 60 }], 0.05);
    expect(calls.play).toEqual([]);
    expect(calls.cue).toEqual([[drums.id, 36, 0.05 + 0.5]]);

    // A part's own file: the others muted, still cued.
    const pad = s.tracks[5]!;
    const one = stemStyle({ ...s, tracks: s.tracks.map((t) => ({ ...t, mute: false })) }, pad.id);
    const r = recorder();
    playNotes(
      r.engine,
      one,
      [
        { track: drums.id, pitch: 36, velocity: 100, start: 0, length: 60 },
        { track: pad.id, pitch: 60, velocity: 100, start: 0, length: 480 },
      ],
      0,
    );
    expect(r.calls.play).toEqual([pad.id]);
    expect(r.calls.cue.map((c) => c[0])).toEqual([drums.id]);
  });

  it('cues nothing when no part ducks', () => {
    const s = blankStyle('Plain');
    s.tracks[0]!.mute = true;
    s.tracks[1]!.fx = { eq: { ...FLAT_EQ, lowCut: 200 } };
    const { engine, calls } = recorder();
    playNotes(engine, s, [{ track: s.tracks[0]!.id, pitch: 36, velocity: 100, start: 0, length: 60 }], 0);
    expect(calls.cue).toEqual([]);
  });
});
