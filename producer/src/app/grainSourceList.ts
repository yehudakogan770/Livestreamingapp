// The sounds the Sound Designer offers the granular engine, by group: synth
// presets of the library as a held note, a chord or a phrase (always there,
// offline too), and a few recorded sounds of the bank (loaded the first time,
// then kept on the device). The song's own audio and files are added by the
// screen (grainSources.ts explains the ids).

import { parseSynthSource } from '../audio/synth/grainSources';
import { synthPreset } from '../audio/synth/presets';
import { soundDef } from '../audio/bank';

export interface GrainSourceItem {
  id: string;
  name: string;
  group: 'Pads and voices' | 'Plucks and bells' | 'Textures and risers' | 'Recorded sounds';
}

export const GRAIN_SOURCES: GrainSourceItem[] = [
  { id: 'y-cloud-nine-pad@60.64.67', name: 'Cloud Nine Pad, major chord', group: 'Pads and voices' },
  { id: 'y-cloud-nine-pad@60.64.67.72', name: 'Cloud Nine Pad, wide chord', group: 'Pads and voices' },
  { id: 'y-frozen-glass-pad@60.64.67.71', name: 'Frozen Glass Pad, major 7th', group: 'Pads and voices' },
  { id: 'y-angel-choir-pad@60.63.67', name: 'Angel Choir Pad, minor chord', group: 'Pads and voices' },
  { id: 'y-supersaw-horizon@60.64.67', name: 'Supersaw Horizon, chord', group: 'Pads and voices' },
  { id: 'y-distant-shore-pad', name: 'Distant Shore Pad', group: 'Pads and voices' },
  { id: 'y-slow-motion-pad', name: 'Slow Motion Pad', group: 'Pads and voices' },
  { id: 'y-vox-lead', name: 'Vox Lead, held', group: 'Pads and voices' },
  { id: 'y-vox-lead~60.63.67.70.72.67', name: 'Vox Lead, phrase', group: 'Pads and voices' },
  { id: 'y-vocal-chop-pluck~60.62.67.65.63.60', name: 'Vocal Chop Pluck, phrase', group: 'Pads and voices' },
  { id: 'y-future-pluck~60.67.72.67', name: 'Future Pluck, phrase', group: 'Plucks and bells' },
  { id: 'y-bell-pluck~72.76.79.84', name: 'Bell Pluck, phrase', group: 'Plucks and bells' },
  { id: 'y-thumb-piano-pluck~60.64.67.72', name: 'Thumb Piano Pluck, phrase', group: 'Plucks and bells' },
  { id: 'y-glass-drop-pluck~60.67.72.76', name: 'Glass Drop Pluck, phrase', group: 'Plucks and bells' },
  { id: 'y-trance-pluck~60.63.67.72', name: 'Trance Pluck, phrase', group: 'Plucks and bells' },
  { id: 'y-deep-space-drone', name: 'Deep Space Drone', group: 'Textures and risers' },
  { id: 'y-noise-wash', name: 'Noise Wash', group: 'Textures and risers' },
  { id: 'y-desert-wind', name: 'Desert Wind', group: 'Textures and risers' },
  { id: 'y-tension-riser', name: 'Tension Riser', group: 'Textures and risers' },
  { id: 'y-reverse-swell', name: 'Reverse Swell', group: 'Textures and risers' },
  { id: 's-choir-aah', name: 'Choir Aah', group: 'Recorded sounds' },
  { id: 's-voice-ooh', name: 'Choir Ooh', group: 'Recorded sounds' },
  { id: 's-synth-voice', name: 'Synth Voice', group: 'Recorded sounds' },
  { id: 's-pad-halo', name: 'Halo Pad', group: 'Recorded sounds' },
];

/** A source's name to show (a file's or clip's own name when it has one). */
export function grainSourceName(id: string, name?: string): string {
  if (name) return name;
  const listed = GRAIN_SOURCES.find((x) => x.id === id);
  if (listed) return listed.name;
  const y = parseSynthSource(id);
  if (y) return synthPreset(y.preset)?.name ?? 'Synth sound';
  if (id.startsWith('s-')) return soundDef(id)?.name ?? 'Recorded sound';
  return 'Audio';
}
