import { describe, expect, it } from 'vitest';
import { Line, cleanPoints, findOnsets, resample, stretchAudio, type StretchMode } from './stretch';

const RATE = 44100;

function sine(hz: number, seconds: number, amp = 0.5, rate = RATE): Float32Array {
  const x = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate);
  return x;
}

/** The frequency of a steady tone from its rising zero crossings (interpolated) between `a` and `b` seconds. */
function measureHz(x: Float32Array, a: number, b: number, rate = RATE): number {
  const from = Math.round(a * rate);
  const to = Math.round(b * rate);
  const cross: number[] = [];
  for (let i = from + 1; i < to; i++) {
    if (x[i - 1]! <= 0 && x[i]! > 0) cross.push(i - 1 + x[i - 1]! / (x[i - 1]! - x[i]!));
  }
  return ((cross.length - 1) * rate) / (cross[cross.length - 1]! - cross[0]!);
}

const cents = (hz: number, want: number) => 1200 * Math.log2(hz / want);

function rms(x: Float32Array, a: number, b: number): number {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, b - a));
}

/** Noise hits (a sharp start, a 40 ms decay) at `times` seconds, on a quiet steady tone. */
function hits(times: number[], seconds: number): Float32Array {
  const x = sine(220, seconds, 0.005);
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  for (const t of times) {
    const s = Math.round(t * RATE);
    for (let i = 0; i < 0.06 * RATE && s + i < x.length; i++) x[s + i]! += 1.4 * rnd() * Math.exp(-i / (0.012 * RATE));
  }
  return x;
}

/** Where a hit starts near `t` seconds: the first sample over 20% of its peak. */
function hitStart(x: Float32Array, t: number): number {
  const a = Math.max(0, Math.round((t - 0.03) * RATE));
  const b = Math.min(x.length, Math.round((t + 0.03) * RATE));
  let pk = 0;
  for (let i = a; i < b; i++) pk = Math.max(pk, Math.abs(x[i]!));
  for (let i = a; i < b; i++) if (Math.abs(x[i]!) > pk * 0.2) return i / RATE;
  return NaN;
}

describe('the timeline', () => {
  it('reads straight lines both ways, with the end slopes past the ends', () => {
    const l = new Line([0, 1, 3], [0, 2, 3]);
    expect(l.at(0.5)).toBeCloseTo(1);
    expect(l.at(2)).toBeCloseTo(2.5);
    expect(l.at(5)).toBeCloseTo(4);
    expect(l.at(-1)).toBeCloseTo(-2);
    expect(l.inverse().at(2.5)).toBeCloseTo(2);
  });

  it('tidies points: in order, both times rising', () => {
    expect(
      cleanPoints([
        { out: 2, src: 1 },
        { out: 0, src: 0 },
        { out: 1, src: 2 },
        { out: 3, src: 1.5 },
      ]),
    ).toEqual([
      { out: 0, src: 0 },
      { out: 1, src: 2 },
    ]);
  });
});

