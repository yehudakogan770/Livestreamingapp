// The requests the word model learns from: made up from the words people use
// for each kind of beat, mood, sound and song shape (with slang, words run
// together and typing slips), plus requests written by hand. The hand-written
// ones are split: two in three are learned from, one in three is kept back to
// test with, along with made-up requests from a different seed.

import { BEAT_PROFILES } from '../../src/app/beatProfiles';
import { MOODS, type Mood } from '../../src/app/describe';
import type { Flag, Labels } from '../../src/brain/words/labels';
import { words } from '../../src/brain/words/features';

export interface Example {
  text: string;
  labels: Labels;
}

/** Extra names for the kinds of beat, beyond the words the rules know. */
const GENRE_EXTRA: Record<string, string[]> = {
  'd-big-room': [
    'festival edm',
    'big room house',
    'stadium edm',
    'mainstage edm',
    'festival house',
    'electro',
    'edm',
    'edm',
    'festivel',
    'big rooom',
    'mainstge',
    'bigroom edm',
    'festival anthem edm',
  ],
  'd-progressive-house': ['progresive house', 'prog', 'progressive edm', 'future house', 'progressive', 'prog house', 'progressiv house'],
  'd-future-bass': ['futurebass', 'future bas', 'future bass edm', 'kawaii bass', 'melodic dubstep', 'future bass'],
  'd-dubstep': ['dub step', 'dubsetp', 'dupstep', 'tearout', 'riddim dubstep', 'heavy dubstep', 'bass music', 'brostep', 'dubstepp'],
  'd-trance': ['tranc', 'vocal trance', 'goa', 'psy', 'trance edm', 'uplifting trance', 'progressive trance', 'trnace'],
  'd-hardstyle': ['hardstyl', 'euphoric hardstyle', 'gabber', 'hard dance', 'rawstyle', 'hardsytle'],
  'd-tech-house': ['techhouse', 'tek house', 'tech-house', 'minimal tech house', 'tech hous', 'tech house groove'],
  'd-deep-house': ['deephouse', 'deep hous', 'sunset house', 'soulful house', 'deep house vibe', 'deep-house'],
  'd-melodic-techno': ['melodic tekno', 'melodic techno edm', 'afterhours', 'organic house', 'melodic house', 'melodic tehcno'],
  'd-afro-house': ['afrohouse', 'afro', 'afro tech', 'tribal', 'afro house groove', 'amapiano'],
  'd-techno': ['tekno', 'berlin techno', 'rave techno', 'peak time techno', 'warehouse techno', 'tecno', 'hard techno', 'industrial'],
  house: ['classic house', 'chicago house', 'jackin house', 'house track', 'hous', 'house music', 'uk garage', 'garage'],
  trap: ['trap beat', 'trapp', 'edm trap', 'uk drill', 'drill', 'trap music', 'hip hop trap', 'tarp'],
  dnb: ['drumnbass', 'dnb roller', 'liquid dnb', 'jump up', 'drum n bass', 'dnb', 'jungle', 'drum and bas', 'neuro'],
  reggaeton: ['regueton', 'reggeaton', 'reggaton', 'dembow', 'latin', 'moombah'],
  pop: ['radio hit', 'top 40', 'pop track', 'dance pop', 'chart pop', 'popp'],
  'boom-bap': ['lofi hip hop', 'chillhop', 'old school hip hop', 'lo fi', 'boombap', 'hip hop', 'rap beat', 'lofi beat'],
  disco: ['nudisco', '70s disco', 'disco house', 'nu disco', 'funky house', 'diso'],
};

/** Words a genre name also says (the rules read them too). */
const IMPLIED: Record<string, Labels> = {
  funk: { moods: ['groovy'] },
  swing: { moods: ['groovy'] },
  rage: { moods: ['aggressive'] },
  wobble: { want: ['wobble'] },
  lounge: { moods: ['chill'] },
  'acid techno': { want: ['acid'] },
};

