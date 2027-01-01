// Vocal pitch correction (Tune on an audio clip): every sung note is moved
// to the nearest note of the song's key and scale, as Auto-Tune and Melodyne
// do. Speed sets how quickly a note is pulled in (0: at once, the hard-tuned
// sound; up to 1: slowly, so slides and vibrato stay natural) and Amount how
// far (1: all the way).
//
// The pitch is found with YIN on the voice read at 8 kHz (stretch.ts's
// resampler, every 10 ms), and moved with TD-PSOLA: one short slice per
// period of the voice, laid down closer together or further apart. The
// slices keep the shape of the voice's spectrum (its formants), so a moved
// note still sounds like the same singer. Breaths, "s" and "t" sounds and
// silence (no clear pitch) are kept exactly as recorded. Pure and
// synchronous; jobs.ts runs it on a thread of its own.

import { resample } from '../stretch/stretch';

export interface TuneSettings {
  /** The key's root (0 = C … 11 = B). */
  root: number;
  /** The scale's notes in semitones above the root. */
  steps: readonly number[];
  /** 0–1: how far each note is pulled to the scale (1: all the way). */
  amount: number;
  /** 0–1: how slowly it is pulled (0: at once, hard tune; 1: natural). */
  speed: number;
  /** Semitones the clip is transposed after tuning (the scale is moved the other way, so it lands in key). */
  shift?: number;
}

export interface TuneJob extends TuneSettings {
  channels: Float32Array[];
  rate: number;
}

/** Rate the pitch is found at, and the step between readings. */
const DETECT_RATE = 8000;
const HOP = 80;
/** Lowest and highest pitch a voice is read at (Hz). */
const MIN_HZ = 70;
const MAX_HZ = 1000;
/** Samples (at DETECT_RATE) a pitch is read over, and the readings from a frame's start to its middle. */
const W = 256;
const CENTER = Math.round(W / 2 / HOP);
/** YIN's threshold: lower is stricter about what has a pitch. */
const YIN_THRESHOLD = 0.15;
/** Most the pull can take (seconds) at Speed 1. */
const MAX_TAU = 0.4;

/** A reading every HOP samples at DETECT_RATE: the pitch in Hz, or 0 where there is none. */
export function detectPitch(mono: Float32Array, rate: number): Float32Array {
  const step = rate / DETECT_RATE;
  const n = Math.max(1, Math.floor(mono.length / step));
  const x = Math.abs(step - 1) < 1e-6 ? mono : resample(mono, step, n);
  const tauMin = Math.floor(DETECT_RATE / MAX_HZ);
  const tauMax = Math.ceil(DETECT_RATE / MIN_HZ);
  const frames = Math.max(0, Math.floor((x.length - W - tauMax) / HOP) + 1);
  const out = new Float32Array(Math.max(1, Math.ceil(x.length / HOP)));
  // Quiet frames (well under the loudest) have no pitch: breaths, room noise.
  let peak = 0;
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    const s = f * HOP;
    for (let i = 0; i < W; i++) e += x[s + i]! * x[s + i]!;
    energy[f] = e / W;
    peak = Math.max(peak, energy[f]!);
  }
  const floor = Math.max(1e-8, peak * 10 ** (-45 / 10));
  const d = new Float32Array(tauMax + 2);
  const raw = new Float32Array(tauMax + 2);
  for (let f = 0; f < frames; f++) {
    if (energy[f]! < floor) continue;
    const s = f * HOP;
    // The difference function, then its cumulative mean normalized form.
    d[0] = 1;
    let sum = 0;
    for (let tau = 1; tau <= tauMax + 1; tau++) {
      let acc = 0;
      for (let i = 0; i < W; i++) {
        const v = x[s + i]! - x[s + i + tau]!;
        acc += v * v;
      }
      raw[tau] = acc;
      sum += acc;
      d[tau] = sum > 0 ? (acc * tau) / sum : 1;
    }
    let best = -1;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (d[tau]! < YIN_THRESHOLD) {
        while (tau + 1 <= tauMax && d[tau + 1]! < d[tau]!) tau++;
        best = tau;
        break;
      }
    }
    if (best < 0) continue;
    // Between samples: the bottom of a parabola through the dip of the plain difference (no lean toward longer periods).
    const a = raw[best - 1]!;
    const b = raw[best]!;
    const c = raw[best + 1]!;
    const den = a - 2 * b + c;
    const t = den > 0 ? best + (0.5 * (a - c)) / den : best;
    // Then exactly, on the audio itself: the same dip at the full rate.
    const period = refine(mono, Math.round(s * step), Math.round(W * step), t * step) / step;
    // The reading belongs to the middle of the frame it was read over.
    const at = f + CENTER;
    if (at < out.length) out[at] = DETECT_RATE / period;
  }
  return smoothReadings(out);
}

