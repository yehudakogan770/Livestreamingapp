// The 12 Pesukim (mirrors crates/engine/src/pesukim.rs): words, moving
// through them, and which Pesukim input the controls are about.

import type { Pesukim } from './types/Pesukim';
import type { PesukimLook } from './types/PesukimLook';
import type { PesukimPlace } from './types/PesukimPlace';
import type { ScreenId } from './types/ScreenId';
import type { Show } from './types/Show';
import type { Pasuk } from './types/Pasuk';
import type { Action } from './types/Action';
import { OLD_ENGLISH, PHRASES, SENSE, TWELVE_PESUKIM } from './pesukimText';

export const PESUKIM = 12;

/** "Add next word": at most this many words join the one being said. */
export const MAX_ADDED = 3;

/** Whether word `i` is being said now (the word, and any added to it). */
export const isNow = (pl: PesukimPlace, i: number) => i >= pl.word && i <= pl.word + (pl.added || 0);

/** A Pesukim input's data (the input kind without its `type`). */
export type PesukimData = Pesukim;

/** The words shown one step at a time; a plain hyphen joins words shown together (but "G-d" stays as it is). */
export function wordsOf(text: string): string[] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((w) =>
      w
        .replace(/G-d/g, 'G\0d')
        .replace(/-/g, ' ')
        .replace(/G\0d/g, 'G-d')
        // No colons on screen (the two dots after "shene'emar:"); the word count stays the same as the engine's.
        .replace(/[:׃]/g, ''),
    );
}

export function defaultLook(): PesukimLook {
  return {
    mode: 'bar',
    keepSaid: false,
    showName: true,
    showTranslit: true,
    showEnglish: true,
    design: 'gold',
    barImage: '',
    barWords: 'one',
    outlineColor: '#000000',
    plain: false,
    barIn: 'rise',
    showNumber: false,
    background: '#15213a',
    behind: null,
    textColor: '#ffe39e',
    size: 22,
    barSize: 50,
    font: 'Frank Ruhl Libre',
    wordChange: 'fade',
    autoMs: null,
  };
}

/** Who says a pasuk: the first child and any more, each with their school. */
export type Children = Pick<Pasuk, 'child' | 'school' | 'more'>;
const NO_CHILDREN: Children = { child: '', school: '', more: [] };
/** How many more children can say a pasuk with the first (the engine's MAX_MORE_CHILDREN). */
export const MAX_MORE_CHILDREN = 7;

/** The twelve, filled in (Hebrew, how it sounds, what it means); `children` keeps the names and schools already typed, `videos` the videos chosen between them. */
export function standardPesukim(children: Children[] = [], videos: (string | null)[] = []): Pasuk[] {
  return TWELVE_PESUKIM.map((t, i) => {
    const c = children[i] ?? NO_CHILDREN;
    return { child: c.child, school: c.school, more: c.more.map((k) => ({ ...k })), ...t, videoBefore: videos[i] ?? null };
  });
}

/** Every child saying a pasuk with a name typed, in order, with their schools. */
export function kidsOf(p: Children | undefined): { name: string; school: string }[] {
  if (!p) return [];
  return [{ name: p.child, school: p.school ?? '' }, ...(p.more ?? [])].map((k) => ({ name: k.name.trim(), school: k.school.trim() })).filter((k) => k.name);
}

/** "Mendel", "Mendel and Chaya", "Mendel, Chaya and Levi". */
function joinNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The names of the children saying a pasuk, as one line (empty for none). */
export function namesOf(p: Children | undefined): string {
  return joinNames(kidsOf(p).map((k) => k.name));
}

/**
 * How big the names come up before a pasuk, as a share of the usual size:
 * a little smaller with a school line under them, so the card stays the same
 * height either way. (Where it is drawn, many names also shrink to fit across.)
 */
export function introScale(school: string): number {
  return school ? 1 : 1.25;
}

/** Their schools, as one line: each school once, in order (empty for none). */
export function schoolsOf(p: Children | undefined): string {
  return [
    ...new Set(
      kidsOf(p)
        .map((k) => k.school)
        .filter(Boolean),
    ),
  ].join(' · ');
}

