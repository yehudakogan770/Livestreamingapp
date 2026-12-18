// The kinds of beat "Describe a beat" knows: the EDM styles people ask for by
// name (big room, progressive house, future bass, dubstep, trance, hardstyle,
// tech house, deep house, melodic techno, afro house, techno), written for the
// arranger (arranger.ts) the way the starter styles are (genres.ts), with
// sounds from Lumora Synth's presets (y-…) and the EDM drum kits; plus every
// starter style (pop, trap, drum & bass, reggaeton, …) under the names people
// use for it. Every part is written over CMaj7, as Yamaha writes its styles.
//
// Drum steps: X accent, x normal, m medium, o ghost, g soft ghost, . rest.

import type { PartId } from '../model';
import type { GenreDef, Levels } from './arranger';
import type { Groove } from '../theory/notation';
import { GENRE_DEFS } from './genres';

const K = 36;
const RIM = 37;
const SN = 38;
const CLAP = 39;
const HH = 42;
const OH = 46;
const CR = 49;
const RD = 51;
const TB = 54;
const CGH = 63;
const CGL = 64;
const TBH = 65;
const SHK = 82;
const CAB = 69;
const BGH = 60;
const BGL = 61;

/** Voicings over CMaj7 (MIDI pitches, low to high). */
const STAB = [55, 60, 64, 67];
const WIDE = [48, 55, 60, 64, 67, 71];
const HI = [60, 64, 67, 71];
const ARP = [64, 67, 71, 72];
const ROOTLESS = [52, 55, 59, 62];
const PAD = [55, 60, 64, 71];

/** A beat the describer can make: a GenreDef and the words that ask for it. */
export interface BeatProfile {
  def: GenreDef;
  /** Words and phrases that name it (lower case), the most telling first. */
  words: readonly string[];
  /** Slowest and fastest tempo it is played at. */
  range: readonly [number, number];
  /** Whether its groove is already half-time (snare on 3). */
  halfTime: boolean;
  /** The starter style whose measured mix it uses (starterMix.ts). */
  mixOf: string;
  /** The usual key: root (0 = C) and whether minor. */
  key: readonly [root: number, minor: boolean];
  /** How hard it usually hits (1–5). */
  energy: number;
}

/** A four-on-the-floor kit from Main A (sparse) to Main D (full). */
function fourFloor(o: { clap?: number; hat?: number; rim?: boolean; ride?: boolean } = {}): Levels<Groove> {
  const clap = o.clap ?? CLAP;
  return [
    [
      [K, 'X...X...X...X...'],
      [clap, '....x.......x...'],
      [OH, '..m...m...m...m.'],
    ],
    [
      [K, 'X...X...X...X...'],
      [clap, '....x.......x...'],
      [OH, '..x...x...x...x.'],
      [HH, 'o.o.o.o.o.o.o.o.'],
      ...(o.rim ? ([[RIM, '...o..o....o..o.']] as Groove) : []),
    ],
    [
      [K, 'X...X...X...X...'],
      [clap, '....X.......X...'],
      [SN, '....m.......m...'],
      [OH, '..x...x...x...x.'],
      [HH, 'x.oox.oox.oox.oo'],
      ...(o.rim ? ([[RIM, '...o..o....o..o.']] as Groove) : []),
    ],
    [
      [K, 'X...X...X...X...'],
      [clap, '....X.......X...'],
      [SN, ['....x.......x...', '....x.......x.oo']],
      [OH, '..x...x...x...x.'],
      [HH, 'xoxoxoxoxoxoxoxo'],
      ...(o.ride ? ([[RD, 'x...x...x...x...']] as Groove) : []),
      ...(o.rim ? ([[RIM, '...o..o....o..o.']] as Groove) : []),
    ],
  ];
}

/** A half-time kit (snare or clap on beat 3), as future bass, dubstep and half-time drops play. */
export function halfTimeDrums(clap = CLAP): Levels<Groove> {
  return [
    [
      [K, 'X.........X.....'],
      [clap, '........X.......'],
      [HH, 'x.x.x.x.x.x.x.x.'],
    ],
    [
      [K, ['X.........X.....', 'X.....x...X.....']],
      [clap, '........X.......'],
      [SN, '........m.......'],
      [HH, ['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.xxx.x.']],
    ],
    [
      [K, ['X.........X.....', 'X.....x...X..x..']],
      [clap, '........X.......'],
      [SN, ['........m.....o.', '........m..o..o.']],
      [HH, ['xoxoxoxoxoxoxoxo', 'x.x.x.x.x.xxxxx.']],
      [OH, ['..............x.', '................']],
    ],
    [
      [K, ['X.........X.....', 'X.....x...X..x.x']],
      [clap, '........X.......'],
      [SN, ['........X.....o.', '....o...X..o..oo']],
      [HH, ['xoxoxoxoxoxoxoxo', 'x.x.x.x.x.xxxxxx']],
      [OH, ['......x.......x.', '......x.........']],
      [RD, 'x...x...x...x...'],
    ],
  ];
}