/** The period (samples, fractional) of `x` near `guess`, over `w` samples from `from`. */
function refine(x: Float32Array, from: number, w: number, guess: number): number {
  const g = Math.round(guess);
  if (g < 2 || from + w + g + 1 >= x.length) return guess;
  const diff = (tau: number) => {
    let acc = 0;
    for (let i = from; i < from + w; i++) {
      const v = x[i]! - x[i + tau]!;
      acc += v * v;
    }
    return acc;
  };
  // Down the slope to the bottom of the dip (a step or two at most).
  let c = g;
  let dc = diff(c);
  for (let n = 0; n < 3; n++) {
    const l = diff(c - 1);
    const r = diff(c + 1);
    if (l < dc && l <= r) {
      c--;
      dc = l;
    } else if (r < dc) {
      c++;
      dc = r;
    } else {
      const den = l - 2 * dc + r;
      return den > 0 ? c + (0.5 * (l - r)) / den : c;
    }
  }
  return guess;
}

/** One reading that disagrees with both neighbors is taken out (a jump an octave off, a click); gaps of one reading are filled. */
function smoothReadings(f0: Float32Array): Float32Array {
  const out = f0.slice();
  for (let i = 1; i < f0.length - 1; i++) {
    const p = f0[i - 1]!;
    const c = f0[i]!;
    const n = f0[i + 1]!;
    if (c > 0 && p > 0 && n > 0) {
      const off = (x: number) => Math.abs(12 * Math.log2(c / x));
      if (off(p) > 3 && off(n) > 3 && Math.abs(12 * Math.log2(p / n)) < 1.5) out[i] = Math.sqrt(p * n);
    } else if (c === 0 && p > 0 && n > 0 && Math.abs(12 * Math.log2(p / n)) < 1) out[i] = Math.sqrt(p * n);
    else if (c > 0 && p === 0 && n === 0) out[i] = 0;
  }
  return out;
}

/** MIDI note number (fractional) of `hz`. */
export function hzToNote(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

/** The scale note (fractional only by `shift`) nearest to note `m`. */
export function nearestScaleNote(m: number, root: number, steps: readonly number[], shift = 0): number {
  const base = m - root + shift;
  const oct = Math.floor(base / 12);
  let best = m;
  let gap = Infinity;
  for (let o = oct - 1; o <= oct + 1; o++)
    for (const s of steps) {
      const note = o * 12 + s + root - shift;
      const g = Math.abs(note - m);
      if (g < gap) {
        gap = g;
        best = note;
      }
    }
  return best;
}

/**
 * The correction (semitones) for each reading of `f0` (readings every
 * `hop` seconds): the pull to the scale note held, smoothed by Speed,
 * times Amount; 0 where there is no pitch.
 */
export function corrections(f0: Float32Array, hop: number, s: TuneSettings): Float32Array {
  const out = new Float32Array(f0.length);
  const tau = MAX_TAU * s.speed * s.speed;
  const k = tau > 0 ? 1 - Math.exp(-hop / tau) : 1;
  const amount = Math.max(0, Math.min(1, s.amount));
  let target: number | null = null;
  let pull = 0;
  for (let i = 0; i < f0.length; i++) {
    const hz = f0[i]!;
    if (!(hz > 0)) {
      target = null;
      pull = 0;
      continue;
    }
    const m = hzToNote(hz);
    const near = nearestScaleNote(m, s.root, s.steps, s.shift ?? 0);
    // The note held stays until the voice is clearly nearer another (no flipping between two).
    if (target === null || Math.abs(m - target) > Math.abs(m - near) + 0.3) {
      // A new note is pulled from where it starts (hard tune jumps there at once).
      if (target === null) pull = k >= 1 ? near - m : 0;
      target = near;
    }
    pull += (target - m - pull) * k;
    out[i] = amount * pull;
  }
  return out;
}

/** The correction (semitones) at sample `i` of the audio, between readings. */
function shiftAt(corr: Float32Array, samplesPerReading: number, i: number): number {
  const p = i / samplesPerReading;
  const a = Math.floor(p);
  if (a < 0) return corr[0] ?? 0;
  if (a >= corr.length - 1) return corr[corr.length - 1] ?? 0;
  const f = p - a;
  return corr[a]! * (1 - f) + corr[a + 1]! * f;
}

/** Each voiced stretch of the audio (samples), with its period at every reading. */
interface Voiced {
  from: number;
  to: number;
}

function voicedRuns(f0: Float32Array, spr: number, length: number): Voiced[] {
  const runs: Voiced[] = [];
  let start = -1;
  for (let i = 0; i <= f0.length; i++) {
    const on = i < f0.length && f0[i]! > 0;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      // Two readings at least (20 ms) are worth moving.
      if (i - start >= 2) runs.push({ from: Math.floor(start * spr), to: Math.min(length, Math.floor(i * spr)) });
      start = -1;
    }
  }
  return runs;
}

