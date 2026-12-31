// Lumora's own bass-step model: for each 16th of a song's bass (the bass
// stem from the stem splitter), how likely a bass note starts there. It
// reads how the low end rises and changes pitch around the step, and whether
// a kick is there (a kick bleeds into the bass stem). Trained with the
// drum-step model (drumSteps.ts); the weights are in bassStepsWeights.ts.

import { stepModelChances } from './drumSteps';
import { BASS_STEP_WEIGHTS } from './bassStepsWeights';

/** The lowest FFT bins read one by one (1024-point frames at 22.05 kHz: about 20–430 Hz). */
export const BASS_BINS = 20;
const AFTER = [1, 3, 6, 10];
export const BASS_STEP_FEATURES = 2 + 1 + AFTER.length + 2 + 1 + 4;

/**
 * The model's inputs for each step at `grid` (seconds), from `bins` (the
 * lowest BASS_BINS bins' power, frame by frame) and the drum-step model's
 * kick chance on each step (`kick`, or none).
 */
export function bassStepFeatures(bins: Float32Array, frames: number, rate: number, grid: number[], kick?: Float32Array, kickStride = 4): Float32Array {
  const NB = BASS_BINS;
  const F = BASS_STEP_FEATURES;
  // Each frame's log level per bin against the song's loud level, and the whole low end's.
  const total = new Float32Array(frames);
  for (let t = 0; t < frames; t++) {
    let s = 0;
    for (let k = 0; k < NB; k++) s += bins[t * NB + k]!;
    total[t] = s;
  }
  const sorted = Float32Array.from(total).sort();
  const top = sorted[Math.floor(frames * 0.99)] || 1e-12;
  const lv = new Float32Array(frames * NB);
  for (let i = 0; i < lv.length; i++) lv[i] = Math.log(1 + (1000 * bins[i]!) / top);
  const level = (t: number) => Math.log(1 + (1000 * total[Math.min(frames - 1, Math.max(0, t))]!) / top);
  // Rise: how much the bins grew against the frame two before (a new note, or the same note struck again).
  const flux = new Float32Array(frames);
  for (let t = 2; t < frames; t++) {
    let s = 0;
    for (let k = 0; k < NB; k++) s += Math.max(0, lv[t * NB + k]! - lv[(t - 2) * NB + k]!);
    flux[t] = s;
  }
  const fs = Float32Array.from(flux).sort();
  const fTop = fs[Math.floor(frames * 0.99)] || 1e-9;
  // Change of note: how different the low end's shape is after the step from before it (0 same … 1 different).
  const shape = (a: number, b: number) => {
    a = Math.min(frames - 1, Math.max(0, a));
    b = Math.min(frames - 1, Math.max(0, b));
    let ab = 0;
    let aa = 0;
    let bb = 0;
    for (let k = 0; k < NB; k++) {
      const x = Math.sqrt(bins[a * NB + k]!);
      const y = Math.sqrt(bins[b * NB + k]!);
      ab += x * y;
      aa += x * x;
      bb += y * y;
    }
    return aa > 1e-12 && bb > 1e-12 ? 1 - ab / Math.sqrt(aa * bb) : 0;
  };
  const out = new Float32Array(grid.length * F);
  const step = grid.length > 1 ? grid[1]! - grid[0]! : 0.1;
  const w = Math.max(1, Math.round(Math.min(0.035, step * 0.4) * rate));
  for (let i = 0; i < grid.length; i++) {
    const c = Math.round(grid[i]! * rate);
    let at = c;
    let best = -1;
    for (let t = Math.max(0, c - w); t <= Math.min(frames - 1, c + w); t++) if (flux[t]! > best) [best, at] = [flux[t]!, t];
    const o = i * F;
    let k = 0;
    out[o + k++] = Math.max(0, best) / fTop;
    out[o + k++] = flux[Math.min(frames - 1, at + 1)]! / fTop;
    out[o + k++] = level(at - 2);
    for (const a of AFTER) out[o + k++] = level(at + a);
    out[o + k++] = shape(at - 2, at + 3);
    out[o + k++] = shape(at - 4, at + 6);
    out[o + k++] = kick ? kick[i * kickStride]! : 0;
    out[o + k + (i % 4)] = 1;
  }
  return out;
}

/** The chance a bass note starts on each step, from bassStepFeatures. */
export function bassStepChances(x: Float32Array, steps: number): Float32Array {
  return stepModelChances(BASS_STEP_WEIGHTS, x, steps, BASS_STEP_FEATURES);
}
