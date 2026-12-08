// A small text notation for writing style parts by hand, the way the starter
// styles are written: drum lines as step strings, bass lines and phrases as
// note names, chord parts as hits on a voicing. Everything is written over the
// source chord (CMaj7), like Yamaha's styles, and can be moved along the C
// major scale (a bar "on the V" plays the same shape a 5th up), so intros and
// endings carry their own chord changes while still following the left hand.
//
// Drum steps (one character a step; the bar is divided evenly by the string's
// length): X accent, x normal, m medium, o ghost, g soft ghost, . rest.
//
// Lines and chord parts: space-separated tokens, one a step, bars split by
// "|". A note is a name and octave ("C2", "F#4", "Bb3"), several at once
// joined by "+" ("E5+G5"). Chord parts play their voicing: "*" all of it, "D"
// a down strum, "U" an up strum of the top strings, digits single notes of the
// voicing counted from the lowest ("0", "13"). "-" holds the note before, "."
// is a rest. A token may end in "!" (accent), "~" (soft) or "_" (ghost).

import type { Note } from '../model';
import { newId } from '../model';
import { mod12 } from './chords';

/** Velocities of the drum step characters. */
export const STEP_VELOCITIES: Record<string, number> = { X: 118, x: 96, m: 78, o: 56, g: 40 };
/** Velocities of a token's ending. */
const TOKEN_VELOCITY = { accent: 116, normal: 96, soft: 72, ghost: 50 } as const;

/** One drum line: its key and one step string a bar (repeated when shorter than the section). */
export type DrumRow = readonly [key: number, bars: string | readonly string[]];
export type Groove = readonly DrumRow[];

const NAMES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** MIDI pitch of a note name ("C4" = 60), or null. */
export function pitchOf(name: string): number | null {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  if (!m) return null;
  const pc = NAMES[m[1]!]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return (Number(m[3]) + 1) * 12 + pc;
}

/** The bars of a line or chord part: tokens by bar. */
export function parseBars(src: string): string[][] {
  return src
    .split('|')
    .map((b) => b.trim().split(/\s+/).filter(Boolean))
    .filter((b) => b.length > 0);
}

const C_MAJOR = [0, 2, 4, 5, 7, 9, 11];

/**
 * `pitch` moved `steps` along the C major scale (up for positive). A note
 * outside the scale keeps its distance from the scale note below it.
 */
export function shiftDiatonic(pitch: number, steps: number): number {
  if (!steps) return pitch;
  const pc = mod12(pitch);
  let deg = 0;
  for (let i = 0; i < 7; i++) if (C_MAJOR[i]! <= pc) deg = i;
  const extra = pc - C_MAJOR[deg]!;
  const base = pitch - pc + C_MAJOR[deg]!;
  const total = deg + steps;
  const oct = Math.floor(total / 7);
  const d = total - oct * 7;
  return base - C_MAJOR[deg]! + oct * 12 + C_MAJOR[d]! + extra;
}

/**
 * The scale steps a bar on chord degree `degree` (0 = I … 6 = vii) moves its
 * notes: up to the IV, down from the V, so voices move no more than a 4th.
 */
export function degreeShift(degree: number): number {
  const d = ((degree % 7) + 7) % 7;
  return d <= 3 ? d : d - 7;
}

/** How a part's notes are timed and shaded. */
export interface Feel {
  /** Where the off-beat of a swung pair falls (0.5 straight, 0.67 a triplet shuffle). */
  swing: number;
  /** What is swung: eighth notes (8) or 16th notes (16). */
  swingGrid: 8 | 16;
  /** Most ticks a note is moved early or late (a played feel). */
  humanize: number;
  /** Most a velocity is moved up or down. */
  velocityJitter: number;
}

export const STRAIGHT: Feel = { swing: 0.5, swingGrid: 16, humanize: 0, velocityJitter: 0 };

