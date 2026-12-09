// The name of a drum key as the chosen kit plays it: the recipe kits have
// Yamaha's layout (a bell tree on 84, applause on 91 ...), the others the
// General MIDI map with Lumora's effects on the high keys.

import { drumKeyName } from '../drums';
import { migrateVoice } from '../bank';
import { isRecipeKit } from './recipeKits';
import { yamahaKeyName } from './yamahaMap';

/** The name of key `pitch` of kit `kit` ("Key 101" for a key with no name). */
export function kitKeyName(kit: string, pitch: number): string {
  return isRecipeKit(migrateVoice(kit)) ? yamahaKeyName(pitch) : drumKeyName(pitch);
}
