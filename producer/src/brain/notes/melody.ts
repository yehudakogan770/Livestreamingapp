// Audio to notes, Melody: a line that plays one note at a time (sung,
// hummed, whistled, a lead synth or a solo instrument) read as notes.
//
// 1. The pitch, every 10 ms: YIN (the cumulative mean normalized difference)
//    on the audio read at 11,025 Hz, 50 Hz to 2 kHz, the dip found between
//    samples on a parabola. How deep the dip is says how sure the pitch is.
// 2. The notes: a Viterbi path over the semitones (and silence). Staying on
//    a note is free, moving costs, so vibrato, a scoop into a note and a
//    wobbly reading stay one note; a real change of note wins within a few
//    frames. The whole line's tuning (a singer a little sharp) is read first
//    and taken out, so notes land on the nearest semitone of the line itself.
// 3. A note played again on the same pitch: split where the level falls away
//    and jumps back up (a new attack).
//
// Pure and synchronous; runs in the notes Worker (worker.ts).

import { Spectrum, resample } from '../sounds/fft';
import { stepModelChances } from '../sounds/drumSteps';
import { ONSET_WEIGHTS } from './onsetWeights';

/** A note found, in seconds from the start of the audio read. */
export interface FoundNote {
  start: number;
  end: number;
  /** MIDI note number. */
  pitch: number;
  /** 1–127. */
  velocity: number;
}

/** The rate the pitch is read at, and the step between readings (10 ms). */
export const PITCH_RATE = 11025;
const HOP = 110;
/** Samples a reading covers (two periods of the lowest pitch). */
const W = 441;
const MIN_HZ = 50;
const MAX_HZ = 2000;
/** YIN's threshold: the first dip under it is the period. */
const THRESHOLD = 0.2;
/** Lowest and highest notes written. */
const LOW_NOTE = 28;
const HIGH_NOTE = 100;

/** The pitch track: one reading a HOP. */
export interface PitchTrack {
  /** Readings a second. */
  rate: number;
  /** MIDI pitch (fractional), NaN where there is no clear pitch. */
  pitch: Float32Array;
  /** How clear the pitch is, 0–1 (1 − YIN's dip). */
  clarity: Float32Array;
  /** Level in dB (RMS over the reading). */
  db: Float32Array;
  /** Each reading's level in ONSET_BANDS (readings x bands, logs against the clip's loud level in each band). */
  bands: Float32Array;
}

/** The bands the onset model hears (Hz). */
export const ONSET_BANDS: [number, number][] = [
  [60, 150],
  [150, 300],
  [300, 600],
  [600, 1200],
  [1200, 2400],
  [2400, 5000],
];

/** Readings around each reading the onset model hears. */
const AROUND = [-6, -4, -3, -2, -1, 0, 1, 2, 3, 4, 6];
/** Numbers the onset model reads per reading. */
export const ONSET_FEATURES = AROUND.length * (ONSET_BANDS.length + 2) + 3;

/** Each reading's band levels (readings x ONSET_BANDS). */
function bandTrack(x: Float32Array, count: number): Float32Array {
  const N = 512;
  const NB = ONSET_BANDS.length;
  const sp = new Spectrum(N);
  const ranges = ONSET_BANDS.map(([lo, hi]) => [Math.max(1, Math.round((lo * N) / PITCH_RATE)), Math.min(N / 2, Math.round((hi * N) / PITCH_RATE))] as const);
  const e = new Float32Array(count * NB);
  for (let f = 0; f < count; f++) {
    const mag = sp.read(x, f * HOP - N / 2);
    for (let b = 0; b < NB; b++) {
      let v = 0;
      for (let k = ranges[b]![0]; k < ranges[b]![1]; k++) v += mag[k]! * mag[k]!;
      e[f * NB + b] = v;
    }
  }
  const col = new Float32Array(count);
  for (let b = 0; b < NB; b++) {
    for (let f = 0; f < count; f++) col[f] = e[f * NB + b]!;
    col.sort();
    const top = col[Math.floor(count * 0.95)] || 1e-12;
    for (let f = 0; f < count; f++) e[f * NB + b] = Math.log(1e-4 + e[f * NB + b]! / top);
  }
  return e;
}

