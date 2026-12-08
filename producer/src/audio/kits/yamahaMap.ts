// The drum key layout of Lumora's recipe kits, as on Yamaha keyboards: keys 13-91 with Yamaha's sounds
// (13-24 as on XG kits, 25-83 the General MIDI map the app's other kits use, 84 the bell tree, 85-91
// effects with applause on 91 as Yamaha's effect kits), alternate groups (an open hi-hat is cut by the
// closed and pedal ones; the same for the surdo, whistles, guiro, cuica, triangle and scratch) and Key
// Off on the keys a Yamaha kit lets go of. Keys 93-100 keep Lumora's effects. Every recipe kit has a
// sound on every one of these keys (make-recipe-kits.py checks it).

import { DRUM_NOTE_NAMES, drumCategory, type DrumCategory } from '../drums';
import { YAMAHA_LOW_NAMES, YAMAHA_OWN_NAMES } from './yamahaNames';

/** The keys of a recipe kit, lowest first. */
export const YAMAHA_KEYS: readonly number[] = [...Array.from({ length: 79 }, (_, i) => 13 + i), 93, 94, 95, 96, 97, 98, 99, 100];

/** The name of key `pitch` of a recipe kit. */
export function yamahaKeyName(pitch: number): string {
  return YAMAHA_OWN_NAMES[pitch] ?? YAMAHA_LOW_NAMES[pitch] ?? DRUM_NOTE_NAMES[pitch] ?? `Key ${pitch}`;
}

/** Alternate groups: keys of a group cut each other off on the same part. */
export const YAMAHA_ALT_GROUPS: Record<number, number> = {
  42: 1,
  44: 1,
  46: 1,
  71: 2,
  72: 2,
  73: 3,
  74: 3,
  78: 4,
  79: 4,
  80: 5,
  81: 5,
  29: 6,
  30: 6,
  13: 7,
  14: 7,
};

/** Keys that stop when the key is let go (Yamaha's Key Off): the long whistle, long guiro, the cuica and the snare roll. */
export const YAMAHA_KEY_OFF: ReadonlySet<number> = new Set([25, 72, 74, 78, 79]);

/** The kind of sound on key `pitch` of a recipe kit (as the keyboard's Drum Setup groups them). */
export function yamahaKeyCategory(pitch: number): DrumCategory {
  if (pitch === 24) return 'Kick';
  if (pitch >= 17 && pitch <= 23) return 'Snare';
  if (pitch === 84) return 'Percussion';
  if (pitch === 91) return 'FX';
  return drumCategory(pitch);
}