const SHAKERS: Levels<Groove> = [
  [[SHK, 'o.o.o.o.o.o.o.o.']],
  [
    [SHK, 'mooomooomooomooo'],
    [TB, '....x.......x...'],
  ],
  undefined,
  [
    [SHK, 'mooomooomooomooo'],
    [TB, '..x...x...x...x.'],
  ],
];

type Sounds = Record<PartId, string>;
const sounds = (s: Omit<Sounds, 'rhythm2'> & { rhythm2?: string }): Sounds => ({ rhythm2: 's-kit-standard', ...s });

const EDM: Omit<
  GenreDef,
  'id' | 'name' | 'tempo' | 'sounds' | 'about' | 'drums' | 'perc' | 'bass' | 'chord1' | 'chord2' | 'pad' | 'phrase1' | 'phrase2' | 'voicings'
> = {
  group: 'Dance & EDM',
  beatsPerBar: 4,
  beatUnit: 4,
  fills: 'edm',
  humanize: 2,
};

const BIG_ROOM: GenreDef = {
  ...EDM,
  id: 'd-big-room',
  name: 'Big Room',
  tempo: 128,
  about: 'Festival big room: a pounding four-on-the-floor kick, off-beat rumble bass, huge stabs and a lead made for the drop.',
  sounds: sounds({
    rhythm1: 's-kit-bigroom',
    bass: 'y-pure-sub-bass',
    chord1: 'y-big-room-stab',
    chord2: 'y-future-pluck',
    pad: 'y-supersaw-horizon',
    phrase1: 'y-festival-lead',
    phrase2: 'y-arena-brass',
  }),
  drums: fourFloor({ ride: true }),
  perc: SHAKERS,
  bass: [
    '. . C2 . . . C2 . . . C2 . . . C2 .',
    '. . C2 . . . C2 . . . C2 . . . C2 C2_',
    '. . C2 C3_ . . C2 . . . C2 C3_ . . C2 . | . . C2 C3_ . . C2 . . . G1 . . . A1 .',
    '. . C2 C3_ . . C2 C3_ . . C2 C3_ . . C2 G1 | . . C2 C3_ . . C2 C3_ . . G1 . . A1 B1 .',
  ],
  chord1: ['* - - - | - - - -', '* . . * . . * . | . . * . . * . .', '* . . * . . * . | . . * . * . * .', '*! . . * . . *! . | . . * . *! . * *'],
  chord2: [null, '0 . 1 . 2 . 3 . 2 . 1 . 3 . 2 .', '0 2 1 3 2 1 3 2 0 2 1 3 2 1 3 2'],
  pad: ['* - - - | - - - -'],
  phrase1: [null, null, 'E5 . E5 . G5 . E5 . | D5 . D5 . C5 . . .', 'E5 E5 . E5 G5 . A5 G5 | E5 . D5 . C5 D5 E5 .'],
  phrase2: [null, null, null, '. . . G5+C6 . . G5+C6 . | . . . G5+C6 . . A5+D6 .'],
  voicings: { chord1: STAB, chord2: ARP, pad: PAD },
  gate: { chord1: 0.55, chord2: 0.6, phrase2: 0.6, bass: 0.8 },
};

const PROGRESSIVE: GenreDef = {
  ...EDM,
  id: 'd-progressive-house',
  name: 'Progressive House',
  tempo: 126,
  about: 'Progressive house: rolling off-beat bass, sus chords, a plucked arpeggio and a soaring lead over long builds.',
  sounds: sounds({
    rhythm1: 's-kit-prog-house',
    bass: 'y-plucky-house-bass',
    chord1: 'y-progressive-sus-stab',
    chord2: 'y-trance-pluck',
    pad: 'y-warm-analog-pad',
    phrase1: 'y-euphoria-lead',
    phrase2: 'y-supersaw-strings',
  }),
  drums: fourFloor({ ride: true }),
  perc: SHAKERS,
  bass: [
    '. . C2 . . . C2 . . . C2 . . . C2 .',
    '. . C2 C2_ . . C2 C2_ . . C2 C2_ . . C2 C2_',
    '. C2_ C2 C2_ . C2_ C2 C2_ . C2_ C2 C2_ . C2_ C2 C2_ | . C2_ C2 C2_ . C2_ C2 C2_ . G1_ G1 G1_ . A1_ A1 A1_',
  ],
  chord1: [null, '. . * . . . * . | . . * . . . * .', '* . . * . . * . | . . * . . * . .'],
  chord2: ['0 . 1 . 2 . 3 . 0 . 1 . 2 . 3 .', '0 1 2 3 2 1 0 1 2 3 2 1 0 1 2 3'],
  pad: ['* - - - | - - - -'],
  phrase1: [null, null, 'G5 - - E5 - - D5 - | E5 - - - C5 - - -', 'G5 - - E5 - - A5 - | G5 - - E5 - D5 C5 -'],
  phrase2: [null, null, '* - - - | - - - -'.replace('*', 'C5+E5+G5')],
  voicings: { chord1: [55, 60, 65, 67], chord2: ARP, pad: PAD },
  gate: { chord1: 0.5, chord2: 0.55, bass: 0.7 },
};

