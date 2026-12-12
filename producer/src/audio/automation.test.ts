import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AUTO_DEFS,
  bend,
  eventValueAt,
  eventsFrom,
  freqOf,
  freqValue,
  laneEvents,
  pitchCents,
  pitchValue,
  valueAt,
  CURVE_STEPS,
  applyEvents,
} from './automation';
import { createEngine } from './engine';
import { FakeBiquad, FakeBufferSource, FakeContext, FakeGain, FakePanner, asContext } from './fakeAudio';
import { fakeSource } from './fakeSamples';
import { setSampleSource } from './sampler';

const clock = (tick: number) => tick / 1000;

describe('automation values', () => {
  it('bends: straight at 0, slow then fast above 0, fast then slow below, always 0 to 1', () => {
    expect(bend(0.5, 0)).toBe(0.5);
    expect(bend(0.5, 0.8)).toBeLessThan(0.5);
    expect(bend(0.5, -0.8)).toBeGreaterThan(0.5);
    for (const c of [-1, -0.3, 0.3, 1]) {
      expect(bend(0, c)).toBeCloseTo(0, 9);
      expect(bend(1, c)).toBeCloseTo(1, 9);
    }
  });

  it('reads a lane: before the first point, between points, after the last, a jump, and none', () => {
    const pts = [
      { tick: 100, value: 0.2 },
      { tick: 200, value: 0.6 },
      { tick: 200, value: 1 },
      { tick: 300, value: 0 },
    ];
    expect(valueAt(pts, 0, 0.5)).toBe(0.2);
    expect(valueAt(pts, 150, 0.5)).toBeCloseTo(0.4);
    // On the jump's tick, the jump has happened.
    expect(valueAt(pts, 200, 0.5)).toBe(1);
    expect(valueAt(pts, 250, 0.5)).toBeCloseTo(0.5);
    expect(valueAt(pts, 999, 0.5)).toBe(0);
    expect(valueAt([], 50, 0.7)).toBe(0.7);
    expect(valueAt(undefined, 50, 0.7)).toBe(0.7);
    const curved = [
      { tick: 0, value: 0, curve: 0.6 },
      { tick: 100, value: 1 },
    ];
    expect(valueAt(curved, 50, 0)).toBeCloseTo(bend(0.5, 0.6));
  });

  it('maps filter frequencies across ten octaves and pitch across two', () => {
    expect(freqOf(0)).toBeCloseTo(20);
    expect(freqOf(1)).toBeCloseTo(20000);
    expect(freqOf(freqValue(1200))).toBeCloseTo(1200);
    expect(AUTO_DEFS.pitch.toUnits(pitchValue(7))).toBeCloseTo(700);
    expect(AUTO_DEFS.pitch.toUnits(AUTO_DEFS.pitch.neutral)).toBe(0);
    expect(AUTO_DEFS.volume.toUnits(AUTO_DEFS.volume.neutral)).toBe(1);
    expect(AUTO_DEFS.lowpass.show(1)).toBe('20 kHz');
    expect(AUTO_DEFS.pan.show(0.2)).toBe('L30');
  });
});

