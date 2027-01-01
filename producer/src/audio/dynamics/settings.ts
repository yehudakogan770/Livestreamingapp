// The multiband compressor's and the transient shaper's settings as data:
// ranges, defaults, presets and repair (files and storage never trust what
// they read). The Mixer (a part's or the master's inserts) and the Sound
// Designer's FX rack use the same settings and the same sound (dsp.ts).

import type { MultibandSettings, TransientSettings } from './dsp';

export type { MultibandSettings, TransientSettings };

export interface DynRange {
  key: string;
  label: string;
  min: number;
  max: number;
  unit: '' | 'Hz' | 'dB' | '%';
  log?: boolean;
}

export const MULTIBAND_RANGES: readonly DynRange[] = [
  { key: 'depth', label: 'Depth', min: 0, max: 1, unit: '%' },
  { key: 'time', label: 'Time', min: 0.1, max: 4, unit: '%', log: true },
  { key: 'up', label: 'Upward', min: 0, max: 1, unit: '%' },
  { key: 'down', label: 'Downward', min: 0, max: 1, unit: '%' },
  { key: 'inGain', label: 'In', min: -24, max: 24, unit: 'dB' },
  { key: 'outGain', label: 'Out', min: -24, max: 24, unit: 'dB' },
  { key: 'lowX', label: 'Low/mid', min: 40, max: 1000, unit: 'Hz', log: true },
  { key: 'highX', label: 'Mid/high', min: 600, max: 16000, unit: 'Hz', log: true },
  { key: 'lowGain', label: 'Low', min: -24, max: 24, unit: 'dB' },
  { key: 'midGain', label: 'Mid', min: -24, max: 24, unit: 'dB' },
  { key: 'highGain', label: 'High', min: -24, max: 24, unit: 'dB' },
];

export const TRANSIENT_RANGES: readonly DynRange[] = [
  { key: 'attack', label: 'Attack', min: -1, max: 1, unit: '%' },
  { key: 'sustain', label: 'Sustain', min: -1, max: 1, unit: '%' },
  { key: 'out', label: 'Output', min: -24, max: 24, unit: 'dB' },
];

/** The classic OTT sound (strong both ways, every band lifted back up). */
export const DEFAULT_MULTIBAND: MultibandSettings = {
  depth: 1,
  time: 1,
  up: 1,
  down: 1,
  inGain: 0,
  outGain: 5,
  lowX: 88,
  highX: 2500,
  lowGain: 6,
  midGain: 3,
  highGain: 6,
};

export const DEFAULT_TRANSIENT: TransientSettings = { attack: 0, sustain: 0, out: 0 };

export interface DynPreset<T> {
  id: string;
  name: string;
  about: string;
  settings: T;
}

export const MULTIBAND_PRESETS: readonly DynPreset<MultibandSettings>[] = [
  { id: 'ott', name: 'OTT', about: 'The EDM classic: loud parts pulled down, quiet detail pulled up, in three bands', settings: DEFAULT_MULTIBAND },
  {
    id: 'gentle-glue',
    name: 'Gentle glue',
    about: 'A light touch that evens out the bands without changing the sound',
    settings: { ...DEFAULT_MULTIBAND, depth: 0.3, time: 1.6, up: 0.5, outGain: 1.5, lowGain: 2, midGain: 1, highGain: 2 },
  },
  {
    id: 'bright-lift',
    name: 'Bright lift',
    about: 'Mostly upward, with the top band lifted: detail and air',
    settings: { ...DEFAULT_MULTIBAND, depth: 0.55, up: 1, down: 0.4, outGain: 1, lowGain: 0, midGain: 1, highGain: 6, highX: 3500 },
  },
  {
    id: 'tight-low',
    name: 'Tight low',
    about: 'The low band held firmly in place, fast; mids and highs left more open',
    settings: { ...DEFAULT_MULTIBAND, depth: 0.7, time: 0.5, up: 0.3, down: 1, outGain: 5, lowX: 150, lowGain: 4, midGain: 1, highGain: 1 },
  },
];

export const TRANSIENT_PRESETS: readonly DynPreset<TransientSettings>[] = [
  {
    id: 'punchy-kick',
    name: 'Punchy kick',
    about: 'A harder click at the start of each kick, the boom a little shorter',
    settings: { attack: 0.6, sustain: -0.2, out: -1 },
  },
  { id: 'snappy-snare', name: 'Snappy snare', about: 'More crack on the snare, the ring a touch longer', settings: { attack: 0.75, sustain: 0.15, out: -2 } },
  { id: 'tighten', name: 'Tighten', about: 'Shorter ring after every hit: drier, tighter drums', settings: { attack: 0.1, sustain: -0.7, out: 0 } },
  { id: 'room', name: 'Room', about: 'Softer hits and a longer ring: more of the room and the tail', settings: { attack: -0.3, sustain: 0.7, out: -2 } },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function repairWith<T extends object>(x: Record<string, unknown>, ranges: readonly DynRange[], d: T): T {
  const out = { ...d } as Record<string, number>;
  for (const r of ranges) {
    const v = x[r.key];
    if (typeof v === 'number' && Number.isFinite(v)) out[r.key] = clamp(v, r.min, r.max);
  }
  return out as T;
}

/** Multiband settings from anything (missing or bad numbers take the default). */
export function multibandSettings(x: unknown): MultibandSettings {
  const s = repairWith(isObject(x) ? x : {}, MULTIBAND_RANGES, DEFAULT_MULTIBAND);
  if (s.highX < s.lowX * 1.5) s.highX = Math.min(16000, s.lowX * 1.5);
  return s;
}

/** Transient settings from anything. */
export function transientSettings(x: unknown): TransientSettings {
  return repairWith(isObject(x) ? x : {}, TRANSIENT_RANGES, DEFAULT_TRANSIENT);
}

/** True when a transient shaper changes anything. */
export function transientActive(s: TransientSettings): boolean {
  return s.attack !== 0 || s.sustain !== 0 || s.out !== 0;
}