const MOOD_SYN: Record<Mood, string[]> = {
  dark: [
    'dark',
    'evil',
    'sinister',
    'moody',
    'gritty',
    'menacing',
    'spooky',
    'creepy',
    'haunting',
    'underground',
    'midnight',
    'darkk',
    'eerie',
    'ominous',
    'shadowy',
    'grimy',
    'darker',
    'drak',
    'mysterious',
    'brooding',
  ],
  uplifting: [
    'uplifting',
    'euphoric',
    'happy',
    'bright',
    'positive',
    'feel good',
    'anthem',
    'summer',
    'sunny',
    'hopeful',
    'joyful',
    'epic',
    'cheerful',
    'uplfiting',
    'triumphant',
    'joyous',
    'feelgood',
    'upliftin',
    'sunshine',
    'anthemic',
  ],
  emotional: [
    'emotional',
    'sad',
    'melancholic',
    'heartfelt',
    'nostalgic',
    'dreamy',
    'beautiful',
    'emotive',
    'soft',
    'emo',
    'bittersweet',
    'sentimental',
    'emotinal',
    'heartbreak',
    'touching',
    'tearful',
    'longing',
    'melancholy',
  ],
  aggressive: [
    'aggressive',
    'hard',
    'heavy',
    'angry',
    'brutal',
    'filthy',
    'dirty',
    'intense',
    'raw',
    'nasty',
    'savage',
    'punishing',
    'agressive',
    'hard hitting',
    'hard-hitting',
    'heavy hitting',
    'fierce',
    'aggresive',
    'gnarly',
  ],
  chill: [
    'chill',
    'chilled',
    'relaxed',
    'laid back',
    'calm',
    'mellow',
    'smooth',
    'lazy',
    'ambient',
    'easy',
    'chillout',
    'cozy',
    'relaxing',
    'chil',
    'peaceful',
    'serene',
    'easygoing',
    'sunday morning',
    'chilll',
  ],
  groovy: [
    'groovy',
    'funky',
    'bouncy',
    'shuffle',
    'rolling',
    'danceable',
    'grooving',
    'bumpin',
    'bumping',
    'groovey',
    'swingy',
    'shuffled',
    'bouncey',
    'jazzy',
    'jumpy',
  ],
};

const ENERGY_SYN: Record<number, string[]> = {
  5: [
    'high energy',
    'energetic',
    'peak time',
    'massive',
    'huge',
    'hype',
    'insane',
    'crazy',
    'pumping',
    'explosive',
    'full power',
    'max energy',
    'go hard',
    'hyped',
    'high-energy',
    'wild',
    'energtic',
    'super energetic',
    'turbo',
  ],
  4: ['driving', 'punchy', 'upbeat', 'party', 'powerful', 'lively', 'energized', 'up beat', 'driving groove', 'pushy', 'party vibe'],
  3: ['medium energy', 'mid energy', 'steady', 'moderate', 'medium', 'balanced', 'mid tempo energy', 'not too much energy'],
  2: ['low energy', 'gentle', 'sparse', 'stripped back', 'quiet', 'background', 'subtle', 'low-energy', 'understated', 'restrained', 'light'],
  1: ['very gentle', 'super quiet', 'barely there', 'very soft', 'whisper quiet', 'tiny energy', 'almost silent', 'very low energy', 'super gentle'],
};

const TEMPO_SYN = {
  fast: ['fast', 'faster', 'uptempo', 'quick', 'speedy', 'rapid', 'high tempo', 'high bpm', 'up-tempo', 'fast paced', 'fast-paced', 'sped up', 'fasst'],
  slow: ['slow', 'slower', 'downtempo', 'low bpm', 'slowed', 'slow paced', 'down tempo', 'slow-paced', 'sloww', 'slowed down'],
};

const SCALE_SYN = {
  minor: ['minor', 'minor key', 'in a minor key', 'in minor', 'minor scale'],
  major: ['major', 'major key', 'in a major key', 'in major', 'major scale'],
};
const KEYS = ['A', 'C', 'D', 'E', 'F', 'G', 'B', 'F#', 'C#', 'Bb', 'Eb', 'Ab'];

