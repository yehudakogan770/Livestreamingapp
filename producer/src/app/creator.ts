// The Style Creator's edits, as on an arranger keyboard (Yamaha PSR-SX720's
// Channel Edit, Assembly and SFF Edit pages): quantize, velocity, dynamics,
// groove, bar copy, bar clear, remove events, clear a drum, copying a channel
// from another section or style, initializing the style, and the NTR / NTT
// names for how a channel follows the chord. All pure: each returns new notes
// or a new style.

import type { Follow, Note, PartId, Section, SectionId, Style, Track } from '../model';
import { newId, sectionTicks } from '../model';
import { humanize, quantize } from '../theory/quantize';

/** Bars are counted from 1, as on the keyboard's screen. */
export interface BarRange {
  from: number;
  to: number;
}

/** Ticks of a range of bars (from 1, both ends included). */
function ticksOf(range: BarRange, bar: number): [number, number] {
  const a = Math.max(1, Math.min(range.from, range.to));
  const b = Math.max(a, Math.max(range.from, range.to));
  return [(a - 1) * bar, b * bar];
}

/** Moves notes onto the grid (strength 0–100 %), optionally only in some bars. */
export function quantizeNotes(notes: Note[], grid: number, strength: number, bar?: number, range?: BarRange): Note[] {
  if (!range || !bar) return quantize(notes, grid, strength / 100);
  const [a, b] = ticksOf(range, bar);
  const inside = notes.filter((n) => n.start >= a && n.start < b);
  const moved = new Map(quantize(inside, grid, strength / 100).map((n) => [n.id, n]));
  return notes.map((n) => moved.get(n.id) ?? n);
}

/** Louder or softer by a percentage (−100…+100), staying within 1–127. */
export function changeVelocity(notes: Note[], percent: number): Note[] {
  const f = 1 + percent / 100;
  return notes.map((n) => ({ ...n, velocity: Math.max(1, Math.min(127, Math.round(n.velocity * f))) }));
}

/** Copies bars `range` so they start at bar `to`, replacing what was there (nothing goes past the section's end). */
export function copyBars(notes: Note[], range: BarRange, to: number, bar: number, sectionBars: number): Note[] {
  const [a, b] = ticksOf(range, bar);
  const shift = (Math.max(1, to) - 1) * bar - a;
  const end = sectionBars * bar;
  const destA = a + shift;
  const destB = Math.min(end, b + shift);
  if (destA >= end || shift === 0) return notes;
  const kept = notes.filter((n) => n.start < destA || n.start >= destB);
  const copies = notes
    .filter((n) => n.start >= a && n.start < b && n.start + shift < destB)
    .map((n) => ({ ...n, id: newId('n'), start: n.start + shift, length: Math.min(n.length, end - (n.start + shift)) }));
  return [...kept, ...copies].sort((x, y) => x.start - y.start);
}

/** Removes every note starting in the bars. */
export function clearBars(notes: Note[], range: BarRange, bar: number): Note[] {
  const [a, b] = ticksOf(range, bar);
  return notes.filter((n) => n.start < a || n.start >= b);
}

/** Removes one drum (every note of that key). */
export function removeKey(notes: Note[], pitch: number): Note[] {
  return notes.filter((n) => n.pitch !== pitch);
}

/** The drums (keys) used, lowest first. */
export function keysUsed(notes: Note[]): number[] {
  return [...new Set(notes.map((n) => n.pitch))].sort((a, b) => a - b);
}

/**
 * Groove: swing (0–100 %: every second step of the grid later, 66 % is a
 * triplet feel) and a human feel (0–100: small timing and loudness changes,
 * the same each time for the same notes).
 */
export function groove(notes: Note[], grid: number, swing: number, feel: number): Note[] {
  let out = swing > 0 ? quantize(notes, grid, 1, Math.min(1, swing / 100)) : notes.map((n) => ({ ...n }));
  if (feel > 0) out = humanize(out, Math.round((feel / 100) * 24), Math.round((feel / 100) * 18), 7);
  return out;
}

