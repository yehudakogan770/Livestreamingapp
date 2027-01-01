// Lumora Synth: what a synth preset is made of. A patch is plain data (the
// same patch plays live in the browser, renders a WAV file through an
// OfflineAudioContext, and renders in plain TypeScript for the tests and the
// tools, see play.ts and render.ts).
//
// The signal path of one note:
//
//   oscillators (1-4, each with unison voices, optional FM and pulse width
//   modulation) + sub oscillator + noise + a recorded layer
//     -> drive -> filter (low/high/band pass, 12 or 24 dB) -> amp -> out
//
// with an amp and a filter envelope, a pitch envelope, up to two LFOs (pitch,
// filter, amp, pan; free-running in Hz or synced to the tempo) and glide.

import type { Adsr } from '../voice';
import type { Warp } from './wavetables';

/** The oscillators' wave shapes: band-limited (no aliasing), see waves.ts. */
export const WAVES = [
  'sine',
  'triangle',
  'saw',
  'square',
  'pulse25',
  'pulse12',
  'softsaw',
  'hollow',
  'organ',
  'reed',
  'vowel-a',
  'vowel-o',
  'glass',
  'digital',
  'noise',
] as const;
export type Wave = (typeof WAVES)[number];

export interface FmMod {
  /** The modulator's frequency as a multiple of the note's. */
  ratio: number;
  /** Modulation index at the start of the note (peak deviation / modulator frequency). */
  index: number;
  /** Index the modulation settles to, as a share of `index`. */
  sustain: number;
  /** Seconds to settle. */
  decay: number;
}

export interface Pwm {
  /** Pulse width 0.05-0.5 (from a saw minus a shifted copy of itself). */
  width: number;
  /** How far the width moves (0-0.45). */
  depth: number;
  /** Rate in Hz. */
  rate: number;
}

export interface Osc {
  wave: Wave;
  /** Transpose in semitones (12 = an octave up). */
  semi: number;
  /** Fine tune in cents. */
  cents: number;
  /** Level 0-1. */
  level: number;
  /** Unison voices, 1-7. */
  unison: number;
  /** Total spread of the unison voices in cents (outermost to outermost). */
  detune: number;
  /** Stereo spread of the unison voices, 0-1. */
  spread: number;
  /** Analog drift in cents: each unison voice sits a little off, differently (0 for none). */
  drift?: number;
  /** Two-operator FM: a sine modulator on this oscillator's frequency. */
  fm?: FmMod;
  /** Pulse width modulation (saw oscillators only). */
  pwm?: Pwm;
  /** Sound Designer: play a wavetable (wavetables.ts) instead of `wave`. */
  table?: string;
  /** Position in the wavetable, 0-1. */
  pos?: number;
  /** How the wave is bent before it plays (wavetables.ts WARPS). */
  warp?: Warp;
  /** Warp amount 0-1 (for FM: the modulation index, 0-1 of 8). */
  warpAmt?: number;
  /** Unison blend 0-1: the level of the outer voices against the middle one (unset: all equal). */
  blend?: number;
  /** The oscillator's place in the stereo field, -1 (left) to 1. */
  pan?: number;
}

export type FilterType = 'lp' | 'hp' | 'bp' | 'notch' | 'comb' | 'formant' | 'off';

export interface Filter {
  type: FilterType;
  slope: 12 | 24;
  /** Cutoff in Hz at middle C with the filter envelope closed. */
  cutoff: number;
  /** Resonance 0-1. */
  res: number;
  /** Drive into the filter 0-1 (soft saturation). */
  drive: number;
  /** Key tracking 0-1 (1: the cutoff follows the note exactly). */
  keytrack: number;
  /** Envelope amount in octaves (negative closes the filter). */
  env: number;
  /** How much velocity opens the filter, in octaves between soft and hard. */
  vel: number;
  /** The formant filter's vowel, 0 (A) to 1 (U). */
  vowel?: number;
}

export type LfoTarget = 'pitch' | 'filter' | 'amp' | 'pan';
/** The shapes of an LFO: the four classic ones play as the browser's oscillators; the rest are drawn into a buffer. */
export type LfoShape = 'sine' | 'triangle' | 'square' | 'saw' | 'ramp' | 'custom' | 'random';

