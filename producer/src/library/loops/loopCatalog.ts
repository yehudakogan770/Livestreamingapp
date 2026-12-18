// The loop library: drum, bass, chord, arp, lead and percussion loops for twelve kinds of EDM,
// written as notes (not recordings), so each one plays at the song's tempo, follows the chords the
// left hand plays like any part of a style, and can be edited note by note once it is added.
//
// Like the parts of a Yamaha style, every loop is written over CMaj7 (theory/notation.ts has the
// notation). A loop's key is the key it is heard in first (its preview plays a progression there);
// in a style it plays in whatever key the chords are.

import { PPQ, type Chord, type Follow, type PartId } from '../../model';
import { STRAIGHT, drumNotes, lineNotes, seeded, type Feel, type Groove } from '../../theory/notation';

export const LOOP_TYPES = ['drums', 'kick', 'top', 'percussion', 'bass', 'chords', 'arp', 'synth'] as const;
export type LoopType = (typeof LOOP_TYPES)[number];

export const LOOP_TYPE_NAMES: Record<LoopType, string> = {
  drums: 'Full drums',
  kick: 'Kick',
  top: 'Tops',
  percussion: 'Percussion',
  bass: 'Bass',
  chords: 'Chords',
  arp: 'Arps',
  synth: 'Leads',
};

export const GENRES = [
  'house',
  'tech-house',
  'progressive-house',
  'future-house',
  'big-room',
  'techno',
  'trance',
  'hardstyle',
  'future-bass',
  'dubstep',
  'trap',
  'drum-and-bass',
] as const;
export type Genre = (typeof GENRES)[number];

export const GENRE_NAMES: Record<Genre, string> = {
  house: 'House',
  'tech-house': 'Tech House',
  'progressive-house': 'Progressive House',
  'future-house': 'Future House',
  'big-room': 'Big Room',
  techno: 'Techno',
  trance: 'Trance',
  hardstyle: 'Hardstyle',
  'future-bass': 'Future Bass',
  dubstep: 'Dubstep',
  trap: 'Trap',
  'drum-and-bass': 'Drum & Bass',
};

/** A key: its tonic (0 = C … 11 = B) and whether it is minor. */
export interface LoopKey {
  root: number;
  minor: boolean;
}

/** One note of a loop (ticks at PPQ 480 from the loop's start). */
export interface LoopNote {
  pitch: number;
  start: number;
  length: number;
  velocity: number;
}

export interface Loop {
  id: string;
  name: string;
  type: LoopType;
  genre: Genre;
  /** The tempo it was made for (it plays at any). */
  bpm: number;
  key: LoopKey;
  bars: number;
  /** The part of a style it belongs on, and how that part follows the chords. */
  part: PartId;
  follow: Follow;
  /** The sound it is heard with (a kit for drums, else a Lumora Synth preset or a recorded sound). */
  sound: string;
  tags: string[];
  notes: LoopNote[];
}

const BAR = PPQ * 4;
const BEAT = PPQ;

// ---- Drum keys (General MIDI, as every kit of the bank lays them out) --------------------------------------

const KICK = 36;
const RIM = 37;
const SNARE = 38;
const CLAP = 39;
const SNARE2 = 40;
const CH = 42;
const PH = 44;
const OH = 46;
const TOM_L = 45;
const TOM_M = 47;
const TOM_H = 50;
const CRASH = 49;
const RIDE = 51;
const TAMB = 54;
const COWBELL = 56;
const BONGO_H = 60;
const BONGO_L = 61;
const CONGA_M = 62;
const CONGA_H = 63;
const CONGA_L = 64;
const CLAVES = 75;
const SHAKER = 82;

// ---- What each kind of music is made of -------------------------------------------------------------------

interface Part {
  name: string;
  /** A step string (16 a bar, or 32 for two bars when an array) or a groove. */
  groove: Groove;
}

interface Line {
  name: string;
  src: string;
  /** Chord parts: the voicing (MIDI, over CMaj7) the "*" and digit tokens play. */
  voicing?: number[];
  sound?: string;
  gate?: number;
}

interface GenreDef {
  id: Genre;
  bpm: number;
  keys: LoopKey[];
  swing: number;
  kits: string[];
  kicks: Part[];
  backbeats: Part[];
  hats: Part[];
  percs: Part[];
  bass: Line[];
  chords: Line[];
  arps: Line[];
  leads: Line[];
  bassSounds: string[];
  chordSounds: string[];
  arpSounds: string[];
  leadSounds: string[];
}

const k = (s: string): Groove => [[KICK, s]];
const minor = (root: number): LoopKey => ({ root, minor: true });
const major = (root: number): LoopKey => ({ root, minor: false });

// Voicings over CMaj7 (MIDI pitches, low to high).
const V_TRIAD = [60, 64, 67];
const V_SEVENTH = [60, 64, 67, 71];
const V_OPEN = [48, 55, 64, 71];
const V_WIDE = [48, 55, 60, 64, 67, 71, 76];
const V_NINTH = [52, 55, 59, 62];
const V_STAB = [60, 67, 72, 76];
const V_SUS = [60, 62, 67, 72];
const V_LOW = [48, 52, 55, 59];

