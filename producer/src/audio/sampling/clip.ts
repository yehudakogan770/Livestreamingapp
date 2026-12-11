// The Sampler's audio: a recording as float channels (one or two), and the
// edits made to it (trim, fades, gain, normalize, reverse, loop crossfade),
// all as plain functions on arrays so they are the same when heard, when kept
// and in the tests. Nothing here needs Web Audio.

import type { PcmSample } from '../../formats/sounds/types';
import type { FadeShape, SampleEdit } from '../../formats/sounds/samplerDoc';

export interface Clip {
  rate: number;
  /** One (mono) or two (stereo) channels of the same length. */
  channels: Float32Array[];
}

/** About 10 minutes at 48 kHz: longer recordings are cut there. */
export const MAX_CLIP_FRAMES = 48000 * 600;

export function clipFrames(c: Clip): number {
  return c.channels[0]?.length ?? 0;
}

export function clipSeconds(c: Clip): number {
  return clipFrames(c) / c.rate;
}

/** Up to two channels, all the same length, no longer than the limit. */
export function makeClip(channels: Float32Array[], rate: number): Clip {
  const chans = channels.slice(0, 2);
  if (!chans.length) chans.push(new Float32Array(0));
  const n = Math.min(MAX_CLIP_FRAMES, ...chans.map((c) => c.length));
  return { rate, channels: chans.map((c) => (c.length === n ? c : c.slice(0, n))) };
}

/** The channels mixed to one. */
export function mono(c: Clip, from = 0, to = clipFrames(c)): Float32Array {
  const a = Math.max(0, from);
  const b = Math.min(clipFrames(c), to);
  const out = new Float32Array(Math.max(0, b - a));
  const k = 1 / c.channels.length;
  for (const ch of c.channels) for (let i = a; i < b; i++) out[i - a]! += ch[i]! * k;
  return out;
}

export function peakOf(c: Clip, from = 0, to = clipFrames(c)): number {
  let p = 0;
  const b = Math.min(clipFrames(c), to);
  for (const ch of c.channels) for (let i = Math.max(0, from); i < b; i++) p = Math.max(p, Math.abs(ch[i]!));
  return p;
}

export function reverseClip(c: Clip): Clip {
  return { rate: c.rate, channels: c.channels.map((ch) => ch.slice().reverse()) };
}

export const dbToGain = (db: number) => Math.pow(10, db / 20);
export const gainToDb = (g: number) => (g > 0 ? 20 * Math.log10(g) : -Infinity);

/** Normalize aims here: −0.3 dBFS. */
export const NORMAL_PEAK = dbToGain(-0.3);

/** The gain the edit gives the kept part (normalize, then its own gain). */
export function editGain(c: Clip, e: SampleEdit): number {
  let g = dbToGain(e.gainDb);
  if (e.normalize) {
    const p = peakOf(c, e.start, e.end);
    if (p > 1e-6) g *= NORMAL_PEAK / p;
  }
  return g;
}

/** A fade's level at `w` (0 at its quiet end, 1 at its loud end). */
export function fadeLevel(w: number, shape: FadeShape): number {
  const x = Math.min(1, Math.max(0, w));
  if (shape === 'smooth') return 0.5 - 0.5 * Math.cos(Math.PI * x);
  if (shape === 'exp') return x * x * x;
  return x;
}

/** The level the edit gives frame `i` of the original (0 outside the kept part): fades and gain. */
export function editLevelAt(e: SampleEdit, gain: number, i: number): number {
  if (i < e.start || i >= e.end) return 0;
  let g = gain;
  if (e.fadeIn > 0 && i < e.start + e.fadeIn) g *= fadeLevel((i - e.start) / e.fadeIn, e.fadeShape);
  if (e.fadeOut > 0 && i >= e.end - e.fadeOut) g *= fadeLevel((e.end - 1 - i) / e.fadeOut, e.fadeShape);
  return g;
}

/** The kept part of the recording as it sounds: trimmed, with its gain and fades. */
export function renderEdit(c: Clip, e: SampleEdit): Clip {
  const gain = editGain(c, e);
  const a = Math.max(0, Math.min(clipFrames(c), e.start));
  const b = Math.max(a, Math.min(clipFrames(c), e.end));
  const channels = c.channels.map((ch) => {
    const out = ch.slice(a, b);
    for (let i = 0; i < out.length; i++) out[i]! *= editLevelAt(e, gain, a + i);
    return out;
  });
  return { rate: c.rate, channels };
}

/** Frames [from, to) of a clip, with short fades so the cut never clicks. */
export function cutPart(c: Clip, from: number, to: number, fadeFrames = Math.round(c.rate * 0.003)): Clip {
  const a = Math.max(0, Math.min(clipFrames(c), from));
  const b = Math.max(a, Math.min(clipFrames(c), to));
  const n = b - a;
  const fIn = Math.min(Math.round(fadeFrames / 3), Math.floor(n / 4));
  const fOut = Math.min(fadeFrames, Math.floor(n / 4));
  return {
    rate: c.rate,
    channels: c.channels.map((ch) => {
      const out = ch.slice(a, b);
      for (let i = 0; i < fIn; i++) out[i]! *= i / fIn;
      for (let i = 0; i < fOut; i++) out[n - 1 - i]! *= i / fOut;
      return out;
    }),
  };
}

