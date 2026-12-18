// Arrangement templates: one click lays out a whole EDM song from the
// style's own sections (intro, build, drop, break, build, drop, outro), with
// bar counts, fills, lanes and chords that suit the kind of music. The
// quietest Main plays the intro, break and outro, a middle one the builds
// and the busiest the drops; the break drops the drums and bass out, the
// intro keeps the leads back. Each build ends in a build-up written with the
// app's build-up tool (app/buildup.ts) into a section of its own (a free
// section slot, made from the build's Main), so the Mains stay as they were.
// One change: one Undo puts everything back.

import type { SectionId, SongPart, Style } from '../model';
import { SECTIONS, barTicks, newId } from '../model';
import { MAX_PART_BARS, makePart, sectionKind } from './song';
import { BUILD_SNARE_KEY, RISER_KEY, defaultBuildUp, makeBuildUp } from './buildup';
import { resizeSection } from './sectionLength';
import { PROGRESSIONS, progressionBars, type KeyMode } from '../theory/progressions';
import { isMinorScale } from '../theory/scales';
import { mod12 } from '../theory/chords';

export type Genre = 'house' | 'future-bass' | 'dubstep' | 'trap' | 'techno';
export type Role = 'intro' | 'build' | 'drop' | 'break' | 'outro';

export const ROLE_NAMES: Record<Role, string> = { intro: 'Intro', build: 'Build', drop: 'Drop', break: 'Break', outro: 'Outro' };

export interface GenreTemplate {
  id: Genre;
  name: string;
  /** The tempo the kind of music usually has (offered, never forced). */
  tempo: number;
  /** The progression the Mains play (theory/progressions.ts). */
  progression: string;
  /** The song, role by role, in bars. */
  layout: readonly { role: Role; bars: number }[];
  /** Bars of each build-up (the end of each build). */
  upBars: number;
}

const EDM_ORDER: readonly Role[] = ['intro', 'build', 'drop', 'break', 'build', 'drop', 'outro'];
const layout = (bars: readonly number[]) => EDM_ORDER.map((role, i) => ({ role, bars: bars[i]! }));

export const GENRE_TEMPLATES: readonly GenreTemplate[] = [
  { id: 'house', name: 'House', tempo: 124, progression: 'progressive', layout: layout([16, 8, 16, 16, 8, 16, 16]), upBars: 4 },
  { id: 'future-bass', name: 'Future bass', tempo: 150, progression: 'future-royal', layout: layout([8, 8, 16, 8, 8, 16, 8]), upBars: 4 },
  { id: 'dubstep', name: 'Dubstep', tempo: 140, progression: 'epic-minor', layout: layout([16, 8, 16, 16, 8, 16, 8]), upBars: 4 },
  { id: 'trap', name: 'Trap', tempo: 140, progression: 'trap', layout: layout([8, 4, 16, 8, 4, 16, 8]), upBars: 2 },
  { id: 'techno', name: 'Techno', tempo: 130, progression: 'dark-techno', layout: layout([32, 16, 32, 16, 8, 32, 16]), upBars: 4 },
];

export function genreTemplate(id: Genre): GenreTemplate {
  return GENRE_TEMPLATES.find((g) => g.id === id) ?? GENRE_TEMPLATES[0]!;
}

export interface TemplateOptions {
  /** Write a build-up at the end of each build. */
  buildUps: boolean;
  /** Fill the Mains' chords with the genre's progression (otherwise each part gets the usual chords). */
  chords: boolean;
  /** Set the style's tempo to the genre's. */
  tempo: boolean;
}

/** A stretch of the laid-out song: its role, the bar it starts on and its bars. */
export interface RoleSpan {
  role: Role;
  start: number;
  bars: number;
}

export interface TemplatePlan {
  /** The style with the song laid out (and the build-up section made). */
  style: Style;
  roles: RoleSpan[];
  /** The section the build-ups play from (made new, or one the style had), or null. */
  buildUp: SectionId | null;
  /** True when the build-up section was made for this. */
  madeBuildUp: boolean;
  /** Things to say before using it (nothing to write a build-up into…). */
  notes: string[];
}