const INS_SYN: Record<string, string[]> = {
  '808': ['808', '808s', 'eight oh eight', 'booming 808', '808 slides', 'sliding 808', 'big 808s', '808 bass'],
  reese: ['reese', 'reese bass', 'rees bass', 'reese bassline'],
  wobble: ['wobble bass', 'wub', 'wubs', 'wobbly bass', 'wobbles', 'wobble'],
  growl: ['growl', 'growl bass', 'growly bass', 'growls', 'growling bass'],
  sub: ['sub bass', 'sub', 'deep sub', 'subbass', 'subby bass'],
  acid: ['acid', 'acid bass', '303', 'squelchy bass', 'acid line', 'tb303', 'acid bassline'],
  supersaw: ['supersaw', 'supersaws', 'super saw', 'saws', 'saw lead', 'supersaw lead', 'supersaw chords'],
  lead: ['big lead', 'festival lead', 'screaming lead', 'lead synth', 'main lead', 'massive lead', 'loud lead'],
  hoover: ['hoover', 'rave lead', 'hoovers', 'hoover synth'],
  bells: ['bells', 'bell', 'chimes', 'glockenspiel', 'music box', 'bell melody'],
  pluck: ['pluck', 'plucks', 'plucky synth', 'pluck synth', 'plucked synth'],
  arp: ['arp', 'arps', 'arpeggio', 'arpeggiated', 'arpeggios', 'arpeggiator', 'arpegio'],
  marimba: ['marimba', 'kalimba', 'mallets', 'marimbas'],
  piano: ['piano', 'grand piano', 'keys', 'pianos', 'piano chords', 'pinao', 'piano melody'],
  'house-piano': ['house piano', 'rave piano', '90s piano', 'house piano chords'],
  rhodes: ['rhodes', 'electric piano', 'e piano', 'wurli', 'wurlitzer', 'rhodes chords'],
  organ: ['organ', 'hammond', 'house organ', 'organ chords', 'organ bass'],
  stab: ['stab', 'stabs', 'chord stabs', 'synth stabs'],
  guitar: ['guitar', 'guitars', 'acoustic guitar', 'nylon guitar', 'gitar', 'guitar riff'],
  strings: ['strings', 'orchestral', 'violins', 'string section', 'orchestra', 'strngs'],
  choir: ['choir', 'choirs', 'voices', 'choir pads', 'chanting choir'],
  'vocal-chop': ['vocal chops', 'vox', 'vocals', 'chops', 'vocal', 'vocal samples', 'voice chops', 'vocal chop', 'vox chops', 'vocls'],
  brass: ['brass', 'horns', 'trumpets', 'trumpet', 'horn section', 'brass stabs'],
};

const FLAG_SYN: Record<Flag, string[]> = {
  halfTime: ['half time', 'halftime', 'half-time', 'half time drums', 'half tempo drums', 'halftime groove'],
  bigDrop: ['big drop', 'huge drop', 'massive drop', 'hard drop', 'drop', 'a drop that hits', 'insane drop', 'heavy drop', 'big drops', 'sick drop'],
  buildUp: ['build up', 'buildup', 'riser', 'risers', 'snare roll', 'build-up', 'snare rolls', 'long build', 'big build'],
  noIntro: ['no intro', 'without intro', 'skip the intro', 'straight in', 'straight into the beat', 'start right away', 'without an intro', 'no intro please'],
  noEnding: ['no ending', 'no outro', 'without outro', 'endless', 'loop', 'looping', 'no end', 'without an ending', 'just a loop'],
};
/** Song-shape words turned around ("no drop"): they set nothing. */
const FLAG_NEG = ['no drop', 'without a drop', 'no build up', 'no risers', 'without build up', 'no big drop'];

const NEG = [
  'no',
  'without',
  'no',
  'without',
  'dont want',
  "don't want",
  'skip the',
  'minus the',
  'not',
  'zero',
  'avoid',
  'nothing with',
  'no more',
  'leave out the',
  'remove the',
  'without any',
  'no real',
];
// "leave out the" and "nothing with" are not negators in features.ts; they teach the model those phrasings.

