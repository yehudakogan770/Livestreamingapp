// The contract between the sound engine (audio/engine.ts, audio/bank.ts,
// audio/sampler.ts) and the rest of Lumora Producer.

import type { KeyTone } from './drumParams';
import type { AutoNodes } from './automation';
import type { MixerFx, TrackFx } from '../model';
import type { MeterReading } from './channelFx';

export type SoundCategory =
  | 'Drum kits'
  | 'Piano'
  | 'Keys'
  | 'Organ'
  | 'Accordion & harmonica'
  | 'Guitar'
  | 'Bass'
  | 'Strings'
  | 'Vocal'
  | 'Brass'
  | 'Synth brass'
  | 'Woodwind'
  | 'Synth lead'
  | 'Pad'
  | 'Bells'
  | 'World'
  | 'Percussion'
  | 'FX';

/** One playable sound of the bank. */
export interface SoundInfo {
  id: string;
  name: string;
  category: SoundCategory;
  /** A drum kit plays a different sound on each key (General MIDI drum map, plus Lumora's extras). */
  drums: boolean;
  /** For export: the keyboard voice that matches best (General MIDI program 0–127, bank MSB/LSB). */
  match: { program: number; msb: number; lsb: number };
  /** For the browser: a few words. */
  tags: string[];
}

/**
 * A pitch slide on a note already sounding (808 glide): from `at` (audio
 * clock seconds) the note moves to `semis` semitones from its own pitch
 * over `time` seconds.
 */
export interface NoteBend {
  at: number;
  semis: number;
  time: number;
}

/** What else a note does: slides, its own tuning and level (a drum key's layer). */
export interface NoteExtra {
  /** Slides to other pitches while it sounds, in time order (app/glide.ts). */
  bends?: readonly NoteBend[];
  /** Cents up (or down) from its pitch. */
  cents?: number;
  /** Its level, times the velocity's (0–1; a layer's level). */
  gain?: number;
  /** A layer of a drum key: never chokes another hit and starts no sidechain duck of its own. */
  layer?: boolean;
}

/** A note that is sounding, to stop later. */
export interface NoteHandle {
  stop(when: number): void;
}

/** Mix of one track. */
export interface TrackMix {
  volume: number;
  pan: number;
  reverb: number;
  mute: boolean;
  /** The mixer's effects (inserts, sidechain duck, delay send); none: a plain channel. */
  fx?: TrackFx;
}

export interface SoundEngine {
  readonly ctx: BaseAudioContext;
  /** Every sound in the bank. */
  sounds(): SoundInfo[];
  sound(id: string): SoundInfo | undefined;
  /**
   * Start `pitch` on `sound` through track `track`'s channel at time `when`
   * (ctx seconds). `tone`: the Drum Setup of the drum key played (keyTone in
   * audio/drumParams.ts), when it has one.
   */
  noteOn(track: string, sound: string, pitch: number, velocity: number, when: number, tone?: KeyTone, extra?: NoteExtra): NoteHandle;
  /** A note of known length (scheduled playback). */
  play(track: string, sound: string, pitch: number, velocity: number, when: number, duration: number, tone?: KeyTone, extra?: NoteExtra): void;
  /** Set a track's mix (made on first use with defaults). */
  mix(track: string, m: TrackMix): void;
  /** Main volume 0–1. */
  master(volume: number): void;
  /** The shared delay and the master section's EQ and glue compressor (none: off). */
  bus?(mixer: MixerFx | undefined): void;
  /**
   * A note of a track that is not heard (muted, or another track soloed),
   * told to the engine only so the tracks ducking from it still duck. Stop
   * it before `when` to take it back.
   */
  cue?(track: string, sound: string, pitch: number, when: number): NoteHandle;
  /** The master limiter in the path (default) or left out, for mastering after the engine. */
  limiter?(on: boolean): void;
  /** The output's level now (null: not measured on this context). */
  meter?(): MeterReading | null;
  /** Stop everything at once (panic). */
  silence(): void;
  /**
   * Start loading sounds' samples (fetched once, kept on the device for use
   * with no internet). A sound plays nothing until its samples are in.
   */
  preload(ids: readonly string[]): void;
  /** Resolves once the sounds' samples are in, or could not be loaded (it never rejects). */
  ready(ids: readonly string[]): Promise<void>;
  /** A track's automation nodes (audio/automation.ts), made on first use unless `create` is false. */
  automation?(track: string, create?: boolean): AutoNodes | undefined;
  /**
   * The song's place for the Shaper (audio/shaper): at audio-clock time
   * `when` the song is at quarter note `qn`, at `tempo`, in bars of `barQn`
   * quarter notes. Told on every beat while a style plays and in files.
   */
  beat?(when: number, qn: number, tempo: number, barQn: number): void;
  /** Where a track's Shaper is in its curve now (0–1) and its value (null: none, or not known here). */
  shaperPhase?(track: string): { phase: number; value: number } | null;
}
