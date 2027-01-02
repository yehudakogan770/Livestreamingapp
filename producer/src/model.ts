// Lumora Producer's data: a style (the way a Yamaha arranger keyboard builds
// one) made of sections, each with up to eight parts of notes, written over a
// source chord and played back over whatever chord the left hand holds.
//
// Times are in ticks, PPQ to a quarter note (as in the MIDI file the style is
// saved to). Pitches are MIDI note numbers (60 = middle C).

import type { ArpSettings } from './theory/arp';
import type { SmartChordSettings } from './theory/smartChord';
import type { Groove } from './theory/groove';
import type { ScaleId, ScaleLock } from './theory/scales';
import type { BeatBrief } from './app/describe';
import type { PlayerSettings } from './app/players';
import type { MultibandSettings, TransientSettings } from './audio/dynamics/dsp';
import type { VocoderSettings } from './audio/vocoder/dsp';
import type { StepOrder } from './app/stepOrder';

/** Ticks a quarter note (Yamaha styles use 1920; 480 converts exactly to it). */
export const PPQ = 480;

/** The eight parts of a Yamaha style, in the keyboard's order (MIDI channels 9–16). */
export const PARTS = ['rhythm1', 'rhythm2', 'bass', 'chord1', 'chord2', 'pad', 'phrase1', 'phrase2'] as const;
export type PartId = (typeof PARTS)[number];

export const PART_NAMES: Record<PartId, string> = {
  rhythm1: 'Rhythm 1',
  rhythm2: 'Rhythm 2',
  bass: 'Bass',
  chord1: 'Chord 1',
  chord2: 'Chord 2',
  pad: 'Pad',
  phrase1: 'Phrase 1',
  phrase2: 'Phrase 2',
};

/** MIDI channel (0-based) each part plays on in a style file: 8 → channel 9 … 15 → channel 16. */
export const PART_CHANNEL: Record<PartId, number> = {
  rhythm1: 8,
  rhythm2: 9,
  bass: 10,
  chord1: 11,
  chord2: 12,
  pad: 13,
  phrase1: 14,
  phrase2: 15,
};

/** Each part's color, everywhere it shows (timeline, editors, mixer). */
export const PART_COLOR: Record<PartId, string> = {
  rhythm1: '#d9654b',
  rhythm2: '#d98f3e',
  bass: '#c9b23a',
  chord1: '#5fae5a',
  chord2: '#3fa59a',
  pad: '#4d8fd6',
  phrase1: '#8a6fd6',
  phrase2: '#c565a8',
};

/** The sections of a Yamaha style, in the keyboard's order (the names written into the file). */
export const SECTIONS = [
  'introA',
  'introB',
  'introC',
  'mainA',
  'mainB',
  'mainC',
  'mainD',
  'fillA',
  'fillB',
  'fillC',
  'fillD',
  'break',
  'endingA',
  'endingB',
  'endingC',
] as const;
export type SectionId = (typeof SECTIONS)[number];

export const SECTION_NAMES: Record<SectionId, string> = {
  introA: 'Intro A',
  introB: 'Intro B',
  introC: 'Intro C',
  mainA: 'Main A',
  mainB: 'Main B',
  mainC: 'Main C',
  mainD: 'Main D',
  fillA: 'Fill In AA',
  fillB: 'Fill In BB',
  fillC: 'Fill In CC',
  fillD: 'Fill In DD',
  break: 'Fill In BA',
  endingA: 'Ending A',
  endingB: 'Ending B',
  endingC: 'Ending C',
};

/** What a section is called on the screen (the file uses SECTION_NAMES). */
export const SECTION_LABELS: Record<SectionId, string> = {
  ...SECTION_NAMES,
  fillA: 'Fill A',
  fillB: 'Fill B',
  fillC: 'Fill C',
  fillD: 'Fill D',
  break: 'Break',
};

/** Chord types, as an arranger keyboard recognizes them. */
export const CHORD_TYPES = [
  'maj',
  'maj6',
  'maj7',
  'maj7#11',
  'add9',
  'maj7(9)',
  'maj6(9)',
  'aug',
  'min',
  'min6',
  'min7',
  'min7b5',
  'min(9)',
  'min7(9)',
  'min7(11)',
  'minMaj7',
  'minMaj7(9)',
  'dim',
  'dim7',
  '7',
  '7sus4',
  '7b5',
  '7(9)',
  '7#11',
  '7(13)',
  '7(b9)',
  '7(b13)',
  '7(#9)',
  'maj7aug',
  '7aug',
  '1+8',
  '1+5',
  'sus4',
  'sus2',
] as const;
export type ChordType = (typeof CHORD_TYPES)[number];

/** A chord: its root (0 = C … 11 = B), its type, and a different bass note for slash chords. */
export interface Chord {
  root: number;
  type: ChordType;
  bass?: number;
}

