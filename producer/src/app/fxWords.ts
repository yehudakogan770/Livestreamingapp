// "Describe an effect": a few words ("wide shimmering reverb", "crunchy
// lo-fi", "tight punchy drums", "dark pumping pad") read on the device into
// effect traits (audio/oneKnob.ts), which are written into a part's or the
// master's mixer effects. Plain rules: a word list with producer slang,
// "very" and "a bit" for how much, "no" and "less" to take away, a part or
// the master named in the words, and typing slips forgiven. No server.

import type { MasterFx, PartId, Style, Track, TrackFx } from '../model';
import { PART_NAMES } from '../model';
import { TRAITS, masterCannot, masterWithTraits, withTraits, type Trait, type Traits } from '../audio/oneKnob';
import { VOCODER_PRESETS } from '../audio/vocoder/settings';
import { vocoderOf } from '../audio/mixFx';
import { SHAPER_PRESETS, withShaperPreset } from '../audio/shaper/settings';

type Weights = Partial<Record<Trait, number>>;

/**
 * Words (and a few two-word phrases) and the traits they call for. Weights
 * are how much of each at a normal amount (before "very" or "a bit").
 */
const LEXICON: Record<string, Weights> = {
  // Space
  reverb: { space: 1 },
  verb: { space: 1 },
  reverby: { space: 1 },
  hall: { space: 1 },
  room: { space: 0.5 },
  roomy: { space: 0.6 },
  plate: { space: 0.7, air: 0.2 },
  cathedral: { space: 1, width: 0.5 },
  church: { space: 1 },
  cave: { space: 1, dark: 0.4 },
  space: { space: 1 },
  spacey: { space: 1, width: 0.4 },
  spacy: { space: 1, width: 0.4 },
  spacious: { space: 0.8, width: 0.6 },
  ambient: { space: 1, width: 0.4 },
  atmospheric: { space: 0.9, width: 0.4 },
  wet: { space: 0.8 },
  washed: { space: 1 },
  wash: { space: 1 },
  washy: { space: 1 },
  lush: { space: 0.8, width: 0.5, warmth: 0.2 },
  dreamy: { space: 0.9, width: 0.4, air: 0.3 },
  ethereal: { space: 1, air: 0.5, width: 0.4 },
  heavenly: { space: 0.9, air: 0.5 },
  shimmer: { space: 0.9, air: 0.7, echo: 0.2 },
  shimmering: { space: 0.9, air: 0.7, echo: 0.2 },
  shimmery: { space: 0.9, air: 0.7, echo: 0.2 },
  huge: { space: 0.7, width: 0.5, squash: 0.3 },
  epic: { space: 0.8, width: 0.5, squash: 0.2 },
  distant: { space: 1, dark: 0.3, thin: 0.3 },
  far: { space: 1, dark: 0.3 },
  tail: { space: 0.6 },
  dry: { space: -1, echo: -1 },
  // Echo
  delay: { echo: 1 },
  delayed: { echo: 1 },
  echo: { echo: 1 },
  echoes: { echo: 1 },
  echoey: { echo: 1 },
  echoy: { echo: 1 },
  dub: { echo: 1, space: 0.3, dark: 0.2 },
  dubby: { echo: 1, space: 0.3, dark: 0.2 },
  repeats: { echo: 0.8 },
  slapback: { echo: 0.5 },
  'ping pong': { echo: 0.9, width: 0.6 },
  pingpong: { echo: 0.9, width: 0.6 },
  // Width
  wide: { width: 1, space: 0.3 },
  wider: { width: 1, space: 0.3 },
  width: { width: 1 },
  stereo: { width: 0.8 },
  big: { width: 0.4, space: 0.4, weight: 0.3 },
  open: { air: 0.5, width: 0.4 },
  // Punch
  punchy: { punch: 1 },
  punch: { punch: 1 },
  punchier: { punch: 1 },
  snappy: { punch: 0.9, tight: 0.3 },
  snap: { punch: 0.8 },
  hard: { punch: 0.7, squash: 0.2 },
  harder: { punch: 0.8 },
  hitting: { punch: 0.8 },
  slap: { punch: 0.9 },
  slaps: { punch: 0.9 },
  slapping: { punch: 0.9 },
  knock: { punch: 0.9, weight: 0.5 },
  knocking: { punch: 0.9, weight: 0.5 },
  thump: { punch: 0.7, weight: 0.6 },
  thumping: { punch: 0.7, weight: 0.6 },
  thumpy: { punch: 0.7, weight: 0.6 },
  attack: { punch: 0.8 },
  transient: { punch: 0.7 },
  transients: { punch: 0.7 },
  crack: { punch: 0.9, air: 0.2 },
  smack: { punch: 0.9 },
  banging: { punch: 0.7, squash: 0.4 },
  bangin: { punch: 0.7, squash: 0.4 },
  // Tight
  tight: { tight: 1 },
  tighter: { tight: 1 },
  controlled: { tight: 0.7, glue: 0.3 },
  short: { tight: 0.8 },
  gated: { tight: 1 },
  gate: { tight: 0.9 },
  clean: { crush: -1, tight: 0.2 },
  loose: { tight: -0.7 },
  ringing: { tight: -0.6, space: 0.2 },
  sustained: { tight: -0.5 },
  // Glue and squash
  glue: { glue: 1 },
  glued: { glue: 1 },
  gluey: { glue: 1 },
  cohesive: { glue: 0.8 },
  compressed: { glue: 0.7, squash: 0.4 },
  compression: { glue: 0.7, squash: 0.3 },
  compressor: { glue: 0.8 },
  squash: { squash: 1 },
  squashed: { squash: 1 },
  squashy: { squash: 1 },
  smashed: { squash: 1, crush: 0.3 },
  smash: { squash: 1, crush: 0.3 },
  ott: { squash: 1 },
  multiband: { squash: 0.8 },
  loud: { squash: 0.8, glue: 0.3 },
  louder: { squash: 0.8, glue: 0.3 },
  dense: { squash: 0.8 },
  fat: { squash: 0.5, weight: 0.6, warmth: 0.3 },
  thick: { squash: 0.5, weight: 0.5, warmth: 0.4 },
  full: { weight: 0.5, warmth: 0.3 },
  'in your face': { squash: 1, punch: 0.5, air: 0.3 },
  aggressive: { squash: 0.7, crush: 0.5, punch: 0.4 },
  // Warmth
  warm: { warmth: 1 },
  warmer: { warmth: 1 },
  warmth: { warmth: 1 },
  analog: { warmth: 0.9 },
  analogue: { warmth: 0.9 },
  tape: { warmth: 0.9, lofi: 0.2 },
  tube: { warmth: 0.9 },
  vintage: { warmth: 0.8, lofi: 0.3 },
  saturated: { warmth: 0.8, crush: 0.2 },
  saturation: { warmth: 0.8, crush: 0.2 },
  creamy: { warmth: 0.8, dark: 0.2 },
  smooth: { warmth: 0.6, glue: 0.4 },
  mellow: { warmth: 0.6, dark: 0.5 },
  round: { warmth: 0.5, weight: 0.3 },
  soft: { warmth: 0.4, punch: -0.4 },
  // Crush
  crunchy: { crush: 0.7 },
  crunch: { crush: 0.7 },
  gritty: { crush: 0.6 },
  grit: { crush: 0.6 },
  grimy: { crush: 0.7, dark: 0.3 },
  dirty: { crush: 0.7 },
  dirt: { crush: 0.7 },
  distorted: { crush: 0.9 },
  distortion: { crush: 0.9 },
  distort: { crush: 0.9 },
  overdrive: { crush: 0.7 },
  overdriven: { crush: 0.7 },
  drive: { crush: 0.6 },
  driven: { crush: 0.6 },
  fuzz: { crush: 0.9 },
  fuzzy: { crush: 0.9 },
  crushed: { crush: 1 },
  crush: { crush: 1 },
  bitcrushed: { crush: 1, lofi: 0.5 },
  bitcrush: { crush: 1, lofi: 0.5 },
  bitcrusher: { crush: 1, lofi: 0.5 },
  destroyed: { crush: 1, squash: 0.5 },
  broken: { crush: 0.9, lofi: 0.4 },
  nasty: { crush: 0.9 },
  filthy: { crush: 1, squash: 0.4 },
  filth: { crush: 1, squash: 0.4 },
  growly: { crush: 0.8, warmth: 0.3 },
  raw: { crush: 0.5 },
  // Lo-fi
  lofi: { lofi: 1 },
  'lo fi': { lofi: 1 },
  'low fi': { lofi: 1 },
  'low fidelity': { lofi: 1 },
  retro: { lofi: 0.7, warmth: 0.4 },
  vinyl: { lofi: 0.8, warmth: 0.5 },
  cassette: { lofi: 0.7, warmth: 0.5 },
  old: { lofi: 0.7, warmth: 0.3 },
  'old school': { lofi: 0.6, warmth: 0.3 },
  radio: { lofi: 0.9, thin: 0.5 },
  telephone: { lofi: 1, thin: 1 },
  phone: { lofi: 1, thin: 1 },
  walkie: { lofi: 1, thin: 0.9, crush: 0.3 },
  megaphone: { lofi: 1, thin: 0.9, crush: 0.5 },
  dusty: { lofi: 0.8, dark: 0.3 },
  '8 bit': { crush: 0.9, lofi: 0.6 },
  '8bit': { crush: 0.9, lofi: 0.6 },
  chiptune: { crush: 0.8, lofi: 0.6 },
  // Dark, air
  dark: { dark: 1 },
  darker: { dark: 1 },
  muffled: { dark: 1 },
  muffle: { dark: 1 },
  underwater: { dark: 1, space: 0.3 },
  murky: { dark: 0.9, weight: 0.3 },
  muddy: { dark: 0.7, weight: 0.5 },
  filtered: { dark: 0.8 },
  filter: { dark: 0.7 },
  lowpass: { dark: 0.9 },
  'low pass': { dark: 0.9 },
  moody: { dark: 0.6, space: 0.4 },
  deep: { dark: 0.5, weight: 0.5, space: 0.2 },
  bright: { air: 1 },
  brighter: { air: 1 },
  air: { air: 1 },
  airy: { air: 1, space: 0.2 },
  crisp: { air: 0.9, tight: 0.2 },
  crispy: { air: 0.9 },
  sparkly: { air: 1, space: 0.3 },
  sparkle: { air: 1, space: 0.2 },
  sparkling: { air: 1, space: 0.3 },
  shiny: { air: 0.9 },
  shine: { air: 0.9 },
  glassy: { air: 0.8, space: 0.3 },
  present: { air: 0.6 },
  presence: { air: 0.6 },
  clear: { air: 0.6, thin: 0.2 },
  // Weight, thin
  heavy: { weight: 0.8, squash: 0.3 },
  heavier: { weight: 0.8, squash: 0.3 },
  weight: { weight: 1 },
  weighty: { weight: 1 },
  boomy: { weight: 1, tight: -0.4 },
  boom: { weight: 0.9 },
  subby: { weight: 1 },
  sub: { weight: 0.9 },
  bassy: { weight: 1 },
  chunky: { weight: 0.7, squash: 0.3 },
  beefy: { weight: 0.8, squash: 0.4 },
  thin: { thin: 1 },
  thinner: { thin: 1 },
  small: { thin: 0.7, space: -0.3 },
  tinny: { thin: 1, air: 0.4 },
  highpass: { thin: 1 },
  'high pass': { thin: 1 },
  // Pump
  pump: { pump: 1 },
  pumping: { pump: 1 },
  pumpy: { pump: 1 },
  pumped: { pump: 1 },
  sidechain: { pump: 1 },
  sidechained: { pump: 1 },
  sidechaining: { pump: 1 },
  ducking: { pump: 0.9 },
  ducked: { pump: 0.9 },
  duck: { pump: 0.9 },
  breathing: { pump: 0.7 },
  bouncy: { pump: 0.7, punch: 0.3 },
  bounce: { pump: 0.7 },
  groovy: { pump: 0.5, warmth: 0.3 },
  'side chain': { pump: 1 },
};

