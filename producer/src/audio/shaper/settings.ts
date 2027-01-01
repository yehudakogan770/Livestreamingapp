// The Shaper's settings as data: the lengths and grids, the ranges, the
// presets, repair (files and storage never trust what they read) and the
// settings the audio thread gets (dsp.ts). The Mix page's Shaper panel, the
// sound engine, the command search and Describe an effect all use these.

import type { ShaperBand, ShaperFx, TrackFx, ShaperGrid, ShaperLength, ShaperPoint, ShaperRetrigger } from '../../model';
import { shaperDsp, type ShaperDspSettings } from './dsp';

export const SHAPER_LENGTHS: readonly ShaperLength[] = ['1/4', '1/2', '1', '2', '4'];
export const SHAPER_LENGTH_NAMES: Record<ShaperLength, string> = { '1/4': '1/4 bar', '1/2': '1/2 bar', '1': '1 bar', '2': '2 bars', '4': '4 bars' };
export const SHAPER_GRIDS: readonly ShaperGrid[] = ['1/4', '1/8', '1/16', '1/32', '1/4t', '1/8t', '1/16t', '1/32t'];
export const SHAPER_GRID_NAMES: Record<ShaperGrid, string> = {
  '1/4': '1/4',
  '1/8': '1/8',
  '1/16': '1/16',
  '1/32': '1/32',
  '1/4t': '1/4 triplet',
  '1/8t': '1/8 triplet',
  '1/16t': '1/16 triplet',
  '1/32t': '1/32 triplet',
};
export const SHAPER_RETRIGGERS: readonly ShaperRetrigger[] = ['song', 'beat', 'bar', 'note'];
export const SHAPER_RETRIGGER_NAMES: Record<ShaperRetrigger, string> = {
  song: 'With the song',
  beat: 'Every beat',
  bar: 'Every bar',
  note: 'On a part’s notes',
};
export const SHAPER_BANDS: readonly ShaperBand[] = ['full', 'low', 'high'];
export const SHAPER_BAND_NAMES: Record<ShaperBand, string> = { full: 'Whole sound', low: 'Lows only', high: 'Highs only' };

/** Ranges of the knobs (MIDI learn and repair use the same). */
export const SHAPER_RANGES = {
  depth: [0, 1],
  smooth: [0, 10],
  filter: [0, 1],
  cutoff: [40, 5000],
  pan: [0, 1],
  split: [60, 400],
} as const;

/** The curve's length in quarter notes (a bar of `barQn` quarter notes). */
export function shaperLengthQn(length: ShaperLength, barQn: number): number {
  return barQn * Number(length === '1/4' ? 0.25 : length === '1/2' ? 0.5 : length);
}

/** One grid step in quarter notes. */
export function shaperGridQn(grid: ShaperGrid): number {
  const trip = grid.endsWith('t');
  const d = Number(grid.replace('t', '').split('/')[1]);
  return (4 / d) * (trip ? 2 / 3 : 1);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (v: unknown, d: number, r: readonly [number, number]) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, r[0], r[1]) : d);
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const r4 = (v: number) => Math.round(v * 10000) / 10000;

const P = (x: number, y: number, c = 0): ShaperPoint => ({ x, y, c });

/** On and off steps on a grid of `steps`: `on` lists the steps that sound, each `duty` of its step. */
function gate(steps: number, on: readonly number[], duty = 0.8, low = 0): ShaperPoint[] {
  const pts: ShaperPoint[] = [];
  const to = (x: number, y: number) => {
    const last = pts[pts.length - 1];
    if (!last) pts.push(P(x, y));
    else if (last.y !== y) pts.push(P(x, last.y), P(x, y));
  };
  for (let i = 0; i < steps; i++) {
    const lit = on.includes(i);
    to(i / steps, lit ? 1 : low);
    if (lit && duty < 1) to((i + duty) / steps, low);
  }
  pts.push(P(1, pts[pts.length - 1]!.y));
  return pts;
}

export const DEFAULT_SHAPER: ShaperFx = {
  on: true,
  points: [P(0, 0, -0.55), P(0.55, 1), P(1, 1)],
  length: '1/4',
  grid: '1/16',
  retrigger: 'song',
  source: 'kick',
  smooth: 1,
  depth: 0.85,
  filter: 0,
  cutoff: 300,
  pan: 0,
  band: 'full',
  split: 150,
};