/** Notes a bar of a section (how busy it is), for choosing which Main plays what. */
function density(style: Style, id: SectionId): number {
  const sec = style.sections[id];
  if (!sec || !(sec.bars > 0)) return 0;
  let n = 0;
  for (const ns of Object.values(sec.notes)) n += ns.length;
  return n / sec.bars;
}

/** A section that already holds a build-up: a riser or a build-up snare on a drum part, or a high-pass sweep. */
export function findBuildUp(style: Style): SectionId | null {
  const drums = new Set(style.tracks.filter((t) => t.follow === 'fixed').map((t) => t.id));
  for (const id of SECTIONS) {
    if (sectionKind(id) === 'main') continue;
    const sec = style.sections[id];
    if (!sec) continue;
    const hit = Object.entries(sec.notes).some(([t, ns]) => drums.has(t) && ns.some((n) => n.pitch === RISER_KEY || n.pitch === BUILD_SNARE_KEY));
    const sweep = Object.values(sec.automation ?? {}).some((a) => (a.highpass?.length ?? 0) > 1);
    if (hit || sweep) return id;
  }
  return null;
}

/** Where a build-up section can go: the first slot the style doesn't use (Mains last taken, so the keyboard's Mains stay Mains). */
export const BUILD_UP_SLOTS: readonly SectionId[] = ['fillD', 'fillC', 'fillB', 'introC', 'introB', 'mainD', 'mainC', 'endingC', 'endingB'];

/** Lane changes by role: which parts rest. */
function restingParts(role: Role): readonly string[] {
  if (role === 'intro') return ['bass', 'phrase1', 'phrase2'];
  if (role === 'break') return ['rhythm1', 'rhythm2', 'bass'];
  if (role === 'outro') return ['phrase1', 'phrase2'];
  return [];
}

/**
 * The style's song laid out as `genre` lays out an EDM song, from its own
 * sections (null when it has no Main to build from).
 */
