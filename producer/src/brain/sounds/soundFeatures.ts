// What one sound (a note or a drum hit) sounds like, as numbers: the shape of
// its spectrum (on the mel scale, so as an ear hears it), how it starts, how
// it fades, how noisy and how pitched it is. Loudness and the note played are
// left out, so a quiet low piano note reads like a loud high one. The same
// code runs in training (producer/tools/brain) and in the app.

import { melBank, resample, Spectrum } from './fft';

export const SOUND_RATE = 22050;
const N = 1024;
const HOP = 512;
const BANDS = 40;
/** Seconds read from where the sound starts. */
const SECONDS = 1.5;
const FRAMES = Math.ceil((SECONDS * SOUND_RATE) / HOP);
const ENVELOPE_AT = [0, 1, 2, 4, 8, 16, 32, FRAMES - 1];

const HARMONICS = 10;
export const SOUND_FEATURES = BANDS * 2 + BANDS / 2 + ENVELOPE_AT.length + 5 + HARMONICS + 6;

let bank: ReturnType<typeof melBank> | null = null;
let spectrum: Spectrum | null = null;

/** Where the sound starts: the first sample above 1% of its peak. */
function startOf(x: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!));
  const at = peak * 0.01;
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]!) > at) return Math.max(0, i - 64);
  return 0;
}

/** How pitched (0 noise – 1 a clear note): the strongest repeat between 1 and 25 ms. */
function pitchiness(x: Float32Array, from: number, len: number): number {
  const lo = Math.round(SOUND_RATE / 1000);
  const hi = Math.round(SOUND_RATE / 40);
  if (from + len + hi > x.length) len = Math.max(0, x.length - from - hi);
  if (len < 256) return 0;
  let e0 = 0;
  for (let i = 0; i < len; i++) e0 += x[from + i]! * x[from + i]!;
  if (e0 <= 1e-12) return 0;
  let best = 0;
  for (let lag = lo; lag <= hi; lag++) {
    let c = 0,
      e1 = 0;
    for (let i = 0; i < len; i++) {
      const b = x[from + i + lag]!;
      c += x[from + i]! * b;
      e1 += b * b;
    }
    if (e1 > 0) best = Math.max(best, c / Math.sqrt(e0 * e1));
  }
  return Math.max(0, best);
}

/** The note's pitch (Hz) in the steady part, by the strongest repeat (0: none found). */
function pitchOf(x: Float32Array, from: number, len: number): number {
  const lo = Math.floor(SOUND_RATE / 1000);
  const hi = Math.ceil(SOUND_RATE / 35);
  if (from + len + hi > x.length) return 0;
  const r = new Float64Array(hi + 1);
  for (let lag = lo; lag <= hi; lag++) {
    let c = 0,
      e0 = 0,
      e1 = 0;
    for (let i = 0; i < len; i++) {
      const a = x[from + i]!,
        b = x[from + i + lag]!;
      c += a * b;
      e0 += a * a;
      e1 += b * b;
    }
    r[lag] = e0 > 0 && e1 > 0 ? c / Math.sqrt(e0 * e1) : 0;
  }
  let max = 0;
  for (let lag = lo; lag <= hi; lag++) max = Math.max(max, r[lag]!);
  if (max < 0.5) return 0;
  // The first peak near the best (not a multiple of the period).
  for (let lag = lo + 1; lag < hi; lag++) if (r[lag]! >= 0.9 * max && r[lag]! >= r[lag - 1]! && r[lag]! >= r[lag + 1]!) return SOUND_RATE / lag;
  return 0;
}

let big: Spectrum | null = null;

/** The levels of the first harmonics (dB under the loudest, over 40), and how much lies between them. */
function harmonics(x: Float32Array, from: number, f0: number): number[] {
  const out = new Array<number>(HARMONICS + 1).fill(0);
  if (!f0) return out;
  big ??= new Spectrum(4096);
  const mag = big.read(x, from);
  const binHz = SOUND_RATE / 4096;
  const level: number[] = [];
  let onHarm = 0,
    all = 0;
  for (let k = 0; k < mag.length; k++) all += mag[k]! ** 2;
  for (let h = 1; h <= HARMONICS; h++) {
    const c = (h * f0) / binHz;
    if (c + 3 >= mag.length) {
      level.push(0);
      continue;
    }
    let m = 0;
    for (let k = Math.max(0, Math.floor(c - 2)); k <= Math.ceil(c + 2); k++) {
      m = Math.max(m, mag[k]!);
      onHarm += mag[k]! ** 2;
    }
    level.push(m);
  }
  const top = Math.max(...level, 1e-9);
  level.forEach((m, i) => (out[i] = Math.max(-60, 20 * Math.log10(m / top + 1e-9)) / 40 + 1.5));
  out[HARMONICS] = all > 0 ? Math.min(1, onHarm / all) : 0;
  return out;
}