/** A small repeatable random source (the same seed always gives the same feel). */
export function seeded(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `tick` with swing applied: the off-beat of each swung pair moved later, everything between in proportion. */
export function swingTick(tick: number, beatT: number, feel: Pick<Feel, 'swing' | 'swingGrid'>): number {
  if (feel.swing === 0.5) return tick;
  const unit = feel.swingGrid === 8 ? beatT : beatT / 2;
  const base = Math.floor(tick / unit) * unit;
  const f = (tick - base) / unit;
  const r = feel.swing;
  const w = f <= 0.5 ? (f / 0.5) * r : r + ((f - 0.5) / 0.5) * (1 - r);
  return Math.round(base + w * unit);
}

/** Options shared by every part made from the notation. */
export interface RenderOptions {
  /** Ticks a bar and a beat. */
  barT: number;
  beatT: number;
  /** How many bars to make (patterns shorter than this repeat). */
  bars: number;
  feel: Feel;
  /** Random source for the played feel. */
  rnd: () => number;
  /** Multiplies every velocity (a section's level). */
  dynamics?: number;
  /** Chord degree of each bar (0 = I …), for lines that follow the written changes; missing bars stay on I. */
  degrees?: readonly number[];
}

/** Whether a grid of `steps` a bar is swung (even divisions of the beat only, never triplets). */
function swingable(steps: number, opts: RenderOptions): boolean {
  const perBeat = (steps * opts.beatT) / opts.barT;
  return Math.abs(perBeat - Math.round(perBeat)) < 1e-6 && (Math.round(perBeat) === 2 || Math.round(perBeat) === 4);
}

function clampVel(v: number): number {
  return Math.max(1, Math.min(127, Math.round(v)));
}

/** Times and shades a raw hit. */
function place(
  opts: RenderOptions,
  start: number,
  end: number,
  velocity: number,
  swing: boolean,
  timing = 1,
): { start: number; end: number; velocity: number } {
  const s0 = swing ? swingTick(start, opts.beatT, opts.feel) : start;
  const e0 = swing ? swingTick(end, opts.beatT, opts.feel) : end;
  const h = opts.feel.humanize * timing;
  const jitter = h ? Math.round((opts.rnd() * 2 - 1) * h) : 0;
  const vj = opts.feel.velocityJitter ? (opts.rnd() * 2 - 1) * opts.feel.velocityJitter : 0;
  // A note on a bar line is only ever late: early, it would sound in the bar before (and its chord).
  const s = Math.max(0, s0 + (s0 % opts.barT === 0 ? Math.abs(jitter) : jitter));
  return { start: s, end: Math.max(s + 1, e0 + jitter), velocity: clampVel(velocity * (opts.dynamics ?? 1) + vj) };
}

/** Kick and snare sit in the pocket; cymbals and hand percussion move more. */
const TIGHT_KEYS = new Set([35, 36, 38, 40, 39, 37]);

/** A drum groove played for `opts.bars` bars. `len` is how long each hit is written. */
export function drumNotes(groove: Groove, opts: RenderOptions, len = 60): Note[] {
  const out: Note[] = [];
  for (const [key, barsIn] of groove) {
    const bars = typeof barsIn === 'string' ? [barsIn] : barsIn;
    for (let b = 0; b < opts.bars; b++) {
      const steps = bars[b % bars.length]!;
      const step = opts.barT / steps.length;
      const sw = swingable(steps.length, opts);
      [...steps].forEach((c, i) => {
        const v = STEP_VELOCITIES[c];
        if (v === undefined) return;
        const at = b * opts.barT + i * step;
        const p = place(opts, at, at + Math.min(len, step), v, sw, TIGHT_KEYS.has(key) ? 0.5 : 1);
        out.push({ id: newId('n'), pitch: key, start: p.start, length: p.end - p.start, velocity: p.velocity });
      });
    }
  }
  return out;
}

interface Hit {
  pitches: number[];
  start: number;
  end: number;
  velocity: number;
  strum: 'down' | 'up' | null;
  swing: boolean;
}

function tokenVelocity(tok: string): [string, number] {
  const last = tok[tok.length - 1];
  if (last === '!') return [tok.slice(0, -1), TOKEN_VELOCITY.accent];
  if (last === '~') return [tok.slice(0, -1), TOKEN_VELOCITY.soft];
  if (last === '_') return [tok.slice(0, -1), TOKEN_VELOCITY.ghost];
  return [tok, TOKEN_VELOCITY.normal];
}

/** The pitches a token plays: note names, or (with a voicing) chord symbols. Null for a rest or hold. */
function tokenPitches(body: string, voicing?: readonly number[]): { pitches: number[]; strum: 'down' | 'up' | null } | null {
  if (body === '.' || body === '-') return null;
  if (voicing) {
    const sorted = [...voicing].sort((a, b) => a - b);
    if (body === '*') return { pitches: sorted, strum: null };
    if (body === 'D') return { pitches: sorted, strum: 'down' };
    if (body === 'U') return { pitches: sorted.slice(-Math.min(sorted.length, 4)), strum: 'up' };
    if (body === 'L') return { pitches: sorted.slice(0, 2), strum: null };
    if (body === 'H') return { pitches: sorted.slice(-3), strum: null };
    if (/^\d+$/.test(body)) {
      const ps = [...body].map((d) => sorted[Number(d)]).filter((p): p is number => p !== undefined);
      return ps.length ? { pitches: ps, strum: null } : null;
    }
  }
  const ps = body.split('+').map(pitchOf);
  if (ps.some((p) => p === null)) throw new Error(`Unknown note "${body}"`);
  return { pitches: ps as number[], strum: null };
}

/** Reads a line or chord part into hits (before timing and the chord changes). */
function hits(src: string, opts: RenderOptions, voicing?: readonly number[]): Hit[] {
  const bars = parseBars(src);
  if (!bars.length) return [];
  const out: Hit[] = [];
  let open: Hit | null = null;
  for (let b = 0; b < opts.bars; b++) {
    const toks = bars[b % bars.length]!;
    const step = opts.barT / toks.length;
    const sw = swingable(toks.length, opts);
    toks.forEach((tok, i) => {
      const at = b * opts.barT + i * step;
      if (tok === '-') {
        if (open) open.end = at + step;
        return;
      }
      open = null;
      const [body, velocity] = tokenVelocity(tok);
      const p = tokenPitches(body, voicing);
      if (!p) return;
      const h: Hit = { pitches: p.pitches, start: at, end: at + step, velocity, strum: p.strum, swing: sw };
      out.push(h);
      open = h;
    });
  }
  return out;
}

export interface LineOptions extends RenderOptions {
  /** How much of each note's time it sounds (1 legato, 0.5 staccato). */
  gate?: number;
  /** Ticks between strings of a strum (and a little spread on block chords). */
  strum?: number;
}

/** Notes of a line (bass, phrase) or chord part (with `voicing`), moved to each bar's written chord. */
export function lineNotes(src: string, opts: LineOptions, voicing?: readonly number[]): Note[] {
  const gate = opts.gate ?? 0.92;
  const out: Note[] = [];
  for (const h of hits(src, opts, voicing)) {
    const bar = Math.floor(h.start / opts.barT);
    const shift = degreeShift(opts.degrees?.[bar] ?? 0);
    const span = h.end - h.start;
    const end = h.start + Math.max(30, Math.round(span * gate));
    const pitches = h.pitches.map((p) => shiftDiatonic(p, shift));
    const order = h.strum === 'up' ? [...pitches].sort((a, b) => b - a) : [...pitches].sort((a, b) => a - b);
    const p = place(opts, h.start, end, h.velocity, h.swing);
    const spread = h.strum ? (opts.strum ?? 12) : (opts.strum ?? 0) > 0 ? 3 : 0;
    order.forEach((pitch, i) => {
      // A strum: each string a little later, the top ones a little softer on an up strum.
      const s = p.start + i * spread;
      const v = h.strum === 'up' ? p.velocity * 0.85 : p.velocity * (1 - i * 0.02);
      out.push({ id: newId('n'), pitch, start: s, length: Math.max(1, p.end - s), velocity: clampVel(v) });
    });
  }
  return out;
}

/** `notes` kept inside a section of `len` ticks (cut at its end, dropped when they start past it). */
export function fitInside(notes: Note[], len: number): Note[] {
  return notes.filter((n) => n.start >= 0 && n.start < len).map((n) => (n.start + n.length > len ? { ...n, length: Math.max(1, len - n.start) } : n));
}

/** `notes` moved `by` ticks (a bar later, …). */
export function offset(notes: Note[], by: number): Note[] {
  return notes.map((n) => ({ ...n, start: n.start + by }));
}

/** One note of each pitch at each start: the later duplicate is dropped. */
export function dedupe(notes: Note[]): Note[] {
  const seen = new Set<string>();
  const out: Note[] = [];
  for (const n of [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)) {
    const key = `${n.pitch}:${Math.round(n.start / 20)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  return out;
}
