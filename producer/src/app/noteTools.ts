// The note editor's helpers, as FL Studio's piano roll has them: chop and
// split notes, legato, strum and flam, randomize velocity and timing within
// limits, fill a scale run, invert and reverse. Each works on the chosen
// notes (all of the part's when none are chosen), keeps the other notes as
// they are, and returns the notes to show as chosen afterwards. The editor
// writes each one as a single change (one undo step).

import type { Note } from '../model';
import { newId } from '../model';
import type { Edited } from './selection';
import { seeded } from '../theory/notation';
import { inScale, scaleNotes, type ScaleId } from '../theory/scales';

/** The ids a helper works on: the chosen notes, or every note when none is chosen. */
export function targetIds(notes: readonly Note[], ids: ReadonlySet<string>): Set<string> {
  const picked = notes.filter((n) => ids.has(n.id));
  return new Set((picked.length ? picked : notes).map((n) => n.id));
}

const clampVel = (v: number) => Math.max(1, Math.min(127, Math.round(v)));

/** The note without its own slide (a piece of a chopped note slides only from the last piece). */
function plain(n: Note): Note {
  const { slide: _s, ...rest } = n;
  return rest;
}

/** Each chosen note cut into pieces `step` ticks long (a remainder under a quarter of a step joins the last piece). */
export function chopNotes(notes: readonly Note[], ids: ReadonlySet<string>, step: number): Edited {
  const on = targetIds(notes, ids);
  const s = Math.max(1, Math.round(step));
  const out: Note[] = [];
  const made = new Set<string>();
  for (const n of notes) {
    if (!on.has(n.id) || n.length < s * 1.25) {
      out.push(n);
      if (on.has(n.id)) made.add(n.id);
      continue;
    }
    const cuts: number[] = [];
    for (let t = 0; t < n.length; t += s) cuts.push(t);
    if (cuts.length > 1 && n.length - cuts[cuts.length - 1]! < s / 4) cuts.pop();
    cuts.forEach((t, i) => {
      const end = i + 1 < cuts.length ? cuts[i + 1]! : n.length;
      const piece: Note = { ...(i + 1 < cuts.length ? plain(n) : n), id: newId('n'), start: n.start + t, length: end - t };
      out.push(piece);
      made.add(piece.id);
    });
  }
  return { notes: out, ids: made };
}

/** Each chosen note split into `parts` equal pieces. */
export function splitNotes(notes: readonly Note[], ids: ReadonlySet<string>, parts: number): Edited {
  const on = targetIds(notes, ids);
  const k = Math.max(2, Math.min(16, Math.round(parts)));
  const out: Note[] = [];
  const made = new Set<string>();
  for (const n of notes) {
    if (!on.has(n.id) || n.length < k) {
      out.push(n);
      if (on.has(n.id)) made.add(n.id);
      continue;
    }
    for (let i = 0; i < k; i++) {
      const a = Math.round((n.length * i) / k);
      const b = Math.round((n.length * (i + 1)) / k);
      const piece: Note = { ...(i + 1 < k ? plain(n) : n), id: newId('n'), start: n.start + a, length: b - a };
      out.push(piece);
      made.add(piece.id);
    }
  }
  return { notes: out, ids: made };
}

/**
 * Legato: each chosen note lasts until the next chosen note starts (notes of
 * a chord all reach the next chord). The last ones reach `end` when given,
 * otherwise keep their length.
 */
export function legatoNotes(notes: readonly Note[], ids: ReadonlySet<string>, end?: number): Edited {
  const on = targetIds(notes, ids);
  const starts = [...new Set(notes.filter((n) => on.has(n.id)).map((n) => n.start))].sort((a, b) => a - b);
  const out = notes.map((n) => {
    if (!on.has(n.id)) return n;
    const next = starts.find((s) => s > n.start);
    const until = next ?? end;
    if (until === undefined || until <= n.start) return n;
    return { ...n, length: until - n.start };
  });
  return { notes: out, ids: on };
}

export type StrumDirection = 'up' | 'down' | 'alternate';

/**
 * Strum: the notes of each chosen chord (notes starting within `together`
 * ticks of each other) are spread `spread` ticks apart, lowest first going
 * up, highest first going down, or turn about. Each ends where it did.
 */
export function strumNotes(notes: readonly Note[], ids: ReadonlySet<string>, spread: number, dir: StrumDirection, together = 10): Edited {
  const on = targetIds(notes, ids);
  const picked = notes.filter((n) => on.has(n.id)).sort((a, b) => a.start - b.start);
  const chords: Note[][] = [];
  for (const n of picked) {
    const last = chords[chords.length - 1];
    if (last && n.start - last[0]!.start <= together) last.push(n);
    else chords.push([n]);
  }
  const moved = new Map<string, Note>();
  chords.forEach((c, ci) => {
    if (c.length < 2) return;
    const base = Math.min(...c.map((n) => n.start));
    const down = dir === 'down' || (dir === 'alternate' && ci % 2 === 1);
    const order = [...c].sort((a, b) => (down ? b.pitch - a.pitch : a.pitch - b.pitch));
    order.forEach((n, i) => {
      const start = base + Math.round(i * spread);
      const end = n.start + n.length;
      moved.set(n.id, { ...n, start, length: Math.max(15, end - start) });
    });
  });
  return { notes: notes.map((n) => moved.get(n.id) ?? n), ids: on };
}

/**
 * Flam: a softer grace note `ahead` ticks before each chosen note (a note
 * at the very start of the part gets none). `soft`: its velocity as a share
 * of the note's.
 */
