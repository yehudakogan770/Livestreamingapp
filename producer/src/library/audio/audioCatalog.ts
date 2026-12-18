// The audio library: loops and one-shots as sound (not notes), made by Lumora from its own drum
// kits, Lumora Synth presets, recorded instruments and EDM FX, through the mixer's own effects
// (saturation, sidechain ducking from a kick, tempo delay, reverb) and a mastering-style glue at
// the end. Nothing is recorded from a musician and nothing is downloaded: each one is rendered on
// this device the first time it is played (audioRender.ts) and kept there.
//
// An item is a recipe: the layers it is played with (each a sound and its notes, written over
// CMaj7 like a style's parts), or an FX of the FX library. A loop has the tempo and key it was
// rendered in, so a song in another tempo and key warps and transposes it (audioPlace.ts).
//
// Everything here is plain data and pure functions (the tests check every recipe).

import { PPQ, type Chord, type Follow, type TrackFx } from '../../model';
import type { TimedNote } from '../../formats/midi';
import { fitExact } from '../../theory/follow';
import { SOURCE_CHORD } from '../../theory/transpose';
import { STRAIGHT, lineNotes, seeded } from '../../theory/notation';
import { GENRES, GENRE_NAMES, allLoops, progression, type Genre, type Loop, type LoopKey, type LoopNote } from '../loops/loopCatalog';
import { fxDef } from '../fx/fxSounds';

export const AUDIO_LOOP_TYPES = ['drums', 'top', 'bass', 'chords', 'arp', 'lead', 'vocal', 'riser'] as const;
export const AUDIO_SHOT_TYPES = ['kick', 'snare', 'clap', 'hat', '808', 'impact'] as const;
export type AudioLoopType = (typeof AUDIO_LOOP_TYPES)[number];
export type AudioShotType = (typeof AUDIO_SHOT_TYPES)[number];
export type AudioType = AudioLoopType | AudioShotType;
export const AUDIO_TYPES: readonly AudioType[] = [...AUDIO_LOOP_TYPES, ...AUDIO_SHOT_TYPES];

export const AUDIO_TYPE_NAMES: Record<AudioType, string> = {
  drums: 'Drum loops',
  top: 'Top loops',
  bass: 'Bass loops',
  chords: 'Chords and pads',
  arp: 'Arps',
  lead: 'Leads',
  vocal: 'Vocal-style chops',
  riser: 'Risers and builds',
  kick: 'Kicks',
  snare: 'Snares',
  clap: 'Claps',
  hat: 'Hi-hats',
  '808': '808s',
  impact: 'Impacts',
};

/** One of a type, for a row's details ("Drum loop", "Kick"). */
export const AUDIO_TYPE_ONE: Record<AudioType, string> = {
  drums: 'Drum loop',
  top: 'Top loop',
  bass: 'Bass loop',
  chords: 'Chords',
  arp: 'Arp',
  lead: 'Lead',
  vocal: 'Vocal-style chop',
  riser: 'Riser',
  kick: 'Kick',
  snare: 'Snare',
  clap: 'Clap',
  hat: 'Hi-hat',
  '808': '808',
  impact: 'Impact',
};

/** How a loop is stretched to another tempo: drums cut at their hits, the rest as tones. */
export type AudioStretch = 'beats' | 'tones' | 'complex';

/** One sound of a recipe and what it plays. */
export interface AudioLayer {
  /** A sound of the bank (a kit, a Lumora Synth preset, a recorded instrument). */
  sound: string;
  follow: Follow;
  /** Over CMaj7 (or drum keys); repeats every `bars`. */
  notes: LoopNote[];
  bars: number;
  volume: number;
  pan?: number;
  reverb?: number;
  fx?: TrackFx;
  /** Not heard: its kicks only make the other layers duck (the sidechain's key). */
  ghost?: boolean;
  /** 808 glide on (ms a slide takes). */
  glide?: number;
}

export type AudioRecipe = { kind: 'notes'; layers: AudioLayer[] } | { kind: 'fx'; fx: string };

