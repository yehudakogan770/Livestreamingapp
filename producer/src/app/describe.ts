// "Describe a beat": a few words ("festival EDM 128 bpm big drop in A minor",
// "dark trap 140 with 808", "deep house groovy") read by plain rules into a
// brief (kind of beat, tempo, key and scale, mood, energy, sounds, and the
// shape of the song), shown back for changes, then made into a whole style
// (all fifteen sections, every part) by the arranger, with sounds from the
// synth library and the EDM kits, and a song in the chosen key. No server and
// no internet: it works offline like the rest of the app.

import type { Note, PartId, SectionId, SongPart, Style } from '../model';
import { PARTS, barTicks, liveSetupOf, newId } from '../model';
import { chordName } from '../theory/chords';
import { snareBuildUp } from '../theory/patterns';
import type { ChordType } from '../model';
import { DEFAULT_MIX, styleFromDef, type GenreDef, type PartLevel } from './arranger';
import { BEAT_PROFILES, CRASH_KEY, beatProfile, halfTimeDrums, type BeatProfile } from './beatProfiles';
import { blankStyle } from './files';
import { STARTER_LEVELS } from './starterMix';
import { scaleIdFromName } from '../theory/scales';

export const MOODS = ['dark', 'uplifting', 'emotional', 'aggressive', 'chill', 'groovy'] as const;
export type Mood = (typeof MOODS)[number];
export const MOOD_NAMES: Record<Mood, string> = {
  dark: 'Dark',
  uplifting: 'Uplifting',
  emotional: 'Emotional',
  aggressive: 'Aggressive',
  chill: 'Chill',
  groovy: 'Groovy',
};

export const SCALES = ['minor', 'major', 'dorian', 'phrygian', 'harmonic minor', 'mixolydian', 'lydian'] as const;
export type Scale = (typeof SCALES)[number];
export const SCALE_NAMES: Record<Scale, string> = {
  minor: 'Minor',
  major: 'Major',
  dorian: 'Dorian',
  phrygian: 'Phrygian',
  'harmonic minor': 'Harmonic minor',
  mixolydian: 'Mixolydian',
  lydian: 'Lydian',
};

/** Key names as a musician writes them (flats where they are usual). */
export const KEY_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/** A sound the description can ask for, and the part it goes on. */
export interface Instrument {
  id: string;
  name: string;
  part: PartId;
  sound: string;
  words: readonly string[];
}