/** A note. `start` and `length` in ticks from the start of its section. */
export interface Note {
  id: string;
  pitch: number;
  start: number;
  length: number;
  /** 1–127. */
  velocity: number;
  /**
   * 808 glide: milliseconds this note takes to slide into the next note of
   * its part (held until the next note starts). None: no slide of its own
   * (the part's Glide may still slide it into a note it overlaps). Lumora
   * only: on the keyboard it plays as a plain note held to the next one.
   */
  slide?: number;
}

/** How a part follows the chord (Yamaha's NTR / NTT, simplified to what matters when writing). */
export type Follow =
  /** Drums: never transposed. */
  | 'fixed'
  /** Bass: moves with the chord's root (or the slash bass), keeps its line's shape. */
  | 'bass'
  /** Chords, pads: each chord tone moves to the nearest tone of the new chord. */
  | 'chord'
  /** Phrases, riffs: moves with the root, scale notes bent to fit the chord. */
  | 'melody';

export interface Track {
  id: string;
  part: PartId;
  name: string;
  /** A sound from the sound bank (`audio/bank.ts`). */
  voice: string;
  follow: Follow;
  /** 0–1. */
  volume: number;
  /** −1 (left) … 1 (right). */
  pan: number;
  /** 0–1: how much goes to the shared reverb. */
  reverb: number;
  mute: boolean;
  solo: boolean;
  /** Locked in the mix: Balance my mix (app/balance.ts) never changes it. Lumora only. */
  mixLock?: boolean;
  /**
   * The Style Creator's SFF settings (all optional: styles made before them
   * have none, and play as they always did).
   * High Key (0 = C … 11 = B): the highest chord root a part that moves with
   * the root goes up to; higher roots play an octave down. Default F# (6).
   */
  highKey?: number;
  /** Note Limit: the lowest and highest pitch the part may sound (notes outside move by octaves). */
  noteLow?: number;
  noteHigh?: number;
  /** RTR: what a held note does when the chord changes. Default 'retrigger'. */
  rtr?: Retrigger;
  /** Drum Setup: a level (0–127, 127 = as played) for single drum keys, by MIDI pitch. */
  drumLevel?: Record<string, number>;
  /**
   * A drum part's own sound on single keys, by MIDI pitch: any key of any kit
   * (the 808's kick on the kick key, the EDM kit's clap on the clap key). Keys
   * left out play the part's kit. Only Lumora plays these; a style saved for
   * the keyboard keeps the kit's own sound on each key.
   */
  keySounds?: Record<number, KeySound>;
  /**
   * Drum Setup: the rest of the keyboard's per-key settings (pan, effect
   * depths, pitch, filter, envelope, alternate group, note off), by MIDI
   * pitch. Only values changed from their defaults are kept (see
   * audio/drumParams.ts); the level stays in `drumLevel`.
   */
  drumSetup?: Record<string, DrumKeySetup>;
  /** The part's arpeggiator (Lumora's own; theory/arp.ts). None: off. */
  arp?: ArpSettings;
  /** The part's own groove, over the style's (theory/groove.ts). None: the style's. */
  groove?: Groove;
  /**
   * The mixer's effects on this part (Lumora only: a style saved for the
   * keyboard leaves them out). Optional: tracks made before the mixer
   * effects have none and play as they always did (audio/mixFx.ts).
   */
  fx?: TrackFx;
  /**
   * 808 glide for the whole part (app/glide.ts): on, it plays one note at a
   * time and a note slides into the next one it overlaps, in `time` ms.
   * Lumora only: on the keyboard the notes play one after another.
   */
  glide?: GlideSettings;
  /**
   * A drum part's layered keys, by MIDI pitch: up to two more sounds played
   * with the key's own (two kicks, a clap on the snare), each with its own
   * level, tuning and delay (app/layers.ts). Lumora only: a style saved for
   * the keyboard plays the key's main sound.
   */
  keyLayers?: Record<number, KeyLayer[]>;
  /**
   * The order the part's steps play in (app/stepOrder.ts): reverse,
   * ping-pong, shuffle, wander or random, each bar worked out from a seed.
   * None: forward, as written. Heard and written into every file as it plays.
   */
  order?: StepOrder;
}

/** A part's glide: on or off, and how long a slide takes (ms). */
export interface GlideSettings {
  on: boolean;
  time: number;
}

/** One more sound on a drum key: key `pitch` of kit `voice`, with its level, tuning and delay. */
export interface KeyLayer {
  voice: string;
  pitch: number;
  /** 0–1 (1: as loud as the key's main sound). */
  level: number;
  /** Semitones up or down (−24 … +24, in tenths). */
  tune: number;
  /** Milliseconds after the main sound (0–100: a flam, a thicker hit). */
  delay: number;
}

// ---- The mixer's effects (Lumora only) ---------------------------------------------

/**
 * A 3-band EQ with low-cut and high-cut filters. Frequencies in Hz, gains
 * in dB. A low cut at 20 Hz or less and a high cut at 20 kHz or more are off.
 */
