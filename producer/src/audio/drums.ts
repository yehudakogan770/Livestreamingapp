// The drum map: the keys follow the General MIDI drum map that Yamaha
// keyboards use, plus Lumora's extra sounds (risers, impacts, shouts) on keys
// 84–100, and Yamaha's keys below it (13–24: surdo, brushes, soft kick and
// snare...), which the recipe kits (kits/yamahaMap.ts) have. The kits themselves are recorded samples (see sampled.ts and
// producer/tools/make-samples.py, which also makes the extra keys from the
// soundfont's effects where one fits).

import { YAMAHA_LOW_NAMES } from './kits/yamahaNames';

/** The names of the keys a kit plays. */
export const DRUM_NOTE_NAMES: Record<number, string> = {
  ...YAMAHA_LOW_NAMES,
  25: 'Snare roll',
  26: 'Finger snap',
  27: 'High Q',
  28: 'Slap',
  29: 'Scratch push',
  30: 'Scratch pull',
  31: 'Sticks',
  32: 'Square click',
  33: 'Metronome click',
  34: 'Metronome bell',
  35: 'Kick 2',
  36: 'Kick',
  37: 'Side stick',
  38: 'Snare',
  39: 'Clap',
  40: 'Snare 2',
  41: 'Low floor tom',
  42: 'Closed hat',
  43: 'High floor tom',
  44: 'Pedal hat',
  45: 'Low tom',
  46: 'Open hat',
  47: 'Low-mid tom',
  48: 'High-mid tom',
  49: 'Crash',
  50: 'High tom',
  51: 'Ride',
  52: 'China cymbal',
  53: 'Ride bell',
  54: 'Tambourine',
  55: 'Splash',
  56: 'Cowbell',
  57: 'Crash 2',
  58: 'Vibraslap',
  59: 'Ride 2',
  60: 'Bongo high',
  61: 'Bongo low',
  62: 'Conga mute',
  63: 'Conga high',
  64: 'Conga low',
  65: 'Timbale high',
  66: 'Timbale low',
  67: 'Agogo high',
  68: 'Agogo low',
  69: 'Cabasa',
  70: 'Maracas',
  71: 'Whistle short',
  72: 'Whistle long',
  73: 'Guiro short',
  74: 'Guiro long',
  75: 'Claves',
  76: 'Wood block high',
  77: 'Wood block low',
  78: 'Cuica mute',
  79: 'Cuica open',
  80: 'Triangle mute',
  81: 'Triangle open',
  82: 'Shaker',
  83: 'Jingle bell',
  84: 'Riser',
  85: 'Downlifter',
  86: 'Impact',
  87: 'Reverse cymbal',
  88: 'Laser',
  89: 'Scratch',
  90: 'Air horn',
  91: '"Hey!"',
  92: '"Yeah"',
  93: 'Siren',
  94: 'Snap',
  95: 'Build-up snare',
  96: 'Sub drop',
  97: 'Short riser',
  98: 'Tape stop',
  99: 'Glitch',
  100: 'Big clap',
};

/**
 * Keys that cut each other off on the same track, as on a real kit: a closed
 * or pedal hat stops a ringing open hat (and the same for the short and long
 * whistle, guiro, cuica and triangle).
 */
export const EXCLUSIVE: Record<number, number> = {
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

/** The kinds of drum sound, as the keyboard's Drum Setup groups them. */
export const DRUM_CATEGORIES = ['Kick', 'Snare', 'Tom', 'Hi-hat', 'Cymbal', 'Percussion', 'FX'] as const;
export type DrumCategory = (typeof DRUM_CATEGORIES)[number];

const CATEGORY_KEYS: Record<Exclude<DrumCategory, 'Percussion'>, readonly number[]> = {
  Kick: [24, 35, 36],
  Snare: [17, 18, 20, 21, 22, 23, 25, 37, 38, 39, 40],
  Tom: [41, 43, 45, 47, 48, 50],
  'Hi-hat': [42, 44, 46],
  Cymbal: [49, 51, 52, 53, 55, 57, 59],
  FX: [29, 30, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100],
};

/** The kind of sound on drum key `pitch` (percussion for every key not in another kind). */
export function drumCategory(pitch: number): DrumCategory {
  for (const [c, keys] of Object.entries(CATEGORY_KEYS)) if (keys.includes(pitch)) return c as DrumCategory;
  return 'Percussion';
}

/** The name of drum key `pitch` ("Key 101" for a key with no name). */
export function drumKeyName(pitch: number): string {
  return DRUM_NOTE_NAMES[pitch] ?? `Key ${pitch}`;
}
