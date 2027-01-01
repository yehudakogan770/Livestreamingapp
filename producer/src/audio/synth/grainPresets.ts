// The granular presets of the Sound Designer: EDM pads, textures, risers,
// vocal-chop stutters and atmospheres, each made from the app's own sounds
// (synth presets of the library played as a note, a chord or a phrase,
// grainSources.ts), so every one plays offline and the same everywhere.
// Each has four macros (position, size, density, spray or its own), which
// MIDI learn can take.

import type { Group } from './archetypes';
import { fxUnit } from './fxchain';
import { adsr, DEFAULT_FILTER, type Grain, type Lfo, type ModRoute, type Patch } from './patch';

export interface GrainPreset {
  id: string;
  name: string;
  group: Group;
  /** What it is, for the browser. */
  sub: string;
  patch: Patch;
}

const grain = (source: string, g: Partial<Grain>): Grain => ({
  source,
  position: 0.3,
  scan: 0,
  spray: 0.05,
  size: 80,
  density: 20,
  shape: 'smooth',
  mode: 'key',
  semi: 0,
  pitchSpray: 0,
  snap: 'off',
  spread: 0.5,
  reverse: 0,
  level: 0.8,
  ...g,
});

const lfo = (shape: Lfo['shape'], rate: number, extra: Partial<Lfo> = {}): Lfo => ({
  target: 'pitch',
  shape,
  rate,
  depth: 0,
  delay: 0,
  route: 'none',
  ...extra,
});
const route = (source: ModRoute['source'], target: string, amount: number): ModRoute => ({ source, target, amount });
/** The usual four macros: position, size, density and spray (each moves its knob from where it is). */
const usual = (): Pick<Patch, 'macros'> & { mod: ModRoute[] } => ({
  macros: [
    { name: 'Position', value: 0 },
    { name: 'Size', value: 0 },
    { name: 'Density', value: 0 },
    { name: 'Spray', value: 0 },
  ],
  mod: [route('macro1', 'grain.position', 0.6), route('macro2', 'grain.size', 0.5), route('macro3', 'grain.density', 0.5), route('macro4', 'grain.spray', 0.5)],
});

function patch(g: Grain, p: Partial<Patch>): Patch {
  const u = usual();
  return {
    osc: [],
    filter: { ...DEFAULT_FILTER },
    fenv: adsr(0.005, 0.4, 0.4, 0.3),
    amp: adsr(0.6, 1, 1, 1.8),
    lfo: [],
    glide: 0,
    mono: false,
    gain: 1,
    ...p,
    grain: g,
    macros: p.macros ?? u.macros,
    // Presets with macros of their own route them themselves.
    mod: [...(p.macros ? [] : u.mod), ...(p.mod ?? [])].slice(0, 32),
  };
}

const reverb = (mix: number, size = 0.8) => ({ ...fxUnit('reverb', { size, damp: 0.4, predelay: 20, lowCut: 250 }), mix });
const delay = (mix: number, beats = 6) => ({ ...fxUnit('delay', { sync: 1, beats, feedback: 0.45 }), mix });
const chorus = (mix: number) => ({ ...fxUnit('chorus'), mix });

