// Reading a request with Lumora's own word model, the words this person has
// taught it, and the rules in app/describe.ts together. The rules are exact
// about what they know (a tempo, a key, a named kind of beat); the model
// understands slang, typing slips and "no …"; taught words come first.
// Everything runs on this device.

import { beatProfile } from '../../app/beatProfiles';
import { INSTRUMENTS, MOODS, parseBeat, type Mood, type ParsedBrief } from '../../app/describe';
import { marked, normalize, words } from './features';
import { readLabels, type Labels } from './labels';
import { predict, type WordModel } from './model';

/** A word (or a few) taught on this device, and what it means. */
export interface TaughtWord {
  /** Lower case, as typed ("bangin", "sunrise set"). */
  word: string;
  genre?: string;
  mood?: Mood;
  energy?: number;
  tempo?: 'slow' | 'fast';
  instrument?: string;
  /** Means nothing for the beat (stop showing it). */
  nothing?: true;
  taught: number;
}

/** What a request asks for, and how sure the reader is of each part. */
export interface BeatIntent {
  labels: Labels;
  sure: Record<string, number>;
  /** Taught words found in the request. */
  taught: string[];
}

/** Each taught word found in `text` as whole words, and whether a "no …" turns it around. */
function taughtIn(text: string, taught: readonly TaughtWord[]): { t: TaughtWord; neg: boolean }[] {
  const m = marked(text);
  const out: { t: TaughtWord; neg: boolean }[] = [];
  for (const t of taught) {
    const ws = words(t.word);
    if (!ws.length) continue;
    for (let i = 0; i + ws.length <= m.length; i++)
      if (ws.every((w, k) => m[i + k]!.w === w)) {
        out.push({ t, neg: m[i]!.neg });
        break;
      }
  }
  return out;
}

/** The model's reading of `text`, with taught words laid over it. */
export function understand(text: string, model: WordModel | null, taught: readonly TaughtWord[] = []): BeatIntent {
  const r = model ? readLabels(model.heads, predict(model, known(model, text))) : { labels: {} as Labels, sure: {} as Record<string, number> };
  const labels: Labels = { ...r.labels };
  const sure = { ...r.sure };
  const found = taughtIn(text, taught);
  for (const { t, neg } of found) {
    if (t.genre) {
      labels.genre = t.genre;
      sure.genre = 1;
    }
    if (t.mood && !neg) {
      labels.moods = [...new Set([...(labels.moods ?? []), t.mood])];
      sure[`mood:${t.mood}`] = 1;
    }
    if (t.energy) {
      labels.energy = t.energy;
      sure.energy = 1;
    }
    if (t.tempo) {
      labels.tempo = t.tempo;
      sure.tempo = 1;
    }
    if (t.instrument) {
      const k = neg ? 'not' : 'want';
      const other = neg ? 'want' : 'not';
      labels[k] = [...new Set([...(labels[k] ?? []), t.instrument])];
      labels[other] = labels[other]?.filter((x) => x !== t.instrument);
      sure[`${k}:${t.instrument}`] = 1;
    }
  }
  return { labels, sure, taught: found.map((f) => f.t.word) };
}

/**
 * `text` with the words the model never learned left out: how a made-up word
 * looks says nothing, and the model would only guess. Typing slips of words
 * it knows stay.
 */
export function known(model: WordModel, text: string): string {
  return text.replace(/[A-Za-z0-9#&'’]+/g, (w) => {
    const n = normalize(w).replace(/'/g, '');
    return model.filler.has(n) || knows(model, n) || !/[a-z]/.test(n) ? w : '';
  });
}

/** Words that never say anything about a beat (not shown as words to teach). */
const FILLER = new Set(
  'a an the i im me my we our you your it its is are was be been for of to in on at by from with and or but so as if than then this that these those some any just only very really pretty kinda sorta quite more less most lots lot bit little make made making create build give get got want wants need needs like likes love would could should can will please pls thanks thx thank yo hey hi ok okay something anything thing one ones type kind style vibe vibes feel feeling sound sounds sounding beat beats track tracks song songs tune tunes music bpm tempo key no not without dont never none nothing also too much many even still into out up down over off all every each new old good great nice cool'.split(
    ' ',
  ),
);

const ENERGY_WORD: Record<number, string> = { 5: 'high energy', 4: 'driving', 2: 'gentle' };
const FLAG_WORD = { halfTime: 'half time', bigDrop: 'big drop', buildUp: 'build up', noIntro: 'no intro', noEnding: 'no ending' } as const;

export interface Understood extends ParsedBrief {
  /** Words neither the rules, the model nor taught words understood (to teach). */
  unknown: string[];
  intent: BeatIntent;
}

/** Letters apart (a letter left out, added, changed or two swapped), up to `max` (more gives max + 1). */
export function wordDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  return d[a.length]![b.length]!;
}