export interface AudioItem {
  /** "aud-…" (the rendered audio is kept by it: audioRender.ts libraryAudioId). */
  id: string;
  name: string;
  kind: 'loop' | 'shot';
  type: AudioType;
  genre: Genre;
  /** The tempo it was rendered at (a one-shot's is only where it came from). */
  bpm: number;
  /** The key it was rendered in (tonal loops), or null (drums, noise). */
  key: LoopKey | null;
  /** A tonal one-shot's note (0 = C … 11 = B): an 808 is tuned to the song's key from it. */
  note?: number;
  /** Bars a loop lasts (one-shots: 0). */
  bars: number;
  tags: string[];
  /** The sound it is mostly heard with (for "made from"). */
  sound: string;
  /** What was done to it, in a few words ("saturation, sidechain, reverb"). */
  processing: string;
  stretch: AudioStretch;
  /** Loudness the loop is mastered to (LUFS); one-shots are set by their peak instead. */
  loudness: number;
  recipe: AudioRecipe;
}

const BAR = PPQ * 4;
const BEAT = PPQ;
const KICK = 36;

// ---- The mixer settings the recipes use ---------------------------------------------------------------------

const DRUM_BUS: TrackFx = {
  drive: { on: true, amount: 0.22, mix: 0.8 },
  comp: { on: true, threshold: -18, ratio: 3, attack: 12, release: 140, makeup: 3 },
};
const TOP_BUS: TrackFx = {
  eq: { on: true, lowCut: 260, highCut: 20000, lowGain: 0, lowFreq: 100, midGain: 0, midFreq: 1000, midQ: 1, highGain: 2, highFreq: 9000 },
  drive: { on: true, amount: 0.15, mix: 0.6 },
  comp: { on: true, threshold: -20, ratio: 2.5, attack: 8, release: 120, makeup: 2 },
};
const DUCK = { on: true, source: 'kick', attack: 4, hold: 20, release: 220, curve: 'smooth', sync: '1/4' } as const;
const BASS_FX: TrackFx = {
  drive: { on: true, amount: 0.3, mix: 0.7 },
  comp: { on: true, threshold: -16, ratio: 4, attack: 6, release: 100, makeup: 2 },
  duck: { ...DUCK, amount: 0.75 },
};
const CHORD_FX: TrackFx = {
  eq: { on: true, lowCut: 180, highCut: 20000, lowGain: 0, lowFreq: 100, midGain: -1, midFreq: 400, midQ: 1, highGain: 1.5, highFreq: 8000 },
  comp: { on: true, threshold: -18, ratio: 2, attack: 20, release: 200, makeup: 1 },
  duck: { ...DUCK, amount: 0.6 },
};
const ARP_FX: TrackFx = {
  eq: { on: true, lowCut: 220, highCut: 20000, lowGain: 0, lowFreq: 100, midGain: 0, midFreq: 1000, midQ: 1, highGain: 1, highFreq: 8000 },
  duck: { ...DUCK, amount: 0.45 },
  delay: 0.28,
};
const LEAD_FX: TrackFx = {
  drive: { on: true, amount: 0.12, mix: 0.5 },
  comp: { on: true, threshold: -18, ratio: 3, attack: 10, release: 150, makeup: 2 },
  delay: 0.22,
};
const VOCAL_FX: TrackFx = {
  eq: { on: true, lowCut: 250, highCut: 18000, lowGain: 0, lowFreq: 100, midGain: 1, midFreq: 2500, midQ: 1, highGain: 2, highFreq: 10000 },
  comp: { on: true, threshold: -20, ratio: 3, attack: 6, release: 120, makeup: 3 },
  delay: 0.3,
};
const SHOT_FX: TrackFx = {
  drive: { on: true, amount: 0.2, mix: 0.7 },
  comp: { on: true, threshold: -14, ratio: 3, attack: 20, release: 120, makeup: 2 },
};
const SHOT_808_FX: TrackFx = { drive: { on: true, amount: 0.35, mix: 0.6 } };

// ---- Making the items --------------------------------------------------------------------------------------

