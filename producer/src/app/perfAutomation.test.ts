import { describe, expect, it } from 'vitest';
import { gestureLanes, writeGesture, type FxGesture } from './perfAutomation';
import { blankStyle } from './files';
import { freqValue } from '../audio/automation';
import { valueAt } from '../audio/automation';
import { nextOnGrid } from '../play/perfFx';

const BAR = 1920;
const base: FxGesture = {
  kind: 'lowpass',
  section: 'mainA',
  from: 960,
  to: 960 + 2 * BAR,
  sweep: BAR,
  back: 240,
  lowpassTo: 280,
  highpassTo: 2400,
  resonance: 0.5,
};

describe('FX pads written as automation', () => {
  it('writes a low-pass sweep: down over the sweep, held, open again after it is let go', () => {
    const lanes = gestureLanes(base, 4 * BAR);
    const lp = lanes.find((l) => l.param === 'lowpass')!;
    expect(lp.points).toEqual([
      { tick: 960, value: 1 },
      { tick: 960 + BAR, value: freqValue(280) },
      { tick: 960 + 2 * BAR, value: freqValue(280) },
      { tick: 960 + 2 * BAR + 240, value: 1 },
    ]);
    expect(lanes.find((l) => l.param === 'resonance')!.points[1]!.value).toBe(0.5);
  });

  it('stops a sweep let go early where it had got to', () => {
    const lanes = gestureLanes({ ...base, kind: 'highpass', to: 960 + BAR / 2 }, 4 * BAR);
    const hp = lanes.find((l) => l.param === 'highpass')!;
    expect(hp.points[1]!.value).toBeCloseTo(freqValue(2400) / 2, 6);
    expect(hp.points[0]!.value).toBe(0);
  });

  it('opens the reverb send at once and shuts it when let go, kept inside the section', () => {
    const lanes = gestureLanes({ ...base, kind: 'reverb', to: Infinity }, 4 * BAR);
    expect(lanes).toHaveLength(1);
    expect(lanes[0]!.points.map((p) => [p.tick, p.value])).toEqual([
      [960, 0],
      [960, 1],
      [4 * BAR, 1],
      [4 * BAR, 0],
    ]);
  });

  it('writes into every part of the section, keeping lane points outside the gesture', () => {
    const style = blankStyle('Test');
    style.sections.mainA = { bars: 4, notes: {}, automation: { [style.tracks[0]!.id]: { lowpass: [{ tick: 7000, value: 0.2 }] } } };
    const out = writeGesture(style, base);
    for (const t of out.tracks) {
      const lane = out.sections.mainA!.automation![t.id]!.lowpass!;
      expect(valueAt(lane, 960 + BAR + 10, 1)).toBeCloseTo(freqValue(280), 3);
    }
    expect(out.sections.mainA!.automation![style.tracks[0]!.id]!.lowpass!.at(-1)).toEqual({ tick: 7000, value: 0.2 });
    expect(writeGesture(style, { ...base, section: 'mainB' })).toBe(style);
  });

  it('finds the next beat-grid time for a pad', () => {
    expect(nextOnGrid(1.01, 1, 0.25)).toBeCloseTo(1.25, 9);
    expect(nextOnGrid(1.5, 1, 0.25)).toBeCloseTo(1.5, 9);
    expect(nextOnGrid(0.9, 1, 0.25)).toBeCloseTo(1, 9);
  });
});
