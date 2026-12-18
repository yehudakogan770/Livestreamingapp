// Lumora's own stem splitter model: a small network that reads the song's
// level in 96 bands over the frames around each moment (the file says
// which) and says how much of each band is drums, bass, vocals or other.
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
  /** Layers with their weights stored input-major (in x out), for the sparse pass. */
  layers: { w: Float32Array; b: Float32Array; ins: number; outs: number }[];
}

export function loadStemModel(bytes: Uint8Array): StemModel {
  const { meta, tensors } = unpackModel<StemMeta>(bytes);
  if (meta.stems.join() !== STEMS.join()) throw new Error('This stem model does not fit this version of the app.');
  const layers: StemModel['layers'] = [];
  for (const k of ['1', '2', '3']) {
    const w = tensors[`w${k}`]!;
    const [outs, ins] = w.shape as [number, number];
    // Stored out x in; turned to in x out.
    const t = new Float32Array(ins * outs);
    for (let o = 0; o < outs; o++) for (let i = 0; i < ins; i++) t[i * outs + o] = w.data[o * ins + i]!;
    layers.push({ w: t, b: tensors[`b${k}`]!.data, ins, outs });
  }
  const inputs = layers[0]!.ins;
  if (inputs !== meta.bands * (meta.offsets.length + 2) || layers[2]!.outs !== STEMS.length * meta.bands)
    throw new Error('This stem model does not fit this version of the app.');
  return { meta, inputs, mean: tensors.mean!.data, std: tensors.std!.data, layers };
}

/** Frames the network runs on at once (each weight row is read once for all of them). */
export const STEM_BLOCK = 8;

/**
 * The network on `count` frames' inputs (already normalized, `m.inputs`
 * each, one after another in `x`): band masks (4 x bands a frame, each
 * band's four adding up to 1) written into `out`. `scratch` holds a
 * STEM_BLOCK-frame buffer per hidden layer.
 */
export function runStemFrames(m: StemModel, x: Float32Array, count: number, out: Float32Array, scratch: Float32Array[]): void {
  let inp = x;
  for (let l = 0; l < m.layers.length; l++) {
    const { w, b, ins, outs } = m.layers[l]!;
    const y = l === m.layers.length - 1 ? out : scratch[l]!;
    for (let f = 0; f < count; f++) y.set(b, f * outs);
    for (let i = 0; i < ins; i++) {
      const row = i * outs;
      for (let f = 0; f < count; f++) {
        const v = inp[f * ins + i]!;
        if (v === 0) continue;
        const at = f * outs;
        for (let o = 0; o < outs; o++) y[at + o]! += v * w[row + o]!;
      }
    }
    if (l < m.layers.length - 1) for (let o = 0; o < count * outs; o++) if (y[o]! < 0) y[o] = 0;
    inp = y;
  }
  // Softmax across the stems, band by band.
  const B = m.meta.bands;
  const S = STEMS.length;
  for (let f = 0; f < count; f++) {
    const at = f * S * B;
    for (let band = 0; band < B; band++) {
      let max = -Infinity;
      for (let s = 0; s < S; s++) max = Math.max(max, out[at + s * B + band]!);
      let sum = 0;
      for (let s = 0; s < S; s++) {
        const e = Math.exp(out[at + s * B + band]! - max);
        out[at + s * B + band] = e;
        sum += e;
      }
      for (let s = 0; s < S; s++) out[at + s * B + band]! /= sum;
    }
  }
}