/** The sounds a description can name, each placed on the part that plays it. */
export const INSTRUMENTS: readonly Instrument[] = [
  { id: '808', name: '808 bass', part: 'bass', sound: 'y-long-808', words: ['808', '808s', 'eight oh eight'] },
  { id: 'reese', name: 'Reese bass', part: 'bass', sound: 'y-midnight-reese', words: ['reese', 'reese bass'] },
  { id: 'wobble', name: 'Wobble bass', part: 'bass', sound: 'y-wobble-monster', words: ['wobble bass', 'wobble', 'wobbles', 'wub', 'wubs'] },
  { id: 'growl', name: 'Growl bass', part: 'bass', sound: 'y-growl-bass', words: ['growl', 'growls', 'growl bass'] },
  { id: 'sub', name: 'Sub bass', part: 'bass', sound: 'y-pure-sub-bass', words: ['sub bass', 'sub', 'subby'] },
  { id: 'acid', name: 'Acid bass', part: 'bass', sound: 'y-acid-bass', words: ['acid', 'acid bass', '303', 'tb 303', 'tb-303'] },
  { id: 'supersaw', name: 'Supersaw lead', part: 'phrase1', sound: 'y-neon-supersaw', words: ['supersaw', 'supersaws', 'super saw', 'saw lead', 'saws'] },
  { id: 'lead', name: 'Festival lead', part: 'phrase1', sound: 'y-festival-lead', words: ['big lead', 'festival lead', 'screaming lead'] },
  { id: 'hoover', name: 'Rave hoover', part: 'phrase1', sound: 'y-rave-hoover', words: ['hoover', 'rave lead'] },
  { id: 'bells', name: 'Bells', part: 'phrase1', sound: 'y-silver-bells', words: ['bells', 'bell', 'chimes'] },
  { id: 'pluck', name: 'Pluck', part: 'chord2', sound: 'y-future-pluck', words: ['pluck', 'plucks', 'plucky'] },
  { id: 'arp', name: 'Arpeggio', part: 'chord2', sound: 'y-synced-filter-arp', words: ['arp', 'arps', 'arpeggio', 'arpeggios', 'arpeggiator'] },
  { id: 'marimba', name: 'Marimba', part: 'chord2', sound: 'y-short-tall-marimba-pluck', words: ['marimba', 'kalimba', 'mallets'] },
  { id: 'piano', name: 'Piano', part: 'chord1', sound: 's-pro-grand', words: ['piano', 'grand piano', 'keys'] },
  { id: 'house-piano', name: 'House piano', part: 'chord1', sound: 's-edm-house-piano', words: ['house piano', 'rave piano', '90s piano'] },
  { id: 'rhodes', name: 'Electric piano', part: 'chord1', sound: 'y-tine-electric-piano', words: ['rhodes', 'electric piano', 'e piano', 'ep'] },
  { id: 'organ', name: 'Organ', part: 'chord1', sound: 'y-90s-house-organ', words: ['organ', 'house organ'] },
  { id: 'stab', name: 'Chord stabs', part: 'chord1', sound: 'y-classic-house-stab', words: ['stab', 'stabs', 'chord stabs'] },
  { id: 'guitar', name: 'Guitar', part: 'chord1', sound: 's-guitar-nylon', words: ['guitar', 'guitars', 'nylon guitar'] },
  { id: 'strings', name: 'Strings', part: 'pad', sound: 'y-cinematic-synth-strings', words: ['strings', 'orchestral', 'cinematic'] },
  { id: 'choir', name: 'Choir', part: 'pad', sound: 's-choir-aah', words: ['choir', 'choirs', 'voices'] },
  {
    id: 'vocal-chop',
    name: 'Vocal chops',
    part: 'phrase2',
    sound: 'y-vocal-chop-pluck',
    words: ['vocal chop', 'vocal chops', 'vox chop', 'vox chops', 'chops', 'vocal', 'vocals', 'vox'],
  },
  { id: 'brass', name: 'Brass', part: 'phrase2', sound: 'y-arena-brass', words: ['brass', 'horns', 'horn'] },
];

/** What the description asked for: every field can be changed before the beat is made. */
export interface BeatBrief {
  /** The beat profile (beatProfiles.ts) id. */
  genre: string;
  tempo: number;
  /** Key: 0 = C … 11 = B. */
  root: number;
  scale: Scale;
  moods: Mood[];
  /** 1 (gentle) – 5 (hits hardest). */
  energy: number;
  /** Instrument ids (INSTRUMENTS). */
  instruments: string[];
  /** Drums in half-time (snare on 3) where the kind of beat is four-on-the-floor. */
  halfTime: boolean;
  /** The song builds up and drops into its fullest section. */
  bigDrop: boolean;
  /** The Break is a build-up (a snare roll and a riser) into the drop. */
  buildUp: boolean;
  /** The song starts with an intro. */
  intro: boolean;
  /** The song ends with an ending. */
  ending: boolean;
}

/** The brief and which of its fields the words decided (the rest were picked to suit them). */
export interface ParsedBrief {
  brief: BeatBrief;
  heard: Partial<Record<keyof BeatBrief, true>>;
  /** Words that meant nothing to the reader (shown so the description can be changed). */
  unused: string[];
}

// ---- Reading the words ------------------------------------------------------------

const WORD = "[a-z0-9&’'#-]";

/** Whether `phrase` is in `text` as whole words; marks where it was found in `used`. */
function find(text: string, phrase: string, used?: boolean[]): boolean {
  const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s-]+');
  const re = new RegExp(`(?<!${WORD})${esc}(?!${WORD})`, 'g');
  let hit = false;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    hit = true;
    if (used) for (let i = m.index; i < m.index + m[0].length; i++) used[i] = true;
  }
  return hit;
}