export interface EqFx {
  on: boolean;
  lowCut: number;
  highCut: number;
  /** Low shelf. */
  lowGain: number;
  lowFreq: number;
  /** Bell in the middle, its width as Q. */
  midGain: number;
  midFreq: number;
  midQ: number;
  /** High shelf. */
  highGain: number;
  highFreq: number;
}

/** A compressor: threshold and makeup in dB, ratio as n:1, attack and release in ms. */
export interface CompFx {
  on: boolean;
  threshold: number;
  ratio: number;
  attack: number;
  release: number;
  makeup: number;
}

/** Saturation: how hard it drives (0–1) and how much of it is mixed in (0–1). */
export interface DriveFx {
  on: boolean;
  amount: number;
  mix: number;
}

/** How the ducked sound comes back up after the hold. */
export type DuckCurve = 'smooth' | 'linear' | 'swell' | 'snap';
/** A duck lasting a note value at the tempo, or 'off' for the release in ms. */
export type DuckSync = 'off' | '1/2' | '1/4' | '1/8';

/**
 * Sidechain ducking ("pump"): the part dips each time the kick (of any drum
 * part) or the notes of another track sound, then comes back. Amount 0–1
 * (1: down to silence); attack, hold and release in ms.
 */
export interface DuckFx {
  on: boolean;
  /** 'kick': the kick keys of every drum part; otherwise a track's id (every note of it). */
  source: string;
  amount: number;
  attack: number;
  hold: number;
  release: number;
  curve: DuckCurve;
  sync: DuckSync;
}

/** A track's insert effects (in this order: EQ, drive, compressor, ducking) and its delay send. */
/** The multiband ("OTT") compressor: three bands squashed from above and lifted from below (audio/dynamics). */
export interface MultibandFx extends MultibandSettings {
  on: boolean;
}

/** The transient shaper: harder or softer hits, longer or shorter ring (audio/dynamics). */
export interface TransientFx extends TransientSettings {
  on: boolean;
}

/**
 * The vocoder (audio/vocoder): this part is the carrier; the modulator (a
 * voice) comes from another part, an audio track or the live mic.
 */
export interface VocoderFx extends VocoderSettings {
  on: boolean;
  /** 'part:<track id>', 'audio:<audio track id>', 'mic', or '' (none chosen yet). */
  source: string;
  /** The modulator's own sound stays in the mix too (off: only the vocoder is heard). */
  heard: boolean;
}

/** The Shaper's curve lengths (bars) and its editor's grid (note values; t: triplets). */
export type ShaperLength = '1/4' | '1/2' | '1' | '2' | '4';
export type ShaperGrid = '1/4' | '1/8' | '1/16' | '1/32' | '1/4t' | '1/8t' | '1/16t' | '1/32t';
/** When the curve starts again: never (it runs with the song), each beat, each bar, or each note of a part. */
export type ShaperRetrigger = 'song' | 'beat' | 'bar' | 'note';
/** The part of the sound shaped: all of it, the lows only, the highs only. */
export type ShaperBand = 'full' | 'low' | 'high';

/** A point of the Shaper's curve: x and y 0–1, and the tension (−1…1) of the line after it. */
export interface ShaperPoint {
  x: number;
  y: number;
  c: number;
}

/**
 * The Shaper (like LFOTool or ShaperBox): a drawn curve in time with the song
 * that shapes the part's volume, and if asked its filter cutoff and
 * left-right place.
 */
export interface ShaperFx {
  on: boolean;
  points: ShaperPoint[];
  length: ShaperLength;
  grid: ShaperGrid;
  retrigger: ShaperRetrigger;
  /** Retrigger 'note': 'kick' (the kick keys of every drum part) or a track's id. */
  source: string;
  /** Anti-click smoothing, 0–10 ms. */
  smooth: number;
  /** 0–1 each: volume, filter cutoff and left-right follow the curve this much. */
  depth: number;
  filter: number;
  /** The filter's cutoff at the curve's bottom, Hz. */
  cutoff: number;
  pan: number;
  band: ShaperBand;
  /** The band split, Hz. */
  split: number;
}

export interface TrackFx {
  /** First in the chain (shapes the hits as they come). */
  transient?: TransientFx;
  eq?: EqFx;
  drive?: DriveFx;
  comp?: CompFx;
  /** After the compressor. */
  multiband?: MultibandFx;
  /** After the multiband, before the duck. */
  vocoder?: VocoderFx;
  duck?: DuckFx;
  /** Last in the chain: the drawn, tempo-synced volume shape (audio/shaper). */
  shaper?: ShaperFx;
  /** 0–1: how much goes to the shared tempo delay. */
  delay?: number;
  /**
   * One Knob effects (audio/oneKnob.ts), 0–1 each: a layer over the settings
   * above, added when the part plays. Knobs at 0 are left out.
   */
  knobs?: Partial<Record<OneKnob, number>>;
}

/** The eight One Knob effects, in the order they are shown (audio/oneKnob.ts). */
export const ONE_KNOBS = ['punch', 'warmth', 'space', 'pump', 'air', 'lofi', 'crush', 'squash'] as const;
export type OneKnob = (typeof ONE_KNOBS)[number];

