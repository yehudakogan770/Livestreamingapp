// The help assistant's search: a question ("how do I sidechain the bass",
// "make the kick punchier", "export to my keyboard") matched against the help
// entries (app/helpKb.ts) on the device. BM25 over each entry's words, with
// the title and the ways people ask counting most; producer slang and brand
// names folded into the app's words ("ducking" → pump, "bounce" → export);
// plurals and endings cut back ("punchier" → punchy); and typing slips
// forgiven against the words the entries use. Fast enough to run on every key
// press (the index is built once).

import { HELP, type HelpEntry } from './helpKb';
import { editDistance } from './fxWords';

/** Words that carry no meaning in a question. */
const STOP = new Set(
  'a an the to of in on at for with and or but is are was be been it its this that these those i me my mine we our you your can could would should will do does did doing how what why where when which who whom there here please want wanna need like just get got some any so as by from into onto up out about im id ive dont cant way thing things use using into then than also too very really lot lots bit one'.split(
    ' ',
  ),
);

/**
 * Other words for the app's words: slang, brand names and the way people
 * say things. Each word in a question also counts as the words it maps to.
 */
const SYNONYMS: Record<string, string> = {
  sidechain: 'pump duck sidechain',
  sidechained: 'pump duck sidechain',
  sidechaining: 'pump duck sidechain',
  ducking: 'duck pump',
  ducked: 'duck pump',
  pumping: 'pump',
  pumpy: 'pump',
  breathing: 'pump',
  lfotool: 'pump',
  volumeshaper: 'pump',
  bounce: 'export render resample',
  render: 'export resample',
  download: 'export save',
  export: 'export save',
  share: 'export',
  mp3: 'mp3 wav export',
  wav: 'wav export',
  psr: 'keyboard sty yamaha',
  sx720: 'keyboard sty yamaha psr',
  sx920: 'keyboard sty yamaha psr',
  genos: 'keyboard sty yamaha',
  tyros: 'keyboard sty yamaha',
  yamaha: 'keyboard sty',
  arranger: 'keyboard sty style',
  usb: 'keyboard usb',
  daw: 'midi daw',
  fl: 'midi daw',
  ableton: 'midi daw clip',
  logic: 'midi daw',
  cubase: 'midi daw',
  kick: 'kick drums',
  kicks: 'kick drums',
  snare: 'snare drums',
  hats: 'hat drums',
  hihat: 'hat drums',
  hihats: 'hat drums',
  perc: 'drums',
  percussion: 'drums',
  drum: 'drums',
  beats: 'beat',
  loud: 'loud mastering',
  louder: 'loud mastering',
  loudness: 'loud mastering lufs',
  lufs: 'lufs mastering',
  limiter: 'mastering limiter',
  autotune: 'tune pitch correction',
  melodyne: 'tune pitch',
  bpm: 'tempo bpm',
  speed: 'tempo',
  faster: 'tempo faster',
  slower: 'tempo slower',
  vox: 'vocals',
  vocal: 'vocals',
  voice: 'vocals voice',
  singing: 'vocals record',
  sing: 'vocals record',
  mic: 'microphone',
  verb: 'reverb',
  ott: 'ott multiband',
  chop: 'chop sampler slice',
  chops: 'chop sampler slice',
  slice: 'slice sampler',
  patch: 'sound synth',
  preset: 'sound preset',
  instrument: 'sound instrument',
  equalizer: 'eq',
  eq: 'eq',
  highpass: 'eq low cut filter',
  lowpass: 'eq high cut filter',
  rumble: 'eq low cut',
  muddy: 'mud eq',
  boomy: 'boomy eq',
  harsh: 'eq',
  weak: 'punch weak',
  hit: 'punch hit',
  hitting: 'punch hit',
  knock: 'punch',
  slap: 'punch',
  slaps: 'punch',
  punchier: 'punch punchy',
  punchy: 'punch punchy',
  fatter: 'punch ott',
  squash: 'ott multiband squash',
  glue: 'glue compressor',
  distort: 'distortion drive',
  distorted: 'distortion drive',
  dirty: 'distortion drive',
  gritty: 'distortion drive gritty',
  crunchy: 'distortion drive crunchy',
  saturate: 'saturation drive',
  lofi: 'lofi describe effect',
  telephone: 'telephone describe effect',
  riser: 'riser fx',
  risers: 'riser fx',
  uplifter: 'riser fx',
  drop: 'drop build',
  buildup: 'build up',
  arrangement: 'arrange song',
  arrange: 'arrange song',
  structure: 'arrange song structure',
  timeline: 'song timeline',
  loop: 'loop',
  loops: 'loops',
  samples: 'sample loops',
  sample: 'sample sampler',
  splice: 'loops samples',
  acapella: 'vocals stems acapella',
  instrumental: 'stems instrumental',
  isolate: 'stems separate',
  separate: 'stems separate',
  demix: 'stems',
  remove: 'remove',
  quantise: 'quantize',
  humanise: 'humanize',
  robotic: 'humanize robotic',
  swing: 'swing groove',
  shuffle: 'shuffle',
  groove: 'groove swing',
  midi: 'midi',
  controller: 'midi controller learn',
  knob: 'knob',
  knobs: 'knob',
  fader: 'fader slider',
  assign: 'map learn',
  map: 'map learn',
  mapping: 'map learn',
  clock: 'clock sync follow',
  sync: 'sync',
  synchronize: 'sync follow',
  perform: 'live perform',
  performance: 'live perform',
  gig: 'live perform',
  stage: 'live stage',
  session: 'session',
  launch: 'launch clip',
  launcher: 'launch clip',
  scene: 'scene clip',
  scenes: 'scene clip',
  notation: 'sheet notation',
  score: 'sheet score',
  pdf: 'sheet print pdf',
  print: 'print',
  musescore: 'musicxml sheet',
  musicxml: 'musicxml sheet',
  backup: 'backup project',
  lumbeat: 'project backup',
  generate: 'generate',
  ai: 'describe generate',
  prompt: 'describe words',
  template: 'template',
  ending: 'ending sections',
  outro: 'outro ending',
  intro: 'intro sections',
  fill: 'fill sections',
  fills: 'fill sections',
  variation: 'variation sections',
  variations: 'variation sections',
  stutter: 'beat repeat stutter',
  tapestop: 'tape stop',
  piano: 'piano',
  pianoroll: 'piano roll editor',
  pencil: 'draw editor',
  transpose: 'transpose key',
  key: 'key',
  scale: 'scale',
  chord: 'chord chords',
  chords: 'chords',
  onefinger: 'one finger smart chord',
  metronome: 'metronome click',
  click: 'click metronome',
  offline: 'offline',
  internet: 'offline internet',
  hotkeys: 'shortcuts',
  shortcut: 'shortcuts',
  undo: 'undo',
  mistake: 'undo mistake',
  restore: 'restore history',
  older: 'history version',
  version: 'version history',
  login: 'sign account',
  signin: 'sign account',
  cloud: 'sync account',
  laptop: 'devices computer',
  computer: 'devices computer',
  tablet: 'devices',
  ipad: 'devices',
  phone: 'devices',
  rgt: 'registration',
  registration: 'registration memory',
  ots: 'one touch registration',
  pads: 'pad pads',
  multipad: 'multi pad',
  bass: 'bass',
  '808': '808 bass',
  '808s': '808 bass',
  slide: 'slide glide',
  portamento: 'glide slide',
  echo: 'delay echo',
  delay: 'delay echo',
  reverb: 'reverb',
  width: 'wide width',
  stereo: 'wide stereo',
  wider: 'wide width',
  bright: 'bright air eq',
  brighter: 'bright air eq',
  dull: 'dull eq',
  dark: 'dark eq',
  freeze: 'freeze resample',
  consolidate: 'resample',
};

