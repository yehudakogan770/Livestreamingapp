// Fade In / Fade Out: the master volume over a few seconds, as the
// keyboard's Fade In/Out button does.

/** How long a fade takes, in seconds. */
export const FADE_SECONDS = 5;

/** Fade In waiting for Start, fading in, fading out, or none. */
export type FadeState = 'armed' | 'in' | 'out' | null;

/**
 * The master volume (0–1, a fader position) `elapsed` seconds into a fade of
 * `seconds`: in from 0 up to 1, or out from `from` down to 0. The engine
 * squares a fader position, so the gain itself moves in a straight line.
 */
export function fadeLevel(dir: 'in' | 'out', from: number, elapsed: number, seconds = FADE_SECONDS): number {
  const f = seconds > 0 ? Math.max(0, Math.min(1, elapsed / seconds)) : 1;
  if (dir === 'in') return Math.sqrt(f);
  return Math.max(0, from * Math.sqrt(1 - f));
}