/**
 * Words for the Shaper's rhythmic shapes (audio/shaper): the preset each
 * turns on. Longer phrases first. Plain "pump" and "duck" stay the
 * sidechain pump above; these are the shapes drawn in time.
 */
const SHAPER_WORDS: [string, string][] = (
  [
    ['trance gate', 'trance-gate'],
    ['stutter gate', 'stutter'],
    ['swing gate', 'swing-gate'],
    ['swung gate', 'swing-gate'],
    ['triplet gate', 'triplet'],
    ['dotted gate', 'dotted'],
    ['half time pump', 'half-time'],
    ['halftime pump', 'half-time'],
    ['hard duck', 'hard-duck'],
    ['soft duck', 'soft-duck'],
    ['shaper pump', 'classic-pump'],
    ['lfo pump', 'classic-pump'],
    ['volume shaper', 'classic-pump'],
    ['reverse swell', 'reverse-swell'],
    ['off beat bounce', 'offbeat'],
    ['offbeat bounce', 'offbeat'],
    ['dub pan', 'dub-pan'],
    ['auto pan', 'dub-pan'],
    ['autopan', 'dub-pan'],
    ['wobble filter', 'wobble'],
    ['gate', 'trance-gate'],
    ['gating', 'trance-gate'],
    ['stutter', 'stutter'],
    ['stuttering', 'stutter'],
    ['chop', 'chop'],
    ['chopped', 'chop'],
    ['choppy', 'chop'],
    ['chops', 'chop'],
    ['tremolo', 'tremolo'],
    ['trem', 'tremolo'],
    ['wobble', 'wobble'],
    ['wobbly', 'wobble'],
    ['wub', 'wobble'],
    ['swell', 'reverse-swell'],
    ['shaper', 'classic-pump'],
  ] as [string, string][]
).sort((a, b) => b[0].split(' ').length - a[0].split(' ').length);

