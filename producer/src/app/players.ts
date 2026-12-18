// Session players, as Logic's Drummer, Bass, Keyboard and Synth Players:
// a player plays one part of a section in a style of music (house, future
// bass, dubstep, trap, techno, pop, ballad), from Simple to Complex and Soft
// to Loud, with as many fills and variations as asked. The bass player can
// lock to the kick drum.
//
// A player writes ordinary notes into the part (over the source chord,
// CMaj7, as Yamaha's styles are written), so the part follows the chords of
// the left hand, the song's chord track and the keyboard exactly as any
// other part does, and the .sty, MIDI and sound files need nothing new. The
// settings stay with the section (`Section.players`), so moving a control
// writes the part again; "Commit" drops the settings and leaves the notes to
// edit by hand.
//
// Every choice is made by a hash of the take, the bar and the step, not by
// a running random number: moving a control changes only what it controls,
// and the same settings always play the same part.

import type { Note, PartId, Section, SectionId, Style, Track } from '../model';
import { barTicks, newId } from '../model';
import { GUITAR_PATTERN_SOUND, writeGuitar, type GuitarPattern } from './guitarPlayer';
import { isMegaVoice } from '../theory/megaVoice';

export const PLAYER_KINDS = ['drummer', 'bass', 'keys', 'synth', 'guitar'] as const;
export type PlayerKind = (typeof PLAYER_KINDS)[number];

export const PLAYER_NAMES: Record<PlayerKind, string> = {
  drummer: 'Drummer',
  bass: 'Bass player',
  keys: 'Keys player',
  synth: 'Synth player',
  guitar: 'Guitar player',
};

export const PLAYER_STYLES = ['house', 'techno', 'future-bass', 'dubstep', 'trap', 'pop', 'ballad'] as const;
export type PlayerStyle = (typeof PLAYER_STYLES)[number];

export const PLAYER_STYLE_NAMES: Record<PlayerStyle, string> = {
  house: 'House',
  techno: 'Techno',
  'future-bass': 'Future bass',
  dubstep: 'Dubstep',
  trap: 'Trap',
  pop: 'Pop',
  ballad: 'Ballad',
};

/** Each player's ways of playing ("auto": the one its style plays). */
export const PLAYER_PATTERNS: Record<PlayerKind, readonly (readonly [string, string])[]> = {
  drummer: [
    ['auto', 'As the style plays'],
    ['four-floor', 'Four on the floor'],
    ['half-time', 'Half-time'],
    ['backbeat', 'Backbeat'],
    ['percussion', 'Percussion only'],
  ],
  bass: [
    ['auto', 'As the style plays'],
    ['roots', 'Held roots'],
    ['offbeat', 'Offbeat'],
    ['rolling', 'Rolling sixteenths'],
    ['octaves', 'Octaves'],
    ['808', '808 with slides'],
  ],
  keys: [
    ['auto', 'As the style plays'],
    ['stabs', 'Stabs'],
    ['chops', 'Chopped chords'],
    ['comp', 'Comping'],
    ['held', 'Held chords'],
    ['broken', 'Broken chords'],
  ],
  synth: [
    ['auto', 'As the style plays'],
    ['arp', 'Arpeggio'],
    ['pluck', 'Plucks'],
    ['lead', 'Lead riff'],
    ['pad', 'Pad'],
    ['acid', 'Acid line'],
  ],
  // Written for a Mega Voice guitar (app/guitarPlayer.ts).
  guitar: [
    ['auto', 'As the style plays'],
    ['strum', 'Strummed chords'],
    ['arpeggio', 'Picked arpeggio'],
    ['power', 'Power chords'],
    ['funk', 'Funk mutes'],
  ],
};

export interface PlayerSettings {
  kind: PlayerKind;
  style: PlayerStyle;
  /** 0 Simple … 1 Complex. */
  complexity: number;
  /** 0 Soft … 1 Loud. */
  loudness: number;
  /** 0 none … 1 a fill every phrase and a variation in most bars. */
  fills: number;
  /** A way of playing from PLAYER_PATTERNS, or 'auto'. */
  pattern: string;
  /** Bass player: notes on the kick drum's hits. */
  followKick?: boolean;
  /** Which take (another take plays the same settings differently). */
  take: number;
  /** What the player last wrote (to tell when the notes were changed by hand). */
  sig?: string;
}

/** The players a part can have: drums take the drummer, the bass the bass and synth players, chords and phrases keys, synth and guitar, the pad keys and synth. */
export function playersFor(part: PartId): PlayerKind[] {
  if (part.startsWith('rhythm')) return ['drummer'];
  if (part === 'bass') return ['bass', 'synth'];
  if (part === 'pad') return ['keys', 'synth'];
  return ['keys', 'synth', 'guitar'];
}

/** A new player for a part, in `style` (its pattern by the part: percussion on Rhythm 2, a pad on Pad). */
export function newPlayer(kind: PlayerKind, part: PartId, style: PlayerStyle = 'house'): PlayerSettings {
  const pattern =
    kind === 'drummer' && part === 'rhythm2'
      ? 'percussion'
      : kind === 'synth' && part === 'pad'
        ? 'pad'
        : kind === 'synth' && part === 'bass'
          ? 'acid'
          : 'auto';
  return { kind, style, complexity: 0.45, loudness: 0.6, fills: 0.4, pattern, followKick: kind === 'bass' ? KICK_STYLES.has(style) : undefined, take: 1 };
}

const KICK_STYLES = new Set<PlayerStyle>(['future-bass', 'dubstep', 'trap']);