export interface ShaperPreset {
  id: string;
  name: string;
  about: string;
  fx: Partial<ShaperFx>;
}

const base = (fx: Partial<ShaperFx>): Partial<ShaperFx> => ({
  filter: 0,
  pan: 0,
  band: 'full',
  retrigger: 'song',
  smooth: 1,
  ...fx,
  ...(fx.points ? { points: tidyPoints(fx.points) } : {}),
});

export const SHAPER_PRESETS: readonly ShaperPreset[] = [
  {
    id: 'classic-pump',
    name: 'Classic pump 1/4',
    about: 'The EDM pump: down on every beat, back up with a curve',
    fx: base({ points: DEFAULT_SHAPER.points, length: '1/4', grid: '1/16', depth: 0.85 }),
  },
  {
    id: 'hard-duck',
    name: 'Hard duck',
    about: 'All the way down on each beat, held a moment, then straight back',
    fx: base({ points: [P(0, 0), P(0.12, 0, -0.4), P(0.42, 1), P(1, 1)], length: '1/4', grid: '1/32', depth: 1 }),
  },
  {
    id: 'soft-duck',
    name: 'Soft duck',
    about: 'A gentle dip on each beat that leaves the part in front',
    fx: base({ points: [P(0, 0, -0.7), P(0.8, 1), P(1, 1)], length: '1/4', grid: '1/16', depth: 0.45, smooth: 3 }),
  },
  {
    id: 'half-time',
    name: 'Half-time pump',
    about: 'The pump every other beat: slower and heavier',
    fx: base({ points: [P(0, 0, -0.5), P(0.5, 1), P(1, 1)], length: '1/2', grid: '1/16', depth: 0.85 }),
  },
  {
    id: 'trance-gate',
    name: 'Trance gate 1/16',
    about: 'The part chopped in sixteenths in a trance pattern',
    fx: base({ points: gate(16, [0, 2, 3, 5, 6, 8, 10, 11, 13, 14], 0.7), length: '1', grid: '1/16', depth: 1, smooth: 1.5 }),
  },
  {
    id: 'stutter',
    name: 'Stutter gate',
    about: 'Straight for half a bar, then a fast thirty-second stutter',
    fx: base({
      points: tidyPoints([P(0, 1), P(0.5, 1), ...gate(16, [0, 2, 4, 6, 8, 10, 12, 14], 0.9).map((p) => P(0.5 + p.x / 2, p.y))]),
      length: '1',
      grid: '1/32',
      depth: 1,
      smooth: 1,
    }),
  },
  {
    id: 'swing-gate',
    name: 'Swing gate',
    about: 'Eighth-note gates with a swing: long, short',
    fx: base({
      points: [P(0, 1), P(0.55, 1), P(0.55, 0), P(0.667, 0), P(0.667, 1), P(0.92, 1), P(0.92, 0), P(1, 0)],
      length: '1/4',
      grid: '1/8t',
      depth: 1,
      smooth: 1.5,
    }),
  },
  {
    id: 'rise',
    name: 'Rise',
    about: 'From silence up to full over four bars (a build-up)',
    fx: base({ points: [P(0, 0, 0.45), P(1, 1)], length: '4', grid: '1/4', depth: 1, smooth: 2 }),
  },
  {
    id: 'chop',
    name: 'Chop 1/8',
    about: 'Every eighth note cut short: a choppy, rhythmic part',
    fx: base({ points: gate(2, [0, 1], 0.7), length: '1/4', grid: '1/8', depth: 1, smooth: 1.5 }),
  },
  {
    id: 'dotted',
    name: 'Dotted 3/16',
    about: 'Gates on a dotted-eighth rhythm across the bar',
    fx: base({ points: gate(16, [0, 3, 6, 9, 12, 14], 0.9, 0), length: '1', grid: '1/16', depth: 1, smooth: 1.5 }),
  },
  {
    id: 'triplet',
    name: 'Triplet gate',
    about: 'Three gates to every beat',
    fx: base({ points: gate(3, [0, 1, 2], 0.65), length: '1/4', grid: '1/8t', depth: 1, smooth: 1.5 }),
  },
  {
    id: 'reverse-swell',
    name: 'Reverse swell',
    about: 'Swells up into each beat and cuts off on it, like a reversed sound',
    fx: base({ points: [P(0, 0, 0.6), P(0.94, 1), P(1, 0)], length: '1/4', grid: '1/16', depth: 1, smooth: 2 }),
  },
  {
    id: 'wobble',
    name: 'Wobble filter 1/8',
    about: 'The filter opens and closes every eighth note: a dubstep wobble',
    fx: base({
      points: [P(0, 0, -0.5), P(0.25, 1, 0.5), P(0.5, 0, -0.5), P(0.75, 1, 0.5), P(1, 0)],
      length: '1/4',
      grid: '1/8',
      depth: 0,
      filter: 1,
      cutoff: 180,
      smooth: 2,
    }),
  },
  {
    id: 'dub-pan',
    name: 'Dub pan',
    about: 'The part swings slowly from left to right and back over a bar',
    fx: base({
      points: [P(0, 0.5, -0.4), P(0.25, 1, 0.4), P(0.5, 0.5, -0.4), P(0.75, 0, 0.4), P(1, 0.5)],
      length: '1',
      grid: '1/4',
      depth: 0,
      pan: 0.9,
      smooth: 2,
    }),
  },
  {
    id: 'tremolo',
    name: 'Tremolo',
    about: 'A fast, even wobble in the volume, four to a beat',
    fx: base({
      points: [
        P(0, 1, -0.4),
        P(0.125, 0.2, 0.4),
        P(0.25, 1, -0.4),
        P(0.375, 0.2, 0.4),
        P(0.5, 1, -0.4),
        P(0.625, 0.2, 0.4),
        P(0.75, 1, -0.4),
        P(0.875, 0.2, 0.4),
        P(1, 1),
      ],
      length: '1/4',
      grid: '1/32',
      depth: 0.6,
      smooth: 1,
    }),
  },
  {
    id: 'offbeat',
    name: 'Off-beat bounce',
    about: 'Low on the beat, full on the off-beat: a bouncy house feel',
    fx: base({ points: [P(0, 0.1, 0.4), P(0.45, 1), P(0.6, 1, -0.3), P(1, 0.1)], length: '1/4', grid: '1/16', depth: 0.9, smooth: 1.5 }),
  },
];

