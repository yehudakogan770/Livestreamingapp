// The vocoder's settings as data: ranges, defaults, the presets (EDM and
// talk box) and repair (files and storage never trust what they read). The
// Mixer's Vocoder panel, MIDI learn, "Describe an effect" and the engine all
// use these.

import type { VocoderSettings } from './dsp';

export type { VocoderSettings };

/** Where the modulator (the voice) comes from: a part, an audio track, the live mic, or nothing yet. */
export type VocoderSource = `part:${string}` | `audio:${string}` | 'mic' | '';

export const MIC_SOURCE = 'mic';

export interface VocoderRange {
  key: keyof VocoderSettings;
  label: string;
  min: number;
  max: number;
  unit: '' | 'Hz' | 'dB' | '%' | 'ms' | 'st' | 'bands';
  log?: boolean;
  /** Whole numbers only. */
  step?: 1;
}

/** The knobs (carrier and drone are chosen by name; see CARRIERS). */
export const VOCODER_RANGES: readonly VocoderRange[] = [
  { key: 'bands', label: 'Bands', min: 8, max: 40, unit: 'bands', step: 1 },
  { key: 'low', label: 'Low', min: 60, max: 1000, unit: 'Hz', log: true },
  { key: 'high', label: 'High', min: 2000, max: 16000, unit: 'Hz', log: true },
  { key: 'width', label: 'Band width', min: 0.25, max: 2, unit: '%', log: true },
  { key: 'formant', label: 'Formant', min: -12, max: 12, unit: 'st' },
  { key: 'attack', label: 'Attack', min: 0.5, max: 100, unit: 'ms', log: true },
  { key: 'release', label: 'Release', min: 5, max: 1000, unit: 'ms', log: true },
  { key: 'unvoiced', label: 'Unvoiced', min: 0, max: 1, unit: '%' },
  { key: 'noise', label: 'S as noise', min: 0, max: 1, unit: '%' },
  { key: 'enhance', label: 'Enhance', min: 0, max: 1, unit: '%' },
  { key: 'spread', label: 'Spread', min: 0, max: 1, unit: '%' },
  { key: 'mix', label: 'Dry/wet', min: 0, max: 1, unit: '%' },
  { key: 'out', label: 'Output', min: -24, max: 24, unit: 'dB' },
];

/** The carriers, by number (VocoderSettings.carrier). */
export const CARRIERS = [
  { id: 0, name: 'Part', about: 'The part’s own sound (a synth, a pad, chords)' },
  { id: 1, name: 'Saw', about: 'A built-in saw playing the part’s newest note' },
  { id: 2, name: 'Noise', about: 'Noise: a whisper with no pitch' },
  { id: 3, name: 'Chord', about: 'Built-in saws playing every note the part holds' },
] as const;

/** Drone notes offered (MIDI; 0: silent between notes). */
export const DRONE_NOTES = [0, 36, 40, 43, 45, 48, 52, 55, 57, 60] as const;

export const DEFAULT_VOCODER: VocoderSettings = {
  bands: 20,
  low: 100,
  high: 8000,
  width: 1,
  formant: 0,
  attack: 2,
  release: 35,
  unvoiced: 0.5,
  noise: 0.3,
  carrier: 0,
  drone: 0,
  enhance: 0.6,
  mix: 1,
  spread: 0.3,
  out: 0,
};

export interface VocoderPreset {
  id: string;
  name: string;
  about: string;
  /** Shown in its own group (the talk box set). */
  talkbox?: boolean;
  settings: VocoderSettings;
}

const v = (x: Partial<VocoderSettings>): VocoderSettings => ({ ...DEFAULT_VOCODER, ...x });

