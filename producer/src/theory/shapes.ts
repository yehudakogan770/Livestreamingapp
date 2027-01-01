// Chord shapes, as Ableton Live 12's Stacks and Shapes generators make them:
// a list of chords (a progression, the song's chords for a section, or the
// chord a style is written over) written as notes in one of several
// voicings and rhythms.
//
// Shapes: a close triad or 7th chord moving to the nearest inversion (smooth
// voice leading); an open voicing (root, 5th and 10th, the 7th on top); a
// spread voicing over two and a half octaves; tight stabs high up with the
// top note doubled below; and the EDM supersaw stack (root and octaves,
// fifths and the 3rd high up: the big lead chord of a festival drop). With
// Scale lock, every note is kept to the scale.

import type { Chord, Note } from '../model';
import { newId } from '../model';
import { CHORD_INTERVALS, mod12 } from './chords';
import { snapToScale, type ScaleId } from './scales';

export const SHAPES = ['triad', 'seventh', 'open', 'spread', 'stab', 'supersaw'] as const;
export type Shape = (typeof SHAPES)[number];
export const SHAPE_NAMES: Record<Shape, string> = {
  triad: 'Triad',
  seventh: '7th chord',
  open: 'Open',
  spread: 'Spread',
  stab: 'Stabs',
  supersaw: 'Supersaw stack',
};

export const SHAPE_RHYTHMS = ['hold', 'beats', 'eighths', 'offbeat', 'tresillo', 'sixteenths'] as const;
export type ShapeRhythm = (typeof SHAPE_RHYTHMS)[number];
export const SHAPE_RHYTHM_NAMES: Record<ShapeRhythm, string> = {
  hold: 'Held',
  beats: 'Quarter notes',
  eighths: 'Pumping 8ths',
  offbeat: 'Off-beat stabs',
  tresillo: '3-3-2',
  sixteenths: 'Trance 16ths',
};

/** The intervals above the root (under an octave) that make a chord's 3rd (or sus note) and 5th. */
function triadIntervals(chord: Chord): number[] {
  const ivs = [...new Set(CHORD_INTERVALS[chord.type].filter((i) => i > 0 && i < 12))];
  const third = ivs.find((i) => i >= 2 && i <= 5);
  const fifth = ivs.find((i) => i >= 6 && i <= 8);
  return [0, ...(third !== undefined ? [third] : []), ...(fifth !== undefined ? [fifth] : [])];
}

/** The chord's 7th (or 6th): its own, else the one a player would add (major 7th on a major chord, minor 7th otherwise). */
function seventhOf(chord: Chord): number {
  const own = CHORD_INTERVALS[chord.type].find((i) => i >= 9 && i <= 11);
  if (own !== undefined) return own;
  const tri = triadIntervals(chord);
  if (tri.includes(3) && tri.includes(6)) return 9;
  if (tri.includes(4) && tri.includes(7)) return 11;
  return 10;
}

/** The chord's tension above the octave (9th, 11th, 13th), if its type has one. */
function tensionOf(chord: Chord): number | undefined {
  return CHORD_INTERVALS[chord.type].find((i) => i > 12);
}

/**
 * Close voicings of `pcs` (root position and each inversion) with the
 * lowest note from `low` to `low + 11`, highest first not over `high`.
 */
function closeVoicings(pcs: readonly number[], low: number, high: number): number[][] {
  const out: number[][] = [];
  for (let bottom = low; bottom < low + 12; bottom++) {
    if (!pcs.includes(mod12(bottom))) continue;
    const v = [bottom];
    for (const pc of pcs) if (pc !== mod12(bottom)) v.push(bottom + mod12(pc - bottom));
    v.sort((a, b) => a - b);
    if (v[v.length - 1]! <= high) out.push(v);
  }
  return out;
}

/** How far `v` is from `prev`: each note's move to the nearest note of `prev`, plus half the move of their middles. */
function distance(v: readonly number[], prev: readonly number[]): number {
  const mid = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  let moved = 0;
  for (const p of v) moved += Math.min(...prev.map((q) => Math.abs(q - p)));
  return moved + Math.abs(mid(v) - mid(prev)) * 0.5;
}