export function flamNotes(notes: readonly Note[], ids: ReadonlySet<string>, ahead: number, soft = 0.55): Edited {
  const on = targetIds(notes, ids);
  const a = Math.max(1, Math.round(ahead));
  const graces: Note[] = [];
  for (const n of notes) {
    if (!on.has(n.id) || n.start - a < 0) continue;
    // Not twice: a grace note already there stays the only one.
    if (notes.some((m) => m.pitch === n.pitch && m.start === n.start - a)) continue;
    graces.push({ id: newId('n'), pitch: n.pitch, start: n.start - a, length: Math.min(a, n.length), velocity: clampVel(n.velocity * soft) });
  }
  const all = new Set([...on, ...graces.map((g) => g.id)]);
  return { notes: [...notes, ...graces], ids: all };
}

export interface RandomizeLimits {
  /** Velocities chosen between these (1–127). */
  velLow: number;
  velHigh: number;
  /** Each start moves up to this many ticks earlier or later (0: timing stays). */
  timing: number;
  /** Velocity: true replaces it with a value in the range; false keeps it. */
  velocity: boolean;
}

/** Randomize velocity within limits and timing by up to ± `timing` ticks; starts stay inside 0…`len`; the same seed gives the same result. */
export function randomizeNotes(notes: readonly Note[], ids: ReadonlySet<string>, limits: RandomizeLimits, len: number, seed = 1): Edited {
  const on = targetIds(notes, ids);
  const rnd = seeded(`randomize:${seed}`);
  const lo = clampVel(Math.min(limits.velLow, limits.velHigh));
  const hi = clampVel(Math.max(limits.velLow, limits.velHigh));
  const out = notes.map((n) => {
    if (!on.has(n.id)) return n;
    const velocity = limits.velocity ? clampVel(lo + rnd() * (hi - lo)) : n.velocity;
    const dt = limits.timing > 0 ? Math.round((rnd() * 2 - 1) * limits.timing) : 0;
    const start = Math.max(0, Math.min(Math.max(0, len - 1), n.start + dt));
    return { ...n, velocity, start };
  });
  return { notes: out, ids: on };
}

export type RunShape = 'up' | 'down' | 'upDown';

/**
 * A scale run: notes of `scale` on `root`, one every `step` ticks from `from`
 * to `to`, starting at `startPitch` (moved onto the scale) and climbing,
 * falling, or up then down within `octaves` octaves. Added to the part; the
 * new notes are returned as chosen.
 */
export function fillScale(
  notes: readonly Note[],
  o: { from: number; to: number; step: number; root: number; scale: ScaleId; startPitch: number; shape: RunShape; octaves: number; velocity: number },
): Edited {
  const step = Math.max(1, Math.round(o.step));
  const span = Math.max(1, Math.min(3, Math.round(o.octaves)));
  const shape = o.shape;
  const lowStart = shape === 'down' ? o.startPitch - 12 * span : o.startPitch;
  const pool = scaleNotes(o.root, o.scale, Math.max(0, lowStart), Math.min(127, lowStart + 12 * span));
  if (!pool.length) return { notes: [...notes], ids: new Set() };
  const count = Math.max(0, Math.floor((o.to - o.from) / step));
  // Climbing (or falling) through the pool, turning at its ends for up-and-down.
  const seq: number[] = [];
  if (shape === 'upDown') {
    const cycle = pool.length > 1 ? [...pool, ...pool.slice(1, -1).reverse()] : pool;
    for (let i = 0; i < count; i++) seq.push(cycle[i % cycle.length]!);
  } else {
    const list = shape === 'down' ? [...pool].reverse() : pool;
    for (let i = 0; i < count; i++) seq.push(list[i % list.length]!);
  }
  const made: Note[] = seq.map((pitch, i) => ({
    id: newId('n'),
    pitch,
    start: o.from + i * step,
    length: Math.max(15, step - Math.round(step / 8)),
    velocity: clampVel(o.velocity),
  }));
  const taken = new Set(made.map((n) => `${n.start}:${n.pitch}`));
  return { notes: [...notes.filter((n) => !taken.has(`${n.start}:${n.pitch}`)), ...made], ids: new Set(made.map((n) => n.id)) };
}

/**
 * Invert: the chosen notes turned upside down around the middle of their
 * range (highest becomes lowest). With a scale, by scale steps, so they
 * stay in key; notes off the scale are mirrored by semitones.
 */
export function invertNotes(notes: readonly Note[], ids: ReadonlySet<string>, scale?: { root: number; scale: ScaleId } | null): Edited {
  const on = targetIds(notes, ids);
  const picked = notes.filter((n) => on.has(n.id));
  if (!picked.length) return { notes: [...notes], ids: on };
  const lo = Math.min(...picked.map((n) => n.pitch));
  const hi = Math.max(...picked.map((n) => n.pitch));
  const inKey = scale && picked.every((n) => inScale(n.pitch, scale.root, scale.scale));
  let flip: (p: number) => number;
  if (inKey && scale) {
    const pool = scaleNotes(scale.root, scale.scale, lo, hi);
    flip = (p) => pool[pool.length - 1 - pool.indexOf(p)] ?? p;
  } else flip = (p) => Math.max(0, Math.min(127, lo + hi - p));
  return { notes: notes.map((n) => (on.has(n.id) ? { ...n, pitch: flip(n.pitch) } : n)), ids: on };
}

/** Reverse: the chosen notes played backwards within the time they take (the last note first). */
export function reverseNotes(notes: readonly Note[], ids: ReadonlySet<string>): Edited {
  const on = targetIds(notes, ids);
  const picked = notes.filter((n) => on.has(n.id));
  if (!picked.length) return { notes: [...notes], ids: on };
  const a = Math.min(...picked.map((n) => n.start));
  const b = Math.max(...picked.map((n) => n.start + n.length));
  return { notes: notes.map((n) => (on.has(n.id) ? { ...plain(n), start: a + b - (n.start + n.length) } : n)), ids: on };
}
