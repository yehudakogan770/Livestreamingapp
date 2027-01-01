// Audio to notes, Drums: a drum loop or beatbox read as kick, snare or clap
// and hi-hat hits. It is the song reader's own drum reading (the drum-step
// model, brain/sounds/drumSteps.ts, trained on the app's kits), run on the
// 16ths of the song's beat grid laid over the audio; each hit keeps where
// its attack really is, so it can be written as played or on the grid.

import { bandLevels, stepChances, stepFeatures } from '../sounds/drumSteps';
import { resample } from '../sounds/fft';
import { ANALYSIS_RATE, internals, type DrumRole } from '../sounds/songAnalysis';

/** The drum part's key for each drum read (as "Make a beat from a song" writes them). */
export const HIT_KEY: Record<DrumRole, number> = { kick: 36, snare: 38, clap: 39, hat: 42, openHat: 46, perc: 75 };

export interface FoundHit {
  /** Seconds from the start of the audio read (the attack). */
  start: number;
  /** The 16th of the grid it was read on. */
  step: number;
  role: DrumRole;
  /** The drum part's key it plays (GM: 36 kick, 38 snare, 39 clap, 42 and 46 hats). */
  pitch: number;
  velocity: number;
}

/**
 * The hits of `mono` (at `rate`) on `grid`: the song's 16ths in seconds of
 * the audio, the first on a beat.
 */
export async function drumHits(mono: Float32Array, rate: number, grid: readonly number[]): Promise<FoundHit[]> {
  if (grid.length < 2) return [];
  const x = resample(mono, rate, ANALYSIS_RATE);
  const f = await internals.frameFeatures(x, () => {}, 0, 1);
  const g = [...grid];
  const chances = stepChances(stepFeatures(bandLevels(f.eBands, f.count), f.flatMid, f.count, f.rate, g), g.length);
  const { hits } = internals.stepHits(f, g, chances);
  const step = g[1]! - g[0]!;
  const win = Math.min(0.035, step * 0.4);
  const out: FoundHit[] = [];
  for (const role of Object.keys(hits) as DrumRole[]) {
    const row = hits[role];
    for (let i = 0; i < row.length; i++) {
      const v = row[i]!;
      if (!(v > 0)) continue;
      // Where its attack is (the song's onset curve near the step).
      const at = internals.peakNear(f.onset, f.rate, g[i]!, win, win);
      const start = at.v > 0 ? Math.max(0, (at.at - 1) / f.rate) : g[i]!;
      out.push({ start, step: i, role, pitch: HIT_KEY[role], velocity: Math.round(v) });
    }
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