export interface Lfo {
  target: LfoTarget;
  shape: LfoShape;
  /** Rate in Hz (used when `beats` is not set). */
  rate: number;
  /** Synced to the tempo: beats per cycle (0.25 = sixteenth notes). */
  beats?: number;
  /** Depth: cents (pitch), octaves (filter), share 0-1 (amp), 0-1 (pan). */
  depth: number;
  /** Seconds before the LFO fades in (vibrato that comes in late). */
  delay: number;
  /** Sound Designer: the drawn shape (custom), values -1..1 spread over one cycle (2-64 points). */
  points?: number[];
  /** The drawn shape holds each point (steps) instead of sliding between them. */
  steps?: boolean;
  /** Keep running across notes (free) instead of starting with each note. */
  free?: boolean;
  /** Only the built-in route is used when unset: 'none' makes it a modulation source only. */
  route?: 'none';
}

export interface PitchEnv {
  /** Start this many semitones away and move to the note (negative: from below). */
  semis: number;
  /** Seconds to arrive. */
  time: number;
  /** A riser instead: start on the note and climb `semis` over `time` (straight line). */
  rise?: boolean;
}

/** A recorded sound of the bank under the synth (Brass, Strings and Bass families). */
export interface Layer {
  /** Sampled sound id (s-…). */
  sound: string;
  level: number;
  /** Transpose in semitones (12 or -12 for an octave layer). */
  semi: number;
}

export interface Patch {
  osc: Osc[];
  /** Sub oscillator an octave (or two) under the note. */
  sub?: { wave: 'sine' | 'triangle' | 'square'; level: number; octave: 1 | 2 };
  /** Noise level 0-1 (white, through the filter), with its own decay (0: held). */
  noise?: { level: number; decay: number };
  /** Notes played together from one key (a chord stab), semitones over the key. */
  chord?: number[];
  layers?: Layer[];
  filter: Filter;
  fenv: Adsr;
  amp: Adsr;
  pitch?: PitchEnv;
  lfo: Lfo[];
  /** Glide time in seconds between notes (mono). */
  glide: number;
  /** One note at a time (a new note cuts the one before). */
  mono: boolean;
  /** The preset's own effect, in front of the track's channel (see fx.ts). */
  fx?: SynthFx;
  /** Output gain (set when the library is made, so every preset sits at the bank's level). */
  gain: number;

  // ---- Sound Designer (patch version 2; all optional, so older presets play as before) ----
  /** Envelope 3 (a free modulation envelope; envelopes 1 and 2 are `amp` and `fenv`). */
  menv?: Adsr;
  /** The modulation matrix. */
  mod?: ModRoute[];
  /** Macro knobs 1-4 (values 0-1, with names). */
  macros?: Macro[];
  /** The editable effects chain (in place of `fx` when set). */
  chain?: FxUnit[];
  /** Most notes at once (unset: the engine's limit). */
  voices?: number;
  /** Mono only: a note played while another is held glides into it without starting the envelopes again. */
  legato?: boolean;
  /** Volume after the amp, 0-1 (a modulation target; unset: 1). */
  volume?: number;
  /** Place in the stereo field, -1 to 1 (unset: center). */
  pan?: number;
  /** The granular engine (grainDsp.ts): grains of a recorded sound, beside the oscillators. */
  grain?: Grain;
}

/** Grain shapes: a smooth (raised-cosine) window, or a sharp one (short edges, flat middle). */
export const GRAIN_SHAPES = ['smooth', 'sharp'] as const;
/** How a grain's pitch is set: by the key (faster or slower), keeping the formants, or fixed (the key is ignored). */
export const GRAIN_MODES = ['key', 'formant', 'fixed'] as const;
/** What the pitch spray snaps to. */
export const GRAIN_SNAPS = ['off', 'semi', 'oct', 'fifth', 'major', 'minor', 'penta'] as const;