/** The nearest frame to `at` where the sound crosses zero going up (within `radius` frames; `at` when there is none). */
export function zeroCrossing(c: Clip, at: number, radius = Math.round(c.rate * 0.005)): number {
  const m = mono(c, Math.max(0, at - radius - 1), Math.min(clipFrames(c), at + radius + 1));
  const base = Math.max(0, at - radius - 1);
  let best = -1;
  for (let i = 1; i < m.length; i++) {
    if (m[i - 1]! <= 0 && m[i]! > 0) {
      const f = base + i;
      if (best < 0 || Math.abs(f - at) < Math.abs(best - at)) best = f;
    }
  }
  return best < 0 ? at : best;
}

/** Where the sound starts and ends: the first and last frames above `db` below the peak (with a little room). */
export function soundBounds(c: Clip, db = -50): [number, number] {
  const n = clipFrames(c);
  const peak = peakOf(c);
  if (peak <= 0) return [0, n];
  const th = peak * dbToGain(db);
  let a = 0;
  let b = n;
  outer: for (; a < n; a++) for (const ch of c.channels) if (Math.abs(ch[a]!) > th) break outer;
  outer2: for (; b > a; b--) for (const ch of c.channels) if (Math.abs(ch[b - 1]!) > th) break outer2;
  const pad = Math.round(c.rate * 0.002);
  return [Math.max(0, a - pad), Math.min(n, b + pad * 5)];
}

/**
 * Bake a loop crossfade into channel data: the last `fade` frames before the
 * loop's end blend (equal power) into the frames before the loop's start, so
 * the jump from end back to start is seamless.
 */
export function bakeCrossfade(x: Float32Array, start: number, end: number, fade: number) {
  const f = Math.max(0, Math.min(fade, start, end - start));
  for (let i = 0; i < f; i++) {
    const w = (i + 0.5) / f;
    const at = end - f + i;
    x[at] = x[at]! * Math.cos((w * Math.PI) / 2) + x[start - f + i]! * Math.sin((w * Math.PI) / 2);
  }
}

/**
 * Good loop points near [start, end): both on rising zero crossings, the end
 * moved (within a few periods) to where the sound most looks like the sound
 * at the start, so the loop has no bump.
 */
export function findLoop(c: Clip, start: number, end: number): [number, number] {
  const n = clipFrames(c);
  const a = zeroCrossing(c, Math.max(0, Math.min(n - 2, start)), Math.round(c.rate * 0.01));
  const win = Math.round(c.rate * 0.004);
  const search = Math.round(c.rate * 0.012);
  const m = mono(c);
  let best = Math.max(a + 1, Math.min(n, end));
  let bestErr = Infinity;
  for (let b = Math.max(a + win + 1, end - search); b <= Math.min(n - 1, end + search); b++) {
    if (!(m[b - 1]! <= 0 && m[b]! > 0)) continue;
    let err = 0;
    for (let i = -win; i < win; i++) {
      const p = a + i;
      const q = b + i;
      if (p < 0 || q >= n) continue;
      const d = m[p]! - m[q]!;
      err += d * d;
    }
    if (err < bestErr) {
      bestErr = err;
      best = b;
    }
  }
  return [a, best];
}

/**
 * The waveform's outline for drawing: the lowest and highest value in each of
 * `buckets` equal parts of [from, to) (the channels mixed).
 */
export function outline(c: Clip, from: number, to: number, buckets: number): { min: Float32Array; max: Float32Array } {
  const min = new Float32Array(buckets);
  const max = new Float32Array(buckets);
  const n = clipFrames(c);
  const span = (to - from) / buckets;
  for (let k = 0; k < buckets; k++) {
    const a = Math.max(0, Math.floor(from + k * span));
    const b = Math.min(n, Math.max(a + 1, Math.floor(from + (k + 1) * span)));
    let lo = Infinity;
    let hi = -Infinity;
    // Long stretches: every few frames is enough for a picture.
    const step = Math.max(1, Math.floor((b - a) / 2048));
    for (const ch of c.channels)
      for (let i = a; i < b; i += step) {
        const v = ch[i]!;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    min[k] = Number.isFinite(lo) ? lo : 0;
    max[k] = Number.isFinite(hi) ? hi : 0;
  }
  return { min, max };
}

// ---- To and from what is kept ----------------------------------------------------------

/** 16-bit samples, channels interleaved (how the device keeps sounds). */
export function clipToPcm(c: Clip): PcmSample {
  const ch = c.channels.length;
  const frames = clipFrames(c);
  const data = new Int16Array(frames * ch);
  for (let i = 0; i < frames; i++)
    for (let k = 0; k < ch; k++) {
      const v = c.channels[k]![i]!;
      data[i * ch + k] = Math.max(-32768, Math.min(32767, Math.round(v * (v < 0 ? 32768 : 32767))));
    }
  return { kind: 'pcm', rate: c.rate, channels: ch, frames, data };
}

export function pcmToClip(s: PcmSample): Clip {
  const channels = Array.from({ length: Math.max(1, Math.min(2, s.channels)) }, () => new Float32Array(s.frames));
  for (let i = 0; i < s.frames; i++)
    for (let k = 0; k < channels.length; k++) {
      const v = s.data[i * s.channels + k] ?? 0;
      channels[k]![i] = v / (v < 0 ? 32768 : 32767);
    }
  return { rate: s.rate, channels };
}