export const GRAIN_PRESETS: GrainPreset[] = [
  {
    id: 'g-glass-cloud',
    name: 'Glass Cloud',
    group: 'Synth Pad',
    sub: 'Granular pad',
    patch: patch(grain('y-frozen-glass-pad@60.64.67.71', { position: 0.35, scan: 0.08, spray: 0.15, size: 180, density: 30, spread: 0.85 }), {
      gain: 0.93,
      amp: adsr(0.9, 1, 1, 2.2),
      lfo: [lfo('sine', 0.13)],
      mod: [route('lfo1', 'grain.position', 0.08)],
      chain: [chorus(0.3), reverb(0.35)],
    }),
  },
  {
    id: 'g-choir-haze',
    name: 'Choir Haze',
    group: 'Synth Pad',
    sub: 'Granular pad',
    patch: patch(
      grain('y-angel-choir-pad@60.63.67', {
        position: 0.4,
        spray: 0.2,
        size: 260,
        density: 22,
        pitchSpray: 1200,
        snap: 'oct',
        spread: 1,
        reverse: 0.3,
        level: 0.7,
      }),
      {
        gain: 1.75,
        amp: adsr(1.2, 1, 1, 2.5),
        chain: [reverb(0.4, 0.9)],
      },
    ),
  },
  {
    id: 'g-frozen-horizon',
    name: 'Frozen Horizon',
    group: 'Synth Pad',
    sub: 'Granular pad',
    patch: patch(grain('y-supersaw-horizon@60.64.67', { position: 0.45, spray: 0.04, size: 300, density: 40, spread: 1, freeze: true }), {
      gain: 1.1,
      amp: adsr(0.4, 1, 1, 1.8),
      filter: { ...DEFAULT_FILTER, cutoff: 7000 },
      chain: [reverb(0.3)],
    }),
  },
  {
    id: 'g-reverse-bloom',
    name: 'Reverse Bloom',
    group: 'Synth Pad',
    sub: 'Granular pad',
    patch: patch(grain('y-cloud-nine-pad@60.64.67.72', { position: 0.3, scan: 0.05, spray: 0.2, size: 380, density: 18, reverse: 1, spread: 0.9 }), {
      gain: 1.0,
      amp: adsr(1.5, 1, 1, 2.5),
      chain: [delay(0.2, 7), reverb(0.35)],
    }),
  },
  {
    id: 'g-vocal-stutter',
    name: 'Vocal Stutter',
    group: 'Chords & Stabs',
    sub: 'Vocal chops',
    patch: patch(grain('y-vox-lead~60.63.67.70.72.67', { position: 0.2, spray: 0.3, size: 70, density: 12, shape: 'sharp', spread: 0.4, level: 0.9 }), {
      gain: 1.6,
      amp: adsr(0.005, 0.3, 1, 0.3),
      lfo: [lfo('random', 4, { beats: 0.25 })],
      mod: [route('lfo1', 'grain.position', 0.25)],
      chain: [delay(0.25, 4), reverb(0.2)],
    }),
  },
  {
    id: 'g-chop-shop',
    name: 'Chop Shop',
    group: 'Chords & Stabs',
    sub: 'Vocal chops',
    patch: patch(
      grain('y-vocal-chop-pluck~60.62.67.65.63.60', {
        position: 0.5,
        spray: 0.5,
        size: 110,
        density: 10,
        shape: 'sharp',
        pitchSpray: 1200,
        snap: 'minor',
        spread: 0.6,
        level: 0.9,
      }),
      {
        gain: 1.5,
        amp: adsr(0.005, 0.3, 1, 0.4),
        chain: [delay(0.3, 5), reverb(0.2)],
      },
    ),
  },
  {
    id: 'g-formant-voice',
    name: 'Formant Voice',
    group: 'Synth Lead',
    sub: 'Granular lead',
    patch: patch(grain('y-vox-lead', { position: 0.4, scan: 0.03, spray: 0.02, mode: 'formant', spread: 0.2, level: 0.8 }), {
      gain: 1.7,
      amp: adsr(0.02, 0.3, 1, 0.35),
      lfo: [{ target: 'pitch', shape: 'sine', rate: 5.2, depth: 18, delay: 0.35 }],
      chain: [chorus(0.25), delay(0.2), reverb(0.2)],
      macros: [
        { name: 'Position', value: 0 },
        { name: 'Vowel move', value: 0 },
        { name: 'Width', value: 0 },
        { name: 'Spray', value: 0 },
      ],
      mod: [
        route('macro1', 'grain.position', 0.6),
        route('macro2', 'grain.scan', 0.15),
        route('macro3', 'grain.spread', 0.8),
        route('macro4', 'grain.spray', 0.3),
      ],
    }),
  },
  {
    id: 'g-glitch-stutter',
    name: 'Glitch Stutter',
    group: 'Arp & Sequence',
    sub: 'Granular texture',
    patch: patch(
      grain('y-future-pluck~60.67.72.67', { position: 0.3, scan: 2, spray: 0.08, size: 18, density: 70, shape: 'sharp', spread: 0.7, reverse: 0.2 }),
      {
        gain: 1.8,
        amp: adsr(0.005, 0.2, 1, 0.3),
        lfo: [lfo('square', 2, { beats: 0.5 })],
        mod: [route('lfo1', 'grain.position', 0.2), route('lfo1', 'grain.size', 0.05)],
        chain: [delay(0.2, 3)],
      },
    ),
  },
  {
    id: 'g-bell-dust',
    name: 'Bell Dust',
    group: 'Keys & Bells',
    sub: 'Granular texture',
    patch: patch(
      grain('y-bell-pluck~72.76.79.84', {
        position: 0.1,
        scan: 0.2,
        spray: 0.6,
        size: 45,
        density: 55,
        pitchSpray: 1200,
        snap: 'penta',
        spread: 1,
        level: 0.75,
      }),
      {
        gain: 1.3,
        amp: adsr(0.3, 1, 1, 2),
        chain: [delay(0.25, 6), reverb(0.4)],
      },
    ),
  },
  {
    id: 'g-kalimba-rain',
    name: 'Kalimba Rain',
    group: 'Pluck',
    sub: 'Granular texture',
    patch: patch(
      grain('y-thumb-piano-pluck~60.64.67.72', {
        position: 0.2,
        spray: 1,
        size: 28,
        density: 40,
        shape: 'sharp',
        pitchSpray: 700,
        snap: 'fifth',
        spread: 1,
        level: 0.8,
      }),
      {
        gain: 1.1,
        amp: adsr(0.1, 1, 1, 1.5),
        chain: [reverb(0.35)],
      },
    ),
  },
  {
    id: 'g-grain-riser',
    name: 'Grain Riser',
    group: 'FX & Risers',
    sub: 'Granular riser',
    patch: patch(grain('y-noise-wash', { position: 0.2, scan: 0.4, spray: 0.3, size: 120, density: 10, spread: 1 }), {
      gain: 1.5,
      amp: adsr(0.5, 1, 1, 1.5),
      menv: adsr(8, 1, 1, 1),
      pitch: { semis: 12, time: 8, rise: true },
      filter: { ...DEFAULT_FILTER, type: 'hp', cutoff: 200, env: 5 },
      fenv: adsr(8, 1, 1, 1),
      mod: [route('env3', 'grain.density', 0.8), route('env3', 'grain.size', -0.18)],
      chain: [reverb(0.35)],
    }),
  },
  {
    id: 'g-shimmer-rise',
    name: 'Shimmer Rise',
    group: 'FX & Risers',
    sub: 'Granular riser',
    patch: patch(grain('y-tension-riser', { position: 0.1, scan: 0.6, spray: 0.1, size: 90, density: 20, pitchSpray: 1200, snap: 'oct', spread: 1 }), {
      gain: 1.4,
      amp: adsr(1, 1, 1, 1.5),
      menv: adsr(6, 1, 1, 1),
      mod: [route('env3', 'grain.density', 0.6), route('env3', 'grain.spread', 0.3)],
      chain: [delay(0.25, 4), reverb(0.4)],
    }),
  },
  {
    id: 'g-space-drift',
    name: 'Space Drift',
    group: 'FX & Risers',
    sub: 'Atmosphere',
    patch: patch(grain('y-deep-space-drone', { position: 0.3, scan: 0.05, spray: 0.3, size: 420, density: 12, reverse: 0.5, spread: 1 }), {
      gain: 1.1,
      amp: adsr(2, 1, 1, 3),
      lfo: [lfo('sine', 0.07)],
      mod: [route('lfo1', 'grain.position', 0.15)],
      chain: [reverb(0.45, 0.95)],
    }),
  },
  {
    id: 'g-desert-air',
    name: 'Desert Air',
    group: 'FX & Risers',
    sub: 'Atmosphere',
    patch: patch(grain('y-desert-wind', { position: 0.3, scan: 0.1, spray: 0.4, size: 250, density: 16, mode: 'fixed', spread: 1, reverse: 0.3 }), {
      gain: 2.8,
      amp: adsr(1.5, 1, 1, 2.5),
      filter: { ...DEFAULT_FILTER, type: 'bp', cutoff: 1200, res: 0.3, keytrack: 1 },
      lfo: [lfo('triangle', 0.1)],
      mod: [route('lfo1', 'filter.cutoff', 0.12)],
      chain: [reverb(0.4)],
    }),
  },
];

const BY_ID = new Map(GRAIN_PRESETS.map((p) => [p.id, p]));

export const isGrainPresetId = (id: string) => id.startsWith('g-');

export function grainPreset(id: string): GrainPreset | undefined {
  return BY_ID.get(id);
}