/** The pattern a player plays: its own choice, or its style's. */
export function patternOf(p: Pick<PlayerSettings, 'kind' | 'style' | 'pattern'>): string {
  if (p.pattern && p.pattern !== 'auto' && PLAYER_PATTERNS[p.kind].some(([id]) => id === p.pattern)) return p.pattern;
  const s = p.style;
  switch (p.kind) {
    case 'drummer':
      return s === 'house' || s === 'techno' ? 'four-floor' : s === 'pop' || s === 'ballad' ? 'backbeat' : 'half-time';
    case 'bass':
      return s === 'house' ? 'offbeat' : s === 'techno' ? 'rolling' : s === 'pop' ? 'octaves' : s === 'ballad' ? 'roots' : '808';
    case 'keys':
      return s === 'house' || s === 'techno' ? 'stabs' : s === 'future-bass' ? 'chops' : s === 'dubstep' ? 'held' : s === 'pop' ? 'comp' : 'broken';
    case 'synth':
      return s === 'house' ? 'pluck' : s === 'techno' ? 'acid' : s === 'future-bass' || s === 'pop' ? 'arp' : s === 'ballad' ? 'pad' : 'lead';
    case 'guitar':
      return s === 'house' ? 'funk' : s === 'techno' || s === 'dubstep' ? 'power' : s === 'trap' || s === 'ballad' ? 'arpeggio' : 'strum';
  }
}

// ---- Decisions ---------------------------------------------------------------------

