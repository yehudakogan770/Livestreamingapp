// The guitar part writer: chords in, a guitar part out, written the way a
// Yamaha Mega Voice guitar expects it (theory/megaVoice.ts). Each note's
// velocity is a way of playing (open soft to hard, dead, muted, hammer-on,
// slide, harmonic) and the keys above the guitar carry its noises (strum
// noise with the pick, fret noise on a chord change, a slide along the
// strings, a knock on the body), so the part plays right on the keyboard with
// a Mega guitar and in Lumora with its Mega guitar sounds.
//
// Four ways of playing:
// - Strum: down and up strokes (each string a few ticks after the last,
//   low to high going down, the top strings only coming up), ghost strokes
//   and dead "chucks" on the backbeat as the part gets busier.
// - Arpeggio: a picked pattern over the chord shape, the bass on the beat,
//   hammer-ons as it gets busier, harmonics to finish.
// - Power: root, fifth and octave on the low strings, palm-muted eighths
//   between open accents.
// - Funk: sixteenth-note scratches (dead notes) around short stabs on the
//   top three strings, alternating down and up.
// Fills slide into the next bar with a crescendo of strums or a run, with
// fret noise before the chord changes.
//
// The chords are one per bar (repeating); a style's parts are written over
// the source chord (C Maj7) as every Yamaha style is, so the keyboard's
// Guitar rule fits them to the left hand.

import type { Chord, Note } from '../model';
import { PPQ, newId } from '../model';
import { CHORD_INTERVALS, mod12 } from '../theory/chords';
import { guitarVoicing } from '../theory/patterns';
import { MEGA_NOISE_KEYS, megaVelocity, type MegaNoise, type MegaZone } from '../theory/megaVoice';

export const GUITAR_PATTERNS = ['strum', 'arpeggio', 'power', 'funk'] as const;
export type GuitarPattern = (typeof GUITAR_PATTERNS)[number];

export const GUITAR_PATTERN_NAMES: Record<GuitarPattern, string> = {
  strum: 'Strummed chords',
  arpeggio: 'Picked arpeggio',
  power: 'Power chords',
  funk: 'Funk mutes',
};

/** The Mega guitar each way of playing suits best. */
export const GUITAR_PATTERN_SOUND: Record<GuitarPattern, string> = {
  strum: 'mg-steel',
  arpeggio: 'mg-nylon',
  power: 'mg-distortion',
  funk: 'mg-clean',
};

/** What a section is for (as the session players hear it). */
export type GuitarRole = 'intro' | 'main' | 'fill' | 'break' | 'ending';

export interface GuitarOptions {
  /** Beats in a bar and what a beat is (4 for a quarter note). */
  beatsPerBar: number;
  beatUnit?: number;
  bars: number;
  pattern: GuitarPattern;
  /** 0 Simple … 1 Complex. */
  complexity: number;
  /** 0 Soft … 1 Loud. */
  loudness: number;
  /** 0 none … 1 a fill every phrase. */
  fills: number;
  /** Another take plays the same settings another way. */
  take: number;
  role?: GuitarRole;
  /** One chord a bar, repeating (none: the source chord, C Maj7). */
  chords?: readonly Chord[];
  /** Bars a phrase lasts (a fill comes at its end). Default: 4 (2 or 1 in shorter sections). */
  phrase?: number;
}

const SOURCE: Chord = { root: 0, type: 'maj7' };

