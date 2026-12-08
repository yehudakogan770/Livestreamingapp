// Sounds made in the Sound Designer travel with the styles that use them: a
// style sent to the account carries a copy of each of its "p-" sounds (a few
// kilobytes of settings, nothing else), and a style that comes back from the
// account brings them to this device (kept beside the sounds made here; a
// newer copy wins). Without a copy a style still plays: its part falls back
// to a plain saw lead until the sound arrives.

import type { Style } from '../model';
import { adoptUserPatches, isUserPatchId, userPatch, type UserPatch } from '../audio/synth/userPatches';

/** The made sounds `style` uses (any part, key sound or Live voice). */
export function patchesUsedBy(style: unknown): string[] {
  const out = new Set<string>();
  const walk = (x: unknown, depth: number) => {
    if (depth > 8) return;
    if (typeof x === 'string') {
      if (isUserPatchId(x)) out.add(x);
    } else if (Array.isArray(x)) for (const v of x) walk(v, depth + 1);
    else if (x && typeof x === 'object') {
      for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
        // The notes are numbers only: skip them (they are most of a style).
        if (k === 'sections' || k === 'synths') continue;
        walk(v, depth + 1);
      }
    }
  };
  walk(style, 0);
  return [...out];
}

/** `style` with copies of the made sounds it uses (as it is sent to the account). */
export function withPatches(style: Style): Style & { synths?: UserPatch[] } {
  const synths = patchesUsedBy(style)
    .map((id) => userPatch(id))
    .filter((p): p is UserPatch => !!p);
  return synths.length ? { ...style, synths } : style;
}

/** Keep the made sounds a style brought with it (from the account); returns how many were new or newer. */
export function adoptStylePatches(data: unknown): Promise<number> {
  if (!data || typeof data !== 'object') return Promise.resolve(0);
  const synths = (data as { synths?: unknown }).synths;
  return Array.isArray(synths) ? adoptUserPatches(synths) : Promise.resolve(0);
}
