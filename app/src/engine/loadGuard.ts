// When the computer can't keep up, the show comes first: Lumora lightens the
// work the audience doesn't notice (background removal and auto-framing look
// less often) and tells the crew what is heaviest, until it catches up; then
// everything goes back to normal by itself.

import type { Show } from './types/Show';

/** Below this share of the wanted frame rate, the computer is struggling. */
export const BUSY_RATIO = 0.8;
/** Struggling this long before anything is turned off (a short hiccup is fine). */
export const BUSY_AFTER_MS = 4000;
/** Back at this share of the frame rate... */
export const CALM_RATIO = 0.95;
/** ...for this long before the extras come back (so they don't flicker on and off). */
export const CALM_AFTER_MS = 15000;

/** Decides from frame-rate samples whether Lumora is in its lighter mode. */
export class LoadGuard {
  lean = false;
  private since: number | null = null;

  /**
   * One sample: frames drawn in the last second against the frames wanted
   * (the worst of everything measured). Returns whether the mode changed.
   */
  sample(ratio: number, now: number): boolean {
    const off = this.lean ? ratio >= CALM_RATIO : ratio < BUSY_RATIO;
    if (!off) {
      this.since = null;
      return false;
    }
    this.since ??= now;
    if (now - this.since < (this.lean ? CALM_AFTER_MS : BUSY_AFTER_MS)) return false;
    this.lean = !this.lean;
    this.since = null;
    return true;
  }
}

// One answer for the whole window, read by the parts that lighten.
let leanNow = false;
const listeners = new Set<(lean: boolean) => void>();

/** Lumora is in its lighter mode right now. */
export function isLean(): boolean {
  return leanNow;
}

/** Where the control window tells the output windows (they run picture smarts too). */
export const LEAN_KEY = 'lumora.lean';

/** Start or end the lighter mode here; `share` also tells the other windows. */
export function setLean(lean: boolean, share = true): void {
  if (lean === leanNow) return;
  leanNow = lean;
  if (share) {
    try {
      if (lean) localStorage.setItem(LEAN_KEY, '1');
      else localStorage.removeItem(LEAN_KEY);
    } catch {
      // Storage blocked: only this window lightens.
    }
  }
  for (const l of listeners) l(lean);
}

/** An output window: follow the control window's lighter mode. Returns a function to stop. */
export function followLean(): () => void {
  const read = () => {
    try {
      setLean(localStorage.getItem(LEAN_KEY) === '1', false);
    } catch {
      // Storage blocked: stay as it is.
    }
  };
  read();
  const onStorage = (e: StorageEvent) => e.key === LEAN_KEY && read();
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

/** Hear when the lighter mode starts or ends. Returns a function to stop. */
export function onLean(listener: (lean: boolean) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What to tell the crew while Lumora is lighter: the heaviest inputs first. */
export function busyAdvice(show: Show): { detail: string; fix: string } {
  const heavy: string[] = [];
  for (const s of show.sources) {
    const smarts = [s.background && s.background.mode !== 'keep' ? 'background removal' : '', s.autoFrame?.enabled ? 'auto-framing' : '']
      .filter(Boolean)
      .join(', ');
    if (smarts) heavy.push(`${s.name} (${smarts})`);
  }
  for (const s of show.sources) if (s.kind.type === 'browser' || s.kind.type === 'guest') heavy.push(`${s.name} (web page)`);
  const list = heavy.slice(0, 4).join('; ');
  return {
    detail:
      'The computer is missing frames, so Lumora runs background removal and auto-framing less often until it catches up. The audience sees the same show.',
    fix: `Close other programs on this computer${list ? `, or turn off what you don’t need: ${list}` : ', or remove inputs you don’t need'}. This clears by itself once the picture is smooth again.`,
  };
}