/** A number 0–1 from the take and the place (the same place always gives the same number). */
function chance(take: number, ...at: number[]): number {
  let h = 2166136261 ^ Math.imul(take + 7, 0x9e3779b1);
  for (const n of at) {
    h = Math.imul(h ^ (n & 0xffff), 16777619);
    h ^= h >>> 13;
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const sameChord = (a: Chord, b: Chord) => a.root === b.root && a.type === b.type && a.bass === b.bass;
const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

// ---- Shapes on the neck ----------------------------------------------------------------

/** The strummed shape of `chord` (low to high): the open chord or barre a player would use. */
export function strumShape(chord: Chord): number[] {
  return guitarVoicing(chord).pitches;
}

/** Root, fifth and octave on the low E or A string (the lower of the two that keeps the hand under the 8th fret). */
export function powerShape(chord: Chord): number[] {
  const root = mod12(chord.bass ?? chord.root);
  const onE = 40 + mod12(root - 4);
  const low = onE - 40 <= 7 ? onE : 45 + mod12(root - 9);
  const fifth = CHORD_INTERVALS[chord.type].includes(6) && !CHORD_INTERVALS[chord.type].includes(7) ? 6 : 7;
  return [low, low + fifth, low + 12];
}

/** Three notes on the top strings (from about E4), close together: the funk player's shape. */
export function funkShape(chord: Chord): number[] {
  const iv = CHORD_INTERVALS[chord.type];
  const tones = [0, iv.find((i) => i === 3 || i === 4) ?? iv[1] ?? 7, iv.find((i) => i === 6 || i === 7 || i === 8) ?? 7];
  return tones.map((i) => 62 + mod12(chord.root + i - 62)).sort((a, b) => a - b);
}

// ---- Writing ---------------------------------------------------------------------------

interface Ctx {
  o: GuitarOptions;
  role: GuitarRole;
  barT: number;
  step: number;
  steps: number;
  beats: number;
  sb: number;
  cx: number;
  ld: number;
  fills: number;
  phrase: number;
  notes: Note[];
}

/** The open zone for a loudness (and one louder for an accent). */
function openZone(ld: number, accent = 0): MegaZone {
  const level = Math.max(0, Math.min(2, (ld < 0.36 ? 0 : ld < 0.72 ? 1 : 2) + accent));
  return level === 0 ? 'openSoft' : level === 1 ? 'openMedium' : 'openHard';
}

function add(c: Ctx, pitch: number, at: number, len: number, velocity: number) {
  c.notes.push({ id: newId('n'), pitch, start: Math.round(at), length: Math.max(1, Math.round(len)), velocity });
}

/** A noise key at tick `at`. */
function noise(c: Ctx, kind: MegaNoise, at: number, strength: number) {
  add(c, MEGA_NOISE_KEYS[kind].key, at, c.step / 2, Math.max(8, Math.min(127, Math.round(30 + strength * 80))));
}

/** One stroke over `shape`: each string `gap` ticks after the last (low to high down, high to low up), all held to `end`. */
function stroke(c: Ctx, shape: readonly number[], at: number, end: number, up: boolean, zone: MegaZone, strength: number, gap: number) {
  const order = up ? [...shape].reverse() : [...shape];
  order.forEach((p, i) => {
    const s = at + i * gap;
    add(c, p, s, Math.max(c.step / 4, end - s), megaVelocity(zone, strength - i * 0.04));
  });
}

/** Whether bar `b` ends a phrase (and may carry a fill). */
function phraseEnd(c: Ctx, b: number): boolean {
  if (c.role === 'fill') return true;
  if (c.role === 'ending') return false;
  return c.o.bars > 1 && (b + 1) % c.phrase === 0;
}

/** How many sixteenths at the end of bar `b` are a fill (0: none). */
function fillSteps(c: Ctx, b: number): number {
  if (c.role === 'fill') return Math.round((c.steps * (0.25 + 0.75 * Math.max(0.35, c.fills))) / c.sb) * c.sb;
  if (!phraseEnd(c, b) || c.fills < 0.12) return 0;
  if (c.fills < 0.45) return c.sb;
  if (c.fills < 0.8) return 2 * c.sb;
  return c.steps;
}

const STRUMS = ['D...D...D...D...', 'D...D.U...U.D.U.', 'D.dUX.UdD.dUX.Ud'];
const POWERS = ['P.......P.......', 'P.M.M.M.P.M.M.M.', 'P.MMM.MMP.MMMPM.'];
const FUNKS = ['S..X..S...S.X...', '..S.X.SX.XS.X.SX', 'XXSXXXSXXSXXSXSX'];

/** A row's hits within the first `end` sixteenths of a bar of `steps`. */
function hits(row: string, steps: number, end: number): { s: number; ch: string }[] {
  const out: { s: number; ch: string }[] = [];
  for (let s = 0; s < Math.min(end, steps); s++) {
    const ch = row[s % 16]!;
    if (ch !== '.') out.push({ s, ch });
  }
  return out;
}

function strumBar(c: Ctx, b: number, chord: Chord, level: number, end: number) {
  const shape = strumShape(chord);
  const top = shape.slice(-4);
  const ghost = shape.slice(-3);
  const t0 = b * c.barT;
  const gapDown = Math.max(4, Math.round(c.step / 10));
  const gapUp = Math.max(3, Math.round(c.step / 14));
  const list = hits(STRUMS[level]!, c.steps, end);
  list.forEach(({ s, ch }, i) => {
    const next = list[i + 1]?.s ?? end;
    const at = t0 + s * c.step;
    const hold = t0 + next * c.step - 2;
    const onBeat = s % c.sb === 0;
    const accent = onBeat && (s / c.sb) % 2 === 0 ? 1 : 0;
    const r = chance(c.o.take, 300 + b, s);
    if (ch === 'D') {
      stroke(c, shape, at, hold, false, openZone(c.ld, accent), 0.4 + 0.5 * r, gapDown);
      if (c.cx > 0.55 && accent) noise(c, 'strumDown', at, c.ld * 0.6);
    } else if (ch === 'U') {
      stroke(c, top, at, hold, true, openZone(c.ld, -1), 0.3 + 0.4 * r, gapUp);
      if (c.cx > 0.8) noise(c, 'strumUp', at, c.ld * 0.4);
    } else if (ch === 'd' || ch === 'u') {
      stroke(c, ghost, at, Math.min(hold, at + c.step * 1.5), ch === 'u', 'openSoft', 0.3 + 0.3 * r, gapUp);
    } else if (ch === 'X') {
      // A chuck: the strings deadened by the strumming hand, on the backbeat.
      stroke(c, shape, at, at + c.step * 0.45, false, 'dead', 0.4 + 0.4 * r, gapUp);
      noise(c, 'strumDown', at, c.ld * 0.7);
    }
  });
}

function powerBar(c: Ctx, b: number, chord: Chord, level: number, end: number) {
  const shape = powerShape(chord);
  const t0 = b * c.barT;
  const list = hits(POWERS[level]!, c.steps, end);
  list.forEach(({ s, ch }, i) => {
    const next = list[i + 1]?.s ?? end;
    const at = t0 + s * c.step;
    const r = chance(c.o.take, 400 + b, s);
    if (ch === 'P') stroke(c, shape, at, t0 + next * c.step - 2, false, openZone(c.ld, 1), 0.5 + 0.5 * r, 3);
    // Palm mutes: the root and fifth only, short.
    else stroke(c, shape.slice(0, 2), at, at + c.step * 0.8, false, 'mute', 0.35 + 0.5 * c.ld + 0.1 * r, 2);
  });
  // Busier: a slide down the neck out of the last chord of a phrase.
  if (c.cx > 0.6 && phraseEnd(c, b) && end === c.steps) noise(c, 'slideNoise', t0 + (c.steps - 1) * c.step, c.ld);
}

function funkBar(c: Ctx, b: number, chord: Chord, level: number, end: number) {
  const shape = funkShape(chord);
  const t0 = b * c.barT;
  const list = hits(FUNKS[level]!, c.steps, end);
  for (const { s, ch } of list) {
    const at = t0 + s * c.step;
    const up = s % 2 === 1;
    const r = chance(c.o.take, 500 + b, s);
    if (ch === 'S') stroke(c, shape, at, at + c.step * 0.9, up, openZone(c.ld, s % c.sb === 0 ? 1 : 0), 0.5 + 0.4 * r, 3);
    else stroke(c, shape, at, at + c.step * 0.4, up, 'dead', 0.3 + 0.5 * r, 3);
  }
}

/** The scale step below `pitch` over the chord (for a hammer-on from it). */
function stepBelow(pitch: number, chord: Chord): number {
  const iv = CHORD_INTERVALS[chord.type];
  const rel = mod12(pitch - chord.root);
  // A chord tone's lower neighbor a whole step down, unless that lands on another chord tone (then a half step).
  const down = iv.includes(mod12(rel - 2)) ? 1 : 2;
  return pitch - down;
}

function arpBar(c: Ctx, b: number, chord: Chord, end: number) {
  const shape = strumShape(chord);
  const t0 = b * c.barT;
  const n = shape.length;
  // Bass on the beat, then up and around the top strings.
  const order = n >= 5 ? [0, 2, 3, 4, 3, 2, 1, 3] : [0, 1, 2, n - 1, 2, 1, 0, 2].map((i) => Math.min(n - 1, i));
  const stride = c.cx > 0.66 ? 1 : 2;
  let i = 0;
  for (let s = 0; s < end; s += stride, i++) {
    const idx = order[i % order.length]!;
    const pitch = shape[Math.min(n - 1, idx)]!;
    const at = t0 + s * c.step;
    const onBar = s === 0;
    const r = chance(c.o.take, 600 + b, s);
    const ring = Math.min(c.sb * 2, end - s) * c.step - 2;
    // A hammer-on now and then: the note below picked, the chord tone hammered half a step later.
    if (!onBar && stride === 2 && c.cx > 0.45 && r < c.cx - 0.35 && idx > 0) {
      add(c, stepBelow(pitch, chord), at, c.step * 0.9, megaVelocity('openSoft', 0.6));
      add(c, pitch, at + c.step, ring - c.step, megaVelocity('hammer', 0.5));
      continue;
    }
    add(c, pitch, at, ring, megaVelocity(onBar ? openZone(c.ld, 1) : openZone(c.ld), 0.3 + 0.5 * r));
  }
}

/** The end of a phrase: a run or a crescendo of strums into the next bar, fret noise before it. */
function fillBar(c: Ctx, b: number, chord: Chord, next: Chord, from: number) {
  const t0 = b * c.barT;
  const pattern = c.o.pattern;
  if (pattern === 'arpeggio') {
    // Down the chord shape in sixteenths, the last note sliding into the next chord's bass.
    const shape = strumShape(chord);
    for (let s = from, i = 0; s < c.steps; s++, i++) {
      const pitch = shape[shape.length - 1 - (i % shape.length)]!;
      const last = s === c.steps - 1;
      add(
        c,
        last ? strumShape(next)[0]! : pitch,
        t0 + s * c.step,
        c.step * (last ? 1.5 : 1) - 2,
        megaVelocity(last ? 'slide' : openZone(c.ld), 0.4 + (i / 16) * 0.5),
      );
    }
  } else {
    // Sixteenth strokes, down and up, louder to the bar line.
    const shape = pattern === 'power' ? powerShape(chord) : pattern === 'funk' ? funkShape(chord) : strumShape(chord);
    const span = c.steps - from;
    for (let s = from; s < c.steps; s++) {
      const k = (s - from) / Math.max(1, span - 1);
      const up = (s - from) % 2 === 1;
      const zone: MegaZone = pattern === 'power' && !up ? 'mute' : k < 0.34 ? 'openSoft' : k < 0.67 ? 'openMedium' : 'openHard';
      stroke(c, up ? shape.slice(-3) : shape, t0 + s * c.step, t0 + (s + 1) * c.step - 2, up, zone, 0.3 + 0.6 * k, 3);
    }
  }
  if (c.cx >= 0.3) noise(c, 'fret', t0 + (c.steps - 0.5) * c.step, c.ld * 0.5);
}

/** The guitar part for `o`, its notes sorted by start (velocities and noise keys for a Mega Voice). */
export function writeGuitar(o: GuitarOptions): Note[] {
  const beats = Math.max(1, Math.round(o.beatsPerBar));
  const barT = (beats * PPQ * 4) / (o.beatUnit ?? 4);
  const steps = beats * 4;
  const bars = Math.max(1, Math.min(64, Math.round(o.bars)));
  const role = o.role ?? 'main';
  const chords = o.chords?.length ? o.chords : [SOURCE];
  const c: Ctx = {
    o: { ...o, bars },
    role,
    barT,
    step: barT / steps,
    steps,
    beats,
    sb: 4,
    cx: clamp01(o.complexity),
    ld: clamp01(o.loudness),
    fills: clamp01(o.fills),
    phrase: o.phrase ?? (bars >= 4 ? 4 : bars >= 2 ? 2 : 1),
    notes: [],
  };
  const level = Math.min(2, Math.floor(c.cx * 2.999));
  for (let b = 0; b < bars; b++) {
    const chord = chords[b % chords.length]!;
    const next = chords[(b + 1) % chords.length]!;
    const t0 = b * barT;
    if (role === 'ending' && b === bars - 1) {
      // A last big chord, then harmonics ringing over it (power: the chord held, and a slide away).
      const shape = o.pattern === 'power' ? powerShape(chord) : o.pattern === 'funk' ? funkShape(chord) : strumShape(chord);
      stroke(c, shape, t0, t0 + barT - 2, false, 'openHard', 0.8, Math.round(c.step / 8));
      if (o.pattern === 'power') noise(c, 'slideNoise', t0 + 2 * beats * c.step, c.ld);
      else
        for (const [i, p] of strumShape(chord).slice(-3).entries())
          add(c, p, t0 + (beats / 2) * 4 * c.step + i * 12, barT / 2 - i * 12 - 2, megaVelocity('harmonics', 0.5));
      continue;
    }
    if (role === 'break') {
      const shape = o.pattern === 'power' ? powerShape(chord) : o.pattern === 'funk' ? funkShape(chord) : strumShape(chord);
      stroke(c, shape, t0, t0 + c.sb * c.step - 2, false, openZone(c.ld, 1), 0.7, 6);
      if (c.cx > 0.5) noise(c, 'body', t0 + 2 * c.sb * c.step, c.ld);
      continue;
    }
    const fill = fillSteps(c, b);
    const end = fill ? c.steps - Math.min(fill, c.steps) : c.steps;
    // An intro starts simpler.
    const lv = role === 'intro' && b < Math.ceil(bars / 2) ? 0 : level;
    if (end > 0) {
      if (o.pattern === 'strum') strumBar(c, b, chord, lv, end);
      else if (o.pattern === 'power') powerBar(c, b, chord, lv, end);
      else if (o.pattern === 'funk') funkBar(c, b, chord, lv, end);
      else arpBar(c, b, chord, end);
    }
    if (fill) fillBar(c, b, chord, next, end);
    else if (c.cx >= 0.3 && bars > 1 && (!sameChord(next, chord) || phraseEnd(c, b)) && b < bars - 1 && o.pattern !== 'arpeggio')
      // The hand moving to the next chord.
      noise(c, 'fret', t0 + (c.steps - 0.5) * c.step, c.ld * 0.4);
  }
  const len = bars * barT;
  return c.notes
    .filter((n) => n.start >= 0 && n.start < len)
    .map((n) => ({ ...n, length: Math.max(1, Math.min(n.length, len - n.start)) }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
