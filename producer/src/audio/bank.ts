// Lumora Producer's sound bank: recorded instruments and drum kits (sampled.ts,
// played by sampler.ts). Sounds of earlier versions (made by synthesis) are no
// longer offered; a style saved with one plays the sampled sound that takes
// its place (migrateVoice).

import { DRUM_NOTE_NAMES } from './drums';
import { keyboardVoiceFallback } from './keyboardVoice';
import { RETIRED, SAMPLED, type SampledSound, type SoundFx } from './sampled';
import { playSample } from './sampler';
import type { SoundInfo } from './types';
import type { Voice } from './voice';

/** How a sound is played. */
export interface SoundDef extends SoundInfo {
  /** Loudness of the sound against the others (the engine's gain for a note at full velocity). */
  level: number;
  /** Seconds a note takes to fade after the key is let go. */
  release: number;
  fx?: SoundFx;
  /** Add the nodes of one note to `v` (`vel` 0–1). Returns false when this key plays nothing (or the samples aren't in yet). */
  build(v: Voice, pitch: number, vel: number): boolean;
}

function def(s: SampledSound): SoundDef {
  return { ...s, build: (v, pitch, vel) => playSample(v, s.id, pitch, vel, s.release) };
}

const DEFS: SoundDef[] = SAMPLED.map(def);
const BY_ID = new Map(DEFS.map((d) => [d.id, d]));

/** Every sound in the bank, for the sound browser and the engine. */
export const SOUNDS: SoundInfo[] = DEFS.map(({ id, name, category, drums, match, tags }) => ({ id, name, category, drums, match, tags }));

/** The sound a part plays when its sound is unknown. */
export const FALLBACK_SOUND = 's-grand';
export const FALLBACK_KIT = 's-kit-standard';

/**
 * The sound id to use for `id`: itself for a sound of the bank, the sampled
 * sound that took its place for a sound of an earlier version, else unchanged
 * (unknown; the engine plays the grand piano). Call it when a style opens.
 */
export function migrateVoice(id: string): string {
  return BY_ID.has(id) ? id : (RETIRED[id] ?? id);
}

/**
 * How sound `id` is played (undefined for an unknown id); sounds of earlier
 * versions give their replacement, and a voice of the keyboard
 * (keyboardVoice.ts) Lumora's nearest sound, heard when it isn't played on
 * the keyboard.
 */
export function soundDef(id: string): SoundDef | undefined {
  return BY_ID.get(migrateVoice(id)) ?? BY_ID.get(keyboardVoiceFallback(id) ?? '');
}

/** Names of the keys of a drum kit (General MIDI map plus Lumora's extras). */
export { DRUM_NOTE_NAMES };