const LOOP_LOUDNESS: Record<AudioLoopType, number> = {
  drums: -10,
  top: -13,
  bass: -11,
  chords: -13,
  arp: -14,
  lead: -13,
  vocal: -14,
  riser: -13,
};

/** "House Beat 3 · Shuffle Hats" → "Shuffle Hats". */
function tail(name: string): string {
  const i = name.indexOf('·');
  return (i >= 0 ? name.slice(i + 1) : name).trim();
}

function loopsOf(g: Genre): Loop[] {
  return allLoops().filter((l) => l.genre === g);
}

/** A ghost kick for the sidechain: the genre's first kick pattern, not heard. */
function ghostKick(loops: Loop[]): AudioLayer | null {
  const k = loops.find((l) => l.type === 'kick');
  return k ? { sound: k.sound, follow: 'fixed', notes: k.notes, bars: k.bars, volume: 0.8, ghost: true } : null;
}

function layerOf(l: Loop, volume: number, fx: TrackFx, reverb = 0): AudioLayer {
  return { sound: l.sound, follow: l.follow, notes: l.notes, bars: l.bars, volume, reverb, fx };
}

function genreItems(g: Genre): AudioItem[] {
  const G = GENRE_NAMES[g];
  const loops = loopsOf(g);
  const of = (t: Loop['type']) => loops.filter((l) => l.type === t);
  const out: AudioItem[] = [];
  const ghost = ghostKick(loops);
  const keyed = (t: Loop['type'], i: number) => of(t)[i % Math.max(1, of(t).length)];
  const add = (item: Omit<AudioItem, 'genre' | 'kind' | 'loudness'> & { loudness?: number }) =>
    out.push({ ...item, genre: g, kind: 'loop', loudness: item.loudness ?? LOOP_LOUDNESS[item.type as AudioLoopType] });

  // Drum loops: three of the full beats, glued on a drum bus.
  for (const [n, i] of [0, 2, 5].entries()) {
    const l = of('drums')[i];
    if (!l) continue;
    add({
      id: `aud-${g}-drums-${n + 1}`,
      name: `${G} Drums ${n + 1} · ${tail(l.name)}`,
      type: 'drums',
      bpm: l.bpm,
      key: null,
      bars: Math.max(2, l.bars),
      tags: [...l.tags, 'drum loop', 'glued'],
      sound: l.sound,
      processing: 'saturation, bus compression, room',
      stretch: 'beats',
      recipe: { kind: 'notes', layers: [layerOf(l, 0.9, DRUM_BUS, 0.06)] },
    });
  }
  // A top loop: the backbeat and hats with percussion, no kick.
  const top = of('top')[0];
  const perc = of('percussion')[0];
  if (top) {
    add({
      id: `aud-${g}-top-1`,
      name: `${G} Top Loop · ${tail(top.name)}${perc ? ` and ${tail(perc.name)}` : ''}`,
      type: 'top',
      bpm: top.bpm,
      key: null,
      bars: Math.max(2, top.bars, perc?.bars ?? 0),
      tags: ['tops', 'no kick', 'hats', ...(perc ? ['percussion'] : [])],
      sound: top.sound,
      processing: 'low cut, saturation, compression',
      stretch: 'beats',
      recipe: { kind: 'notes', layers: [layerOf(top, 0.85, TOP_BUS, 0.08), ...(perc ? [{ ...layerOf(perc, 0.55, TOP_BUS, 0.1), pan: 0.15 }] : [])] },
    });
  }
  // Tonal loops: over four bars of chords in the loop's key, ducking from a kick no one hears.
  const tonal = (
    type: AudioLoopType,
    src: Loop | undefined,
    n: number,
    word: string,
    fx: TrackFx,
    reverb: number,
    processing: string,
    extra: string[] = [],
  ) => {
    if (!src) return;
    const duck = !!fx.duck && !!ghost;
    add({
      id: `aud-${g}-${type}-${n}`,
      name: `${G} ${word} · ${tail(src.name)}`,
      type,
      bpm: src.bpm,
      key: src.key,
      bars: Math.max(4, src.bars),
      tags: [...src.tags, ...extra, ...(duck ? ['sidechain'] : [])],
      sound: src.sound,
      processing,
      stretch: 'tones',
      recipe: { kind: 'notes', layers: [layerOf(src, 0.8, duck ? fx : { ...fx, duck: undefined }, reverb), ...(duck ? [ghost!] : [])] },
    });
  };
  tonal('bass', keyed('bass', 0), 1, 'Bass', BASS_FX, 0, 'saturation, compression, sidechain', ['saturated']);
  tonal('bass', keyed('bass', 2), 2, 'Bass', BASS_FX, 0, 'saturation, compression, sidechain', ['saturated']);
  tonal('chords', of('chords').find((l) => l.part !== 'pad') ?? keyed('chords', 0), 1, 'Chords', CHORD_FX, 0.22, 'sidechain, compression, reverb');
  tonal(
    'chords',
    of('chords').find((l) => l.part === 'pad'),
    2,
    'Pad',
    CHORD_FX,
    0.35,
    'sidechain, reverb',
    ['pad'],
  );
  tonal('arp', keyed('arp', 0), 1, 'Arp', ARP_FX, 0.2, 'tempo delay, sidechain, reverb');
  tonal('lead', keyed('synth', 0), 1, 'Lead', LEAD_FX, 0.22, 'saturation, tempo delay, reverb');
  return out;
}

