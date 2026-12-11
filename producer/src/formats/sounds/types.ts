// Sounds the owner brings in (bought sound packs: WAV/AIFF sets, SoundFonts,
// SFZ instruments): what the readers in this folder make of them, before they
// are kept on the device (store/userSounds.ts) and played (audio/userBank.ts).
//
import type { SamplerDoc, SamplerPlay } from './samplerDoc';

// An instrument is a list of regions, as samplers have them: a sample played
// on a range of keys and of velocities, from its root key, looped or not.

/** The kinds of sound on a Yamaha PSR's Voice Selection display. */
export const PSR_CATEGORIES = [
  'Piano',
  'E.Piano',
  'Organ',
  'Accordion',
  'Guitar',
  'Bass',
  'Strings',
  'Choir & Pad',
  'Brass',
  'Woodwind',
  'Synth',
  'Perc & Drum',
  'World',
  'FX',
] as const;
export type PsrCategory = (typeof PSR_CATEGORIES)[number];

/**
 * Samples, 16-bit (what the app's own sounds are, and half the size of float):
 * channels interleaved. Higher-resolution files are rounded to 16 bits.
 */
export interface PcmSample {
  kind: 'pcm';
  rate: number;
  channels: number;
  frames: number;
  data: Int16Array;
}

/**
 * A compressed file (MP3, Ogg, FLAC, M4A) kept as it came: the browser decodes
 * it when the sound is played (smaller than the samples).
 */
export interface EncodedSample {
  kind: 'encoded';
  /** The file's extension, lower case, no dot ("mp3"). */
  ext: string;
  bytes: Uint8Array;
}

export type SampleData = PcmSample | EncodedSample;

/** One sample on a range of keys and velocities. */
export interface Region {
  /** Index into the instrument's samples. */
  sample: number;
  lo: number;
  hi: number;
  vlo: number;
  vhi: number;
  /** The key that plays the sample at its own pitch; a fraction for tuning (60.25 = a quarter tone sharp... of 60 played lower). */
  root: number;
  /** The part of the sample played, in frames (end exclusive); all of it when left out. */
  start?: number;
  end?: number;
  /** Loop start and end (exclusive), in frames of the sample. */
  loop?: [number, number];
  /** Loudness, linear (1 = as recorded). */
  gain: number;
  /** −1 (left) … 1 (right). */
  pan: number;
  /** Seconds the note takes to fade after the key is let go (undefined: the instrument's). */
  release?: number;
}

export interface Instrument {
  name: string;
  drums: boolean;
  category: PsrCategory;
  regions: Region[];
  samples: SampleData[];
  /** The keyboard voice it stands for when a style is saved for the keyboard (General MIDI program, bank). */
  program: number;
  /** Where it came from ("Strings.sf2", "Piano/"), for the list. */
  source: string;
  /** Note names in its files were read with this middle C (only when the names gave the keys). */
  naming?: 'yamaha' | 'scientific';
  /** Only when its keys came from note names in file names: the same set read the other way (C4 = middle C). */
  flipped?: () => Instrument;
  /** Made in the Sampler: how its notes are shaped (envelope, filter). */
  play?: SamplerPlay;
  /** A kit made in the Sampler: the names of its keys (its slices). */
  keyNames?: Record<number, string>;
  /** Made in the Sampler: the whole edit, to open it there again (its last sample is the original recording). */
  sampler?: SamplerDoc;
}

/** A file to read: its path inside the chosen folder (or just its name) and how to get its bytes. */
export interface InputFile {
  path: string;
  size: number;
  bytes(): Promise<Uint8Array>;
}

/** What could not be imported, and why (shown in the list). */
export interface Skipped {
  path: string;
  reason: string;
}

/** A file that is not what it says, or that the readers will not take. */
export class SoundFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SoundFileError';
  }
}

// ---- Limits (a broken or hostile file never takes all the memory) ----------

/** One audio file. */
export const MAX_AUDIO_FILE = 256 * 1024 * 1024;
/** One SoundFont (big General MIDI sets are a few hundred MB). */
export const MAX_SOUNDFONT = 1024 * 1024 * 1024;
/** An SFZ text. */
export const MAX_SFZ_TEXT = 8 * 1024 * 1024;
/** Everything chosen at once. */
export const MAX_TOTAL = 2 * 1024 * 1024 * 1024;
/** Files chosen at once. */
export const MAX_FILES = 5000;
/** Regions of one instrument. */
export const MAX_REGIONS = 20000;
/** Frames of one sample (about 25 minutes at 44.1 kHz). */
export const MAX_FRAMES = 64 * 1024 * 1024;

/** Size of a sample as kept on the device, in bytes. */
export function sampleBytes(s: SampleData): number {
  return s.kind === 'pcm' ? s.data.byteLength : s.bytes.byteLength;
}

export function instrumentBytes(i: Pick<Instrument, 'samples'>): number {
  return i.samples.reduce((n, s) => n + sampleBytes(s), 0);
}

/** Lowest and highest key with a sound. */
export function keyRange(i: Pick<Instrument, 'regions'>): [number, number] {
  let lo = 127;
  let hi = 0;
  for (const r of i.regions) {
    lo = Math.min(lo, r.lo);
    hi = Math.max(hi, r.hi);
  }
  return lo > hi ? [0, 0] : [lo, hi];
}

/** Velocity layers: the most layers any key has. */
export function layerCount(i: Pick<Instrument, 'regions'>): number {
  let most = 0;
  for (let k = 0; k < 128; k++) {
    let n = 0;
    for (const r of i.regions) if (k >= r.lo && k <= r.hi) n++;
    most = Math.max(most, n);
  }
  return most;
}

export const clampInt = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(x) ? x : lo)));
