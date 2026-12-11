// Cutting a recording into slices: where each hit starts (transients, with a
// sensitivity), equal parts, a beat grid at a tempo, or markers placed by hand.
// A slice list is the markers between the kept part's start and end: slice i
// runs from marker i−1 (the start for the first) to marker i (the end for
// the last). Markers are frames of the original recording.

import { MAX_SLICES } from '../../formats/sounds/samplerDoc';
import { mono, zeroCrossing, type Clip } from './clip';

export { MAX_SLICES };

export interface Slice {
  start: number;
  /** Exclusive. */
  end: number;
}

/** The shortest slice, in seconds (markers closer than this are not made). */
export const MIN_SLICE_SECONDS = 0.02;

/** The slices markers make of [start, end). */
export function slicesOf(markers: readonly number[], start: number, end: number): Slice[] {
  const cuts = markers.filter((m) => m > start && m < end);
  const out: Slice[] = [];
  let a = start;
  for (const m of cuts) {
    out.push({ start: a, end: m });
    a = m;
  }
  out.push({ start: a, end });
  return out;
}

/** Markers kept tidy: inside (start, end), rising, at least `minGap` apart, no more than make MAX_SLICES slices. */
export function tidyMarkers(markers: readonly number[], start: number, end: number, minGap: number): number[] {
  const out: number[] = [];
  let last = start;
  for (const m of [...markers].map(Math.round).sort((a, b) => a - b)) {
    if (m - last < minGap || end - m < minGap) continue;
    out.push(m);
    last = m;
    if (out.length >= MAX_SLICES - 1) break;
  }
  return out;
}

/** `n` equal slices of [start, end) (2–32). */
export function equalMarkers(start: number, end: number, n: number): number[] {
  const parts = Math.max(1, Math.min(32, Math.round(n)));
  const len = (end - start) / parts;
  return Array.from({ length: parts - 1 }, (_, i) => Math.round(start + (i + 1) * len));
}

/** A slice every `step` beats at `bpm`, counted from the start. */
export function gridMarkers(start: number, end: number, rate: number, bpm: number, step: number): number[] {
  const every = (60 / Math.max(1, bpm)) * Math.max(1 / 64, step) * rate;
  const out: number[] = [];
  for (let k = 1; start + k * every < end - 1 && out.length < MAX_SLICES - 1; k++) out.push(Math.round(start + k * every));
  return out;
}

/**
 * Where the hits start in [start, end): an onset curve (the rise in loudness
 * of the sound with its highs lifted, in dB, frame by frame), peaks above a
 * threshold that follows the music (its local median) and is lower the more
 * sensitive, at least a short gap apart; each found hit is moved back to the
 * quiet just before it and onto a zero crossing. `sensitivity` is 0–1.
 */