const GENRE_DEFS: GenreDef[] = [
  {
    id: 'house',
    bpm: 124,
    keys: [minor(9), minor(5), major(0), minor(7)],
    swing: 0.54,
    kits: ['s-rk-house', 's-rk-classic-house', 's-kit-deep-house', 's-rk-soulful-house'],
    kicks: [
      { name: 'Four on the Floor', groove: k('X...x...x...x...') },
      { name: 'Pickup Kick', groove: k('X...x...x...x..o') },
    ],
    backbeats: [
      { name: 'Clap', groove: [[CLAP, '....X.......X...']] },
      { name: 'Clap and Rim', groove: [[CLAP, '....X.......X...'], [RIM, '.......o......o.']] },
      { name: 'Clap Ghosts', groove: [[CLAP, '....X.......X..o']] },
    ],
    hats: [
      { name: 'Offbeat Hats', groove: [[OH, '..x...x...x...x.']] },
      { name: 'Shuffle Hats', groove: [[CH, 'x.ox.oxox.ox.oxo'], [OH, '..x.......x.....']] },
      { name: 'Sixteenth Hats', groove: [[CH, 'xoxoxoxoxoxoxoxo']] },
    ],
    percs: [
      { name: 'Shaker', groove: [[SHAKER, 'oxmxoxmxoxmxoxmx']] },
      { name: 'Congas', groove: [[CONGA_H, '..x.....x..x....'], [CONGA_M, '......x.......x.'], [CONGA_L, 'x.........x.....']] },
    ],
    bass: [
      { name: 'Offbeat Bass', src: '. . C2 . . . C2 . . . C2 . . . C2 .' },
      { name: 'Bouncing Bass', src: '. . C2 C3 . . C2 . . . C2 C3 . . G1 .' },
      { name: 'Deep Groove Bass', src: 'C2 - . C2 . . A1 . C2 - . . G1 . A1 .' },
      { name: 'Organ Bass', src: '. . C2! . C3 . C2 . . . C2! . G2 . C2 .', sound: 'y-house-organ-bass' },
      { name: 'Walking House Bass', src: 'C2 . E2 . G2 . . C2 | . A1 . C2 . E2 G2 .', gate: 0.7 },
    ],
    chords: [
      { name: 'Piano Stabs', src: '. . * . . . * . . * . . * . . .', voicing: V_SEVENTH, sound: 's-edm-house-piano', gate: 0.6 },
      { name: 'Organ Chords', src: '* . . * . . * . . . * . . * . .', voicing: V_NINTH, sound: 'y-90s-house-organ', gate: 0.5 },
      { name: 'Deep Chord Swells', src: '* - - - - - - - . . * - - - - -', voicing: V_NINTH, sound: 'y-dub-techno-chord' },
      { name: 'Classic Stab Riff', src: '. . * . . * . . * . . * . . * .', voicing: V_STAB, sound: 'y-classic-house-stab', gate: 0.5 },
    ],
    arps: [
      { name: 'Pluck Arp', src: 'C4 E4 G4 C5 E4 G4 C5 E5 G4 C5 E5 G5 E5 C5 G4 E4' },
      { name: 'Offbeat Plucks', src: '. G4 . C5 . E5 . C5 . G4 . C5 . E5 . B4' },
      { name: 'Rolling Arp', src: 'C4 G4 E5 G4 C4 G4 E5 G4 A3 E4 C5 E4 B3 G4 D5 G4' },
    ],
    leads: [
      { name: 'Piano Hook', src: 'E5 . G5 . . E5 . D5 . C5 . . D5 - E5 - | E5 . G5 . . E5 . D5 . C5 . A4 C5 - - -' },
      { name: 'Vocal-Style Hook', src: 'C5 - . C5 . D5 E5 - . . E5 . D5 . C5 . | A4 - . A4 . C5 D5 - . . . . G4 - - -' },
    ],
    bassSounds: ['y-plucky-house-bass', 's-edm-dark-bass', 'y-analog-mono-bass'],
    chordSounds: ['s-edm-house-piano', 'y-classic-house-stab'],
    arpSounds: ['y-deep-house-pluck', 's-edm-pluck', 'y-island-pluck'],
    leadSounds: ['s-edm-house-piano', 'y-vocal-chop-pluck'],
  },
  {
    id: 'tech-house',
    bpm: 126,
    keys: [minor(7), minor(2), minor(9)],
    swing: 0.56,
    kits: ['s-kit-tech-house', 's-rk-jackin-house', 's-rk-minimal', 's-rk-funky-house'],
    kicks: [
      { name: 'Driving Kick', groove: k('X...x...x...x...') },
      { name: 'Rolling Kick', groove: k('X...x...x...x.o.') },
    ],
    backbeats: [
      { name: 'Clap and Snare', groove: [[CLAP, '....X.......X...'], [SNARE, '....m.......m...']] },
      { name: 'Clap Off', groove: [[CLAP, '....X.......X...'], [RIM, '..o....o..o.....']] },
      { name: 'Late Clap', groove: [[CLAP, '....X.......X.o.']] },
    ],
    hats: [
      { name: 'Groove Hats', groove: [[CH, 'x.xox.xox.xox.xo'], [OH, '..x...x...x...x.']] },
      { name: 'Tight Hats', groove: [[CH, 'oxmxoxmxoxmxoxmx']] },
      { name: 'Ride Groove', groove: [[RIDE, 'x.m.x.m.x.m.x.m.'], [CH, '..o...o...o...o.']] },
    ],
    percs: [
      { name: 'Bongo Groove', groove: [[BONGO_H, '..x..x....x..x..'], [BONGO_L, 'x.....x.......x.']] },
      { name: 'Tambourine', groove: [[TAMB, '..x...x...x...x.'], [SHAKER, 'oooooooooooooooo']] },
    ],
    bass: [
      { name: 'Rolling Bass', src: '. C2 C2 . . C2 C2 . . C2 C2 . . C2 Eb2 .' },
      { name: 'Jackin Bass', src: '. . C2! . . C2 . C2_ . . C2! . . G1 C2 .', gate: 0.55 },
      { name: 'Minimal Bass', src: '. . . C2 . . C2 . . . . C2 . C2 . .', gate: 0.5 },
      { name: 'Grumble Bass', src: 'C2 . . C2 . . C2 . . C2 . . G1 . A1 .', gate: 0.6 },
      { name: 'Two-Bar Bass', src: '. . C2 . . C2 . . . . C2 . . G1 . . | . . C2 . . C2 . . . . E2 . D2 . C2 .', gate: 0.6 },
    ],
    chords: [
      { name: 'Dub Stab', src: '. . . * . . . . . . * . . . . .', voicing: V_NINTH, sound: 'y-dub-techno-chord', gate: 0.4 },
      { name: 'Short Chord Jabs', src: '. . * . . . . * . . * . . . . .', voicing: V_STAB, sound: 'y-minor-chord-stab', gate: 0.3 },
      { name: 'Organ Hits', src: '. . 03 . . . . . . . 03 . . . * .', voicing: V_SEVENTH, sound: 'y-dark-dirty-garage-organ', gate: 0.35 },
      { name: 'Filtered Pad', src: '* - - - - - - - - - - - - - - - | * - - - - - - - . . . . . . . .', voicing: V_OPEN, sound: 'y-midnight-filter-pad' },
    ],
    arps: [
      { name: 'Blip Sequence', src: 'C3 . C4 . . C3 . C4 . . C3 . G3 . C4 .' },
      { name: 'Acid Sequence', src: 'C3 C3 C4 C3 Eb3 C3 C4 G3 C3 C3 C4 C3 G3 C3 Bb3 C4' },
      { name: 'Percussive Plucks', src: '. E4 . . G4 . . C5 . . E4 . . G4 . .' },
    ],
    leads: [
      { name: 'Vocal Chop Riff', src: 'C5 . . C5 . . D5 . . . C5 . A4 . . . | C5 . . C5 . . E5 . . . D5 . C5 . . .' },
      { name: 'Stab Hook', src: 'G4 . . G4 . . A4 . . C5 . . . A4 . . | G4 . . G4 . . E4 . . G4 . . . . . .' },
    ],
    bassSounds: ['y-two-step-bass', 'y-analog-mono-bass', 'y-shadow-bass'],
    chordSounds: ['y-dub-techno-chord', 'y-minor-chord-stab'],
    arpSounds: ['y-sequence-bass', 'y-acid-sequence', 'y-bouncy-blip'],
    leadSounds: ['y-vocal-chop-pluck', 'y-brass-stab'],
  },
  {
    id: 'progressive-house',
    bpm: 128,
    keys: [minor(4), major(7), minor(11), major(2)],
    swing: 0.5,
    kits: ['s-kit-prog-house', 's-rk-progressive-trance', 's-rk-club'],
    kicks: [
      { name: 'Steady Kick', groove: k('X...x...x...x...') },
      { name: 'Kick and Ghost', groove: k('X...x...x...x...').concat([[KICK, '..............o.']]) },
    ],
    backbeats: [
      { name: 'Clap', groove: [[CLAP, '....x.......x...']] },
      { name: 'Clap and Snare', groove: [[CLAP, '....x.......x...'], [SNARE2, '....m.......m..o']] },
      { name: 'Wide Clap', groove: [[CLAP, '....x.......x...'], [RIM, '...........o....']] },
    ],
    hats: [
      { name: 'Open Hats', groove: [[OH, '..x...x...x...x.'], [CH, 'o...o...o...o...']] },
      { name: 'Gallop Hats', groove: [[CH, 'x.ox.oxox.ox.oxo']] },
      { name: 'Ride and Hats', groove: [[RIDE, 'x...x...x...x...'], [OH, '..m...m...m...m.']] },
    ],
    percs: [
      { name: 'Shaker Drive', groove: [[SHAKER, 'xoxoxoxoxoxoxoxo']] },
      { name: 'Toms', groove: [[TOM_M, '......x.......x.'], [TOM_L, '...x.......x....']] },
    ],
    bass: [
      { name: 'Driving Offbeat Bass', src: '. . C2 C2 . . C2 C2 . . C2 C2 . . C2 C2', gate: 0.6 },
      { name: 'Pulse Bass', src: 'C2 C2 C2 C2 C2 C2 C2 C2 C2 C2 C2 C2 C2 C2 C2 C2', gate: 0.45 },
      { name: 'Octave Bass', src: '. C2 C3 . . C2 C3 . . C2 C3 . . C2 G2 .', gate: 0.5 },
      { name: 'Long Bass', src: 'C2 - - - - - - - A1 - - - G1 - - -' },
      { name: 'Climbing Bass', src: '. . C2 . . . C2 . . . E2 . . . G2 . | . . A2 . . . G2 . . . E2 . . . D2 .', gate: 0.7 },
    ],
    chords: [
      { name: 'Wide Pad', src: '* - - - - - - - - - - - - - - -', voicing: V_WIDE, sound: 'y-cloud-nine-pad' },
      { name: 'Pumping Chords', src: '. * * * . * * * . * * * . * * *', voicing: V_SEVENTH, sound: 'y-sidechain-glow-pad', gate: 0.9 },
      { name: 'Sus Stabs', src: '* . . * . . * . . . * . . * . .', voicing: V_SUS, sound: 'y-progressive-sus-stab', gate: 0.5 },
      { name: 'Piano Chords', src: '* - - - . . * - . . * - - - * -', voicing: V_OPEN, sound: 's-pro-grand' },
    ],
    arps: [
      { name: 'Melodic Arp', src: 'C4 G4 C5 E5 G4 C5 E5 G5 C5 E5 G5 E5 C5 G4 E4 G4' },
      { name: 'Twinkle Arp', src: 'G5 E5 C5 E5 G5 E5 C5 E5 A5 E5 C5 E5 B5 G5 D5 G5' },
      { name: 'Delay Plucks', src: 'C5 . . E5 . . G5 . . E5 . . C5 . D5 .' },
    ],
    leads: [
      { name: 'Anthem Lead', src: 'G4 - C5 - D5 - E5 - - - D5 - C5 - D5 - | E5 - - - G5 - E5 - D5 - C5 - - - - -' },
      { name: 'Soft Lead', src: 'E5 - - - D5 - - - C5 - - - B4 - - - | C5 - - - D5 - - - G4 - - - - - - -' },
    ],
    bassSounds: ['y-sequence-bass', 'y-analog-mono-bass', 's-edm-dark-bass'],
    chordSounds: ['y-cloud-nine-pad', 'y-progressive-sus-stab'],
    arpSounds: ['y-synth-harp-pluck', 's-edm-pluck', 'y-glass-drop-pluck'],
    leadSounds: ['y-euphoria-lead', 'y-silk-sine-lead'],
  },
  {
    id: 'future-house',
    bpm: 126,
    keys: [minor(6), minor(1), minor(8)],
    swing: 0.52,
    kits: ['s-kit-future-house', 's-kit-bass-house', 's-rk-pop-dance'],
    kicks: [
      { name: 'Punchy Kick', groove: k('X...x...x...x...') },
      { name: 'Bouncy Kick', groove: k('X...x...x...x.x.') },
    ],
    backbeats: [
      { name: 'Snare and Clap', groove: [[SNARE, '....X.......X...'], [CLAP, '....x.......x...']] },
      { name: 'Snare Ghosts', groove: [[SNARE, '....X..o....X...']] },
      { name: 'Clap Flam', groove: [[CLAP, '....X......oX...']] },
    ],
    hats: [
      { name: 'Bouncy Hats', groove: [[CH, '..x...x...x...x.'], [PH, 'o...o...o...o...']] },
      { name: 'Swing Hats', groove: [[CH, 'x.mox.mox.mox.mo']] },
      { name: 'Open Offbeat', groove: [[OH, '..x...x...x...x.'], [CH, '.o.o.o.o.o.o.o.o']] },
    ],
    percs: [
      { name: 'Metal Perc', groove: [[COWBELL, '...x.....x....x.']] },
      { name: 'Claves Bounce', groove: [[CLAVES, '..x..x....x..x..']] },
    ],
    bass: [
      { name: 'Metallic Bass Riff', src: 'C2 . C3 . . C2 . C3 . C2 . . C3 . C2 .', gate: 0.5 },
      { name: 'Wobble Bounce', src: '. . C2 - . . C2 - . . C2 - . G1 A1 .', sound: 'y-wobble-monster' },
      { name: 'Slide Bass', src: 'C2 . . C2 . . C3 . . C2 . . G2 . A2 .', gate: 0.6 },
      { name: 'Bass House Riff', src: 'C2! . . C2 . C2 . . C2! . . C2 . Eb2 . C2', gate: 0.45, sound: 'y-growl-bass' },
      { name: 'Two-Bar Riff', src: 'C2 . C2 . . C3 . . C2 . . C2 . . . . | C2 . C2 . . C3 . . E2 . . D2 . . C2 .', gate: 0.5 },
    ],
    chords: [
      { name: 'Future Stabs', src: '* . . * . . * . . . * . . . . .', voicing: V_STAB, sound: 's-edm-future-stab', gate: 0.35 },
      { name: 'Organ Stabs', src: '. . * . . . * . . . * . . . * .', voicing: V_NINTH, sound: 'y-90s-organ-stab', gate: 0.4 },
      { name: 'Short Piano Hits', src: '* . . . . . * . . . . . * . . .', voicing: V_SEVENTH, sound: 's-edm-house-piano', gate: 0.3 },
      { name: 'Pad Bed', src: '* - - - - - - - - - - - - - - -', voicing: V_OPEN, sound: 's-edm-warm-pad' },
    ],
    arps: [
      { name: 'Bell Arp', src: 'C5 . G5 . E5 . C5 . G5 . E5 . C6 . G5 .' },
      { name: 'Short Sixteenths', src: 'C4 C5 G4 C5 E4 C5 G4 C5 C4 C5 G4 C5 E4 C5 A4 C5' },
      { name: 'Hook Arp', src: 'E5 . C5 . G4 . C5 . E5 . G5 . E5 . C5 .' },
    ],
    leads: [
      { name: 'Vox Lead Hook', src: 'C5 . C5 . D5 . . E5 . . D5 . C5 . . . | A4 . A4 . C5 . . D5 . . C5 . . . . .' },
      { name: 'Lead Plucks', src: 'G5 . E5 . . C5 . E5 . . G5 . A5 . G5 . | E5 . C5 . . A4 . C5 . . E5 . D5 . C5 .' },
    ],
    bassSounds: ['y-fm-rubber-bass', 'y-growl-bass', 's-edm-dark-bass'],
    chordSounds: ['s-edm-future-stab', 'y-90s-organ-stab'],
    arpSounds: ['y-bell-pluck', 'y-byte-pluck', 's-edm-pluck'],
    leadSounds: ['y-vox-lead', 'y-future-pluck'],
  },
  {
    id: 'big-room',
    bpm: 128,
    keys: [minor(5), minor(10), minor(0)],
    swing: 0.5,
    kits: ['s-kit-bigroom', 's-rk-mainstage', 's-rk-festival', 's-rk-big-drop'],
    kicks: [
      { name: 'Festival Kick', groove: k('X...X...X...X...') },
      { name: 'Kick Roll Ending', groove: k('X...X...X...X.xx') },
    ],
    backbeats: [
      { name: 'Big Clap', groove: [[CLAP, '....X.......X...'], [SNARE, '....x.......x...']] },
      { name: 'Clap and Crash', groove: [[CLAP, '....X.......X...'], [CRASH, ['X...............', '................']]] },
      { name: 'Snare Push', groove: [[SNARE, '....X.......X.oo']] },
    ],
    hats: [
      { name: 'Offbeat Open Hats', groove: [[OH, '..X...X...X...X.']] },
      { name: 'Hats and Ride', groove: [[OH, '..x...x...x...x.'], [RIDE, 'x...x...x...x...']] },
      { name: 'Driving Hats', groove: [[CH, 'xmxmxmxmxmxmxmxm']] },
    ],
    percs: [
      { name: 'Tom Drive', groove: [[TOM_H, '..x.......x.....'], [TOM_M, '.....x.......x..'], [TOM_L, '...........x..x.']] },
      { name: 'Shaker Bed', groove: [[SHAKER, 'oxoxoxoxoxoxoxox'], [TAMB, '....x.......x...']] },
    ],
    bass: [
      { name: 'Sub Offbeat', src: '. . C2 . . . C2 . . . C2 . . . C2 .', gate: 0.5 },
      { name: 'Pumping Sub', src: '. C2 - - . C2 - - . C2 - - . C2 - -' },
      { name: 'Drop Bass Notes', src: 'C2 . . C2 . . C2 . . . C2 . . G1 . .', gate: 0.45 },
      { name: 'Riser Bass', src: 'C2 C2 C2 C2 C2 C2 C2 C2 C2 C2 C2 C2 C3 C3 C3 C3', gate: 0.4 },
      { name: 'Two-Bar Drop', src: 'C2 . . C2 . . C2 . . . C2 . . . . . | Ab1 . . Ab1 . . Bb1 . . . C2 . . . . .', gate: 0.45 },
    ],
    chords: [
      { name: 'Festival Stabs', src: '* . . * . . * . . . * . . * . .', voicing: V_STAB, sound: 'y-big-room-stab', gate: 0.4 },
      { name: 'Main Stage Chords', src: '* - - - - - - - * - - - * - - -', voicing: V_WIDE, sound: 'y-long-main-stage-stab' },
      { name: 'Saw Brass Hits', src: '* . . . * . . . * . * . * . . .', voicing: V_TRIAD, sound: 's-edm-saw-brass', gate: 0.4 },
      { name: 'Supersaw Bed', src: '* - - - - - - - - - - - * - - -', voicing: V_WIDE, sound: 's-edm-supersaw-pad' },
    ],
    arps: [
      { name: 'Festival Arp', src: 'C5 C5 G5 C5 C6 C5 G5 C5 C5 C5 G5 C5 C6 C5 E5 G5' },
      { name: 'Riser Arp', src: 'C4 E4 G4 C5 E5 G5 C6 G5 E5 C5 G4 E4 C4 E4 G4 C5' },
      { name: 'Octave Stabs', src: 'C4+C5 . . C4+C5 . . C4+C5 . . . G4+G5 . . E4+E5 . .' },
    ],
    leads: [
      { name: 'Drop Lead', src: 'C5 . . C5 . . G5 . . . F5 . E5 . D5 . | C5 . . C5 . . E5 . . . D5 . C5 . G4 .' },
      { name: 'Siren Lead', src: 'C5 - - - - - - - G5 - - - - - - - | A5 - - - G5 - - - E5 - - - D5 - - -' },
    ],
    bassSounds: ['y-pure-sub-bass', 's-edm-dark-bass', 'y-long-octave-sub-bass'],
    chordSounds: ['y-big-room-stab', 's-edm-saw-brass'],
    arpSounds: ['y-arp-saw', 's-edm-supersaw', 'y-gated-saw'],
    leadSounds: ['y-festival-lead', 'y-rave-hoover'],
  },
  {
    id: 'techno',
    bpm: 130,
    keys: [minor(9), minor(2), minor(4)],
    swing: 0.5,
    kits: ['s-kit-techno', 's-rk-peak-techno', 's-kit-melodic-techno', 's-rk-raw-techno'],
    kicks: [
      { name: 'Warehouse Kick', groove: k('X...x...x...x...') },
      { name: 'Rumble Kick', groove: [[KICK, 'X...x...x...x...'], [TOM_L, '..o...o...o...o.']] },
    ],
    backbeats: [
      { name: 'Clap', groove: [[CLAP, '....x.......x...']] },
      { name: 'Rim Shots', groove: [[RIM, '...x..x....x.x..']] },
      { name: 'Snare and Rim', groove: [[SNARE2, '....m.......m...'], [RIM, '..o.....o.....o.']] },
    ],
    hats: [
      { name: 'Driving Hats', groove: [[CH, 'xmxmxmxmxmxmxmxm'], [OH, '..x...x...x...x.']] },
      { name: 'Ride Drive', groove: [[RIDE, 'x.x.x.x.x.x.x.x.']] },
      { name: 'Off Hats', groove: [[OH, '..x...x...x...x.']] },
    ],
    percs: [
      { name: 'Metal Perc', groove: [[COWBELL, 'x..x..x..x..x...']] },
      { name: 'Hypnotic Toms', groove: [[TOM_M, '..x..x....x..x..'], [TOM_H, 'x.....x.........']] },
    ],
    bass: [
      { name: 'Rolling Bass', src: '. C2 C2 C2 . C2 C2 C2 . C2 C2 C2 . C2 C2 C2', gate: 0.5 },
      { name: 'Acid Line', src: 'C2 C2 C3 C2 Eb2 C2 C3 G2 C2 C2 C3 C2 G2 C2 Bb2 C3', gate: 0.5, sound: 'y-acid-bass' },
      { name: 'Off Pulse', src: '. . C2 . . . C2 . . . C2 . . . C2 .', gate: 0.3 },
      { name: 'Dark Drone', src: 'C2 - - - - - - - - - - - - - - -' },
      { name: 'Hypnotic Riff', src: 'C2 . . C2 . . G1 . C2 . . C2 . . Bb1 .', gate: 0.4 },
    ],
    chords: [
      { name: 'Dub Chords', src: '. . . * . . . . . . . * . . * .', voicing: V_NINTH, sound: 'y-dub-techno-chord', gate: 0.3 },
      { name: 'Detroit Stabs', src: '* . . * . . . . * . . * . . . .', voicing: V_SEVENTH, sound: 'y-detroit-chord', gate: 0.4 },
      { name: 'Dark Pad', src: '* - - - - - - - - - - - - - - -', voicing: V_LOW, sound: 'y-abyss-pad' },
      { name: 'Rave Stabs', src: '* . . . . . * . . . * . . . . .', voicing: V_STAB, sound: 'y-rave-stab', gate: 0.35 },
    ],
    arps: [
      { name: 'Hypnotic Sequence', src: 'C4 C4 G4 C4 Eb4 C4 G4 Bb4 C4 C4 G4 C4 Eb4 C4 F4 G4' },
      { name: 'Melodic Sequence', src: 'C4 G4 Eb5 G4 C4 G4 D5 G4 C4 G4 Eb5 G4 Bb3 F4 D5 F4' },
      { name: 'Pulse Notes', src: 'C4 . C4 . C5 . C4 . C4 . C4 . G4 . C4 .' },
    ],
    leads: [
      { name: 'Melodic Techno Lead', src: 'C5 - - - Eb5 - - - G5 - - - F5 - Eb5 - | D5 - - - - - - - C5 - - - - - - -' },
      { name: 'Rave Lead', src: 'C5 . C5 . C5 . Eb5 . . C5 . . G4 . . . | C5 . C5 . C5 . G5 . . F5 . . Eb5 . . .' },
    ],
    bassSounds: ['y-shadow-bass', 'y-acid-bass', 'y-midnight-reese'],
    chordSounds: ['y-dub-techno-chord', 'y-detroit-chord'],
    arpSounds: ['y-dark-hall-pulse-bass', 'y-synced-filter-arp', 'y-fm-sequence'],
    leadSounds: ['y-analog-pulse-lead', 'y-rave-hoover'],
  },
  {
    id: 'trance',
    bpm: 138,
    keys: [minor(9), minor(7), minor(2), minor(5)],
    swing: 0.5,
    kits: ['s-kit-trance', 's-rk-uplifting-trance', 's-rk-psy-trance', 's-rk-tech-trance'],
    kicks: [
      { name: 'Trance Kick', groove: k('X...x...x...x...') },
      { name: 'Kick Pickups', groove: k('X...x...x...x..x') },
    ],
    backbeats: [
      { name: 'Clap', groove: [[CLAP, '....X.......X...']] },
      { name: 'Clap and Snare', groove: [[CLAP, '....X.......X...'], [SNARE, '....x.......x...']] },
      { name: 'Snare Fill', groove: [[CLAP, '....X.......X...'], [SNARE, ['................', '............ommx']]] },
    ],
    hats: [
      { name: 'Offbeat Hats', groove: [[OH, '..X...X...X...X.'], [CH, 'x.o.x.o.x.o.x.o.']] },
      { name: 'Rolling Hats', groove: [[CH, 'xmmmxmmmxmmmxmmm'], [OH, '..x...x...x...x.']] },
      { name: 'Ride Lift', groove: [[RIDE, 'x.x.x.x.x.x.x.x.'], [OH, '..x...x...x...x.']] },
    ],
    percs: [
      { name: 'Shaker Gallop', groove: [[SHAKER, 'xoxxxoxxxoxxxoxx']] },
      { name: 'Tambourine Lift', groove: [[TAMB, '..x...x...x...x.']] },
    ],
    bass: [
      { name: 'Rolling Trance Bass', src: '. C2 C2 C2 . C2 C2 C2 . C2 C2 C2 . C2 C2 C2', gate: 0.55 },
      { name: 'Gallop Bass', src: '. C2 C2 . . C2 C2 . . C2 C2 . . C2 C2 .', gate: 0.55 },
      { name: 'Psy Bass', src: '. C2 C2 C2 . C2 C2 C2 . C2 C2 C2 . C2 C3 C2', gate: 0.35 },
      { name: 'Octave Roll', src: '. C2 C3 C2 . C2 C3 C2 . C2 C3 C2 . C2 C3 C2', gate: 0.45 },
      { name: 'Uplifting Bass', src: '. C2 C2 C2 . C2 C2 C2 . A1 A1 A1 . G1 G1 G1', gate: 0.5 },
    ],
    chords: [
      { name: 'Trance Gate', src: '* * . * * . * * . * * . * . * *', voicing: V_SEVENTH, sound: 'y-trance-gate', gate: 0.7 },
      { name: 'Supersaw Chords', src: '* - - - - - - - * - - - - - - -', voicing: V_WIDE, sound: 's-edm-supersaw' },
      { name: 'Trance Stabs', src: '* . . * . . * . . * . . * . * .', voicing: V_STAB, sound: 'y-trance-stab', gate: 0.4 },
      { name: 'Uplifting Pad', src: '* - - - - - - - - - - - - - * -', voicing: V_WIDE, sound: 'y-supersaw-horizon' },
    ],
    arps: [
      { name: 'Uplifting Arp', src: 'C5 G4 E5 G4 C5 G4 E5 G4 C5 A4 E5 A4 C5 B4 D5 B4' },
      { name: 'Classic Trance Arp', src: 'C4 C5 G4 C5 E5 C5 G4 C5 C4 C5 G4 C5 E5 C5 B4 C5' },
      { name: 'Psy Arp', src: 'C4 C4 G4 C4 C5 C4 G4 C4 C4 C4 G4 C4 Bb4 C4 G4 C4' },
    ],
    leads: [
      { name: 'Euphoric Lead', src: 'C5 - - E5 - - G5 - A5 - - G5 - - E5 - | D5 - - E5 - - C5 - - - - - - - - -' },
      { name: 'Anthem Pluck Lead', src: 'E5 . E5 . G5 . E5 . D5 . C5 . D5 . E5 . | C5 . C5 . E5 . C5 . B4 . G4 . A4 . B4 .' },
    ],
    bassSounds: ['y-sequence-bass', 'y-analog-mono-bass', 'y-dark-hall-pulse-bass'],
    chordSounds: ['y-trance-gate', 's-edm-supersaw'],
    arpSounds: ['y-trance-pluck', 'y-arp-saw', 'y-digital-sequence'],
    leadSounds: ['y-euphoria-lead', 'y-neon-supersaw'],
  },
  {
    id: 'hardstyle',
    bpm: 150,
    keys: [minor(11), minor(4), minor(1)],
    swing: 0.5,
    kits: ['s-kit-hardstyle', 's-rk-rawstyle', 's-rk-euphoric', 's-rk-hard-dance'],
    kicks: [
      { name: 'Hard Kick', groove: k('X...X...X...X...') },
      { name: 'Kick Stutter', groove: k('X...X...X...X.X.') },
    ],
    backbeats: [
      { name: 'Clap', groove: [[CLAP, '....X.......X...']] },
      { name: 'Clap and Snare', groove: [[CLAP, '....X.......X...'], [SNARE, '....x.......x...']] },
      { name: 'Snare Roll Ending', groove: [[CLAP, '....X.......X...'], [SNARE, '............mmxx']] },
    ],
    hats: [
      { name: 'Offbeat Hats', groove: [[OH, '..X...X...X...X.']] },
      { name: 'Ride Hits', groove: [[RIDE, '..x...x...x...x.'], [CH, 'o.o.o.o.o.o.o.o.']] },
      { name: 'Sixteenths', groove: [[CH, 'xmxmxmxmxmxmxmxm']] },
    ],
    percs: [
      { name: 'Tom Hits', groove: [[TOM_L, '..x.......x.....'], [TOM_M, '......x.......x.']] },
      { name: 'Crash Bar', groove: [[CRASH, 'X...............']] },
    ],
    bass: [
      { name: 'Offbeat Sub', src: '. . C2 . . . C2 . . . C2 . . . C2 .', gate: 0.6 },
      { name: 'Rolling Sub', src: '. C2 C2 C2 . C2 C2 C2 . C2 C2 C2 . C2 C2 C2', gate: 0.45 },
      { name: 'Reverse Bass', src: '. . C2 - . . C2 - . . C2 - . . C2 -' },
      { name: 'Melodic Sub', src: '. . C2 . . . C2 . . . A1 . . . G1 .', gate: 0.6 },
      { name: 'Raw Pattern', src: '. . C2! C2 . . C2! C2 . . C2! C2 . . G1 G1', gate: 0.4 },
    ],
    chords: [
      { name: 'Euphoric Chords', src: '* - - - - - * - * - - - * - - -', voicing: V_WIDE, sound: 'y-supersaw-strings' },
      { name: 'Hard Stabs', src: '* . . * . . * . . . * . . * . .', voicing: V_STAB, sound: 'y-major-7-long-hardcore-stab', gate: 0.35 },
      { name: 'Gated Supersaws', src: '* . * * . * * . * * . * * . * .', voicing: V_SEVENTH, sound: 's-edm-supersaw', gate: 0.6 },
      { name: 'Epic Strings', src: '* - - - - - - - * - - - - - - -', voicing: V_OPEN, sound: 'y-cinematic-synth-strings' },
    ],
    arps: [
      { name: 'Screech Arp', src: 'C5 C5 C6 C5 G5 C5 C6 C5 C5 C5 C6 C5 Bb5 C5 G5 C5' },
      { name: 'Euphoric Arp', src: 'C5 E5 G5 C6 G5 E5 C5 E5 A4 C5 E5 A5 B4 D5 G5 B5' },
      { name: 'Melody Plucks', src: 'C5 . E5 . G5 . C6 . B5 . G5 . E5 . D5 .' },
    ],
    leads: [
      { name: 'Euphoric Lead', src: 'C5 - - - D5 - E5 - - - G5 - - - E5 - | D5 - - - C5 - - - B4 - - - C5 - - -' },
      { name: 'Raw Screech Hook', src: 'C5 . . C5 . . Eb5 . . C5 . . G4 . . . | C5 . . C5 . . F5 . . Eb5 . . D5 . . .' },
    ],
    bassSounds: ['y-pure-sub-bass', 'y-distorted-808', 'y-shadow-bass'],
    chordSounds: ['y-supersaw-strings', 's-edm-supersaw'],
    arpSounds: ['y-arp-saw', 'y-gated-saw', 'y-crystal-lead'],
    leadSounds: ['y-festival-lead', 'y-power-fifth-lead'],
  },
  {
    id: 'future-bass',
    bpm: 150,
    keys: [major(2), major(7), minor(11), major(9)],
    swing: 0.5,
    kits: ['s-kit-future-bass', 's-rk-kawaii', 's-rk-chill-future', 's-rk-color-bass'],
    kicks: [
      { name: 'Half-Time Kick', groove: k('X.........x.....') },
      { name: 'Bouncy Kick', groove: k('X......x..x.....') },
    ],
    backbeats: [
      { name: 'Snare on Three', groove: [[SNARE, '........X.......'], [CLAP, '........x.......']] },
      { name: 'Snare and Ghosts', groove: [[SNARE, '........X.....o.']] },
      { name: 'Clap Flam', groove: [[CLAP, '.......oX.......']] },
    ],
    hats: [
      { name: 'Trap Hats', groove: [[CH, 'x.x.x.x.x.x.x.xx']] },
      { name: 'Triplet Rolls', groove: [[CH, ['x.x.x.x.x.x.x.x.', 'x.x.x.x.xxxxx.x.']]] },
      { name: 'Open Hats', groove: [[CH, 'x.m.x.m.x.m.x.m.'], [OH, '......x.......x.']] },
    ],
    percs: [
      { name: 'Snaps', groove: [[RIM, '...x......x....x']] },
      { name: 'Shaker Air', groove: [[SHAKER, 'oxoxoxoxoxoxoxox']] },
    ],
    bass: [
      { name: 'Future Bass Chops', src: 'C2 - - - - - . C2 - - . . C2 - - .' },
      { name: 'Sub Hits', src: 'C2 - - - - - - - - - C2 - - - - -' },
      { name: 'Sliding Sub', src: 'C2 - - - - - . . G1 - - - A1 - - -' },
      { name: 'Wobble Notes', src: 'C2 . C2 . . C2 . . C2 . . . A1 . G1 .', gate: 0.5, sound: 'y-wobble-monster' },
      { name: 'Two-Bar Sub', src: 'C2 - - - - - - - - - . . C2 - - - | A1 - - - - - - - G1 - - - - - - -' },
    ],
    chords: [
      { name: 'Future Bass Swells', src: '* - - - . . * - . * - - . . * -', voicing: V_WIDE, sound: 'y-future-bass-chord' },
      { name: 'Choppy Chords', src: '* . * . . * . * . . * . * . . *', voicing: V_NINTH, sound: 'y-glossy-deep-future-chord', gate: 0.45 },
      { name: 'Sidechain Chords', src: '. * - - . * - - . * - - . * - -', voicing: V_SEVENTH, sound: 'y-sidechain-glow-pad' },
      { name: 'Kawaii Keys', src: '* . . * . . * . . . * . . * . .', voicing: V_SEVENTH, sound: 'y-snowfall-celesta', gate: 0.6 },
    ],
    arps: [
      { name: 'Sparkle Arp', src: 'C5 E5 G5 B5 C6 B5 G5 E5 C5 E5 G5 B5 D6 B5 G5 E5' },
      { name: 'Bell Melody', src: 'E5 . G5 . B5 . G5 . E5 . D5 . C5 . D5 .' },
      { name: 'Triplet Plucks', src: 'C5 G5 E5 C5 G5 E5 C5 G5 E5 C5 G5 E5' },
    ],
    leads: [
      { name: 'Vocal Chop Melody', src: 'E5 . . E5 . D5 . C5 . . D5 . E5 . G5 . | E5 . . D5 . C5 . . A4 . . . C5 - - -' },
      { name: 'Saw Lead', src: 'G5 - - - E5 - - - D5 - - - C5 - D5 - | E5 - - - - - - - - - - - - - - -' },
    ],
    bassSounds: ['y-pure-sub-bass', 'y-long-808', 's-edm-808'],
    chordSounds: ['y-future-bass-chord', 'y-glossy-deep-future-chord'],
    arpSounds: ['y-future-pluck', 'y-glass-drop-pluck', 'y-bell-pluck'],
    leadSounds: ['y-vocal-chop-pluck', 'y-neon-supersaw'],
  },
  {
    id: 'dubstep',
    bpm: 140,
    keys: [minor(4), minor(5), minor(2)],
    swing: 0.5,
    kits: ['s-kit-dubstep', 's-kit-riddim', 's-rk-brostep', 's-rk-melodic-dubstep'],
    kicks: [
      { name: 'Half-Time Kick', groove: k('X.........x.....') },
      { name: 'Double Kick', groove: k('X.x.......x..x..') },
    ],
    backbeats: [
      { name: 'Heavy Snare', groove: [[SNARE, '........X.......'], [CLAP, '........X.......']] },
      { name: 'Snare and Ghost', groove: [[SNARE, '........X.....o.']] },
      { name: 'Snare Rush', groove: [[SNARE, ['........X.......', '........X...x.xx']]] },
    ],
    hats: [
      { name: 'Eighth Hats', groove: [[CH, 'x.x.x.x.x.x.x.x.']] },
      { name: 'Shuffled Hats', groove: [[CH, 'x..x..x.x..x..x.'], [OH, '......x.........']] },
      { name: 'Ride Bell', groove: [[RIDE, 'x...x...x...x...']] },
    ],
    percs: [
      { name: 'Metal Hits', groove: [[COWBELL, '..x.......x.....']] },
      { name: 'Tom Fill', groove: [[TOM_H, '............x...'], [TOM_M, '.............x..'], [TOM_L, '..............x.']] },
    ],
    bass: [
      { name: 'Wobble Bass', src: 'C2 - - - - - - - C2 - - - - - - -', sound: 'y-wobble-monster' },
      { name: 'Growl Hits', src: 'C2 . . C2 . . . . . . C2 . C2 . . .', gate: 0.5, sound: 'y-growl-bass' },
      { name: 'Riddim Bass', src: 'C2 . C2 . C2 . . . C2 . C2 . C2 . . .', gate: 0.6, sound: 'y-growl-bass' },
      { name: 'Sub Line', src: 'C2 - - - - - - - - - - - G1 - - -' },
      { name: 'Two-Bar Drop', src: 'C2 - - . C2 . . . C2 - . . C2 . C2 . | Eb2 - - . Eb2 . . . D2 - . . C2 . . .', gate: 0.8, sound: 'y-wobble-monster' },
    ],
    chords: [
      { name: 'Melodic Dubstep Chords', src: '* - - - - - - - * - - - * - - -', voicing: V_OPEN, sound: 'y-supersaw-strings' },
      { name: 'Dark Stabs', src: '* . . . . . . . . . * . . . . .', voicing: V_LOW, sound: 'y-minor-chord-stab', gate: 0.4 },
      { name: 'Dark Pad', src: '* - - - - - - - - - - - - - - -', voicing: V_OPEN, sound: 'y-dark-synth-strings' },
      { name: 'Piano Breakdown', src: '* - - - * - - - * - - - * - * -', voicing: V_OPEN, sound: 's-pro-grand' },
    ],
    arps: [
      { name: 'Dark Arp', src: 'C4 Eb4 G4 C5 G4 Eb4 C4 Eb4 G4 C5 Eb5 C5 G4 Eb4 C4 G3' },
      { name: 'Melodic Plucks', src: 'C5 . G4 . Eb5 . G4 . D5 . G4 . Bb4 . G4 .' },
      { name: 'FM Bells', src: 'G5 . . Eb5 . . C5 . G5 . . F5 . . D5 .' },
    ],
    leads: [
      { name: 'Screech Lead', src: 'C5 - - - . . C5 . Eb5 - - - D5 - C5 - | Bb4 - - - . . G4 . C5 - - - - - - -' },
      { name: 'Melodic Lead', src: 'G4 - C5 - Eb5 - - - D5 - C5 - Bb4 - - - | C5 - - - - - - - G4 - - - - - - -' },
    ],
    bassSounds: ['y-wobble-monster', 'y-growl-bass', 'y-pure-sub-bass'],
    chordSounds: ['y-supersaw-strings', 'y-dark-synth-strings'],
    arpSounds: ['y-dark-snappy-data-arp', 'y-velvet-deep-pluck', 'y-fm-sequence'],
    leadSounds: ['y-acid-line-lead', 'y-crystal-lead'],
  },
  {
    id: 'trap',
    bpm: 140,
    keys: [minor(1), minor(6), minor(8), minor(3)],
    swing: 0.5,
    kits: ['s-kit-trap', 's-kit-trap-modern', 's-rk-dark-trap', 's-rk-festival-trap'],
    kicks: [
      { name: 'Trap Kick', groove: k('X......x..x.....') },
      { name: 'Bouncing Kick', groove: k('X.....x...x.x...') },
    ],
    backbeats: [
      { name: 'Clap on Three', groove: [[CLAP, '........X.......'], [SNARE, '........x.......']] },
      { name: 'Snare and Ghost', groove: [[SNARE, '........X......o']] },
      { name: 'Clap Rush', groove: [[CLAP, ['........X.......', '........X.....xx']]] },
    ],
    hats: [
      { name: 'Hat Rolls', groove: [[CH, ['x.x.x.x.x.x.xxxx', 'x.x.x.x.xxx.x.x.']]] },
      { name: 'Triplet Hats', groove: [[CH, 'xxx.xxx.xxx.xxx.']] },
      { name: 'Eighth Hats', groove: [[CH, 'x.x.x.x.x.x.x.x.'], [OH, '..............x.']] },
    ],
    percs: [
      { name: 'Rim Clicks', groove: [[RIM, '...x.....x...x..']] },
      { name: 'Percussion Bounce', groove: [[CONGA_H, '..x....x..x.....'], [CLAVES, '.....x.......x..']] },
    ],
    bass: [
      { name: '808 Pattern', src: 'C2 - - - - - - C2 - - C2 - - - - -' },
      { name: '808 Slides', src: 'C2 - - - - - - . G1 - - - A1 - - -' },
      { name: 'Bouncing 808', src: 'C2 - - - - - C2 - - - C2 - C2 - - -' },
      { name: '808 Rolls', src: 'C2 - - - - - - - C2 C2 - - C3 - - -' },
      { name: 'Two-Bar 808', src: 'C2 - - - - - - C2 - - C2 - - - - - | Ab1 - - - - - - Ab1 - - Bb1 - - - - -' },
    ],
    chords: [
      { name: 'Dark Keys', src: '* - - - - - - - * - - - - - * -', voicing: V_OPEN, sound: 's-edm-synth-keys' },
      { name: 'Bell Chords', src: '* . . * . . * . . . * . . . . .', voicing: V_TRIAD, sound: 'y-silver-bells', gate: 0.6 },
      { name: 'Choir Pad', src: '* - - - - - - - - - - - - - - -', voicing: V_TRIAD, sound: 'y-angel-choir-pad' },
      { name: 'Piano Chords', src: '* - - - - - * - - - - - * - - -', voicing: V_SEVENTH, sound: 's-pro-grand' },
    ],
    arps: [
      { name: 'Bell Melody', src: 'C5 . Eb5 . G5 . Eb5 . C5 . Bb4 . G4 . Bb4 .' },
      { name: 'Flute Riff', src: 'G4 . C5 . Eb5 - . D5 . C5 . . G4 . . .' },
      { name: 'Plucked Triplets', src: 'C5 G4 Eb4 C5 G4 Eb4 C5 G4 Eb4 Bb4 G4 Eb4' },
    ],
    leads: [
      { name: 'Dark Lead', src: 'C5 - - - Eb5 - - - D5 - C5 - Bb4 - - - | G4 - - - - - - - . . . . . . . .' },
      { name: 'Hook Melody', src: 'G5 . G5 . F5 . Eb5 . . . D5 . C5 . . . | Eb5 . Eb5 . D5 . C5 . . . Bb4 . C5 . . .' },
    ],
    bassSounds: ['s-edm-808', 's-edm-808-glide', 'y-distorted-808'],
    chordSounds: ['s-edm-synth-keys', 'y-angel-choir-pad'],
    arpSounds: ['y-silver-bells', 's-flute', 'y-thumb-piano-pluck'],
    leadSounds: ['y-velvet-square', 's-lead-vox'],
  },
  {
    id: 'drum-and-bass',
    bpm: 174,
    keys: [minor(2), minor(7), minor(9), minor(0)],
    swing: 0.5,
    kits: ['s-kit-dnb', 's-rk-liquid', 's-rk-neurofunk', 's-rk-jungle'],
    kicks: [
      { name: 'Two-Step Kick', groove: k('X.........X.....') },
      { name: 'Rolling Kick', groove: k('X.........X..x..') },
    ],
    backbeats: [
      { name: 'Two-Step Snare', groove: [[SNARE, '....X.......X...']] },
      { name: 'Ghost Snares', groove: [[SNARE, '....X..o.o..X..o']] },
      { name: 'Jungle Snares', groove: [[SNARE, '....X..o...oX.o.'], [SNARE2, '.......o........']] },
    ],
    hats: [
      { name: 'Eighth Hats', groove: [[CH, 'x.x.x.x.x.x.x.x.']] },
      { name: 'Shuffle Hats', groove: [[CH, 'x.mxx.mxx.mxx.mx'], [OH, '..............x.']] },
      { name: 'Ride Roll', groove: [[RIDE, 'x.x.x.x.x.x.x.x.'], [CH, '.o.o.o.o.o.o.o.o']] },
    ],
    percs: [
      { name: 'Shaker Drive', groove: [[SHAKER, 'xoxoxoxoxoxoxoxo']] },
      { name: 'Bongo Breaks', groove: [[BONGO_H, '..x...x...x..x..'], [BONGO_L, '.....x.......x..']] },
    ],
    bass: [
      { name: 'Reese Bass', src: 'C2 - - - - - - - - - C2 - - - C2 -', sound: 'y-midnight-reese' },
      { name: 'Rolling Bass', src: 'C2 . . C2 . . C2 . . . C2 . . C2 . .', gate: 0.6 },
      { name: 'Liquid Sub', src: 'C2 - - - - - - - A1 - - - G1 - A1 -' },
      { name: 'Neuro Stabs', src: 'C2 . . . . . C2 C2 . . C2 . . . C2 .', gate: 0.4, sound: 'y-growl-bass' },
      { name: 'Two-Bar Roller', src: 'C2 - - - - - . . . . C2 - - . . . | A1 - - - - - . . . . G1 - - . . .' },
    ],
    chords: [
      { name: 'Liquid Pads', src: '* - - - - - - - - - - - - - - -', voicing: V_NINTH, sound: 'y-warm-analog-pad' },
      { name: 'Rhodes Chords', src: '* - - - . . * - - - . . * - - -', voicing: V_NINTH, sound: 's-ep-tine' },
      { name: 'Dark Stabs', src: '* . . . . . . . . . * . . . . .', voicing: V_LOW, sound: 'y-minor-chord-stab', gate: 0.35 },
      { name: 'String Swells', src: '* - - - - - - - - - - - - - - -', voicing: V_SUS, sound: 'y-slow-synth-strings' },
    ],
    arps: [
      { name: 'Liquid Arp', src: 'C5 E5 G5 B5 G5 E5 C5 E5 A4 C5 E5 G5 E5 C5 A4 C5' },
      { name: 'Rolling Plucks', src: 'C4 . G4 . C5 . G4 . E4 . B4 . E5 . B4 .' },
      { name: 'Neuro Sequence', src: 'C3 C3 . C4 . C3 Eb3 . C3 . C4 . G3 . Bb3 .' },
    ],
    leads: [
      { name: 'Liquid Lead', src: 'E5 - - - D5 - C5 - - - G4 - - - A4 - | C5 - - - - - - - . . . . . . . .' },
      { name: 'Jump-Up Hook', src: 'C5 . C5 . . Eb5 . . C5 . . G4 . . Bb4 . | C5 . C5 . . F5 . . Eb5 . . D5 . . C5 .' },
    ],
    bassSounds: ['y-midnight-reese', 'y-pure-sub-bass', 'y-shadow-bass'],
    chordSounds: ['y-warm-analog-pad', 's-ep-tine'],
    arpSounds: ['y-glass-drop-pluck', 'y-synth-harp-pluck', 'y-dark-snappy-data-arp'],
    leadSounds: ['y-silk-sine-lead', 'y-acid-line-lead'],
  },
];

