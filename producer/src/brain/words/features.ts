// How Lumora's own word model reads text: words, pairs of words and pieces of
// words (so "dubsetp" and "dub step" still look like "dubstep"), each hashed
// into one of FEATURES slots. Words after "no", "without", "not"… are marked
// as wanted out ("no 808" is the opposite of "808"). The same code runs in
// training (producer/tools/brain) and in the app, so they always agree.

export const FEATURES = 8192;

/** Words that turn what follows around ("no 808", "without vocals", "don't want piano"). */
const NEGATORS = new Set([
  'no',
  'without',
  'not',
  'dont',
  'never',
  'minus',
  'skip',
  'ditch',
  'lose',
  'zero',
  'avoid',
  'exclude',
  'excluding',
  'none',
  'nothing',
  'remove',
  'nah',
  'doesnt',
  'isnt',
  'shouldnt',
  'wont',
  'cant',
]);
/** Words that end what a negator turns around. */
const BREAKS = new Set(['but', 'with', 'and', 'plus', 'just', 'only', 'yes', 'add', 'more', 'lots', 'some', 'keep', 'use', 'using', 'want', 'have']);
/** Words a negator reaches past ("no real drums", "without any vocals"). */
const SKIP = new Set(['any', 'the', 'a', 'an', 'real', 'big', 'heavy', 'extra', 'more', 'of', 'that', 'those', 'too', 'much', 'many']);

/** Lower case, accents off, "&" and "'" kept inside words. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’`]/g, "'")
    .replace(/n't\b/g, 'nt')
    .replace(/don't|dont|do not/g, 'dont')
    .replace(/\bw\/o\b/g, 'without')
    .replace(/\bw\//g, 'with ');
}

/** The words of `text`, with "," for each break in a sentence (commas, full stops, "but"). */
function tokens(text: string): string[] {
  return (
    normalize(text)
      .match(/[a-z0-9#&']+|[,.;:!?/()]/g)
      ?.map((w) => (/^[a-z0-9#&']/.test(w) ? w.replace(/^'+|'+$/g, '') : ','))
      .filter(Boolean) ?? []
  );
}

export function words(text: string): string[] {
  return tokens(text).filter((w) => w !== ',');
}

/** Each word with whether a negator before it turns it around. */
export function marked(text: string): { w: string; neg: boolean }[] {
  const ws = tokens(text);
  const out: { w: string; neg: boolean }[] = [];
  let left = 0;
  for (const w of ws) {
    if (w === ',') {
      left = 0;
      continue;
    }
    if (NEGATORS.has(w)) {
      left = 3;
      out.push({ w, neg: false });
      continue;
    }
    if (BREAKS.has(w)) left = 0;
    const neg = left > 0;
    if (left > 0 && !SKIP.has(w)) left--;
    out.push({ w, neg });
  }
  return out;
}

/** FNV-1a, 32 bits. */
export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Numbers say nothing a rule doesn't read better; they become a coarse class. */
function wordToken(w: string): string {
  if (/^\d+$/.test(w)) {
    if (w === '808' || w === '303' || w === '909') return w;
    const n = Number(w);
    if (n >= 50 && n <= 220) return '#tempo';
    return '#num';
  }
  return w;
}

export interface Features {
  idx: Int32Array;
  val: Float32Array;
}

/** The features of `text`: slot and weight, summed per slot. */
export function features(text: string): Features {
  const m = marked(text).map((x) => ({ w: wordToken(x.w), neg: x.neg }));
  const acc = new Map<number, number>();
  const add = (key: string, v: number) => {
    const i = hash(key) % FEATURES;
    acc.set(i, (acc.get(i) ?? 0) + v);
  };
  m.forEach(({ w, neg }, i) => {
    const p = neg ? '!' : '';
    add(`w:${p}${w}`, 1);
    // Pieces of the word (3 and 4 letters, with its edges), together worth about one word.
    const s = `<${w}>`;
    const grams: string[] = [];
    if (w.length > 2 && !w.startsWith('#')) for (const n of [3, 4]) for (let k = 0; k + n <= s.length; k++) grams.push(s.slice(k, k + n));
    for (const g of grams) add(`c:${p}${g}`, 1 / Math.sqrt(grams.length));
    const next = m[i + 1];
    if (next) add(`b:${p}${w}_${next.neg ? '!' : ''}${next.w}`, 0.8);
    // Words run together or split apart ("dub step", "bigroom").
    if (next && w.length + next.w.length <= 12) add(`w:${p}${w}${next.w}`, 0.5);
  });
  if (!m.length) add('#empty', 1);
  const n = Math.sqrt(Math.max(1, m.length));
  const idx = Int32Array.from(acc.keys());
  const val = Float32Array.from(acc.values(), (v) => v / n);
  return { idx, val };
}

/** Slots of a single word's own word features (for the personal adjustments). */
export function wordSlots(text: string): number[] {
  return [...new Set(marked(text).map(({ w, neg }) => hash(`w:${neg ? '!' : ''}${wordToken(w)}`) % FEATURES))];
}