/**
 * Assembly: a part's notes copied from another section (or style), fitted to
 * this section's length: repeated when the source is shorter, cut when longer.
 */
export function assemble(source: Note[], sourceTicks: number, targetTicks: number): Note[] {
  if (!(sourceTicks > 0) || !(targetTicks > 0)) return [];
  const out: Note[] = [];
  for (let off = 0; off < targetTicks; off += sourceTicks) {
    for (const n of source) {
      const start = n.start + off;
      if (start >= targetTicks) continue;
      out.push({ ...n, id: newId('n'), start, length: Math.max(1, Math.min(n.length, targetTicks - start)) });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------------------
// The keyboard's Channel Edit windows: Quantize, Groove, Dynamics, Velocity,
// Remove Event. Times are in ticks at PPQ 480.
// ---------------------------------------------------------------------------

/** One of the keyboard's quantize sizes: grid points repeating every `period` ticks. */
export interface QuantizeSize {
  id: string;
  label: string;
  period: number;
  points: readonly number[];
}

/** The quantize sizes of the keyboard's Channel Edit, in its order (the last two are the Style Creator's swing sizes). */
export const QUANTIZE_SIZES: readonly QuantizeSize[] = [
  { id: '4', label: '1/4', period: 480, points: [0] },
  { id: '4t', label: '1/4 triplet', period: 960, points: [0, 320, 640] },
  { id: '8', label: '1/8', period: 240, points: [0] },
  { id: '8t', label: '1/8 triplet', period: 160, points: [0] },
  { id: '16', label: '1/16', period: 120, points: [0] },
  { id: '16t', label: '1/16 triplet', period: 80, points: [0] },
  { id: '32', label: '1/32', period: 60, points: [0] },
  { id: '8+8t', label: '1/8 + 1/8 triplet', period: 480, points: [0, 160, 240, 320] },
  { id: '16+8t', label: '1/16 + 1/8 triplet', period: 480, points: [0, 120, 160, 240, 320, 360] },
  { id: '16+16t', label: '1/16 + 1/16 triplet', period: 480, points: [0, 80, 120, 160, 240, 320, 360, 400] },
  { id: '8sw', label: '1/8 with swing', period: 480, points: [0, 320] },
  { id: '16sw', label: '1/16 with swing', period: 240, points: [0, 160] },
];

/** The grid point of `size` nearest `tick`. */
function nearestPoint(tick: number, size: QuantizeSize): number {
  const base = Math.floor(tick / size.period) * size.period;
  let best = base;
  for (const b of [base - size.period, base, base + size.period])
    for (const p of [...size.points, size.period]) {
      const t = b + p;
      if (t >= 0 && Math.abs(t - tick) < Math.abs(best - tick)) best = t;
    }
  return best;
}

/**
 * Quantize with one of the keyboard's sizes. `strength` 0–100 %: 100 snaps
 * exactly, less moves notes part of the way. A note snapped onto the end of
 * the section (`sectionTicks`) goes to its start, as the loop plays it.
 */
export function quantizeTo(notes: Note[], sizeId: string, strength: number, sectionTicks?: number): Note[] {
  const size = QUANTIZE_SIZES.find((s) => s.id === sizeId);
  if (!size) return notes.map((n) => ({ ...n }));
  const k = Math.min(100, Math.max(0, strength)) / 100;
  return notes
    .map((n) => {
      let start = Math.max(0, Math.round(n.start + (nearestPoint(n.start, size) - n.start) * k));
      if (sectionTicks && start >= sectionTicks) start -= sectionTicks;
      return { ...n, start };
    })
    .sort((a, b) => a.start - b.start);
}

/** Groove's Original Beat: which notes the timing changes apply to. */
export type GrooveBeat = '8' | '12' | '16';
export const GROOVE_BEATS: readonly [GrooveBeat, string][] = [
  ['8', '8 Beat'],
  ['12', '12 Beat'],
  ['16', '16 Beat'],
];
/** Beat Converter choices for each Original Beat. */
export const BEAT_CONVERTERS: Record<GrooveBeat, readonly string[]> = {
  '8': ['Off', '12'],
  '12': ['Off', '8', '16A', '16B'],
  '16': ['Off', '24'],
};
export const SWINGS = ['Off', 'A', 'B', 'C', 'D', 'E'] as const;
/** Fine: Off, then Push / Heavy for beats 2…n, each A (least) to C (most). */
export const FINES: readonly string[] = [
  'Off',
  ...(['Push', 'Heavy'] as const).flatMap((k) => [2, 3, 4, 5].flatMap((n) => ['A', 'B', 'C'].map((a) => `${k}-${n}${a}`))),
];

export interface GrooveSettings {
  beat: GrooveBeat;
  converter: string;
  swing: (typeof SWINGS)[number];
  fine: string;
}

/** Ticks a step of each Original Beat lasts, and where its steps go inside one beat for each converter. */
const GROOVE_STEP: Record<GrooveBeat, number> = { '8': 240, '12': 160, '16': 120 };
const CONVERT: Record<string, readonly number[]> = {
  // Within a quarter note (480 ticks): where each step of the original beat goes.
  '8:12': [0, 320],
  '12:8': [0, 120, 240],
  '12:16A': [0, 240, 360],
  '12:16B': [0, 120, 360],
  '16:24': [0, 160, 240, 400],
};
/** Swing A–E: how late the back steps go, as a share of a step (E is a full triplet feel). */
const SWING_SHARE = [0, 0.07, 0.13, 0.2, 0.27, 1 / 3];
/** Fine A–C: how far beats move early (Push) or late (Heavy), in ticks. */
const FINE_TICKS: Record<string, number> = { A: 10, B: 20, C: 34 };

/**
 * The keyboard's Groove: notes on the Original Beat's steps are moved by the
 * Beat Converter, then Swing delays every second step, then Fine plays beats
 * 2…n of each bar early (Push) or late (Heavy). Notes off the steps (more
 * than a quarter of a step away) keep their timing. Lengths and velocities
 * are kept; nothing moves before 0 or past the section's end.
 */
export function grooveTemplate(notes: Note[], g: GrooveSettings, bar: number, sectionTicks: number, beat = 480): Note[] {
  const step = GROOVE_STEP[g.beat];
  const perBeat = Math.round(beat / step);
  const convert = CONVERT[`${g.beat}:${g.converter}`];
  const swingDelay = Math.round(step * (SWING_SHARE[SWINGS.indexOf(g.swing)] ?? 0));
  const fine = /^(Push|Heavy)-(\d)([ABC])$/.exec(g.fine);
  return notes
    .map((n) => {
      const k = Math.round(n.start / step);
      const grid = k * step;
      const off = n.start - grid;
      if (Math.abs(off) > step / 4) return { ...n };
      const beatIndex = Math.floor(k / perBeat);
      const inBeat = k - beatIndex * perBeat;
      let at = grid;
      if (convert) at = beatIndex * beat + (convert[inBeat] ?? inBeat * step);
      if (swingDelay && inBeat % 2 === 1) at += swingDelay;
      if (fine && inBeat === 0) {
        const beatInBar = Math.round((beatIndex * beat) % bar) / beat + 1;
        if (beatInBar >= 2 && beatInBar <= Number(fine[2])) at += (fine[1] === 'Push' ? -1 : 1) * (FINE_TICKS[fine[3]!] ?? 0);
      }
      const start = Math.min(sectionTicks - 1, Math.max(0, at + off));
      return { ...n, start };
    })
    .sort((a, b) => a.start - b.start);
}

/** Dynamics' Accent Type: which notes are made louder. */
export const ACCENTS: readonly [string, string][] = [
  ['off', 'Off'],
  ['beat1', 'Beat 1'],
  ['back', 'Back Beat (2 & 4)'],
  ['4', 'Quarter Notes'],
  ['8up', '8 Beat Up Beats'],
  ['16up', '16 Beat Up Beats'],
];

export interface DynamicsSettings {
  accent: string;
  /** 0–100 %. */
  strength: number;
  /** 0–200 %: above 100 the loud and soft notes move apart, below they come together. */
  expand: number;
  /** 0–200 %: every velocity scaled. */
  boost: number;
}

function accented(start: number, accent: string, bar: number, beat: number): boolean {
  const near = (period: number, offset = 0) => {
    const r = (((start - offset) % period) + period) % period;
    return r < 20 || period - r < 20;
  };
  switch (accent) {
    case 'beat1':
      return near(bar);
    case 'back':
      return near(beat * 2, beat);
    case '4':
      return near(beat);
    case '8up':
      return near(beat, beat / 2);
    case '16up':
      return near(beat / 2, beat / 4);
    default:
      return false;
  }
}

/**
 * The keyboard's Dynamics: the Accent Type's notes get louder and the others
 * a little softer (by Strength), then Expand/Compress spreads or narrows the
 * velocities around the middle (64), then Boost/Cut scales them all. 1–127.
 */
export function dynamics(notes: Note[], d: DynamicsSettings, bar: number, beat = 480): Note[] {
  const k = Math.min(100, Math.max(0, d.strength)) / 100;
  return notes.map((n) => {
    let v = n.velocity;
    if (d.accent !== 'off' && k > 0) v = accented(n.start, d.accent, bar, beat) ? v + (127 - v) * 0.6 * k : v * (1 - 0.25 * k);
    v = 64 + (v - 64) * (d.expand / 100);
    v = v * (d.boost / 100);
    return { ...n, velocity: Math.max(1, Math.min(127, Math.round(v))) };
  });
}

/** Velocity: every note scaled by `boost` % (0–200), then `offset` added, staying within 1–127. */
export function velocityBoost(notes: Note[], boost: number, offset = 0): Note[] {
  return notes.map((n) => ({ ...n, velocity: Math.max(1, Math.min(127, Math.round((n.velocity * boost) / 100 + offset))) }));
}

/** Remove Event: what is taken out of the channel. Lumora keeps notes only (no controller events to remove). */
export type RemoveKind = 'all' | 'key' | 'soft' | 'short';
export const REMOVE_KINDS: readonly [RemoveKind, string][] = [
  ['all', 'All Notes'],
  ['key', 'Notes of One Key'],
  ['soft', 'Soft Notes'],
  ['short', 'Short Notes'],
];

/** Removes notes: all, one key's, those softer than `below` (velocity), or shorter than `below` (ticks). */
export function removeEvents(notes: Note[], kind: RemoveKind, value: number): Note[] {
  switch (kind) {
    case 'all':
      return [];
    case 'key':
      return notes.filter((n) => n.pitch !== value);
    case 'soft':
      return notes.filter((n) => n.velocity >= value);
    case 'short':
      return notes.filter((n) => n.length >= value);
  }
}

// ---------------------------------------------------------------------------
// Whole-style edits: Initialize Style, Assembly, NTR/NTT
// ---------------------------------------------------------------------------

/**
 * Initialize Style: every section kept with its length but emptied, the
 * source chord back to CMaj7 and each channel's SFF settings back to the
 * defaults (the sounds and the mix stay).
 */
export function initializeStyle(style: Style): Style {
  const sections: Style['sections'] = {};
  for (const [id, sec] of Object.entries(style.sections) as [SectionId, Section][]) {
    sections[id] = { bars: sec.bars, notes: Object.fromEntries(style.tracks.map((t) => [t.id, [] as Note[]])) };
  }
  const tracks = style.tracks.map((t) => {
    const { highKey: _h, noteLow: _l, noteHigh: _n, rtr: _r, drumLevel: _d, drumSetup: _s, ...rest } = t;
    return { ...rest, follow: defaultFollowOf(t.part) };
  });
  return { ...style, sections, tracks, source: { root: 0, type: 'maj7' } };
}

function defaultFollowOf(part: PartId): Follow {
  if (part === 'rhythm1' || part === 'rhythm2') return 'fixed';
  if (part === 'bass') return 'bass';
  if (part === 'phrase1' || part === 'phrase2') return 'melody';
  return 'chord';
}

/**
 * Assembly: channel `trackId` of `section` takes the notes of channel
 * `srcTrackId` of `srcSection` in `src` (fitted to this section's length),
 * with that channel's sound and how it follows the chord, as the keyboard
 * does. Returns the style unchanged when either side is missing.
 */
export function copyChannel(style: Style, section: SectionId, trackId: string, src: Style, srcSection: SectionId, srcTrackId: string): Style {
  const sec = style.sections[section];
  const from = src.sections[srcSection];
  const srcTrack = src.tracks.find((t) => t.id === srcTrackId);
  if (!sec || !from || !srcTrack || !style.tracks.some((t) => t.id === trackId)) return style;
  const notes = assemble(from.notes[srcTrackId] ?? [], sectionTicks(src, from), sectionTicks(style, sec));
  const tracks = style.tracks.map((t) => {
    if (t.id !== trackId) return t;
    const { highKey: _h, noteLow: _l, noteHigh: _n, rtr: _r, drumLevel: _d, drumSetup: _s, keySounds: _k, ...rest } = t;
    const sff: Partial<Track> = {};
    if (srcTrack.highKey !== undefined) sff.highKey = srcTrack.highKey;
    if (srcTrack.noteLow !== undefined) sff.noteLow = srcTrack.noteLow;
    if (srcTrack.noteHigh !== undefined) sff.noteHigh = srcTrack.noteHigh;
    if (srcTrack.rtr !== undefined) sff.rtr = srcTrack.rtr;
    if (srcTrack.drumLevel !== undefined) sff.drumLevel = { ...srcTrack.drumLevel };
    if (srcTrack.keySounds !== undefined) sff.keySounds = { ...srcTrack.keySounds };
    if (srcTrack.drumSetup !== undefined) sff.drumSetup = structuredClone(srcTrack.drumSetup);
    return { ...rest, voice: srcTrack.voice, follow: srcTrack.follow, ...sff };
  });
  return { ...style, tracks, sections: { ...style.sections, [section]: { ...sec, notes: { ...sec.notes, [trackId]: notes } } } };
}

/** The keyboard's NTR / NTT names for each way Lumora follows the chord. */
export type NtrName = 'Root Trans' | 'Root Fixed';
export type NttName = 'Bypass' | 'Melody' | 'Chord';
export interface NtrNtt {
  ntr: NtrName;
  ntt: NttName;
  bass: boolean;
}

export function ntrNttOf(follow: Follow): NtrNtt {
  switch (follow) {
    case 'fixed':
      return { ntr: 'Root Fixed', ntt: 'Bypass', bass: false };
    case 'bass':
      return { ntr: 'Root Trans', ntt: 'Melody', bass: true };
    case 'chord':
      return { ntr: 'Root Fixed', ntt: 'Chord', bass: false };
    case 'melody':
      return { ntr: 'Root Trans', ntt: 'Melody', bass: false };
  }
}

/** The NTT tables Lumora plays with each NTR (Root Trans moves lines; Root Fixed keeps notes in place or voices chords). */
export const NTT_FOR: Record<NtrName, readonly NttName[]> = {
  'Root Trans': ['Melody'],
  'Root Fixed': ['Bypass', 'Chord'],
};

/** The follow for an NTR / NTT / NTT Bass choice (an NTT not played with that NTR takes its first one). */
export function followOf(r: NtrNtt): Follow {
  if (r.ntr === 'Root Trans') return r.bass ? 'bass' : 'melody';
  return r.ntt === 'Chord' ? 'chord' : 'fixed';
}
