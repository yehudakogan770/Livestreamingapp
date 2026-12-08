// The arranger behind the starter styles: turns a kind of music (genres.ts),
// written in the notation of theory/notation.ts, into a whole Yamaha-style
// style: Intro A–C (short, medium, full), Main A–D (sparse to full), a fill
// for each Main, a Break and Ending A–C (short, medium, full, each with a
// final hit). Every part is written over CMaj7; intros and endings carry their
// own chord changes, moved along the C major scale, so they still follow the
// chord the left hand holds.

import type { Note, PartId, SectionId, Style } from '../model';
import { PARTS, PPQ, barTicks, newId } from '../model';
import type { Feel, Groove, LineOptions, RenderOptions } from '../theory/notation';
import { STRAIGHT, dedupe, drumNotes, fitInside, lineNotes, offset, seeded } from '../theory/notation';

/** A setting for each Main (A–D). `undefined` keeps the one before; `null` leaves the part out. */
export type Levels<T> = readonly (T | null | undefined)[];

/** How a kind of music's fills are played. */
export type FillKind = 'pop' | 'rock' | 'soft' | 'edm' | 'trap' | 'latin' | 'jazz' | 'march' | 'darbuka' | 'doumbek';

export interface PartMix {
  volume: number;
  pan: number;
  reverb: number;
}

export interface GenreDef {
  id: string;
  name: string;
  /** Where it is listed ("Pop & Rock", "Latin", …). */
  group: string;
  tempo: number;
  beatsPerBar: number;
  beatUnit: number;
  /** Where the off-beat of a swung pair falls (0.5 straight; 0.67 a full shuffle). */
  swing?: number;
  swingGrid?: 8 | 16;
  /** Most ticks a note is moved early or late (default 6). */
  humanize?: number;
  sounds: Record<PartId, string>;
  fills: FillKind;
  /** Rhythm 1 (the kit) for each Main. */
  drums: Levels<Groove>;
  /** Rhythm 2 (percussion layer) for each Main. */
  perc: Levels<Groove>;
  bass: Levels<string>;
  /** A bar the bass plays instead at the end of every four bars (from Main B up). */
  bassTurn?: string;
  chord1: Levels<string>;
  chord2: Levels<string>;
  pad: Levels<string>;
  phrase1: Levels<string>;
  phrase2: Levels<string>;
  voicings: { chord1: readonly number[]; chord2: readonly number[]; pad: readonly number[] };
  /** How much of each note's time it sounds, by part (default 0.92). */
  gate?: Partial<Record<PartId, number>>;
  /** Ticks between strings of a strum, by part. */
  strum?: Partial<Record<PartId, number>>;
  /** Parts doubled at an interval in semitones (12: an octave up, as a brass band doubles the tuba). */
  double?: Partial<Record<PartId, number>>;
  /** Changes to the usual arranger mix (see DEFAULT_MIX). */
  mix?: Partial<Record<PartId, Partial<PartMix>>>;
  /** Bars of Main A–D (default 4, 4, 8, 8). */
  mainBars?: readonly [number, number, number, number];
  /** What the style is for (shown with it). */
  about: string;
}

/** An arranger's mix: kit and bass in the middle, the rest placed around them. */
export const DEFAULT_MIX: Record<PartId, PartMix> = {
  rhythm1: { volume: 0.8, pan: 0, reverb: 0.08 },
  rhythm2: { volume: 0.6, pan: 0.3, reverb: 0.12 },
  bass: { volume: 0.8, pan: 0, reverb: 0.03 },
  chord1: { volume: 0.62, pan: -0.22, reverb: 0.18 },
  chord2: { volume: 0.58, pan: 0.34, reverb: 0.18 },
  pad: { volume: 0.5, pan: -0.06, reverb: 0.35 },
  phrase1: { volume: 0.6, pan: 0.16, reverb: 0.25 },
  phrase2: { volume: 0.55, pan: -0.3, reverb: 0.25 },
};

/** How hard each Main is played (D a touch harder). */
const LEVEL_DYNAMICS = [1, 1, 1, 1.03];