export function detectTransients(c: Clip, start: number, end: number, sensitivity: number): number[] {
  const rate = c.rate;
  const x = mono(c, start, end);
  const hop = Math.max(32, Math.round(rate * 0.0029));
  const win = hop * 2;
  const frames = Math.floor((x.length - win) / hop) + 1;
  if (frames < 3) return [];
  // Loudness per frame (after a first difference, which lifts the highs: a hit's start is bright).
  const e = new Float32Array(frames);
  let peak = 0;
  for (let f = 0; f < frames; f++) {
    let s = 0;
    const a = f * hop;
    for (let i = a + 1; i < a + win; i++) {
      const d = x[i]! - 0.9 * x[i - 1]!;
      s += d * d;
    }
    e[f] = s / win;
    peak = Math.max(peak, e[f]!);
  }
  if (peak <= 1e-12) return [];
  const sens = Math.max(0, Math.min(1, sensitivity));
  const db = Array.from(e, (v) => 10 * Math.log10(Math.max(v, peak * 1e-9)));
  const peakDb = 10 * Math.log10(peak);
  // Frames this far under the loudest are silence (more sensitive: quieter hits count).
  const gate = peakDb - (12 + 43 * sens);
  // The rise into each frame from the quietest of the few frames before it.
  const look = 3;
  const onset = new Float32Array(frames);
  for (let f = 1; f < frames; f++) {
    let before = Infinity;
    for (let k = Math.max(0, f - look); k < f; k++) before = Math.min(before, db[k]!);
    onset[f] = db[f]! >= gate ? Math.max(0, db[f]! - before) : 0;
  }
  // The threshold: a fixed rise (lower when more sensitive) above what is usual around here.
  const rise = 2 + (1 - sens) * 14;
  const med = Math.round(0.1 * (rate / hop));
  const minGap = Math.round((0.03 + (1 - sens) * 0.09) * (rate / hop));
  const found: number[] = [];
  let lastF = -Infinity;
  for (let f = 1; f < frames - 1; f++) {
    const v = onset[f]!;
    if (v < rise || v < onset[f - 1]! || v < onset[f + 1]!) continue;
    const around: number[] = [];
    for (let k = Math.max(0, f - med); k <= Math.min(frames - 1, f + med); k++) around.push(onset[k]!);
    around.sort((a, b) => a - b);
    const m = around[Math.floor(around.length / 2)]!;
    if (v < m + rise) continue;
    if (f - lastF < minGap) {
      // Two peaks close together: keep the stronger.
      const prev = found[found.length - 1];
      if (prev !== undefined && v > onset[lastF]!) {
        found[found.length - 1] = f;
        lastF = f;
      }
      continue;
    }
    found.push(f);
    lastF = f;
  }
  // Back to the quiet just before each hit, then onto a zero crossing.
  const out: number[] = [];
  for (const f of found) {
    let g = f;
    while (g > 0 && f - g < look + 1 && db[g - 1]! < db[g]!) g--;
    // The first sample of the rise within that frame.
    const a = g * hop;
    const b = Math.min(x.length, (f + 1) * hop + win);
    let pk = 0;
    for (let i = a; i < b; i++) pk = Math.max(pk, Math.abs(x[i]!));
    let at = a;
    const th = pk * 0.1;
    while (at < b && Math.abs(x[at]!) < th) at++;
    at = Math.max(0, at - Math.round(rate * 0.001));
    const frame = start + at;
    out.push(zeroCrossing(c, frame, Math.round(rate * 0.001)));
  }
  // A hit right at the start is the first slice's own start.
  const minFrames = Math.round(MIN_SLICE_SECONDS * rate);
  return tidyMarkers(
    out.filter((m) => m - start >= minFrames),
    start,
    end,
    minFrames,
  );
}

// ---- Markers by hand ---------------------------------------------------------------------

/** Add a marker at `at` (refused, the same list back, where it would make a slice too short or too many slices). */
export function addMarker(markers: readonly number[], at: number, start: number, end: number, rate: number): number[] {
  const min = Math.round(MIN_SLICE_SECONDS * rate);
  const m = Math.round(at);
  if (markers.length >= MAX_SLICES - 1 || m - start < min || end - m < min || markers.some((x) => Math.abs(x - m) < min)) return [...markers];
  return [...markers, m].sort((a, b) => a - b);
}

/** Move marker `i` to `at`, kept between its neighbors. */
export function moveMarker(markers: readonly number[], i: number, at: number, start: number, end: number, rate: number): number[] {
  if (i < 0 || i >= markers.length) return [...markers];
  const min = Math.round(MIN_SLICE_SECONDS * rate);
  const lo = (i > 0 ? markers[i - 1]! : start) + min;
  const hi = (i < markers.length - 1 ? markers[i + 1]! : end) - min;
  if (hi < lo) return [...markers];
  const out = [...markers];
  out[i] = Math.round(Math.max(lo, Math.min(hi, at)));
  return out;
}

export function removeMarker(markers: readonly number[], i: number): number[] {
  return markers.filter((_, k) => k !== i);
}

/** The slice that frame `at` is in (−1 outside [start, end)). */
export function sliceAt(markers: readonly number[], start: number, end: number, at: number): number {
  if (at < start || at >= end) return -1;
  let i = 0;
  for (const m of markers) {
    if (m > start && m < end && at >= m) i++;
  }
  return i;
}

/** Markers that apply to [start, end) (a trim leaves the ones outside it aside). */
export function markersIn(markers: readonly number[], start: number, end: number): number[] {
  return markers.filter((m) => m > start && m < end);
}

export function clipMinGap(c: Clip): number {
  return Math.round(MIN_SLICE_SECONDS * c.rate);
}