/** Points sorted by x (the order kept for equal x: a step), x from 0 to 1 at the ends, at most 128. */
export function tidyPoints(pts: readonly ShaperPoint[]): ShaperPoint[] {
  const clean = pts
    .filter((p) => isObject(p) && [p.x, p.y].every((v) => typeof v === 'number' && Number.isFinite(v)))
    .slice(0, 128)
    .map((p, i) => ({
      p: { x: r4(clamp(p.x, 0, 1)), y: r4(clamp(p.y, 0, 1)), c: r4(clamp(typeof p.c === 'number' && Number.isFinite(p.c) ? p.c : 0, -1, 1)) },
      i,
    }));
  clean.sort((a, b) => a.p.x - b.p.x || a.i - b.i);
  const out = clean.map((e) => e.p);
  if (!out.length) return DEFAULT_SHAPER.points.map((p) => ({ ...p }));
  if (out[0]!.x > 0) out.unshift({ x: 0, y: out[0]!.y, c: 0 });
  if (out[out.length - 1]!.x < 1) out.push({ x: 1, y: out[out.length - 1]!.y, c: 0 });
  // No more than two points at one x (a step has two).
  return out.filter((p, i) => !(i >= 2 && out[i - 1]!.x === p.x && out[i - 2]!.x === p.x));
}

/** The Shaper's settings from anything (undefined when there are none). */
export function repairShaper(x: unknown): ShaperFx | undefined {
  if (!isObject(x)) return undefined;
  const d = DEFAULT_SHAPER;
  return {
    on: typeof x.on === 'boolean' ? x.on : false,
    points: Array.isArray(x.points) ? tidyPoints(x.points as ShaperPoint[]) : d.points.map((p) => ({ ...p })),
    length: pick(x.length, SHAPER_LENGTHS, d.length),
    grid: pick(x.grid, SHAPER_GRIDS, d.grid),
    retrigger: pick(x.retrigger, SHAPER_RETRIGGERS, d.retrigger),
    source: typeof x.source === 'string' && x.source.trim() ? x.source.trim().slice(0, 100) : d.source,
    smooth: num(x.smooth, d.smooth, SHAPER_RANGES.smooth),
    depth: num(x.depth, d.depth, SHAPER_RANGES.depth),
    filter: num(x.filter, d.filter, SHAPER_RANGES.filter),
    cutoff: num(x.cutoff, d.cutoff, SHAPER_RANGES.cutoff),
    pan: num(x.pan, d.pan, SHAPER_RANGES.pan),
    band: pick(x.band, SHAPER_BANDS, d.band),
    split: num(x.split, d.split, SHAPER_RANGES.split),
  };
}