/** The granular engine's settings (Patch.grain). */
export interface Grain {
  /** The sound played as grains (grainSources.ts: y-, s- or au- id). */
  source: string;
  /** The source's name as the user knows it (a file or clip name). */
  name?: string;
  /** Play position 0-1. */
  position: number;
  /** Scan speed (-2..2; 1: at the sound's own speed). */
  scan: number;
  /** Random spray of the start, 0-1 of the sound's length. */
  spray: number;
  /** Grain size in ms (5-500). */
  size: number;
  /** Grains a second (1-100). */
  density: number;
  shape: (typeof GRAIN_SHAPES)[number];
  mode: (typeof GRAIN_MODES)[number];
  /** Transpose in semitones. */
  semi: number;
  /** Random pitch per grain in cents (0-2400). */
  pitchSpray: number;
  snap: (typeof GRAIN_SNAPS)[number];
  /** Stereo spread 0-1. */
  spread: number;
  /** Share of grains played backward, 0-1. */
  reverse: number;
  /** The play position stands still. */
  freeze?: boolean;
  /** Level 0-1. */
  level: number;
}

/** Modulation sources: envelopes 1-3 (amp, filter, mod), LFOs 1-3, the player's controls, a random value per note and the four macros. */
export const MOD_SOURCES = [
  'env1',
  'env2',
  'env3',
  'lfo1',
  'lfo2',
  'lfo3',
  'velocity',
  'key',
  'modwheel',
  'aftertouch',
  'bend',
  'random',
  'macro1',
  'macro2',
  'macro3',
  'macro4',
] as const;
export type ModSource = (typeof MOD_SOURCES)[number];

/** One route of the matrix: `source` moves `target` (a key of MOD_TARGETS, mod.ts) by `amount` (-1..1 of its range). */
export interface ModRoute {
  source: ModSource;
  target: string;
  amount: number;
  /** Off for the moment (kept in the list). */
  off?: boolean;
}

export interface Macro {
  name: string;
  value: number;
}

/** Units of the effects chain (fxchain.ts). */
export const FX_KINDS = ['distortion', 'eq', 'filter', 'compressor', 'multiband', 'transient', 'chorus', 'phaser', 'flanger', 'delay', 'reverb'] as const;
export type FxUnitKind = (typeof FX_KINDS)[number];
export interface FxUnit {
  kind: FxUnitKind;
  on: boolean;
  /** Dry/wet 0-1. */
  mix: number;
  params: Record<string, number>;
}

/**
 * A preset's own effect: the engine's chorus or room, or the synth's tempo
 * delay, hall, chorus with hall ("wide") or delay with hall ("space").
 */
export type SynthFx = 'chorus' | 'room' | 'delay' | 'hall' | 'wide' | 'space';
export const SYNTH_FX: readonly SynthFx[] = ['chorus', 'room', 'delay', 'hall', 'wide', 'space'];

export const DEFAULT_FILTER: Filter = { type: 'lp', slope: 12, cutoff: 20000, res: 0, drive: 0, keytrack: 0, env: 0, vel: 0 };

export function osc(wave: Wave, o: Partial<Osc> = {}): Osc {
  return { wave, semi: 0, cents: 0, level: 1, unison: 1, detune: 0, spread: 0, ...o };
}

export function adsr(a: number, d: number, s: number, r: number): Adsr {
  return { a, d, s, r };
}

/** A copy of a patch that can be changed freely. */
export function clonePatch(p: Patch): Patch {
  return JSON.parse(JSON.stringify(p)) as Patch;
}

/** Oscillators a note of `p` starts (unison voices, chord notes and FM modulators count; the bank keeps it at 16 or under). */
export function oscCount(p: Patch): number {
  const notes = p.chord?.length ?? 1;
  let n = 0;
  for (const o of p.osc) n += o.wave === 'noise' ? 0 : o.unison * (o.fm ? 2 : 1) * (o.pwm ? 2 : 1);
  return n * notes + (p.sub ? 1 : 0) + (p.noise ? 1 : 0) + p.osc.filter((o) => o.wave === 'noise').length;
}

/** Most oscillators a note may start (keeps 16 notes light on a laptop). */
export const MAX_OSCILLATORS = 16;

/** The tempo (BPM) that LFOs and the delay effect follow when synced; set by the transport. */
let tempo = 128;

export function synthTempo(): number {
  return tempo;
}

const tempoListeners = new Set<(bpm: number) => void>();