describe('automation events', () => {
  it('plays a straight line as one ramp: linear for pan, exponential (octaves) for a filter', () => {
    const line = [
      { tick: 0, value: 0 },
      { tick: 1000, value: 1 },
    ];
    expect(laneEvents(line, AUTO_DEFS.pan, clock)).toEqual([
      { kind: 'set', time: 0, value: -1 },
      { kind: 'lin', time: 1, value: 1 },
    ]);
    const hp = laneEvents(line, AUTO_DEFS.highpass, clock);
    expect(hp.map((e) => e.kind)).toEqual(['set', 'exp']);
    // Half way in time is half way in octaves: 20 Hz × 1000^0.5.
    expect(eventValueAt(hp, 0.5)).toBeCloseTo(freqOf(0.5), 3);
  });

  it('plays a curve and a gain line in short steps that follow the lane, and a jump as a set', () => {
    const curved = [
      { tick: 0, value: 0, curve: 0.5 },
      { tick: 1000, value: 1 },
      { tick: 1000, value: 0.2 },
    ];
    const ev = laneEvents(curved, AUTO_DEFS.reverb, clock);
    expect(ev).toHaveLength(1 + CURVE_STEPS + 1);
    expect(ev[ev.length - 1]).toEqual({ kind: 'set', time: 1, value: 0.2 });
    for (const x of [0.25, 0.5, 0.75]) expect(ev.find((e) => Math.abs(e.time - x) < 1e-9)!.value).toBeCloseTo(valueAt(curved, x * 1000, 0));
    const vol = laneEvents(
      [
        { tick: 0, value: 0.5 },
        { tick: 1000, value: 1 },
      ],
      AUTO_DEFS.volume,
      clock,
    );
    expect(vol).toHaveLength(1 + CURVE_STEPS);
    // Gain is the square of the value all the way along.
    expect(eventValueAt(vol, 0.5)).toBeCloseTo(0.75 ** 2, 2);
  });

  it('starts in the middle at the value the whole line has there (pieces of a file, changes while playing)', () => {
    const line = [
      { tick: 0, value: 0.1, curve: 0.4 },
      { tick: 2000, value: 0.9 },
      { tick: 3000, value: 0.3 },
    ];
    for (const def of [AUTO_DEFS.lowpass, AUTO_DEFS.volume, AUTO_DEFS.pan]) {
      const all = laneEvents(line, def, clock);
      for (const t0 of [0, 0.37, 1.5, 2, 2.6, 5]) {
        const part = eventsFrom(all, t0);
        expect(part[0]).toEqual({ kind: 'set', time: t0, value: eventValueAt(all, t0) });
        for (const t of [t0, t0 + 0.1, t0 + 0.8, 4]) if (t >= t0) expect(eventValueAt(part, t)).toBeCloseTo(eventValueAt(all, t), 6);
      }
    }
  });

  it('puts events on an audio param, replacing what was scheduled from then on', () => {
    const ctx = new FakeContext();
    const g = new FakeGain(ctx);
    g.gain.setValueAtTime(0.3, 5);
    applyEvents(g.gain as unknown as AudioParam, [
      { kind: 'set', time: 1, value: 0.2 },
      { kind: 'lin', time: 2, value: 0.8 },
      { kind: 'exp', time: 3, value: 0.4 },
    ]);
    expect(g.gain.events).toEqual([
      { type: 'set', value: 0.2, time: 1 },
      { type: 'linear', value: 0.8, time: 2 },
      { type: 'exp', value: 0.4, time: 3 },
    ]);
  });
});

describe('a track with automation in the engine', () => {
  beforeAll(async () => {
    setSampleSource(fakeSource());
    await createEngine(asContext(new FakeContext())).ready(['s-kit-standard']);
  }, 60_000);
  afterAll(() => setSampleSource(null));

  it('gets a high-pass, a low-pass, a gain and a pan in front of its fader, set to let everything through, and a reverb send', () => {
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    expect(e.automation('t', false)).toBeUndefined();
    const n = e.automation('t')!;
    expect(e.automation('t')).toBe(n);
    const hp = n.highpass as unknown as FakeBiquad;
    const lp = n.lowpass as unknown as FakeBiquad;
    expect(hp.type).toBe('highpass');
    expect(hp.frequency.value).toBeCloseTo(20);
    expect(lp.type).toBe('lowpass');
    expect(lp.frequency.value).toBeCloseTo(20000);
    expect(hp.outputs).toEqual([lp]);
    expect(lp.outputs).toEqual([n.gain]);
    expect((n.gain as unknown as FakeGain).outputs).toEqual([n.pan]);
    expect((n.pan as unknown as FakePanner).outputs).toHaveLength(1);
    expect((n.send as unknown as FakeGain).gain.value).toBe(0);
    // The track's input now goes only into the high-pass.
    expect(ctx.created.filter((x) => x.outputs.includes(hp))).toHaveLength(1);
  });

  it('pitches each drum hit by the Pitch lane where it starts', () => {
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    const n = e.automation('d')!;
    n.pitch = laneEvents(
      [
        { tick: 0, value: pitchValue(0) },
        { tick: 1000, value: pitchValue(12) },
      ],
      AUTO_DEFS.pitch,
      clock,
    );
    expect(pitchCents(n, 0.5)).toBeCloseTo(600);
    const before = ctx.created.length;
    e.play('d', 's-kit-standard', 38, 100, 0.5, 0.1);
    const src = ctx.created.slice(before).filter((x): x is FakeBufferSource => x instanceof FakeBufferSource);
    expect(src.length).toBeGreaterThan(0);
    for (const s of src) expect(s.detune.value).toBeCloseTo(600);
  });
});