/** Two-word phrases read as one ("side chain", "one knob", "piano roll"). */
const PHRASES: Record<string, string> = {
  'side chain': 'sidechain',
  'one knob': 'oneknob',
  'piano roll': 'pianoroll',
  'lo fi': 'lofi',
  'low fi': 'lofi',
  'hi hat': 'hihat',
  'hi hats': 'hihats',
  'high pass': 'highpass',
  'low pass': 'lowpass',
  'tape stop': 'tapestop',
  'sign in': 'signin',
  'log in': 'login',
  'one finger': 'onefinger',
  'build up': 'buildup',
  'back up': 'backup',
  'auto tune': 'autotune',
  'multi pad': 'multipad',
  'multi pads': 'multipad',
  'fl studio': 'fl',
  'sheet music': 'sheet',
  'time stretch': 'warp',
  'volume shaper': 'volumeshaper',
  'lfo tool': 'lfotool',
};

/** Lower case, no accents or marks; "lo-fi" → "lo fi", "Cmd+K" → "cmd k". */
function plain(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** A word cut back to its stem: "punchier" → "punchy", "sounds" → "sound", "ducking" → "duck". */
export function stem(w: string): string {
  if (w.length <= 3 || /^\d/.test(w)) return w;
  if (w.endsWith('iest') && w.length > 6) return `${w.slice(0, -4)}y`;
  if (w.endsWith('ier') && w.length > 5) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ies') && w.length > 5) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ing') && w.length > 5) {
    const s = w.slice(0, -3);
    return s.length > 2 && s[s.length - 1] === s[s.length - 2] ? s.slice(0, -1) : s;
  }
  if (w.endsWith('ed') && w.length > 5) {
    const s = w.slice(0, -2);
    return s.length > 2 && s[s.length - 1] === s[s.length - 2] ? s.slice(0, -1) : s;
  }
  if (w.endsWith('ly') && w.length > 5) return w.slice(0, -2);
  if (w.endsWith('es') && w.length > 5 && /(ch|sh|x|ss)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && w.length > 4) return w.slice(0, -1);
  if (w.endsWith('er') && w.length > 5) return w.slice(0, -2);
  return w;
}

