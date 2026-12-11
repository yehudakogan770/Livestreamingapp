// What the Sampler (ui/Sampler.tsx) keeps with a sound it made, beside the
// samples: how its notes are shaped when played (an envelope and a filter, the
// way a hardware sampler plays its samples), and the whole edit (the original
// recording's trim, fades, gain, slices, loop and key map) so the sound can be
// opened in the Sampler again and changed.
//
// Plain data, kept in the browser's database with the sound
// (store/userSounds.ts). A record read back is checked and repaired here
// (another version, damaged): anything that doesn't make sense is put back to
// its default, never trusted.

import { PSR_CATEGORIES, type PsrCategory } from './types';

export type SamplerFilter = 'off' | 'lowpass' | 'highpass' | 'bandpass';
export const SAMPLER_FILTERS: readonly SamplerFilter[] = ['off', 'lowpass', 'highpass', 'bandpass'];

/** How each note of a sampled instrument is shaped. */
export interface SamplerPlay {
  /** Attack, decay and release in seconds; sustain 0–1. */
  a: number;
  d: number;
  s: number;
  r: number;
  filter: SamplerFilter;
  /** Hz. */
  cutoff: number;
  /** Resonance 0–1 (as the Sound Designer's: up to an 18 dB peak; a narrower band for band pass). */
  res: number;
  /** 0–1: how much darker a soft note is (the cutoff falls up to 4 octaves at the softest). */
  velFilter: number;
}

export const DEFAULT_PLAY: SamplerPlay = { a: 0.002, d: 0.3, s: 1, r: 0.25, filter: 'off', cutoff: 18000, res: 0.1, velFilter: 0 };

export type FadeShape = 'linear' | 'smooth' | 'exp';
export const FADE_SHAPES: readonly FadeShape[] = ['linear', 'smooth', 'exp'];

/** The edit of the recording, in frames of the original (nothing is cut from it). */
export interface SampleEdit {
  start: number;
  /** Exclusive. */
  end: number;
  fadeIn: number;
  fadeOut: number;
  fadeShape: FadeShape;
  /** Gain in dB (after normalizing, when on). */
  gainDb: number;
  /** Bring the loudest point of the kept part to −0.3 dBFS. */
  normalize: boolean;
}

export type SliceMethod = 'transients' | 'equal' | 'grid' | 'manual';
export const SLICE_METHODS: readonly SliceMethod[] = ['transients', 'equal', 'grid', 'manual'];

export interface SliceSettings {
  method: SliceMethod;
  /** 0–1. */
  sensitivity: number;
  /** Equal parts, 2–32. */
  divisions: number;
  /** The beat grid's tempo and step (in beats: 0.25 = a sixteenth note). */
  bpm: number;
  step: number;
}

/** The whole Sampler document of one sound. */
export interface SamplerDoc {
  version: 1;
  mode: 'instrument' | 'kit';
  name: string;
  category: PsrCategory;
  edit: SampleEdit;
  /** Instrument: the key that plays the sample at its own pitch, and how far off it is (cents). */
  root: number;
  fine: number;
  lo: number;
  hi: number;
  loop: boolean;
  /** Frames of the original; the loop's end is exclusive. */
  loopStart: number;
  loopEnd: number;
  /** Frames. */
  crossfade: number;
  play: SamplerPlay;
  /** Slice starts after the first one, in frames of the original, rising. */
  markers: number[];
  slice: SliceSettings;
  /** Kit: the key of each slice and its name. */
  keys: number[];
  names: string[];
}

export const MAX_SLICES = 64;

export function defaultDoc(frames: number, rate: number, name = 'My sample'): SamplerDoc {
  return {
    version: 1,
    mode: 'instrument',
    name,
    category: 'Synth',
    edit: { start: 0, end: frames, fadeIn: 0, fadeOut: Math.min(frames, Math.round(rate * 0.005)), fadeShape: 'linear', gainDb: 0, normalize: false },
    root: 60,
    fine: 0,
    lo: 0,
    hi: 127,
    loop: false,
    loopStart: Math.round(frames * 0.4),
    loopEnd: Math.round(frames * 0.9),
    crossfade: Math.round(rate * 0.05),
    play: { ...DEFAULT_PLAY },
    markers: [],
    slice: { method: 'transients', sensitivity: 0.5, divisions: 8, bpm: 120, step: 1 },
    keys: [],
    names: [],
  };
}