// ---- Vocal-style chops ---------------------------------------------------------------------------------------

/** Rhythmic chops over CMaj7 (one bar of 16ths each), sung by Lumora's voice-like sounds. */
const CHOPS: { name: string; genre: Genre; src: string; sound: string; gate: number; bars?: number }[] = [
  {
    name: 'Ah Stutter',
    genre: 'future-bass',
    src: 'E4 . E4 . . G4 . E4 | . . D4 . E4 . . . | E4 . E4 . . G4 . A4 | . . G4 . E4 . D4 .',
    sound: 'y-vocal-chop-pluck',
    gate: 0.5,
  },
  {
    name: 'Tropical Hook',
    genre: 'future-house',
    src: 'G4 . . E4 . . C5 . | . A4 . . G4 . . . | G4 . . E4 . . D4 . | . C4 . . D4 . E4 .',
    sound: 'y-vocal-chop-pluck',
    gate: 0.45,
  },
  { name: 'Choir Stabs', genre: 'big-room', src: 'C4+E4+G4 . . C4+E4+G4 . . C4+E4+G4 . . . C4+E4+G4 . . . . .', sound: 's-choir-aah', gate: 0.35 },
  { name: 'Ooh Offbeats', genre: 'house', src: '. . E4+G4 . . . E4+G4 . . . E4+G4 . . . E4+G4 .', sound: 's-voice-ooh', gate: 0.5 },
  {
    name: 'Vox Riff',
    genre: 'progressive-house',
    src: 'E4 . G4 . A4 . G4 . E4 . D4 . E4 - - . | C4 . D4 . E4 . G4 . A4 - - . G4 . . .',
    sound: 's-lead-vox',
    gate: 0.6,
  },
  { name: 'Formant Chops', genre: 'dubstep', src: 'C4 . . C4 . . Eb4 . . C4 . . G3 . Bb3 .', sound: 'y-vox-lead', gate: 0.4 },
  {
    name: 'Pitched Chop Run',
    genre: 'future-bass',
    src: 'G4 E4 . G4 . A4 G4 . E4 . D4 . E4 . . . | G4 E4 . G4 . C5 A4 . G4 . E4 . D4 . . .',
    sound: 'y-vocal-chop-pluck',
    gate: 0.4,
  },
  { name: 'Trance Vox Gate', genre: 'trance', src: 'E4 E4 . E4 E4 . E4 E4 . E4 E4 . E4 . E4 E4', sound: 's-synth-voice', gate: 0.55 },
  { name: 'Techno Vox Hit', genre: 'techno', src: '. . . . C4 . . . . . . . . . C4 . | . . . . C4 . . C4 . . . . . . . .', sound: 'y-vox-lead', gate: 0.3 },
  { name: 'Trap Vox Slides', genre: 'trap', src: 'E4 . . . . . D4 . . . C4 . . . . . | E4 . . G4 . . E4 . . . D4 . . . . .', sound: 's-lead-vox', gate: 0.5 },
  {
    name: 'Liquid Ooh Phrase',
    genre: 'drum-and-bass',
    src: 'E4 - - . G4 - . E4 D4 - - . . . . . | C4 - - . D4 - . E4 G4 - - - . . . .',
    sound: 's-voice-ooh',
    gate: 0.85,
  },
  { name: 'Hard Choir Chant', genre: 'hardstyle', src: 'C4+E4 . C4+E4 . . . C4+E4 . G4 . . . E4 . . .', sound: 's-choir-aah', gate: 0.4 },
];