/** The setting for Main `level` (0–3): the last one given at or before it. */
export function atLevel<T>(levels: Levels<T>, level: number): T | null {
  for (let i = Math.min(level, levels.length - 1); i >= 0; i--) {
    const v = levels[i];
    if (v === null) return null;
    if (v !== undefined) return v;
  }
  return null;
}

const KICK = 36;
const SNARE = 38;
const CRASH = 49;
const TOMS = [50, 48, 45, 43];

interface Ctx {
  def: GenreDef;
  barT: number;
  beatT: number;
  feel: Feel;
}

type Parts = Partial<Record<PartId, Note[]>>;

function opts(c: Ctx, seed: string, bars: number, level: number, degrees?: readonly number[]): LineOptions {
  return {
    barT: c.barT,
    beatT: c.beatT,
    bars,
    feel: c.feel,
    rnd: seeded(`${c.def.id}:${seed}`),
    dynamics: LEVEL_DYNAMICS[level] ?? 1,
    ...(degrees ? { degrees } : {}),
  };
}

function lineOpts(c: Ctx, part: PartId, o: RenderOptions): LineOptions {
  const gate = c.def.gate?.[part];
  const strum = c.def.strum?.[part];
  return { ...o, ...(gate !== undefined ? { gate } : {}), ...(strum !== undefined ? { strum } : {}) };
}

function voicing(c: Ctx, part: PartId): readonly number[] | undefined {
  if (part === 'chord1') return c.def.voicings.chord1;
  if (part === 'chord2') return c.def.voicings.chord2;
  if (part === 'pad') return c.def.voicings.pad;
  return undefined;
}

/** A melodic part at `level` for `bars` bars (null when the part is out at that level). */
function melodic(c: Ctx, part: PartId, level: number, bars: number, seed: string, degrees?: readonly number[]): Note[] | null {
  let src = atLevel(c.def[part as 'bass'] as Levels<string>, level);
  if (!src) return null;
  // Over written chord changes the bass plays its first bar (the one on the root) on every chord.
  if (degrees && part === 'bass') src = src.split('|')[0]!;
  const ns = lineNotes(src, lineOpts(c, part, opts(c, `${seed}:${part}`, bars, level, degrees)), voicing(c, part));
  const by = c.def.double?.[part];
  return by ? [...ns, ...ns.map((n) => ({ ...n, id: newId('n'), pitch: n.pitch + by, velocity: Math.max(1, n.velocity - 6) }))] : ns;
}

// ---- Fills -----------------------------------------------------------------

/** Where a fill takes over from the groove (ticks into its bar). */
function fillFrom(c: Ctx, level: number): number {
  const beats = Math.round(c.barT / c.beatT);
  const span = level >= 2 ? Math.max(1, beats - 1) : Math.max(1, Math.ceil(beats / 2));
  return c.barT - span * c.beatT;
}

