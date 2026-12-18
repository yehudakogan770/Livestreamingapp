// Lumora's own word model: the hashed features of a request (features.ts)
// summed through a table into 64 numbers, two small layers, then one output
// per label (labels.ts). Small enough to answer as each key is typed.

import { unpackModel, type Tensor } from '../pack';
import { features, FEATURES, type Features } from './features';
import { makeHeads, outputsOf, type Head } from './labels';

export const HIDDEN = 64;

export interface WordWeights {
  /** FEATURES × HIDDEN */
  emb: Float32Array;
  b1: Float32Array;
  /** HIDDEN × HIDDEN */
  w2: Float32Array;
  b2: Float32Array;
  /** OUT × HIDDEN */
  w3: Float32Array;
  b3: Float32Array;
}

export interface WordMeta {
  heads: { name: Head['name']; kind: Head['kind']; labels: string[] }[];
  hidden: number;
  features: number;
  eval?: Record<string, number>;
  /** The words it learned a meaning for (to tell which words in a request it doesn't know). */
  vocab?: string[];
  /** Words it saw that mean nothing for the beat. */
  filler?: string[];
}

export interface WordModel {
  heads: Head[];
  w: WordWeights;
  meta: WordMeta;
  vocab: Set<string>;
  filler: Set<string>;
}

/** The answer for each output: a probability (per block for "pick one" blocks). */
export function forward(m: WordModel, f: Features, keep?: { h1: Float32Array; h2: Float32Array }): Float32Array {
  const { emb, b1, w2, b2, w3, b3 } = m.w;
  const H = HIDDEN;
  const h1 = keep?.h1 ?? new Float32Array(H);
  h1.set(b1);
  for (let k = 0; k < f.idx.length; k++) {
    const row = f.idx[k]! * H;
    const v = f.val[k]!;
    for (let j = 0; j < H; j++) h1[j]! += v * emb[row + j]!;
  }
  for (let j = 0; j < H; j++) if (h1[j]! < 0) h1[j] = 0;
  const h2 = keep?.h2 ?? new Float32Array(H);
  for (let i = 0; i < H; i++) {
    let s = b2[i]!;
    for (let j = 0; j < H; j++) s += w2[i * H + j]! * h1[j]!;
    h2[i] = s > 0 ? s : 0;
  }
  const out = new Float32Array(b3.length);
  for (let o = 0; o < out.length; o++) {
    let s = b3[o]!;
    for (let j = 0; j < H; j++) s += w3[o * H + j]! * h2[j]!;
    out[o] = s;
  }
  return out;
}

/** Logits to probabilities: softmax per "pick one" block, sigmoid for the rest. */
export function probabilities(heads: Head[], logits: Float32Array): Float32Array {
  const p = new Float32Array(logits.length);
  for (const h of heads) {
    const n = h.labels.length;
    if (h.kind === 'one') {
      let max = -Infinity;
      for (let i = 0; i < n; i++) max = Math.max(max, logits[h.at + i]!);
      let sum = 0;
      for (let i = 0; i < n; i++) sum += p[h.at + i] = Math.exp(logits[h.at + i]! - max);
      for (let i = 0; i < n; i++) p[h.at + i]! /= sum;
    } else for (let i = 0; i < n; i++) p[h.at + i] = 1 / (1 + Math.exp(-logits[h.at + i]!));
  }
  return p;
}

export function predict(m: WordModel, text: string): Float32Array {
  return probabilities(m.heads, forward(m, features(text)));
}

/** A model with random starting weights (training). */
export function freshModel(heads = makeHeads(), seed = 1): WordModel {
  let s = seed >>> 0 || 1;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
  const fill = (n: number, scale: number) => Float32Array.from({ length: n }, () => rnd() * scale);
  const out = outputsOf(heads);
  return {
    heads,
    vocab: new Set(),
    filler: new Set(),
    meta: { heads: heads.map((h) => ({ name: h.name, kind: h.kind, labels: [...h.labels] })), hidden: HIDDEN, features: FEATURES },
    w: {
      emb: fill(FEATURES * HIDDEN, 0.1),
      b1: new Float32Array(HIDDEN).fill(0.01),
      w2: fill(HIDDEN * HIDDEN, Math.sqrt(6 / (2 * HIDDEN))),
      b2: new Float32Array(HIDDEN).fill(0.01),
      w3: fill(out * HIDDEN, Math.sqrt(6 / (HIDDEN + out))),
      b3: new Float32Array(out),
    },
  };
}

export const tensorsOf = (m: WordModel): Record<string, Tensor> => ({
  emb: { shape: [FEATURES, HIDDEN], data: m.w.emb },
  b1: { shape: [HIDDEN], data: m.w.b1 },
  w2: { shape: [HIDDEN, HIDDEN], data: m.w.w2 },
  b2: { shape: [HIDDEN], data: m.w.b2 },
  w3: { shape: [m.w.b3.length, HIDDEN], data: m.w.w3 },
  b3: { shape: [m.w.b3.length], data: m.w.b3 },
});

/** The model in a trained file. Its labels come from the file (so an older file still reads right). */
export function loadWordModel(bytes: Uint8Array): WordModel {
  const { meta, tensors } = unpackModel<WordMeta>(bytes);
  if (meta.features !== FEATURES || meta.hidden !== HIDDEN) throw new Error('This word model does not fit this version of the app.');
  let at = 0;
  const heads: Head[] = meta.heads.map((h) => {
    const out = { ...h, at };
    at += h.labels.length;
    return out;
  });
  const t = (k: string) => tensors[k]!.data;
  return {
    heads,
    meta,
    vocab: new Set(meta.vocab ?? []),
    filler: new Set(meta.filler ?? []),
    w: { emb: t('emb'), b1: t('b1'), w2: t('w2'), b2: t('b2'), w3: t('w3'), b3: t('b3') },
  };
}