/** The numbers for one sound: `x` mono, at `rate`. */
export function soundFeatures(input: Float32Array, rate: number): Float32Array {
  const x0 = resample(input, rate, SOUND_RATE);
  const s0 = startOf(x0);
  const x = x0.subarray(s0, Math.min(x0.length, s0 + Math.ceil(SECONDS * SOUND_RATE) + N));
  bank ??= melBank(N, SOUND_RATE, BANDS, 30, 11000);
  spectrum ??= new Spectrum(N);
  const mel: Float32Array[] = [];
  const total: number[] = [];
  const flat: number[] = [];
  const cent: number[] = [];
  for (let f = 0; f < FRAMES; f++) {
    const start = f * HOP;
    const row = new Float32Array(BANDS);
    if (start < x.length) {
      const mag = spectrum.read(x, start);
      let sum = 0,
        logSum = 0,
        wsum = 0;
      for (let b = 0; b < BANDS; b++) {
        const { bin, w } = bank[b]!;
        let e = 0;
        for (let k = 0; k < bin.length; k++) e += mag[bin[k]!]! ** 2 * w[k]!;
        row[b] = 10 * Math.log10(e + 1e-10);
        sum += e;
        logSum += Math.log(e + 1e-10);
        wsum += e * b;
      }
      total.push(10 * Math.log10(sum + 1e-10));
      flat.push(Math.exp(logSum / BANDS) / (sum / BANDS + 1e-10));
      cent.push(sum > 0 ? wsum / sum / BANDS : 0);
    } else {
      row.fill(-100);
      total.push(-100);
      flat.push(0);
      cent.push(0);
    }
    mel.push(row);
  }
  const peak = Math.max(...total);
  // Frames within 40 dB of the loudest: where the sound is.
  const live = total.map((t) => t > peak - 40);
  const liveCount = Math.max(1, live.filter(Boolean).length);
  const out = new Float32Array(SOUND_FEATURES);
  let o = 0;
  const rel = (v: number) => Math.max(-80, v - peak) / 40 + 1;
  // The spectrum where it sounds (shape and how much it changes), and at its start.
  const mean = new Float64Array(BANDS);
  const sq = new Float64Array(BANDS);
  mel.forEach((row, f) => {
    if (!live[f]) return;
    for (let b = 0; b < BANDS; b++) {
      mean[b]! += rel(row[b]!);
      sq[b]! += rel(row[b]!) ** 2;
    }
  });
  for (let b = 0; b < BANDS; b++) out[o++] = mean[b]! / liveCount;
  for (let b = 0; b < BANDS; b++) out[o++] = (rel(mel[0]![b]!) + rel(mel[1]![b]!)) / 2;
  for (let b = 0; b < BANDS; b += 2) {
    const m = (mean[b]! + mean[b + 1]!) / (2 * liveCount);
    out[o++] = Math.sqrt(Math.max(0, (sq[b]! + sq[b + 1]!) / (2 * liveCount) - m * m));
  }
  // How it fades.
  for (const f of ENVELOPE_AT) out[o++] = rel(total[f]!);
  const liveMean = (a: number[]) => a.reduce((s, v, i) => s + (live[i] ? v : 0), 0) / liveCount;
  out[o++] = liveMean(flat);
  out[o++] = liveMean(cent);
  out[o++] = cent[0]!;
  out[o++] = liveCount / FRAMES;
  out[o++] = pitchiness(x, Math.min(Math.round(0.05 * SOUND_RATE), Math.max(0, x.length - 2048)), 1024);
  // The note's harmonics, read in its steady part (after the attack).
  const steady = Math.min(Math.round(0.15 * SOUND_RATE), Math.max(0, x.length - 4096));
  const f0 = pitchOf(x, steady, 1024);
  for (const v of harmonics(x, steady, f0)) out[o++] = v;
  out[o++] = f0 ? 1 : 0;
  // How high (a bass plays low): octaves from A 440.
  out[o++] = f0 ? Math.log2(f0 / 440) / 3 : 0;
  // How fast it starts: samples from 10% to 90% of its peak level (ms, logarithmic).
  let peakAmp = 0,
    peakAt = 0;
  const lookTo = Math.min(x.length, Math.round(0.5 * SOUND_RATE));
  for (let i = 0; i < lookTo; i++)
    if (Math.abs(x[i]!) > peakAmp) {
      peakAmp = Math.abs(x[i]!);
      peakAt = i;
    }
  let t10 = 0;
  while (t10 < peakAt && Math.abs(x[t10]!) < 0.1 * peakAmp) t10++;
  out[o++] = Math.log10(1 + ((peakAt - t10) / SOUND_RATE) * 1000) / 3;
  // How it fades: the level change from 0.2 s to the end of the window, and from its loudest frame to 0.2 s.
  const at02 = Math.round((0.2 * SOUND_RATE) / HOP);
  const loudest = total.indexOf(peak);
  out[o++] = (rel(total[FRAMES - 1]!) - rel(total[at02]!)) / 2;
  out[o++] = (rel(total[at02]!) - rel(total[loudest]!)) / 2;
  if (o !== SOUND_FEATURES) throw new Error('sound features miscounted');
  return out;
}