/** The drum figure of a fill at `level` (0–3), from `from` to the end of the bar. */
function fillDrums(c: Ctx, level: number, from: number, rnd: () => number): Note[] {
  const kind = c.def.fills;
  const out: Note[] = [];
  const hit = (pitch: number, start: number, velocity: number) =>
    out.push({ id: newId('n'), pitch, start: Math.round(start), length: 60, velocity: Math.max(1, Math.min(127, Math.round(velocity))) });
  const end = c.barT;
  const ramp = (i: number, n: number, v0: number, v1: number) => (n <= 1 ? v1 : v0 + ((v1 - v0) * i) / (n - 1));
  const lastBeat = end - c.beatT;

  if (kind === 'edm' || kind === 'trap') {
    // A build: claps or snares getting faster, a riser on the biggest ones.
    const start = level >= 2 ? (level === 3 ? 0 : from) : from;
    const key = level === 0 ? 39 : SNARE;
    const pts: number[] = [];
    for (let t = start; t < end; ) {
      const left = (end - t) / (end - start);
      const step = level === 0 ? PPQ / 2 : left > 0.5 ? PPQ / 2 : left > 0.25 || level < 2 ? PPQ / 4 : PPQ / 8;
      pts.push(t);
      t += step;
    }
    pts.forEach((t, i) => hit(key, t, ramp(i, pts.length, 62, 122)));
    if (kind === 'trap') for (let t = lastBeat; t < end; t += PPQ / 6) hit(42, t, ramp((t - lastBeat) / (PPQ / 6), 6, 50, 100));
    if (level >= 2) hit(84, start, 100);
    if (level >= 1) for (let t = start; t < end; t += c.beatT) hit(KICK, t, 110);
    return out;
  }

  if (kind === 'jazz') {
    // Triplets on the snare, then down the toms, the bass drum "dropping a bomb".
    const step = c.beatT / 3;
    const pts: number[] = [];
    for (let t = from; t < end - 1; t += step) if (level >= 1 || rnd() > 0.35 || t >= lastBeat) pts.push(t);
    pts.forEach((t, i) => {
      const f = i / Math.max(1, pts.length - 1);
      const key = level === 0 || f < 0.5 ? SNARE : TOMS[Math.min(3, Math.floor((f - 0.5) * 8))]!;
      hit(key, t, ramp(i, pts.length, 52, level >= 2 ? 112 : 96));
    });
    if (level >= 2) hit(KICK, end - step, 108);
    return out;
  }

  if (kind === 'march') {
    // Rudiments: an accented line, then a 32nd-note roll into the next bar.
    const rollFrom = level >= 2 ? from + c.beatT : lastBeat;
    for (let t = from; t < rollFrom; t += PPQ / 4) hit(SNARE, t, (t - from) % c.beatT === 0 ? 110 : 64);
    const n = Math.round((end - rollFrom) / (PPQ / 8));
    for (let i = 0; i < n; i++) hit(SNARE, rollFrom + (i * PPQ) / 8, ramp(i, n, 50, 112));
    if (level >= 2) for (let t = from; t < end; t += c.beatT) hit(KICK, t, 100);
    return out;
  }

  // Toms (kit), timbales (Latin), hand drums (darbuka on a drum kit), darbuka strokes (the Darbuka Kit:
  // tek, ka, slap and doum on the snare, side stick, E1 and kick keys), softer toms (ballads).
  const voices = kind === 'latin' ? [65, 65, 66, 66] : kind === 'darbuka' ? [60, 63, 61, 64] : kind === 'doumbek' ? [38, 37, 40, 36] : TOMS;
  const lead = kind === 'latin' ? 65 : kind === 'darbuka' ? 63 : SNARE;
  const soft = kind === 'soft' ? 0.72 : 1;
  const pts: number[] = [];
  const step = PPQ / 4;
  for (let t = from; t < end; t += step) {
    const inLast = t >= lastBeat;
    if (level === 0 && !inLast && ((t - from) / step) % 2 === 1) continue;
    // A few rests make each kind's fills their own.
    if (level === 1 && !inLast && rnd() < 0.2) continue;
    pts.push(t);
  }
  pts.forEach((t, i) => {
    const f = i / Math.max(1, pts.length - 1);
    let key: number;
    if (level === 0) key = f < 0.75 ? lead : voices[i % 2 ? 1 : 0]!;
    else if (level === 3) key = i % 4 < 2 ? lead : voices[Math.min(3, Math.floor(f * 4))]!;
    else key = f < (level === 2 ? 0.55 : 0.4) ? lead : voices[Math.min(3, Math.floor(((f - 0.4) / 0.6) * 4))]!;
    const accent = level === 2 && i % 3 === 0 ? 14 : 0;
    hit(key, t, (ramp(i, pts.length, 62, 118) + accent) * soft);
  });
  if (level >= 1) for (let t = from; t < end; t += c.beatT) hit(KICK, t, 96 * soft);
  if (level === 3) hit(SNARE, end - step, 122 * soft);
  return out;
}