/** Whether the model learned `w` (or it's a typing slip of a word it learned). */
function knows(model: WordModel, w: string): boolean {
  if (model.vocab.has(w)) return true;
  if (w.length < 5) return false;
  const max = w.length >= 8 ? 2 : 1;
  for (const v of model.vocab) if (Math.abs(v.length - w.length) <= max && wordDistance(v, w, max) <= max) return true;
  return false;
}

/**
 * The brief for a request: the rules' reading, filled in and corrected by the
 * model and taught words. Without a model (still loading) it is the rules'
 * reading with taught words.
 */
export function understandBeat(text: string, model: WordModel | null, taught: readonly TaughtWord[] = []): Understood {
  const rules = parseBeat(text);
  const intent = understand(text, model, taught);
  const l = intent.labels;
  const sureOf = (k: string) => intent.sure[k] ?? 0;
  const extra: string[] = [];
  // The kind of beat: a name the rules found stays, unless a taught word says otherwise.
  const taughtGenre = taughtIn(text, taught).some(({ t }) => t.genre);
  if (l.genre && (taughtGenre || (!rules.heard.genre && sureOf('genre') >= 0.5))) extra.push(beatProfile(l.genre).words[0]!);
  for (const m of l.moods ?? []) if (!rules.brief.moods.includes(m)) extra.push(m);
  if (l.tempo && !rules.heard.tempo) extra.push(l.tempo);
  if (l.scale && !rules.heard.scale) extra.push(l.scale);
  if (l.energy && !rules.heard.energy && ENERGY_WORD[l.energy]) extra.push(ENERGY_WORD[l.energy]!);
  // Both "wanted" and "not wanted": the surer one.
  const not = new Set((l.not ?? []).filter((id) => !(l.want ?? []).includes(id) || sureOf(`not:${id}`) > sureOf(`want:${id}`)));
  for (const id of l.want ?? []) {
    const ins = INSTRUMENTS.find((i) => i.id === id);
    if (ins && !not.has(id) && !rules.brief.instruments.includes(id)) extra.push(ins.words[0]!);
  }
  for (const f of l.flags ?? []) extra.push(FLAG_WORD[f]);

  // Taught genre words go first so the longest-name rule can't pass them by.
  const read = extra.length ? parseBeat(`${text} , ${extra.join(' , ')}`) : rules;
  const brief = { ...read.brief, moods: MOODS.filter((m) => read.brief.moods.includes(m)) };
  const heard = { ...read.heard };
  if (taughtGenre && l.genre && brief.genre !== l.genre) {
    const p = beatProfile(l.genre);
    brief.genre = p.def.id;
    brief.tempo = rules.heard.tempo ? brief.tempo : p.def.tempo;
    heard.genre = true;
  }
  if (l.energy && !rules.heard.energy && !ENERGY_WORD[l.energy]) {
    brief.energy = l.energy;
    heard.energy = true;
  }
  // "No vocals" is not a request for vocals.
  if (not.size) {
    brief.instruments = brief.instruments.filter((id) => !not.has(id));
    if (!brief.instruments.length) delete heard.instruments;
  }
  // "No drop", "without a build-up".
  const t = normalize(text);
  const noDrop = /\b(?:no|without|dont want|skip)\s+(?:a\s+|the\s+|any\s+|big\s+)?drops?\b/.test(t);
  const noBuild = /\b(?:no|without|dont want|skip)\s+(?:a\s+|the\s+|any\s+)?(?:build[\s-]?ups?|builds?|risers?)\b/.test(t);
  if (noDrop) {
    brief.bigDrop = false;
    heard.bigDrop = true;
  }
  if (noBuild) {
    brief.buildUp = false;
    heard.buildUp = true;
  }

  // Words nothing understood: offered to be taught.
  const taughtWords = new Set(taught.flatMap((x) => words(x.word)));
  const unknown = rules.unused.filter((w) => {
    const n = normalize(w);
    if (FILLER.has(n) || taughtWords.has(n) || /^\d+$/.test(n) || n.length < 2) return false;
    return !model || !knows(model, n);
  });
  return { brief, heard, unused: rules.unused, unknown, intent };
}
