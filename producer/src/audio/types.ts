// The contract between the sound engine (audio/engine.ts, audio/bank.ts) and
// the rest of Lumora Producer.

export type SoundCategory =
  | 'Drum kits'
  | 'Bass'
  | 'Synth lead'
  | 'Synth pluck'
  | 'Synth brass'
  | 'Pad'
  | 'Keys'
  | 'Piano'
  | 'Organ'
  | 'Guitar'
  | 'Strings'
  | 'Brass'
  | 'Vocal'
  | 'Bells'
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
}

export interface SoundEngine {
  readonly ctx: BaseAudioContext;
  /** Every sound in the bank. */
  sounds(): SoundInfo[];
  sound(id: string): SoundInfo | undefined;
  /** Start `pitch` on `sound` through track `track`'s channel at time `when` (ctx seconds). */
  noteOn(track: string, sound: string, pitch: number, velocity: number, when: number): NoteHandle;
  /** A note of known length (scheduled playback). */
  play(track: string, sound: string, pitch: number, velocity: number, when: number, duration: number): void;
  /** Set a track's mix (made on first use with defaults). */
  mix(track: string, m: TrackMix): void;
  /** Main volume 0–1. */
  master(volume: number): void;
  /** Stop everything at once (panic). */
  silence(): void;
}