/** A short pickup on the last beat of every fourth bar of a Main (a little variation, as a drummer plays it). */
function turnaround(c: Ctx, level: number, barStart: number): Note[] {
  const kind = c.def.fills;
  const t0 = barStart + c.barT - c.beatT;
  const s = c.beatT / 4;
  const n = (pitch: number, at: number, velocity: number): Note => ({ id: newId('n'), pitch, start: Math.round(at), length: 60, velocity });
  if (kind === 'edm' || kind === 'trap') return level >= 2 ? [n(39, t0 + 2 * s, 70), n(39, t0 + 3 * s, 96)] : [n(46, t0 + 2 * s, 80)];
  if (kind === 'jazz') return [n(SNARE, t0 + (2 * c.beatT) / 3, level >= 2 ? 84 : 60)];
  if (kind === 'latin') return level >= 2 ? [n(65, t0 + 2 * s, 84), n(66, t0 + 3 * s, 100)] : [n(65, t0 + 3 * s, 80)];
  if (kind === 'darbuka') return [n(63, t0 + 2 * s, 70), n(60, t0 + 3 * s, 88)];
  if (kind === 'doumbek') return [n(37, t0 + 2 * s, 70), n(SNARE, t0 + 3 * s, 92)];
  const soft = kind === 'soft' ? 0.75 : 1;
  return level >= 2
    ? [n(SNARE, t0 + 2 * s, Math.round(70 * soft)), n(TOMS[1]!, t0 + 3 * s, Math.round(96 * soft))]
    : [n(SNARE, t0 + 3 * s, Math.round(64 * soft))];
}

// ---- Sections ----------------------------------------------------------------

function drumsAt(c: Ctx, level: number, bars: number, seed: string, part: 'drums' | 'perc'): Note[] {
  const g = atLevel(c.def[part], level);
  return g ? drumNotes(g, opts(c, `${seed}:${part}`, bars, level)) : [];
}

/** Main A–D: `level` 0–3. */
function mainSection(c: Ctx, level: number, bars: number): Parts {
  const seed = `main${level}`;
  let drums = drumsAt(c, level, bars, seed, 'drums');
  // Every fourth bar ends with a small pickup; Main C and D open with a crash.
  for (let b = 3; b < bars; b += 4) {
    const t0 = b * c.barT + c.barT - c.beatT;
    const pickup = turnaround(c, level, b * c.barT);
    const keys = new Set(pickup.map((n) => n.pitch));
    drums = drums.filter((n) => !(n.start >= t0 && n.start < t0 + c.beatT && (keys.has(n.pitch) || n.pitch === 46)));
    drums.push(...pickup);
  }
  if (level >= 2) drums.push({ id: newId('n'), pitch: CRASH, start: 0, length: 60, velocity: level === 3 ? 116 : 104 });
  const parts: Parts = { rhythm1: dedupe(drums), rhythm2: drumsAt(c, level, bars, seed, 'perc') };
  let bass = melodic(c, 'bass', level, bars, seed);
  if (bass && level >= 1 && c.def.bassTurn) {
    const turn = lineNotes(c.def.bassTurn, lineOpts(c, 'bass', opts(c, `${seed}:turn`, 1, level)));
    for (let b = 3; b < bars; b += 4) {
      bass = bass.filter((n) => n.start < b * c.barT || n.start >= (b + 1) * c.barT);
      bass.push(...offset(turn, b * c.barT).map((n) => ({ ...n, id: newId('n') })));
    }
  }
  if (bass) parts.bass = bass;
  for (const p of ['chord1', 'chord2', 'pad', 'phrase1', 'phrase2'] as const) {
    const ns = melodic(c, p, level, bars, seed);
    if (ns) parts[p] = ns;
  }
  return parts;
}

/** The scale run a phrase plays into the next bar: 16ths climbing to the B below C6. */
function phraseRun(c: Ctx, from: number, level: number): Note[] {
  const out: Note[] = [];
  const step = PPQ / 4;
  const n = Math.min(8, Math.floor((c.barT - from) / step));
  const scale = [72, 74, 76, 77, 79, 81, 83];
  for (let i = 0; i < n; i++) {
    const deg = 7 - n + i;
    const pitch = deg < 0 ? scale[deg + 7]! - 12 : scale[deg]!;
    out.push({
      id: newId('n'),
      pitch,
      start: c.barT - (n - i) * step,
      length: step - 10,
      velocity: Math.round(78 + (i / Math.max(1, n - 1)) * 34 + (level === 3 ? 4 : 0)),
    });
  }
  return out;
}

