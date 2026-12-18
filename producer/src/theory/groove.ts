// Groove and swing: the timing feel of a part or of the whole style. Swing
// moves the off-beat of each pair of 8ths or 16ths later (50% straight, 66%
// a triplet shuffle, up to 75%); a feel template (laid back, push, the
// reggaeton dembow) moves single 16ths a little early or late and shades
// their velocity.
//
// It is applied while playing (Lumora's own data: the notes stay as written,
// play/transport.ts and the sound files apply it), and "Apply to notes"
// writes it into the notes, so a .sty or MIDI file carries it too.
//
// The groove is a time warp inside each bar: fixed points at every 16th
// moved by the swing and the feel, straight lines between them. It never
// changes the order of notes, and a bar's downbeat stays where it is.

import type { Note, Style, Track } from '../model';
import { PPQ, barTicks, sectionTicks } from '../model';
import { isMegaVoice, keepMegaZone } from './megaVoice';

export const GROOVE_FEELS = ['none', 'laidBack', 'push', 'dembow'] as const;
export type GrooveFeel = (typeof GROOVE_FEELS)[number];

export const GROOVE_FEEL_NAMES: Record<GrooveFeel, string> = {
  none: 'None',
  laidBack: 'Laid back',
  push: 'Push',
  dembow: 'Dembow',
};

/** A part's or the style's groove. */
export interface Groove {
  /** Where the off-beat of each swung pair falls, in percent: 50 straight … 75. */
  swing: number;
  /** What is swung: 8th notes or 16th notes. */
  grid: 8 | 16;
  feel: GrooveFeel;
}

export const STRAIGHT_GROOVE: Groove = { swing: 50, grid: 16, feel: 'none' };

/** Ready-made grooves (the MPC's swing amounts, shuffles, feels). */
export const GROOVE_PRESETS: readonly { id: string; name: string; groove: Groove }[] = [
  { id: 'straight', name: 'Straight', groove: STRAIGHT_GROOVE },
  { id: 'mpc54', name: 'MPC 54%', groove: { swing: 54, grid: 16, feel: 'none' } },
  { id: 'mpc58', name: 'MPC 58%', groove: { swing: 58, grid: 16, feel: 'none' } },
  { id: 'mpc62', name: 'MPC 62%', groove: { swing: 62, grid: 16, feel: 'none' } },
  { id: 'mpc66', name: 'MPC 66%', groove: { swing: 66, grid: 16, feel: 'none' } },
  { id: 'shuffle8', name: 'Shuffle (8ths)', groove: { swing: 67, grid: 8, feel: 'none' } },
  { id: 'shuffle16', name: 'Shuffle (16ths)', groove: { swing: 67, grid: 16, feel: 'none' } },
  { id: 'laidBack', name: 'Laid back', groove: { swing: 54, grid: 16, feel: 'laidBack' } },
  { id: 'push', name: 'Push', groove: { swing: 50, grid: 16, feel: 'push' } },
  { id: 'dembow', name: 'Reggaeton (dembow)', groove: { swing: 52, grid: 16, feel: 'dembow' } },
];

/** The preset `g` is, if any. */
export function presetOf(g: Groove): string | null {
  return GROOVE_PRESETS.find((p) => p.groove.swing === g.swing && p.groove.grid === g.grid && p.groove.feel === g.feel)?.id ?? null;
}