/** Set the tempo that synced LFOs (new notes) and the delay effect follow. */
export function setSynthTempo(bpm: number) {
  if (!Number.isFinite(bpm) || bpm < 20 || bpm > 400 || bpm === tempo) return;
  tempo = bpm;
  for (const fn of tempoListeners) fn(bpm);
}

export function onSynthTempo(fn: (bpm: number) => void): () => void {
  tempoListeners.add(fn);
  return () => tempoListeners.delete(fn);
}

/** An LFO's rate in Hz at the current tempo. */
export function lfoRate(l: Lfo, bpm = tempo): number {
  return l.beats ? bpm / 60 / l.beats : l.rate;
}

/** The filter's cutoff (Hz) for a note: key tracking around middle C and velocity (0-1). */
export function baseCutoff(f: Filter, pitch: number, vel: number): number {
  const track = Math.pow(2, ((pitch - 60) / 12) * f.keytrack);
  const v = Math.pow(2, f.vel * (vel - 1));
  return Math.min(20000, Math.max(20, f.cutoff * track * v));
}

/** The resonance as the filter's Q: in dB for low and high pass (as Web Audio has it), a plain Q for band pass. */
export function filterQ(f: Filter): number {
  if (f.type === 'bp') return 0.7 + f.res * 11;
  // 0 dB is a gentle knee (Butterworth is -3 dB at the cutoff); up to +18 dB of peak.
  return f.res * 18;
}

/** The filter envelope amount (octaves) a note gets: harder notes open it further. */
export function envAmount(f: Filter, vel: number): number {
  return f.env * (0.55 + 0.45 * vel);
}

/** The drive curve (tanh, normalized so a full-scale input stays full scale). */
export function driveAmount(f: Filter): number {
  return 1 + f.drive * 5;
}

/** Unison voice `i` of `n`: its detune (cents) and pan, spread evenly with the outer voices a little further out. */
export function unisonVoice(o: Osc, i: number): { cents: number; pan: number } {
  const drift = (o.drift ?? 0) * DRIFT[i % DRIFT.length]!;
  if (o.unison <= 1) return { cents: drift, pan: 0 };
  const x = (i / (o.unison - 1)) * 2 - 1;
  // The supersaw curve: the inner voices close together, the outer ones further out.
  const curved = Math.sign(x) * (0.55 * Math.abs(x) + 0.45 * Math.pow(Math.abs(x), 2.2));
  // Alternate sides so neighbors in pitch sit on opposite sides.
  const pan = (i % 2 === 0 ? 1 : -1) * Math.abs(x) * o.spread;
  return { cents: (curved * o.detune) / 2 + drift, pan };
}

/** Fixed offsets (-1..1) for analog drift, a different one per unison voice. */
const DRIFT = [0.31, -0.74, 0.92, -0.18, -0.55, 0.67, -0.95];

/** Each unison voice's level, so a wider stack keeps about the same loudness. */
export function unisonLevel(o: Osc): number {
  return o.level / Math.sqrt(o.unison);
}

/** Where unison voice `i` sits in the detune spread (-1..1, the supersaw curve): its detune is this × detune / 2. */
export function unisonShape(o: Osc, i: number): number {
  if (o.unison <= 1) return 0;
  const x = (i / (o.unison - 1)) * 2 - 1;
  return Math.sign(x) * (0.55 * Math.abs(x) + 0.45 * Math.pow(Math.abs(x), 2.2));
}

/** Unison voice `i`'s level with the blend (the middle voice against the outer ones); without a blend, unisonLevel. */
export function unisonVoiceLevel(o: Osc, i: number): number {
  if (o.blend === undefined || o.unison <= 1) return unisonLevel(o);
  const w = (j: number) => {
    const mid = (o.unison - 1) / 2;
    const center = Math.abs(j - mid) < 0.75;
    return center ? Math.min(1, 2 * (1 - o.blend!)) : Math.min(1, 2 * o.blend!);
  };
  let sum = 0;
  for (let j = 0; j < o.unison; j++) sum += w(j) ** 2;
  return sum > 0 ? (o.level * w(i)) / Math.sqrt(sum) : 0;
}
