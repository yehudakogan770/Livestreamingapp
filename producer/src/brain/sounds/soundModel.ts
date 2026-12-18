// Lumora's own sound model: what kind of sound one note or hit is (17 kinds),
// and what it sounds like as 32 numbers, so sounds that sound alike can be
// found ("Sounds like this"). Trained by producer/tools/brain/train-sounds.ts
// on the app's own recorded sounds.

import type { SoundCategory } from '../../audio/types';
import type { PsrCategory } from '../../formats/sounds/types';
import { unpackModel } from '../pack';
import { SOUND_FEATURES, soundFeatures } from './soundFeatures';

export const SOUND_CLASSES = [
  'kick',
  'snare',
  'clap',
  'hat',
  'cymbal',
  'tom',
  'perc',
  'piano',
  'keys',
  'organ',
  'guitar',
  'bass',
  'strings',
  'pad',
  'brass',
  'woodwind',
  'lead',
] as const;
export type SoundClass = (typeof SOUND_CLASSES)[number];

export const SOUND_CLASS_NAMES: Record<SoundClass, string> = {
  kick: 'Kick',
  snare: 'Snare',
  clap: 'Clap',
  hat: 'Hi-hat',
  cymbal: 'Open hat or cymbal',
  tom: 'Tom',
  perc: 'Percussion',
  piano: 'Piano',
  keys: 'Electric piano',
  organ: 'Organ',
  guitar: 'Guitar',
  bass: 'Bass',
  strings: 'Strings',
  pad: 'Pad or choir',
  brass: 'Brass',
  woodwind: 'Woodwind',
  lead: 'Synth',
};

export const isDrumClass = (c: SoundClass) => SOUND_CLASSES.indexOf(c) < 7;

/** The keyboard category an imported sound of each kind is listed under. */
export const CLASS_CATEGORY: Record<SoundClass, PsrCategory> = {
  kick: 'Perc & Drum',
  snare: 'Perc & Drum',
  clap: 'Perc & Drum',
  hat: 'Perc & Drum',
  cymbal: 'Perc & Drum',
  tom: 'Perc & Drum',
  perc: 'Perc & Drum',
  piano: 'Piano',
  keys: 'E.Piano',
  organ: 'Organ',
  guitar: 'Guitar',
  bass: 'Bass',
  strings: 'Strings',
  pad: 'Choir & Pad',
  brass: 'Brass',
  woodwind: 'Woodwind',
  lead: 'Synth',
};

/** The kind of a built-in melodic sound, from its category (training labels). */
export const CATEGORY_CLASS: Partial<Record<SoundCategory, SoundClass>> = {
  Piano: 'piano',
  Keys: 'keys',
  Organ: 'organ',
  Guitar: 'guitar',
  Bass: 'bass',
  Strings: 'strings',
  Pad: 'pad',
  Vocal: 'pad',
  Brass: 'brass',
  'Synth brass': 'brass',
  Woodwind: 'woodwind',
  'Synth lead': 'lead',
};

/** A drum hit's kind from its General MIDI key. */
export function classOfDrumKey(key: number): SoundClass {
  if (key === 35 || key === 36) return 'kick';
  if (key === 38 || key === 40) return 'snare';
  if (key === 39) return 'clap';
  if (key === 42 || key === 44) return 'hat';
  if ([46, 49, 51, 52, 53, 55, 57, 59].includes(key)) return 'cymbal';
  if ([41, 43, 45, 47, 48, 50].includes(key)) return 'tom';
  return 'perc';
}

export const EMBED = 32;
const HIDDEN = 64;

export interface SoundModel {
  mean: Float32Array;
  std: Float32Array;
  w1: Float32Array;
  b1: Float32Array;
  w2: Float32Array;
  b2: Float32Array;
  w3: Float32Array;
  b3: Float32Array;
  /** Built-in sounds and what each sounds like (for "Sounds like this"). */
  index: { id: string; vec: Float32Array }[];
  meta: SoundMeta;
}

export interface SoundMeta {
  classes: string[];
  features: number;
  index: string[];
  eval?: Record<string, number>;
}

/** Class probabilities and the sound's 32 numbers (unit length). */
export function runSound(m: SoundModel, f: Float32Array): { p: Float32Array; vec: Float32Array } {
  const x = new Float32Array(SOUND_FEATURES);
  for (let i = 0; i < x.length; i++) x[i] = (f[i]! - m.mean[i]!) / m.std[i]!;
  const layer = (w: Float32Array, b: Float32Array, inp: Float32Array, n: number, relu: boolean) => {
    const out = new Float32Array(n);
    for (let o = 0; o < n; o++) {
      let s = b[o]!;
      for (let i = 0; i < inp.length; i++) s += w[o * inp.length + i]! * inp[i]!;
      out[o] = relu && s < 0 ? 0 : s;
    }
    return out;
  };
  const h1 = layer(m.w1, m.b1, x, HIDDEN, true);
  const h2 = layer(m.w2, m.b2, h1, EMBED, true);
  const z = layer(m.w3, m.b3, h2, SOUND_CLASSES.length, false);
  const max = Math.max(...z);
  let sum = 0;
  const p = z.map((v) => ((sum += Math.exp(v - max)), Math.exp(v - max)));
  for (let i = 0; i < p.length; i++) p[i]! /= sum;
  return { p, vec: unit(h2) };
}

export function unit(v: Float32Array): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}

export interface Heard {
  kind: SoundClass;
  /** 0–1 */
  sure: number;
  vec: Float32Array;
}

/** What kind of sound `x` (mono, at `rate`) is. */
export function hearSound(m: SoundModel, x: Float32Array, rate: number): Heard {
  const { p, vec } = runSound(m, soundFeatures(x, rate));
  let best = 0;
  for (let i = 1; i < p.length; i++) if (p[i]! > p[best]!) best = i;
  return { kind: SOUND_CLASSES[best]!, sure: p[best]!, vec };
}

/** The built-in sounds most like `vec`, closest first. */
export function soundsLike(
  m: SoundModel,
  vec: Float32Array,
  count = 12,
  skip?: string,
  extra: { id: string; vec: Float32Array }[] = [],
): { id: string; like: number }[] {
  const all = [...m.index, ...extra].filter((e) => e.id !== skip);
  return all
    .map((e) => {
      let d = 0;
      for (let i = 0; i < EMBED; i++) d += e.vec[i]! * vec[i]!;
      return { id: e.id, like: d };
    })
    .sort((a, b) => b.like - a.like)
    .slice(0, count);
}

export function loadSoundModel(bytes: Uint8Array): SoundModel {
  const { meta, tensors } = unpackModel<SoundMeta>(bytes);
  if (meta.features !== SOUND_FEATURES || meta.classes.join() !== SOUND_CLASSES.join())
    throw new Error('This sound model does not fit this version of the app.');
  const t = (k: string) => tensors[k]!.data;
  const idx = t('index');
  return {
    mean: t('mean'),
    std: t('std'),
    w1: t('w1'),
    b1: t('b1'),
    w2: t('w2'),
    b2: t('b2'),
    w3: t('w3'),
    b3: t('b3'),
    index: meta.index.map((id, i) => ({ id, vec: unit(idx.slice(i * EMBED, (i + 1) * EMBED)) })),
    meta,
  };
}