/** Each feel's 16 steps of a 4/4 bar: how far each 16th moves (in 16ths, + is late) and its velocity (×). */
const FEELS: Record<Exclude<GrooveFeel, 'none'>, { off: number[]; vel: number[] }> = {
  // Behind the beat: the backbeat and the off-beats lean late, the 16ths softer.
  laidBack: {
    off: [0, 0.12, 0.08, 0.12, 0.1, 0.12, 0.08, 0.12, 0, 0.12, 0.08, 0.12, 0.1, 0.12, 0.08, 0.12],
    vel: [1, 0.82, 0.9, 0.82, 1, 0.82, 0.9, 0.82, 1, 0.82, 0.9, 0.82, 1, 0.82, 0.9, 0.82],
  },
  // Ahead of the beat: the off-beats rush a little.
  push: {
    off: [0, -0.1, -0.08, -0.1, -0.05, -0.1, -0.08, -0.1, 0, -0.1, -0.08, -0.1, -0.05, -0.1, -0.08, -0.1],
    vel: [1, 0.85, 0.95, 0.85, 1, 0.85, 0.95, 0.85, 1, 0.85, 0.95, 0.85, 1, 0.85, 0.95, 0.85],
  },
  // The dembow's 3+3+2: the hits on the 4th and 7th 16th of each half bar accented, the 4th a touch late.
  dembow: {
    off: [0, 0, 0, 0.06, 0, 0, -0.03, 0, 0, 0, 0, 0.06, 0, 0, -0.03, 0],
    vel: [1, 0.8, 0.8, 1.06, 0.95, 0.8, 1.06, 0.8, 1, 0.8, 0.8, 1.06, 0.95, 0.8, 1.06, 0.8],
  },
};

/** A 16th note in ticks: the groove's grid. */
const STEP = PPQ / 4;

/** True when `g` changes nothing. */
export function isStraight(g: Groove | null | undefined): boolean {
  return !g || (Math.abs(g.swing - 50) < 1e-9 && g.feel === 'none');
}

/** The fixed points of one bar: where each 16th goes (ticks from the bar's start), the bar's end last. */
function points(g: Groove, bar: number): { x: number[]; y: number[] } {
  const m = Math.max(1, Math.ceil(bar / STEP - 1e-9));
  const s = Math.min(75, Math.max(50, g.swing)) / 100;
  const feel = g.feel === 'none' ? null : FEELS[g.feel];
  const x: number[] = [];
  const y: number[] = [];
  for (let k = 0; k <= m; k++) {
    const at = Math.min(k * STEP, bar);
    x.push(at);
    if (k === 0 || k === m) {
      y.push(at);
      continue;
    }
    let off: number;
    if (g.grid === 16) off = k % 2 === 1 ? 2 * s - 1 : 0;
    else off = [0, 2 * s - 1, 2 * (2 * s - 1), 2 * s - 1][k % 4]!;
    if (feel) off += feel.off[k % 16]!;
    y.push(at + off * STEP);
  }
  // Keep every point after the one before it (and before the bar's end): the order of notes never changes.
  const gap = STEP * 0.1;
  for (let k = 1; k < m; k++) y[k] = Math.min(Math.max(y[k]!, y[k - 1]! + gap), bar - (m - k) * gap);
  return { x, y };
}

const cache = new Map<string, { x: number[]; y: number[] }>();
function pointsOf(g: Groove, bar: number) {
  const key = `${g.swing}|${g.grid}|${g.feel}|${bar}`;
  let p = cache.get(key);
  if (!p) {
    if (cache.size > 64) cache.clear();
    p = points(g, bar);
    cache.set(key, p);
  }
  return p;
}

/** Where tick `tick` (from a bar line) is heard with groove `g`, in bars of `bar` ticks. */
export function grooveTick(tick: number, g: Groove | null | undefined, bar: number): number {
  if (!g || isStraight(g) || !(bar > 0)) return tick;
  const b = Math.floor(tick / bar);
  const r = tick - b * bar;
  const { x, y } = pointsOf(g, bar);
  let k = Math.min(x.length - 2, Math.floor(r / STEP));
  while (k > 0 && x[k]! > r) k--;
  const x0 = x[k]!;
  const x1 = x[k + 1]!;
  const f = x1 > x0 ? (r - x0) / (x1 - x0) : 0;
  return b * bar + y[k]! + f * (y[k + 1]! - y[k]!);
}

/** How much louder or softer (×) a note at `tick` plays with groove `g`: its nearest 16th's velocity. */
export function grooveVelocity(tick: number, g: Groove | null | undefined, bar: number): number {
  if (!g || g.feel === 'none' || !(bar > 0)) return 1;
  const r = tick - Math.floor(tick / bar) * bar;
  const m = Math.max(1, Math.ceil(bar / STEP - 1e-9));
  const k = Math.round(r / STEP);
  if (k >= m) return 1;
  return FEELS[g.feel].vel[k % 16]!;
}

