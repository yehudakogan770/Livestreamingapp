// The name of a drum key as the chosen kit plays it: the recipe kits have
// Yamaha's layout (a bell tree on 84, applause on 91 ...), the others the
// General MIDI map with Lumora's effects on the high keys.

import { drumKeyName } from '../drums';
import { migrateVoice } from '../bank';
import { isRecipeKit } from './recipeKits';
import { yamahaKeyName } from './yamahaMap';
import { userKeyName } from '../userBank';
import { fxKeyName, isFxKit } from '../../library/fx/fxSounds';

/** The name of key `pitch` of kit `kit` ("Key 101" for a key with no name). */
export function kitKeyName(kit: string, pitch: number): string {
  if (isFxKit(kit)) return fxKeyName(kit, pitch);
  // A kit made in the Sampler: its slices' names.
  const own = userKeyName(kit, pitch);
  if (own) return own;
  return isRecipeKit(migrateVoice(kit)) ? yamahaKeyName(pitch) : drumKeyName(pitch);
}
