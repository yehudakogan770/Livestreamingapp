// The recorded sounds a style needs (each part's sound and the drum keys' own
// sounds), loaded before it plays or is rendered, and which of them could not
// be loaded (no internet, and never kept on this device).

import { FALLBACK_SOUND, soundDef } from './bank';
import { requestSound, sampleState } from './sampler';

/** Shown when a sound has never been on this device and there is no internet. */
export const NEEDS_INTERNET = 'Some sounds need the internet once — connect and try again.';

/** The sample sets behind `voices` (a voice id the bank doesn't know plays the fallback sound). */
export function sampleIds(voices: readonly string[]): string[] {
  const out = new Set<string>();
  for (const v of voices) {
    const d = soundDef(v) ?? soundDef(FALLBACK_SOUND);
    // A synth preset needs only its recorded layers (often none).
    if (d) for (const id of d.samples) out.add(id);
  }
  return [...out];
}

/** Start loading `voices` (needs no audio context: the samples are decoded on their own). */
export function preloadVoices(voices: readonly string[]) {
  for (const id of sampleIds(voices)) void requestSound(id);
}

/** True when every one of `voices` is loaded. */
export function voicesReady(voices: readonly string[]): boolean {
  return sampleIds(voices).every((id) => sampleState(id) === 'ready');
}

/** The sample sets of `voices` that were tried and could not be loaded. */
export function failedVoices(voices: readonly string[]): string[] {
  return sampleIds(voices).filter((id) => sampleState(id) === 'failed');
}

/** Load `voices` (trying again the ones that failed before); the ones that could not be loaded. */
export async function loadVoices(voices: readonly string[]): Promise<string[]> {
  const ids = sampleIds(voices);
  await Promise.all(ids.map((id) => requestSound(id)));
  return ids.filter((id) => sampleState(id) !== 'ready');
}

/** A render or playback that could not start because sounds are missing. */
export class SoundsMissingError extends Error {
  constructor(readonly missing: string[]) {
    super(NEEDS_INTERNET);
    this.name = 'SoundsMissingError';
  }
}