/** The shared delay's note values (1/8d: a dotted eighth). */
export type DelayTime = '1/4' | '1/8d' | '1/8' | '1/16';

/** The shared tempo delay every track can send to. */
export interface DelayBusFx {
  time: DelayTime;
  /** 0–0.85: how much of each echo comes back. */
  feedback: number;
  /** The echoes' filter: low cut and high cut in Hz. */
  lowCut: number;
  highCut: number;
  /** Echoes alternate left and right. */
  pingPong: boolean;
}

/** The mastering presets (audio/mastering/mastering.ts); `custom` once a setting is changed. */
export type MasteringPreset = 'edm-loud' | 'clean' | 'warm' | 'streaming' | 'custom';

/**
 * One-click mastering, last on the master bus (after the master EQ and glue):
 * its own EQ, glue compressor, stereo width and a true-peak limiter that
 * brings the whole mix to a loudness target (audio/mastering/).
 */
export interface MasteringFx {
  on: boolean;
  preset: MasteringPreset;
  /** Integrated loudness to reach (LUFS, −20 … −6). */
  target: number;
  /** True-peak ceiling (dBTP, −3 … −0.1). */
  ceiling: number;
  /** Hz; 20: off. */
  lowCut: number;
  lowGain: number;
  lowFreq: number;
  midGain: number;
  midFreq: number;
  highGain: number;
  highFreq: number;
  glue: { on: boolean; threshold: number; ratio: number; attack: number; release: number };
  /** 0 (mono) … 1.5 (wider); 1: as mixed. */
  width: number;
  /** Lows under about 120 Hz kept in the middle. */
  monoBass: boolean;
  /** A soft clipper before the limiter (rounds off the tallest peaks: louder, cleaner). */
  clip: boolean;
  /** The limiter's release (ms). */
  release: number;
  /**
   * What the last measurement found: the trim and drive (dB) that bring this
   * mix to the target, the loudness before and after (LUFS), the true peak
   * after (dBTP), and a fingerprint of the mix and settings it was made for.
   */
  fit?: { trim: number; drive: number; before: number; after: number; peak: number; range: number; key: string };
}

/** The master section: EQ and a glue compressor, in front of the limiter; then mastering. */
export interface MasterFx {
  eq?: EqFx;
  glue?: CompFx;
  /** After the glue compressor. */
  multiband?: MultibandFx;
  mastering?: MasteringFx;
}

/** The style's mixer settings beyond the tracks (Lumora only). */
export interface MixerFx {
  delay?: DelayBusFx;
  master?: MasterFx;
}

/**
 * One drum key's Drum Setup values, in the keyboard's own numbers (all
 * optional: left out means the default). Pan 0 is Random, 1–127 is L63–R63
 * (64 = center); the effect depths are 0–127; pitch, filter and envelope
 * are −64 … +63 around the kit's own; group 0 is the kit's own; keyOff 1
 * lets go of the hit at note-off.
 */
export interface DrumKeySetup {
  pan?: number;
  reverb?: number;
  chorus?: number;
  variation?: number;
  coarse?: number;
  fine?: number;
  cutoff?: number;
  resonance?: number;
  attack?: number;
  decay?: number;
  group?: number;
  keyOff?: number;
}

/** The sound a drum key plays instead of its kit's own: key `pitch` of kit `voice`. */
export interface KeySound {
  voice: string;
  pitch: number;
}

/**
 * What key `pitch` of `track` sounds: the key's own sound (keySounds), else
 * the track's sound on that key. Only a part played as written (drums) has
 * sounds of its own on keys; a part that follows the chord plays its sound.
 */
export function soundAt(track: Pick<Track, 'voice' | 'keySounds' | 'follow'>, pitch: number): KeySound {
  const own = track.follow === 'fixed' ? track.keySounds?.[pitch] : undefined;
  return own ?? { voice: track.voice, pitch };
}

/** Every sound `tracks` play (their sounds, the sounds of their keys and of the keys' layers), each once: what to load before playing. */
export function trackVoices(tracks: readonly (Pick<Track, 'voice' | 'keySounds'> & Partial<Pick<Track, 'keyLayers'>>)[]): string[] {
  const out = new Set<string>();
  for (const t of tracks) {
    out.add(t.voice);
    for (const k of Object.values(t.keySounds ?? {})) out.add(k.voice);
    for (const ls of Object.values(t.keyLayers ?? {})) for (const l of ls) out.add(l.voice);
  }
  return [...out];
}

/** Yamaha's retrigger rules that Lumora plays (Pitch Shift needs pitch bend, which the sound engine doesn't have). */
export type Retrigger = 'stop' | 'retrigger' | 'retriggerToRoot';
export const RETRIGGERS: readonly Retrigger[] = ['stop', 'retrigger', 'retriggerToRoot'];