/**
 * The onset model's inputs for every reading: the band levels, the level
 * and the pitch's clarity at the readings around it, and how far the pitch
 * moves across it.
 */
export function onsetFeatures(t: PitchTrack): Float32Array {
  const n = t.pitch.length;
  const NB = ONSET_BANDS.length;
  const F = ONSET_FEATURES;
  const out = new Float32Array(n * F);
  const loud = Float32Array.from(t.db).sort()[Math.floor(n * 0.95)] ?? 0;
  const at = (i: number) => Math.max(0, Math.min(n - 1, i));
  const side = (i: number, from: number, to: number) => {
    let s = 0;
    let c = 0;
    for (let k = from; k <= to; k++) {
      const p = t.pitch[at(i + k)]!;
      if (Number.isFinite(p)) {
        s += p;
        c++;
      }
    }
    return { p: c ? s / c : NaN, c };
  };
  for (let i = 0; i < n; i++) {
    let k = i * F;
    for (const o of AROUND) {
      const j = at(i + o);
      for (let b = 0; b < NB; b++) out[k++] = t.bands[j * NB + b]!;
      out[k++] = Math.max(-60, t.db[j]! - loud) / 10;
      out[k++] = Number.isFinite(t.pitch[j]!) ? t.clarity[j]! : 0;
    }
    const before = side(i, -5, -1);
    const after = side(i, 0, 4);
    out[k++] = Number.isFinite(before.p) && Number.isFinite(after.p) ? Math.min(12, Math.abs(after.p - before.p)) : 0;
    out[k++] = before.c / 5;
    out[k++] = after.c / 5;
  }
  return out;
}

/** The pitch of `mono` (at `rate`) every 10 ms. */
export function pitchTrack(mono: Float32Array, rate: number): PitchTrack {
  const x = resample(mono, rate, PITCH_RATE);
  const tauMin = Math.floor(PITCH_RATE / MAX_HZ);
  const tauMax = Math.ceil(PITCH_RATE / MIN_HZ);
  const count = Math.max(1, Math.ceil(x.length / HOP));
  const pitch = new Float32Array(count).fill(NaN);
  const clarity = new Float32Array(count);
  const db = new Float32Array(count).fill(-120);
  const d = new Float64Array(tauMax + 2);
  const raw = new Float64Array(tauMax + 2);
  // A window of W + tauMax around the reading's middle.
  for (let f = 0; f < count; f++) {
    const s = f * HOP - (W >> 1);
    if (s < 0 || s + W + tauMax + 1 >= x.length) {
      // Near the ends: the level only.
      let e = 0;
      let n = 0;
      for (let i = Math.max(0, s); i < Math.min(x.length, s + W); i++, n++) e += x[i]! * x[i]!;
      db[f] = 10 * Math.log10(e / Math.max(1, n) + 1e-12);
      continue;
    }
    let e = 0;
    for (let i = 0; i < W; i++) e += x[s + i]! * x[s + i]!;
    db[f] = 10 * Math.log10(e / W + 1e-12);
    if (db[f]! < -70) continue;
    // The difference function by running sums: d(τ) = Σ x² + Σ x(τ)² − 2 Σ x·x(τ).
    let e2 = 0;
    for (let i = 0; i < W; i++) e2 += x[s + i + 1]! * x[s + i + 1]!;
    let sum = 0;
    d[0] = 1;
    for (let tau = 1; tau <= tauMax + 1; tau++) {
      if (tau > 1) e2 += x[s + W + tau - 1]! * x[s + W + tau - 1]! - x[s + tau - 1]! * x[s + tau - 1]!;
      let ac = 0;
      for (let i = 0; i < W; i++) ac += x[s + i]! * x[s + i + tau]!;
      const v = Math.max(0, e + e2 - 2 * ac);
      raw[tau] = v;
      sum += v;
      d[tau] = sum > 0 ? (v * tau) / sum : 1;
    }
    // The first dip under the threshold, its depth read between samples (a
    // high note's period falls between two lags, and the dip at the nearest
    // one can look shallow).
    let best = -1;
    let depth = 1;
    for (let tau = tauMin + 1; tau < tauMax; tau++) {
      if (d[tau]! > d[tau - 1]! || d[tau]! > d[tau + 1]!) continue;
      const dn = d[tau - 1]! - 2 * d[tau]! + d[tau + 1]!;
      const v = dn > 0 ? d[tau]! - (d[tau - 1]! - d[tau + 1]!) ** 2 / (8 * dn) : d[tau]!;
      if (v < THRESHOLD) {
        best = tau;
        depth = Math.max(0, v);
        break;
      }
    }
    if (best < 0) {
      // No dip under the threshold: the deepest one, marked unsure.
      for (let tau = tauMin; tau <= tauMax; tau++)
        if (d[tau]! < depth) {
          depth = d[tau]!;
          best = tau;
        }
    }
    if (best <= tauMin || best >= tauMax) continue;
    const a = raw[best - 1]!;
    const b = raw[best]!;
    const c = raw[best + 1]!;
    const den = a - 2 * b + c;
    const period = den > 0 ? best + (0.5 * (a - c)) / den : best;
    const p = 69 + 12 * Math.log2(PITCH_RATE / period / 440);
    clarity[f] = Math.max(0, 1 - depth);
    if (p >= LOW_NOTE - 1 && p <= HIGH_NOTE + 1) pitch[f] = p;
  }
  return { rate: PITCH_RATE / HOP, pitch, clarity, db, bands: bandTrack(x, count) };
}

