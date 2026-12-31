// Lumora's own stem splitter model: a small network that reads the song's
// level in 256 bands over the frames around each moment (the file says how
// many bands and which frames) and says how much of each band is drums,
// bass, vocals or other. Since the third version, a small convolutional
// head then corrects those shares from a patch of time and frequency around
// each band (runStemHead).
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
  /** The head after the network (third version on): each layer's dilation in time (kernels are 3 x 3), and how many of the lowest bands the second, low head covers. */
  head?: { dil: number[]; kernel: number; lowBands?: number };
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
  /** The head's layers: kernels (out x in x 3 x 3) and biases, with their dilation in time. */
  head: { w: Float32Array; b: Float32Array; ins: number; outs: number; dil: number }[];
  /** The low head's layers (the same dilations), on the lowest `lowBands` bands only (none: empty). */
  low: { w: Float32Array; b: Float32Array; ins: number; outs: number; dil: number }[];
  lowBands: number;
}

/** The head's input channels: the network's four answers, the band's level and its side share. */
export const HEAD_INPUTS = 6;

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
  const stack = (prefix: string, on: boolean): StemModel['head'] => {
    if (!on) return [];
    const out: StemModel['head'] = [];
    for (const [i, dil] of (meta.head?.dil ?? []).entries()) {
      const w = tensors[`${prefix}${i + 1}w`];
      const b = tensors[`${prefix}${i + 1}b`];
      if (!w || !b || w.shape[2] !== 3 || w.shape[3] !== 3) throw new Error('This stem model does not fit this version of the app.');
      out.push({ w: w.data, b: b.data, outs: w.shape[0]!, ins: w.shape[1]!, dil });
    }
    if (out.length && (out[0]!.ins !== HEAD_INPUTS || out[out.length - 1]!.outs !== STEMS.length || out.some((l) => l.outs % 4)))
      throw new Error('This stem model does not fit this version of the app.');
    return out;
  };
  const lowBands = Math.min(meta.bands, meta.head?.lowBands ?? 0);
  return { meta, inputs, mean: tensors.mean!.data, std: tensors.std!.data, layers, head: stack('c', true), low: stack('l', lowBands > 0), lowBands };
}

/** Frames the network runs on at once (each weight row is read once for all of them; the inner loop is written for 8). */
export const STEM_BLOCK = 8;

/**
 * The network on `count` frames' inputs (already normalized, `m.inputs`
 * each, one after another in `x`, room for STEM_BLOCK): band masks (4 x
 * bands a frame, each band's four adding up to 1) written into `out`, or,
 * with `logits`, the network's answers before they are made into shares
 * (for the head). `scratch` holds a STEM_BLOCK-frame buffer per layer.
 */
export function runStemFrames(m: StemModel, x: Float32Array, count: number, out: Float32Array, scratch: Float32Array[], logits = false): void {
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
  const B = m.meta.bands;
  const S = STEMS.length;
  if (logits) {
    out.set(inp.subarray(0, count * S * B));
    return;
  }
  softmaxBands(inp, out, count, B);
}