/** "very punchy", "a bit dark": how much of the next trait word. */
const AMOUNTS: Record<string, number> = {
  very: 1.4,
  super: 1.5,
  really: 1.4,
  extra: 1.4,
  so: 1.3,
  more: 1.3,
  massive: 1.5,
  massively: 1.5,
  insanely: 1.6,
  crazy: 1.5,
  extremely: 1.6,
  totally: 1.5,
  heavily: 1.5,
  lots: 1.4,
  tons: 1.5,
  max: 1.6,
  maximum: 1.6,
  slightly: 0.5,
  slight: 0.5,
  bit: 0.5,
  little: 0.5,
  touch: 0.4,
  hint: 0.4,
  subtle: 0.45,
  subtly: 0.45,
  gentle: 0.5,
  gently: 0.5,
  light: 0.5,
  lightly: 0.5,
  mild: 0.5,
  some: 0.8,
  kinda: 0.7,
  somewhat: 0.7,
};
/** Words that take the next trait away ("no reverb", "less drive"). */
const TAKE_AWAY: Record<string, number> = {
  no: -1,
  without: -1,
  less: -0.5,
  not: -1,
  remove: -1,
  zero: -1,
  minus: -0.5,
  fewer: -0.5,
  lose: -1,
  off: -1,
  kill: -1,
};