/** Word meanings that were missing in earlier versions, with what replaced them. */
const FIXED_ENGLISH: [string, string][] = [
  ['All Israel have _ a-share', 'All Israel there-is to-them a-share'],
  ['a-home _ in-this-lowest-world.', 'a-home this in-the-lowest-world.'],
  ['should _ rejoice in-the-joy-of', 'it-is-for him to-rejoice in-the-joy-of'],
];

/** Just the words: no commas, periods, colons or end-of-pasuk marks. */
export const bareWords = (s: string) =>
  s
    .replace(/[,.:;׃׀—–!?]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Which of the twelve this is (by its words, whatever punctuation an earlier version had), or -1. */
const twelveIndex = (text: string) => {
  const words = bareWords(text);
  return TWELVE_PESUKIM.findIndex((t) => t.text === words);
};

/** The list with the earlier versions' missing word meanings filled in, or null when nothing changes. */
export function withFixedMeanings(list: Pasuk[]): Pasuk[] | null {
  let changed = false;
  const out = list.map((p) => {
    let english = p.english;
    for (const [old, now] of FIXED_ENGLISH) english = english.replace(old, now);
    const i = twelveIndex(p.text);
    // An earlier version's word meanings for one of the twelve: today's, which read better.
    if (i >= 0 && english === OLD_ENGLISH[i]) english = TWELVE_PESUKIM[i]!.english;
    // One of the twelve shows just the words (earlier versions had commas and periods).
    const text = i >= 0 ? TWELVE_PESUKIM[i]!.text : p.text;
    const translit = i >= 0 ? bareWords(p.translit) : p.translit;
    if (i >= 0) english = bareWords(english);
    if (english === p.english && text === p.text && translit === p.translit) return p;
    changed = true;
    return { ...p, text, translit, english };
  });
  return changed ? out : null;
}

export function defaultPesukim(): PesukimData {
  return {
    pesukim: standardPesukim(),
    look: defaultLook(),
    place: { pasuk: 0, word: 0, whole: false, blank: false, intro: false, changedAt: 0, added: 0, started: false },
    between: null,
    aside: false,
    asideAt: 0,
  };
}

const count = (p: PesukimData, n: number) => wordsOf(p.pesukim[n]?.text ?? '').length;

/** This pasuk starts with the child's name. */
export const introFor = (p: PesukimData, n: number) => p.look.showName && kidsOf(p.pesukim[n]).length > 0;

/** What each word means, in step with the Hebrew ("_": none, shown as nothing). */
export const glossesOf = (english: string) => wordsOf(english).map((w) => (w === '_' ? '' : w));

/** The plain-English meanings of words said together, for one of the twelve (none for a pasuk typed in). */
const phrasesOf = (pasuk: Pasuk) => PHRASES[twelveIndex(pasuk.text)] ?? [];

/**
 * What each word means, with the words from `from` to `to` (said together)
 * as plain English: the Hebrew puts words in another order, so their word
 * meanings one after another don't read well. Each stretch that has a
 * meaning of its own shows it on its first word (the others show nothing).
 */
export function meaningsFor(pasuk: Pasuk, from: number, to: number): string[] {
  const out = glossesOf(pasuk.english);
  if (to - from < 2) return out;
  const phrases = phrasesOf(pasuk);
  let i = from;
  while (i < to) {
    let best: [number, number, string] | null = null;
    for (const f of phrases) if (f[0] === i && f[1] <= to && f[1] > i + 1 && (!best || f[1] > best[1])) best = f;
    if (!best) {
      i++;
      continue;
    }
    out[i] = best[2];
    for (let k = i + 1; k < best[1]; k++) out[k] = '';
    i = best[1];
  }
  return out;
}

/**
 * The proper-English runs of one of the twelve (none for a pasuk typed in,
 * or one whose word meanings were changed by hand: those show word by word).
 */
export function senseOf(pasuk: Pasuk): [number, number, string][] | null {
  const i = twelveIndex(pasuk.text);
  if (i < 0 || pasuk.english.trim() !== TWELVE_PESUKIM[i]!.english) return null;
  return SENSE[i] ?? null;
}

/**
 * The English line under the words from `a` to `z`, in step with them (one
 * entry per word, "" for none). For the twelve: each run of words in proper
 * English, put on the word being said when it holds it (so it lights up with
 * it), else on its first word shown. Otherwise the word meanings (`line`: a
 * line of the pasuk, word by word; else words said together as one meaning).
 */
export function englishFor(pasuk: Pasuk, a: number, z: number, place: PesukimPlace, line: boolean): string[] {
  const runs = senseOf(pasuk);
  if (!runs) return line ? glossesOf(pasuk.english) : meaningsFor(pasuk, a, z);
  const out: string[] = new Array<string>(Math.max(z, wordsOf(pasuk.text).length)).fill('');
  for (const [from, to, text] of runs) {
    if (to <= a || from >= z) continue;
    const at = place.word >= from && place.word < to && place.word >= a && place.word < z ? place.word : Math.max(from, a);
    out[at] = out[at] ? `${out[at]} ${text}` : text;
  }
  return out;
}

/** Hebrew letters only (no vowels or marks), to judge how wide words are. */
const letters = (w: string) => w.replace(/[\u0591-\u05C7]/g, '').length;

/**
 * The words in the bar at once: the stretch of the pasuk (in step across the
 * three lines) that holds the word being said, short enough to fit.
 */
export function barChunks(pasuk: Pasuk | undefined): [number, number][] {
  const he = wordsOf(pasuk?.text ?? '');
  const tr = wordsOf(pasuk?.translit ?? '');
  const en = glossesOf(pasuk?.english ?? '');
  const chunks: [number, number][] = [];
  let from = 0;
  let size = [0, 0, 0];
  he.forEach((w, i) => {
    const add = [letters(w) + 1, (tr[i]?.length ?? 0) + 1, (en[i]?.length ?? 0) + 1];
    const next = size.map((n, j) => n + add[j]!);
    // The Hebrew and how it sounds share one line.
    if (i > from && (next[0]! + next[1]! * 0.65 > 44 || next[2]! > 64)) {
      chunks.push([from, i]);
      from = i;
      size = add;
    } else size = next;
  });
  if (he.length) chunks.push([from, he.length]);
  return chunks;
}

/**
 * The words the bar shows: just the word being said (one at a time), or a
 * line of the pasuk around it (chosen per event, and always for "whole pasuk").
 */
export function barRange(p: PesukimData): [number, number] {
  const { place } = p;
  if (!place.whole && p.look.barWords !== 'line') return [place.word, place.word + 1 + (place.added || 0)];
  const chunks = barChunks(p.pesukim[place.pasuk]);
  return chunks.find(([, b]) => place.word < b) ?? chunks[0] ?? [0, 0];
}

/** The bar's built-in designs. Mirrored in PesukimView.css and the recorder. */
export const BAR_DESIGNS = [
  { id: 'gold', name: 'Gold frame', top: '#2a1d06', bottom: '#120c02', edge: '#e8c877', frame: true, radius: 1.8, badge: '#e8c877', badgeText: '#241802' },
  { id: 'royal', name: 'Royal blue', top: '#1d3f8f', bottom: '#0b1d4a', edge: '#ffffff', frame: false, radius: 0, badge: '#ffffff', badgeText: '#0b1d4a' },
  {
    id: 'glass',
    name: 'Glass',
    top: 'rgba(255,255,255,0.22)',
    bottom: 'rgba(255,255,255,0.08)',
    edge: 'rgba(255,255,255,0.6)',
    frame: true,
    radius: 3,
    badge: 'rgba(255,255,255,0.9)',
    badgeText: '#15213a',
  },
  { id: 'night', name: 'Night sky', top: '#2a1552', bottom: '#0b0620', edge: '#b894ff', frame: false, radius: 1.2, badge: '#b894ff', badgeText: '#140a2c' },
  {
    id: 'none',
    name: 'No background',
    top: 'transparent',
    bottom: 'transparent',
    edge: 'transparent',
    frame: false,
    radius: 0,
    badge: 'transparent',
    badgeText: 'transparent',
  },
  {
    id: 'simple',
    name: 'Simple dark',
    top: 'rgba(8,12,20,0.9)',
    bottom: 'rgba(8,12,20,0.9)',
    edge: '#c9a24a',
    frame: false,
    radius: 1.2,
    badge: '#c9a24a',
    badgeText: '#0a0f1c',
  },
] as const;

export type BarDesign = (typeof BAR_DESIGNS)[number];
export const barDesign = (id: string): BarDesign => BAR_DESIGNS.find((d) => d.id === id) ?? BAR_DESIGNS[0];

/** Where the bar sits, in % of the frame height (the frame is 177.8 wide). */
/**
 * The chosen font for the words in English letters (how they sound, the
 * meaning, the names), with a plain font for any letter it doesn't have.
 * Shared by the screens and the recorder.
 */
export const latinFont = (look: PesukimLook) => `"${look.font}", "Segoe UI", system-ui, sans-serif`;

/** The smallest and biggest bar, in % (mirrors pesukim.rs). */
export const MIN_BAR_SIZE = 25;
export const MAX_BAR_SIZE = 100;

/** The bar's size against the frame (1: the full-width bar; it starts at half). */
export const barScale = (look: PesukimLook) => Math.min(MAX_BAR_SIZE, Math.max(MIN_BAR_SIZE, look.barSize ?? 50)) / 100;

export function barLayout(look: PesukimLook) {
  const k = barScale(look);
  const en = look.showEnglish;
  // The Hebrew and how it sounds share the first line; the English is under them.
  const he = 7.4 * k;
  const h = (3.2 + 1.6) * k + he * 1.3 + (en ? 4.4 * k * 1.3 : 0);
  // Not the width of the screen: half of it, in the middle (a 16:9 frame is 177.8 wide).
  const side = 7 + ((177.8 - 14) * (1 - k)) / 2;
  return {
    left: side,
    right: side,
    bottom: 4.5,
    h,
    he,
    tr: 5.2 * k,
    en: 4.4 * k,
    badge: 9 * k,
    /** The badge's number, and its distance from the bar's right end. */
    badgeFont: 4.4 * k,
    badgeInset: 2.2 * k,
    /** Room at the ends for the words (and for the badge when it shows). */
    pad: 3 * k,
    numPad: 13 * k,
    /** Between how it sounds and the Hebrew. */
    sep: 8 * k,
    /** The child's name before their pasuk. */
    intro: 7.2 * k,
  };
}

/**
 * The whole pasuk in the bar (Whole): the Hebrew, how it sounds and the full
 * translation, each on as many lines as it needs. The biggest size that fits
 * (the Hebrew on at most 3 lines) and the bar's height to hold it all, in
 * hundredths of the frame's height. Shared by the screens and the recorder, so
 * both break and size it the same way.
 */
export function wholeLayout(pasuk: Pasuk, look: PesukimLook) {
  const he = wordsOf(pasuk.text).join(' ');
  const tr = look.showTranslit ? wordsOf(pasuk.translit).join(' ') : '';
  const en = look.showEnglish ? pasuk.translation.trim() || glossesOf(pasuk.english).filter(Boolean).join(' ') : '';
  // The room across the bar (a 16:9 frame is 177.8 wide), less the padding.
  const L = barLayout(look);
  const room = 177.8 - L.left - L.right - 2 * L.pad;
  /** About how many lines, at this size (letters are about half as wide as tall). */
  const lines = (text: string, size: number, wide: number) => (text ? Math.max(1, Math.ceil((text.length * size * wide) / room)) : 0);
  const k = barScale(look);
  for (const full of [6.4, 5.8, 5.2, 4.6, 4.1, 3.6, 3.2]) {
    const size = full * k;
    const small = Math.max(2.6 * k, size * 0.6);
    const heL = lines(he, size, 0.5);
    const trL = lines(tr, small, 0.5);
    const enL = lines(en, small, 0.48);
    const h = 4 * k + heL * size * 1.22 + (trL ? 0.8 * k + trL * small * 1.3 : 0) + (enL ? 0.8 * k + enL * small * 1.3 : 0);
    if ((heL <= 3 && h <= 46 * k) || full === 3.2) return { he, tr, en, heSize: size, small, h: Math.min(h, 60 * k) };
  }
  return { he, tr, en, heSize: 3.2 * k, small: 2.6 * k, h: 46 * k };
}

/** Next word, then the next pasuk. Returns false at the very end. */
export function nextWord(p: PesukimData, now: number): boolean {
  const pl = p.place;
  if (pl.intro) {
    pl.intro = false;
    pl.whole = false;
    pl.blank = false;
    pl.changedAt = now;
    return true;
  }
  // Words said together are done: the next word is the one after them.
  const cleared = pl.added > 0;
  if (cleared) {
    pl.word = Math.min(pl.word + pl.added, Math.max(0, count(p, pl.pasuk) - 1));
    pl.added = 0;
  }
  let moved = true;
  if (pl.word + 1 < count(p, pl.pasuk)) pl.word++;
  else if (pl.pasuk + 1 < PESUKIM) {
    pl.pasuk++;
    pl.word = 0;
    pl.intro = introFor(p, pl.pasuk);
  } else moved = false;
  if (moved || cleared || pl.whole || pl.blank) {
    pl.whole = false;
    pl.blank = false;
    pl.changedAt = now;
  }
  return moved || cleared;
}

export function backWord(p: PesukimData, now: number): void {
  const pl = p.place;
  if (pl.added > 0) {
    // Back to the word on its own.
    pl.added--;
    pl.changedAt = now;
    return;
  }
  if (pl.intro) {
    pl.intro = false;
    if (pl.pasuk === 0) {
      pl.changedAt = now;
      return;
    }
    pl.pasuk--;
    pl.word = Math.max(0, count(p, pl.pasuk) - 1);
  } else if (pl.word === 0 && introFor(p, pl.pasuk)) pl.intro = true;
  else if (pl.word > 0) pl.word--;
  else if (pl.pasuk > 0) {
    pl.pasuk--;
    pl.word = Math.max(0, count(p, pl.pasuk) - 1);
  } else if (!pl.whole && !pl.blank) return;
  pl.whole = false;
  pl.blank = false;
  pl.changedAt = now;
}

export function goTo(p: PesukimData, pasuk: number, word: number, now: number): void {
  const n = Math.min(PESUKIM - 1, Math.max(0, pasuk));
  const w = Math.min(Math.max(0, word), Math.max(0, count(p, n) - 1));
  // Back at the very start: the first pasuk's video plays again.
  p.place = {
    pasuk: n,
    word: w,
    whole: false,
    blank: false,
    intro: w === 0 && n !== p.place.pasuk && introFor(p, n),
    changedAt: now,
    added: 0,
    started: n > 0 || w > 0,
  };
}

/**
 * "Add next word": the next word of the pasuk joins the one on screen (up
 * to MAX_ADDED more). False when there is no word left to add.
 */
export function addWord(p: PesukimData, now: number): boolean {
  const pl = p.place;
  if (pl.intro || pl.whole || pl.blank || pl.added >= MAX_ADDED || pl.word + pl.added + 1 >= count(p, pl.pasuk)) return false;
  pl.added++;
  pl.changedAt = now;
  return true;
}

/** Time to move on by itself (auto-advance). */
export function wordDue(p: PesukimData, now: number): boolean {
  const ms = p.look.autoMs;
  if (ms === null || p.place.whole || p.place.blank || p.between) return false;
  const atEnd = p.place.pasuk + 1 >= PESUKIM && p.place.word + 1 >= count(p, p.place.pasuk);
  return now >= p.place.changedAt + ms && !atEnd;
}

/** Keep everything in range after editing. */
export function repairPesukim(p: PesukimData): void {
  while (p.pesukim.length < PESUKIM)
    p.pesukim.push({ child: '', school: '', more: [], text: '', translit: '', english: '', translation: '', videoBefore: null });
  p.pesukim.length = PESUKIM;
  const short = (t: string | undefined) => (t ?? '').split(/\s+/).filter(Boolean).join(' ').slice(0, 60);
  for (const x of p.pesukim) {
    x.child = short(x.child);
    x.school = short(x.school);
    x.more = (x.more ?? [])
      .map((k) => ({ name: short(k.name), school: short(k.school) }))
      .filter((k) => k.name || k.school)
      .slice(0, MAX_MORE_CHILDREN);
    x.text = x.text.trim().slice(0, 1000);
    x.translit = (x.translit ?? '').trim().slice(0, 1000);
    x.english = (x.english ?? '').trim().slice(0, 1000);
    x.translation = (x.translation ?? '').trim().slice(0, 1000);
  }
  // Always a bar over the picture.
  p.look.mode = 'bar';
  p.look.behind = null;
  p.look.size = Math.min(60, Math.max(4, p.look.size));
  p.look.barSize = Math.min(MAX_BAR_SIZE, Math.max(MIN_BAR_SIZE, Math.round(p.look.barSize ?? 50)));
  if (p.look.autoMs !== null) p.look.autoMs = Math.min(60_000, Math.max(500, p.look.autoMs));
  if (!p.look.font.trim()) p.look.font = defaultLook().font;
  p.look.design = p.look.design.trim().slice(0, 20) || defaultLook().design;
  if (!/^#[0-9a-fA-F]{6}$/.test(p.look.outlineColor ?? '')) p.look.outlineColor = '#000000';
  p.place.pasuk = Math.min(PESUKIM - 1, p.place.pasuk);
  p.place.word = Math.min(p.place.word, Math.max(0, count(p, p.place.pasuk) - 1));
}

/** A Pesukim input's data, or null if `id` is not one. */
export function pesukimOf(show: Show, id: string | null): PesukimData | null {
  const k = show.sources.find((s) => s.id === id)?.kind;
  return k?.type === 'pesukim' ? k : null;
}

/**
 * The Pesukim input the controls work on for a screen: in Next, else on
 * air. Null when neither is a Pesukim input (the card is not shown).
 */
export function pesukimTarget(show: Show, screen: ScreenId): { id: string; where: 'onAir' | 'next'; channel?: number } | null {
  if (screen === 'monitor') return null;
  const sc = show.screens[screen];
  if (sc.preview !== sc.program && pesukimOf(show, sc.preview)) return { id: sc.preview!, where: 'next' };
  if (pesukimOf(show, sc.program)) return { id: sc.program!, where: 'onAir' };
  const bar = pesukimBar(show, screen);
  if (bar) return { id: bar.id, where: bar.on ? 'onAir' : 'next', channel: bar.channel };
  return null;
}

/**
 * The Pesukim bar over this screen: an overlay channel holding a Pesukim
 * input, on air or shown in Next.
 */
export function pesukimBar(show: Show, screen: ScreenId): { channel: number; id: string; on: boolean } | null {
  const i = show.overlays.findIndex((o) => o.sourceId && pesukimOf(show, o.sourceId) && o.screens.includes(screen) && (o.on || o.inNext));
  const o = show.overlays[i];
  return o?.sourceId ? { channel: i, id: o.sourceId, on: o.on } : null;
}

/** The overlay channel for a Pesukim bar: the one it is in, else the first empty one (else the last). */
export function barChannel(show: Show, id: string): number {
  const mine = show.overlays.findIndex((o) => o.sourceId === id);
  if (mine >= 0) return mine;
  const empty = show.overlays.findIndex((o) => !o.sourceId);
  return empty >= 0 ? empty : show.overlays.length - 1;
}

/**
 * The steps to put a Pesukim input over the screen as a bar (the whole
 * frame, see-through except the bar), shown in Next or straight on air.
 */
export function barActions(show: Show, id: string, screen: ScreenId, onAir: boolean): Action[] {
  const channel = barChannel(show, id);
  const p = pesukimOf(show, id);
  const acts: Action[] = [];
  if (p && p.look.mode !== 'bar') acts.push({ type: 'updatePesukim', id, look: { ...p.look, mode: 'bar', behind: null } });
  if (show.overlays[channel]?.sourceId !== id) acts.push({ type: 'setOverlaySource', channel, sourceId: id });
  acts.push({
    type: 'updateOverlay',
    channel,
    patch: { frame: { x: 0, y: 0, w: 100, h: 100 }, opacity: 1, screens: [screen === 'monitor' ? 'live' : screen] },
  });
  acts.push(onAir ? { type: 'setOverlayOn', channel, value: true } : { type: 'setOverlayInNext', channel, value: true });
  return acts;
}

/**
 * What the stage monitor shows while Pesukim are on air on the Live Screen
 * (as the picture or as a bar over it): the words being said, how they
 * sound and what they mean, under a tag naming the pasuk and the child.
 * Null when none are on air.
 */
export function monitorPesukim(show: Show): { text: string; under: string; tag: string } | null {
  const bar = pesukimBar(show, 'live');
  const p = pesukimOf(show, show.screens.live.program) ?? (bar?.on ? pesukimOf(show, bar.id) : null);
  const pasuk = p?.pesukim[p.place.pasuk];
  if (!p || !pasuk) return null;
  const n = p.place.pasuk + 1;
  const names = namesOf(pasuk);
  const tag = names ? `PASUK ${n} · ${names}` : `PASUK ${n}`;
  if (p.place.blank) return { text: '—', under: '', tag };
  if (p.place.intro) return { text: names || `Pasuk ${n}`, under: [schoolsOf(pasuk), 'Up next'].filter(Boolean).join(' · '), tag };
  const { text, whole } = shownText(p);
  // The stage needs the words and how they sound, never the translation.
  const { sound } = soundAndMeaning(p, whole);
  return { text: text || '—', under: sound, tag };
}

/** A pasuk's name: its first words as they sound ("Kol Yisrael"), else in Hebrew, else its number. */
export function pasukName(pasuk: Pasuk | undefined, n: number): string {
  const words = (text: string) =>
    text
      .replace(/[.,:;׃־]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .join(' ');
  const name = (pasuk && (words(pasuk.translit) || words(pasuk.text))) || '';
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : `Pasuk ${n}`;
}

/** What the big text shows now. */
export function shownText(p: PesukimData): { text: string; whole: boolean } {
  const words = wordsOf(p.pesukim[p.place.pasuk]?.text ?? '');
  if (p.place.blank || words.length === 0) return { text: '', whole: false };
  if (p.place.whole || p.look.mode === 'pasuk') return { text: words.join(' '), whole: true };
  const end = p.place.word + 1 + (p.place.added || 0);
  if (p.look.keepSaid) return { text: words.slice(0, end).join(' '), whole: true };
  return { text: words.slice(p.place.word, end).join(' '), whole: false };
}

/**
 * How the words sound and what they mean, for what is shown: the word being
 * said, or with the whole pasuk all of it (its translation, else the words'
 * meanings joined).
 */
export function soundAndMeaning(p: PesukimData, whole: boolean): { sound: string; meaning: string } {
  const pasuk = p.pesukim[p.place.pasuk];
  if (!pasuk) return { sound: '', meaning: '' };
  const tr = wordsOf(pasuk.translit);
  if (whole) return { sound: tr.join(' '), meaning: pasuk.translation?.trim() || glossesOf(pasuk.english).filter(Boolean).join(' ') };
  const [a, z] = [p.place.word, p.place.word + 1 + (p.place.added || 0)];
  return { sound: tr.slice(a, z).join(' '), meaning: englishFor(pasuk, a, z, p.place, false).slice(a, z).filter(Boolean).join(' ') };
}

/** Parse a paste of all the pesukim: one per line; "Name: text" sets the child's name. */
export function parsePaste(text: string): { child: string; text: string }[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, PESUKIM)
    .map((line) => {
      const m = /^([^:：]{1,40})[:：]\s*(.+)$/.exec(line);
      // Only Latin-letter names count as a name (Hebrew text may contain ':').
      if (m && /^[A-Za-z .'-]+$/.test(m[1]!.trim())) return { child: m[1]!.trim(), text: m[2]! };
      return { child: '', text: line.replace(/^\d+[.)]\s*/, '') };
    });
}
