// Step playback order, as Logic Pro 12.2's Step Sequencer has it: a part's
// steps play forward (as written), in reverse, back and forth (ping-pong),
// shuffled, wandering a step forward or back at a time, or at random.
//
// Each bar is cut into steps (1/8, 1/16 or 1/32); step k of a bar plays
// what was written on another step of the same bar, moved with its timing
// inside the step kept. The notes stay as written in the editor; the order
// is heard, and written into the files (the keyboard can't play a step
// order, so a .sty or MIDI file gets the notes as they play).
//
// Shuffle, Wander and Random are worked out from the part's seed and the
// bar's number only: the same bar always plays the same way, on every pass,
// in the song and in every file, so a recording or an export sounds like
// what was heard. New seed picks another take.

import type { Note, Style, Track } from '../model';
import { PPQ, barTicks } from '../model';
import { seeded } from '../theory/notation';

export const STEP_ORDERS = ['forward', 'reverse', 'pingpong', 'shuffle', 'wander', 'random'] as const;
export type StepOrderMode = (typeof STEP_ORDERS)[number];
export const STEP_ORDER_NAMES: Record<StepOrderMode, string> = {
  forward: 'Forward',
  reverse: 'Reverse',
  pingpong: 'Ping-pong',
  shuffle: 'Shuffle',
  wander: 'Wander',
  random: 'Random',
};
export const STEP_ORDER_HINTS: Record<StepOrderMode, string> = {
  forward: 'As written.',
  reverse: 'Each bar’s steps from last to first.',
  pingpong: 'Forward to the last step, then back, across the bars.',
  shuffle: 'Each bar plays every step once, in a mixed order.',
  wander: 'From the first step, one step forward or back at a time.',
  random: 'Any step at any time (some twice, some not at all).',
};

/** Step lengths an order moves notes by, in ticks. */
export const STEP_ORDER_RATES = [
  { ticks: PPQ / 2, label: '1/8' },
  { ticks: PPQ / 4, label: '1/16' },
  { ticks: PPQ / 8, label: '1/32' },
] as const;

/** A part's step order (Track.order). */
export interface StepOrder {
  mode: StepOrderMode;
  /** Ticks a step lasts (STEP_ORDER_RATES). */
  rate: number;
  /** Picks the take of Shuffle, Wander and Random (0 … 99999). */
  seed: number;
}

export const DEFAULT_STEP_ORDER: StepOrder = { mode: 'forward', rate: PPQ / 4, seed: 1 };

/** Whether `order` changes what plays (anything but Forward). */
export function reorders(order: StepOrder | undefined | null): order is StepOrder {
  return !!order && order.mode !== 'forward';
}

/**
 * Which written step each step of bar `bar` plays: `perm[k]` is the step
 * heard at step k. `n` steps a bar.
 */
export function stepPlan(mode: StepOrderMode, n: number, bar: number, seed: number): number[] {
  const ids = Array.from({ length: n }, (_, k) => k);
  if (n < 2) return ids;
  const rand = seeded(`${mode}:${seed}:${bar}`);
  switch (mode) {
    case 'forward':
      return ids;
    case 'reverse':
      return ids.map((k) => n - 1 - k);
    case 'pingpong': {
      // One long back-and-forth over every bar's steps: 0 … n−1, n−2 … 1, 0 …
      const cycle = 2 * n - 2;
      return ids.map((k) => {
        const c = (bar * n + k) % cycle;
        return c < n ? c : cycle - c;
      });
    }
    case 'shuffle': {
      const out = [...ids];
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
      return out;
    }
    case 'wander': {
      const out = [0];
      for (let k = 1; k < n; k++) out.push((out[k - 1]! + (rand() < 0.5 ? n - 1 : 1)) % n);
      return out;
    }
    case 'random':
      return ids.map(() => Math.floor(rand() * n));
  }
}

/**
 * `notes` as they play in `order`, bars `barLen` ticks long. A note keeps
 * its place inside its step; a step played twice (Random, Wander) plays its
 * notes twice (the copies get ids of their own). Notes past the last whole
 * step of a bar (an odd meter) stay where they are.
 */
export function orderNotes(notes: readonly Note[], order: StepOrder | undefined | null, barLen: number): Note[] {
  if (!reorders(order) || !notes.length) return notes as Note[];
  const step = Math.max(1, Math.round(order.rate));
  const n = Math.floor(barLen / step);
  if (n < 2) return notes as Note[];
  // The notes of each bar's steps.
  const bars = new Map<number, Note[][]>();
  const out: Note[] = [];
  for (const note of notes) {
    const bar = Math.floor(note.start / barLen);
    const k = Math.floor((note.start - bar * barLen) / step);
    if (k >= n || note.start < 0) {
      out.push(note);
      continue;
    }
    let steps = bars.get(bar);
    if (!steps) bars.set(bar, (steps = Array.from({ length: n }, () => [])));
    steps[k]!.push(note);
  }
  for (const [bar, steps] of [...bars].sort((a, b) => a[0] - b[0])) {
    const plan = stepPlan(order.mode, n, bar, order.seed);
    const used = new Set<string>();
    plan.forEach((src, k) => {
      for (const note of steps[src]!) {
        const start = bar * barLen + k * step + (note.start - (bar * barLen + src * step));
        const id = used.has(note.id) ? `${note.id}~${bar}.${k}` : note.id;
        used.add(note.id);
        out.push(start === note.start && id === note.id ? note : { ...note, id, start });
      }
    });
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** A track's notes of a section as they play (its step order applied). */
export function playedNotes(style: Pick<Style, 'beatsPerBar' | 'beatUnit'>, track: Pick<Track, 'order'>, notes: readonly Note[]): Note[] {
  return orderNotes(notes, track.order, barTicks(style));
}

const baked = new WeakMap<Style, Style>();

/**
 * The style with every part's step order written into its sections' notes
 * (the same style when no part has one): what the song, the renders and the
 * files play.
 */
export function withStepOrder<S extends Style>(style: S): S {
  if (!style.tracks.some((t) => reorders(t.order))) return style;
  const kept = baked.get(style);
  if (kept) return kept as S;
  const bar = barTicks(style);
  const sections: Style['sections'] = {};
  for (const [id, sec] of Object.entries(style.sections) as [keyof Style['sections'], NonNullable<Style['sections'][keyof Style['sections']]>][]) {
    const notes = { ...sec.notes };
    for (const t of style.tracks) if (reorders(t.order) && notes[t.id]) notes[t.id] = orderNotes(notes[t.id]!, t.order, bar);
    sections[id] = { ...sec, notes };
  }
  const out = { ...style, sections };
  baked.set(style, out);
  return out;
}

/** A step order read from a saved file (left out when missing, broken or Forward). */
export function repairStepOrder(x: unknown): StepOrder | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  const mode = typeof o.mode === 'string' && (STEP_ORDERS as readonly string[]).includes(o.mode) ? (o.mode as StepOrderMode) : null;
  if (!mode || mode === 'forward') return undefined;
  const rate = STEP_ORDER_RATES.find((r) => r.ticks === o.rate)?.ticks ?? DEFAULT_STEP_ORDER.rate;
  const seed = typeof o.seed === 'number' && Number.isFinite(o.seed) ? Math.max(0, Math.min(99999, Math.round(o.seed))) : 1;
  return { mode, rate, seed };
}