/** The words of a text, phrases joined ("side chain" → "sidechain"), stop words out. */
function rawWords(text: string): string[] {
  let t = ` ${plain(text)} `;
  for (const [p, one] of Object.entries(PHRASES)) t = t.split(` ${p} `).join(` ${one} `);
  return t.split(' ').filter((w) => w && !STOP.has(w));
}

/** Terms of a text for the index: stems, plus pairs of neighbors ("tape_stop"). */
function terms(text: string): string[] {
  const ws = rawWords(text).map(stem);
  const out = [...ws];
  for (let i = 0; i + 1 < ws.length; i++) out.push(`${ws[i]}_${ws[i + 1]}`);
  return out;
}

// ---- The index -------------------------------------------------------------------------

interface Doc {
  entry: HelpEntry;
  /** Weighted count of each term. */
  tf: Map<string, number>;
  len: number;
}

/** How much a word in each field counts. */
const FIELD = { title: 2.5, ask: 2, words: 1.5, steps: 0.4 } as const;

interface Index {
  docs: Doc[];
  df: Map<string, number>;
  avgLen: number;
  /** Every single-word term, for typing slips. */
  vocab: string[];
}

function buildIndex(entries: readonly HelpEntry[]): Index {
  const docs: Doc[] = entries.map((entry) => {
    const tf = new Map<string, number>();
    const add = (text: string, w: number) => {
      for (const t of terms(text)) tf.set(t, (tf.get(t) ?? 0) + w);
    };
    add(entry.title, FIELD.title);
    for (const a of entry.ask) add(a, FIELD.ask);
    add(entry.words, FIELD.words);
    for (const s of entry.steps) add(s, FIELD.steps);
    let len = 0;
    for (const v of tf.values()) len += v;
    return { entry, tf, len };
  });
  const df = new Map<string, number>();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / Math.max(1, docs.length);
  const vocab = [...df.keys()].filter((t) => !t.includes('_'));
  return { docs, df, avgLen, vocab };
}