const num = (x: unknown, lo: number, hi: number, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
const int = (x: unknown, lo: number, hi: number, d: number): number => Math.round(num(x, lo, hi, d));
const pick = <T extends string>(x: unknown, list: readonly T[], d: T): T => (list.includes(x as T) ? (x as T) : d);

export function repairPlay(x: unknown): SamplerPlay {
  const p = (x ?? {}) as Partial<SamplerPlay>;
  const d = DEFAULT_PLAY;
  return {
    a: num(p.a, 0.001, 10, d.a),
    d: num(p.d, 0.001, 10, d.d),
    s: num(p.s, 0, 1, d.s),
    r: num(p.r, 0.005, 10, d.r),
    filter: pick(p.filter, SAMPLER_FILTERS, d.filter),
    cutoff: num(p.cutoff, 20, 20000, d.cutoff),
    res: num(p.res, 0, 1, d.res),
    velFilter: num(p.velFilter, 0, 1, d.velFilter),
  };
}

/** A Sampler document read back, made safe for a recording of `frames` frames. */
export function repairDoc(x: unknown, frames: number, rate: number): SamplerDoc {
  const d = defaultDoc(frames, rate);
  const o = (x ?? {}) as Partial<SamplerDoc>;
  const e = (o.edit ?? {}) as Partial<SampleEdit>;
  const start = int(e.start, 0, Math.max(0, frames - 1), 0);
  const end = int(e.end, start + 1, frames, frames);
  const len = end - start;
  const s = (o.slice ?? {}) as Partial<SliceSettings>;
  const markers = Array.isArray(o.markers)
    ? [...new Set(o.markers.filter((m): m is number => typeof m === 'number' && Number.isFinite(m)).map(Math.round))]
        .filter((m) => m > 0 && m < frames)
        .sort((a, b) => a - b)
        .slice(0, MAX_SLICES - 1)
    : [];
  const loopStart = int(o.loopStart, 0, frames - 1, d.loopStart);
  return {
    version: 1,
    mode: o.mode === 'kit' ? 'kit' : 'instrument',
    name: typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 60) : d.name,
    category: pick(o.category, PSR_CATEGORIES, o.mode === 'kit' ? 'Perc & Drum' : d.category),
    edit: {
      start,
      end,
      fadeIn: int(e.fadeIn, 0, len, 0),
      fadeOut: int(e.fadeOut, 0, len, 0),
      fadeShape: pick(e.fadeShape, FADE_SHAPES, 'linear'),
      gainDb: num(e.gainDb, -48, 24, 0),
      normalize: e.normalize === true,
    },
    root: int(o.root, 0, 127, 60),
    fine: num(o.fine, -50, 50, 0),
    lo: int(o.lo, 0, 127, 0),
    hi: int(o.hi, 0, 127, 127),
    loop: o.loop === true,
    loopStart,
    loopEnd: int(o.loopEnd, loopStart + 1, frames, Math.max(loopStart + 1, d.loopEnd)),
    crossfade: int(o.crossfade, 0, frames, d.crossfade),
    play: repairPlay(o.play),
    markers,
    slice: {
      method: pick(s.method, SLICE_METHODS, 'transients'),
      sensitivity: num(s.sensitivity, 0, 1, 0.5),
      divisions: int(s.divisions, 2, 32, 8),
      bpm: num(s.bpm, 30, 300, 120),
      step: num(s.step, 1 / 16, 16, 1),
    },
    keys: Array.isArray(o.keys) ? o.keys.map((k) => int(k, 0, 127, 36)).slice(0, MAX_SLICES) : [],
    names: Array.isArray(o.names) ? o.names.map((n) => (typeof n === 'string' ? n.slice(0, 40) : '')).slice(0, MAX_SLICES) : [],
  };
}
