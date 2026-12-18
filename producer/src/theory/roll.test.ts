import { describe, expect, it } from 'vitest';
import { PPQ } from '../model';
import { DEFAULT_ROLL, makeRoll, paintRoll, rollTicks, rollVelocity, ROLL_RATES, type RollSettings } from './roll';
import { rollStep } from '../app/stepEdit';

const s = (patch: Partial<RollSettings> = {}): RollSettings => ({ ...DEFAULT_ROLL, ...patch });

describe('drum rolls', () => {
  it('knows each rate, straight and triplet', () => {
    expect(ROLL_RATES.map(rollTicks)).toEqual([PPQ / 2, PPQ / 3, PPQ / 4, PPQ / 6, PPQ / 8, PPQ / 12]);
  });

  it('fills a span at the rate, each hit half a step long', () => {
    const r = makeRoll(38, 0, PPQ, s({ rate: '1/16' }));
    expect(r.map((n) => n.start)).toEqual([0, 120, 240, 360]);
    expect(r.every((n) => n.length === 60 && n.pitch === 38)).toBe(true);
    expect(makeRoll(38, 0, PPQ, s({ rate: '1/16T' })).map((n) => n.start)).toEqual([0, 80, 160, 240, 320, 400]);
    expect(makeRoll(38, 0, PPQ, s({ rate: '1/32' }))).toHaveLength(8);
    // A span not a whole number of steps: the last step still starts in it.
    expect(makeRoll(38, 0, 130, s({ rate: '1/16' }))).toHaveLength(2);
  });

  it('swells, fades or stays flat', () => {
    const up = makeRoll(38, 0, PPQ * 2, s({ rate: '1/8', ramp: 'up', low: 40, high: 120 })).map((n) => n.velocity);
    expect(up).toEqual([40, 67, 93, 120]);
    const down = makeRoll(38, 0, PPQ * 2, s({ rate: '1/8', ramp: 'down', low: 40, high: 120 })).map((n) => n.velocity);
    expect(down).toEqual([120, 93, 67, 40]);
    expect(makeRoll(38, 0, PPQ, s({ ramp: 'flat', high: 99 })).every((n) => n.velocity === 99)).toBe(true);
    // Low and high the wrong way round still ramp the right way.
    expect(rollVelocity(0, 3, { ramp: 'up', low: 120, high: 40 })).toBe(40);
    expect(rollVelocity(0, 1, { ramp: 'up', low: 10, high: 90 })).toBe(90);
  });

  it('paints over that drum’s hits only, in either direction, and stops at the end', () => {
    const notes = [
      { id: 'a', pitch: 38, start: 240, length: 60, velocity: 100 },
      { id: 'b', pitch: 36, start: 240, length: 60, velocity: 100 },
      { id: 'c', pitch: 38, start: 960, length: 60, velocity: 100 },
    ];
    const r = paintRoll(notes, 38, 480, 0, s({ rate: '1/16' }), 1920);
    expect(r.ids).toHaveLength(4);
    expect(
      r.notes
        .filter((n) => n.pitch === 38)
        .map((n) => n.start)
        .sort((a, b) => a - b),
    ).toEqual([0, 120, 240, 360, 960]);
    expect(r.notes.find((n) => n.id === 'b')).toBeTruthy();
    expect(r.notes.find((n) => n.id === 'a')).toBeUndefined();
    expect(paintRoll(notes, 38, 1800, 2400, s({ rate: '1/8' }), 1920).ids).toHaveLength(1);
  });

  it('rolls through a step in Step Rec', () => {
    const r = rollStep([], 480, [{ pitch: 38 }, { pitch: 38 }, { pitch: 42 }], { length: 480 }, 1920, s({ rate: '1/16' }))!;
    expect(r.notes.filter((n) => n.pitch === 38).map((n) => n.start)).toEqual([480, 600, 720, 840]);
    expect(r.notes.filter((n) => n.pitch === 42)).toHaveLength(4);
    expect(r.step).toMatchObject({ from: 480, to: 960 });
    expect(r.step.added).toHaveLength(8);
    expect(rollStep([], 1920, [{ pitch: 38 }], { length: 480 }, 1920, s())).toBeNull();
  });
});
