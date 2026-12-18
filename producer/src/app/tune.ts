// Pitch correction settings on an audio clip (Tune): the key and scale its
// notes are pulled to, how far (Amount) and how quickly (Speed). Pure; the
// tuning itself is audio/tune, made with the clip's stretched audio in
// play/warpBuffers.ts, so it is heard in playback and in every export.

import type { AudioClip, ClipTune, Style } from '../model';
import { SCALE_IDS, SCALE_STEPS, type ScaleId } from '../theory/scales';
import type { TuneSettings } from '../audio/tune/tune';

/** Speed's ends, as the screen names them. */
export const TUNE_PRESETS: { name: string; amount: number; speed: number; hint: string }[] = [
  { name: 'Hard', amount: 1, speed: 0, hint: 'Every note snapped at once: the hard-tuned sound' },
  { name: 'Tight', amount: 1, speed: 0.3, hint: 'Pulled in quickly, the note starts kept' },
  { name: 'Natural', amount: 0.85, speed: 0.65, hint: 'Gently in tune, slides and vibrato kept' },
];

/** A new Tune for a clip of `style`: the style's Scale lock key, else C major; on, natural. */
export function defaultTune(style: Pick<Style, 'scale'> | null | undefined): ClipTune {
  const lock = style?.scale;
  return { on: true, root: lock ? ((lock.root % 12) + 12) % 12 : 0, scale: lock?.scale ?? 'major', amount: 0.85, speed: 0.65 };
}

/** Whether the clip is tuned (on, and pulled at all). */
export function isTuned(clip: Pick<AudioClip, 'tune'>): boolean {
  const t = clip.tune;
  return !!t && t.on && t.amount > 0.001;
}

const unit = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : d);

/** A clip's Tune from anything stored (undefined when broken or absent). */
export function repairTune(x: unknown): ClipTune | undefined {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return undefined;
  const r = x as Record<string, unknown>;
  const scale = (SCALE_IDS as readonly string[]).includes(r.scale as string) ? (r.scale as ScaleId) : 'major';
  const root = typeof r.root === 'number' && Number.isFinite(r.root) ? ((Math.round(r.root) % 12) + 12) % 12 : 0;
  return { on: r.on === true, root, scale, amount: unit(r.amount, 1), speed: unit(r.speed, 0.5) };
}

/** What the tuner is given for clip `c` transposed `pitch` semitones afterwards (null: not tuned). */
export function tuneSettings(c: Pick<AudioClip, 'tune'>, pitch: number): TuneSettings | null {
  if (!isTuned(c)) return null;
  const t = c.tune!;
  return { root: t.root, steps: SCALE_STEPS[t.scale], amount: t.amount, speed: t.speed, shift: pitch };
}

/** The part of a render's key that Tune adds ('' when not tuned). */
export function tuneKey(c: Pick<AudioClip, 'tune'>): string {
  if (!isTuned(c)) return '';
  const t = c.tune!;
  return `|tune:${t.root}:${t.scale}:${t.amount.toFixed(3)}:${t.speed.toFixed(3)}`;
}