/**
 * The velocity a note of `track` plays at: as written, or 0 when its key's
 * Drum Setup level is 0 (the key is silent and left out of files). Other
 * levels are a volume, as on the keyboard: the sound engine applies them
 * (audio/drumParams.ts keyTone) and the files write them as XG Drum Setup
 * messages (formats/drumNrpn.ts).
 */
export function noteVelocity(track: Pick<Track, 'drumLevel'>, pitch: number, velocity: number): number {
  const level = track.drumLevel?.[pitch];
  return level !== undefined && level <= 0 ? 0 : velocity;
}

export interface Section {
  /** Its length in bars. */
  bars: number;
  /** Notes by track id. */
  notes: Record<string, Note[]>;
  /**
   * Automation by track id (optional: sections made before it have none).
   * Only Lumora plays it; a style saved for the keyboard leaves it out, and
   * a MIDI file writes the Volume lane as Expression (CC11).
   */
  automation?: Record<string, TrackAutomation>;
  /**
   * Session players (app/players.ts) by track id: the part's notes are
   * written by the player from these settings. Lumora only: the notes go to
   * the keyboard as any part's do.
   */
  players?: Record<string, PlayerSettings>;
  /** Play live's clip grid: this scene's follow action (play/clipGrid.ts). Lumora only. */
  follow?: FollowAction;
  /** The clip grid: each part's clip's follow action in this section, by track id. Lumora only. */
  clipFollow?: Record<string, FollowAction>;
}

// ---- Follow actions (the clip grid) ----------------------------------------------

/**
 * What a clip (or a scene) of the clip grid does once it has played its
 * time, as in Ableton Live: stop, play again, launch the next, previous,
 * first or last clip of its column (scene of the grid), any clip (it too)
 * or another one, picked at random.
 */
export const FOLLOW_KINDS = ['stop', 'again', 'next', 'previous', 'first', 'last', 'any', 'other'] as const;
export type FollowKind = (typeof FOLLOW_KINDS)[number];

export interface FollowAction {
  /** Bars it plays before the action (0: its section's length). */
  bars: number;
  /** Action A, and B for the rest of the chance. */
  a: FollowKind;
  b: FollowKind;
  /** The chance of A in percent (0–100); B gets the rest. */
  chance: number;
  /** The clip launched carries on from the same place in the bar count (Legato), rather than from its first bar. */
  legato?: boolean;
}

// ---- Automation ------------------------------------------------------------------

/**
 * What a lane moves on a track: its volume (on top of the fader, as
 * Expression is on the keyboard), pan, a low-pass and a high-pass filter and
 * their resonance, an extra reverb send, the pitch of drum hits (each hit
 * at the pitch the lane has where it starts), a Sound Designer sound's
 * four macros, the knobs of the part's Shaper, Vocoder, Multiband and
 * Transient effects, and a granular sound's engine.
 */
export const AUTO_PARAMS = [
  'volume',
  'pan',
  'lowpass',
  'highpass',
  'resonance',
  'reverb',
  'pitch',
  'macro1',
  'macro2',
  'macro3',
  'macro4',
  // The part's effects (audio/fxAutomation.ts): each moves its knob while the effect is on.
  'shaperDepth',
  'shaperSmooth',
  'shaperFilter',
  'shaperCutoff',
  'shaperPan',
  'shaperSplit',
  'vocoderMix',
  'vocoderFormant',
  'vocoderWidth',
  'vocoderAttack',
  'vocoderRelease',
  'vocoderOut',
  'multibandDepth',
  'transientAttack',
  'transientSustain',
  // A granular sound's engine (on the sound itself, as the macros are).
  'grainPosition',
  'grainSpray',
  'grainSize',
  'grainDensity',
  'grainPitchSpray',
  'grainSpread',
  'grainReverse',
] as const;
export type AutoParam = (typeof AUTO_PARAMS)[number];

/** A point of a lane: where (ticks from the section's start) and the value there (0–1). */
export interface AutoPoint {
  tick: number;
  /** 0–1 across the parameter's range (audio/automation.ts turns it into Hz, gain, cents…). */
  value: number;
  /** −1 … 1: how the line to the next point bends (0 or none: straight; above 0 starts slow and speeds up). */
  curve?: number;
}

/** A track's lanes in one section; each lane's points are sorted by tick (two on one tick make a jump). */
export type TrackAutomation = Partial<Record<AutoParam, AutoPoint[]>>;