describe('time-stretch quality', () => {
  const modes: StretchMode[] = ['beats', 'tones', 'complex'];

  it('gives exactly the length asked for, in every mode', () => {
    const x = hits([0.1, 0.5, 0.9], 1.2);
    for (const mode of modes)
      for (const r of [0.5, 0.8, 1.25, 2])
        for (const pitch of [0, 3])
          expect(
            stretchAudio({
              channels: [x],
              rate: RATE,
              points: [
                { out: 0, src: 0 },
                { out: 1.2 * r, src: 1.2 },
              ],
              length: 1.2 * r,
              pitch,
              mode,
            })[0]!.length,
          ).toBe(Math.round(1.2 * r * RATE));
  });

  it('passes audio through untouched when there is nothing to do', () => {
    const x = hits([0.1], 0.5);
    const y = stretchAudio({ channels: [x], rate: RATE, points: [{ out: 0, src: 0 }], length: 0.5, pitch: 0, mode: 'complex' })[0]!;
    expect(Array.from(y)).toEqual(Array.from(x));
  });

  it('keeps the pitch of a tone stretched longer or shorter (within 2 cents)', () => {
    const x = sine(440, 1.5);
    for (const mode of ['tones', 'complex'] as const)
      for (const r of [0.7, 1.5]) {
        const y = stretchAudio({
          channels: [x],
          rate: RATE,
          points: [
            { out: 0, src: 0 },
            { out: 1.5 * r, src: 1.5 },
          ],
          length: 1.5 * r,
          pitch: 0,
          mode,
        })[0]!;
        const hz = measureHz(y, 0.2, 1.5 * r - 0.2);
        expect(Math.abs(cents(hz, 440))).toBeLessThan(2);
        // Its level stays steady (no warble).
        const block = Math.round(0.05 * RATE);
        const levels: number[] = [];
        for (let a = Math.round(0.2 * RATE); a + block < y.length - 0.2 * RATE; a += block) levels.push(rms(y, a, a + block));
        const lo = Math.min(...levels);
        const hi = Math.max(...levels);
        expect(20 * Math.log10(hi / lo)).toBeLessThan(1);
        expect(20 * Math.log10(hi / (0.5 / Math.SQRT2))).toBeLessThan(1);
      }
  });

  it('moves the pitch by semitones and cents without changing the length (within 2 cents)', () => {
    const x = sine(440, 1.5);
    for (const mode of ['tones', 'complex'] as const)
      for (const pitch of [7, -5, 0.5, -12, 0.37]) {
        const y = stretchAudio({
          channels: [x],
          rate: RATE,
          points: [
            { out: 0, src: 0 },
            { out: 1.5, src: 1.5 },
          ],
          length: 1.5,
          pitch,
          mode,
        })[0]!;
        expect(y.length).toBe(x.length);
        const hz = measureHz(y, 0.2, 1.3);
        expect(Math.abs(cents(hz, 440 * Math.pow(2, pitch / 12)))).toBeLessThan(2);
      }
  });

  it('keeps hits sharp and on time when stretched (no smear before the hit)', () => {
    const times = [0.15, 0.55, 0.95, 1.35];
    const x = hits(times, 1.6);
    for (const mode of ['beats', 'complex', 'tones'] as const)
      for (const r of [1.5, 0.75]) {
        const y = stretchAudio({
          channels: [x, x],
          rate: RATE,
          points: [
            { out: 0, src: 0 },
            { out: 1.6 * r, src: 1.6 },
          ],
          length: 1.6 * r,
          pitch: 0,
          mode,
        });
        const ch = y[0]!;
        for (const t of times) {
          const want = t * r;
          const got = hitStart(ch, want);
          // On time within 1.5 ms (Tones: 25 ms).
          expect(Math.abs(got - want)).toBeLessThan(mode === 'tones' ? 0.025 : 0.0015);
          // Before the hit: nothing of it smeared ahead (33 dB under the hit; the quiet tone under it is 36 dB under).
          const at = Math.round(got * RATE);
          const before = rms(ch, at - Math.round(0.025 * RATE), at - Math.round(0.002 * RATE));
          const hit = rms(ch, at, at + Math.round(0.02 * RATE));
          // Tones (a long window, for held sounds) is allowed some smear; Beats and Complex keep hits whole.
          expect(20 * Math.log10(before / hit)).toBeLessThan(mode === 'tones' ? -10 : -33);
        }
        // Both channels alike (the image holds).
        expect(rms(y[1]!, 0, y[1]!.length)).toBeCloseTo(rms(ch, 0, ch.length), 3);
      }
  });

  it('follows a timeline with a tempo change: each hit lands where the timeline puts it', () => {
    const times = [0.1, 0.6, 1.1, 1.6, 2.1];
    const x = hits(times, 2.4);
    // The first 1.2 s played 1.25× as long, the rest 0.8×.
    const points = [
      { out: 0, src: 0 },
      { out: 1.5, src: 1.2 },
      { out: 2.46, src: 2.4 },
    ];
    const at = new Line(
      points.map((p) => p.src),
      points.map((p) => p.out),
    );
    for (const mode of ['beats', 'complex', 'tones'] as const) {
      const y = stretchAudio({ channels: [x], rate: RATE, points, length: 2.46, pitch: 0, mode })[0]!;
      for (const t of times) expect(Math.abs(hitStart(y, at.at(t)) - at.at(t))).toBeLessThan(mode === 'tones' ? 0.012 : 0.0015);
    }
  });
});

describe('finding hits and resampling', () => {
  it('finds each hit within a millisecond', () => {
    const times = [0.1, 0.35, 0.6, 0.85];
    const found = findOnsets([hits(times, 1)], RATE);
    expect(found.length).toBe(times.length);
    found.forEach((f, i) => expect(Math.abs(f / RATE - times[i]!)).toBeLessThan(0.001));
  });

  it('resamples without folding highs back down', () => {
    // A 15 kHz tone read twice as fast would fold to 14.1 kHz: it must be filtered out instead.
    const y = resample(sine(15000, 0.5), 2, Math.round(0.25 * RATE));
    expect(rms(y, 200, y.length - 200)).toBeLessThan(0.005);
    const z = resample(sine(1000, 0.5), 2, Math.round(0.25 * RATE));
    expect(Math.abs(cents(measureHz(z, 0.02, 0.23), 2000))).toBeLessThan(1);
  });
});