/** Fill A–D: one bar that leads into the next Main. */
function fillSection(c: Ctx, level: number): Parts {
  const seed = `fill${level}`;
  const from = fillFrom(c, level);
  const before = (ns: Note[] | null) => fitInside(ns ?? [], from);
  const rnd = seeded(`${c.def.id}:${seed}:figure`);
  const parts: Parts = {
    rhythm1: dedupe([...before(drumsAt(c, level, 1, seed, 'drums')), ...fillDrums(c, level, from, rnd)]),
    rhythm2: before(drumsAt(c, level, 1, seed, 'perc')),
  };
  // Bass: the groove, then a walk up the scale into the root (dance music drops out instead).
  const bass = before(melodic(c, 'bass', level, 1, seed));
  if (c.def.fills !== 'edm' && c.def.fills !== 'trap') {
    const step = c.beatT / 2 >= PPQ / 2 ? c.beatT / 2 : c.beatT;
    const pts: number[] = [];
    for (let t = from; t < c.barT; t += level === 0 ? c.beatT : step) pts.push(t);
    const walk = [29, 31, 33, 35];
    pts.forEach((t, i) => {
      const k = pts.length - 1 - i;
      const pitch = k < walk.length ? walk[walk.length - 1 - k]! : i % 2 ? 48 : 36;
      bass.push({ id: newId('n'), pitch, start: Math.round(t), length: Math.round((level === 0 ? c.beatT : step) * 0.85), velocity: 92 + (k === 0 ? 14 : 0) });
    });
  }
  if (bass.length) parts.bass = bass;
  const v1 = c.def.voicings.chord1;
  // Fill A keeps the comping going; the bigger fills stop it for band hits.
  const chord1 = level === 0 ? (melodic(c, 'chord1', level, 1, seed) ?? []) : before(melodic(c, 'chord1', level, 1, seed));
  if (level >= 1) {
    const hits = level >= 2 ? [from, c.barT - c.beatT / 2] : [c.barT - c.beatT];
    for (const t of hits)
      for (const p of v1) chord1.push({ id: newId('n'), pitch: p, start: Math.round(t), length: Math.round(c.beatT * 0.45), velocity: 112 });
  }
  if (chord1.length) parts.chord1 = chord1;
  const chord2 = before(melodic(c, 'chord2', level, 1, seed));
  if (chord2.length) parts.chord2 = chord2;
  const pad = melodic(c, 'pad', level, 1, seed);
  if (pad) parts.pad = pad;
  if (level >= 2 && atLevel(c.def.phrase1, level)) parts.phrase1 = [...before(melodic(c, 'phrase1', level, 1, seed)), ...phraseRun(c, from, level)];
  if (level === 3 && atLevel(c.def.phrase2, 3)) {
    parts.phrase2 = [76, 79, 84].flatMap((p) => [
      { id: newId('n'), pitch: p, start: from, length: Math.round(c.beatT * 0.4), velocity: 104 },
      { id: newId('n'), pitch: p, start: c.barT - c.beatT / 2, length: Math.round(c.beatT * 0.45), velocity: 114 },
    ]);
  }
  return parts;
}

/** Break: everyone hits beat 1 and stops; the drums pick the band up on the last beat. */
function breakSection(c: Ctx): Parts {
  const beat = c.beatT;
  const short = Math.round(beat * 0.9);
  const n = (pitch: number, start: number, length: number, velocity: number): Note => ({ id: newId('n'), pitch, start, length, velocity });
  const s = PPQ / 4;
  const t0 = c.barT - beat;
  const kit = c.def.fills === 'latin' ? 65 : c.def.fills === 'darbuka' ? 63 : SNARE;
  const parts: Parts = {
    rhythm1: [n(KICK, 0, 60, 118), n(CRASH, 0, 60, 112), n(kit, t0 + s, 60, 70), n(kit, t0 + 2 * s, 60, 88), n(kit, t0 + 3 * s, 60, 108)],
    bass: [n(36, 0, short, 112)],
    chord1: c.def.voicings.chord1.map((p) => n(p, 0, short, 110)),
    chord2: c.def.voicings.chord2.map((p, i) => n(p, i * 10, short - i * 10, 100)),
    pad: c.def.voicings.pad.map((p) => n(p, 0, beat * 2, 84)),
  };
  if (atLevel(c.def.phrase2, 3)) parts.phrase2 = [76, 79, 84].map((p) => n(p, 0, short, 110));
  const perc = atLevel(c.def.perc, 2);
  if (perc) parts.rhythm2 = fitInside(drumsAt(c, 2, 1, 'break', 'perc'), Math.round(beat / 2));
  return parts;
}

