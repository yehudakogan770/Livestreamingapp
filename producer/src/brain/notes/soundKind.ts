// Does a clip sound like drums or like notes? A quick harmonic / percussive
// split (median filtering of the spectrogram, as in Fitzgerald's HPSS): held
// tones are steady along time, hits are spread along frequency. The share of
// the energy that is steady says which it is, so Convert to notes can say
// when a clip doesn't suit the chosen mode.

import { Spectrum, resample } from '../sounds/fft';
import type { NotesMode } from './read';

const RATE = 11025;
const N = 1024;
const HOP = 256;
/** Median lengths: along time (about 0.37 s) and along frequency (about 180 Hz). */
const ALONG_TIME = 17;
const ALONG_FREQ = 17;

export type SoundKind = 'tonal' | 'drums' | 'mixed';

/**
 * At or above this steady share a clip is notes, at or below DRUMS it is
 * drums. Measured on the app's own sounds: lines and chords on 13
 * instruments (flute, supersaw, guitars, grand, pads, cello, basses, pluck,
 * strings, vibraphone) 0.72–0.92 (supersaw chords 0.69, a synth bass's
 * chords 0.56); drum loops on 8 kits 0.25–0.43; a drum loop under loud
 * chords about 0.67. In between is "mixed": no advice.
 */
export const TONAL = 0.7;
export const DRUMS = 0.45;
/** Long clips are judged on their middle 30 s. */
const MOST_SECONDS = 30;

function median(buf: Float64Array, n: number): number {
  const a = buf.subarray(0, n).sort();
  return n % 2 ? a[n >> 1]! : (a[(n >> 1) - 1]! + a[n >> 1]!) / 2;
}

/** The share, 0–1, of `mono`'s spectrum (150 Hz to 5 kHz, by magnitude) that holds steady over time. */
export function harmonicShare(mono: Float32Array, rate: number): number {
  const most = Math.round(MOST_SECONDS * rate);
  const from = Math.max(0, Math.floor((mono.length - most) / 2));
  const x = resample(mono.length > most ? mono.subarray(from, from + most) : mono, rate, RATE);
  const frames = Math.max(1, Math.floor(x.length / HOP));
  // 150 Hz to 5 kHz: a long 808 kick is a steady tone below it.
  const lo = Math.round((150 * N) / RATE);
  const bins = Math.floor((5000 * N) / RATE) - lo;
  const sp = new Spectrum(N);
  const S = new Float64Array(frames * bins);
  for (let f = 0; f < frames; f++) {
    const mag = sp.read(x, f * HOP - N / 2);
    for (let k = 0; k < bins; k++) S[f * bins + k] = mag[k + lo]!;
  }
  const buf = new Float64Array(Math.max(ALONG_TIME, ALONG_FREQ));
  const ht = ALONG_TIME >> 1;
  const hf = ALONG_FREQ >> 1;
  let harmonic = 0;
  let all = 0;
  for (let f = 0; f < frames; f++) {
    for (let k = 0; k < bins; k++) {
      let n = 0;
      for (let g = Math.max(0, f - ht); g <= Math.min(frames - 1, f + ht); g++) buf[n++] = S[g * bins + k]!;
      const h = median(buf, n);
      n = 0;
      for (let j = Math.max(0, k - hf); j <= Math.min(bins - 1, k + hf); j++) buf[n++] = S[f * bins + j]!;
      const p = median(buf, n);
      // Weighted by magnitude, not power: quieter hits count beside a loud pad.
      const e = S[f * bins + k]!;
      const h2 = h * h;
      const p2 = p * p;
      if (h2 + p2 <= 0) continue;
      harmonic += (e * h2) / (h2 + p2);
      all += e;
    }
  }
  return all > 0 ? harmonic / all : 0;
}

/** What `mono` sounds like: notes ('tonal'), drums, or both ('mixed'). */
export function soundKind(mono: Float32Array, rate: number): SoundKind {
  const h = harmonicShare(mono, rate);
  return h >= TONAL ? 'tonal' : h <= DRUMS ? 'drums' : 'mixed';
}

/** The mode that suits a clip better than `mode`, or null when `mode` is fine (or it is hard to say). */
export function betterMode(mode: NotesMode, sound: SoundKind): NotesMode | null {
  if (mode === 'drums' && sound === 'tonal') return 'melody';
  if (mode !== 'drums' && sound === 'drums') return 'drums';
  return null;
}