/** The pitch of pitch class `pc` from `low` up (within an octave). */
const from = (pc: number, low: number) => low + mod12(pc - low);

/**
 * `chord` as `shape`: its pitches, low to high. Close shapes (triad, 7th,
 * stabs) take the inversion nearest `prev` (the chord before it), so the
 * chords move smoothly; the others keep the root at the bottom. A slash
 * chord's bass always sounds lowest, under the shape.
 */
export function shapeVoicing(chord: Chord, shape: Shape, prev: readonly number[] | null = null): number[] {
  const r = chord.root;
  const tri = triadIntervals(chord);
  const bassPc = chord.bass !== undefined ? mod12(chord.bass) : undefined;
  let v: number[];
  switch (shape) {
    case 'triad':
    case 'seventh':
    case 'stab': {
      const ivs = shape === 'seventh' ? [...tri, seventhOf(chord)] : tri;
      const pcs = ivs.map((i) => mod12(r + i));
      const [low, high, home] = shape === 'stab' ? [67, 86, 72] : [52, 76, 57];
      const options = closeVoicings(pcs, low, high);
      const cost = (o: number[]) =>
        prev?.length
          ? distance(
              o,
              prev.filter((p) => p >= low - 12),
            )
          : Math.abs(o[0]! - home) + (mod12(o[0]!) === mod12(r) ? 0 : 12);
      v = options.reduce((best, o) => (cost(o) < cost(best) ? o : best), options[0] ?? [from(r, low)]);
      // Stabs: the top note doubled an octave down, for weight.
      if (shape === 'stab') v = [...new Set([v[v.length - 1]! - 12, ...v])].sort((a, b) => a - b);
      break;
    }
    case 'open': {
      // Root, 5th and 10th (the 3rd an octave up), and the chord's own 7th over them.
      const root = from(r, 43);
      const own7 = CHORD_INTERVALS[chord.type].find((i) => i >= 9 && i <= 11);
      v = [root, root + (tri[2] ?? 7), ...(tri[1] !== undefined ? [root + 12 + tri[1]] : []), ...(own7 !== undefined ? [root + 12 + own7] : [])];
      break;
    }
    case 'spread': {
      const root = from(r, 36);
      const fifth = tri[2] ?? 7;
      const tension = tensionOf(chord);
      v = [
        root,
        root + 12,
        root + 12 + fifth,
        ...(tri[1] !== undefined ? [root + 24 + tri[1]] : []),
        root + 24 + fifth,
        ...(tension !== undefined ? [root + 12 + tension] : []),
      ];
      break;
    }
    case 'supersaw': {
      const root = from(r, 45);
      const fifth = tri[2] ?? 7;
      v = [root, root + 12, root + 12 + fifth, root + 24, ...(tri[1] !== undefined ? [root + 24 + tri[1]] : []), root + 24 + fifth, root + 36];
      break;
    }
  }
  // A slash chord's bass: the nearest such note below the shape.
  if (bassPc !== undefined) {
    const lowest = v[0]!;
    const bass = lowest - 1 - mod12(lowest - 1 - bassPc);
    v = [bass, ...v];
  }
  return [...new Set(v.filter((p) => p >= 0 && p <= 127))].sort((a, b) => a - b);
}

/** The pitches kept to a scale (each to the nearest scale note at or below it; a note made twice kept once). */
export function toScale(pitches: readonly number[], scale: { root: number; scale: ScaleId } | null): number[] {
  if (!scale) return [...pitches];
  return [...new Set(pitches.map((p) => snapToScale(p, scale.root, scale.scale)))].sort((a, b) => a - b);
}

