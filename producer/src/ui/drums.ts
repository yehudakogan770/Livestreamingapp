// The drum keys shown in the drum editor and on the pads (General MIDI drum
// map, as Yamaha keyboards use, plus Lumora's extra sounds on the high keys).

export interface DrumKey {
  pitch: number;
  name: string;
  /** Pads: 'kit' for drums, 'perc' for percussion, 'fx' for effects. */
  group: 'kit' | 'perc' | 'fx';
}

export const DRUM_KEYS: DrumKey[] = [
  { pitch: 36, name: 'Kick', group: 'kit' },
  { pitch: 35, name: 'Kick 2', group: 'kit' },
  { pitch: 38, name: 'Snare', group: 'kit' },
  { pitch: 40, name: 'Snare 2', group: 'kit' },
  { pitch: 39, name: 'Clap', group: 'kit' },
  { pitch: 37, name: 'Side stick', group: 'kit' },
  { pitch: 42, name: 'Closed hat', group: 'kit' },
  { pitch: 44, name: 'Pedal hat', group: 'kit' },
  { pitch: 46, name: 'Open hat', group: 'kit' },
  { pitch: 41, name: 'Low tom', group: 'kit' },
  { pitch: 45, name: 'Mid tom', group: 'kit' },
  { pitch: 48, name: 'High tom', group: 'kit' },
  { pitch: 49, name: 'Crash', group: 'kit' },
  { pitch: 57, name: 'Crash 2', group: 'kit' },
  { pitch: 51, name: 'Ride', group: 'kit' },
  { pitch: 53, name: 'Ride bell', group: 'kit' },
  { pitch: 54, name: 'Tambourine', group: 'perc' },
  { pitch: 56, name: 'Cowbell', group: 'perc' },
  { pitch: 70, name: 'Shaker', group: 'perc' },
  { pitch: 75, name: 'Claves', group: 'perc' },
  { pitch: 60, name: 'Bongo high', group: 'perc' },
  { pitch: 61, name: 'Bongo low', group: 'perc' },
  { pitch: 62, name: 'Conga mute', group: 'perc' },
  { pitch: 63, name: 'Conga high', group: 'perc' },
  { pitch: 64, name: 'Conga low', group: 'perc' },
  { pitch: 84, name: 'Riser', group: 'fx' },
  { pitch: 85, name: 'Downlifter', group: 'fx' },
  { pitch: 86, name: 'Impact', group: 'fx' },
  { pitch: 87, name: 'Reverse cymbal', group: 'fx' },
  { pitch: 88, name: 'Laser', group: 'fx' },
  { pitch: 89, name: 'Scratch', group: 'fx' },
  { pitch: 90, name: 'Air horn', group: 'fx' },
  { pitch: 91, name: '"Hey!"', group: 'fx' },
  { pitch: 92, name: '"Yeah"', group: 'fx' },
  { pitch: 93, name: 'Siren', group: 'fx' },
  { pitch: 94, name: 'Snap', group: 'fx' },
  { pitch: 95, name: 'Build-up snare', group: 'fx' },
  { pitch: 96, name: 'Sub drop', group: 'fx' },
  { pitch: 97, name: 'Short riser', group: 'fx' },
  { pitch: 98, name: 'Tape stop', group: 'fx' },
  { pitch: 99, name: 'Glitch', group: 'fx' },
  { pitch: 100, name: 'Big clap', group: 'fx' },
];

const NAMES = new Map(DRUM_KEYS.map((k) => [k.pitch, k.name]));
export function drumName(p: number): string {
  return NAMES.get(p) ?? `Key ${p}`;
}