const OPEN = [
  '',
  '',
  '',
  'make',
  'make me',
  'make me a',
  'i want',
  'i need',
  'give me',
  'can you make',
  'create',
  'build me',
  'something',
  'gimme',
  'looking for',
  "let's do",
  'yo make',
  'i want a',
  'a',
  'need a',
  'please make',
  'could you do',
  'can i get',
];
const NOUN = ['', '', 'beat', 'track', 'tune', 'song', 'instrumental', 'style', 'rhythm', 'beat', 'tune', 'jam', 'vibe'];
const TAIL = [
  '',
  '',
  '',
  '',
  'please',
  'for my set',
  'for the club',
  'for my livestream',
  'for a video',
  'for the weekend',
  'thanks',
  'asap',
  'for my keyboard',
  'tonight',
  'for a gig',
  'for my show',
  'pls',
  'thx',
];
/** Words that say nothing about the beat (the model must learn to pass them by). */
const NOISE = [
  'blue',
  'car',
  'rooftop',
  'ocean',
  'neon',
  'city',
  'coffee',
  'friday',
  'space',
  'robot',
  'garden',
  'mountain',
  'window',
  'paper',
  'tokyo',
  'sunset',
  'river',
  'galaxy',
  'velvet',
  'diamond',
  'storm',
  'desert',
  'kinda',
  'sorta',
  'basically',
  'like',
  'idk',
  'maybe',
  'vibes',
  'type',
  'style',
  'ish',
  'honestly',
  'literally',
];

type Rnd = () => number;
function rng(seed: number): Rnd {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}
const pick = <T>(r: Rnd, a: readonly T[]): T => a[Math.floor(r() * a.length)]!;

/** A typing slip: a letter dropped, doubled or swapped. */
function slip(r: Rnd, w: string): string {
  if (w.length < 5 || /\d/.test(w)) return w;
  const i = 1 + Math.floor(r() * (w.length - 2));
  const k = r();
  if (k < 0.34) return w.slice(0, i) + w.slice(i + 1);
  if (k < 0.67) return w.slice(0, i) + w[i] + w.slice(i);
  return w.slice(0, i - 1) + w[i] + w[i - 1] + w.slice(i + 1);
}

