// Lumora's own drum-step model: for each 16th of a song's drums (the drums
// stem from the stem splitter), how likely a kick, a snare or clap, a closed
// hat and an open hat start there. It reads the attack and the ring of the
// sound in eight bands around the step. Trained here on songs played with
// the app's own kits, split with the app's own stem splitter
// (producer/tools/brain/drums); the weights are in drumStepsWeights.ts.

import { DRUM_STEP_WEIGHTS } from './drumStepsWeights';

/** The bands read (Hz): lows, the drum's body, mids and highs. */
export const DRUM_STEP_BANDS: [number, number][] = [
  [30, 90],
  [90, 180],
  [180, 400],
  [400, 1000],
  [1000, 2500],
  [2500, 5000],
  [5000, 8000],
  [8000, 11000],
];

/** Frames after the attack at which each band's level is read. */
const AFTER = [1, 4, 8, 14];
/** Numbers read per step. */
export const DRUM_STEP_FEATURES = DRUM_STEP_BANDS.length * (2 + AFTER.length) + 2 + 4;
/** What the model answers, per step. */
export const DRUM_STEP_OUTPUTS = ['kick', 'backbeat', 'hat', 'openHat'] as const;

/**
 * Each band's loudness as a log level against the song's own loud level in
 * that band (so the mix's loudness and EQ matter less): `e` holds the
 * bands' energies, frame by frame (frames x bands).
 */
export function bandLevels(e: Float32Array, frames: number): Float32Array {
  const NB = DRUM_STEP_BANDS.length;
  const out = new Float32Array(frames * NB);
  const col = new Float32Array(frames);
  for (let b = 0; b < NB; b++) {
    for (let t = 0; t < frames; t++) col[t] = e[t * NB + b]!;
    col.sort();
    const top = col[Math.floor(frames * 0.99)] || 1e-12;
    for (let t = 0; t < frames; t++) out[t * NB + b] = Math.log(1 + (1000 * e[t * NB + b]!) / top);
  }
  return out;
}

/**
 * The model's inputs for each step at `grid` (seconds): for each band, its
 * largest rise near the step and its level just before, then its level at a
 * few moments after the attack; how noise-like the mids are after it; and
 * where the step falls in its beat.
 */
export function stepFeatures(level: Float32Array, flatMid: Float32Array, frames: number, rate: number, grid: number[]): Float32Array {
  const NB = DRUM_STEP_BANDS.length;
  const F = DRUM_STEP_FEATURES;
  const out = new Float32Array(grid.length * F);
  const step = grid.length > 1 ? grid[1]! - grid[0]! : 0.1;
  const w = Math.max(1, Math.round(Math.min(0.035, step * 0.4) * rate));
  const L = (t: number, b: number) => level[Math.min(frames - 1, Math.max(0, t)) * NB + b]!;
  // A band's rise at frame t: its level against the lowest of the three frames before.
  const rise = (t: number, b: number) => Math.max(0, L(t, b) - Math.min(L(t - 1, b), L(t - 2, b), L(t - 3, b)));
  for (let i = 0; i < grid.length; i++) {
    const c = Math.round(grid[i]! * rate);
    // The attack: where the bands rise most together.
    let at = c;
    let best = -1;
    for (let t = c - w; t <= c + w; t++) {
      let s = 0;
      for (let b = 0; b < NB; b++) s += rise(t, b);
      if (s > best) [best, at] = [s, t];
    }
    const o = i * F;
    let k = 0;
    for (let b = 0; b < NB; b++) {
      let r = 0;
      for (let t = c - w; t <= c + w; t++) r = Math.max(r, rise(t, b));
      out[o + k++] = r;
      out[o + k++] = L(at - 2, b);
      for (const a of AFTER) out[o + k++] = L(at + a, b);
    }
    const fl = (t: number) => flatMid[Math.min(frames - 1, Math.max(0, t))]!;
    out[o + k++] = (fl(at + 1) + fl(at + 2)) / 2;
    out[o + k++] = (fl(at + 4) + fl(at + 5)) / 2;
    out[o + k + (i % 4)] = 1;
  }
  return out;
}

/** A small step model's weights: the inputs' scaling, then layers (out x in), ReLU between, a sigmoid at the end. */
export interface StepWeights {
  mean: number[];
  std: number[];
  layers: { w: number[]; b: number[] }[];
}

/** The chance of each of a step model's outputs on each step (steps x outputs), from its `F` inputs a step. */
export function stepModelChances(weights: StepWeights, x: Float32Array, steps: number, F: number): Float32Array {
  const { mean, std, layers } = weights;
  const O = layers[layers.length - 1]!.b.length;
  const out = new Float32Array(steps * O);
  const bufs = [new Float64Array(F), ...layers.map((l) => new Float64Array(l.b.length))];
  for (let s = 0; s < steps; s++) {
    const inp = bufs[0]!;
    for (let i = 0; i < F; i++) inp[i] = (x[s * F + i]! - mean[i]!) / std[i]!;
    for (let l = 0; l < layers.length; l++) {
      const { w, b } = layers[l]!;
      const cur = bufs[l]!;
      const y = bufs[l + 1]!;
      const ins = cur.length;
      for (let j = 0; j < b.length; j++) {
        let v = b[j]!;
        for (let i = 0; i < ins; i++) v += w[j * ins + i]! * cur[i]!;
        y[j] = l < layers.length - 1 ? Math.max(0, v) : 1 / (1 + Math.exp(-v));
      }
    }
    out.set(bufs[layers.length]!, s * O);
  }
  return out;
}

/** The chance of each of DRUM_STEP_OUTPUTS on each step (steps x 4), from stepFeatures. */
export function stepChances(x: Float32Array, steps: number): Float32Array {
  return stepModelChances(DRUM_STEP_WEIGHTS, x, steps, DRUM_STEP_FEATURES);
}