/** The period (samples) at sample `i`. */
function periodAt(f0: Float32Array, spr: number, rate: number, i: number): number {
  const r = Math.min(f0.length - 1, Math.max(0, Math.round(i / spr)));
  let hz = f0[r]!;
  // At a run's edge a reading may be 0: the nearest one with a pitch.
  for (let d = 1; !(hz > 0) && d < 4; d++) hz = f0[Math.min(f0.length - 1, r + d)]! || f0[Math.max(0, r - d)]!;
  return rate / (hz > 0 ? hz : 150);
}

/** Pitch marks in a voiced run: one a period, each on the period's highest point. */
function pitchMarks(mono: Float32Array, run: Voiced, f0: Float32Array, spr: number, rate: number): number[] {
  const marks: number[] = [];
  const p0 = periodAt(f0, spr, rate, run.from);
  let best = run.from;
  for (let i = run.from; i < Math.min(run.to, run.from + p0); i++) if (mono[i]! > mono[best]!) best = i;
  marks.push(best);
  for (;;) {
    const last = marks[marks.length - 1]!;
    const p = periodAt(f0, spr, rate, last);
    const guess = Math.round(last + p);
    if (guess >= run.to) break;
    const w = Math.max(1, Math.round(p * 0.15));
    let at = guess;
    for (let i = Math.max(last + 1, guess - w); i <= Math.min(run.to - 1, guess + w); i++) if (mono[i]! > mono[at]!) at = i;
    marks.push(at);
  }
  return marks;
}

/** Seconds between pitch readings (detectPitch). */
export const READING_SECONDS = HOP / DETECT_RATE;

/** Samples of audio at `rate` between pitch readings. */
export function samplesPerReading(rate: number): number {
  return (HOP * rate) / DETECT_RATE;
}

/** The sample of `x` at fractional position `p` (linear, 0 outside). */
function sampleAt(x: Float32Array, p: number): number {
  const i = Math.floor(p);
  if (i < 0 || i + 1 >= x.length) return i >= 0 && i < x.length ? x[i]! : 0;
  const f = p - i;
  return x[i]! * (1 - f) + x[i + 1]! * f;
}

/**
 * The voice (every channel) with each voiced run's pitch moved by `corr`
 * (TD-PSOLA). `formants` false moves the voice's spectrum shape with the
 * pitch as well (each slice is read faster or slower, as a sampler would).
 */