const FUTURE_BASS: GenreDef = {
  ...EDM,
  id: 'd-future-bass',
  name: 'Future Bass',
  tempo: 150,
  fills: 'trap',
  about: 'Future bass: half-time drums, wide supersaw chords that pump and stutter, vocal chops and a sub under it all.',
  sounds: sounds({
    rhythm1: 's-kit-future-bass',
    bass: 'y-pure-sub-bass',
    chord1: 'y-future-bass-chord',
    chord2: 'y-vocal-chop-pluck',
    pad: 'y-cloud-nine-pad',
    phrase1: 'y-crystal-lead',
    phrase2: 'y-bell-pluck',
  }),
  drums: halfTimeDrums(),
  perc: [
    [[SHK, '..o...o...o...o.']],
    undefined,
    [
      [SHK, '..o...o...o...o.'],
      [TB, '........x.......'],
    ],
  ],
  bass: ['C2 - - - - - - - | C2 - - - - - G1 -', 'C2 - - - - - C2 - | C2 - - - G1 - A1 -'],
  chord1: ['* - - - - - - - | * - - - - - - -', '* - - * - - * - | - - * - * - - -', '* . * . . * . * | . * . * * . * .', '* * . * . * * . | * . * * . * . *'],
  chord2: [null, '. . 3 . . 2 . . | 1 . . 2 . . 0 .', '3 . 3 2 . 2 1 . | 1 . 2 . 3 . 0 .'],
  pad: ['* - - - | - - - -'],
  phrase1: [null, null, 'G5 . . E5 . . D5 . | E5 . . . G5 . A5 .', 'G5 . A5 G5 . E5 D5 . | E5 . G5 . A5 . C6 .'],
  phrase2: [null, null, null, 'C6 . . G5 . . E5 . | D6 . . B5 . . G5 .'],
  voicings: { chord1: WIDE, chord2: HI, pad: PAD },
  gate: { chord1: 0.8, chord2: 0.5, phrase2: 0.5 },
  mix: { bass: { volume: 0.7 } },
};

const DUBSTEP: GenreDef = {
  ...EDM,
  id: 'd-dubstep',
  name: 'Dubstep',
  tempo: 140,
  fills: 'trap',
  about: 'Dubstep: half-time drums with the snare on three, a wobble bass, dark strings and stabs.',
  sounds: sounds({
    rhythm1: 's-kit-dubstep',
    bass: 'y-wobble-monster',
    chord1: 'y-dark-synth-strings',
    chord2: 'y-minor-chord-stab',
    pad: 'y-abyss-pad',
    phrase1: 'y-power-fifth-lead',
    phrase2: 'y-brass-stab',
  }),
  drums: [
    [
      [K, 'X.........X.....'],
      [SN, '........X.......'],
      [HH, 'x.x.x.x.x.x.x.x.'],
    ],
    [
      [K, ['X.........X.....', 'X.....x...X.....']],
      [SN, '........X.......'],
      [HH, 'x.x.x.x.x.x.x.x.'],
    ],
    [
      [K, ['X.........X.....', 'X.....x...X...x.']],
      [SN, ['........X.......', '........X.....o.']],
      [HH, 'xoxoxoxoxoxoxoxo'],
      [OH, '......x.........'],
    ],
    [
      [K, ['X.....x...X.....', 'X.....x...X...xx']],
      [SN, ['........X.....o.', '...o....X..o..oo']],
      [HH, 'xoxoxoxoxoxoxoxo'],
      [CR, ['x...............', '................']],
    ],
  ],
  perc: [
    [[SHK, '..o...o...o...o.']],
    undefined,
    [
      [SHK, 'o.o.o.o.o.o.o.o.'],
      [RIM, '...o......o.....'],
    ],
  ],
  bass: ['C2 - - - C2 - C2 - | G1 - - - C2 - - -', null, 'C2 - C2 - C2 C2 - C2 | G1 - G1 - A1 - C2 -', 'C2 C2 - C2 C3 - C2 C2 | G1 - G1 A1 - C2 - C2'].map(
    (x) => x ?? undefined,
  ),
  chord1: ['* - - - | - - - -'],
  chord2: [null, '. . . . * . . . | . . * . . . . .', '* . . . * . . . | . . * . . . * .'],
  pad: ['* - - - | - - - -'],
  phrase1: [null, null, 'E5 - - - D5 - - - | C5 - - - B4 - - -', 'E5 - E5 - G5 - E5 - | D5 - C5 - B4 - - -'],
  phrase2: [null, null, null, '. . . . E5+G5 . . . | . . E5+G5 . . . . .'],
  voicings: { chord1: PAD, chord2: STAB, pad: PAD },
  gate: { chord2: 0.4, phrase2: 0.4 },
  mix: { bass: { volume: 0.72 } },
};