/** The words that only say how much of something (left out of "not understood"). */
const FILLER = new Set(
  'a an the and with on in to of for it my me i some make give want need sound sounding like that this more bit lot lots kind sort please very really just add put effect effects fx chain but also little feel vibe style type please onto into at'.split(
    ' ',
  ),
);

const TARGET_MASTER = new Set(['master', 'mix', 'mixbus', 'bus', 'everything', 'whole', 'song', 'mastering']);

/** Part names as people say them, to the parts they mean. */
const PART_WORDS: Record<string, PartId[]> = {
  drum: ['rhythm2', 'rhythm1'],
  drums: ['rhythm2', 'rhythm1'],
  beat: ['rhythm2', 'rhythm1'],
  kick: ['rhythm2', 'rhythm1'],
  kicks: ['rhythm2', 'rhythm1'],
  snare: ['rhythm2', 'rhythm1'],
  snares: ['rhythm2', 'rhythm1'],
  hats: ['rhythm1', 'rhythm2'],
  percussion: ['rhythm1', 'rhythm2'],
  perc: ['rhythm1', 'rhythm2'],
  bass: ['bass'],
  '808': ['bass'],
  '808s': ['bass'],
  sub: ['bass'],
  chord: ['chord1', 'chord2'],
  chords: ['chord1', 'chord2'],
  keys: ['chord1', 'chord2'],
  piano: ['chord1', 'chord2'],
  stabs: ['chord1', 'chord2'],
  pad: ['pad'],
  pads: ['pad'],
  strings: ['pad'],
  lead: ['phrase1', 'phrase2'],
  leads: ['phrase1', 'phrase2'],
  melody: ['phrase1', 'phrase2'],
  synth: ['phrase1', 'phrase2'],
  pluck: ['phrase1', 'phrase2'],
  plucks: ['phrase1', 'phrase2'],
  arp: ['phrase1', 'phrase2'],
  vocal: ['phrase2', 'phrase1'],
  vocals: ['phrase2', 'phrase1'],
  vox: ['phrase2', 'phrase1'],
  guitar: ['chord2', 'chord1'],
};