export function psola(
  channels: Float32Array[],
  mono: Float32Array,
  rate: number,
  f0: Float32Array,
  corr: Float32Array,
  spr: number,
  formants = true,
): Float32Array[] {
  const out = channels.map((c) => c.slice());
  const len = mono.length;
  for (const run of voicedRuns(f0, spr, len)) {
    const marks = pitchMarks(mono, run, f0, spr, rate);
    if (marks.length < 3) continue;
    // Nothing to hear moved here (under 3 cents): kept as it is.
    let most = 0;
    for (let i = run.from; i < run.to; i += Math.max(1, Math.floor(spr))) most = Math.max(most, Math.abs(shiftAt(corr, spr, i)));
    if (most < 0.03) continue;
    const pad = Math.ceil(periodAt(f0, spr, rate, run.from) * 2);
    const a = Math.max(0, run.from - pad);
    const b = Math.min(len, run.to + pad);
    const acc = channels.map(() => new Float32Array(b - a));
    const weight = new Float32Array(b - a);
    // Synthesis marks, a period of the moved pitch apart, each laying the slice of the nearest analysis mark.
    let t = marks[0]!;
    let j = 0;
    while (t < marks[marks.length - 1]!) {
      while (j + 1 < marks.length && Math.abs(marks[j + 1]! - t) <= Math.abs(marks[j]! - t)) j++;
      const m = marks[j]!;
      // The slice reaches back to the mark before and on to the mark after (two periods, each side its own).
      const prev = Math.max(8, j > 0 ? m - marks[j - 1]! : marks[j + 1]! - m);
      const next = Math.max(8, j + 1 < marks.length ? marks[j + 1]! - m : prev);
      const ts = Math.round(t);
      const ratio = 2 ** (shiftAt(corr, spr, t) / 12);
      if (formants || Math.abs(ratio - 1) < 1e-4) {
        for (let k = -prev + 1; k < next; k++) {
          const src = m + k;
          const dst = ts + k - a;
          if (src < 0 || src >= len || dst < 0 || dst >= acc[0]!.length) continue;
          const w = 0.5 + 0.5 * Math.cos((Math.PI * k) / (k < 0 ? prev : next));
          weight[dst]! += w;
          for (let c = 0; c < channels.length; c++) acc[c]![dst]! += w * channels[c]![src]!;
        }
      } else {
        // The slice read `ratio` times as fast: shorter (or longer) by as much, its spectrum moved with the pitch.
        const pv = prev / ratio;
        const nx = next / ratio;
        for (let k = Math.ceil(-pv + 1e-9); k < nx; k++) {
          const src = m + k * ratio;
          const dst = ts + k - a;
          if (src < 0 || src >= len - 1 || dst < 0 || dst >= acc[0]!.length) continue;
          const w = 0.5 + 0.5 * Math.cos((Math.PI * k) / (k < 0 ? pv : nx));
          weight[dst]! += w;
          for (let c = 0; c < channels.length; c++) acc[c]![dst]! += w * sampleAt(channels[c]!, src);
        }
      }
      t += next / ratio;
    }
    // Laid back in: the moved voice where the slices cover it, faded with the recording at the edges (5 ms).
    const fade = Math.max(1, Math.round(rate * 0.005));
    const first = marks[0]!;
    const lastMark = marks[marks.length - 1]!;
    for (let i = first; i < lastMark; i++) {
      const w = weight[i - a]!;
      if (w < 0.25) continue;
      const edge = Math.min(1, (i - first) / fade, (lastMark - i) / fade);
      for (let c = 0; c < channels.length; c++) {
        const moved = acc[c]![i - a]! / w;
        out[c]![i] = channels[c]![i]! * (1 - edge) + moved * edge;
      }
    }
  }
  return out;
}

/** Every channel of `job`, pitch-corrected to its key and scale. `onProgress` gets 0–1. */
export function tuneAudio(job: TuneJob, onProgress?: (done: number) => void): Float32Array[] {
  const { channels, rate } = job;
  if (!channels.length || !channels[0]!.length) return channels.map((c) => c.slice());
  const len = channels[0]!.length;
  const mono = new Float32Array(len);
  for (const c of channels) for (let i = 0; i < len; i++) mono[i]! += c[i]! / channels.length;
  onProgress?.(0.05);
  const f0 = detectPitch(mono, rate);
  onProgress?.(0.6);
  const spr = (HOP * rate) / DETECT_RATE;
  const corr = corrections(f0, HOP / DETECT_RATE, job);
  const out = psola(channels, mono, rate, f0, corr, spr);
  onProgress?.(1);
  return out;
}
