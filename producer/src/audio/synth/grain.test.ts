import { describe, expect, it } from 'vitest';
import { GRAIN_DSP, grainDsp, type GrainParams, type GrainSourceData } from './grainDsp';
import { GRAIN_WORKLET, GRAIN_PARAMS } from './grainWorklet';

const SR = 48000;
/** The speeds measured (printed by REPORT=1). */
const SPEEDS: string[] = [];
const base: GrainParams = { position: 0.3, scan: 0, spray: 0.1, size: 80, density: 20, pitchSpray: 0, spread: 0.5, reverse: 0, level: 1, detune: 0, freeze: 0 };

function sine(hz: number, seconds: number, rate = 44100): GrainSourceData {
  const n = Math.round(seconds * rate);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.8 * Math.sin((2 * Math.PI * hz * i) / rate);
  return { ch: [x], rate };
}

function run(src: GrainSourceData, p: Partial<GrainParams>, opts: Partial<Parameters<typeof GRAIN_DSP.makeVoice>[2]> = {}, seconds = 2) {
  const v = GRAIN_DSP.makeVoice(SR, src, { shape: 'smooth', mode: 'key', snap: 'off', seed: 7, rootHz: 261.63, ...opts });
  const n = Math.round(seconds * SR);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let at = 0; at < n; at += 128) v.process(L.subarray(at, at + 128), R.subarray(at, at + 128), Math.min(128, n - at), { ...base, ...p });
  return { L, R, v };
}

const maxJump = (x: Float32Array) => {
  let m = 0;
  for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  return m;
};

