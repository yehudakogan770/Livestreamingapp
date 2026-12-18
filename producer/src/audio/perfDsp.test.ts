import { describe, expect, it } from 'vitest';
import { perfDsp } from './perfDsp';

const RATE = 8000;

/** Runs the processor over `input` in blocks of 128, from clock frame 0. */
function run(p: ReturnType<ReturnType<typeof perfDsp>['makePerf']>, input: Float32Array, onBlock?: (frame: number) => void): Float32Array {
  const out = new Float32Array(input.length);
  for (let f = 0; f < input.length; f += 128) {
    onBlock?.(f);
    const n = Math.min(128, input.length - f);
    const L = input.slice(f, f + n);
    const R = input.slice(f, f + n);
    p.process(L, R, n, f);
    out.set(L, f);
  }
  return out;
}

/** A ramp: each sample tells where it came from. */
const ramp = (n: number) => Float32Array.from({ length: n }, (_, i) => i / n);

describe('performance effects sound', () => {
  it('passes the mix through untouched with nothing on', () => {
    const p = perfDsp().makePerf(RATE);
    const x = ramp(4096);
    expect(run(p, x)).toEqual(x);
    expect(p.busy()).toBe(false);
  });

  it('works from its own text alone (as the audio thread runs it)', () => {
    const make = new Function(`return (${perfDsp.toString()})();`) as typeof perfDsp;
    const p = make().makePerf(RATE);
    p.set({ type: 'gate', on: true, origin: 0, period: 400, duty: 0.5 });
    const y = run(p, new Float32Array(2000).fill(1));
    expect(Math.min(...y.slice(300, 400))).toBeLessThan(0.05);
  });

  it('beat repeat: plays one slice on as it is from its start, then repeats it until let go', () => {
    const p = perfDsp().makePerf(RATE);
    const x = ramp(8192);
    const y = run(p, x, (f) => {
      if (f === 0) p.set({ type: 'repeat', on: true, at: 1000, len: 500 });
      if (f === 4096) p.set({ type: 'repeat', on: false });
    });
    // Before and during the first slice: as it is.
    expect(y[900]).toBeCloseTo(x[900]!, 6);
    expect(y[1300]).toBeCloseTo(x[1300]!, 6);
    // Later rounds: the same slice again (the middle of each round, away from its short fades).
    expect(y[1750]).toBeCloseTo(x[1250]!, 6);
    expect(y[3250]).toBeCloseTo(x[1250]!, 6);
    // Let go: back to the mix after a short fade.
    expect(y[6000]).toBeCloseTo(x[6000]!, 6);
    expect(p.busy()).toBe(false);
  });

  it('a faster rate while repeating cuts the repeating sound again', () => {
    const p = perfDsp().makePerf(RATE);
    const x = ramp(8192);
    const y = run(p, x, (f) => {
      if (f === 0) p.set({ type: 'repeat', on: true, at: 0, len: 1000 });
      if (f === 1920) p.set({ type: 'repeat', on: true, at: 2000, len: 250 });
    });
    // From 2000 the first slice (0–1000) is repeating; the new one keeps 2000–2250 of it (0–250) and repeats that.
    expect(y[2600]).toBeCloseTo(x[100]!, 6);
    expect(y[4100]).toBeCloseTo(x[100]!, 6);
  });

  it('tape stop: slows down to silence, then back when let go', () => {
    const p = perfDsp().makePerf(RATE);
    const x = Float32Array.from({ length: 16384 }, (_, i) => Math.sin(i / 3));
    const y = run(p, x, (f) => {
      if (f === 0) p.set({ type: 'tape', on: true, at: 1024, len: 4000 });
      if (f === 8192) p.set({ type: 'tape', on: false });
    });
    expect(y[512]).toBeCloseTo(x[512]!, 6);
    // Slowing: the reading falls behind the mix.
    let diff = 0;
    for (let i = 3000; i < 3200; i++) diff += Math.abs(y[i]! - x[i]!);
    expect(diff).toBeGreaterThan(10);
    // Stopped: silence.
    expect(Math.max(...Array.from(y.slice(5200, 8000), Math.abs))).toBe(0);
    // Let go: the mix again.
    expect(y[12000]).toBeCloseTo(x[12000]!, 6);
  });

  it('gate: cuts the mix on the off part of each step, on the clock', () => {
    const p = perfDsp().makePerf(RATE);
    p.set({ type: 'gate', on: true, origin: 100, period: 400, duty: 0.5 });
    const y = run(p, new Float32Array(4000).fill(1));
    expect(y[100 + 150]).toBeGreaterThan(0.99);
    expect(y[100 + 380]).toBeLessThan(0.01);
    expect(y[100 + 400 + 150]).toBeGreaterThan(0.99);
    p.set({ type: 'gate', on: false });
    const z = run(p, new Float32Array(1000).fill(1));
    expect(z[999]).toBe(1);
  });
});