function merge(a: Labels, b: Labels): Labels {
  const out: Labels = { ...a };
  if (b.genre) out.genre = b.genre;
  if (b.energy) out.energy = b.energy;
  if (b.tempo) out.tempo = b.tempo;
  if (b.scale) out.scale = b.scale;
  for (const k of ['moods', 'want', 'not', 'flags'] as const) {
    const v = [...new Set([...((a[k] as string[]) ?? []), ...((b[k] as string[]) ?? [])])];
    if (v.length) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

const GENRE_NAMES: [string, string][] = BEAT_PROFILES.flatMap((p) =>
  [...p.words, ...(GENRE_EXTRA[p.def.id] ?? [])].filter((w) => !/[’()]/.test(w)).map((w) => [p.def.id, w] as [string, string]),
);
const EDM = new Set(
  BEAT_PROFILES.filter((p) => p.def.id.startsWith('d-') || ['house', 'trap', 'dnb', 'reggaeton', 'pop', 'boom-bap', 'disco'].includes(p.def.id)).map(
    (p) => p.def.id,
  ),
);

/** A word that isn't one ("zorbly", "fentaq"). */
export function madeUpWord(r: Rnd): string {
  const c = 'bcdfghjklmnprstvwxz',
    v = 'aeiouy';
  let w = '';
  const n = 2 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) w += pick(r, [...c]) + pick(r, [...v]) + (r() < 0.4 ? pick(r, [...c]) : '');
  return w;
}

/** One made-up request. */
export function makeExample(r: Rnd): Example {
  const parts: { text: string; neg?: boolean }[] = [];
  let labels: Labels = {};
  if (r() < 0.85) {
    // EDM-type beats three times as often as the other starters.
    let g: [string, string];
    do g = pick(r, GENRE_NAMES);
    while (!EDM.has(g[0]) && r() < 0.6);
    labels.genre = g[0];
    labels = merge(labels, IMPLIED[g[1]] ?? {});
    parts.push({ text: g[1] });
  }
  const moodCount = r() < 0.45 ? 0 : r() < 0.7 ? 1 : 2;
  for (let i = 0; i < moodCount; i++) {
    const m = pick(r, MOODS);
    labels = merge(labels, { moods: [m] });
    parts.unshift({ text: pick(r, MOOD_SYN[m]) });
  }
  if (r() < 0.3) {
    const e = pick(r, [5, 5, 4, 4, 3, 2, 2, 1]);
    labels.energy = e;
    parts.push({ text: pick(r, ENERGY_SYN[e]!) });
  }
  if (r() < 0.2) {
    const t = r() < 0.5 ? 'fast' : 'slow';
    labels.tempo = t;
    parts.push({ text: pick(r, TEMPO_SYN[t]) });
  } else if (r() < 0.35)
    parts.push({ text: pick(r, ['', 'at ', '', '@ ']) + String(70 + Math.floor(r() * 110)) + pick(r, [' bpm', ' bpm', '', 'bpm', ' beats per minute']) });
  if (r() < 0.3) {
    const s = r() < 0.6 ? 'minor' : 'major';
    labels.scale = s;
    const k = pick(r, KEYS);
    parts.push({ text: pick(r, [...SCALE_SYN[s], `in ${k} ${s}`, `${k} ${s}`, s === 'minor' ? `${k}m` : `${k} major`, `key of ${k} ${s}`]) });
  }
  const wantCount = r() < 0.4 ? 0 : r() < 0.65 ? 1 : r() < 0.9 ? 2 : 3;
  const ids = Object.keys(INS_SYN);
  for (let i = 0; i < wantCount; i++) {
    const id = pick(r, ids);
    labels = merge(labels, { want: [id] });
    parts.push({ text: pick(r, ['', '', 'with ', 'and ', 'plus ', 'lots of ', 'some ', 'add ']) + pick(r, INS_SYN[id]!) });
  }
  if (r() < 0.28) {
    const id = pick(r, ids);
    if (!labels.want?.includes(id)) {
      labels = merge(labels, { not: [id] });
      parts.splice(Math.floor(r() * (parts.length + 1)), 0, {
        text: `${pick(r, NEG)} ${pick(r, INS_SYN[id]!)}${pick(r, ['', '', ' please', ' at all'])}`,
        neg: true,
      });
    }
  }
  for (const f of ['bigDrop', 'buildUp', 'halfTime', 'noIntro', 'noEnding'] as Flag[]) {
    if (r() < (f === 'bigDrop' ? 0.18 : 0.08)) {
      labels = merge(labels, { flags: [f] });
      parts.push({ text: pick(r, ['', '', 'with a ', 'and a ', 'with ']) + pick(r, FLAG_SYN[f]) });
    }
  }
  if (r() < 0.06) parts.push({ text: pick(r, FLAG_NEG), neg: true });
  if (r() < 0.25) parts.splice(Math.floor(r() * (parts.length + 1)), 0, { text: pick(r, NOISE) });
  // Made-up words mean nothing: the model must not guess from how they look.
  if (r() < 0.12) parts.splice(Math.floor(r() * (parts.length + 1)), 0, { text: madeUpWord(r) });
  // Shuffle a little: most requests start with the mood or the kind, but not all.
  if (r() < 0.3 && parts.length > 1) parts.push(parts.shift()!);
  let text = '';
  // A "no …" part needs a break after it, so the next words aren't turned around too.
  parts.forEach((p, i) => {
    // After a "no …" part, a break, so the next words aren't turned around too.
    const joint = i === 0 ? '' : parts[i - 1]!.neg ? pick(r, [', ', ', ', ' but ', ' and ', '. ']) : pick(r, [' ', ' ', ' ', ', ', ' and ', ' with ']);
    text += joint + p.text;
  });
  text = [pick(r, OPEN), text, pick(r, NOUN), pick(r, TAIL)].filter(Boolean).join(' ');
  if (r() < 0.25)
    text = text
      .split(' ')
      .map((w) => (r() < 0.12 ? slip(r, w) : w))
      .join(' ');
  if (r() < 0.3) text = text.replace(/^./, (c) => c.toUpperCase());
  return { text: text.replace(/\s+/g, ' ').trim(), labels };
}

export function makeCorpus(n: number, seed: number): Example[] {
  const r = rng(seed);
  return Array.from({ length: n }, () => makeExample(r));
}

/**
 * Requests written by hand, each with what it means:
 *   g:genre  m:mood  e:energy  t:fast|slow  s:minor|major  +sound  -sound(not wanted)  f:flag
 */
export const HAND: readonly string[] = [
  'festival EDM 128 bpm big drop in A minor => g:d-big-room s:minor f:bigDrop',
  'dark trap 140 with 808 => g:trap m:dark +808',
  'deep house groovy => g:d-deep-house m:groovy',
  'uplifting trance => g:d-trance m:uplifting',
  'emotional future bass with vocal chops => g:d-future-bass m:emotional +vocal-chop',
  'aggressive dubstep wobble bass => g:d-dubstep m:aggressive +wobble',
  'make me a chill lofi beat with rhodes and no drums => g:boom-bap m:chill +rhodes',
  'tech house but no vocals => g:d-tech-house -vocal-chop',
  'something for sunrise at a beach club, deep and warm => g:house m:chill',
  'hard techno 140 warehouse rave => g:d-techno m:aggressive',
  'euphoric hardstyle with a huge kick and screaming lead => g:d-hardstyle m:uplifting +lead',
  'big room drop like a festival main stage => g:d-big-room f:bigDrop',
  'melodic techno, dark, arps, no vocals => g:d-melodic-techno m:dark +arp -vocal-chop',
  'afro house with marimba and shakers => g:d-afro-house +marimba',
  'liquid dnb with piano and strings => g:dnb +piano +strings',
  'jump up drum and bass with a reese => g:dnb +reese',
  'neurofunk dark and filthy => g:dnb m:dark m:aggressive',
  'reggaeton dembow perreo 95 => g:reggaeton',
  'radio pop song happy summer vibe => g:pop m:uplifting',
  'nu disco with funky guitar and strings => g:disco m:groovy +guitar +strings',
  'progressive house emotional piano build up => g:d-progressive-house m:emotional +piano f:buildUp',
  'future house bouncy with plucks => g:d-progressive-house m:groovy +pluck',
  'riddim heavy wubs no melody => g:d-dubstep m:aggressive +wobble',
  'psytrance rolling bass fast => g:d-trance m:groovy t:fast',
  'chill deep house sunset with sax and rhodes => g:d-deep-house m:chill +rhodes',
  'kawaii future bass bells and supersaws => g:d-future-bass +bells +supersaw',
  'minimal tech house groovy no piano => g:d-tech-house m:groovy -piano',
  'trap beat with bells and 808s, no vocals => g:trap +bells +808 -vocal-chop',
  'uk drill dark sliding 808 => g:trap m:dark +808',
  'boom bap old school hip hop with piano => g:boom-bap +piano',
  'dreamy lofi with guitar slow => g:boom-bap m:emotional +guitar t:slow',
  'festival anthem with supersaw leads and a big drop => g:d-big-room m:uplifting +supersaw f:bigDrop',
  'edm banger high energy => g:d-big-room m:aggressive e:5',
  'dubstep but no wobble, more growls => g:d-dubstep -wobble +growl',
  'techno without the acid line => g:d-techno -acid',
  'acid techno 303 squelch => g:d-techno +acid',
  'sad piano ballad slow => g:ballad m:emotional +piano t:slow',
  'rock beat with guitars energetic => g:rock +guitar e:5',
  'salsa with brass => g:salsa +brass',
  'bossa nova gentle with nylon guitar => g:bossa e:2 +guitar',
  'country with guitar happy => g:country m:uplifting +guitar',
  'reggae chill organ => g:reggae m:chill +organ',
  'afrobeat with horns groovy => g:afrobeat m:groovy +brass',
  'waltz with strings => g:waltz +strings',
  'tango dramatic => g:tango',
  'funk with slap bass and brass => g:funk m:groovy +brass',
  'house music with organ bass 90s => g:house +organ',
  'classic chicago house with piano stabs => g:house +stab',
  'rave piano house 90s => g:house +house-piano',
  'hoover rave techno => g:d-techno +hoover',
  'deep house without vocals in F minor => g:d-deep-house -vocal-chop s:minor',
  'uplifting trance 138 with arps in A major => g:d-trance m:uplifting +arp s:major',
  'progressive house no intro, straight into the drop => g:d-progressive-house f:noIntro f:bigDrop',
  'looping tech house groove, no ending => g:d-tech-house m:groovy f:noEnding',
  'dark melodic techno 124 no drums intro => g:d-melodic-techno m:dark',
  'trap with half time drums and choir => g:trap f:halfTime +choir',
  'cinematic dubstep with strings and choir => g:d-dubstep +strings +choir',
  'hardstyle reverse bass aggressive no piano => g:d-hardstyle m:aggressive -piano',
  'gentle ambient deep house => g:d-deep-house m:chill e:2',
  'super quiet background lofi => g:boom-bap e:1',
  'medium energy house groove => g:house e:3 m:groovy',
  'punchy tech house driving => g:d-tech-house e:4',
  'fast dnb with risers => g:dnb t:fast f:buildUp',
  'slow emotional future bass => g:d-future-bass t:slow m:emotional',
  'afro tech tribal drums dark => g:d-afro-house m:dark',
  'big room with brass stabs and a hard drop => g:d-big-room +brass f:bigDrop',
  'electro house dirty bass => g:d-big-room m:aggressive',
  'garage house with organ => g:d-deep-house +organ',
  'jungle with breaks and sub bass => g:dnb +sub',
  'moombahton bouncy => g:reggaeton m:groovy',
  'latin trap with 808 => g:reggaeton +808',
  'dance pop with plucks and vocal chops => g:pop +pluck +vocal-chop',
  'feel good disco with strings => g:disco m:uplifting +strings',
  'lofi hip hop chill with rhodes, no 808 => g:boom-bap m:chill +rhodes -808',
  'hip hop beat hard 808s => g:boom-bap m:aggressive +808',
  'trap no 808 just sub => g:trap -808 +sub',
  'I want a dark dubstep track, without vocals and without piano => g:d-dubstep m:dark -vocal-chop -piano',
  'make an upbeat house track for a party => g:house e:4',
  'give me something euphoric with supersaws and a massive build up => m:uplifting +supersaw f:buildUp',
  'something chill with keys => m:chill +piano',
  'dark and heavy, 150 bpm, lots of growls => m:dark m:aggressive +growl',
  'happy bouncy beat with marimba => m:uplifting m:groovy +marimba',
  'sad song with strings and piano in D minor => m:emotional +strings +piano s:minor',
  'gimme a tekno banger => g:d-techno m:aggressive e:5',
  'dupstep with filthy wubs => g:d-dubstep m:aggressive +wobble',
  'progresive hous with plucks => g:d-progressive-house +pluck',
  'tranc with arpegios => g:d-trance +arp',
  'hardsytle kick and screeching lead => g:d-hardstyle +lead',
  'drumnbass rolling liquid => g:dnb m:groovy',
  'deephouse late night smooth => g:d-deep-house m:chill',
  'futurebass kawaii chimes => g:d-future-bass +bells',
  'melodic tekno hypnotic arps => g:d-melodic-techno +arp',
  'afrohouse percussion groove => g:d-afro-house m:groovy',
  'reggeaton beat => g:reggaeton',
  'techhouse bumpin no vocals => g:d-tech-house m:groovy -vocal-chop',
  'big rooom festival drop => g:d-big-room f:bigDrop',
  'lofi chillhop with guitar => g:boom-bap m:chill +guitar',
  'trap music dark with choirs => g:trap m:dark +choir',
  'chill out with electric piano => m:chill +rhodes',
  'energetic edm with risers and a sick drop => g:d-big-room e:5 f:buildUp f:bigDrop',
  'without vocals, deep house, mellow => g:d-deep-house -vocal-chop m:chill',
  'no supersaw please, techno => g:d-techno -supersaw',
  'house with piano but no organ => g:house +piano -organ',
  'dubstep growl bass, no wobble => g:d-dubstep +growl -wobble',
  'trance without arps with strings => g:d-trance -arp +strings',
  'dnb no reese with sub bass => g:dnb -reese +sub',
  'skip the intro, just a hard techno loop => g:d-techno f:noIntro f:noEnding',
  'straight in, no outro, big room => g:d-big-room f:noIntro f:noEnding',
  'halftime dnb dark => g:dnb f:halfTime m:dark',
  'house in half time => g:house f:halfTime',
  'spooky trap with music box => g:trap m:dark +bells',
  'triumphant hardstyle anthem => g:d-hardstyle m:uplifting',
  'nostalgic synth pop with arps => g:pop m:emotional +arp',
  'bittersweet melodic house with plucks => g:d-melodic-techno m:emotional +pluck',
  'angry riddim => g:d-dubstep m:aggressive',
  'calm afro house with kalimba => g:d-afro-house m:chill +marimba',
  'jazzy house with rhodes => g:house m:groovy +rhodes',
  'cozy lofi with vinyl and keys => g:boom-bap m:chill +piano',
  'savage drill beat => g:trap m:aggressive',
  'peak time techno, driving, no melody => g:d-techno e:5',
  'gentle deep house sunday morning => g:d-deep-house e:2 m:chill',
  'mysterious melodic techno with choir pads => g:d-melodic-techno m:dark +choir',
  'tropical house with marimba happy => g:house +marimba m:uplifting',
  'stadium edm with horns => g:d-big-room +brass',
  'vocal trance with supersaws => g:d-trance +vocal-chop +supersaw',
  'organic house with guitar, chill => g:d-melodic-techno +guitar m:chill',
  'chicago house with stabs and organ, groovy => g:house +stab +organ m:groovy',
  'uk garage shuffle with vocal chops => g:house m:groovy +vocal-chop',
  'hard dance euphoric with a big build => g:d-hardstyle m:uplifting f:buildUp',
  'brostep filthy no strings => g:d-dubstep m:aggressive -strings',
  'polka happy => g:polka m:uplifting',
  'march with brass => g:march +brass',
  'funky disco house with guitars and brass => g:disco m:groovy +guitar +brass',
  'dreamy future bass in E major => g:d-future-bass m:emotional s:major',
  'sinister dnb 174 with reese and no piano => g:dnb m:dark +reese -piano',
  'smooth deep house with sub bass and no vocals => g:d-deep-house m:chill +sub -vocal-chop',
  'bright pop with bells and piano => g:pop m:uplifting +bells +piano',
  'hype trap with 808 slides and no choir => g:trap e:5 +808 -choir',
];

/** "g:x m:y …" back to labels. */
export function parseLabels(s: string): Labels {
  const l: Labels = {};
  for (const tok of s.trim().split(/\s+/)) {
    const [k, v] = tok.includes(':') ? (tok.split(':') as [string, string]) : [tok[0]!, tok.slice(1)];
    if (k === 'g') l.genre = v;
    else if (k === 'm') l.moods = [...(l.moods ?? []), v as Mood];
    else if (k === 'e') l.energy = Number(v);
    else if (k === 't') l.tempo = v as 'fast' | 'slow';
    else if (k === 's') l.scale = v as 'minor' | 'major';
    else if (k === '+') l.want = [...(l.want ?? []), v];
    else if (k === '-') l.not = [...(l.not ?? []), v];
    else if (k === 'f') l.flags = [...(l.flags ?? []), v as Flag];
  }
  return l;
}

export const handExamples = (): Example[] =>
  HAND.map((line) => {
    const [text, labels] = line.split(' => ') as [string, string];
    return { text, labels: parseLabels(labels) };
  });

/** The hand-written requests, split: two in three to learn from, one in three to test with. */
export function handSplit(): { train: Example[]; test: Example[] } {
  const all = handExamples();
  return { train: all.filter((_, i) => i % 3 !== 2), test: all.filter((_, i) => i % 3 === 2) };
}

/** Every word the model learned a meaning for (made-up and filler words left out). */
export function vocabulary(): string[] {
  const phrases = [
    ...GENRE_NAMES.map(([, w]) => w),
    ...Object.keys(IMPLIED),
    ...Object.values(MOOD_SYN).flat(),
    ...Object.values(ENERGY_SYN).flat(),
    ...Object.values(TEMPO_SYN).flat(),
    ...Object.values(SCALE_SYN).flat(),
    ...Object.values(INS_SYN).flat(),
    ...Object.values(FLAG_SYN).flat(),
    ...FLAG_NEG,
    ...HAND.map((l) => l.split(' => ')[0]!),
  ];
  return [...new Set(phrases.flatMap((p) => words(p)))].filter((w) => !/^\d+$/.test(w) || ['808', '303', '909'].includes(w)).sort();
}

/** Words the model saw that mean nothing for the beat ("please", "car"). */
export const fillerWords = (): string[] => [...new Set([...OPEN, ...NOUN, ...TAIL, ...NOISE, ...NEG].flatMap((p) => words(p)))].sort();