const TRANCE: GenreDef = {
  ...EDM,
  id: 'd-trance',
  name: 'Trance',
  tempo: 138,
  about: 'Uplifting trance: a rolling bass, gated chords, supersaw strings and a lead that lifts in the breakdown.',
  sounds: sounds({
    rhythm1: 's-kit-trance',
    bass: 'y-sequence-bass',
    chord1: 'y-trance-stab',
    chord2: 'y-trance-gate',
    pad: 'y-supersaw-strings',
    phrase1: 'y-euphoria-lead',
    phrase2: 'y-neon-supersaw',
  }),
  drums: fourFloor({ ride: true }),
  perc: SHAKERS,
  bass: [
    '. . C2 . . . C2 . . . C2 . . . C2 .',
    '. C2_ C2 C2 . C2_ C2 C2 . C2_ C2 C2 . C2_ C2 C2',
    '. C2_ C2 C2 . C2_ C2 C2 . C2_ C2 C2 . C2_ C2 C2 | . C2_ C2 C2 . C2_ C2 C2 . G1_ G1 G1 . A1_ A1 A1',
  ],
  chord1: [null, '* . . * . . * . | . . * . . * . .'],
  chord2: ['0 . 1 . 2 . 3 . 0 . 1 . 2 . 3 .', '0 1 2 3 0 1 2 3 0 1 2 3 0 1 2 3', '0 1 2 3 2 1 2 3 0 1 2 3 2 3 2 1'],
  pad: ['* - - - | - - - -'],
  phrase1: [null, null, 'E5 . . G5 . . E5 . | D5 . . E5 . . C5 .', 'E5 . G5 . A5 . G5 E5 | D5 . E5 . G5 . A5 C6'],
  phrase2: [null, null, null, 'E5 . . G5 . . E5 . | D5 . . E5 . . C5 .'],
  voicings: { chord1: STAB, chord2: ARP, pad: PAD },
  gate: { chord1: 0.5, chord2: 0.45, bass: 0.6 },
};

const HARDSTYLE: GenreDef = {
  ...EDM,
  id: 'd-hardstyle',
  name: 'Hardstyle',
  tempo: 150,
  about: 'Hardstyle: a hard distorted kick, reverse bass on the off-beats, rave stabs and an anthem lead.',
  sounds: sounds({
    rhythm1: 's-kit-hardstyle',
    bass: 'y-distorted-808',
    chord1: 'y-rave-stab',
    chord2: 'y-gated-saw',
    pad: 'y-supersaw-horizon',
    phrase1: 'y-festival-lead',
    phrase2: 'y-fanfare-brass',
  }),
  drums: [
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....x.......x...'],
    ],
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....x.......x...'],
      [OH, '..x...x...x...x.'],
    ],
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....X.......X...'],
      [OH, '..x...x...x...x.'],
      [HH, 'x.x.x.x.x.x.x.x.'],
    ],
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....X.......X...'],
      [SN, '....x.......x..o'],
      [OH, '..x...x...x...x.'],
      [RD, 'x.x.x.x.x.x.x.x.'],
    ],
  ],
  perc: [
    null,
    [[TB, '....x.......x...']],
    [
      [TB, '....x.......x...'],
      [SHK, 'o.o.o.o.o.o.o.o.'],
    ],
  ],
  bass: ['. . C2 C2_ . . C2 C2_ . . C2 C2_ . . C2 C2_', null, '. . C2 C2_ . . C2 C2_ . . C2 C2_ . . C2 C2_ | . . C2 C2_ . . C2 C2_ . . G1 G1_ . . A1 A1_'].map(
    (x) => x ?? undefined,
  ),
  chord1: ['* - - - | - - - -', '* . . * . . * . | . . * . . * . .'],
  chord2: [null, '* * . * * . * * . * * . * * . *'],
  pad: ['* - - - | - - - -'],
  phrase1: [null, null, 'E5 - - D5 - - C5 - | D5 - - - - - - -', 'E5 - G5 - A5 - G5 E5 | D5 - E5 - C5 - - -'],
  phrase2: [null, null, null, 'C5+E5+G5 - - - | B4+D5+G5 - - -'],
  voicings: { chord1: STAB, chord2: HI, pad: PAD },
  gate: { chord1: 0.6, chord2: 0.5, bass: 0.7 },
};