function chopItems(): AudioItem[] {
  return CHOPS.map((c, i) => {
    const loops = loopsOf(c.genre);
    const bpm = loops[0]?.bpm ?? 128;
    const key = loops.find((l) => l.key)?.key ?? { root: 9, minor: true };
    const bars = c.src.split('|').length;
    const notes: LoopNote[] = lineNotes(c.src, { barT: BAR, beatT: BEAT, bars, feel: STRAIGHT, rnd: seeded(`chop-${i}`), gate: c.gate }).map((n) => ({
      pitch: n.pitch,
      start: n.start,
      length: n.length,
      velocity: n.velocity,
    }));
    const ghost = ghostKick(loops);
    return {
      id: `aud-vocal-${i + 1}`,
      name: `${GENRE_NAMES[c.genre]} Vox Chop · ${c.name}`,
      kind: 'loop',
      type: 'vocal',
      genre: c.genre,
      bpm,
      key: { root: key.root, minor: key.minor },
      bars: 4,
      tags: ['vocal-style', 'chop', 'synth voice', 'hook'],
      sound: c.sound,
      processing: 'compression, tempo delay, reverb, sidechain',
      stretch: 'tones',
      loudness: LOOP_LOUDNESS.vocal,
      recipe: {
        kind: 'notes',
        layers: [
          { sound: c.sound, follow: 'melody', notes, bars, volume: 0.8, reverb: 0.3, fx: { ...VOCAL_FX, duck: { ...DUCK, amount: 0.35 } } },
          ...(ghost ? [ghost] : []),
        ],
      },
    };
  });
}

// ---- Risers and builds (the FX library's tempo-synced FX, rendered at a genre's tempo) -----------------------

const RISERS: [string, Genre][] = [
  ['fx-riser-gated-4', 'big-room'],
  ['fx-riser-whistle-4', 'progressive-house'],
  ['fx-riser-storm-8', 'trance'],
  ['fx-riser-shepard-4', 'techno'],
  ['fx-riser-gated-saw-4', 'trance'],
  ['fx-riser-fm-2', 'dubstep'],
  ['fx-riser-hoover-2', 'hardstyle'],
  ['fx-build-snare-4', 'big-room'],
  ['fx-build-clap-4', 'house'],
  ['fx-build-hat-2', 'trap'],
  ['fx-down-deep-4', 'future-bass'],
  ['fx-reverse-noise-2', 'drum-and-bass'],
];

function riserItems(): AudioItem[] {
  return RISERS.flatMap(([fx, g], i) => {
    const d = fxDef(fx);
    if (!d?.beats) return [];
    const bpm = loopsOf(g)[0]?.bpm ?? 128;
    const name = d.name.replace(/\s*·.*$/, '');
    return [
      {
        id: `aud-riser-${i + 1}`,
        name: `${GENRE_NAMES[g]} ${name}`,
        kind: 'loop' as const,
        type: 'riser' as const,
        genre: g,
        bpm,
        key: null,
        bars: d.beats / 4,
        tags: [...d.tags, 'build-up', 'transition'],
        sound: fx,
        processing: 'designed in the FX library, glued',
        stretch: 'complex' as const,
        loudness: LOOP_LOUDNESS.riser,
        recipe: { kind: 'fx' as const, fx },
      },
    ];
  });
}

// ---- One-shots ---------------------------------------------------------------------------------------------