/** Where the hits of `rhythm` fall in a chord's span (`len` ticks from `at`, a bar starting at `barAt`), with their lengths. */
export function rhythmHits(rhythm: ShapeRhythm, at: number, len: number, beat: number, barAt: number): { at: number; len: number }[] {
  const end = at + len;
  if (rhythm === 'hold') return [{ at, len }];
  const eighth = beat / 2;
  const sixteenth = beat / 4;
  const out: { at: number; len: number }[] = [];
  const push = (t: number, l: number) => {
    if (t >= at && t < end) out.push({ at: t, len: Math.max(1, Math.min(Math.round(l), end - t)) });
  };
  switch (rhythm) {
    case 'beats':
      for (let t = at; t < end; t += beat) push(t, beat * 0.9);
      break;
    case 'eighths':
      for (let t = at; t < end; t += eighth) push(t, eighth * 0.85);
      break;
    case 'offbeat':
      for (let t = at + eighth; t < end; t += beat) push(t, eighth * 0.6);
      break;
    case 'sixteenths':
      for (let t = at; t < end; t += sixteenth) push(t, sixteenth * 0.7);
      break;
    case 'tresillo': {
      // 3 + 3 + 2 eighths, every four beats counted from the bar's start.
      const cycle = eighth * 8;
      for (let c = barAt + Math.floor((at - barAt) / cycle) * cycle; c < end; c += cycle) {
        push(c, eighth * 2.5);
        push(c + eighth * 3, eighth * 2.5);
        push(c + eighth * 6, eighth * 1.7);
      }
      break;
    }
  }
  return out;
}

export interface ShapeOptions {
  shape: Shape;
  rhythm: ShapeRhythm;
  /** Bars to fill (the chords repeat, or stop early). */
  bars: number;
  barTicks: number;
  beatsPerBar: number;
  velocity: number;
  /** Scale lock: every note kept to it. None: as the chords have them. */
  scale: { root: number; scale: ScaleId } | null;
}

/** A chord and the beat of its bar it starts on. */
export interface ShapeSlot {
  beat: number;
  chord: Chord;
}

/** Each bar of `chords` (a list of chords a bar) as slots sharing the bar evenly (two chords in 4/4 change on beat 3). */
export function evenSlots(chords: readonly (readonly Chord[])[], beatsPerBar: number): ShapeSlot[][] {
  const bpb = Math.max(1, Math.round(beatsPerBar));
  return chords.map((bar) => {
    const list = bar.slice(0, bpb);
    return list.map((chord, i) => ({ beat: Math.floor((i * bpb) / list.length), chord }));
  });
}

/**
 * Notes for `bars` (the chords of each bar, each from its beat to the next
 * chord or the bar's end), `o.bars` bars long, the list repeated to fill
 * them.
 */
export function shapeNotes(bars: readonly (readonly ShapeSlot[])[], o: ShapeOptions): Note[] {
  const out: Note[] = [];
  if (!bars.length) return out;
  const bpb = Math.max(1, o.beatsPerBar);
  const beat = o.barTicks / bpb;
  let prev: number[] | null = null;
  for (let b = 0; b < o.bars; b++) {
    const slots = [...bars[b % bars.length]!].filter((x) => x.beat >= 0 && x.beat < bpb).sort((x, y) => x.beat - y.beat);
    const barAt = b * o.barTicks;
    slots.forEach((slot, i) => {
      const at = barAt + slot.beat * beat;
      const end = i + 1 < slots.length ? barAt + slots[i + 1]!.beat * beat : barAt + o.barTicks;
      if (end <= at) return;
      const voicing = toScale(shapeVoicing(slot.chord, o.shape, prev), o.scale);
      prev = voicing;
      for (const h of rhythmHits(o.rhythm, at, end - at, beat, barAt)) {
        voicing.forEach((p, k) => {
          // The top note a little louder, as a player's hand leans on it.
          const vel = Math.max(1, Math.min(127, Math.round(o.velocity - (k === voicing.length - 1 ? 0 : 6))));
          out.push({ id: newId('n'), pitch: p, start: h.at, length: h.len, velocity: vel });
        });
      }
    });
  }
  return out;
}