// ---- Making the loops -----------------------------------------------------------------------------------------

function feelOf(g: GenreDef, loose: boolean): Feel {
  return { ...STRAIGHT, swing: g.swing, swingGrid: 16, humanize: loose ? 6 : 0, velocityJitter: loose ? 5 : 0 };
}

function barsOf(groove: Groove): number {
  return Math.max(1, ...groove.map(([, b]) => (typeof b === 'string' ? 1 : b.length)));
}

function linesBars(src: string): number {
  return Math.max(1, src.split('|').length);
}

const strip = (notes: { pitch: number; start: number; length: number; velocity: number }[]): LoopNote[] =>
  notes.map(({ pitch, start, length, velocity }) => ({ pitch, start, length, velocity })).sort((a, b) => a.start - b.start || a.pitch - b.pitch);

function drums(id: string, g: GenreDef, groove: Groove, bars: number, loose = true): LoopNote[] {
  return strip(drumNotes(groove, { barT: BAR, beatT: BEAT, bars, feel: feelOf(g, loose), rnd: seeded(id) }));
}

function line(id: string, g: GenreDef, l: Line, bars: number, loose = false): LoopNote[] {
  return strip(lineNotes(l.src, { barT: BAR, beatT: BEAT, bars, feel: feelOf(g, loose), rnd: seeded(id), gate: l.gate }, l.voicing));
}