describe('granular engine', () => {
  it('never clicks: a steady sound played as grains has no jumps at the grains’ edges, smooth or sharp', () => {
    const dc: GrainSourceData = { ch: [new Float32Array(44100).fill(0.7)], rate: 44100 };
    for (const shape of ['smooth', 'sharp'] as const)
      for (const p of [
        { size: 5, density: 100 },
        { size: 40, density: 7, reverse: 0.5, spray: 0.5 },
        { size: 500, density: 100, pitchSpray: 1200 },
      ]) {
        const { L, R } = run(dc, p, { shape });
        // A raised-cosine edge of at least 2.5 ms (or a quarter grain) moves at most ~1.5% of the grain's level a sample.
        expect(maxJump(L)).toBeLessThan(0.08);
        expect(maxJump(R)).toBeLessThan(0.08);
      }
  });

  it('plays a sine as a sine: sample-to-sample steps stay within the wave’s own slope', () => {
    const { L } = run(sine(220, 2), { size: 120, density: 30, spray: 0.3 });
    const peak = L.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.2);
    expect(maxJump(L) / peak).toBeLessThan(0.12);
  });

  it('follows the key: an octave up doubles the pitch (zero crossings)', () => {
    const cross = (x: Float32Array) => {
      let c = 0;
      for (let i = 1; i < x.length; i++) if (x[i - 1]! <= 0 && x[i]! > 0) c++;
      return c;
    };
    const a = run(sine(200, 3), { size: 200, density: 10, spray: 0, spread: 0 }).L;
    const b = run(sine(200, 3), { size: 200, density: 10, spray: 0, spread: 0, detune: 1200 }).L;
    expect(cross(b) / cross(a)).toBeGreaterThan(1.85);
    expect(cross(b) / cross(a)).toBeLessThan(2.15);
  });

  it('keep formants: the note’s pitch comes from the grains’ rate', () => {
    // A tone at 800 Hz (a 'formant') played at middle C an octave up: periodic at ~523 Hz, its energy still near 800 Hz.
    const { L } = run(sine(800, 2), { detune: 1200, spread: 0, spray: 0 }, { mode: 'formant' }, 1);
    const goertzel = (hz: number) => {
      let re = 0;
      let im = 0;
      for (let i = 4800; i < 44800; i++) {
        re += L[i]! * Math.cos((2 * Math.PI * hz * i) / SR);
        im += L[i]! * Math.sin((2 * Math.PI * hz * i) / SR);
      }
      return Math.hypot(re, im);
    };
    expect(goertzel(1046.5)).toBeGreaterThan(3 * goertzel(1600));
    // Autocorrelation peak between 1.5 and 3 ms (about 1.9 ms for 523 Hz).
    let best = 0;
    let lag = 0;
    for (let k = 60; k < 150; k++) {
      let s = 0;
      for (let i = 4800; i < 40000; i++) s += L[i]! * L[i + k]!;
      if (s > best) {
        best = s;
        lag = k;
      }
    }
    expect(Math.abs(SR / lag - 523.25)).toBeLessThan(25);
  });

  it('snaps the pitch spray to the chosen steps', () => {
    const d = grainDsp();
    expect(d.snapCents(130, 'semi')).toBe(100);
    expect(d.snapCents(430, 'major')).toBe(400);
    expect(d.snapCents(-250, 'minor')).toBe(-200);
    expect(d.snapCents(500, 'oct')).toBe(0);
    expect(d.snapCents(900, 'fifth')).toBe(700);
    expect(d.snapCents(333, 'off')).toBe(333);
  });

  it('keeps the grains capped, and freezing stops the play position', () => {
    const { v } = run(sine(220, 2), { size: 500, density: 100 }, {}, 1);
    expect(v.active()).toBeLessThanOrEqual(GRAIN_DSP.MAX_GRAINS);
    // Frozen with no spray: the same grains over and over (the two halves of the render are alike).
    const a = run(sine(220, 4), { scan: 1, freeze: 1, spray: 0, spread: 0, size: 100, density: 10 }, {}, 2).L;
    const b = run(sine(220, 4), { scan: 0, spray: 0, spread: 0, size: 100, density: 10 }, {}, 2).L;
    for (let i = 0; i < a.length; i += 97) expect(a[i]).toBeCloseTo(b[i]!, 5);
  });

  it('is fast: 8 notes at 50 grains a second render more than 5 times faster than real time', () => {
    const src = sine(300, 8);
    const seconds = 4;
    const voices = Array.from({ length: 8 }, (_x, k) =>
      GRAIN_DSP.makeVoice(SR, src, { shape: k % 2 ? 'sharp' : 'smooth', mode: 'key', snap: 'off', seed: k + 1, rootHz: 261.63 }),
    );
    const L = new Float32Array(128);
    const R = new Float32Array(128);
    const p = { ...base, density: 50, size: 150, scan: 0.5, pitchSpray: 300, reverse: 0.3 };
    const t0 = performance.now();
    for (let at = 0; at < seconds * SR; at += 128) {
      L.fill(0);
      R.fill(0);
      for (const v of voices) v.process(L, R, 128, p);
    }
    const ms = performance.now() - t0;
    const speed = (seconds * 1000) / ms;
    expect(speed).toBeGreaterThan(5);
    // The most a note can ask for (100 grains a second of 500 ms, pitched up 2 octaves): still faster than real time.
    const worst = { ...p, density: 100, size: 500, detune: 2400 };
    const t1 = performance.now();
    for (let at = 0; at < seconds * SR; at += 128) for (const v of voices) v.process(L, R, 128, worst);
    const heavy = (seconds * 1000) / (performance.now() - t1);
    expect(heavy).toBeGreaterThan(1.5);
    SPEEDS.push(`8 notes x 50 grains/s of 150 ms: ${speed.toFixed(1)}x real time; 8 notes x 100 grains/s of 500 ms: ${heavy.toFixed(1)}x`);
  });

  it.runIf(!!process.env.REPORT)('prints the speeds', () => console.log(SPEEDS.join('\n')));

  it('on the audio thread: the worklet plays exactly as the plain code, and lets go when the gate ends', () => {
    type Proc = { process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean };
    const made: Record<string, new (o: unknown) => Proc> = {};
    class AudioWorkletProcessor {
      port = { onmessage: () => {}, postMessage: () => {} };
    }
    new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'currentTime', GRAIN_WORKLET)(
      AudioWorkletProcessor,
      (name: string, c: new (o: unknown) => Proc) => (made[name] = c),
      SR,
      0,
    );
    const src = sine(220, 2);
    new made['lumora-grain-source']!({ processorOptions: { id: 'y-test', ch: src.ch, rate: src.rate } });
    const opts = { shape: 'sharp', mode: 'key', snap: 'semi', seed: 3, rootHz: 261.63 } as const;
    const node = new made['lumora-grain']!({ processorOptions: { src: 'y-test', opts } });
    const p = { ...base, pitchSpray: 700 };
    const params = Object.fromEntries(GRAIN_PARAMS.map((k) => [k, new Float32Array([p[k]])]));
    const gate = [[new Float32Array(128).fill(1)]];
    const plain = GRAIN_DSP.makeVoice(SR, src, opts);
    for (let b = 0; b < 100; b++) {
      const o = [new Float32Array(128), new Float32Array(128)];
      expect(node.process(gate, [o], params)).toBe(true);
      const L = new Float32Array(128);
      const R = new Float32Array(128);
      plain.process(L, R, 128, p);
      for (let i = 0; i < 128; i += 5) expect(o[0]![i]).toBeCloseTo(L[i]!, 4);
    }
    expect(node.process([[]], [[new Float32Array(128), new Float32Array(128)]], params)).toBe(false);
  });
});