/** The last bar of every ending: one hit by the whole band, held. */
function finalHit(c: Ctx, level: number): Parts {
  const hold = Math.round(Math.min(c.barT - PPQ / 4, c.beatT * 3));
  const n = (pitch: number, start: number, length: number, velocity: number): Note => ({ id: newId('n'), pitch, start, length, velocity });
  const parts: Parts = {
    rhythm1: [
      n(KICK, 0, 60, 120),
      n(CRASH, 0, 60, 120),
      n(57, 0, 60, 100),
      ...(c.def.fills === 'edm' || c.def.fills === 'trap' ? [n(86, 0, 60, 110)] : [n(SNARE, 0, 60, 104)]),
    ],
    bass: [n(36, 0, hold, 114), n(24, 0, hold, 90)].filter((x) => x.pitch >= 28),
    chord1: c.def.voicings.chord1.map((p) => n(p, 0, hold, 112)),
    chord2: c.def.voicings.chord2.map((p, i) => n(p, i * 12, hold - i * 12, 104)),
    pad: c.def.voicings.pad.map((p) => n(p, 0, c.barT - PPQ / 8, 92)),
  };
  const perc = atLevel(c.def.perc, level);
  if (perc) parts.rhythm2 = fitInside(drumsAt(c, level, 1, 'hit', 'perc'), 30);
  if (level >= 1 && atLevel(c.def.phrase1, Math.max(2, level))) parts.phrase1 = [n(76, 0, hold, 108), n(84, 0, hold, 100)];
  if (level >= 2 && atLevel(c.def.phrase2, 3)) parts.phrase2 = [67, 72, 76].map((p) => n(p + 12, 0, Math.round(hold * 0.8), 112));
  return parts;
}

/**
 * Intros and endings: `bars` bars on the written chord `degrees` (0 = I …),
 * played at Main `level` with `phrases`, a fill at `fill` (a level) in bar
 * `fillBar`, and for an ending a final hit in its last bar.
 */
function framed(
  c: Ctx,
  seed: string,
  degrees: readonly number[],
  level: number,
  o: { phrase1: boolean; phrase2: boolean; fillBar: number; fill: number; ending: boolean; crash: boolean },
): Parts {
  const playBars = o.ending ? degrees.length - 1 : degrees.length;
  const parts: Parts = {};
  const add = (p: PartId, ns: Note[] | null | undefined) => {
    if (ns?.length) parts[p] = [...(parts[p] ?? []), ...ns];
  };
  let drums = drumsAt(c, level, playBars, seed, 'drums');
  const from = o.fillBar * c.barT + fillFrom(c, o.fill);
  drums = drums.filter((n) => n.start < from || n.start >= (o.fillBar + 1) * c.barT);
  drums.push(...offset(fillDrums(c, o.fill, fillFrom(c, o.fill), seeded(`${c.def.id}:${seed}:fill`)), o.fillBar * c.barT));
  if (o.crash) drums.push({ id: newId('n'), pitch: CRASH, start: 0, length: 60, velocity: 108 });
  add('rhythm1', dedupe(drums));
  add('rhythm2', drumsAt(c, level, playBars, seed, 'perc'));
  const melodicLevel = (p: PartId) => {
    if (p === 'phrase1') return o.phrase1 ? Math.max(2, level) : -1;
    if (p === 'phrase2') return o.phrase2 ? 3 : -1;
    return level;
  };
  for (const p of ['bass', 'chord1', 'chord2', 'pad', 'phrase1', 'phrase2'] as const) {
    const lv = melodicLevel(p);
    if (lv < 0) continue;
    // A part that is out at this level still plays here when a higher Main has it (a full intro).
    const ns =
      melodic(c, p, lv, playBars, seed, degrees) ?? (p === 'pad' || p === 'chord2' ? melodic(c, p, Math.min(3, lv + 1), playBars, seed, degrees) : null);
    add(p, ns);
  }
  if (o.ending) {
    const hit = finalHit(c, level);
    for (const p of PARTS) add(p, offset(hit[p] ?? [], playBars * c.barT));
  }
  return parts;
}