const TECH_HOUSE: GenreDef = {
  ...EDM,
  id: 'd-tech-house',
  name: 'Tech House',
  tempo: 126,
  humanize: 3,
  about: 'Tech house: a tight groove, a bouncing bass line, organ stabs, shakers and a vocal-style lead.',
  sounds: sounds({
    rhythm1: 's-kit-tech-house',
    bass: 'y-plucky-house-bass',
    chord1: 'y-90s-organ-stab',
    chord2: 'y-acid-sequence',
    pad: 'y-midnight-filter-pad',
    phrase1: 'y-vox-lead',
    phrase2: 'y-classic-house-stab',
  }),
  drums: fourFloor({ rim: true }),
  perc: [
    [[SHK, 'mooomooomooomooo']],
    [
      [SHK, 'mooomooomooomooo'],
      [CGH, '...x..x.......x.'],
    ],
    [
      [SHK, 'mooomooomooomooo'],
      [CGH, '...x..x.......x.'],
      [CGL, '..........x.....'],
      [TB, '....x.......x...'],
    ],
  ],
  bass: [
    '. . C2 . . . C2 . . . C2 . . . C2 .',
    '. . C2 . . C2_ C2 . . . C2 . . C2_ G1 .',
    '. C2_ C2 . . C2_ C2 C3_ . . C2 . G1_ C2_ C2 . | . C2_ C2 . . C2_ C2 C3_ . . G1 . A1_ . C2 .',
  ],
  chord1: [null, '. . . * . . . . . . . * . . . .', '. . . * . . . . . . * . . . * .'],
  chord2: [null, null, '0 . 0 1 . 0 2 . 0 . 1 0 . 2 0 .'],
  pad: [null, '* - - - | - - - -'],
  phrase1: [null, null, '. . E5 . . . G5 . | . . E5 . D5 . . .', '. . E5 . G5 . G5 . | . . E5 . D5 . C5 .'],
  phrase2: [null, null, null, '. . . * . . . . | . . . * . . * .'.replace(/\*/g, 'E5+G5+B5')],
  voicings: { chord1: STAB, chord2: [48, 55, 60, 64], pad: PAD },
  gate: { chord1: 0.35, chord2: 0.4, bass: 0.6, phrase2: 0.35 },
};

const DEEP_HOUSE: GenreDef = {
  ...EDM,
  id: 'd-deep-house',
  name: 'Deep House',
  tempo: 122,
  swing: 0.56,
  swingGrid: 16,
  humanize: 4,
  about: 'Deep house: a shuffled groove, a warm organ bass, soulful chords on electric piano and a deep pluck.',
  sounds: sounds({
    rhythm1: 's-kit-deep-house',
    bass: 'y-house-organ-bass',
    chord1: 'y-detroit-chord',
    chord2: 'y-tine-electric-piano',
    pad: 'y-warm-analog-pad',
    phrase1: 'y-deep-house-pluck',
    phrase2: 'y-vox-lead',
  }),
  drums: [
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....m.......m...'],
      [OH, '..m...m...m...m.'],
    ],
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....x.......x...'],
      [OH, '..x...x...x...x.'],
      [HH, 'g.og.og.og.og.og'],
    ],
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....x.......x...'],
      [RIM, '...o......o..o..'],
      [OH, '..x...x...x...x.'],
      [HH, 'x.oox.oox.oox.oo'],
    ],
    [
      [K, 'X...X...X...X..o'],
      [CLAP, '....x.......x...'],
      [RIM, '...o..o...o..o..'],
      [OH, '..x...x...x...x.'],
      [HH, 'xoomxoomxoomxoom'],
    ],
  ],
  perc: [
    [[SHK, 'o.o.o.o.o.o.o.o.']],
    [
      [SHK, 'mooomooomooomooo'],
      [CGH, '......x.......x.'],
    ],
    [
      [SHK, 'mooomooomooomooo'],
      [CGH, '...x..x.......x.'],
      [CGL, '..........x.....'],
    ],
  ],
  bass: [
    'C2 - . . . . C2 . . . C2 . . . . .',
    'C2 - . C2_ . . C2 . . C3_ . C2 . . G1 .',
    'C2 - . C2_ . . C2 . . C3_ . C2 . . G1 . | A1 - . A1_ . . A1 . G1 - . G1_ . . B1 .',
  ],
  chord1: ['. . * . . . . * . . * . . . . .', null, '. . * . . . . * . . * . . * . .'].map((x) => x ?? undefined),
  chord2: ['* - - - | - - - -', '* - - - | . . * -', '* - - . . . * - | - - * - . . * -'],
  pad: [null, '* - - - | - - - -'],
  phrase1: [null, null, 'E5 . . G5 . . . . | D5 . . E5 . . . .', 'E5 . . G5 . . A5 . | G5 . . E5 . D5 . .'],
  phrase2: [null, null, null, '. . . . G5 - - - | . . . . E5 - D5 -'],
  voicings: { chord1: [55, 59, 62, 64], chord2: ROOTLESS, pad: PAD },
  gate: { chord1: 0.4, bass: 0.7, phrase1: 0.5 },
};