/** Softmax across the stems, band by band, for `count` frames (4 x bands each) from `inp` into `out`. */
function softmaxBands(inp: Float32Array, out: Float32Array, count: number, B: number): void {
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

/** Frames the head reads either side of each frame. */
export function headHalo(m: StemModel): number {
  return m.head.reduce((a, l) => a + l.dil, 0);
}

type HeadLayer = StemModel['head'][number];

/**
 * A stack of 3 x 3 convolutions over time and bands: `cur` holds the input
 * (channels x T rows of `B` bands, each row padded with a zero at both ends);
 * each layer drops its dilation's frames at both ends of time. Returns the
 * buffer holding the last layer's output and its frames.
 */
function convStack(layers: HeadLayer[], cur: Float32Array, nxt: Float32Array, T: number, B: number): { out: Float32Array; frames: number } {
  const P = B + 2;
  for (let l = 0; l < layers.length; l++) {
    const { w, b, ins, outs, dil } = layers[l]!;
    const To = T - 2 * dil;
    const relu = l < layers.length - 1;
    // Four output channels at a time, so each input row read serves four (outs is a multiple of 4).
    for (let o = 0; o < outs; o += 4) {
      for (let t = 0; t < To; t++) {
        const a0 = (o * To + t) * P + 1;
        const a1 = a0 + To * P;
        const a2 = a1 + To * P;
        const a3 = a2 + To * P;
        for (let k = 0; k < B; k++) {
          nxt[a0 + k] = b[o]!;
          nxt[a1 + k] = b[o + 1]!;
          nxt[a2 + k] = b[o + 2]!;
          nxt[a3 + k] = b[o + 3]!;
        }
        for (let c = 0; c < ins; c++) {
          for (let kt = 0; kt < 3; kt++) {
            const ib = (c * T + t + kt * dil) * P;
            const w0 = ((o * ins + c) * 3 + kt) * 3;
            const w1 = w0 + ins * 9;
            const w2 = w1 + ins * 9;
            const w3 = w2 + ins * 9;
            const p0 = w[w0]!,
              q0 = w[w0 + 1]!,
              r0 = w[w0 + 2]!;
            const p1 = w[w1]!,
              q1 = w[w1 + 1]!,
              r1 = w[w1 + 2]!;
            const p2 = w[w2]!,
              q2 = w[w2 + 1]!,
              r2 = w[w2 + 2]!;
            const p3 = w[w3]!,
              q3 = w[w3 + 1]!,
              r3 = w[w3 + 2]!;
            for (let k = 0; k < B; k++) {
              const x0 = cur[ib + k]!;
              const x1 = cur[ib + k + 1]!;
              const x2 = cur[ib + k + 2]!;
              nxt[a0 + k]! += p0 * x0 + q0 * x1 + r0 * x2;
              nxt[a1 + k]! += p1 * x0 + q1 * x1 + r1 * x2;
              nxt[a2 + k]! += p2 * x0 + q2 * x1 + r2 * x2;
              nxt[a3 + k]! += p3 * x0 + q3 * x1 + r3 * x2;
            }
          }
        }
        if (relu)
          for (let k = 0; k < B; k++) {
            if (nxt[a0 + k]! < 0) nxt[a0 + k] = 0;
            if (nxt[a1 + k]! < 0) nxt[a1 + k] = 0;
            if (nxt[a2 + k]! < 0) nxt[a2 + k] = 0;
            if (nxt[a3 + k]! < 0) nxt[a3 + k] = 0;
          }
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
    T = To;
  }
  return { out: cur, frames: T };
}

/**
 * The head on `tile` frames: `hin` holds its inputs (HEAD_INPUTS x
 * (tile + 2 halo) x bands, channel-major) for the frames from `halo` before
 * the tile to `halo` after it; `logits` the network's answers for the tile's
 * frames (frame-major, 4 x bands each). The masks (each band's four adding up
 * to 1) are written into `out` (frame-major). `scratch` holds four buffers of
 * at least max channels x (tile + 2 halo) x (bands + 2).
 */
export function runStemHead(m: StemModel, hin: Float32Array, logits: Float32Array, tile: number, out: Float32Array, scratch: Float32Array[]): void {
  const B = m.meta.bands;
  const S = STEMS.length;
  const T = tile + 2 * headHalo(m);
  // The input, its rows padded with a zero at each end of the bands: all of them, and the lowest bands alone.
  const fill = (buf: Float32Array, nb: number) => {
    const P = nb + 2;
    buf.fill(0, 0, HEAD_INPUTS * T * P);
    for (let r = 0; r < HEAD_INPUTS * T; r++) buf.set(hin.subarray(r * B, r * B + nb), r * P + 1);
  };
  fill(scratch[0]!, B);
  const main = convStack(m.head, scratch[0]!, scratch[1]!, T, B);
  // The corrections added to the network's answers, then made into shares.
  const P = B + 2;
  for (let t = 0; t < tile; t++)
    for (let s = 0; s < S; s++) {
      const at = (t * S + s) * B;
      const hb = (s * tile + t) * P + 1;
      for (let k = 0; k < B; k++) logits[at + k]! += main.out[hb + k]!;
    }
  const LB = m.lowBands;
  if (m.low.length && LB) {
    fill(scratch[2]!, LB);
    const low = convStack(m.low, scratch[2]!, scratch[3]!, T, LB);
    const PL = LB + 2;
    for (let t = 0; t < tile; t++)
      for (let s = 0; s < S; s++) {
        const at = (t * S + s) * B;
        const hb = (s * tile + t) * PL + 1;
        for (let k = 0; k < LB; k++) logits[at + k]! += low.out[hb + k]!;
      }
  }
  softmaxBands(logits, out, tile, B);
}