/** Two-bar loops are the shortest that still breathe; a pattern of one bar plays twice. */
const MIN_BARS = 2;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

function genreLoops(g: GenreDef, gi: number): Loop[] {
  const out: Loop[] = [];
  const G = GENRE_NAMES[g.id];
  let n = 0;
  const keyAt = () => g.keys[n++ % g.keys.length]!;
  const push = (type: LoopType, name: string, part: PartId, follow: Follow, sound: string, bars: number, notes: LoopNote[], tags: string[]) => {
    out.push({ id: `loop-${g.id}-${slug(name)}`, name: `${G} ${name}`, type, genre: g.id, bpm: g.bpm, key: keyAt(), bars, part, follow, sound, tags, notes });
  };
  const kit = (i: number) => g.kits[i % g.kits.length]!;

  // Full drums: each hat pattern with two kick/backbeat pairings, the last three with a percussion layer.
  const combos: [number, number, number, number | null][] = [
    [0, 0, 0, null],
    [0, 1, 1, null],
    [1, 2, 2, null],
    [1, 0, 1, 0],
    [0, 2, 0, 1],
    [1, 1, 2, 0],
  ];
  combos.forEach(([ki, bi, hi, pi], c) => {
    const kick = g.kicks[ki % g.kicks.length]!;
    const back = g.backbeats[bi % g.backbeats.length]!;
    const hats = g.hats[hi % g.hats.length]!;
    const perc = pi === null ? null : g.percs[pi % g.percs.length]!;
    const groove: Groove = [...kick.groove, ...back.groove, ...hats.groove, ...(perc?.groove ?? [])];
    const bars = Math.max(MIN_BARS, barsOf(groove));
    const name = `Beat ${c + 1} · ${hats.name}${perc ? ` and ${perc.name}` : ''}`;
    // The last full beat of each kind of music has a crash on its first bar, as a drop does.
    const withCrash: Groove = c === 5 ? [...groove, [CRASH, Array.from({ length: bars }, (_, b) => (b === 0 ? 'X...............' : '................'))]] : groove;
    push('drums', name, 'rhythm1', 'fixed', kit(c), bars, drums(`${g.id}-d${c}`, g, withCrash, bars), ['full', 'drums', kick.name.toLowerCase(), hats.name.toLowerCase()]);
  });
  // Kicks alone.
  g.kicks.forEach((kk, i) => push('kick', `Kick · ${kk.name}`, 'rhythm1', 'fixed', kit(i), MIN_BARS, drums(`${g.id}-k${i}`, g, kk.groove, MIN_BARS), ['kick', 'drums']));
  // Tops: the backbeat and hats with no kick.
  g.hats.forEach((h, i) => {
    const back = g.backbeats[(i + 1) % g.backbeats.length]!;
    const groove: Groove = [...back.groove, ...h.groove];
    const bars = Math.max(MIN_BARS, barsOf(groove));
    push('top', `Tops · ${back.name} and ${h.name}`, 'rhythm2', 'fixed', kit(i + 1), bars, drums(`${g.id}-t${i}`, g, groove, bars), ['tops', 'no kick', 'hats']);
  });
  // Percussion.
  g.percs.forEach((p, i) => {
    const bars = Math.max(MIN_BARS, barsOf(p.groove));
    push('percussion', `Percussion · ${p.name}`, 'rhythm2', 'fixed', kit(i + 2), bars, drums(`${g.id}-p${i}`, g, p.groove, bars), ['percussion']);
  });
  // Bass.
  g.bass.forEach((b, i) => {
    const bars = Math.max(MIN_BARS, linesBars(b.src));
    push('bass', `Bass · ${b.name}`, 'bass', 'bass', b.sound ?? g.bassSounds[i % g.bassSounds.length]!, bars, line(`${g.id}-b${i}`, g, b, bars), ['bass']);
  });
  // Chords and pads.
  g.chords.forEach((c, i) => {
    const bars = Math.max(MIN_BARS, linesBars(c.src));
    const long = /^\* -( -){6,}/.test(c.src);
    push('chords', `Chords · ${c.name}`, long ? 'pad' : 'chord1', 'chord', c.sound ?? g.chordSounds[i % g.chordSounds.length]!, bars, line(`${g.id}-c${i}`, g, c, bars), [
      'chords',
      long ? 'pad' : 'stabs',
    ]);
  });
  // Arps.
  g.arps.forEach((a, i) => {
    const bars = Math.max(MIN_BARS, linesBars(a.src));
    push('arp', `Arp · ${a.name}`, 'phrase1', 'melody', a.sound ?? g.arpSounds[i % g.arpSounds.length]!, bars, line(`${g.id}-a${i}`, g, { ...a, gate: a.gate ?? 0.6 }, bars), ['arp', 'melodic']);
  });
  // Leads and hooks.
  g.leads.forEach((l, i) => {
    const bars = Math.max(MIN_BARS, linesBars(l.src));
    push('synth', `Lead · ${l.name}`, 'phrase2', 'melody', l.sound ?? g.leadSounds[i % g.leadSounds.length]!, bars, line(`${g.id}-l${i}`, g, l, bars, true), ['lead', 'hook', 'melodic']);
  });
  void gi;
  return out;
}