/** A style: what is saved, synced and exported. */
export interface Style {
  /** Format version of this object (for later changes). */
  v: 1;
  id: string;
  name: string;
  /** Beats a minute. */
  tempo: number;
  /** Beats in a bar (4 for 4/4). */
  beatsPerBar: number;
  /** What one beat is (4: a quarter note). */
  beatUnit: number;
  /** The chord the parts are written over (Yamaha writes in CMaj7). */
  source: Chord;
  tracks: Track[];
  sections: Partial<Record<SectionId, Section>>;
  /** The keyboard it is made for (sounds chosen to match on export). */
  keyboard: KeyboardId;
  /** Free text: what it is for. */
  notes: string;
  /** Milliseconds since 1970. */
  created: number;
  updated: number;
  /**
   * The whole song, part after part (Song mode). Optional: styles made before
   * Song mode have none, and the Song view starts one from the sections.
   */
  song?: SongPart[];
  /**
   * Play live's panel for this style: its own right-hand and left-hand
   * voices, split, fingering, One Touch Settings and Registration Memory.
   * Optional: styles made before it have none, and Live starts from
   * defaultLivePanel().
   */
  live?: LiveSetup;
  /** The groove every part plays with unless it has its own (theory/groove.ts). None: straight. */
  groove?: Groove;
  /** Scale lock: the key and scale the editor and keys keep to (theory/scales.ts). None: off. */
  scale?: ScaleLock;
  /**
   * Song mode's recorded audio (vocals, guitar, any sound file), each track
   * a row of clips under the song's parts. Optional: styles made before it
   * have none. The audio itself stays on the device (store/audioStore.ts);
   * clips name it by id.
   */
  audioTracks?: AudioTrack[];
  /**
   * Song mode's rows of notes played by hand (a Jam), heard with the song
   * and in its files. Optional: styles made before it have none.
   */
  songTracks?: SongTrack[];
  /**
   * The mixer's shared delay and master section (Lumora only). Optional:
   * styles made before them have none (audio/mixFx.ts).
   */
  mixer?: MixerFx;
  /**
   * Made by "Describe a beat" or an EDM template: its brief, for keeping
   * some parts and rerolling the rest (app/reroll.ts). Optional: other
   * styles have none.
   */
  starter?: StarterInfo;
  /**
   * The style's Multi Pad bank (four pads, as on the keyboard). Optional:
   * styles made before the Multi Pad maker have none (app/multiPad.ts).
   */
  pads?: MultiPadBank;
}

/** A song starter's brief and its rerolls so far (app/reroll.ts). */
export interface StarterInfo {
  brief: BeatBrief;
  /** The last roll (0: as first made). */
  roll: number;
  /** The beat each rerolled part's take came from (its id). */
  from?: Partial<Record<PartId, string>>;
  /** The parts kept at the last reroll. */
  keep?: PartId[];
}

// ---- Multi Pads ----------------------------------------------------------------

/** Pads in a Multi Pad bank, as on Yamaha arranger keyboards. */
export const PAD_COUNT = 4;

/**
 * One Multi Pad: a short phrase played by a pad. Its notes are written over
 * C Maj7 (as Yamaha writes pads, and as Lumora's loops are), in ticks from
 * its start (PPQ), and it lasts `length` ticks (whole beats).
 */
export interface MultiPad {
  name: string;
  notes: Note[];
  length: number;
  /** The sound it plays with (a kit for a drum pad). */
  voice: string;
  /** How its notes follow the chord when Chord Match is on ('fixed': a drum pad, never moved). */
  follow: Follow;
  /** Repeat: plays over and over until stopped; off, it plays once. */
  repeat: boolean;
  /** Chord Match: its notes move to the chord the left hand holds. */
  chordMatch: boolean;
  /** 0–1. */
  volume: number;
}

/** A Multi Pad bank: a name and four pads (null: an empty pad). */
export interface MultiPadBank {
  name: string;
  pads: (MultiPad | null)[];
}

// ---- Play live: the keyboard's own voices and memories ---------------------------

/** The keyboard parts played by hand, as on the PSR-SX720 (Right 3 is left out). */
export const LIVE_PARTS = ['right1', 'right2', 'left'] as const;
export type LivePart = (typeof LIVE_PARTS)[number];

export const LIVE_PART_NAMES: Record<LivePart, string> = {
  right1: 'Right 1',
  right2: 'Right 2',
  left: 'Left',
};

/** One hand part: on or off, its sound, volume (0–1) and octave (−2 … +2). */
export interface LiveVoice {
  on: boolean;
  voice: string;
  volume: number;
  octave: number;
}

/**
 * How the keyboard reads chords (Yamaha's Chord Fingering types). Full
 * Keyboard (no split) is the panel's `fullKeyboard` switch, not a type.
 */
export const FINGERINGS = ['single-finger', 'multi-finger', 'fingered', 'fingered-on-bass', 'ai-fingered', 'ai-full-keyboard', 'smart-chord'] as const;
export type Fingering = (typeof FINGERINGS)[number];

export const FINGERING_NAMES: Record<Fingering, string> = {
  'single-finger': 'Single Finger',
  'multi-finger': 'Multi Finger',
  fingered: 'Fingered',
  'fingered-on-bass': 'Fingered On Bass',
  'ai-fingered': 'AI Fingered',
  'ai-full-keyboard': 'AI Full Keyboard',
  'smart-chord': 'Smart Chord',
};

