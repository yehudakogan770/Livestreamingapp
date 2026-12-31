// Lumora's own stem splitter model: a small network that reads the song's
// level in 256 bands over the frames around each moment (the file says how
// many bands and which frames) and says how much of each band is drums,
// bass, vocals or other.
// Trained here (producer/tools/brain/stems) on mixes made from the app's own sounds;
// the file is brain/weights/stems.bin.

import { unpackModel } from '../pack';

export const STEMS = ['drums', 'bass', 'vocals', 'other'] as const;
export type StemPart = (typeof STEMS)[number];

export interface StemMeta {
  stems: string[];
  bands: number;
  /** Bin edges of the bands (bands + 1 numbers). */
  edges: number[];
  /** Frames of context read around each frame. */
  offsets: number[];
  /** Frames either side in the long average. */
  long: number;
  /** How sharply the masks are made (1 as trained, more: cleaner, thinner): one for all stems, or one per stem. */
  alpha: number | number[];
  rate: number;
  nfft: number;
  hop: number;
  /** Measured SDR (dB) on the held-out test mixes, by method and stem. */
  sdr?: Record<string, Record<string, number>>;
}

export interface StemModel {
  meta: StemMeta;
  inputs: number;
  mean: Float32Array;
  std: Float32Array;
  /** Layers with their weights stored output-major (out x in), as in the file. */
  layers: { w: Float32Array; b: Float32Array; ins: number; outs: number }[];
}

export function loadStemModel(bytes: Uint8Array): StemModel {
  const { meta, tensors } = unpackModel<StemMeta>(bytes);
  if (meta.stems.join() !== STEMS.join()) throw new Error('This stem model does not fit this version of the app.');
  const layers: StemModel['layers'] = [];
  for (const k of ['1', '2', '3']) {
    const w = tensors[`w${k}`]!;
    const [outs, ins] = w.shape as [number, number];
    layers.push({ w: w.data, b: tensors[`b${k}`]!.data, ins, outs });
  }
  const inputs = layers[0]!.ins;
  if (inputs !== meta.bands * (meta.offsets.length + 2) || layers[2]!.outs !== STEMS.length * meta.bands)
    throw new Error('This stem model does not fit this version of the app.');
  return { meta, inputs, mean: tensors.mean!.data, std: tensors.std!.data, layers };
}

/** Frames the network runs on at once (each weight row is read once for all of them; the inner loop is written for 8). */
export const STEM_BLOCK = 8;

/**
 * The network on `count` frames' inputs (already normalized, `m.inputs`
 * each, one after another in `x`, room for STEM_BLOCK): band masks (4 x
 * bands a frame, each band's four adding up to 1) written into `out`.
 * `scratch` holds a STEM_BLOCK-frame buffer per layer.
 */
export function runStemFrames(m: StemModel, x: Float32Array, count: number, out: Float32Array, scratch: Float32Array[]): void {
  let inp = x;
  for (let l = 0; l < m.layers.length; l++) {
    const { w, b, ins, outs } = m.layers[l]!;
    const y = scratch[l]!;
    const relu = l < m.layers.length - 1;
    // Eight frames at once, a dot product per output (the fastest plain-JS shape measured).
    for (let o = 0; o < outs; o++) {
      const r = o * ins;
      let s0 = 0,
        s1 = 0,
        s2 = 0,
        s3 = 0,
        s4 = 0,
        s5 = 0,
        s6 = 0,
        s7 = 0;
      for (let i = 0; i < ins; i++) {
        const wi = w[r + i]!;
        s0 += wi * inp[i]!;
        s1 += wi * inp[i + ins]!;
        s2 += wi * inp[i + 2 * ins]!;
        s3 += wi * inp[i + 3 * ins]!;
        s4 += wi * inp[i + 4 * ins]!;
        s5 += wi * inp[i + 5 * ins]!;
        s6 += wi * inp[i + 6 * ins]!;
        s7 += wi * inp[i + 7 * ins]!;
      }
      const bo = b[o]!;
      const sums = [s0, s1, s2, s3, s4, s5, s6, s7];
      for (let f = 0; f < STEM_BLOCK; f++) {
        const v = sums[f]! + bo;
        y[f * outs + o] = relu && v < 0 ? 0 : v;
      }
    }
    inp = y;
  }
  // Softmax across the stems, band by band.
  const B = m.meta.bands;
  const S = STEMS.length;
  for (let f = 0; f < count; f++) {
    const at = f * S * B;
    for (let band = 0; band < B; band++) {
      let max = -Infinity;
      for (let s = 0; s < S; s++) max = Math.max(max, inp[at + s * B + band]!);
      let sum = 0;
      for (let s = 0; s < S; s++) {
        const e = Math.exp(inp[at + s * B + band]! - max);
        out[at + s * B + band] = e;
        sum += e;
      }
      for (let s = 0; s < S; s++) out[at + s * B + band]! /= sum;
    }
  }
}