let all: Loop[] | null = null;

/** Every loop of the library (made the first time it is asked for). */
export function allLoops(): Loop[] {
  if (!all) all = GENRE_DEFS.flatMap((g, i) => genreLoops(g, i));
  return all;
}

export function loopById(id: string): Loop | undefined {
  return allLoops().find((l) => l.id === id);
}

/** The ticks a loop lasts. */
export function loopTicks(l: Pick<Loop, 'bars'>): number {
  return l.bars * BAR;
}

const NOTE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/** "A minor", "F# major". */
export function keyName(k: LoopKey): string {
  return `${NOTE[((k.root % 12) + 12) % 12]} ${k.minor ? 'minor' : 'major'}`;
}

/** Short form for tight spaces: "Am", "F#". */
export function keyShort(k: LoopKey): string {
  return `${NOTE[((k.root % 12) + 12) % 12]}${k.minor ? 'm' : ''}`;
}

/** Four bars of chords in `key`: i–VI–III–VII in a minor key, I–V–vi–IV in a major one. */
export function progression(key: LoopKey): Chord[] {
  const r = (n: number) => (((key.root + n) % 12) + 12) % 12;
  return key.minor
    ? [
        { root: r(0), type: 'min' },
        { root: r(8), type: 'maj' },
        { root: r(3), type: 'maj' },
        { root: r(10), type: 'maj' },
      ]
    : [
        { root: r(0), type: 'maj' },
        { root: r(7), type: 'maj' },
        { root: r(9), type: 'min' },
        { root: r(5), type: 'maj' },
      ];
}