/** The line's own tuning: how far (−0.5 … 0.5 semitone) its steady notes sit from the semitones. */
export function lineTuning(t: PitchTrack, voiced: Uint8Array): number {
  let cs = 0;
  let sn = 0;
  for (let i = 1; i < t.pitch.length - 1; i++) {
    if (!voiced[i] || !voiced[i - 1] || !voiced[i + 1]) continue;
    const p = t.pitch[i]!;
    // Steady readings only (not a slide between notes).
    if (Math.abs(t.pitch[i + 1]! - t.pitch[i - 1]!) > 0.3) continue;
    const a = 2 * Math.PI * (p - Math.round(p));
    cs += Math.cos(a);
    sn += Math.sin(a);
  }
  if (Math.hypot(cs, sn) < 1e-9) return 0;
  return Math.atan2(sn, cs) / (2 * Math.PI);
}

export interface MelodyOptions {
  /** How sure a reading must be to count as pitched (0–1). */
  clarity?: number;
  /** Shortest note kept (seconds). */
  minLength?: number;
}

/** Whether each reading has a pitch: clear enough and loud enough (against the line's loud readings). */
export function voicedReadings(t: PitchTrack, minClarity = 0.6): Uint8Array {
  const n = t.db.length;
  const sorted = Float32Array.from(t.db).sort();
  const loud = sorted[Math.floor(n * 0.95)] ?? -120;
  const floor = Math.max(-65, loud - 38);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Number.isFinite(t.pitch[i]!) && t.clarity[i]! >= minClarity && t.db[i]! > floor ? 1 : 0;
  return out;
}

/**
 * The notes of a one-note-at-a-time line in `mono` (at `rate`), in seconds
 * from its start.
 */
export function melodyNotes(mono: Float32Array, rate: number, opts: MelodyOptions = {}): FoundNote[] {
  const t = pitchTrack(mono, rate);
  return notesFromTrack(t, opts);
}