/** A drum hit: key `key` of `kit`. */
function hit(id: string, name: string, type: AudioShotType, kit: string, key: number, genre: Genre, tags: string[], velocity = 118): AudioItem {
  return {
    id,
    name,
    kind: 'shot',
    type,
    genre,
    bpm: loopsOf(genre)[0]?.bpm ?? 128,
    key: null,
    bars: 0,
    tags: ['one-shot', ...tags],
    sound: kit,
    processing: 'saturation, compression',
    stretch: 'complex',
    loudness: 0,
    recipe: {
      kind: 'notes',
      layers: [{ sound: kit, follow: 'fixed', notes: [{ pitch: key, start: 0, length: BEAT, velocity }], bars: 1, volume: 1, fx: SHOT_FX }],
    },
  };
}

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

function shotItems(): AudioItem[] {
  const out: AudioItem[] = [];
  // A kick from each kind of music's own kit.
  for (const g of GENRES) {
    const l = loopsOf(g).find((x) => x.type === 'kick');
    if (l) out.push(hit(`aud-kick-${g}`, `${GENRE_NAMES[g]} Kick`, 'kick', l.sound, KICK, g, ['kick', 'punchy']));
  }
  const kitOf = (g: Genre, i = 0) => loopsOf(g).filter((x) => x.type === 'drums')[i]?.sound ?? 's-kit-edm';
  const snares: [Genre, number, string][] = [
    ['house', 38, 'House Snare'],
    ['trap', 38, 'Trap Snare'],
    ['dubstep', 38, 'Dubstep Snare'],
    ['drum-and-bass', 38, 'Drum & Bass Snare'],
    ['techno', 40, 'Techno Snare'],
    ['future-bass', 38, 'Future Bass Snare'],
  ];
  snares.forEach(([g, k, n], i) => out.push(hit(`aud-snare-${i + 1}`, n, 'snare', kitOf(g, i % 2), k, g, ['snare', 'backbeat'])));
  const claps: [Genre, string][] = [
    ['house', 'House Clap'],
    ['big-room', 'Big Room Clap'],
    ['tech-house', 'Tech House Clap'],
    ['future-house', 'Future House Clap'],
    ['trap', 'Trap Clap'],
    ['hardstyle', 'Hardstyle Clap'],
  ];
  claps.forEach(([g, n], i) => out.push(hit(`aud-clap-${i + 1}`, n, 'clap', kitOf(g), 39, g, ['clap', 'backbeat'])));
  const hats: [Genre, number, string][] = [
    ['house', 42, 'House Closed Hat'],
    ['house', 46, 'House Open Hat'],
    ['techno', 42, 'Techno Closed Hat'],
    ['techno', 46, 'Techno Open Hat'],
    ['trap', 42, 'Trap Closed Hat'],
    ['trance', 46, 'Trance Open Hat'],
    ['tech-house', 42, 'Tech House Closed Hat'],
    ['big-room', 46, 'Big Room Open Hat'],
  ];
  hats.forEach(([g, k, n], i) => out.push(hit(`aud-hat-${i + 1}`, n, 'hat', kitOf(g, 1), k, g, ['hi-hat', k === 46 ? 'open' : 'closed'], 105)));
  // 808s: long tuned subs with a little drive.
  const subs: [string, number, string, Genre][] = [
    ['s-edm-808', 36, 'Long 808', 'trap'],
    ['s-edm-808', 41, 'Punchy 808', 'trap'],
    ['s-edm-808-glide', 33, 'Gliding 808', 'trap'],
    ['s-edm-808', 31, 'Deep 808', 'dubstep'],
    ['s-edm-808-glide', 38, 'Bright 808', 'future-bass'],
    ['s-edm-808', 34, 'Drill 808', 'trap'],
  ];
  subs.forEach(([sound, pitch, n, g], i) => {
    const note = pitch % 12;
    out.push({
      id: `aud-808-${i + 1}`,
      name: `${n} · ${NOTE_NAMES[note]}`,
      kind: 'shot',
      type: '808',
      genre: g,
      bpm: loopsOf(g)[0]?.bpm ?? 140,
      key: null,
      note,
      bars: 0,
      tags: ['one-shot', '808', 'sub', 'tuned'],
      sound,
      processing: 'saturation',
      stretch: 'tones',
      loudness: 0,
      recipe: {
        kind: 'notes',
        layers: [{ sound, follow: 'fixed', notes: [{ pitch, start: 0, length: Math.round(BEAT * 3), velocity: 120 }], bars: 1, volume: 1, fx: SHOT_808_FX }],
      },
    });
  });
  const impacts: [string, Genre][] = [
    ['fx-impact-bigroom', 'big-room'],
    ['fx-impact-cinematic', 'progressive-house'],
    ['fx-impact-punch', 'house'],
    ['fx-impact-metal', 'techno'],
    ['fx-impact-distorted', 'hardstyle'],
    ['fx-subdrop-808', 'trap'],
    ['fx-subdrop-punch', 'big-room'],
    ['fx-impact-crash', 'trance'],
  ];
  impacts.forEach(([fx, g], i) => {
    const d = fxDef(fx);
    if (!d) return;
    out.push({
      id: `aud-impact-${i + 1}`,
      name: d.name,
      kind: 'shot',
      type: 'impact',
      genre: g,
      bpm: loopsOf(g)[0]?.bpm ?? 128,
      key: null,
      bars: 0,
      tags: ['one-shot', ...d.tags],
      sound: fx,
      processing: 'designed in the FX library',
      stretch: 'complex',
      loudness: 0,
      recipe: { kind: 'fx', fx },
    });
  });
  return out;
}