const MOOD_WORDS: Record<Mood, readonly string[]> = {
  dark: ['dark', 'darker', 'evil', 'sinister', 'moody', 'gritty', 'menacing', 'spooky', 'creepy', 'haunting', 'underground', 'night', 'midnight'],
  uplifting: [
    'uplifting',
    'euphoric',
    'happy',
    'bright',
    'positive',
    'feel good',
    'feel-good',
    'anthem',
    'anthemic',
    'summer',
    'sunny',
    'hopeful',
    'joyful',
    'epic',
  ],
  emotional: ['emotional', 'sad', 'melancholic', 'melancholy', 'heartfelt', 'nostalgic', 'dreamy', 'beautiful', 'emotive', 'cinematic', 'melodic', 'soft'],
  aggressive: ['aggressive', 'hard', 'heavy', 'angry', 'brutal', 'filthy', 'dirty', 'hard-hitting', 'hard hitting', 'banger', 'rage', 'intense', 'raw'],
  chill: ['chill', 'chilled', 'relaxed', 'relaxing', 'laid back', 'laid-back', 'calm', 'mellow', 'smooth', 'lazy', 'ambient', 'lounge', 'easy'],
  groovy: ['groovy', 'groove', 'funky', 'funk', 'bouncy', 'bounce', 'swing', 'swingy', 'shuffle', 'shuffled', 'rolling', 'danceable'],
};

const ENERGY_WORDS: readonly [number, readonly string[]][] = [
  [
    5,
    [
      'high energy',
      'high-energy',
      'energetic',
      'peak time',
      'peak-time',
      'massive',
      'huge',
      'banger',
      'hype',
      'hyped',
      'insane',
      'crazy',
      'pumping',
      'explosive',
    ],
  ],
  [4, ['driving', 'punchy', 'upbeat', 'party', 'powerful']],
  [2, ['low energy', 'low-energy', 'gentle', 'minimal', 'sparse', 'stripped', 'stripped back', 'quiet', 'background']],
];

const STOP = new Set(
  'i im am making a an the with and in of for to my me some something like that this it is beat beats track song tune style type kind make made build give please bpm tempo key vibe vibes feel feeling sound sounds sounding song please want need really very more less lots lot plenty bit little ish around about at on but also or just using use'.split(
    ' ',
  ),
);

const SCALE_WORDS: readonly [Scale, readonly string[]][] = [
  ['harmonic minor', ['harmonic minor']],
  ['dorian', ['dorian']],
  ['phrygian', ['phrygian']],
  ['mixolydian', ['mixolydian']],
  ['lydian', ['lydian']],
  ['minor', ['minor', 'min']],
  ['major', ['major', 'maj']],
];

/** A note name and accidental ("F", "#") as a pitch class. */
function pcOf(letter: string, acc: string | undefined): number {
  const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[letter.toLowerCase()]!;
  const a = (acc ?? '').toLowerCase();
  const shift = a === '#' || a === '♯' || a === 'sharp' || a === ' sharp' ? 1 : a === 'b' || a === '♭' || a === 'flat' || a === ' flat' ? -1 : 0;
  return (base + shift + 12) % 12;
}