/** A number 0–1 from the take and the place (the same place always gives the same number). */
function chance(take: number, ...at: number[]): number {
  let h = 2166136261 ^ Math.imul(take + 1, 0x9e3779b1);
  for (const n of at) {
    h = Math.imul(h ^ (n & 0xffff), 16777619);
    h = Math.imul(h ^ (n >>> 16), 16777619);
    h ^= h >>> 13;
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
const vel = (v: number) => Math.max(1, Math.min(127, Math.round(v)));

/** What a section is for, as a player hears it. */
type Role = 'intro' | 'main' | 'fill' | 'break' | 'ending';
function roleOf(id: SectionId): Role {
  if (id.startsWith('intro')) return 'intro';
  if (id.startsWith('fill')) return 'fill';
  if (id === 'break') return 'break';
  if (id.startsWith('ending')) return 'ending';
  return 'main';
}

/** Everything a player needs to know about the section it plays. */
interface Ctx {
  p: PlayerSettings;
  role: Role;
  bars: number;
  barT: number;
  beatT: number;
  step: number;
  /** Sixteenths a bar. */
  steps: number;
  beats: number;
  cx: number;
  ld: number;
  fills: number;
  /** Bars a phrase lasts (a fill comes at its end). */
  phrase: number;
  /** The kick drum's hits in each bar (ticks in the bar), for following the kick. */
  kicks: number[][];
}

/** Whether bar `b` ends a phrase (and so may carry a fill). */
function phraseEnd(c: Ctx, b: number): boolean {
  if (c.role === 'fill') return true;
  if (c.role === 'ending') return false;
  return c.bars > 1 && (b + 1) % c.phrase === 0;
}

/** How many sixteenths at the end of bar `b` are a fill (0: none). */
function fillSteps(c: Ctx, b: number): number {
  if (c.role === 'fill') return Math.round(c.steps * (0.25 + 0.75 * Math.max(0.35, c.fills)));
  if (!phraseEnd(c, b) || c.fills < 0.12) return 0;
  const beat = c.steps / c.beats;
  if (c.fills < 0.45) return beat;
  if (c.fills < 0.8) return 2 * beat;
  return c.steps;
}

/** A bar given a small change (another kick, an open hat, a pickup) by the fills and variation amount. */
function varied(c: Ctx, b: number, tag: number): boolean {
  if (c.fills < 0.2) return false;
  return b % 2 === 1 && chance(c.p.take, 7, b, tag) < c.fills * 0.9;
}

// ---- The drummer -------------------------------------------------------------------

const KICK = 36;
const RIM = 37;
const SNARE = 38;
const CLAP = 39;
const HAT = 42;
const PEDAL_HAT = 44;
const OPEN_HAT = 46;
const CRASH = 49;
const RIDE = 51;
const TAMBOURINE = 54;
const HI_CONGA = 63;
const LO_CONGA = 64;
const SHAKER = 82;
const TOMS = [50, 48, 47, 45, 43, 41];

type Hit = [pitch: number, step: number, velocity: number];

function drumBar(c: Ctx, b: number, pattern: string): Hit[] {
  const { cx, ld, steps, beats, p } = c;
  const sb = steps / beats;
  const base = 58 + 52 * ld;
  const hits: Hit[] = [];
  const add = (pitch: number, step: number, v: number) => hits.push([pitch, step, v]);
  const r = (step: number, tag: number) => chance(p.take, b, step, tag);
  const style = p.style;
  const hatOrRide = ld > 0.82 && cx > 0.55 && style !== 'trap' ? RIDE : HAT;

  if (pattern === 'percussion') {
    for (let s = 0; s < steps; s++) {
      const on = s % sb;
      if (cx > 0.2 && (on === 0 || on === sb / 2)) add(SHAKER, s, base * (on === 0 ? 0.8 : 0.65));
      else if (cx > 0.55) add(SHAKER, s, base * 0.45);
      if (ld > 0.35 && on === 0 && Math.floor(s / sb) % 2 === 1) add(TAMBOURINE, s, base * 0.8);
      if (cx > 0.45 && [3, 6, 11, 14].includes(s % 16) && r(s, 1) < 0.35 + cx * 0.5) add(r(s, 2) < 0.5 ? HI_CONGA : LO_CONGA, s, base * 0.75);
    }
    if (cx <= 0.2) for (let s = 0; s < steps; s += sb) add(SHAKER, s + sb / 2, base * 0.7);
    return hits;
  }

  if (pattern === 'four-floor') {
    for (let beat = 0; beat < beats; beat++) {
      const s = beat * sb;
      add(KICK, s, base + 12);
      const back = beat % 2 === 1;
      // Techno keeps the backbeat for busier playing; house always claps.
      if (back && (style !== 'techno' || cx > 0.3)) {
        add(CLAP, s, base + 4);
        if (ld > 0.65) add(SNARE, s, base - 6);
      }
      // The offbeat hat (open for house, closed for techno).
      if (cx > 0.12) add(style === 'techno' ? HAT : OPEN_HAT, s + sb / 2, base - (style === 'techno' ? 2 : 8));
      if (cx > 0.4) add(hatOrRide, s, base - 22);
      if (cx > 0.62) for (const k of [1, 3]) add(style === 'techno' ? HAT : SHAKER, s + (k * sb) / 4, base - 30 + (r(s + k, 3) - 0.5) * 10);
      if (style === 'techno' && cx > 0.55 && [3, 6].includes((s + 3) % 8) && r(s, 4) < cx) add(RIM, s + 3, base - 16);
      if (cx > 0.86 && style === 'house' && beat === beats - 1 && r(s, 5) < 0.6) add(RIM, s + 3, base - 20);
    }
    if (cx > 0.8 && b % 2 === 1) add(KICK, steps - 1, base - 14);
  } else if (pattern === 'half-time') {
    const half = Math.floor(beats / 2) * sb;
    add(KICK, 0, base + 14);
    if (cx > 0.25) add(KICK, half + sb / 2, base + 6);
    if (cx > 0.55 && r(0, 6) < 0.5 + cx / 2) add(KICK, sb + sb / 2 + (style === 'trap' ? sb / 4 : 0), base);
    if (cx > 0.78) add(KICK, steps - sb / 4 - (r(1, 6) < 0.5 ? 0 : sb / 2), base - 6);
    add(style === 'dubstep' ? SNARE : CLAP, half, base + 10);
    if (ld > 0.5) add(style === 'dubstep' ? CLAP : SNARE, half, base);
    // Hats: eighths, sixteenths, and trap's rolls.
    const hatStep = cx > 0.45 ? sb / 4 : sb / 2;
    if (cx > 0.1 || style === 'trap')
      for (let s = 0; s < steps; s += hatStep) {
        const strong = s % (sb / 2) === 0;
        add(HAT, s, base - (strong ? 16 : 30) + (r(s, 7) - 0.5) * 8);
      }
    if (style === 'trap' && cx > 0.55) {
      // A hat roll on one or two beats of the bar (32nds or sixteenth triplets: written as extra hits).
      for (let beat = 0; beat < beats; beat++)
        if (r(beat, 8) < (cx - 0.45) * 0.9) hits.push([HAT, beat * sb + sb / 2 + 0.5, base - 26], [HAT, beat * sb + sb / 2 + 1.5, base - 22]);
    }
    if (style !== 'trap' && cx > 0.65 && r(2, 9) < cx) add(SNARE, steps - 2, base - 30);
    if (ld > 0.75 && cx > 0.4) add(OPEN_HAT, half - sb / 2, base - 12);
  } else {
    // Backbeat: pop and ballad.
    const ballad = style === 'ballad';
    for (let beat = 0; beat < beats; beat++) {
      const s = beat * sb;
      if (beat % 2 === 0 && (!ballad || beat === 0 || cx > 0.5)) add(KICK, s, base + 8);
      if (beat % 2 === 1) add(ballad && ld < 0.4 ? RIM : SNARE, s, base + (ballad ? -4 : 8));
      if (cx > 0.08) add(hatOrRide, s, base - 14);
      if (cx > 0.2) add(hatOrRide, s + sb / 2, base - 26);
      if (cx > 0.6 && !ballad) for (const k of [1, 3]) add(HAT, s + (k * sb) / 4, base - 36);
    }
    if (cx > 0.35) add(KICK, 2 * sb + sb / 2, base - 4);
    if (cx > 0.7 && !ballad && r(3, 10) < cx) add(KICK, sb + (3 * sb) / 4, base - 10);
    if (cx > 0.75) add(SNARE, steps - sb / 4, base - 34);
    if (ld > 0.7 && !ballad) add(OPEN_HAT, steps - sb / 2, base - 6);
    if (ballad && ld > 0.5) add(PEDAL_HAT, sb, base - 30);
  }
  // Variation: an open hat lift or a kick push in every other bar.
  if (varied(c, b, 1) && pattern !== 'backbeat') add(OPEN_HAT, steps - sb / 2, base - 8);
  if (varied(c, b, 2)) add(KICK, steps - sb / 4, base - 12);
  return hits;
}

function drumFill(c: Ctx, b: number, from: number): Hit[] {
  const { steps, beats, ld, p } = c;
  const sb = steps / beats;
  const base = 62 + 50 * ld;
  const len = steps - from;
  const out: Hit[] = [];
  const edm = p.style !== 'pop' && p.style !== 'ballad';
  if (p.style === 'trap') {
    // A hat roll speeding up and a snare flurry on the last beat.
    for (let s = from; s < steps; s++) {
      out.push([HAT, s, base - 20 + ((s - from) / len) * 20]);
      if (s >= steps - sb) out.push([HAT, s + 0.5, base - 14]);
    }
    for (let s = Math.max(from, steps - sb); s < steps; s++) out.push([SNARE, s, base - 10 + (s - (steps - sb)) * 6]);
    out.push([KICK, from, base]);
    return out;
  }
  if (edm) {
    // A snare build: eighths, then sixteenths in the last beats, louder as it goes.
    const fast = len <= sb ? from : steps - Math.max(sb, Math.round(len / 2));
    for (let s = from; s < steps; s++) {
      if (s < fast && (s - from) % 2 === 1) continue;
      const v = base - 24 + ((s - from) / Math.max(1, len)) * 34;
      out.push([SNARE, s, v]);
      if (ld > 0.6 && s >= steps - sb) out.push([CLAP, s, v - 8]);
    }
    if (p.style === 'house' || p.style === 'techno') for (let s = from - (from % sb); s < steps; s += sb) if (s >= from) out.push([KICK, s, base]);
    return out;
  }
  // Pop and ballad: a tom run from high to low, a snare on its first beat.
  const stride = p.style === 'ballad' && c.cx < 0.5 ? 2 : 1;
  let i = 0;
  for (let s = from; s < steps; s += stride, i++) {
    const tom = TOMS[Math.min(TOMS.length - 1, Math.floor((i * TOMS.length * stride) / Math.max(1, len)))]!;
    out.push([i === 0 ? SNARE : tom, s, base - 6 + (i % 2 === 0 ? 6 : 0)]);
  }
  out.push([KICK, from, base - 4]);
  return out;
}

function playDrums(c: Ctx): Note[] {
  const pattern = patternOf(c.p);
  const notes: Note[] = [];
  const push = (pitch: number, start: number, v: number) =>
    notes.push({ id: newId('n'), pitch, start: Math.round(start), length: Math.round(c.step / 2), velocity: vel(v) });
  for (let b = 0; b < c.bars; b++) {
    const at = b * c.barT;
    // Ending: the last bar is one big hit.
    if (c.role === 'ending' && b === c.bars - 1) {
      push(KICK, at, 100 + 20 * c.ld);
      if (pattern !== 'percussion') push(CRASH, at, 90 + 30 * c.ld);
      continue;
    }
    // Break: the band stops on a hit, with a pickup into what comes next.
    if (c.role === 'break') {
      if (pattern !== 'percussion') {
        push(KICK, at, 104);
        push(CRASH, at, 96);
        if (c.fills > 0.3) for (const [pitch, s, v] of drumFill(c, b, c.steps - c.steps / c.beats)) push(pitch, at + s * c.step, v);
      } else push(SHAKER, at, 80);
      continue;
    }
    const fill = pattern === 'percussion' ? 0 : fillSteps(c, b);
    // An intro builds: thinner in its first half.
    const thin = c.role === 'intro' && b < Math.ceil(c.bars / 2);
    const cx = c.cx;
    if (thin) c.cx = Math.max(0, cx - 0.35);
    for (const [pitch, s, v] of drumBar(c, b, pattern)) {
      if (fill && s >= c.steps - fill && pitch !== CRASH) continue;
      push(pitch, at + s * c.step, v);
    }
    c.cx = cx;
    if (fill) for (const [pitch, s, v] of drumFill(c, b, c.steps - fill)) push(pitch, at + s * c.step, v);
    // A crash where a phrase starts after a fill (and on the first bar of a loud Main).
    const afterFill = b > 0 && fillSteps(c, b - 1) > 0;
    if (pattern !== 'percussion' && ((afterFill && c.ld > 0.35) || (b === 0 && c.role === 'main' && c.ld > 0.78))) push(CRASH, at, 84 + 30 * c.ld);
  }
  return notes;
}

// ---- The bass player ---------------------------------------------------------------

/** Written over C: the root, the 5th and the octave of the source chord, and the steps between. */
const ROOT = 36;
const FIFTH = 43;
const OCTAVE = 48;
const SCALE_UP = [36, 38, 40, 41, 43, 45, 47, 48];

function playBass(c: Ctx): Note[] {
  const pattern = patternOf(c.p);
  const { steps, beats, cx, ld, p } = c;
  const sb = steps / beats;
  const base = 70 + 45 * ld;
  const notes: Note[] = [];
  const push = (pitch: number, startStep: number, lenSteps: number, v: number, b: number, slide?: number) =>
    notes.push({
      id: newId('n'),
      pitch,
      start: Math.round(b * c.barT + startStep * c.step),
      length: Math.max(1, Math.round(lenSteps * c.step)),
      velocity: vel(v),
      ...(slide ? { slide } : {}),
    });
  for (let b = 0; b < c.bars; b++) {
    const r = (s: number, tag: number) => chance(p.take, 100 + b, s, tag);
    if (c.role === 'ending' && b === c.bars - 1) {
      push(ROOT, 0, steps, base + 6, b);
      continue;
    }
    if (c.role === 'break') {
      push(ROOT, 0, sb, base + 6, b);
      if (c.fills > 0.3) for (let i = 0; i < 4; i++) push(SCALE_UP[4 + i] ?? OCTAVE, steps - 4 + i, 1, base - 6 + i * 4, b);
      continue;
    }
    const fill = fillSteps(c, b);
    const fillFrom = fill ? steps - Math.min(fill, sb) : steps;
    const end = fillFrom;
    const thin = c.role === 'intro' && b < Math.ceil(c.bars / 2);
    // Where the notes start: the kick drum's hits, or the pattern's own rhythm.
    const kicks = c.p.followKick ? (c.kicks[b] ?? []).map((t) => Math.round((t / c.step) * 4) / 4).filter((s) => s < end) : [];
    if (kicks.length && !thin) {
      const slides = pattern === '808' && cx > 0.45;
      kicks.forEach((s, i) => {
        const next = kicks[i + 1] ?? end;
        const len = pattern === '808' || pattern === 'roots' ? next - s : Math.min(next - s, sb / 2);
        // Complex: some hits jump an octave or go to the 5th.
        const jump = cx > 0.5 && i > 0 && r(s, 1) < (cx - 0.4) * 0.8;
        const pitch = jump ? (r(s, 2) < 0.6 ? OCTAVE : FIFTH) : ROOT;
        push(pitch, s, Math.max(0.5, len - 0.1), base + (s % sb === 0 ? 8 : 0), b, slides && jump ? 70 : undefined);
      });
    } else if (pattern === 'roots' || thin) {
      const halves = cx > 0.35 && !thin ? 2 : 1;
      const len = Math.min(end, steps / halves);
      for (let h = 0; h < halves && h * len < end; h++)
        push(h === 1 && cx > 0.55 ? FIFTH : ROOT, h * len, Math.min(len, end - h * len) - 0.25, base + (h === 0 ? 6 : 0), b);
      if (cx > 0.75 && end === steps && !thin) push(SCALE_UP[6]! - 12, steps - 1, 1, base - 10, b);
    } else if (pattern === 'offbeat') {
      for (let s = sb / 2; s < end; s += sb) {
        const up = cx > 0.55 && r(s, 3) < cx - 0.35;
        push(up ? OCTAVE : ROOT, s, sb / 2 - 0.25 + (ld > 0.6 ? 0 : -0.5), base, b);
        if (cx > 0.7 && s + 1 < end && r(s, 4) < cx - 0.5) push(ROOT, s + 1, 0.75, base - 14, b);
      }
    } else if (pattern === 'rolling') {
      for (let s = 0; s < end; s++) {
        if (s % sb === 0) continue;
        if (cx < 0.3 && s % 2 === 0 && s % sb !== sb / 2) continue;
        const jump = cx > 0.6 && s % sb === sb - 1 && r(s, 5) < cx - 0.3;
        push(jump ? OCTAVE : ROOT, s, 0.8, base - (s % sb === sb / 2 ? 0 : 10), b);
      }
    } else if (pattern === 'octaves') {
      const stride = cx > 0.65 ? 1 : 2;
      for (let s = 0; s < end; s += stride) {
        const high = (s / stride) % 2 === 1;
        push(high ? OCTAVE : ROOT, s, stride * 0.8, base + (s % sb === 0 ? 6 : -4), b);
      }
    } else {
      // 808: a long root with the half-time kick, sliding to the octave and back when complex.
      const hits = [0, Math.floor(beats / 2) * sb + sb / 2];
      if (cx > 0.4) hits.splice(1, 0, sb + sb / 2);
      const ends = hits.filter((s) => s < end);
      ends.forEach((s, i) => {
        const next = ends[i + 1] ?? end;
        const jump = cx > 0.55 && i === ends.length - 1 && r(s, 6) < cx;
        push(jump ? OCTAVE : ROOT, s, next - s - 0.1, base + (i === 0 ? 8 : 0), b, cx > 0.45 && i < ends.length - 1 ? 80 : undefined);
      });
    }
    // The fill: a run up the scale into the next bar, or an octave jump.
    if (fill) {
      const run = cx > 0.4 ? [4, 5, 6, 7] : [7, 7, 4, 7];
      const n = Math.min(sb, steps - fillFrom);
      for (let i = 0; i < n; i++) push(SCALE_UP[run[Math.floor((i * 4) / n)]!]!, fillFrom + i, 0.85, base - 4 + i * 3, b);
    } else if (varied(c, b, 3) && pattern !== 'rolling') push(OCTAVE, steps - 1, 0.8, base - 6, b);
  }
  return cleanMono(notes, c.bars * c.barT);
}

/** A bass line plays one note at a time: each note ends where the next starts. */
function cleanMono(notes: Note[], len: number): Note[] {
  const out = [...notes].sort((a, b) => a.start - b.start || b.velocity - a.velocity).filter((n, i, all) => i === 0 || n.start !== all[i - 1]!.start);
  for (let i = 0; i < out.length; i++) {
    const n = out[i]!;
    const next = out[i + 1]?.start ?? len;
    n.length = Math.max(1, Math.min(n.length, next - n.start, len - n.start));
  }
  return out.filter((n) => n.start >= 0 && n.start < len);
}

// ---- The keys player ---------------------------------------------------------------

/** Voicings over CMaj7, simplest first: a triad, the 7th added, a spread 9th voicing. */
function voicing(cx: number, ld: number, high = false): number[] {
  const v = cx < 0.3 ? [60, 64, 67] : cx < 0.65 ? [59, 64, 67, 72] : [55, 59, 62, 64, 69];
  const out = high ? v.map((x) => x + 12) : v;
  if (ld > 0.72) out.push(out[out.length - 1]! + (out.length === 3 ? 12 : 5));
  return out;
}

/** Sixteenth-note rhythms over one bar of 16 (x: a hit; held until the next). */
const CHOPS = ['x..x..x...x.x...', 'x..x..x.x..x..x.', 'x.xx.x.xx.x.xx.x'];
const STABS = ['..x...x...x...x.', '..x..xx...x..x.x', '.xx..x.x.xx..x.x'];

function playKeys(c: Ctx): Note[] {
  const pattern = patternOf(c.p);
  const { steps, beats, cx, ld, p } = c;
  const sb = steps / beats;
  const base = 56 + 50 * ld;
  const notes: Note[] = [];
  const chord = (pitches: number[], s: number, len: number, v: number, b: number) => {
    for (const pitch of pitches)
      notes.push({ id: newId('n'), pitch, start: Math.round(b * c.barT + s * c.step), length: Math.max(1, Math.round(len * c.step)), velocity: vel(v) });
  };
  const level = Math.min(2, Math.floor(cx * 2.999));
  for (let b = 0; b < c.bars; b++) {
    const r = (s: number, tag: number) => chance(p.take, 200 + b, s, tag);
    const v = voicing(cx, ld);
    if (c.role === 'ending' && b === c.bars - 1) {
      chord(v, 0, steps, base + 8, b);
      continue;
    }
    if (c.role === 'break') {
      chord(v, 0, sb, base + 8, b);
      continue;
    }
    const fill = fillSteps(c, b);
    const end = fill ? steps - Math.min(fill, sb) : steps;
    const thin = c.role === 'intro' && b < Math.ceil(c.bars / 2);
    const grid = (rows: string[]) => {
      const row = rows[thin ? 0 : level]!;
      const hits: number[] = [];
      for (let s = 0; s < Math.min(end, steps); s++) if (row[s % 16] === 'x') hits.push(s);
      return hits;
    };
    if (pattern === 'stabs' || pattern === 'chops') {
      const hits = grid(pattern === 'stabs' ? STABS : CHOPS);
      hits.forEach((s, i) => {
        const next = hits[i + 1] ?? end;
        const len = pattern === 'stabs' ? Math.min(next - s, ld > 0.5 ? 1.5 : 1) : next - s - 0.25;
        // Chops: the top note jumps an octave now and then.
        const up = pattern === 'chops' && cx > 0.5 && r(s, 1) < 0.3 ? 12 : 0;
        chord(up ? [...v.slice(0, -1), v[v.length - 1]! + up] : v, s, Math.max(0.5, len), base + (s % sb === 0 ? 4 : 0) - (s % 2 === 1 ? 6 : 0), b);
      });
    } else if (pattern === 'comp') {
      const stride = cx > 0.45 && !thin ? sb / 2 : sb;
      for (let s = 0; s < end; s += stride) chord(v, s, stride * 0.85, base + (s % sb === 0 ? 6 : -6), b);
      if (cx > 0.75 && end === steps) chord(v, steps - 1, 1, base - 10, b);
    } else if (pattern === 'held') {
      chord(v, 0, end - 0.1, base, b);
      // Complex: a moving top note, a step at a time.
      if (cx > 0.5 && !thin) {
        const tops = [76, 74, 72, 71];
        for (let beat = 1; beat < beats; beat++) if (r(beat, 2) < cx - 0.3 && beat * sb < end) chord([tops[beat % tops.length]!], beat * sb, sb, base - 8, b);
      }
    } else {
      // Broken chords: the chord's notes one after another, eighths (sixteenths when complex).
      const stride = cx > 0.6 && !thin ? 1 : 2;
      const order = [48, 55, 60, 64, 67, 64, 60, 55];
      const up = cx > 0.35 ? [48, 55, 59, 64, 67, 71, 72, 71] : order;
      let i = 0;
      for (let s = 0; s < end; s += stride, i++) {
        const pitch = up[i % up.length]!;
        chord([pitch], s, Math.max(stride, 2) * 1.6, base - (s % sb === 0 ? 0 : 10), b);
      }
    }
    if (fill) {
      // A rising run of the chord's notes into the next bar.
      const run = [60, 64, 67, 71, 72, 76, 79, 84];
      const from = end;
      for (let s = from, i = 0; s < steps; s++, i++) chord([run[i % run.length]!], s, 1, base - 6 + i * 3, b);
    } else if (varied(c, b, 4) && pattern !== 'broken') chord(v, steps - sb / 2, sb / 2, base - 4, b);
  }
  return notes;
}

// ---- The synth player --------------------------------------------------------------

/** A two-bar riff in C (scale steps over CMaj7), one for each level of complexity. */
const RIFFS: readonly (readonly (readonly [step: number, pitch: number, len: number])[])[] = [
  [
    [0, 72, 6],
    [8, 71, 4],
    [12, 67, 4],
    [16, 72, 6],
    [24, 74, 8],
  ],
  [
    [0, 72, 3],
    [3, 74, 3],
    [6, 76, 2],
    [8, 74, 4],
    [12, 71, 4],
    [16, 72, 3],
    [19, 74, 3],
    [22, 79, 2],
    [24, 76, 8],
  ],
  [
    [0, 76, 2],
    [2, 74, 1],
    [3, 72, 3],
    [6, 74, 2],
    [8, 79, 2],
    [10, 76, 2],
    [12, 74, 2],
    [14, 72, 2],
    [16, 76, 2],
    [18, 74, 1],
    [19, 72, 3],
    [22, 71, 2],
    [24, 72, 3],
    [27, 74, 1],
    [28, 76, 4],
  ],
];

function playSynth(c: Ctx): Note[] {
  const pattern = patternOf(c.p);
  const { steps, beats, cx, ld, p } = c;
  const sb = steps / beats;
  const base = 60 + 48 * ld;
  const notes: Note[] = [];
  const push = (pitch: number, s: number, len: number, v: number, b: number, slide?: number) =>
    notes.push({
      id: newId('n'),
      pitch,
      start: Math.round(b * c.barT + s * c.step),
      length: Math.max(1, Math.round(len * c.step)),
      velocity: vel(v),
      ...(slide ? { slide } : {}),
    });
  for (let b = 0; b < c.bars; b++) {
    const r = (s: number, tag: number) => chance(p.take, 300 + b, s, tag);
    const thin = c.role === 'intro' && b < Math.ceil(c.bars / 2);
    if (c.role === 'ending' && b === c.bars - 1) {
      push(pattern === 'acid' ? 36 : 72, 0, steps, base, b);
      continue;
    }
    if (c.role === 'break') {
      push(pattern === 'acid' ? 36 : 72, 0, sb, base, b);
      continue;
    }
    const fill = fillSteps(c, b);
    const end = fill ? steps - Math.min(fill, sb) : steps;
    if (pattern === 'arp') {
      const stride = cx > 0.45 && !thin ? 1 : 2;
      const tones = cx > 0.7 ? [60, 64, 67, 71, 72, 76, 79, 83] : cx > 0.35 ? [60, 64, 67, 71, 72] : [60, 64, 67, 72];
      const upDown = [...tones, ...tones.slice(1, -1).reverse()];
      let i = b * 3;
      for (let s = 0; s < end; s += stride, i++) push(upDown[i % upDown.length]!, s, stride * (ld > 0.5 ? 0.6 : 0.85), base - (s % sb === 0 ? 0 : 12), b);
    } else if (pattern === 'pluck') {
      // A 3-3-2 pluck rhythm on the chord's notes.
      const rows = ['x..x..x.x..x..x.', 'x..x..x.x.xx..x.', 'x.xx.xx.x.xx.xxx'];
      const row = rows[thin ? 0 : Math.min(2, Math.floor(cx * 2.999))]!;
      const tones = [72, 67, 76, 71, 74, 67, 79, 72];
      let i = 0;
      for (let s = 0; s < end; s++) if (row[s % 16] === 'x') push(tones[(i++ + b) % tones.length]!, s, 1.5, base - (s % sb === 0 ? 0 : 8), b);
    } else if (pattern === 'lead') {
      const riff = RIFFS[thin ? 0 : Math.min(2, Math.floor(cx * 2.999))]!;
      const half = (b % 2) * 16;
      for (const [s, pitch, len] of riff) {
        const at = s - half;
        if (at < 0 || at >= end || at >= steps) continue;
        // The second time round the end of the riff answers a step higher.
        const answer = b % 4 === 3 && at >= 8 && r(at, 1) < c.fills ? 2 : 0;
        push(pitch + answer, at, Math.min(len, end - at) - 0.1, base + (at % sb === 0 ? 4 : -4), b);
      }
    } else if (pattern === 'pad') {
      const v = voicing(Math.max(0.35, cx), ld, true);
      for (const pitch of v) push(pitch, 0, end - 0.05, base - 10, b);
    } else {
      // Acid: a sixteenth line on the root, its octave and the 7th, accents and slides.
      const tones = [36, 36, 48, 36, 43, 36, 47, 48];
      for (let s = 0; s < end; s++) {
        const rest = r(s, 2) > 0.55 + cx * 0.45 && s % sb !== 0;
        if (rest) continue;
        const pitch = cx < 0.3 ? (s % 4 === 2 ? 48 : 36) : tones[Math.floor(r(s, 3) * tones.length)]!;
        const accent = r(s, 4) < 0.3 + ld * 0.3;
        const slide = cx > 0.5 && r(s, 5) < 0.2 ? 60 : undefined;
        push(pitch + 12, s, slide ? 1.05 : 0.6, accent ? base + 14 : base - 12, b, slide);
      }
    }
    if (fill) {
      // A run up into the next bar.
      const run = pattern === 'acid' ? [48, 50, 52, 55, 57, 59, 60, 62] : [72, 74, 76, 79, 81, 83, 84, 86];
      for (let s = end, i = 0; s < steps; s++, i++) push(run[i % run.length]!, s, 0.9, base - 6 + i * 3, b);
    } else if (varied(c, b, 5) && pattern !== 'pad' && pattern !== 'acid') push(79, steps - 2, 1.5, base - 8, b);
  }
  return notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

// ---- Playing a part ----------------------------------------------------------------

const KICK_KEYS = new Set([35, 36]);

/** The kick drum's hits in each bar of `sec`, from its drum parts (none: no drums). */
export function kickHits(style: Pick<Style, 'tracks' | 'beatsPerBar' | 'beatUnit'>, sec: Section): number[][] {
  const barT = barTicks(style);
  const out: number[][] = Array.from({ length: sec.bars }, () => []);
  for (const t of style.tracks) {
    if (!t.part.startsWith('rhythm')) continue;
    for (const n of sec.notes[t.id] ?? []) {
      if (!KICK_KEYS.has(n.pitch)) continue;
      const b = Math.floor(n.start / barT);
      if (b >= 0 && b < sec.bars) out[b]!.push(n.start - b * barT);
    }
  }
  return out.map((ts) => [...new Set(ts)].sort((a, b) => a - b));
}

/** Settings made safe to play (numbers in range, a known kind, style and pattern). */
export function cleanPlayer(x: unknown): PlayerSettings | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const kind = PLAYER_KINDS.find((k) => k === o.kind);
  if (!kind) return null;
  const style = PLAYER_STYLES.find((s) => s === o.style) ?? 'house';
  const pattern = typeof o.pattern === 'string' && PLAYER_PATTERNS[kind].some(([id]) => id === o.pattern) ? o.pattern : 'auto';
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : d);
  const take = typeof o.take === 'number' && Number.isFinite(o.take) ? Math.max(1, Math.min(9999, Math.round(o.take))) : 1;
  return {
    kind,
    style,
    complexity: num(o.complexity, 0.45),
    loudness: num(o.loudness, 0.6),
    fills: num(o.fills, 0.4),
    pattern,
    ...(kind === 'bass' ? { followKick: o.followKick === true } : {}),
    take,
    ...(typeof o.sig === 'string' ? { sig: o.sig.slice(0, 64) } : {}),
  };
}

/** The notes `p` plays in a section of `bars` bars of `style` (`kicks`: the drums' kick hits, for the bass). */
export function playPart(style: Pick<Style, 'beatsPerBar' | 'beatUnit'>, section: SectionId, bars: number, p: PlayerSettings, kicks: number[][] = []): Note[] {
  const barT = barTicks(style);
  const beats = Math.max(1, style.beatsPerBar);
  const beatT = barT / beats;
  const step = beatT / 4;
  const role = roleOf(section);
  const n = Math.max(1, Math.min(64, Math.round(bars)));
  const c: Ctx = {
    p,
    role,
    bars: n,
    barT,
    beatT,
    step,
    steps: beats * 4,
    beats,
    cx: clamp01(p.complexity),
    ld: clamp01(p.loudness),
    fills: clamp01(p.fills),
    phrase: n >= 8 && p.fills < 0.5 ? 8 : n >= 4 ? 4 : n >= 2 ? 2 : 1,
    kicks,
  };
  const notes =
    p.kind === 'drummer'
      ? playDrums(c)
      : p.kind === 'bass'
        ? playBass(c)
        : p.kind === 'keys'
          ? playKeys(c)
          : p.kind === 'guitar'
            ? writeGuitar({
                beatsPerBar: beats,
                beatUnit: style.beatUnit,
                bars: n,
                pattern: patternOf(p) as GuitarPattern,
                complexity: c.cx,
                loudness: c.ld,
                fills: c.fills,
                take: p.take,
                role,
                phrase: c.phrase,
              })
            : playSynth(c);
  const len = n * barT;
  return notes
    .filter((x) => x.start >= 0 && x.start < len)
    .map((x) => ({ ...x, length: Math.max(1, Math.min(x.length, len - x.start)) }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** A short fingerprint of a part's notes (to tell when they were changed by hand). */
export function notesSig(notes: readonly Note[]): string {
  let h = 2166136261;
  for (const n of notes) for (const v of [n.pitch, n.start, n.length, n.velocity, n.slide ?? 0]) h = Math.imul(h ^ v, 16777619);
  return `${notes.length}:${(h >>> 0).toString(36)}`;
}

/** The players of a section (only those whose track still exists). */
export function playersOf(style: Pick<Style, 'tracks'>, sec: Section | undefined): Record<string, PlayerSettings> {
  const out: Record<string, PlayerSettings> = {};
  for (const [id, p] of Object.entries(sec?.players ?? {})) if (style.tracks.some((t) => t.id === id)) out[id] = p;
  return out;
}

/** Whether the part's notes are still the ones its player wrote. */
export function playerEdited(sec: Section | undefined, trackId: string): boolean {
  const p = sec?.players?.[trackId];
  return !!p?.sig && p.sig !== notesSig(sec?.notes[trackId] ?? []);
}

function writeOne(style: Style, sec: Section, section: SectionId, track: Track, p: PlayerSettings): Section {
  const kicks = p.kind === 'bass' && p.followKick ? kickHits(style, sec) : [];
  const notes = playPart(style, section, sec.bars, p, kicks);
  return { ...sec, notes: { ...sec.notes, [track.id]: notes }, players: { ...(sec.players ?? {}), [track.id]: { ...p, sig: notesSig(notes) } } };
}

/**
 * Put player `p` on `trackId` in `section` (or change its settings) and write
 * its notes; a bass player following the kick plays again when the drums
 * change. The style is unchanged when the section or the track is missing.
 */
export function setPlayer(style: Style, section: SectionId, trackId: string, p: PlayerSettings): Style {
  let sec = style.sections[section];
  const track = style.tracks.find((t) => t.id === trackId);
  if (!sec || !track) return style;
  sec = writeOne(style, sec, section, track, p);
  // The drums changed: bass players locked to the kick play to the new kick.
  if (p.kind === 'drummer')
    for (const [id, other] of Object.entries(sec.players ?? {})) {
      const t = style.tracks.find((x) => x.id === id);
      if (t && other.kind === 'bass' && other.followKick && !playerEdited(sec, id)) sec = writeOne(style, sec, section, t, other);
    }
  return { ...style, sections: { ...style.sections, [section]: sec } };
}

/**
 * A guitar player on `trackId`: as setPlayer, and the part made ready for
 * it, a Mega guitar (the one its way of playing suits, unless it has one)
 * that follows the chord as a guitar does.
 */
export function putGuitarPlayer(style: Style, section: SectionId, trackId: string, p: PlayerSettings): Style {
  const track = style.tracks.find((t) => t.id === trackId);
  if (!track || !style.sections[section]) return style;
  const voice = isMegaVoice(track.voice) ? track.voice : GUITAR_PATTERN_SOUND[patternOf(p) as GuitarPattern];
  const ready =
    track.voice === voice && track.follow === 'chord'
      ? style
      : { ...style, tracks: style.tracks.map((t) => (t.id === trackId ? { ...t, voice, follow: 'chord' as const } : t)) };
  return setPlayer(ready, section, trackId, p);
}

/** Commit: the player leaves and its notes stay, to edit by hand. */
export function commitPlayer(style: Style, section: SectionId, trackId: string): Style {
  const sec = style.sections[section];
  if (!sec?.players?.[trackId]) return style;
  const players = { ...sec.players };
  delete players[trackId];
  const next: Section = { ...sec };
  if (Object.keys(players).length) next.players = players;
  else delete next.players;
  return { ...style, sections: { ...style.sections, [section]: next } };
}

/** How a player plays each kind of section when set up for the whole style: [complexity, loudness, fills] offsets. */
const SECTION_FEEL: Partial<Record<SectionId, readonly [number, number, number]>> = {
  introA: [-0.3, -0.25, 0],
  introB: [-0.2, -0.15, 0],
  introC: [-0.1, -0.05, 0],
  mainA: [-0.3, -0.2, -0.15],
  mainB: [-0.1, -0.05, 0],
  mainC: [0.1, 0.1, 0.1],
  mainD: [0.3, 0.25, 0.2],
  fillA: [-0.2, -0.1, 0.3],
  fillB: [0, 0, 0.4],
  fillC: [0.1, 0.1, 0.5],
  fillD: [0.25, 0.2, 0.6],
  break: [0, 0, 0.3],
  endingA: [-0.2, -0.1, 0],
  endingB: [0, 0, 0],
  endingC: [0.2, 0.15, 0],
};

/** `p` as it plays in `section` when one player plays the whole style (Main A simplest … Main D busiest). */
export function playerForSection(p: PlayerSettings, section: SectionId): PlayerSettings {
  const [dc, dl, df] = SECTION_FEEL[section] ?? [0, 0, 0];
  const round = (v: number) => Math.round(clamp01(v) * 100) / 100;
  return { ...p, complexity: round(p.complexity + dc), loudness: round(p.loudness + dl), fills: round(p.fills + df) };
}

/**
 * The same player on `trackId` in every section the style has, each section
 * played its own way (playerForSection, around the settings `p`).
 */
export function setPlayerEverywhere(style: Style, trackId: string, p: PlayerSettings): Style {
  let out = style;
  for (const id of Object.keys(style.sections) as SectionId[]) out = setPlayer(out, id, trackId, playerForSection(p, id));
  return out;
}