const MELODIC_TECHNO: GenreDef = {
  ...EDM,
  id: 'd-melodic-techno',
  name: 'Melodic Techno',
  tempo: 124,
  about: 'Melodic techno: a driving rolling bass, a filtered arpeggio, dark pads and a long, haunting lead.',
  sounds: sounds({
    rhythm1: 's-kit-melodic-techno',
    bass: 'y-analog-mono-bass',
    chord1: 'y-dub-techno-chord',
    chord2: 'y-synced-filter-arp',
    pad: 'y-abyss-pad',
    phrase1: 'y-silk-sine-lead',
    phrase2: 'y-glass-strings',
  }),
  drums: [
    [
      [K, 'X...X...X...X...'],
      [HH, '..m...m...m...m.'],
    ],
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....x.......x...'],
      [OH, '..x...x...x...x.'],
      [HH, 'o.o.o.o.o.o.o.o.'],
    ],
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....x.......x...'],
      [RIM, '...o..o....o..o.'],
      [OH, '..x...x...x...x.'],
      [HH, 'xoooxoooxoooxooo'],
    ],
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....X.......X...'],
      [RIM, '...o..o....o..o.'],
      [OH, '..x...x...x...x.'],
      [HH, 'xoooxoooxoooxooo'],
      [RD, 'x...x...x...x...'],
    ],
  ],
  perc: [
    [[SHK, 'o.o.o.o.o.o.o.o.']],
    [[SHK, 'mooomooomooomooo']],
    [
      [SHK, 'mooomooomooomooo'],
      [TB, '....x.......x...'],
    ],
  ],
  bass: [
    '. C2_ C2 C2 . C2_ C2 C2 . C2_ C2 C2 . C2_ C2 C2',
    null,
    '. C2_ C2 C2 . C2_ C2 C2 . C2_ C2 C2 . C2_ C2 C2 | . A1_ A1 A1 . A1_ A1 A1 . G1_ G1 G1 . G1_ G1 G1',
  ].map((x) => x ?? undefined),
  chord1: [null, '* . . * . . * . | . . * . . . . .', '* . . * . . * . | . . * . . * . .'],
  chord2: ['0 2 1 3 0 2 1 3 0 2 1 3 0 2 1 3'],
  pad: ['* - - - | - - - -'],
  phrase1: [null, null, 'E5 - - - - - - - | D5 - - - B4 - - -', 'E5 - - - G5 - - - | D5 - - - B4 - C5 -'],
  phrase2: [null, null, null, '* - - - | - - - -'.replace('*', 'C5+E5+G5')],
  voicings: { chord1: [55, 59, 62, 67], chord2: [48, 55, 60, 64], pad: PAD },
  gate: { chord1: 0.35, chord2: 0.45, bass: 0.55 },
};

const AFRO_HOUSE: GenreDef = {
  ...EDM,
  id: 'd-afro-house',
  name: 'Afro House',
  tempo: 122,
  humanize: 5,
  about: 'Afro house: a steady kick under congas, bongos and shakers, a warm bass, marimba and kalimba patterns, a chant-like choir.',
  sounds: sounds({
    rhythm1: 's-kit-afro-house',
    rhythm2: 's-kit-standard',
    bass: 'y-analog-mono-bass',
    chord1: 'y-short-tall-marimba-pluck',
    chord2: 'y-thumb-piano-pluck',
    pad: 'y-distant-shore-pad',
    phrase1: 'y-silk-sine-lead',
    phrase2: 'y-angel-choir-pad',
  }),
  drums: fourFloor({ rim: true }),
  perc: [
    [
      [SHK, 'mooomooomooomooo'],
      [CGH, '...x..x.......x.'],
    ],
    [
      [SHK, 'mooomooomooomooo'],
      [CGH, '...x..x...x...x.'],
      [CGL, 'x.......x.......'],
      [BGH, '..o...o...o...o.'],
    ],
    [
      [SHK, 'mooomooomooomooo'],
      [CGH, '...x..x...x..xx.'],
      [CGL, 'x.......x.....x.'],
      [BGH, '..o.o.o...o.o.o.'],
      [BGL, '.o.......o......'],
      [CAB, 'x.x.x.x.x.x.x.x.'],
    ],
    [
      [SHK, 'mooomooomooomooo'],
      [CGH, '...x..x...x..xx.'],
      [CGL, 'x.......x.....x.'],
      [BGH, '..o.o.o...o.o.o.'],
      [BGL, '.o.......o......'],
      [CAB, 'x.x.x.x.x.x.x.x.'],
      [TBH, '...........x..x.'],
    ],
  ],
  bass: ['C2 . . C2_ . . G1 . C2 . . C2_ . . A1 .', null, 'C2 . . C2_ . . G1 . C2 . . C2_ . . A1 . | A1 . . A1_ . . E1 . G1 . . G1_ . . B1 .'].map(
    (x) => x ?? undefined,
  ),
  chord1: ['0 . 2 . . 1 . 3 . . 2 . 0 . 3 .', null, '0 . 2 1 . 1 . 3 . 2 2 . 0 . 3 1'].map((x) => x ?? undefined),
  chord2: [null, '. . 3 . . . 2 . . . 3 . . 1 . .', '. 3 . 2 . . 3 . . 2 . 3 . 1 . .'],
  pad: ['* - - - | - - - -'],
  phrase1: [null, null, 'G5 - - E5 - - D5 - | E5 - - - - - - -', 'G5 - - E5 - - D5 - | E5 - G5 - A5 - G5 -'],
  phrase2: [null, null, 'E4 - - - G4 - - - | A4 - - - G4 - - -'],
  voicings: { chord1: [48, 55, 60, 64], chord2: HI, pad: PAD },
  gate: { chord1: 0.4, chord2: 0.4 },
};