/** A part's Shaper as shown and edited (its own, else the default, off). */
export function shaperOf(fx: ShaperFx | undefined): ShaperFx {
  return fx ?? { ...DEFAULT_SHAPER, points: DEFAULT_SHAPER.points.map((p) => ({ ...p })), on: false };
}

/** `fx` with preset `id` in it (turned on; the trigger part kept). */
export function withShaperPreset(fx: ShaperFx | undefined, id: string): ShaperFx {
  const p = SHAPER_PRESETS.find((x) => x.id === id) ?? SHAPER_PRESETS[0]!;
  const cur = shaperOf(fx);
  return { ...cur, ...structuredClone(p.fx), source: cur.source, on: true } as ShaperFx;
}

/** The quarter notes the song's place is counted modulo: four bars (every length and bar divides it). */
export const shaperWrap = (barQn: number) => 4 * barQn;

/** What the audio thread gets (dsp.ts), for a bar of `barQn` quarter notes. */
export function shaperDspSettings(fx: ShaperFx, barQn: number): ShaperDspSettings {
  return {
    points: tidyPoints(fx.points).flatMap((p) => [p.x, p.y, p.c]),
    length: shaperLengthQn(fx.length, barQn),
    // Retrigger: note follows the bar while no note of its trigger part comes.
    period: fx.retrigger === 'beat' ? 1 : fx.retrigger === 'bar' || fx.retrigger === 'note' ? barQn : 0,
    note: fx.retrigger === 'note',
    wrap: shaperWrap(barQn),
    smooth: fx.smooth,
    depth: fx.depth,
    filter: fx.filter,
    cutoff: fx.cutoff,
    pan: fx.pan,
    band: fx.band === 'low' ? 1 : fx.band === 'high' ? 2 : 0,
    split: fx.split,
  };
}

/** True when the Shaper changes the sound. */
export function shaperActive(fx: ShaperFx | undefined): fx is ShaperFx {
  return !!fx?.on && (fx.depth > 0 || fx.filter > 0 || fx.pan > 0);
}

const DSP = shaperDsp();

/** The drawn curve's value at x (0–1), as the audio thread draws it. */
export function shaperCurveAt(points: readonly ShaperPoint[], x: number): number {
  return DSP.curveAt(
    points.flatMap((p) => [p.x, p.y, p.c]),
    x,
  );
}

/** Seconds the curve lasts at `tempo` (a note-retriggered one holds the part's shape this long). */
export function shaperSeconds(fx: ShaperFx, barQn: number, tempo: number): number {
  return (shaperLengthQn(fx.length, barQn) * 60) / Math.max(1, tempo);
}

/**
 * A mark of the song's place as the audio thread gets it: the song is at
 * quarter note `qn` at audio-clock time `when` (at `bpm`); the mark lands on
 * the first frame at or after `at` (an event half a frame early lands on it
 * in every browser). `mark` is a whole-frame-free place (the quarter note at
 * `when`, modulo `wrap`) and `off` the frames from `when` to that frame, so
 * the thread works out the place there to a tiny part of a frame.
 */
export function shaperMark(
  at: number,
  when: number,
  qn: number,
  bpm: number,
  wrap: number,
  sr: number,
): { frame: number; time: number; mark: number; off: number } {
  const frame = Math.ceil(at * sr - 1e-6);
  const q = qn - Math.floor(qn / wrap) * wrap;
  return { frame, time: Math.max(0, (frame - 0.5) / sr), mark: q, off: frame - when * sr };
}

/** True when a part's Shaper starts again on another part's notes (those notes are then told to the engine even when not heard). */
export function shaperListens(fx: TrackFx | undefined): boolean {
  return !!fx?.shaper?.on && fx.shaper.retrigger === 'note';
}