export function planArrangement(style0: Style, genre: Genre, o: TemplateOptions): TemplatePlan | null {
  const g = genreTemplate(genre);
  const has = (id: SectionId) => !!style0.sections[id];
  const mains = SECTIONS.filter((s) => sectionKind(s) === 'main' && has(s));
  if (!mains.length) return null;
  const notes: string[] = [];
  let style: Style = o.tempo ? { ...style0, tempo: g.tempo } : style0;

  // Quiet, middle and busy Mains (one Main plays every role; two: quiet and busy).
  const ranked = [...mains].sort((a, b) => density(style, a) - density(style, b) || SECTIONS.indexOf(a) - SECTIONS.indexOf(b));
  const low = ranked[0]!;
  const high = ranked[ranked.length - 1]!;
  const mid = ranked.length >= 3 ? ranked[Math.floor(ranked.length / 2)]! : low;
  const intro = (['introA', 'introB', 'introC'] as const).find(has) ?? null;
  const ending = (['endingA', 'endingB', 'endingC'] as const).find(has) ?? null;
  const fillOf = (m: SectionId): SectionId | null => {
    const f = `fill${m.slice(4)}` as SectionId;
    return has(f) ? f : null;
  };
  const bar = barTicks(style);

  // The build-up section: one the style has, or a new one in a free slot made from the build's Main.
  let buildUp: SectionId | null = null;
  let madeBuildUp = false;
  let upBars = 0;
  if (o.buildUps) {
    const found = findBuildUp(style);
    if (found) {
      buildUp = found;
      upBars = style.sections[found]!.bars;
    } else {
      const slot = BUILD_UP_SLOTS.find((s) => !has(s)) ?? null;
      if (!slot) notes.push('Every section is in use, so no build-up was written. Clear one (a fill or an intro) to get build-ups.');
      else {
        upBars = Math.max(1, g.upBars);
        const src = style.sections[mid]!;
        const copy = {
          bars: src.bars,
          notes: Object.fromEntries(Object.entries(src.notes).map(([t, ns]) => [t, ns.map((n) => ({ ...n, id: newId('n') }))])),
          ...(src.automation ? { automation: JSON.parse(JSON.stringify(src.automation)) as NonNullable<typeof src.automation> } : {}),
        };
        style = { ...style, sections: { ...style.sections, [slot]: resizeSection(copy, upBars, bar) } };
        style = makeBuildUp(style, { ...defaultBuildUp(style, slot), bars: upBars, impact: null });
        buildUp = slot;
        madeBuildUp = true;
      }
    }
  }

  // The chords: the genre's progression in the style's key (its Scale lock, else its source chord, read as major).
  const prog = PROGRESSIONS.find((p) => p.id === g.progression) ?? PROGRESSIONS[0]!;
  const root = mod12(style.scale?.root ?? style.source.root);
  const keyMode: KeyMode = style.scale ? (isMinorScale(style.scale.scale) ? 'minor' : 'major') : 'major';
  const progBars = progressionBars(prog, root, keyMode);
  const home = progressionBars({ mode: keyMode, bars: [keyMode === 'minor' ? 'i' : 'I'] }, root, keyMode)[0]!;

  const song: SongPart[] = [];
  const roles: RoleSpan[] = [];
  let at = 0;
  const push = (section: SectionId, bars: number, role: Role) => {
    let left = Math.round(bars);
    while (left > 0) {
      const n = Math.min(MAX_PART_BARS, left);
      const p = makePart(style, section, n);
      if (o.chords) {
        const kind = sectionKind(section);
        if (kind === 'main' || section === buildUp) p.chords = Array.from({ length: n }, (_, b) => progBars[b % progBars.length]!);
        else if (kind === 'intro' || kind === 'ending') p.chords = Array.from({ length: n }, (_, b) => (b === 0 ? home : ''));
        else p.chords = new Array<string>(n).fill('');
      }
      const rest = sectionKind(section) === 'main' ? restingParts(role) : [];
      const lanes = Object.fromEntries(style.tracks.filter((t) => rest.includes(t.part)).map((t) => [t.id, { off: true }]));
      if (Object.keys(lanes).length) p.lanes = lanes;
      song.push(p);
      left -= n;
    }
  };
  /** A role's bars: `body` plays them, ending with `tail` (a fill, the build-up) when there is room for it. */
  const role = (r: Role, bars: number, body: SectionId, tail: SectionId | null, tailBars?: number, head?: SectionId | null) => {
    const start = at;
    const tailLen = tail ? (tailBars ?? style.sections[tail]?.bars ?? 0) : 0;
    // A build-up or an ending plays whole (the role grows to hold it); a fill leaves the body at least a bar.
    const whole = !!tail && (tail === buildUp || sectionKind(tail) === 'ending');
    if (whole) bars = Math.max(bars, tailLen);
    let left = bars;
    const headBars = head ? Math.min(left, style.sections[head]?.bars ?? 0) : 0;
    const tb = tail ? Math.min(tailLen, Math.max(0, left - headBars - (whole ? 0 : 1))) : 0;
    if (head && headBars > 0) {
      push(head, headBars, r);
      left -= headBars;
    }
    if (left - tb > 0) push(body, left - tb, r);
    if (tail && tb > 0) push(tail, tb, r);
    at += bars;
    roles.push({ role: r, start, bars });
  };

  const steps = g.layout;
  steps.forEach((s, i) => {
    const next = steps[i + 1]?.role;
    if (s.role === 'intro') role('intro', s.bars, low, fillOf(mid), undefined, intro);
    else if (s.role === 'build') role('build', s.bars, mid, buildUp ?? fillOf(high), buildUp ? upBars : undefined);
    else if (s.role === 'drop') role('drop', s.bars, high, next === 'break' ? (has('break') ? 'break' : fillOf(high)) : null);
    else if (s.role === 'break') role('break', s.bars, low, null);
    else role('outro', s.bars, low, ending, undefined);
  });
  return { style: { ...style, song }, roles, buildUp, madeBuildUp, notes };
}
