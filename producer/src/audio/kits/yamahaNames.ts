// Names of the drum keys of Yamaha's layout that the General MIDI map doesn't name the same way (a leaf
// module: the drum map, drums.ts, and the recipe kits' layout, yamahaMap.ts, both read it).

/** Keys 13-24, below the General MIDI map: as on Yamaha's XG kits. */
export const YAMAHA_LOW_NAMES: Record<number, string> = {
  13: 'Surdo mute',
  14: 'Surdo open',
  15: 'Hi Q',
  16: 'Whip slap',
  17: 'Snare soft',
  18: 'Open rim shot',
  19: 'Castanet',
  20: 'Brush tap',
  21: 'Brush swirl',
  22: 'Brush slap',
  23: 'Brush tap swirl',
  24: 'Kick soft',
};

/** Keys where a recipe kit (Yamaha layout) has another sound than Lumora's effects keys. */
export const YAMAHA_OWN_NAMES: Record<number, string> = {
  84: 'Bell tree',
  91: 'Applause',
};