const TECHNO: GenreDef = {
  ...EDM,
  id: 'd-techno',
  name: 'Techno',
  tempo: 132,
  about: 'Techno: a driving kick and hats, a rolling acid bass, dub chords and a hypnotic sequence.',
  sounds: sounds({
    rhythm1: 's-kit-techno',
    bass: 'y-acid-bass',
    chord1: 'y-dub-techno-chord',
    chord2: 'y-digital-sequence',
    pad: 'y-abyss-pad',
    phrase1: 'y-acid-line-lead',
    phrase2: 'y-dark-synth-strings',
  }),
  drums: [
    [
      [K, 'X...X...X...X...'],
      [OH, '..x...x...x...x.'],
    ],
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....x.......x...'],
      [OH, '..x...x...x...x.'],
      [HH, 'xoooxoooxoooxooo'],
    ],
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....x.......x...'],
      [RIM, '..o..o..o..o..o.'],
      [OH, '..x...x...x...x.'],
      [HH, 'xoxoxoxoxoxoxoxo'],
    ],
    [
      [K, 'X...X...X...X...'],
      [CLAP, '....X.......X...'],
      [RIM, '..o..o..o..o..o.'],
      [OH, '..x...x...x...x.'],
      [HH, 'xoxoxoxoxoxoxoxo'],
      [RD, 'x.x.x.x.x.x.x.x.'],
    ],
  ],
  perc: [
    null,
    [[SHK, 'mooomooomooomooo']],
    [
      [SHK, 'mooomooomooomooo'],
      [TB, '....x.......x...'],
    ],
  ],
  bass: ['. C2_ C2 . . C2_ C2 . . C2_ C2 . . C2_ C2 .', '. C2_ C2 C2 . C2_ C2 C3_ . C2_ C2 C2 . C2_ C2 G1'],
  chord1: [null, '. . * . . . . . . . * . . . . .', '. . * . . * . . . . * . . . * .'],
  chord2: [null, null, '0 0 2 0 1 0 3 0 0 0 2 0 1 0 3 2'],
  pad: ['* - - - | - - - -'],
  phrase1: [null, null, null, 'C5 C5 C6 C5 . C5 Bb4 C5 C5 . C6 C5 G4 C5 . C5'],
  phrase2: [null, null, '* - - - | - - - -'.replace('*', 'C4+G4+C5')],
  voicings: { chord1: [55, 59, 62, 67], chord2: [48, 55, 60, 63], pad: PAD },
  gate: { chord1: 0.3, chord2: 0.4, bass: 0.5, phrase1: 0.5 },
};

/** A starter style under the names people use for it, with sounds from the synth library where they fit. */
function starter(id: string, change: Omit<Partial<GenreDef>, 'sounds'> & { sounds?: Partial<Sounds> } = {}): GenreDef {
  const base = GENRE_DEFS.find((d) => d.id === id);
  if (!base) throw new Error(`no starter style ${id}`);
  return { ...base, ...change, sounds: { ...base.sounds, ...change.sounds } };
}

const profile = (def: GenreDef, words: string[], range: [number, number], o: Partial<Omit<BeatProfile, 'def' | 'words' | 'range'>> = {}): BeatProfile => ({
  def,
  words,
  range,
  halfTime: o.halfTime ?? false,
  mixOf: o.mixOf ?? 'house',
  key: o.key ?? [9, true],
  energy: o.energy ?? 4,
});

/**
 * Every beat the describer makes, the EDM ones first. Words are matched as
 * whole words; the longest match in a description wins, so "deep house" is
 * deep house, not house.
 */
