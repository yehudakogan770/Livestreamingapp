// Drum Setup's edits on the style: one value of a key, a whole key (paste),
// a key back to the kit's own, every key back. Each is one undo step (a run
// of changes to the same value merges into one, as a dial is turned).

import type { Style, Track } from '../model';
import { change } from '../store/state';
import { drumValues, withDrumValue, withKeyValues, type DrumParamId } from '../audio/drumParams';

type Values = Record<DrumParamId, number>;

/** `track` with its Drum Setup fields replaced by `fields`. */
function withFields(track: Track, fields: Pick<Track, 'drumLevel' | 'drumSetup'>): Track {
  const { drumLevel: _l, drumSetup: _s, ...rest } = track;
  return { ...rest, ...fields };
}

function onTrack(id: string, fn: (t: Track) => Track, merge?: string) {
  change((s: Style) => ({ ...s, tracks: s.tracks.map((t) => (t.id === id ? fn(t) : t)) }), merge);
}

/** Set one value of key `key` of track `id`. */
export function setDrumValue(id: string, key: number, param: DrumParamId, v: number) {
  onTrack(id, (t) => withFields(t, withDrumValue(t, key, param, v)), `drumset-${id}-${key}-${param}`);
}

/** Set every value of key `key` (missing values go back to the defaults). */
export function setKeyValues(id: string, key: number, values: Partial<Values>) {
  onTrack(id, (t) => withFields(t, withKeyValues(t, key, values)));
}

/** Key `key` back to the kit's own values. */
export function resetKey(id: string, key: number) {
  setKeyValues(id, key, {});
}

/** Every key of track `id` back to the kit's own values (the keys' own sounds stay). */
export function resetAllKeys(id: string) {
  onTrack(id, (t) => withFields(t, {}));
}

// ---- Copy and paste a key's settings ---------------------------------------

let clip: Values | null = null;

/** Copy every value of key `key` of `track`. */
export function copyKey(track: Pick<Track, 'drumLevel' | 'drumSetup'>, key: number) {
  clip = drumValues(track, key);
}

/** Whether a key's settings have been copied. */
export function hasCopiedKey(): boolean {
  return clip !== null;
}

/** The copied values (for a test or a preview). */
export function copiedKey(): Values | null {
  return clip ? { ...clip } : null;
}

/** Paste the copied values onto key `key` of track `id` (nothing when none are copied). */
export function pasteKey(id: string, key: number): boolean {
  if (!clip) return false;
  setKeyValues(id, key, clip);
  return true;
}