let index: Index | null = null;
function theIndex(): Index {
  return (index ??= buildIndex(HELP));
}

/** For tests: an index of other entries. */
export function indexFor(entries: readonly HelpEntry[]): Index {
  return buildIndex(entries);
}

// ---- Search ----------------------------------------------------------------------------

/** A question's terms with their weights: its own words, their synonyms, and a near word for a typing slip. */
export function queryTerms(query: string, vocab?: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  const put = (t: string, w: number) => out.set(t, Math.max(out.get(t) ?? 0, w));
  const ws = rawWords(query);
  const known = vocab ? new Set(vocab) : null;
  const stems: string[] = [];
  for (const w of ws) {
    let s = stem(w);
    if (known && !known.has(s) && !SYNONYMS[w] && w.length >= 4) {
      // A typing slip: the nearest word the entries use.
      const max = w.length >= 8 ? 2 : 1;
      let best = '';
      let bestD = max + 1;
      for (const v of vocab!) {
        if (Math.abs(v.length - s.length) > max || v.length < 3) continue;
        const d = Math.min(editDistance(s, v, max), editDistance(w, v, max));
        if (d < bestD) {
          bestD = d;
          best = v;
        }
      }
      if (best) {
        put(best, 0.8);
        s = best;
      }
    } else put(s, 1);
    stems.push(s);
    const syn = SYNONYMS[w];
    if (syn) for (const x of syn.split(' ')) if (x && x !== w) put(stem(x), 0.7);
  }
  for (let i = 0; i + 1 < stems.length; i++) put(`${stems[i]}_${stems[i + 1]}`, 1);
  return out;
}

export interface HelpHit {
  entry: HelpEntry;
  score: number;
}

const K1 = 1.2;
const B = 0.6;

/** The help entries a question finds, best first (at most `limit`). */
export function searchHelp(query: string, limit = 3, idx: Index = theIndex()): HelpHit[] {
  const q = queryTerms(query, idx.vocab);
  if (!q.size) return [];
  const n = idx.docs.length;
  const hits: HelpHit[] = [];
  for (const d of idx.docs) {
    let score = 0;
    for (const [t, w] of q) {
      const f = d.tf.get(t);
      if (!f) continue;
      const df = idx.df.get(t) ?? 0;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      score += w * idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.len) / idx.avgLen)));
    }
    if (score > 0) hits.push({ entry: d.entry, score });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}

/** Question words and verbs that mean "tell me how". */
const ASKING =
  /^(how|what|whats|why|where|when|can|could|is|are|does|do|should|which|help|i want|i need|i cant|show me|teach|explain|make|add|turn|get|put|send|export|record|sidechain|fix)\b/;

/** Whether what was typed reads as a question (the help answer shows above the commands). */
export function looksLikeQuestion(query: string): boolean {
  const p = plain(query);
  if (!p) return false;
  if (query.trim().endsWith('?')) return true;
  if (ASKING.test(p) && p.split(' ').length >= 2) return true;
  return rawWords(query).length >= 3;
}

/** Smallest score an answer needs to be shown (below it, the words matched too little). */
export const MIN_SCORE = 2.5;

/** The answer to show for a question, if it found one good enough. */
export function answerFor(query: string): { best: HelpHit; more: HelpHit[] } | null {
  if (!looksLikeQuestion(query)) return null;
  const hits = searchHelp(query, 3);
  const best = hits[0];
  if (!best || best.score < MIN_SCORE) return null;
  // Others only when they are close to the best.
  return { best, more: hits.slice(1).filter((h) => h.score >= best.score * 0.6) };
}

export function helpEntry(id: string): HelpEntry | undefined {
  return HELP.find((e) => e.id === id);
}
