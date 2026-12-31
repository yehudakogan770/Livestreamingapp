// The meter of a song, from its drums: which of a tempo, its half, double,
// two thirds and three halves the beat really is, and where its bars start
// (to the 16th). Each choice is a small learned score over what the
// drum-step model hears on each 16th (drumSteps.ts): how busy the kick,
// snare and hats are a beat, the back beat, what lands on the bar's first
// beat, and where the chords change. The weights (meterWeights.ts) are
// written by producer/tools/brain/drums/train_meter.py.

import { METER_WEIGHTS } from './meterWeights';

/** The drum-step model's answers a step: kick, snare or clap, closed hat, open hat. */
const O = 4;

/**
 * The inputs for one tempo reading, from its 16ths' chances (steps x 4): how
 * busy each drum is at each place in the beat and a beat, how the kick and
 * the back beat change from beat to beat, the tempo itself and how well its
 * pulse fits the attacks (`fit`, against the best of the readings).
 */
export function tempoFeatures(chances: Float32Array, steps: number, bpm: number, fit: number): number[] {
  const beats = Math.floor(steps / 4);
  if (beats < 4) return new Array(TEMPO_FEATURES).fill(0);
  const kick = new Float64Array(4);
  const back = new Float64Array(4);
  const hat = new Float64Array(4);
  const kb: number[] = [];
  const sb: number[] = [];
  for (let b = 0; b < beats; b++) {
    let k = 0;
    let s = 0;
    for (let p = 0; p < 4; p++) {
      const i = (b * 4 + p) * O;
      kick[p]! += chances[i]!;
      back[p]! += chances[i + 1]!;
      hat[p]! += Math.max(chances[i + 2]!, chances[i + 3]!);
      k = Math.max(k, chances[i]!);
      s = Math.max(s, chances[i + 1]!);
    }
    kb.push(k);
    sb.push(s);
  }
  for (const a of [kick, back, hat]) for (let p = 0; p < 4; p++) a[p]! /= beats;
  const sum = (a: Float64Array) => a[0]! + a[1]! + a[2]! + a[3]!;
  const top = (a: Float64Array) => Math.max(a[0]!, a[1]!, a[2]!, a[3]!);
  const avg = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / Math.max(1, xs.length);
  const turn = (xs: number[], d: number) => avg(xs.slice(d).map((x, i) => Math.abs(x - xs[i]!)));
  const x = Math.log2(bpm / 120);
  const drums = [sum(kick), sum(back), sum(hat), top(kick), top(back), top(hat), avg(kb), avg(sb), turn(kb, 1), turn(sb, 1), turn(sb, 2)];
  // The drums again times the tempo: what is usual changes with the tempo.
  return [...drums, x, x * x, Math.log(Math.max(1e-6, fit)), ...drums.map((d) => d * x)];
}
export const TEMPO_FEATURES = 25;

/**
 * The inputs for each of the 16 ways the bar can start (16 x PHASE_FEATURES):
 * phase p puts the bar's first 16th on step p of the grid. `change` is how
 * much the chords change at each step (0 when not known).
 */
export function phaseFeatures(chances: Float32Array, steps: number, change: Float64Array): number[][] {
  const out: number[][] = [];
  for (let p = 0; p < 16; p++) {
    const f = new Array(PHASE_FEATURES).fill(0);
    const n = new Array(PHASE_FEATURES).fill(0);
    const put = (k: number, v: number) => {
      f[k] += v;
      n[k]++;
    };
    for (let j = p; j < steps; j++) {
      const s = (j - p) % 16;
      const i = j * O;
      const kick = chances[i]!;
      const back = chances[i + 1]!;
      const hat = Math.max(chances[i + 2]!, chances[i + 3]!);
      const group = s === 0 ? 0 : s === 8 ? 1 : s === 4 || s === 12 ? 2 : s % 2 === 0 ? 3 : 4;
      put(group, kick);
      put(5 + group, back);
      put(10 + (s % 4 === 0 ? 0 : s % 2 === 0 ? 1 : 2), hat);
      if (s === 0) put(13, change[j] ?? 0);
      else if (s % 4 === 0) put(14, change[j] ?? 0);
    }
    out.push(f.map((v, k) => v / Math.max(1, n[k])));
  }
  return out;
}
export const PHASE_FEATURES = 15;

function dot(w: readonly number[], x: number[]): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += (w[i] ?? 0) * x[i]!;
  return s;
}

/** Whether the meter's learned weights are there. */
export const hasMeter = () => METER_WEIGHTS.tempo.length === TEMPO_FEATURES && METER_WEIGHTS.phase.length === PHASE_FEATURES;

/** The score of each tempo reading (higher is likelier), from tempoFeatures. */
export const tempoScore = (x: number[]) => dot(METER_WEIGHTS.tempo, x);

/** The phase (0–15) the bars most likely start on, from phaseFeatures. */
export function bestPhase(x: number[][]): number {
  let best = 0;
  for (let p = 1; p < x.length; p++) if (dot(METER_WEIGHTS.phase, x[p]!) > dot(METER_WEIGHTS.phase, x[best]!)) best = p;
  return best;
}
