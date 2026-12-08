// Lumora's EDM drum kits (producer/tools/make-edm-kits.py, files in docs/producer-samples, manifest
// edm-kits-manifest.json). Every kit covers the whole General MIDI drum map (keys 25-83) and Lumora's
// effects keys (84-100), with three velocity layers on the kick, snare, clap and hi-hats.
//
// The same pack also has new versions of three kits of the bank ("s-kit-edm", "s-kit-trap", "s-kit-standard"): they keep their ids
// and entries in sampled.ts; the app takes the last pack's version of a sound, so the new drums replace
// the old ones (sampler.ts loads edm-kits-manifest.json last).

import type { SampledSound } from '../sampled';

/** The pack's manifest (in docs/producer-samples). */
export const EDM_KITS_MANIFEST = 'edm-kits-manifest.json';

/** Kits of the bank whose drums this pack replaces (same ids). */
export const UPGRADED_KITS: readonly string[] = ['s-kit-edm', 's-kit-trap', 's-kit-standard'];

function kit(id: string, name: string, program: number, tags: string[]): SampledSound {
  return {
    id,
    name,
    category: 'Drum kits',
    drums: true,
    match: { program, msb: 127, lsb: 0 },
    tags: tags.includes('edm') ? tags : [...tags, 'edm'],
    release: 0,
    level: 1.3,
    fx: 'room',
  };
}

/** The new kits, in the browser's order. */
export const EDM_KITS: SampledSound[] = [
  kit('s-kit-bigroom', 'Big Room Kit', 24, ['big room', 'festival', 'edm', 'house']),
  kit('s-kit-prog-house', 'Progressive House Kit', 24, ['progressive house', 'house', 'edm']),
  kit('s-kit-future-house', 'Future House Kit', 24, ['future house', 'house', 'edm', 'bass house']),
  kit('s-kit-deep-house', 'Deep House Kit', 24, ['deep house', 'house', 'soulful']),
  kit('s-kit-tech-house', 'Tech House Kit', 24, ['tech house', 'house', 'minimal']),
  kit('s-kit-techno', 'Techno Kit', 24, ['techno', 'warehouse', 'industrial']),
  kit('s-kit-melodic-techno', 'Melodic Techno Kit', 24, ['melodic techno', 'techno', 'progressive']),
  kit('s-kit-trance', 'Trance Kit', 24, ['trance', 'uplifting', 'psy']),
  kit('s-kit-dubstep', 'Dubstep Kit', 24, ['dubstep', 'bass music', 'edm']),
  kit('s-kit-riddim', 'Riddim Kit', 24, ['riddim', 'dubstep', 'bass music']),
  kit('s-kit-dnb', 'Drum & Bass Kit', 24, ['drum & bass', 'dnb', 'jungle', 'liquid']),
  kit('s-kit-future-bass', 'Future Bass Kit', 24, ['future bass', 'edm', 'pop']),
  kit('s-kit-trap-modern', 'Modern Trap Kit', 25, ['trap', '808', 'hip hop', 'drill']),
  kit('s-kit-hardstyle', 'Hardstyle Kit', 24, ['hardstyle', 'hard dance', 'rawstyle']),
  kit('s-kit-electro-house', 'Electro House Kit', 24, ['electro house', 'electro', 'edm']),
  kit('s-kit-bass-house', 'Bass House Kit', 24, ['bass house', 'house', 'ukg', 'edm']),
  kit('s-kit-moombahton', 'Moombahton Kit', 24, ['moombahton', 'reggaeton', 'latin', 'dembow']),
  kit('s-kit-garage', 'UK Garage Kit', 24, ['uk garage', 'ukg', '2-step', 'speed garage']),
  kit('s-kit-afro-house', 'Afro House Kit', 24, ['afro house', 'house', 'tribal', 'organic']),
  kit('s-kit-lofi', 'Lo-fi Chill Kit', 24, ['lo-fi', 'chill', 'hip hop', 'boom bap']),
  kit('s-kit-analog-808', 'Analog 808 Kit', 25, ['808', 'analog', 'drum machine', 'hip hop', 'trap']),
  kit('s-kit-analog-909', 'Analog 909 Kit', 24, ['909', 'analog', 'drum machine', 'house', 'techno']),
];
