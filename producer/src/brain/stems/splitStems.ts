// Splitting a song into stems, all on the device: the song's spectrum
// (2048-point frames every 512 samples at 44.1 kHz), Lumora's own stem
// model on each frame (stemModel.ts), then each stem rebuilt from the
// song's own sound with its share of every frequency. The same steps as the
// training tools (producer/tools/brain/stems/stemfeat.py), kept in step.

import { fft } from '../sounds/fft';
import { HEAD_INPUTS, headHalo, runStemFrames, runStemHead, STEM_BLOCK, STEMS, type StemModel, type StemPart } from './stemModel';

export const STEM_RATE = 44100;
/** Longest song split (seconds); longer ones are split up to this. */
export const MAX_STEM_SECONDS = 10 * 60;

/** One stem to make: its name and the model's parts it adds up. */
export interface StemGroup {
  name: string;
  parts: StemPart[];
}

export interface SplitStem {
  name: string;
  /** Left and right, interleaved, 16-bit (ready for a WAV file). */
  pcm: Int16Array;
}

export type StemProgress = (fraction: number, step: string) => void;

/** Set `cancelled` to stop a split that is running (it then throws SplitCancelled). */
export interface SplitSignal {
  cancelled: boolean;
}

export class SplitCancelled extends Error {
  constructor() {
    super('The split was stopped.');
    this.name = 'SplitCancelled';
  }
}

const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));

function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

/** Bin-to-band interpolation (each bin between the two nearest band centers). */
function binTable(edges: number[], bins: number) {
  const B = edges.length - 1;
  const centers = new Float64Array(B);
  for (let b = 0; b < B; b++) centers[b] = (edges[b]! + edges[b + 1]! - 1) / 2;
  const lo = new Int32Array(bins);
  const w = new Float32Array(bins);
  let hi = 0;
  for (let k = 0; k < bins; k++) {
    while (hi < B && centers[hi]! < k) hi++;
    const h = Math.min(B - 1, Math.max(1, hi));
    lo[k] = h - 1;
    w[k] = Math.min(1, Math.max(0, (k - centers[h - 1]!) / (centers[h]! - centers[h - 1]!)));
  }
  return { lo, w };
}

/** One windowed frame of the left and right channels as one complex FFT (left real, right imaginary). */
function frameFft(L: Float32Array, R: Float32Array, t: number, N: number, hop: number, win: Float64Array, re: Float64Array, im: Float64Array) {
  const start = t * hop - N / 2;
  for (let i = 0; i < N; i++) {
    const j = start + i;
    const inside = j >= 0 && j < L.length;
    re[i] = inside ? L[j]! * win[i]! : 0;
    im[i] = inside ? R[j]! * win[i]! : 0;
  }
  fft(re, im);
}

/**
 * The network's band masks for every frame (frames x 4 x bands), from the
 * song's band levels: the same features the model learned from.
 */