/** The notes of a pitch track (melodyNotes without the reading). */
export function notesFromTrack(t: PitchTrack, opts: MelodyOptions = {}): FoundNote[] {
  const n = t.pitch.length;
  if (!n) return [];
  const voiced = voicedReadings(t, opts.clarity ?? 0.6);
  // Single readings that disagree with both neighbors by an octave or so are
  // a misread (the reading jumps an octave for one frame).
  const p = Float32Array.from(t.pitch);
  for (let i = 1; i < n - 1; i++) {
    if (!voiced[i] || !voiced[i - 1] || !voiced[i + 1]) continue;
    if (Math.abs(p[i]! - p[i - 1]!) > 5 && Math.abs(p[i]! - p[i + 1]!) > 5 && Math.abs(p[i - 1]! - p[i + 1]!) < 1.5) p[i] = (p[i - 1]! + p[i + 1]!) / 2;
  }
  const tuning = lineTuning({ ...t, pitch: p }, voiced);
  // Viterbi over LOW_NOTE … HIGH_NOTE and silence (state S).
  const S = HIGH_NOTE - LOW_NOTE + 1;
  const SIL = S;
  const SIGMA = 0.42;
  const CHANGE = 7;
  const TO_SILENCE = 2.5;
  const emit = new Float32Array(S + 1);
  let score = new Float64Array(S + 1);
  const back = new Int16Array(n * (S + 1));
  const cost = (i: number) => {
    if (!voiced[i]) {
      emit.fill(9);
      emit[SIL] = 0;
      return;
    }
    const v = p[i]! - tuning;
    const sure = Math.min(1, 0.4 + t.clarity[i]!);
    for (let s = 0; s < S; s++) {
      const dv = Math.abs(v - (LOW_NOTE + s));
      // Vibrato and slides: past a semitone and a half, the cost grows more slowly.
      const e = dv < 1.5 ? dv : 1.5 + (dv - 1.5) * 0.3;
      emit[s] = ((e * e) / (2 * SIGMA * SIGMA)) * sure;
    }
    emit[SIL] = 4 + 4 * sure;
  };
  cost(0);
  for (let s = 0; s <= S; s++) score[s] = -emit[s]!;
  for (let i = 1; i < n; i++) {
    cost(i);
    let best = 0;
    for (let s = 1; s < S; s++) if (score[s]! > score[best]!) best = s;
    const next = new Float64Array(S + 1);
    for (let s = 0; s < S; s++) {
      // Stay, come from the best other note, or start after silence.
      let v = score[s]!;
      let from = s;
      if (score[best]! - CHANGE > v) [v, from] = [score[best]! - CHANGE, best];
      if (score[SIL]! - TO_SILENCE > v) [v, from] = [score[SIL]! - TO_SILENCE, SIL];
      next[s] = v - emit[s]!;
      back[i * (S + 1) + s] = from;
    }
    {
      let v = score[SIL]!;
      let from = SIL;
      if (score[best]! - TO_SILENCE > v) [v, from] = [score[best]! - TO_SILENCE, best];
      next[SIL] = v - emit[SIL]!;
      back[i * (S + 1) + SIL] = from;
    }
    score = next;
  }
  const path = new Int16Array(n);
  let c = 0;
  for (let s = 1; s <= S; s++) if (score[s]! > score[c]!) c = s;
  for (let i = n - 1; i >= 0; i--) {
    path[i] = c;
    c = back[i * (S + 1) + c]!;
  }
  // Runs of one note.
  const runs: { a: number; b: number; pitch: number }[] = [];
  for (let i = 0; i < n;) {
    if (path[i] === SIL) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && path[j + 1] === path[i]) j++;
    runs.push({ a: i, b: j, pitch: LOW_NOTE + path[i]! });
    i = j + 1;
  }
  return notesFromRuns(t, runs, onsetChances(t), opts.minLength ?? 0.05);
}

/** The onset model's chance, at each reading, that a note starts there. */
export function onsetChances(t: PitchTrack): Float32Array {
  const n = t.pitch.length;
  if (!ONSET_WEIGHTS.layers.length) return new Float32Array(n);
  return stepModelChances(ONSET_WEIGHTS, onsetFeatures(t), n, ONSET_FEATURES);
}