/** A note with groove `g` applied: its start and end moved, its velocity shaded (whole ticks, 1–127). */
export function grooveNote<N extends { start: number; length: number; velocity: number }>(n: N, g: Groove | null | undefined, bar: number, voice?: string): N {
  if (!g || isStraight(g)) return n;
  const start = Math.round(grooveTick(n.start, g, bar));
  const end = Math.round(grooveTick(n.start + n.length, g, bar));
  const shaded = n.velocity * grooveVelocity(n.start, g, bar);
  // A Mega Voice's velocity is its way of playing: shaded only within it.
  const velocity = isMegaVoice(voice) ? keepMegaZone(n.velocity, shaded) : Math.max(1, Math.min(127, Math.round(shaded)));
  return { ...n, start, length: Math.max(1, end - start), velocity };
}

/** The groove `track` plays with: its own, else the style's; null when it plays straight. */
export function grooveFor(style: Pick<Style, 'groove'>, track: Pick<Track, 'groove'>): Groove | null {
  const g = track.groove ?? style.groove ?? null;
  return isStraight(g) ? null : g;
}

/**
 * Notes of many parts laid out in time from a bar line (a song, a sound
 * file), each with its part's groove applied; sorted by start again.
 */
export function grooveTimed<N extends { track: string; start: number; length: number; velocity: number }>(style: Style, notes: readonly N[]): N[] {
  const bar = barTicks(style);
  const grooves = new Map(style.tracks.map((t) => [t.id, grooveFor(style, t)]));
  if (![...grooves.values()].some(Boolean)) return notes as N[];
  const voices = new Map(style.tracks.map((t) => [t.id, t.voice]));
  return notes.map((n) => grooveNote(n, grooves.get(n.track), bar, voices.get(n.track))).sort((a, b) => a.start - b.start);
}

/**
 * "Apply to notes": the groove written into the notes of every section, and
 * the groove that was playing them turned off (so it isn't heard twice).
 * `track`: that part only (its own groove, or the style's); none: every part
 * that plays the style's groove.
 */
export function applyGroove(style: Style, track?: string): Style {
  const bar = barTicks(style);
  const targets = track ? style.tracks.filter((t) => t.id === track) : style.tracks.filter((t) => !t.groove);
  const grooves = new Map(targets.map((t) => [t.id, grooveFor(style, t)]));
  const sections: Style['sections'] = {};
  for (const [id, sec] of Object.entries(style.sections)) {
    if (!sec) continue;
    const len = sectionTicks(style, sec);
    const notes = { ...sec.notes };
    for (const [tid, g] of grooves) {
      if (!g || !notes[tid]) continue;
      const voice = style.tracks.find((t) => t.id === tid)?.voice;
      notes[tid] = notes[tid]!.map((n: Note) => {
        const m = grooveNote(n, g, bar, voice);
        return { ...m, start: Math.min(m.start, len - 1), length: Math.max(1, Math.min(m.length, len - Math.min(m.start, len - 1))) };
      });
    }
    sections[id as keyof Style['sections']] = { ...sec, notes };
  }
  if (track) {
    return { ...style, sections, tracks: style.tracks.map((t) => (t.id === track ? { ...t, groove: { ...STRAIGHT_GROOVE } } : t)) };
  }
  const { groove: _done, ...rest } = style;
  return { ...rest, sections };
}

/** A clean groove from anything stored, or undefined when there is none. */
export function repairGroove(x: unknown): Groove | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  const swing = typeof o.swing === 'number' && Number.isFinite(o.swing) ? Math.min(75, Math.max(50, o.swing)) : 50;
  return {
    swing,
    grid: o.grid === 8 ? 8 : 16,
    feel: typeof o.feel === 'string' && (GROOVE_FEELS as readonly string[]).includes(o.feel) ? (o.feel as GrooveFeel) : 'none',
  };
}