export const VOCODER_PRESETS: readonly VocoderPreset[] = [
  {
    id: 'robot-voice',
    name: 'Robot voice',
    about: 'A flat, steady robot: a built-in saw on C3 (or the notes played), crisp S sounds',
    settings: v({ carrier: 1, drone: 48, bands: 20, attack: 2, release: 35, enhance: 0.9, unvoiced: 0.6, noise: 0.2, spread: 0.1 }),
  },
  {
    id: 'house-chords',
    name: 'French house chords',
    about: 'Filter-house vocoder chords: every note the part holds sings the words',
    settings: v({ carrier: 3, bands: 24, low: 90, high: 9000, attack: 2, release: 30, enhance: 0.75, unvoiced: 0.45, spread: 0.45 }),
  },
  {
    id: 'whisper-pad',
    name: 'Whisper pad',
    about: 'Breathy, pitchless words from noise, wide and soft',
    settings: v({ carrier: 2, bands: 32, low: 120, high: 12000, attack: 6, release: 180, enhance: 0.4, unvoiced: 0.3, noise: 0.6, spread: 0.85, out: 6 }),
  },
  {
    id: 'choir',
    name: 'Choir vocoder',
    about: 'The part’s pad as a wide, soft choir: many bands, a slightly deeper formant',
    settings: v({ carrier: 0, bands: 28, low: 80, high: 10000, width: 1.2, formant: -2, attack: 10, release: 220, enhance: 0.7, unvoiced: 0.25, spread: 0.75 }),
  },
  {
    id: 'formant-lead',
    name: 'Formant lead',
    about: 'A bright saw lead that speaks: fewer bands, formant up, quick',
    settings: v({ carrier: 1, bands: 16, low: 150, high: 7000, width: 1.3, formant: 5, attack: 1.5, release: 40, enhance: 0.85, unvoiced: 0.35, spread: 0.2 }),
  },
  {
    id: 'classic-16',
    name: 'Classic 16-band',
    about: 'The hardware sound: sixteen bands on the part’s own synth',
    settings: v({ carrier: 0, bands: 16, low: 100, high: 8000, attack: 3, release: 40, enhance: 0.5, unvoiced: 0.5, spread: 0.3 }),
  },
  {
    id: 'hi-def',
    name: 'Hi-def 40',
    about: 'Forty narrow bands: the clearest words, a glassy tone',
    settings: v({ carrier: 0, bands: 40, low: 70, high: 14000, width: 0.8, attack: 2, release: 50, enhance: 0.8, unvoiced: 0.55, spread: 0.4 }),
  },
  {
    id: 'dark-monster',
    name: 'Dark monster',
    about: 'A huge, low voice: chords with the formant far down and the top rolled off',
    settings: v({ carrier: 3, bands: 20, low: 60, high: 5000, formant: -9, attack: 6, release: 120, enhance: 0.7, unvoiced: 0.2, spread: 0.3 }),
  },
  {
    id: 'tiny-voice',
    name: 'Tiny voice',
    about: 'A small, bright voice: formant far up',
    settings: v({ carrier: 1, bands: 20, low: 150, high: 9000, formant: 8, attack: 1.5, release: 40, enhance: 0.8, unvoiced: 0.5, spread: 0.2, out: 2 }),
  },
  {
    id: 'gated-chop',
    name: 'Gated chop',
    about: 'Very fast bands: every syllable cuts the chord on and off, for rhythmic chops',
    settings: v({ carrier: 3, bands: 18, attack: 0.5, release: 12, enhance: 0.8, unvoiced: 0.3, spread: 0.6 }),
  },
  // The talk box set: few, wide bands (a mouth shaping one sound), a fast response.
  {
    id: 'talkbox',
    name: 'Talk box',
    about: 'The tube-in-the-mouth sound: a saw shaped by a few wide, vowel-like bands',
    talkbox: true,
    settings: v({
      carrier: 1,
      bands: 12,
      low: 200,
      high: 4500,
      width: 1.9,
      formant: 1,
      attack: 1.5,
      release: 30,
      enhance: 0.95,
      unvoiced: 0.15,
      noise: 0,
      spread: 0,
      out: -3,
    }),
  },
  {
    id: 'talkbox-funk',
    name: 'Talk box funk lead',
    about: 'A rounder talk box on the part’s own synth, for funky leads',
    talkbox: true,
    settings: v({
      carrier: 0,
      bands: 10,
      low: 250,
      high: 4000,
      width: 2,
      formant: -1,
      attack: 2,
      release: 45,
      enhance: 0.9,
      unvoiced: 0.1,
      noise: 0,
      spread: 0,
      mix: 0.9,
      out: -3,
    }),
  },
  {
    id: 'talkbox-chords',
    name: 'Talk box chords',
    about: 'Talk box vowels on every note held: wah-like chords',
    talkbox: true,
    settings: v({
      carrier: 3,
      bands: 12,
      low: 220,
      high: 5000,
      width: 1.8,
      attack: 2,
      release: 40,
      enhance: 0.95,
      unvoiced: 0.1,
      noise: 0,
      spread: 0.25,
      out: -3,
    }),
  },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Vocoder settings from anything (missing or bad numbers take the default). */
export function vocoderSettings(x: unknown): VocoderSettings {
  const o = isObject(x) ? x : {};
  const out = { ...DEFAULT_VOCODER } as unknown as Record<string, number>;
  for (const r of VOCODER_RANGES) {
    const val = o[r.key];
    if (typeof val === 'number' && Number.isFinite(val)) out[r.key] = r.step ? Math.round(clamp(val, r.min, r.max)) : clamp(val, r.min, r.max);
  }
  const c = o.carrier;
  if (typeof c === 'number' && Number.isFinite(c)) out.carrier = clamp(Math.round(c), 0, 3);
  const d = o.drone;
  if (typeof d === 'number' && Number.isFinite(d)) out.drone = d < 12 ? 0 : clamp(Math.round(d), 24, 96);
  const s = out as unknown as VocoderSettings;
  if (s.high < s.low * 2) s.high = Math.min(16000, s.low * 2);
  return s;
}

/** A source from anything ('' when it isn't one). */
export function vocoderSource(x: unknown): VocoderSource {
  if (x === MIC_SOURCE) return 'mic';
  if (typeof x !== 'string') return '';
  const m = /^(part|audio):(.{1,100})$/.exec(x.trim());
  return m ? (`${m[1]}:${m[2]}` as VocoderSource) : '';
}

/** The key of a preset whose settings these are ('' for none). */
export function vocoderPresetOf(s: VocoderSettings): string {
  const j = JSON.stringify(vocoderSettings(s));
  return VOCODER_PRESETS.find((p) => JSON.stringify(vocoderSettings(p.settings)) === j)?.id ?? '';
}