/** Readings where the onset model is sure a note starts (its chance's peaks over 0.5). */
export function onsetPeaks(p: Float32Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < p.length; i++) {
    if (p[i]! < 0.5) continue;
    let top = true;
    for (let k = Math.max(0, i - 4); k <= Math.min(p.length - 1, i + 4) && top; k++) if (p[k]! > p[i]! || (p[k] === p[i] && k < i)) top = false;
    if (top) out.push(i);
  }
  return out;
}

/**
 * Notes from the runs of one pitch and the onset model: a run starts where
 * a note's attack is heard near it; a run is split where a note is played
 * again; two runs of one pitch with only a short gap and no attack between
 * are one note (a wobble in the reading, a tremolo); a short run with no
 * attack of its own is a slip of the reading.
 */
function notesFromRuns(t: PitchTrack, runs: { a: number; b: number; pitch: number }[], chance: Float32Array, minLen: number): FoundNote[] {
  const n = t.pitch.length;
  const hop = 1 / t.rate;
  const peaks = onsetPeaks(chance);
  const isPeak = new Uint8Array(n);
  for (const p of peaks) isPeak[p] = 1;
  const peakIn = (a: number, b: number) => {
    let best = -1;
    for (let k = Math.max(0, a); k <= Math.min(n - 1, b); k++) if (isPeak[k] && (best < 0 || chance[k]! > chance[best]!)) best = k;
    return best;
  };
  // Join runs of one pitch split by a short gap with no attack.
  const joined: typeof runs = [];
  for (const r of runs) {
    const last = joined[joined.length - 1];
    if (last && last.pitch === r.pitch && r.a - last.b <= 9 && peakIn(r.a - 6, r.a + 3) < 0) last.b = r.b;
    else joined.push({ ...r });
  }
  // A short run right before another note is that note's attack (a breathy
  // start read an octave off, a scoop): it goes to the note.
  for (let k = joined.length - 2; k >= 0; k--) {
    const r = joined[k]!;
    const next = joined[k + 1]!;
    if ((r.b - r.a + 1) * hop < 0.09 && next.a - r.b <= 2 && next.b - next.a > r.b - r.a) {
      next.a = r.a;
      joined.splice(k, 1);
    }
  }
  const loud = Float32Array.from(t.db).sort()[Math.floor(n * 0.95)] ?? 0;
  const out: FoundNote[] = [];
  let prevEnd = 0;
  for (const r of joined) {
    // The attack near the run's start (up to 100 ms before it, 40 ms after).
    const at = peakIn(r.a - 10, r.a + 4);
    let a = at >= 0 ? Math.max(at, prevEnd) : r.a;
    const starts = [a];
    // Played again: a sure attack, out of a dip in the level.
    for (const p of peaks) {
      if (p <= starts[starts.length - 1]! + 5 || p >= r.b - 3 || chance[p]! < 0.6) continue;
      let held = -120;
      for (let q = starts[starts.length - 1]!; q < p - 5; q++) held = Math.max(held, t.db[q]!);
      let dip = 0;
      for (let q = p - 6; q < p; q++) dip = Math.min(dip, t.db[q]! - held);
      if (dip < -3) starts.push(p);
    }
    const supported = at >= 0;
    for (let k = 0; k < starts.length; k++) {
      a = starts[k]!;
      const b = k + 1 < starts.length ? starts[k + 1]! - 1 : r.b;
      const len = (b - a + 1) * hop;
      if (len < (supported || k > 0 ? minLen * 0.8 : Math.max(minLen, 0.08))) continue;
      let peak = -120;
      for (let q = a; q <= b; q++) peak = Math.max(peak, t.db[q]!);
      out.push({ start: a * hop, end: (b + 1) * hop, pitch: r.pitch, velocity: Math.max(30, Math.min(127, Math.round(100 + (peak - loud) * 2))) });
    }
    prevEnd = r.b + 1;
  }
  return out;
}