/** Everything on Play live's panel that a Registration Memory keeps. */
export interface LivePanel {
  right1: LiveVoice;
  right2: LiveVoice;
  left: LiveVoice;
  /** The highest key of the left hand (MIDI; 54 is F#2 in Yamaha's names, the keyboard's default). */
  split: number;
  /** No split: the right-hand voices play every key and the left hand makes no chords. */
  fullKeyboard: boolean;
  fingering: Fingering;
  /** Smart Chord's key and kind of music (theory/smartChord.ts). None: C major, Pop & Rock. */
  smartChord?: SmartChordSettings;
  /** Choosing Main A–D recalls One Touch Setting 1–4. */
  otsLink: boolean;
  /** The right hand's arpeggiator (Lumora's own; theory/arp.ts). None: off. */
  arp?: ArpSettings;
}

/** A One Touch Setting: the three hand voices. */
export type OneTouch = Pick<LivePanel, LivePart>;

/** A Registration Memory: the whole panel, the tempo and the Main section. */
export interface Registration {
  panel: LivePanel;
  tempo: number;
  section: SectionId;
}

export interface LiveSetup {
  panel: LivePanel;
  /** One Touch Settings 1–4 (null: not stored). */
  ots: (OneTouch | null)[];
  /** Registration Memory 1–8 (null: not stored). */
  registrations: (Registration | null)[];
}

export const OTS_COUNT = 4;
export const REGISTRATION_COUNT = 8;
/** Yamaha's default split point: F#2 (MIDI 54), the highest key of the left hand. */
export const DEFAULT_SPLIT = 54;

/** The panel a style starts with: piano on Right 1, strings ready on Right 2 and Left. */
export function defaultLivePanel(): LivePanel {
  return {
    right1: { on: true, voice: 's-pro-grand', volume: 0.8, octave: 0 },
    right2: { on: false, voice: 's-pro-strings', volume: 0.6, octave: 0 },
    left: { on: false, voice: 's-pro-strings', volume: 0.6, octave: 0 },
    split: DEFAULT_SPLIT,
    fullKeyboard: false,
    fingering: 'fingered',
    otsLink: false,
  };
}

/** `style`'s Play live setup (the defaults for a style that has none). */
export function liveSetupOf(style: Pick<Style, 'live'>): LiveSetup {
  return (
    style.live ?? {
      panel: defaultLivePanel(),
      ots: Array.from({ length: OTS_COUNT }, () => null),
      registrations: Array.from({ length: REGISTRATION_COUNT }, () => null),
    }
  );
}

/** One block of the song: a section played for a number of bars, with a chord for each bar. */
export interface SongPart {
  id: string;
  section: SectionId;
  /** How many bars it plays. More than the section's length: the section loops to fill them. */
  bars: number;
  /** One chord name a bar ("Am", "F", "G7"); an empty string keeps the chord before it. */
  chords: string[];
  /** Its own tempo (quarter-note beats a minute); none: the style's tempo. */
  tempo?: number;
  /**
   * The Clips view's lanes: what a track plays in this part when it isn't
   * simply the part's section (by track id). None: every track plays the
   * part's section for all its bars.
   */
  lanes?: Record<string, LaneSetting>;
  /**
   * Notes played by hand over this part (a Jam, app/jam.ts), by song track id
   * (Style.songTracks), in ticks from the part's start. They move, copy and
   * go with the part; never fitted to the chords (heard as played).
   */
  played?: Record<string, Note[]>;
}

/**
 * One track's lane in one song part (the Clips view): silent, playing
 * another section's notes (looped from the part's start, like the part's
 * own), or only some of the part's bars.
 */
export interface LaneSetting {
  /** Silent in this part. */
  off?: boolean;
  /** Plays this section instead of the part's. */
  section?: SectionId;
  /** Plays only bars `from` to `to` (0-based in the part, `to` not included). */
  from?: number;
  to?: number;
  /**
   * Bars into its section the lane is at when the part starts (a clip
   * launched before the part began, still looping: ui/ClipGrid.tsx). None:
   * its first bar.
   */
  start?: number;
}

/**
 * A row of notes played by hand over the song (a Jam's Right 1, Right 2 or
 * Left), with its own sound and mix. Its notes live in the song parts
 * (SongPart.played), so they stay with the part they were played over.
 */
export interface SongTrack {
  id: string;
  name: string;
  /** A sound from the sound bank. */
  voice: string;
  /** 0–1. */
  volume: number;
  /** −1 … 1. */
  pan: number;
  /** 0–1. */
  reverb: number;
  mute: boolean;
  solo: boolean;
}

/** Keyboards the export knows. The PSR-SX720 first; the others share its format. */
export type KeyboardId = 'psr-sx720' | 'psr-sx920' | 'genos2' | 'psr-sx600' | 'general-midi';

export const KEYBOARDS: Record<KeyboardId, string> = {
  'psr-sx720': 'Yamaha PSR-SX720',
  'psr-sx920': 'Yamaha PSR-SX920',
  'psr-sx600': 'Yamaha PSR-SX600',
  genos2: 'Yamaha Genos2',
  'general-midi': 'Any keyboard (General MIDI)',
};

