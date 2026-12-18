import { describe, expect, it } from 'vitest';
import { corrections, detectPitch, hzToNote, nearestScaleNote, tuneAudio } from './tune';
import { tuneInWorker } from './jobs';

const RATE = 22050;
const MAJOR = [0, 2, 4, 5, 7, 9, 11];

/** A voice-like tone: a pulse train at `hz` through two formant-like resonances, `seconds` long. */
function voice(hz: number | ((t: number) => number), seconds: number): Float32Array {
  const n = Math.round(seconds * RATE);
  const x = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const f = typeof hz === 'number' ? hz : hz(i / RATE);
    phase += f / RATE;
    let v = 0;
    for (let h = 1; h <= 12; h++) {
      // A spectrum shape that does not move with the pitch (the "formants").
      const fh = f * h;
      const env = Math.exp(-(((fh - 700) / 400) ** 2)) + 0.6 * Math.exp(-(((fh - 1800) / 500) ** 2)) + 0.05;
      v += (env * Math.sin(2 * Math.PI * h * phase)) / h;
    }
    x[i] = 0.3 * v;
  }
  return x;
}

/** The pitch heard in the middle of `x` (median of the readings). */
function heard(x: Float32Array): number {
  const f0 = detectPitch(x, RATE);
  const mid = [...f0.slice(Math.floor(f0.length * 0.3), Math.floor(f0.length * 0.8))].filter((v) => v > 0).sort((a, b) => a - b);
  return mid[Math.floor(mid.length / 2)]!;
}

describe('pitch correction', () => {
  it('reads a voice’s pitch and finds no pitch in silence', () => {
    const f0 = heard(voice(220, 0.5));
    expect(Math.abs(hzToNote(f0) - hzToNote(220))).toBeLessThan(0.1);
    expect(detectPitch(new Float32Array(RATE / 2), RATE).every((v) => v === 0)).toBe(true);
  });

  it('snaps to the nearest note of the key and scale, moved with a transpose', () => {
    expect(nearestScaleNote(60.8, 0, MAJOR)).toBe(60); // between C and D, nearer C
    expect(nearestScaleNote(61.3, 0, MAJOR)).toBe(62);
    expect(nearestScaleNote(66.4, 9, [0, 2, 3, 5, 7, 8, 10])).toBe(67); // A minor: G
    // Transposed up a semitone afterwards: tuned to B major now, so it lands in C.
    expect(nearestScaleNote(59.2, 0, MAJOR, 1)).toBe(59);
  });

  it('pulls at once with Speed 0 and slowly with Speed 1, as far as Amount says', () => {
    const f0 = new Float32Array(100).fill(440 * 2 ** (0.4 / 12)); // A, 40 cents sharp
    const hard = corrections(f0, 0.01, { root: 0, steps: MAJOR, amount: 1, speed: 0 });
    expect(hard[0]).toBeCloseTo(-0.4, 3);
    const soft = corrections(f0, 0.01, { root: 0, steps: MAJOR, amount: 1, speed: 1 });
    expect(Math.abs(soft[5]!)).toBeLessThan(0.1);
    expect(soft[99]!).toBeLessThan(-0.3);
    const half = corrections(f0, 0.01, { root: 0, steps: MAJOR, amount: 0.5, speed: 0 });
    expect(half[10]).toBeCloseTo(-0.2, 3);
    // No pitch: no correction.
    expect(corrections(new Float32Array(10), 0.01, { root: 0, steps: MAJOR, amount: 1, speed: 0 }).every((v) => v === 0)).toBe(true);
  });

  it('moves an out-of-tune note onto the scale, keeping its length and its formants', () => {
    // 60 cents flat of A (in key: C major), half a second.
    const sharp = 440 * 2 ** (-0.6 / 12);
    const x = voice(sharp, 0.6);
    const [y] = tuneAudio({ channels: [x], rate: RATE, root: 0, steps: MAJOR, amount: 1, speed: 0 });
    expect(y!.length).toBe(x.length);
    expect(Math.abs(hzToNote(heard(y!)) - 69)).toBeLessThan(0.15);
    // The spectrum's shape stays: the energy near 700 Hz versus near 1800 Hz is about the same.
    const band = (s: Float32Array, lo: number, hi: number) => {
      let e = 0;
      const n = 2048;
      const from = Math.floor(s.length / 2);
      for (let k = Math.floor((lo * n) / RATE); k <= Math.ceil((hi * n) / RATE); k++) {
        let re = 0;
        let im = 0;
        for (let i = 0; i < n; i++) {
          const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
          re += s[from + i]! * w * Math.cos((2 * Math.PI * k * i) / n);
          im -= s[from + i]! * w * Math.sin((2 * Math.PI * k * i) / n);
        }
        e += re * re + im * im;
      }
      return e;
    };
    const before = band(x, 500, 900) / band(x, 1500, 2100);
    const after = band(y!, 500, 900) / band(y!, 1500, 2100);
    expect(Math.abs(Math.log2(after / before))).toBeLessThan(0.6);
  });

  it('leaves silence and an in-tune note as they are; stereo keeps both sides', async () => {
    const quiet = new Float32Array(RATE / 4);
    const [q] = tuneAudio({ channels: [quiet], rate: RATE, root: 0, steps: MAJOR, amount: 1, speed: 0 });
    expect(q!.every((v) => v === 0)).toBe(true);
    const a = voice(440, 0.4);
    const [same] = tuneAudio({ channels: [a], rate: RATE, root: 0, steps: MAJOR, amount: 1, speed: 0.5 });
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i]! - same![i]!));
    expect(diff).toBeLessThan(0.02);
    const left = voice(440 * 2 ** (0.5 / 12), 0.4);
    const right = left.map((v) => v * 0.5);
    const out = await tuneInWorker({ channels: [left, right], rate: RATE, root: 0, steps: MAJOR, amount: 1, speed: 0 });
    expect(out).toHaveLength(2);
    expect(Math.abs(hzToNote(heard(out[1]!)) - 69)).toBeLessThan(0.15);
  });

  it('tunes a gliding voice to steps of the scale with hard tune', () => {
    // A slide from C4 up to E4 over a second.
    const glide = (t: number) => 261.63 * 2 ** ((4 * t) / 12);
    const [y] = tuneAudio({ channels: [voice(glide, 1)], rate: RATE, root: 0, steps: MAJOR, amount: 1, speed: 0 });
    const f0 = detectPitch(y!, RATE).filter((v) => v > 0);
    const notes = [...f0].slice(5, -5).map((v) => hzToNote(v));
    const offScale = notes.filter((m) => Math.abs(m - Math.round(m)) > 0.2 || ![0, 2, 4].includes(Math.round(m) % 12));
    expect(offScale.length / notes.length).toBeLessThan(0.15);
  });
});