/** The sections a kind of music makes, by section id, with their lengths in bars. */
export function arrange(def: GenreDef): Partial<Record<SectionId, { bars: number; parts: Parts }>> {
  const barT = barTicks(def);
  const beatT = (PPQ * 4) / def.beatUnit;
  const c: Ctx = {
    def,
    barT,
    beatT,
    feel: { ...STRAIGHT, swing: def.swing ?? 0.5, swingGrid: def.swingGrid ?? 8, humanize: def.humanize ?? 6, velocityJitter: 5 },
  };
  const mainBars = def.mainBars ?? [4, 4, 8, 8];
  const out: Partial<Record<SectionId, { bars: number; parts: Parts }>> = {};
  const set = (id: SectionId, bars: number, parts: Parts) => {
    const len = bars * barT;
    const clean: Parts = {};
    for (const p of PARTS) {
      const ns = parts[p];
      if (!ns?.length) continue;
      // The bass stays on a four-string bass (E1 and up) wherever the written chords moved it.
      const ranged = p === 'bass' ? ns.map((n) => (n.pitch < 28 ? { ...n, pitch: n.pitch + 12 } : n)) : ns;
      clean[p] = dedupe(fitInside(ranged, len));
    }
    out[id] = { bars, parts: clean };
  };
  (['mainA', 'mainB', 'mainC', 'mainD'] as const).forEach((id, level) => set(id, mainBars[level]!, mainSection(c, level, mainBars[level]!)));
  (['fillA', 'fillB', 'fillC', 'fillD'] as const).forEach((id, level) => set(id, 1, fillSection(c, level)));
  set('break', 1, breakSection(c));
  set('introA', 2, framed(c, 'introA', [0, 4], 1, { phrase1: false, phrase2: false, fillBar: 1, fill: 0, ending: false, crash: false }));
  set('introB', 4, framed(c, 'introB', [0, 5, 3, 4], 1, { phrase1: true, phrase2: false, fillBar: 3, fill: 1, ending: false, crash: false }));
  set('introC', 4, framed(c, 'introC', [5, 3, 1, 4], 2, { phrase1: true, phrase2: true, fillBar: 3, fill: 2, ending: false, crash: true }));
  set('endingA', 2, framed(c, 'endingA', [4, 0], 1, { phrase1: false, phrase2: false, fillBar: 0, fill: 0, ending: true, crash: false }));
  set('endingB', 3, framed(c, 'endingB', [3, 4, 0], 2, { phrase1: true, phrase2: false, fillBar: 1, fill: 1, ending: true, crash: false }));
  set('endingC', 4, framed(c, 'endingC', [5, 3, 4, 0], 3, { phrase1: true, phrase2: true, fillBar: 2, fill: 3, ending: true, crash: true }));
  return out;
}

/** A part's measured level: its fader (0–1) and how much harder its notes are played (1 as written). */
export type PartLevel = readonly [volume: number, velocity: number];

/** The style a kind of music makes (sections, sounds, mix), with `levels` from the measured mix where given. */
export function styleFromDef(def: GenreDef, base: Style, levels: Partial<Record<PartId, PartLevel>> = {}): Style {
  const style: Style = { ...base, name: def.name, tempo: def.tempo, beatsPerBar: def.beatsPerBar, beatUnit: def.beatUnit, notes: def.about, sections: {} };
  style.tracks = base.tracks.map((t) => {
    const m = { ...DEFAULT_MIX[t.part], ...def.mix?.[t.part] };
    return { ...t, voice: def.sounds[t.part], volume: levels[t.part]?.[0] ?? m.volume, pan: m.pan, reverb: m.reverb };
  });
  const sections = arrange(def);
  for (const [id, sec] of Object.entries(sections) as [SectionId, { bars: number; parts: Parts }][]) {
    const notes: Record<string, Note[]> = {};
    for (const t of style.tracks) {
      const ns = sec.parts[t.part];
      const vel = levels[t.part]?.[1] ?? 1;
      if (ns?.length) notes[t.id] = ns.map((n) => ({ ...n, id: newId('n'), velocity: Math.max(1, Math.min(127, Math.round(n.velocity * vel))) }));
    }
    style.sections[id] = { bars: sec.bars, notes };
  }
  return style;
}