let all: AudioItem[] | null = null;

/** Every audio loop and one-shot (made the first time it is asked for). */
export function allAudioItems(): AudioItem[] {
  if (!all) all = [...GENRES.flatMap(genreItems), ...chopItems(), ...riserItems(), ...shotItems()];
  return all;
}

export function audioItem(id: string): AudioItem | undefined {
  return allAudioItems().find((x) => x.id === id);
}

// ---- What a recipe plays ---------------------------------------------------------------------------------

/** The ticks one pass of a loop lasts (a one-shot: one bar, for its hit to ring in). */
export function itemTicks(item: Pick<AudioItem, 'bars' | 'kind'>): number {
  return Math.max(1, item.kind === 'shot' ? 1 : item.bars) * BAR;
}

/** The chord of bar `bar` while a loop in `key` plays: its four-bar progression, round and round (none for drums). */
export function itemChord(item: Pick<AudioItem, 'key'>, bar: number): Chord | null {
  if (!item.key) return null;
  const p = progression(item.key);
  return p[((bar % p.length) + p.length) % p.length]!;
}

/** A track id for layer `i` of a recipe. */
export const layerTrack = (i: number) => `lib${i}`;

/**
 * The notes of `passes` passes of a note recipe, each layer repeating to fill a pass, every
 * chord-following note moved to its bar's chord. Sorted by time.
 */
export function itemNotes(item: AudioItem, passes = 1): TimedNote[] {
  if (item.recipe.kind !== 'notes') return [];
  const pass = itemTicks(item);
  const end = pass * passes;
  const out: TimedNote[] = [];
  item.recipe.layers.forEach((layer, i) => {
    const len = Math.max(1, layer.bars) * BAR;
    for (let at = 0; at < end; at += len)
      for (const n of layer.notes) {
        const start = at + n.start;
        if (start >= end || (item.kind === 'shot' && at > 0)) continue;
        const chord = itemChord(item, Math.floor(start / BAR));
        const pitch = chord && layer.follow !== 'fixed' ? fitExact(n.pitch, SOURCE_CHORD, chord, layer.follow) : n.pitch;
        if (pitch === null) continue;
        out.push({ track: layerTrack(i), pitch, velocity: n.velocity, start, length: Math.max(1, Math.min(n.length, end - start)) });
      }
  });
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** Every sound a recipe needs (loaded before it is rendered). */
export function itemSounds(item: AudioItem): string[] {
  return item.recipe.kind === 'notes' ? [...new Set(item.recipe.layers.map((l) => l.sound))] : [];
}
