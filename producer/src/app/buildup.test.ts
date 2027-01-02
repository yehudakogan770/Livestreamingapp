import { describe, expect, it } from 'vitest';
import type { Style } from '../model';
import { PPQ } from '../model';
import { blankStyle } from './files';
import { CRASH_KEY, IMPACT_KEY, RISER_KEY, SNARE_KEY, defaultBuildUp, makeBuildUp, type BuildUpOptions } from './buildup';
import { freqValue, pitchValue, valueAt } from '../audio/automation';
import { DEFAULT_SHAPER } from '../audio/shaper/settings';

const BAR = PPQ * 4;

function style(): Style {
  const s = blankStyle('Build');
  const kick = s.tracks.find((t) => t.part === 'rhythm2')!;
  s.sections = {
    mainB: {
      bars: 8,
      notes: {
        [kick.id]: [
          { id: 'k', pitch: 36, start: 0, length: 60, velocity: 100 },
          { id: 'k2', pitch: 42, start: 6 * BAR, length: 60, velocity: 90 },
        ],
      },
    },
    mainC: { bars: 4, notes: {} },
  };
  return s;
}

const id = (s: Style, part: string) => s.tracks.find((t) => t.part === part)!.id;

describe('make a build-up', () => {
  it('chooses the last 4 bars, sweeps every part but the drums and rolls on Rhythm 2', () => {
    const s = style();
    const o = defaultBuildUp(s, 'mainB');
    expect(o.bars).toBe(4);
    expect(o.roll).toEqual({ track: id(s, 'rhythm2'), key: SNARE_KEY, replace: true });
    expect(o.sweep).not.toContain(id(s, 'rhythm1'));
    expect(o.sweep).toContain(id(s, 'bass'));
  });

  it('writes a snare roll going from quarters to eighths, 16ths and 32nds, louder all the way, cut before the last beat', () => {
    const s = style();
    const out = makeBuildUp(s, defaultBuildUp(s, 'mainB'));
    const roll = out.sections.mainB!.notes[id(s, 'rhythm2')]!.filter((n) => n.pitch === SNARE_KEY);
    const start = 4 * BAR;
    const gaps = (from: number, to: number) => {
      const hits = roll.filter((n) => n.start >= start + from * BAR && n.start < start + to * BAR);
      return [...new Set(hits.slice(1).map((n, i) => n.start - hits[i]!.start))];
    };
    expect(gaps(0, 1)).toEqual([PPQ]);
    expect(gaps(1, 2)).toEqual([PPQ / 2]);
    expect(gaps(2, 3)).toEqual([PPQ / 4]);
    expect(gaps(3, 3.75)).toEqual([PPQ / 8]);
    // Silence for the last beat: no hit starts there, none rings into it.
    expect(roll.every((n) => n.start + n.length <= 8 * BAR - PPQ)).toBe(true);
    for (let i = 1; i < roll.length; i++) expect(roll[i]!.velocity).toBeGreaterThanOrEqual(roll[i - 1]!.velocity);
    expect(roll[0]!.velocity).toBeLessThan(70);
    expect(roll[roll.length - 1]!.velocity).toBeGreaterThan(120);
    // The roll part's notes in the bars were replaced; the ones before stay.
    const rest = out.sections.mainB!.notes[id(s, 'rhythm2')]!.filter((n) => n.pitch !== SNARE_KEY && n.pitch !== RISER_KEY);
    expect(rest.map((n) => n.id)).toEqual(['k']);
  });

  it('raises the roll’s pitch and volume, and sweeps a high-pass up the other parts with a reverb wash', () => {
    const s = style();
    const o: BuildUpOptions = { ...defaultBuildUp(s, 'mainB'), pitchRise: 12 };
    const sec = makeBuildUp(s, o).sections.mainB!;
    const r = sec.automation![id(s, 'rhythm2')]!;
    expect(valueAt(r.pitch, 4 * BAR, 0.5)).toBeCloseTo(pitchValue(0));
    expect(valueAt(r.pitch, 8 * BAR - PPQ, 0.5)).toBeCloseTo(pitchValue(12));
    expect(valueAt(r.pitch, 6 * BAR, 0.5)).toBeGreaterThan(pitchValue(0));
    expect(valueAt(r.volume, 4 * BAR, 1)).toBeCloseTo(0.55);
    expect(valueAt(r.volume, 8 * BAR - PPQ - 1, 1)).toBeGreaterThan(0.95);
    const bass = sec.automation![id(s, 'bass')]!;
    expect(valueAt(bass.highpass, 0, 0)).toBe(0);
    expect(valueAt(bass.highpass, 4 * BAR, 0)).toBe(0);
    expect(valueAt(bass.highpass, 6 * BAR, 0)).toBeLessThan(freqValue(1200) / 2);
    expect(valueAt(bass.highpass, 8 * BAR, 0)).toBeCloseTo(freqValue(1200), 2);
    expect(valueAt(bass.reverb, 8 * BAR, 0)).toBeCloseTo(0.45);
    // Drums are not swept.
    expect(sec.automation![id(s, 'rhythm1')]!.highpass).toBeUndefined();
  });

  it('cuts every part to silence for the last beat (and only there)', () => {
    const s = style();
    const sec = makeBuildUp(s, defaultBuildUp(s, 'mainB')).sections.mainB!;
    for (const t of s.tracks) {
      const v = sec.automation![t.id]!.volume;
      expect(valueAt(v, 8 * BAR - PPQ, 1)).toBe(0);
      expect(valueAt(v, 8 * BAR - 1, 1)).toBe(0);
      if (t.part !== 'rhythm2') expect(valueAt(v, 8 * BAR - PPQ - 1, 1)).toBe(1);
    }
    const none = makeBuildUp(s, { ...defaultBuildUp(s, 'mainB'), cutLastBeat: false, swell: false }).sections.mainB!;
    expect(none.automation![id(s, 'bass')]!.volume).toBeUndefined();
  });

  it('adds a riser (the kit’s, or any sound on the riser key) and an impact with a crash on the 1 of the drop', () => {
    const s = style();
    const drum = id(s, 'rhythm1');
    const out = makeBuildUp(s, { ...defaultBuildUp(s, 'mainB'), riser: { riserSoundId: 'y-white-noise-riser' }, impact: { section: 'mainC', track: drum } });
    const riser = out.sections.mainB!.notes[id(s, 'rhythm2')]!.find((n) => n.pitch === RISER_KEY)!;
    expect(riser.start).toBe(4 * BAR);
    expect(riser.start + riser.length).toBe(8 * BAR - PPQ);
    expect(out.tracks.find((t) => t.id === id(s, 'rhythm2'))!.keySounds![RISER_KEY]).toEqual({ voice: 'y-white-noise-riser', pitch: 60 });
    const drop = out.sections.mainC!.notes[drum]!;
    expect(
      drop
        .filter((n) => n.start === 0)
        .map((n) => n.pitch)
        .sort(),
    ).toEqual([CRASH_KEY, IMPACT_KEY].sort());
    // Again: no doubled hits.
    const twice = makeBuildUp(out, { ...defaultBuildUp(out, 'mainB'), impact: { section: 'mainC', track: drum } });
    expect(twice.sections.mainC!.notes[drum]).toHaveLength(2);
    // The kit's riser leaves the track's sounds alone; none at all writes no riser.
    expect(makeBuildUp(s, defaultBuildUp(s, 'mainB')).tracks).toEqual(s.tracks);
    expect(makeBuildUp(s, { ...defaultBuildUp(s, 'mainB'), riser: 'off' }).sections.mainB!.notes[id(s, 'rhythm2')]!.some((n) => n.pitch === RISER_KEY)).toBe(
      false,
    );
  });

  it('fits a short section and leaves the style alone for a missing one', () => {
    const s = style();
    const out = makeBuildUp(s, { ...defaultBuildUp(s, 'mainC'), bars: 16 });
    expect(out.sections.mainC!.notes[id(s, 'rhythm2')]!.filter((n) => n.pitch === SNARE_KEY)[0]!.start).toBe(0);
    expect(makeBuildUp(s, { ...defaultBuildUp(s, 'mainB'), section: 'mainD' })).toBe(s);
  });

  it('makes a swept part’s Shaper pump harder into the drop, and leaves parts without one alone', () => {
    const s = style();
    const pad = s.tracks.find((t) => t.part === 'pad')!;
    pad.fx = { shaper: { ...DEFAULT_SHAPER, on: true, depth: 0.5 } };
    const out = makeBuildUp(s, defaultBuildUp(s, 'mainB'));
    const lane = out.sections.mainB!.automation![pad.id]!.shaperDepth!;
    expect(valueAt(lane, 4 * BAR, 0)).toBeCloseTo(0.5);
    expect(valueAt(lane, 8 * BAR, 0)).toBe(1);
    expect(out.sections.mainB!.automation![id(s, 'bass')]!.shaperDepth).toBeUndefined();
    // Turned off: no Shaper lane.
    const plain = makeBuildUp(s, { ...defaultBuildUp(s, 'mainB'), pump: false });
    expect(plain.sections.mainB!.automation![pad.id]!.shaperDepth).toBeUndefined();
  });
});