/** The key in `raw` (the text as typed, case kept): root, scale, and where it was. */
function readKey(raw: string): { root: number; scale?: Scale; at: [number, number] } | null {
  const acc = '(#|♯|b|♭|\\s?sharp|\\s?flat)?';
  const scale = '(harmonic minor|minor|major|min|maj|dorian|phrygian|lydian|mixolydian)';
  const tries: RegExp[] = [
    // "in A minor", "key of F#", "in Bb"
    new RegExp(`\\b(?:in|key of|key)\\s+([A-Ga-g])${acc}(?:\\s*${scale})?(?![a-z0-9])`, 'i'),
    // "A minor", "F# major", "Bb dorian"
    new RegExp(`\\b([A-Ga-g])${acc}\\s*${scale}(?![a-z])`, 'i'),
    // "Am", "F#m", "Bbm" (a capital letter: "am" alone is a word)
    /\b([A-G])(#|♯|b|♭)?(m)(?![a-z])/,
  ];
  for (const re of tries) {
    const m = re.exec(raw);
    if (!m) continue;
    const word = (m[3] ?? '').toLowerCase();
    const sc: Scale | undefined =
      word === 'm' || word === 'min' || word === 'minor'
        ? 'minor'
        : word === 'maj' || word === 'major'
          ? 'major'
          : (SCALES as readonly string[]).includes(word)
            ? (word as Scale)
            : undefined;
    return { root: pcOf(m[1]!, m[2]?.trim() === '' ? undefined : m[2]), ...(sc ? { scale: sc } : {}), at: [m.index, m.index + m[0].length] };
  }
  return null;
}

/** Read a description into a brief. Anything not said is picked to suit what was. */
export function parseBeat(text: string): ParsedBrief {
  const raw = text.replace(/[“”]/g, '"').slice(0, 400);
  const t = raw.toLowerCase();
  const used: boolean[] = new Array<boolean>(t.length).fill(false);
  const heard: ParsedBrief['heard'] = {};

  // Key first (so "A minor" isn't read as the mood or the article "a").
  const key = readKey(raw);
  if (key) for (let i = key.at[0]; i < key.at[1]; i++) used[i] = true;

  // The kind of beat: the longest name found.
  let profile: BeatProfile | null = null;
  let best = 0;
  for (const p of BEAT_PROFILES)
    for (const w of p.words)
      if (w.length > best && find(t, w)) {
        best = w.length;
        profile = p;
      }
  if (profile) for (const w of profile.words) find(t, w, used);
  // "EDM" next to a more exact name is just the family ("melodic techno edm").
  if (profile && profile.def.id !== 'd-big-room') find(t, 'edm', used);

  // Tempo: a number from 50 to 220 (not "808", "909" or "90s").
  let tempo: number | null = null;
  const tempoRe = /(?<![\w.])(\d{2,3})(?:\s*(bpm|beats per minute|beats a minute))?(?![\w'’])/g;
  for (let m = tempoRe.exec(t); m; m = tempoRe.exec(t)) {
    const n = Number(m[1]);
    if (n < 50 || n > 220 || ((n === 303 || n === 808 || n === 909) && !m[2])) continue;
    tempo = n;
    for (let i = m.index; i < m.index + m[0].length; i++) used[i] = true;
    break;
  }
  const faster = find(t, 'fast', used) || find(t, 'faster', used) || find(t, 'uptempo', used) || find(t, 'up-tempo', used) || find(t, 'quick', used);
  const slower = find(t, 'slow', used) || find(t, 'slower', used) || find(t, 'downtempo', used) || find(t, 'down-tempo', used);
  const halfTime = find(t, 'half time', used) || find(t, 'halftime', used) || find(t, 'half-time', used);
  find(t, 'double time', used);

  // Scale words on their own ("minor", "dorian").
  let scale: Scale | undefined = key?.scale;
  if (!scale)
    for (const [s, ws] of SCALE_WORDS) {
      if (ws.some((w) => find(t, w, used))) {
        scale = s;
        break;
      }
    }

  const moods = MOODS.filter((m) => MOOD_WORDS[m].some((w) => find(t, w)));
  for (const m of moods) for (const w of MOOD_WORDS[m]) find(t, w, used);

  const instruments: string[] = [];
  // Longest names first, so "wobble bass" isn't also "sub".
  const byLength = [...INSTRUMENTS].flatMap((ins) => ins.words.map((w) => [w, ins] as const)).sort((a, b) => b[0].length - a[0].length);
  // Instruments are read on their own (a genre word may also name a sound: "house piano", "90s house organ").
  const insUsed: boolean[] = new Array<boolean>(t.length).fill(false);
  const taken = new Set<PartId>();
  for (const [w, ins] of byLength) {
    const mine: boolean[] = new Array<boolean>(t.length).fill(false);
    if (!find(t, w, mine)) continue;
    // A word already read as part of a longer name ("house piano" is not also "piano") counts once.
    if (mine.some((m, i) => m && insUsed[i])) continue;
    mine.forEach((m, i) => {
      if (m) insUsed[i] = used[i] = true;
    });
    // One sound a part: the first (longest) name for a part wins.
    if (instruments.includes(ins.id) || taken.has(ins.part)) continue;
    taken.add(ins.part);
    instruments.push(ins.id);
  }

  const bigDrop = ['big drop', 'huge drop', 'massive drop', 'heavy drop', 'hard drop', 'the drop', 'drop', 'drops'].some((w) => find(t, w, used));
  const buildUp = ['build up', 'build-up', 'buildup', 'builds', 'build', 'riser', 'risers', 'snare roll', 'snare rolls'].some((w) => find(t, w, used));
  const noIntro = ['no intro', 'without intro', 'without an intro', 'skip the intro', 'straight in', 'straight into'].some((w) => find(t, w, used));
  const noEnding = ['no ending', 'no outro', 'without ending', 'without an ending', 'without outro', 'endless', 'loop'].some((w) => find(t, w, used));
  let energy: number | null = null;
  for (const [lv, ws] of ENERGY_WORDS) if (energy === null && ws.some((w) => find(t, w, used))) energy = lv;
  // "with", "and", "in"... and anything else read.
  find(t, 'intro', used);
  find(t, 'ending', used);

  // What wasn't said: picked from what was.
  const byInstrument = instruments.includes('808')
    ? 'trap'
    : instruments.includes('reese')
      ? 'dnb'
      : instruments.includes('wobble') || instruments.includes('growl')
        ? 'd-dubstep'
        : null;
  const byTempo =
    tempo === null ? null : tempo >= 160 ? 'dnb' : tempo >= 145 ? 'd-hardstyle' : tempo < 100 ? (moods.includes('chill') ? 'boom-bap' : 'reggaeton') : null;
  const byMood = moods.includes('chill') ? 'd-deep-house' : moods.includes('groovy') ? 'd-tech-house' : moods.includes('emotional') ? 'd-future-bass' : null;
  const p = profile ?? beatProfile(byInstrument ?? byTempo ?? byMood ?? 'd-big-room');
  if (profile) heard.genre = true;

  let bpm = tempo ?? p.def.tempo;
  if (tempo !== null) heard.tempo = true;
  else if (faster || slower) {
    bpm = faster ? p.range[1] : p.range[0];
    heard.tempo = true;
  } else if (moods.includes('chill')) bpm = p.range[0];
  else if (energy === 5 || moods.includes('aggressive')) bpm = Math.round((p.def.tempo + p.range[1]) / 2);
  bpm = Math.max(50, Math.min(220, Math.round(bpm)));

  const root = key ? key.root : p.key[0];
  if (key) heard.root = true;
  const happy =
    moods.includes('uplifting') && !moods.includes('dark') && !moods.includes('emotional') && ['pop', 'd-future-bass', 'house', 'disco'].includes(p.def.id);
  const sc: Scale = scale ?? (happy ? 'major' : p.key[1] ? 'minor' : 'major');
  if (scale) heard.scale = true;

  let en = energy ?? p.energy;
  if (energy !== null) heard.energy = true;
  else if (moods.includes('chill')) en = Math.min(en, 2);
  else if (moods.includes('aggressive')) en = 5;
  else if (bigDrop) en = Math.max(en, 4);
  if (moods.length) heard.moods = true;
  if (instruments.length) heard.instruments = true;
  if (halfTime) heard.halfTime = true;
  if (bigDrop) heard.bigDrop = true;
  if (buildUp) heard.buildUp = true;
  if (noIntro) heard.intro = true;
  if (noEnding) heard.ending = true;

  const edm = p.def.group === 'Dance & EDM' || p.def.fills === 'edm' || p.def.fills === 'trap';
  const drop = bigDrop || (edm && en >= 4 && !moods.includes('chill'));
  const brief: BeatBrief = {
    genre: p.def.id,
    tempo: bpm,
    root,
    scale: sc,
    moods,
    energy: Math.max(1, Math.min(5, en)),
    instruments,
    halfTime: halfTime && !p.halfTime,
    bigDrop: drop,
    buildUp: buildUp || drop,
    intro: !noIntro,
    ending: !noEnding,
  };

  // The words left over (shown, so the description can be changed).
  const unused: string[] = [];
  const wordRe = /[a-z0-9&'’#-]+/g;
  for (let m = wordRe.exec(t); m; m = wordRe.exec(t)) {
    const w = m[0].replace(/^[-']+|[-']+$/g, '');
    if (!w || STOP.has(w) || used[m.index]) continue;
    if (!unused.includes(w)) unused.push(w);
  }
  return { brief, heard, unused };
}

// ---- Making the beat ------------------------------------------------------------

/** The sounds a mood leans to (where the description named none for that part). */
const MOOD_SOUNDS: Record<Mood, Partial<Record<PartId, string>>> = {
  dark: { pad: 'y-abyss-pad', chord2: 'y-velvet-deep-pluck' },
  uplifting: { pad: 'y-supersaw-horizon', phrase1: 'y-euphoria-lead' },
  emotional: { chord1: 's-pro-grand', pad: 'y-cloud-nine-pad' },
  aggressive: { phrase1: 'y-festival-lead', phrase2: 'y-detuned-brass-wall' },
  chill: { chord1: 'y-tine-electric-piano', pad: 'y-warm-analog-pad', phrase1: 'y-silk-sine-lead' },
  groovy: { chord1: 'y-classic-house-stab' },
};

/** The sound each part plays for `brief`: the kind of beat's, then the moods', then the ones named. */
export function briefSounds(brief: BeatBrief): Record<PartId, string> {
  const p = beatProfile(brief.genre);
  const out = { ...p.def.sounds };
  // Moods only change the sounds of the dance styles (a waltz keeps its own band).
  if (p.def.group === 'Dance & EDM' || p.def.id === 'trap' || p.def.id === 'dnb')
    for (const m of brief.moods) for (const [part, s] of Object.entries(MOOD_SOUNDS[m]) as [PartId, string][]) out[part] = s;
  for (const id of brief.instruments) {
    const ins = INSTRUMENTS.find((i) => i.id === id);
    if (ins) out[ins.part] = ins.sound;
  }
  return out;
}

/** Chords as steps from the key's root and a type, one a bar. */
type Prog = readonly (readonly [number, ChordType])[];

/** The chord progression of the Mains, by scale and mood. */
export function progression(brief: Pick<BeatBrief, 'scale' | 'moods' | 'genre'>): Prog {
  const m = brief.moods;
  switch (brief.scale) {
    case 'major':
      if (m.includes('chill') || m.includes('groovy'))
        return [
          [0, 'maj7'],
          [5, 'maj7'],
          [2, 'min7'],
          [7, '7'],
        ];
      if (m.includes('emotional'))
        return [
          [5, 'maj7'],
          [7, 'maj'],
          [4, 'min7'],
          [9, 'min'],
        ];
      return [
        [0, 'maj'],
        [7, 'maj'],
        [9, 'min'],
        [5, 'maj'],
      ];
    case 'dorian':
      return [
        [0, 'min7'],
        [5, '7'],
        [0, 'min7'],
        [5, '7'],
      ];
    case 'phrygian':
      return [
        [0, 'min'],
        [1, 'maj'],
        [0, 'min'],
        [10, 'min'],
      ];
    case 'harmonic minor':
      return [
        [0, 'min'],
        [5, 'min'],
        [7, 'maj'],
        [0, 'min'],
      ];
    case 'mixolydian':
      return [
        [0, 'maj'],
        [10, 'maj'],
        [5, 'maj'],
        [0, 'maj'],
      ];
    case 'lydian':
      return [
        [0, 'maj7'],
        [2, 'maj'],
        [0, 'maj7'],
        [2, 'maj'],
      ];
    default:
      if (m.includes('dark') || m.includes('aggressive'))
        return [
          [0, 'min'],
          [8, 'maj'],
          [5, 'min'],
          [7, 'maj'],
        ];
      if (m.includes('chill') || m.includes('groovy') || brief.genre === 'd-deep-house')
        return [
          [0, 'min7'],
          [5, 'min7'],
          [0, 'min7'],
          [5, 'min7'],
        ];
      if (m.includes('emotional'))
        return [
          [8, 'maj7'],
          [10, 'maj'],
          [0, 'min'],
          [0, 'min'],
        ];
      return [
        [0, 'min'],
        [8, 'maj'],
        [3, 'maj'],
        [10, 'maj'],
      ];
  }
}

/** Whether `scale` has a minor home chord. */
export function isMinor(scale: Scale): boolean {
  return scale === 'minor' || scale === 'dorian' || scale === 'phrygian' || scale === 'harmonic minor';
}

/** The chord names of `prog` in the key of `root` ("Am", "F", "C", "G"). */
export function chordNames(prog: Prog, root: number): string[] {
  return prog.map(([step, type]) => chordName({ root: (root + step) % 12, type }));
}

/** The song: intro, the Mains building up, a build-up and the drop, and an ending (as the brief asks). */
export function briefSong(brief: BeatBrief, style: Pick<Style, 'sections'>): SongPart[] {
  const chords = chordNames(progression(brief), brief.root);
  // Intros and endings carry their own changes (arranger.ts): the song gives them the key's home chord.
  const tonic = chordName({ root: brief.root, type: isMinor(brief.scale) ? 'min' : 'maj' });
  const lead = chords[chords.length - 1]!;
  const part = (section: SectionId, bars?: number): SongPart => {
    const len = style.sections[section]?.bars ?? 1;
    const n = bars ?? len;
    const kind = section.startsWith('main') ? 'main' : section.startsWith('intro') || section.startsWith('ending') ? 'frame' : 'fill';
    const out = new Array<string>(n).fill('');
    if (kind === 'main') for (let b = 0; b < n; b++) out[b] = chords[b % chords.length]!;
    else if (kind === 'frame') out[0] = tonic;
    else out[0] = lead;
    return { id: newId('p'), section, bars: n, chords: out };
  };
  const intro: SectionId = brief.energy >= 4 ? 'introC' : brief.energy <= 2 ? 'introA' : 'introB';
  const ending: SectionId = brief.energy >= 4 ? 'endingC' : brief.energy <= 2 ? 'endingA' : 'endingB';
  const song: SongPart[] = [];
  if (brief.intro) song.push(part(intro));
  song.push(part('mainA', 8), part('fillA'), part('mainB', 8));
  if (brief.bigDrop) {
    song.push(part('break'), part('mainD', 16), part('fillC'), part('mainC', 8), part('break'), part('mainD', 16));
  } else {
    song.push(part('fillB'), part('mainC', 8), part('fillC'), part('mainD', 8), part('break'), part('mainD', 8));
  }
  if (brief.ending) song.push(part(ending));
  return song;
}

/** How hard the parts are played at each energy (1–5): the kit and bass, then the rest. */
const ENERGY_VELOCITY: readonly (readonly [number, number])[] = [
  [0.78, 0.86],
  [0.88, 0.92],
  [1, 1],
  [1.05, 1.02],
  [1.1, 1.04],
];

/** The GenreDef the brief plays: the kind of beat with its tempo, sounds and drums. */
export function briefDef(brief: BeatBrief): GenreDef {
  const p = beatProfile(brief.genre);
  const def: GenreDef = { ...p.def, tempo: brief.tempo, sounds: briefSounds(brief) };
  if (brief.halfTime && !p.halfTime && def.beatsPerBar === 4) def.drums = halfTimeDrums();
  // Chill and groovy beats are played looser; aggressive ones tighter.
  if (brief.moods.includes('chill') || brief.moods.includes('groovy')) def.humanize = Math.max(def.humanize ?? 6, 5);
  if (brief.moods.includes('groovy') && !def.swing) {
    def.swing = 0.55;
    def.swingGrid = 16;
  }
  if (brief.moods.includes('aggressive')) def.humanize = Math.min(def.humanize ?? 6, 2);
  return def;
}

/** The Break as a build-up: a snare roll getting faster, kicks doubling, a riser, and a short gap before the drop. */
function buildUpBreak(style: Style, bars: number): Record<string, Note[]> {
  const barT = barTicks(style);
  const len = bars * barT;
  const gap = Math.round(barT / 8);
  const notes: Record<string, Note[]> = {};
  const track = (part: PartId) => style.tracks.find((t) => t.part === part);
  const roll = snareBuildUp({ bars, beatsPerBar: style.beatsPerBar, beatUnit: style.beatUnit, pitch: 38, startVelocity: 58, endVelocity: 124 }).notes;
  const drums: Note[] = roll.filter((n) => n.start < len - gap).map((n) => ({ ...n, id: newId('n') }));
  const beatT = barT / style.beatsPerBar;
  for (let t = 0; t < len - gap; t += t < len / 2 ? beatT : beatT / 2)
    drums.push({ id: newId('n'), pitch: 36, start: t, length: 60, velocity: Math.round(80 + (40 * t) / len) });
  // The riser key of the EDM kits, and claps doubling the last bar.
  drums.push({ id: newId('n'), pitch: 84, start: 0, length: 60, velocity: 104 });
  for (let t = len - barT; t < len - gap; t += beatT / 4)
    drums.push({ id: newId('n'), pitch: 39, start: t, length: 60, velocity: Math.round(70 + (50 * (t - (len - barT))) / barT) });
  const kit = track('rhythm1');
  if (kit) notes[kit.id] = drums.sort((a, b) => a.start - b.start);
  // The pad holds the chord while everything else waits for the drop.
  const pad = track('pad');
  if (pad) notes[pad.id] = [55, 60, 64, 71].map((p) => ({ id: newId('n'), pitch: p, start: 0, length: len - gap, velocity: 70 }));
  const lead = track('phrase1');
  if (lead) {
    // The lead's hook note, repeated faster and climbing: the tension before the drop.
    const line: Note[] = [];
    for (let t = len - barT; t < len - gap; t += beatT / 2)
      line.push({ id: newId('n'), pitch: t < len - barT / 2 ? 72 : 79, start: t, length: Math.round(beatT / 2 - 30), velocity: 84 });
    notes[lead.id] = line;
  }
  return notes;
}

/** A whole style made from `brief`: every section, sounds chosen, a song in its key. */
export function styleFromBrief(brief: BeatBrief, description = '', made?: GenreDef): Style {
  const p = beatProfile(brief.genre);
  // `made`: the GenreDef to play instead (a reroll's, app/reroll.ts).
  const def = made ?? briefDef(brief);
  const [kitVel, restVel] = ENERGY_VELOCITY[Math.max(1, Math.min(5, Math.round(brief.energy))) - 1]!;
  const base = STARTER_LEVELS[p.mixOf] ?? STARTER_LEVELS.house ?? {};
  const levels: Partial<Record<PartId, PartLevel>> = {};
  for (const part of PARTS) {
    const [vol, vel] = base[part] ?? [{ ...DEFAULT_MIX[part], ...def.mix?.[part] }.volume, 1];
    const loud = part === 'rhythm1' || part === 'rhythm2' || part === 'bass' ? kitVel : restVel;
    levels[part] = [vol, vel * loud];
  }
  const style = styleFromDef(def, blankStyle(def.name), levels);

  // The Break: a build-up into the drop when asked for.
  if (brief.buildUp && style.sections.break) {
    style.sections.break = { bars: 2, notes: buildUpBreak(style, 2) };
  }
  // The drop: Main D opens with a crash and a big kick.
  if (brief.bigDrop && style.sections.mainD) {
    const kit = style.tracks.find((t) => t.part === 'rhythm1');
    if (kit) {
      const ns = style.sections.mainD.notes[kit.id] ?? [];
      const hasCrash = ns.some((n) => n.start === 0 && n.pitch === CRASH_KEY);
      style.sections.mainD.notes[kit.id] = [
        ...ns.map((n) => (n.start === 0 && n.pitch === 36 ? { ...n, velocity: 127 } : n)),
        ...(hasCrash ? [] : [{ id: newId('n'), pitch: CRASH_KEY, start: 0, length: 60, velocity: 120 }]),
      ];
    }
  }

  const key = `${KEY_NAMES[brief.root]} ${SCALE_NAMES[brief.scale].toLowerCase()}`;
  style.name = `${p.def.name} in ${key}`;
  const said = description.trim();
  style.notes = `${said ? `“${said}”. ` : ''}${p.def.name}, ${brief.tempo} BPM, ${key}. ${p.def.about}`;
  style.song = briefSong(brief, style);
  // Scale lock in the beat's key: the editor shades its notes (snapping and folded keys stay off until chosen).
  const scale = scaleIdFromName(brief.scale);
  if (scale) style.scale = { root: brief.root, scale, snap: false, fold: false };
  // Play live: the lead sound on the right hand, ready to play over the beat.
  const live = liveSetupOf(style);
  style.live = { ...live, panel: { ...live.panel, right1: { ...live.panel.right1, voice: def.sounds.phrase1 } } };
  // Its brief, to keep some parts and reroll the rest later.
  style.starter = { brief: structuredClone(brief), roll: 0 };
  return style;
}

/** The kinds of beat to choose from, for the chooser (EDM first, then the rest by name). */
export function beatChoices(): { id: string; name: string; group: string }[] {
  return BEAT_PROFILES.map((p) => ({ id: p.def.id, name: p.def.name, group: p.def.group === 'Dance & EDM' ? 'Dance & EDM' : p.def.group }));
}

/** Examples shown under the box. */
export const EXAMPLES: readonly string[] = [
  'festival EDM 128 bpm big drop in A minor',
  'dark trap 140 with 808',
  'deep house groovy',
  'uplifting trance',
  'emotional future bass with vocal chops',
  'aggressive dubstep wobble bass',
];