export async function stemMasks(
  m: StemModel,
  L: Float32Array,
  R: Float32Array,
  progress: StemProgress,
  signal: SplitSignal,
  /** Frames the head runs on at once (any number from its halo up gives the same masks). */
  headTile = 256,
): Promise<{ masks: Float32Array; frames: number }> {
  if (signal.cancelled) throw new SplitCancelled();
  const { nfft: N, hop, edges, offsets, long, bands: B } = m.meta;
  const bins = N / 2 + 1;
  const T = Math.floor(L.length / hop) + 1;
  const win = hann(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const pm = new Float64Array(T * B);
  const ps = new Float64Array(T * B);
  const binPm = new Float64Array(bins);
  const binPs = new Float64Array(bins);
  let last = performance.now();
  for (let t = 0; t < T; t++) {
    frameFft(L, R, t, N, hop, win, re, im);
    for (let k = 0; k < bins; k++) {
      const n = (N - k) & (N - 1);
      const a = re[k]!;
      const b = im[k]!;
      const c = re[n]!;
      const d = im[n]!;
      // Left and right spectra out of the joint one, then mid and side.
      const lr = (a + c) / 2;
      const li = (b - d) / 2;
      const rr = (b + d) / 2;
      const ri = (c - a) / 2;
      const mr = (lr + rr) / 2;
      const mi = (li + ri) / 2;
      const sr = (lr - rr) / 2;
      const si = (li - ri) / 2;
      binPm[k] = mr * mr + mi * mi;
      binPs[k] = sr * sr + si * si;
    }
    for (let b = 0; b < B; b++) {
      let x = 0;
      let y = 0;
      for (let k = edges[b]!; k < edges[b + 1]!; k++) {
        x += binPm[k]!;
        y += binPs[k]!;
      }
      pm[t * B + b] = x;
      ps[t * B + b] = y;
    }
    if (performance.now() - last > 100) {
      progress((0.25 * t) / T, 'Listening');
      await yieldNow();
      if (signal.cancelled) throw new SplitCancelled();
      last = performance.now();
    }
  }
  let mean = 0;
  for (let i = 0; i < pm.length; i++) mean += pm[i]!;
  mean = Math.max(mean / pm.length, 1e-12);
  const logMean = Math.log(mean);
  const logp = new Float32Array(T * B);
  const side = new Float32Array(T * B);
  for (let i = 0; i < pm.length; i++) {
    logp[i] = Math.log(pm[i]! + 1e-6 * mean) - logMean;
    side[i] = ps[i]! / (pm[i]! + ps[i]! + 1e-6 * mean);
  }
  // Running sums for the long average.
  const cum = new Float64Array((T + 1) * B);
  for (let t = 0; t < T; t++) for (let b = 0; b < B; b++) cum[(t + 1) * B + b] = cum[t * B + b]! + logp[t * B + b]!;

  const masks = new Float32Array(T * STEMS.length * B);
  const ins = m.inputs;
  const x = new Float64Array(STEM_BLOCK * ins);
  const scratch = m.layers.map((l) => new Float64Array(STEM_BLOCK * l.outs));
  const n0 = offsets.length * B;
  // Each input normalized and rounded to a 32-bit float, at i * STEM_BLOCK + f (runStemFrames).
  const put = (f: number, i: number, v: number) => {
    x[i * STEM_BLOCK + f] = Math.fround((Math.fround(v) - m.mean[i]!) / m.std[i]!);
  };
  for (let t0 = 0; t0 < T; t0 += STEM_BLOCK) {
    const count = Math.min(STEM_BLOCK, T - t0);
    for (let f = 0; f < count; f++) {
      const t = t0 + f;
      for (let o = 0; o < offsets.length; o++) {
        const tt = Math.min(T - 1, Math.max(0, t + offsets[o]!));
        for (let b = 0; b < B; b++) put(f, o * B + b, logp[tt * B + b]!);
      }
      const lo = Math.max(0, t - long);
      const hi = Math.min(T, t + long + 1);
      for (let b = 0; b < B; b++) {
        put(f, n0 + b, side[t * B + b]!);
        put(f, n0 + B + b, (cum[hi * B + b]! - cum[lo * B + b]!) / (hi - lo));
      }
    }
    runStemFrames(m, x, count, masks.subarray(t0 * STEMS.length * B), scratch, m.head.length > 0);
    if (performance.now() - last > 100) {
      progress(0.25 + ((m.head.length ? 0.35 : 0.5) * t0) / T, 'Hearing each instrument');
      await yieldNow();
      if (signal.cancelled) throw new SplitCancelled();
      last = performance.now();
    }
  }
  if (!m.head.length) return { masks, frames: T };

  // The head, a tile of frames at a time: its inputs are the network's
  // answers (still as they were: the frames just before the tile were
  // already turned into masks, so their answers are kept aside), the band
  // levels and the side shares, the song's first and last frames repeated
  // past its ends.
  const S = STEMS.length;
  const halo = headHalo(m);
  const TILE = Math.min(T, Math.max(halo, headTile));
  const TT = TILE + 2 * halo;
  const o0 = offsets.indexOf(0) * B;
  const hin = new Float32Array(HEAD_INPUTS * TT * B);
  const kept = new Float32Array(halo * S * B);
  const tileLogits = new Float32Array(TILE * S * B);
  const chans = Math.max(HEAD_INPUTS, ...m.head.map((l) => l.outs));
  const lowChans = Math.max(HEAD_INPUTS, ...m.low.map((l) => l.outs));
  const hs = [chans, chans, lowChans, lowChans].map((c, i) => new Float32Array(c * TT * ((i < 2 ? B : m.lowBands) + 2)));
  for (let t0 = 0; t0 < T; t0 += TILE) {
    const tile = Math.min(TILE, T - t0);
    const tt = tile + 2 * halo;
    for (let i = 0; i < tt; i++) {
      const t = Math.min(T - 1, Math.max(0, t0 - halo + i));
      // Frames before the tile already hold masks: their answers were kept.
      const src = t < t0 ? kept.subarray((t - (t0 - halo)) * S * B, (t - (t0 - halo) + 1) * S * B) : masks.subarray(t * S * B, (t + 1) * S * B);
      for (let c = 0; c < S; c++) hin.set(src.subarray(c * B, (c + 1) * B), (c * tt + i) * B);
      const lv = (S * tt + i) * B;
      const sd = ((S + 1) * tt + i) * B;
      for (let b = 0; b < B; b++) {
        hin[lv + b] = (logp[t * B + b]! - m.mean[o0 + b]!) / m.std[o0 + b]!;
        hin[sd + b] = (side[t * B + b]! - m.mean[n0 + b]!) / m.std[n0 + b]!;
      }
    }
    tileLogits.set(masks.subarray(t0 * S * B, (t0 + tile) * S * B));
    // The answers the next tile reads from before its start.
    if (t0 + tile < T) kept.set(masks.subarray((t0 + tile - halo) * S * B, (t0 + tile) * S * B));
    runStemHead(m, hin, tileLogits, tile, masks.subarray(t0 * S * B, (t0 + tile) * S * B), hs);
    if (performance.now() - last > 100) {
      progress(0.6 + (0.15 * t0) / T, 'Hearing each instrument');
      await yieldNow();
      if (signal.cancelled) throw new SplitCancelled();
      last = performance.now();
    }
  }
  return { masks, frames: T };
}

/**
 * The song (left and right at STEM_RATE) split into `groups`. Each stem is
 * the song's own sound with its share of each frequency, so the stems add
 * back up to the song.
 */
export async function splitStems(
  m: StemModel,
  L: Float32Array,
  R: Float32Array,
  groups: StemGroup[],
  progress: StemProgress = () => {},
  signal: SplitSignal = { cancelled: false },
): Promise<SplitStem[]> {
  const n = Math.min(L.length, MAX_STEM_SECONDS * STEM_RATE);
  if (n < L.length) {
    L = L.subarray(0, n);
    R = R.subarray(0, n);
  }
  const { masks, frames: T } = await stemMasks(m, L, R, progress, signal);
  const { nfft: N, hop, edges, bands: B, alpha } = m.meta;
  const bins = N / 2 + 1;
  const S = STEMS.length;
  const alphas = STEMS.map((_, s) => (Array.isArray(alpha) ? alpha[s]! : alpha));
  const { lo, w } = binTable(edges, bins);
  const win = hann(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const yr = new Float64Array(N);
  const yi = new Float64Array(N);
  const G = groups.length;
  const partIdx = groups.map((g) => g.parts.map((p) => STEMS.indexOf(p)));
  const binMask = new Float32Array(S * bins);
  const groupMask = new Float32Array(G * bins);
  // Overlap-add: each group's left and right for the samples of the frames still open.
  const accL = groups.map(() => new Float64Array(N));
  const accR = groups.map(() => new Float64Array(N));
  const pcm = groups.map(() => new Int16Array(n * 2));
  // Hann in and out at a quarter hop add up to 1.5; and the inverse FFT's 1/N.
  const scale = 1 / (1.5 * N);
  let last = performance.now();
  for (let t = 0; t < T; t++) {
    frameFft(L, R, t, N, hop, win, re, im);
    const base = t * S * B;
    for (let k = 0; k < bins; k++) {
      const l = lo[k]!;
      const f = w[k]!;
      let sum = 0;
      for (let s = 0; s < S; s++) {
        let v = masks[base + s * B + l]! * (1 - f) + masks[base + s * B + l + 1]! * f;
        const a = alphas[s]!;
        // The usual sharpenings without Math.pow (much faster, the same numbers).
        if (a === 1.5) v *= Math.sqrt(v);
        else if (a === 1.25) v *= Math.sqrt(Math.sqrt(v));
        else if (a === 2) v *= v;
        else if (a !== 1) v = Math.pow(v, a);
        binMask[s * bins + k] = v;
        sum += v;
      }
      const inv = 1 / (sum + 1e-9);
      for (let g = 0; g < G; g++) {
        const parts = partIdx[g]!;
        let v = 0;
        for (let p = 0; p < parts.length; p++) v += binMask[parts[p]! * bins + k]!;
        groupMask[g * bins + k] = v * inv;
      }
    }
    for (let g = 0; g < G; g++) {
      // The mask is the same at k and N-k, so the joint spectrum is masked
      // as it is and turned back (left real, right imaginary).
      const gm = g * bins;
      for (let k = 0; k < bins; k++) {
        const mk = groupMask[gm + k]!;
        yr[k] = re[k]! * mk;
        yi[k] = -im[k]! * mk;
      }
      for (let k = bins; k < N; k++) {
        const mk = groupMask[gm + N - k]!;
        yr[k] = re[k]! * mk;
        yi[k] = -im[k]! * mk;
      }
      fft(yr, yi);
      const aL = accL[g]!;
      const aR = accR[g]!;
      for (let i = 0; i < N; i++) {
        aL[i]! += yr[i]! * win[i]! * scale;
        aR[i]! -= yi[i]! * win[i]! * scale;
      }
      // Samples before the next frame's start are finished.
      const out = pcm[g]!;
      const startIdx = t * hop - N / 2;
      for (let i = 0; i < hop; i++) {
        const j = startIdx + i;
        if (j >= 0 && j < n) {
          out[j * 2] = toInt16(aL[i]!);
          out[j * 2 + 1] = toInt16(aR[i]!);
        }
      }
      aL.copyWithin(0, hop);
      aR.copyWithin(0, hop);
      aL.fill(0, N - hop);
      aR.fill(0, N - hop);
    }
    if (performance.now() - last > 100) {
      progress(0.75 + (0.25 * t) / T, 'Making the stems');
      await yieldNow();
      if (signal.cancelled) throw new SplitCancelled();
      last = performance.now();
    }
  }
  // The last frames' tails.
  for (let g = 0; g < G; g++) {
    const startIdx = T * hop - N / 2;
    for (let i = 0; i < N - hop; i++) {
      const j = startIdx + i;
      if (j >= 0 && j < n) {
        pcm[g]![j * 2] = toInt16(accL[g]![i]!);
        pcm[g]![j * 2 + 1] = toInt16(accR[g]![i]!);
      }
    }
  }
  progress(1, 'Done');
  return groups.map((g, i) => ({ name: g.name, pcm: pcm[i]! }));
}

function toInt16(v: number): number {
  const s = Math.round(v * 32767);
  return s > 32767 ? 32767 : s < -32768 ? -32768 : s;
}

/** A 16-bit stereo WAV file of interleaved samples. */
export function stereoWav(pcm: Int16Array, rate: number): Uint8Array {
  const data = pcm.length * 2;
  const out = new Uint8Array(44 + data);
  const dv = new DataView(out.buffer);
  const str = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  str(0, 'RIFF');
  dv.setUint32(4, 36 + data, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 2, true);
  dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 4, true);
  dv.setUint16(32, 4, true);
  dv.setUint16(34, 16, true);
  str(36, 'data');
  dv.setUint32(40, data, true);
  new Uint8Array(out.buffer, 44).set(new Uint8Array(pcm.buffer, pcm.byteOffset, data));
  return out;
}