/** Lower case, no accents; "lo-fi" → "lo fi", "8-bit" → "8 bit". */
function plain(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Edit distance (with a swap of two letters as one), stopping early past `max`. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const m = a.length;
  const n = b.length;
  let prev2: number[] = [];
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= n; j++) {
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[n]!;
}

const SINGLE_WORDS = Object.keys(LEXICON).filter((w) => !w.includes(' '));
const PHRASES = Object.keys(LEXICON)
  .filter((w) => w.includes(' '))
  .sort((a, b) => b.split(' ').length - a.split(' ').length);

/** The lexicon word `w` is, allowing a typing slip in longer words ("reverbb", "punchey"). */
function lookup(w: string): string | null {
  if (LEXICON[w]) return w;
  // A plural or "-y" / "-ed" form of a known word.
  for (const cut of ['s', 'es', 'y', 'ed', 'er', 'ing'])
    if (w.length > cut.length + 3 && w.endsWith(cut) && LEXICON[w.slice(0, -cut.length)]) return w.slice(0, -cut.length);
  if (w.length < 5 || AMOUNTS[w] || TAKE_AWAY[w] || FILLER.has(w)) return null;
  const max = w.length >= 8 ? 2 : 1;
  let best: string | null = null;
  let bestD = max + 1;
  for (const c of SINGLE_WORDS) {
    if (c.length < 4) continue;
    const d = editDistance(w, c, max);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

// ---- The vocoder ----------------------------------------------------------------------

/** Words that ask for the vocoder. */
const VOCODER_TRIGGERS = new Set(['vocoder', 'vocoders', 'vocoded', 'vocode', 'vocoding', 'robot', 'robotic', 'robots', 'talkbox', 'talkboxes', 'daft']);
/** Words that pick one of its presets once it is asked for (first found wins, in this order). */
const VOCODER_KINDS: [string[], string][] = [
  [['robot', 'robotic', 'robots'], 'robot-voice'],
  [['funk', 'funky'], 'talkbox-funk'],
  [['talkbox', 'talkboxes'], 'talkbox'],
  [['daft', 'french', 'house'], 'house-chords'],
  [['choir', 'choral', 'choirs'], 'choir'],
  [['whisper', 'whispers', 'whispery', 'breathy'], 'whisper-pad'],
  [['monster', 'demon', 'deep'], 'dark-monster'],
  [['tiny', 'chipmunk', 'small', 'little'], 'tiny-voice'],
  [['chop', 'chops', 'chopped', 'gated', 'stutter'], 'gated-chop'],
  [['lead', 'formant'], 'formant-lead'],
  [['chord', 'chords'], 'house-chords'],
  [['hd', 'clear', 'clean', 'crisp'], 'hi-def'],
];

/** The vocoder preset the words ask for ("robot voice", "talk box chords"), and the words it took. */
function readVocoder(words: readonly string[]): { preset: string; used: Set<number> } | null {
  // "talk box" is one word here.
  const joined: { w: string; at: number[] }[] = [];
  for (let i = 0; i < words.length; i++) {
    if (words[i] === 'talk' && words[i + 1] === 'box') {
      joined.push({ w: 'talkbox', at: [i, i + 1] });
      i++;
    } else joined.push({ w: words[i]!, at: [i] });
  }
  if (!joined.some((j) => VOCODER_TRIGGERS.has(j.w))) return null;
  const used = new Set<number>();
  for (const j of joined) if (VOCODER_TRIGGERS.has(j.w) || j.w === 'voice') j.at.forEach((i) => used.add(i));
  const talkbox = joined.some((j) => j.w === 'talkbox' || j.w === 'talkboxes');
  let preset = talkbox ? 'talkbox' : 'classic-16';
  for (const [kind, id] of VOCODER_KINDS) {
    const hit = joined.find((j) => kind.includes(j.w));
    if (!hit) continue;
    // A talk box stays one: chords or funk pick its own versions.
    if (talkbox && id !== 'talkbox-funk' && id !== 'house-chords') continue;
    preset = talkbox && id === 'house-chords' ? 'talkbox-chords' : id;
    hit.at.forEach((i) => used.add(i));
    break;
  }
  return { preset, used };
}

export type FxTarget = { kind: 'part'; parts: PartId[] } | { kind: 'master' } | null;

export interface FxReading {
  traits: Traits;
  /** The words understood, in order ("wide", "shimmering", "reverb"). */
  understood: string[];
  /** Words that meant nothing here. */
  unknown: string[];
  /** The part or master the words named, if any ("on the bass", "master"). */
  target: FxTarget;
  /** The vocoder preset the words asked for ("robot voice", "talk box"), if any. */
  vocoder?: string;
  /** A Shaper preset the words asked for ("trance gate", "chop"), or 'off' ("no gate"). */
  shaper?: string;
}

/** Read a description into traits. */
export function readFx(text: string): FxReading {
  const words = plain(text).split(' ').filter(Boolean);
  const traits: Traits = {};
  const understood: string[] = [];
  const unknown: string[] = [];
  let target: FxTarget = null;
  let shaper: string | undefined;
  let amount = 1;
  let sign = 1;
  let i = 0;
  const voc = readVocoder(words);
  const addTraits = (w: Weights) => {
    for (const k of TRAITS) {
      const v = w[k];
      if (v === undefined) continue;
      const add = v * amount * sign;
      // Taking away wins over adding; otherwise the strongest word counts, a little more for each repeat.
      const had = traits[k] ?? 0;
      traits[k] = add < 0 ? Math.min(had, add) : had < 0 ? had : Math.max(had, add) + Math.min(had, add) * 0.25;
    }
  };
  while (i < words.length) {
    const w = words[i]!;
    if (voc?.used.has(i)) {
      understood.push(w);
      i++;
      continue;
    }
    // A Shaper shape ("trance gate", "chop", "tremolo"): the word's traits too, if it has any.
    const shape = SHAPER_WORDS.find(([p]) => p.split(' ').every((x, k) => words[i + k] === x));
    if (shape) {
      shaper = sign < 0 ? 'off' : shape[1];
      if (LEXICON[shape[0]]) addTraits(LEXICON[shape[0]]!);
      understood.push(shape[0]);
      i += shape[0].split(' ').length;
      amount = 1;
      sign = 1;
      continue;
    }
    // Phrases first ("in your face", "ping pong", "lo fi").
    const phrase = PHRASES.find((p) => {
      const ps = p.split(' ');
      return ps.every((x, k) => words[i + k] === x);
    });
    if (phrase) {
      addTraits(LEXICON[phrase]!);
      understood.push(phrase);
      i += phrase.split(' ').length;
      amount = 1;
      sign = 1;
      continue;
    }
    if (AMOUNTS[w] !== undefined) {
      amount *= AMOUNTS[w]!;
      i++;
      continue;
    }
    if (TAKE_AWAY[w] !== undefined) {
      sign = TAKE_AWAY[w]! < 0 ? -1 : 1;
      amount = Math.abs(TAKE_AWAY[w]!);
      i++;
      continue;
    }
    if (TARGET_MASTER.has(w)) {
      target = { kind: 'master' };
      understood.push(w);
      i++;
      continue;
    }
    // A part named after "on" / "for" / "to", or at the end ("tight punchy drums").
    const parts = PART_WORDS[w];
    const lexed = lookup(w);
    if (parts && (!lexed || ['on', 'for', 'to', 'the', 'my'].includes(words[i - 1] ?? '') || i === words.length - 1 || !LEXICON[w])) {
      if (target?.kind !== 'master') target = { kind: 'part', parts };
      understood.push(w);
      i++;
      continue;
    }
    if (lexed) {
      addTraits(LEXICON[lexed]!);
      understood.push(lexed === w ? w : `${w} (${lexed})`);
      amount = 1;
      sign = 1;
      i++;
      continue;
    }
    if (!FILLER.has(w) && !/^\d+$/.test(w)) unknown.push(w);
    i++;
  }
  // Round and keep the traits in range.
  for (const k of TRAITS) {
    const v = traits[k];
    if (v === undefined) continue;
    const r = Math.round(Math.max(-1, Math.min(1, v)) * 100) / 100;
    if (Math.abs(r) < 0.01) delete traits[k];
    else traits[k] = r;
  }
  return { traits, understood, unknown, target, ...(voc ? { vocoder: voc.preset } : {}), ...(shaper ? { shaper } : {}) };
}

/** The track a target names in `style` (the first of its parts that the style has). */
export function targetTrack(style: Style, target: FxTarget): Track | null {
  if (target?.kind !== 'part') return null;
  for (const p of target.parts) {
    const t = style.tracks.find((x) => x.part === p);
    if (t) return t;
  }
  return null;
}

// ---- The result in words ---------------------------------------------------------------

const pct = (v: number) => `${Math.round(v * 100)}%`;
const hz = (v: number) => (v >= 1000 ? `${Number((v / 1000).toFixed(v >= 10000 ? 0 : 1))} kHz` : `${Math.round(v)} Hz`);
const db = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Number(v.toFixed(1)))} dB`;

/** One line for each effect the chain turns on or changes, as shown before it is applied. */
export function chainLines(before: { fx: TrackFx | undefined; reverb: number }, after: { fx: TrackFx | undefined; reverb: number }): string[] {
  const out: string[] = [];
  const b = before.fx ?? {};
  const a = after.fx ?? {};
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  if (!same(b.transient, a.transient)) {
    if (a.transient?.on)
      out.push(
        `Transient shaper: attack ${a.transient.attack >= 0 ? '+' : '−'}${pct(Math.abs(a.transient.attack))}, sustain ${a.transient.sustain >= 0 ? '+' : '−'}${pct(Math.abs(a.transient.sustain))}`,
      );
    else out.push('Transient shaper off');
  }
  if (!same(b.eq, a.eq)) {
    const e = a.eq;
    if (e?.on) {
      const bits: string[] = [];
      if (e.lowCut > 20) bits.push(`low cut ${hz(e.lowCut)}`);
      if (e.highCut < 20000) bits.push(`high cut ${hz(e.highCut)}`);
      if (e.lowGain) bits.push(`lows ${db(e.lowGain)} at ${hz(e.lowFreq)}`);
      if (e.midGain) bits.push(`mids ${db(e.midGain)} at ${hz(e.midFreq)}`);
      if (e.highGain) bits.push(`highs ${db(e.highGain)} at ${hz(e.highFreq)}`);
      out.push(`EQ: ${bits.join(', ') || 'flat'}`);
    } else out.push('EQ off');
  }
  if (!same(b.drive, a.drive)) out.push(a.drive?.on ? `Drive: ${pct(a.drive.amount)}, mix ${pct(a.drive.mix)}` : 'Drive off');
  if (!same(b.comp, a.comp)) out.push(a.comp?.on ? `Compressor: ${a.comp.ratio}:1 at ${db(a.comp.threshold)}, attack ${a.comp.attack} ms` : 'Compressor off');
  if (!same(b.multiband, a.multiband)) out.push(a.multiband?.on ? `Multiband (OTT): depth ${pct(a.multiband.depth)}` : 'Multiband off');
  if (!same(b.vocoder, a.vocoder)) {
    const v = a.vocoder;
    const p = v ? VOCODER_PRESETS.find((x) => JSON.stringify({ ...v, ...x.settings }) === JSON.stringify(v)) : undefined;
    out.push(v?.on ? `Vocoder: ${p ? p.name : `${Math.round(v.bands)} bands`}${v.source ? '' : ' (choose its modulator in the Mix page)'}` : 'Vocoder off');
  }
  if (!same(b.duck, a.duck)) out.push(a.duck?.on ? `Sidechain pump from the kick: ${pct(a.duck.amount)}` : 'Sidechain pump off');
  if (!same(b.shaper, a.shaper))
    out.push(a.shaper?.on ? `Shaper: ${SHAPER_PRESETS.find((p) => same(p.fx.points, a.shaper!.points))?.name ?? 'drawn shape'}` : 'Shaper off');
  if ((b.delay ?? 0) !== (a.delay ?? 0)) out.push(`Delay send ${pct(a.delay ?? 0)}`);
  if (before.reverb !== after.reverb) out.push(`Reverb send ${pct(after.reverb)}`);
  return out;
}

/** The same for the master. */
export function masterLines(before: MasterFx | undefined, after: MasterFx): string[] {
  const out = chainLines(
    { fx: { eq: before?.eq, comp: before?.glue, multiband: before?.multiband }, reverb: 0 },
    { fx: { eq: after.eq, comp: after.glue, multiband: after.multiband }, reverb: 0 },
  );
  return out.map((l) => l.replace(/^Compressor/, 'Glue compressor'));
}

const TRAIT_NAMES: Record<Trait, string> = {
  punch: 'punch',
  warmth: 'warmth',
  space: 'reverb',
  pump: 'pump',
  air: 'air',
  lofi: 'lo-fi',
  crush: 'drive',
  squash: 'squash',
  dark: 'dark',
  tight: 'tight',
  echo: 'delay',
  width: 'width',
  thin: 'thin',
  weight: 'weight',
  glue: 'glue',
};

/** What the master leaves out of these traits, in words ("reverb, pump"). */
export function masterLeavesOut(traits: Traits): string[] {
  return masterCannot(traits).map((k) => TRAIT_NAMES[k]);
}

export interface FxPlan {
  reading: FxReading;
  lines: string[];
}

/** A part's effects and reverb after the words (made over `before`, the part as it was). */
export function planForPart(text: string, before: Pick<Track, 'fx' | 'reverb'>): FxPlan & { fx: TrackFx | undefined; reverb: number } {
  const reading = readFx(text);
  const own = before.fx ? stripKnobs(before.fx) : undefined;
  const made = withTraits(own, before.reverb, reading.traits);
  // The vocoder asked for: its preset, keeping the modulator already chosen.
  const preset = VOCODER_PRESETS.find((p) => p.id === reading.vocoder);
  if (preset) {
    const was = vocoderOf(before.fx?.vocoder);
    made.fx = { ...(made.fx ?? {}), vocoder: { ...was, ...preset.settings, on: true } };
  }
  // A Shaper shape named: its preset in (the trigger part kept), or off.
  if (reading.shaper === 'off' && made.fx?.shaper) made.fx = { ...made.fx, shaper: { ...made.fx.shaper, on: false } };
  else if (reading.shaper && reading.shaper !== 'off') made.fx = { ...(made.fx ?? {}), shaper: withShaperPreset(own?.shaper, reading.shaper) };
  // The part's One Knob settings stay as they were.
  const fx = before.fx?.knobs ? { ...(made.fx ?? {}), knobs: before.fx.knobs } : made.fx;
  return { reading, fx, reverb: made.reverb, lines: chainLines({ fx: own, reverb: before.reverb }, made) };
}

/** The master's effects after the words. */
export function planForMaster(text: string, before: MasterFx | undefined): FxPlan & { master: MasterFx } {
  const reading = readFx(text);
  const master = masterWithTraits(before, reading.traits);
  return { reading, master, lines: masterLines(before, master) };
}

function stripKnobs(fx: TrackFx): TrackFx | undefined {
  const { knobs: _k, ...rest } = fx;
  return Object.keys(rest).length ? rest : undefined;
}

/** The part's name for a target, as shown ("Bass"). */
export function partLabel(p: PartId): string {
  return PART_NAMES[p];
}