/** Ticks in a bar of `style`. */
export function barTicks(style: Pick<Style, 'beatsPerBar' | 'beatUnit'>): number {
  return (style.beatsPerBar * PPQ * 4) / style.beatUnit;
}

/** Ticks in `section` of `style`. */
export function sectionTicks(style: Pick<Style, 'beatsPerBar' | 'beatUnit'>, section: Section): number {
  return section.bars * barTicks(style);
}

/** Seconds a tick lasts at `tempo` (quarter-note beats a minute). */
export function tickSeconds(tempo: number): number {
  return 60 / tempo / PPQ;
}

let counter = 0;
/** A short id, unique within the page (and very likely beyond it). */
export function newId(prefix = ''): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}${counter.toString(36)}`;
}

// ---- Song mode: audio tracks -------------------------------------------------------

/**
 * A stretch of recorded or imported audio on an audio track. It is anchored
 * to a bar of the song: it starts `offset` seconds after bar `bar` begins
 * (whatever the parts' tempos before it). Unwarped it plays at its own
 * speed, so changing a tempo moves it with its bar; warped it is stretched
 * to the song's beats.
 */
export interface AudioClip {
  id: string;
  name: string;
  /** The take heard: an id in the device's audio store. */
  audio: string;
  /** Every take recorded at this place (ids in the audio store), the heard one among them. */
  takes?: string[];
  /** The song bar it starts in (0-based). */
  bar: number;
  /** Seconds from the start of `bar` (0 or more). */
  offset: number;
  /** Seconds into the audio where the clip begins (its trimmed-off start). */
  in: number;
  /** Seconds it plays. */
  length: number;
  /** Gain in dB (−48 … +12). */
  gain: number;
  /** Seconds of fade-in and fade-out. */
  fadeIn: number;
  fadeOut: number;
  mute: boolean;
  /** Warping: the clip follows the song's tempo (app/warp.ts). */
  warp?: ClipWarp;
  /** Transpose in semitones (cents as hundredths), its length kept. */
  pitch?: number;
  /** How it is stretched and transposed (Complex when not set). */
  stretch?: WarpMode;
  /** Pitch correction: a sung part tuned to a key and scale (audio/tune). */
  tune?: ClipTune;
  /** Note-by-note pitch editing (Edit pitch): its notes, each moved on its own (app/pitchEdit.ts). */
  pitchEdit?: ClipPitchEdit;
}

/** A note of an audio clip's line, with its pitch edits. Times are seconds into the clip's audio. */
export interface PitchNote {
  id: string;
  start: number;
  end: number;
  /** The pitch it was read at (MIDI, fractional). */
  pitch: number;
  /** Semitones it is moved (cents as hundredths). */
  shift: number;
  /** 0–1: how far it is pulled to the middle of its semitone. */
  center: number;
  /** 0–2: its slow drift (1: as sung, 0: straight). */
  drift: number;
  /** 0–2: its vibrato (1: as sung, 0: none). */
  vibrato: number;
}

/** An audio clip's note-by-note pitch edits; the recording itself is never changed. */
export interface ClipPitchEdit {
  /** The take the notes were read from (another take chosen: the edits wait until it is heard again). */
  audio: string;
  /** Off: heard as recorded (the edits kept, for A/B). */
  on: boolean;
  /** Keep the voice's character (formants) when a note moves. */
  formants: boolean;
  notes: PitchNote[];
}

/** An audio clip's pitch correction: its notes pulled to the key and scale. */
export interface ClipTune {
  on: boolean;
  /** The key's root (0 = C … 11 = B) and scale. */
  root: number;
  scale: ScaleId;
  /** 0–1: how far each note is pulled (1: all the way). */
  amount: number;
  /** 0–1: how quickly (0: at once, the hard-tuned sound; 1: slowly, natural). */
  speed: number;
}

/** How audio is stretched: Beats (drums, hits kept whole), Tones (held sounds, bass, vocals), Complex (full mixes). */
export type WarpMode = 'beats' | 'tones' | 'complex';

/** A warp marker: second `at` of the audio is pinned to beat `beat` of the clip's own beats (quarter notes from its first downbeat). */
export interface WarpMarker {
  at: number;
  beat: number;
}

/**
 * A clip's warping: its own tempo and markers place each moment of its
 * audio on a beat; on, those beats are played on the song's beats, through
 * every tempo and tempo change.
 */
export interface ClipWarp {
  on: boolean;
  /** The audio's tempo (quarter notes a minute), found or typed. With one marker it goes on either side; with more, the tempo between the two nearest goes on past the ends. */
  bpm: number;
  /** At least one, in order (both `at` and `beat` rising). */
  markers: WarpMarker[];
}

/** A row of audio clips with its own volume, pan, mute and solo. */
export interface AudioTrack {
  id: string;
  name: string;
  /** 0–1 (the same fader law as the parts). */
  volume: number;
  /** −1 (left) … 1 (right). */
  pan: number;
  mute: boolean;
  solo: boolean;
  clips: AudioClip[];
}