export const BEAT_PROFILES: BeatProfile[] = [
  profile(BIG_ROOM, ['big room', 'bigroom', 'festival', 'mainstage', 'main stage', 'edm', 'electro house', 'electro'], [124, 132], {
    energy: 5,
    key: [5, true],
  }),
  profile(PROGRESSIVE, ['progressive house', 'progressive', 'prog house', 'future house', 'future-house'], [122, 128], { key: [9, true] }),
  profile(FUTURE_BASS, ['future bass', 'future-bass', 'kawaii', 'melodic dubstep'], [136, 160], { halfTime: true, mixOf: 'trap', key: [7, false], energy: 4 }),
  profile(DUBSTEP, ['dubstep', 'riddim', 'brostep', 'bass music', 'wobble'], [138, 150], { halfTime: true, mixOf: 'trap', key: [4, true], energy: 5 }),
  profile(TRANCE, ['uplifting trance', 'psytrance', 'psy trance', 'trance'], [132, 142], { key: [9, true], energy: 5 }),
  profile(HARDSTYLE, ['hardstyle', 'hard style', 'rawstyle', 'hard dance', 'hardcore'], [145, 160], { key: [5, true], energy: 5 }),
  profile(TECH_HOUSE, ['tech house', 'tech-house', 'minimal house', 'minimal'], [124, 128], { key: [7, true], energy: 4 }),
  profile(DEEP_HOUSE, ['deep house', 'deep-house', 'soulful house', 'garage house', 'lounge'], [118, 124], { key: [2, true], energy: 3 }),
  profile(MELODIC_TECHNO, ['melodic techno', 'melodic house', 'afterhours', 'organic house'], [120, 126], { key: [4, true], energy: 3 }),
  profile(AFRO_HOUSE, ['afro house', 'afro-house', 'afro tech', 'tribal house', 'tribal'], [118, 124], { key: [9, true], energy: 4 }),
  profile(TECHNO, ['techno', 'industrial techno', 'warehouse', 'acid techno', 'hard techno'], [126, 140], { key: [9, true], energy: 4 }),
  profile(
    starter('house', {
      id: 'house',
      sounds: { rhythm1: 's-kit-analog-909', bass: 'y-plucky-house-bass', chord2: 'y-deep-house-pluck', phrase1: 'y-neon-supersaw' },
    }),
    ['house', 'house music', 'dance', 'club', 'electronic', 'dance music'],
    [120, 128],
    { key: [0, true], energy: 4 },
  ),
  profile(
    starter('trap', { id: 'trap', sounds: { rhythm1: 's-kit-trap-modern', bass: 'y-long-808', pad: 'y-abyss-pad', phrase1: 'y-silver-bells' } }),
    ['trap', 'drill', 'hip hop trap', 'rage'],
    [130, 160],
    { halfTime: true, mixOf: 'trap', key: [1, true], energy: 4 },
  ),
  profile(
    starter('dnb', { id: 'dnb', sounds: { rhythm1: 's-kit-dnb', bass: 'y-midnight-reese', pad: 'y-distant-shore-pad', phrase1: 'y-neon-supersaw' } }),
    ['drum and bass', 'drum & bass', 'drum n bass', 'drum n’ bass', 'dnb', 'd&b', 'd and b', 'jungle', 'liquid', 'neurofunk'],
    [165, 178],
    { mixOf: 'dnb', key: [4, true], energy: 5 },
  ),
  profile(
    starter('reggaeton', { id: 'reggaeton', sounds: { rhythm1: 's-kit-moombahton', bass: 'y-long-808' } }),
    ['reggaeton', 'dembow', 'moombahton', 'latin trap', 'perreo'],
    [88, 105],
    {
      mixOf: 'reggaeton',
      key: [9, true],
      energy: 4,
    },
  ),
  profile(starter('pop'), ['pop', 'dance pop', 'radio', 'pop song'], [96, 124], { mixOf: 'pop', key: [0, false], energy: 3 }),
  profile(
    starter('boom-bap', { sounds: { rhythm1: 's-kit-lofi' } }),
    ['lo-fi', 'lofi', 'lo fi', 'boom bap', 'boom-bap', 'hip hop', 'hip-hop', 'hiphop', 'rap'],
    [70, 95],
    {
      mixOf: 'boom-bap',
      key: [2, true],
      energy: 2,
    },
  ),
  profile(starter('disco'), ['disco', 'nu disco', 'nu-disco', 'funky house'], [112, 124], { mixOf: 'disco', key: [9, true], energy: 4 }),
];

// The other starter styles, each under its own name (salsa, waltz, …), for descriptions that name them.
for (const d of GENRE_DEFS) {
  if (BEAT_PROFILES.some((p) => p.def.id === d.id || p.mixOf === d.id)) continue;
  const name = d.name.toLowerCase();
  const words = [name, d.id.replace(/-/g, ' '), ...(name.includes('(') ? [name.replace(/\s*\(.*\)/, '')] : [])];
  BEAT_PROFILES.push(
    profile(d, [...new Set(words)], [Math.round(d.tempo * 0.9), Math.round(d.tempo * 1.1)], { mixOf: d.id, key: [0, false], energy: d.tempo < 90 ? 2 : 3 }),
  );
}

/** The profile with id `id` (an unknown id gives big room). */
export function beatProfile(id: string): BeatProfile {
  return BEAT_PROFILES.find((p) => p.def.id === id) ?? BEAT_PROFILES[0]!;
}

/** A crash cymbal (for the drop). */
export const CRASH_KEY = CR;
