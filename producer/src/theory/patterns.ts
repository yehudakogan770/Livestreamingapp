// Note generators the editor calls: the snare build-up, guitar strums turned
// into regular notes, guitar chord shapes, the automatic pad, and a library
// of starter drum beats. Everything is deterministic (the same input gives the
// same notes, apart from the fresh ids).

import type { Chord, ChordType, Note } from '../model';
import { PPQ, newId } from '../model';
import { CHORD_INTERVALS, chordPitchClasses, mod12 } from './chords';
import { chordRoles } from './transpose';

function note(pitch: number, start: number, length: number, velocity: number): Note {
  return { id: newId('n'), pitch, start: Math.round(start), length: Math.max(1, Math.round(length)), velocity: clampVelocity(velocity) };
}

function clampVelocity(v: number): number {
  return Math.min(127, Math.max(1, Math.round(v)));
}

// ---------------------------------------------------------------- snare build-up

export interface BuildUpOptions {
  bars: number;
  beatsPerBar?: number;
  /** What one beat is (4: a quarter note). */
  beatUnit?: number;
  /** The drum key (38, acoustic snare, by default) and the melodic variant's first pitch. */
  pitch?: number;
  /** The melodic variant climbs a semitone each beat. */
  rising?: boolean;
  startVelocity?: number;
  endVelocity?: number;
}

export interface BuildUpStage {
  start: number;
  end: number;
  /** Notes to a whole note: 4 = quarters, 8 = eighths, 16, 32. */
  division: 4 | 8 | 16 | 32;
  count: number;
}

export interface BuildUp {
  /** For a drum kit: every hit on the same key, velocity rising. */
  notes: Note[];
  /** For a melodic "build-up snare" sound: the same hits, pitch rising a semitone each beat (when `rising`). */
  melodic: Note[];
  /** How the hits get denser: four equal stages of quarters, eighths, 16ths and 32nds. */
  plan: BuildUpStage[];
}

/**
 * A line of snares that gets faster and louder: the length (`bars`) is split
 * into four equal stages of quarters, eighths, 16ths and 32nds, velocity
 * rising from `startVelocity` to `endVelocity` across all hits.
 */
export function snareBuildUp(opts: BuildUpOptions): BuildUp {
  const beatsPerBar = opts.beatsPerBar ?? 4;
  const beatUnit = opts.beatUnit ?? 4;
  const pitch = opts.pitch ?? 38;
  const rising = opts.rising ?? true;
  const v0 = opts.startVelocity ?? 60;
  const v1 = opts.endVelocity ?? 127;
  const beatTicks = (PPQ * 4) / beatUnit;
  const total = Math.max(0, opts.bars) * beatsPerBar * beatTicks;
  const divisions = [4, 8, 16, 32] as const;
  const plan: BuildUpStage[] = [];
  const hits: { start: number; step: number }[] = [];
  divisions.forEach((division, g) => {
    const start = Math.round((g * total) / 4);
    const end = Math.round(((g + 1) * total) / 4);
    const step = (PPQ * 4) / division;
    const count = end > start ? Math.max(1, Math.round((end - start) / step)) : 0;
    plan.push({ start, end, division, count });
    for (let i = 0; i < count; i++) hits.push({ start: start + i * step, step });
  });
  const vel = (i: number) => (hits.length <= 1 ? v1 : v0 + ((v1 - v0) * i) / (hits.length - 1));
  const notes = hits.map((h, i) => note(pitch, h.start, h.step * 0.9, vel(i)));
  const melodic = hits.map((h, i) => note(pitch + (rising ? Math.floor(h.start / beatTicks) : 0), h.start, h.step * 0.9, vel(i)));
  return { notes, melodic, plan };
}

// ---------------------------------------------------------------- strum

/**
 * A guitar strum as regular notes: one note per string, each `speed` ticks
 * after the last (low to high for a down strum, high to low for up), all
 * ending together at `start + length` so they sustain like a strummed chord.
 */
export function strum(pitches: number[], start: number, direction: 'down' | 'up', speed: number, velocity: number, length: number): Note[] {
  const sorted = [...new Set(pitches)].sort((a, b) => a - b);
  if (direction === 'up') sorted.reverse();
  const end = start + length;
  return sorted.map((p, i) => {
    const s = start + i * speed;
    return note(p, s, Math.max(1, end - s), velocity);
  });
}

// ---------------------------------------------------------------- guitar voicings

/** Open-string pitches, low E to high E (standard tuning E2 A2 D3 G3 B3 E4). */
export const GUITAR_TUNING = [40, 45, 50, 55, 59, 64] as const;

/** Frets per string, low E first; null is a muted string. */
export type Frets = (number | null)[];

export interface GuitarVoicing {
  frets: Frets;
  /** The sounding MIDI pitches, low to high. */
  pitches: number[];
}

const x = null;

// The standard open chords, by root and type.
const OPEN_SHAPES: Record<string, Frets> = {
  '0:maj': [x, 3, 2, 0, 1, 0],
  '2:maj': [x, x, 0, 2, 3, 2],
  '4:maj': [0, 2, 2, 1, 0, 0],
  '7:maj': [3, 2, 0, 0, 0, 3],
  '9:maj': [x, 0, 2, 2, 2, 0],
  '2:min': [x, x, 0, 2, 3, 1],
  '4:min': [0, 2, 2, 0, 0, 0],
  '9:min': [x, 0, 2, 2, 1, 0],
  '0:7': [x, 3, 2, 3, 1, 0],
  '2:7': [x, x, 0, 2, 1, 2],
  '4:7': [0, 2, 0, 1, 0, 0],
  '7:7': [3, 2, 0, 0, 0, 1],
  '9:7': [x, 0, 2, 0, 2, 0],
  '11:7': [x, 2, 1, 2, 0, 2],
  '2:min7': [x, x, 0, 2, 1, 1],
  '4:min7': [0, 2, 0, 0, 0, 0],
  '9:min7': [x, 0, 2, 0, 1, 0],
  '0:maj7': [x, 3, 2, 0, 0, 0],
  '2:maj7': [x, x, 0, 2, 2, 2],
  '5:maj7': [x, x, 3, 2, 1, 0],
  '7:maj7': [3, 2, 0, 0, 0, 2],
  '9:maj7': [x, 0, 2, 1, 2, 0],
  '2:sus4': [x, x, 0, 2, 3, 3],
  '4:sus4': [0, 2, 2, 2, 0, 0],
  '9:sus4': [x, 0, 2, 2, 3, 0],
  '2:sus2': [x, x, 0, 2, 3, 0],
  '9:sus2': [x, 0, 2, 2, 0, 0],
  '0:add9': [x, 3, 2, 0, 3, 0],
  '4:1+5': [0, 2, 2, x, x, x],
  '9:1+5': [x, 0, 2, 2, x, x],
};

// Movable barre shapes, as frets above the barre (the root's fret on the low E
// string for E shapes, on the A string for A shapes).
const E_SHAPES: Partial<Record<ChordType, Frets>> = {
  maj: [0, 2, 2, 1, 0, 0],
  min: [0, 2, 2, 0, 0, 0],
  '7': [0, 2, 0, 1, 0, 0],
  min7: [0, 2, 0, 0, 0, 0],
  maj7: [0, x, 1, 1, 0, x],
  sus4: [0, 2, 2, 2, 0, 0],
  '7sus4': [0, 2, 0, 2, 0, 0],
  min6: [0, 2, 2, 0, 2, 0],
  '1+5': [0, 2, 2, x, x, x],
  '1+8': [0, x, 2, x, x, x],
};
const A_SHAPES: Partial<Record<ChordType, Frets>> = {
  maj: [x, 0, 2, 2, 2, 0],
  min: [x, 0, 2, 2, 1, 0],
  '7': [x, 0, 2, 0, 2, 0],
  min7: [x, 0, 2, 0, 1, 0],
  maj7: [x, 0, 2, 1, 2, 0],
  sus4: [x, 0, 2, 2, 3, 0],
  sus2: [x, 0, 2, 2, 0, 0],
  '7sus4': [x, 0, 2, 0, 3, 0],
  maj6: [x, 0, 2, 2, 2, 2],
  min6: [x, 0, 2, 2, 1, 2],
  min7b5: [x, 0, 1, 0, 1, x],
  dim: [x, 0, 1, 2, 1, x],
  dim7: [x, 0, 1, 2, 1, 2],
  aug: [x, 0, 3, 2, 2, 1],
  '7(9)': [x, 0, -1, 0, 0, 0],
  'min7(9)': [x, 0, -2, 0, 0, x],
  'maj7(9)': [x, 0, -1, 1, 0, x],
  '7(13)': [x, 0, -1, 0, 2, 2],
  '7(b9)': [x, 0, -1, 0, -1, x],
  '7(#9)': [x, 0, -1, 0, 1, x],
  '1+5': [x, 0, 2, 2, x, x],
  '1+8': [x, 0, x, 2, x, x],
};

function pitchesOf(frets: Frets): number[] {
  const out: number[] = [];
  frets.forEach((f, s) => {
    if (f !== null) out.push((GUITAR_TUNING[s] as number) + f);
  });
  return out.sort((a, b) => a - b);
}

/** A barre shape moved to `rootFret` (up an octave if part of it would fall below the nut). */
function placeShape(shape: Frets, rootFret: number): Frets {
  const lowest = Math.min(...shape.filter((f): f is number => f !== null));
  const base = rootFret + lowest < 0 ? rootFret + 12 : rootFret;
  return shape.map((f) => (f === null ? null : f + base));
}

/** The lowest fretted (not open) fret of a shape, or 0 for an all-open chord: where the hand is. */
function handPosition(frets: Frets): number {
  const fretted = frets.filter((f): f is number => f !== null && f > 0);
  return fretted.length ? Math.min(...fretted) : 0;
}

/** Any playable voicing of `chord`, found by trying every fret within a four-fret hand span. */
function searchVoicing(chord: Chord, position?: number): Frets | null {
  const tones = new Set(chordPitchClasses(chord));
  const roles = chordRoles(chord.type);
  // Everything but the 5th must sound (the 5th is the usual note to leave out).
  const required = new Set<number>();
  for (const i of CHORD_INTERVALS[chord.type]) if (i !== roles.fifth || roles.third === undefined) required.add(mod12(chord.root + i));
  const bassPc = mod12(chord.root);
  let best: Frets | null = null;
  let bestScore = -Infinity;
  for (let base = 0; base <= 12; base++) {
    const options: Frets[] = GUITAR_TUNING.map((open) => {
      const opts: Frets = [null];
      if (base <= 3 && tones.has(mod12(open))) opts.push(0);
      for (let f = Math.max(1, base); f <= base + 3; f++) if (tones.has(mod12(open + f))) opts.push(f);
      return opts;
    });
    const pick: Frets = [];
    const walk = (s: number) => {
      if (s === 6) {
        const played = pick.map((f, i) => (f === null ? -1 : i)).filter((i) => i >= 0);
        if (played.length < Math.min(3, tones.size + 1)) return;
        const first = played[0] as number;
        const last = played[played.length - 1] as number;
        if (last - first + 1 !== played.length) return;
        const pitches = pitchesOf(pick);
        if (mod12(pitches[0] as number) !== bassPc) return;
        const pcs = new Set(pitches.map(mod12));
        for (const r of required) if (!pcs.has(r)) return;
        const allTones = [...tones].every((t) => pcs.has(t));
        const score = played.length * 10 + (allTones ? 5 : 0) - base * 0.5 - (position !== undefined ? Math.abs(handPosition(pick) - position) * 3 : 0);
        if (score > bestScore) {
          bestScore = score;
          best = [...pick];
        }
        return;
      }
      for (const f of options[s] as Frets) {
        pick[s] = f;
        walk(s + 1);
      }
      pick.length = s;
    };
    walk(0);
  }
  return best;
}

/** Puts a slash chord's bass on the low E or A string when the hand can reach it; otherwise leaves the shape alone. */
function addBass(frets: Frets, bassPc: number): Frets {
  for (const s of [0, 1]) {
    const open = GUITAR_TUNING[s] as number;
    const f0 = mod12(bassPc - open);
    for (const f of [f0, f0 + 12]) {
      const shape = frets.map((v, i) => (i < s ? null : i === s ? f : v));
      const others = shape.filter((v, i): v is number => i > s && v !== null);
      if (others.length < 2) continue;
      const fretted = [f, ...others].filter((v) => v > 0);
      if (fretted.length && Math.max(...fretted) - Math.min(...fretted) > 3) continue;
      const bassPitch = open + f;
      // The bass must be the lowest note sounding.
      const sounding = shape.map((v, i) => (v === null ? null : (GUITAR_TUNING[i] as number) + v));
      if (sounding.some((p, i) => i > s && p !== null && p <= bassPitch)) continue;
      return shape;
    }
  }
  return frets;
}

/**
 * A playable six-string voicing of `chord` in standard tuning: the usual open
 * chord where there is one, else the E-shape or A-shape barre chord with the
 * lower barre, else any playable shape. With `position` (a fret), the voicing
 * whose hand position is nearest that fret is chosen instead. A slash chord
 * puts its bass note on the low E or A string when reachable (C/E, G/B).
 */
export function guitarVoicing(chord: Chord, position?: number): GuitarVoicing {
  const root = mod12(chord.root);
  const candidates: Frets[] = [];
  const open = OPEN_SHAPES[`${root}:${chord.type}`];
  if (open) candidates.push(open);
  const e = E_SHAPES[chord.type];
  const a = A_SHAPES[chord.type];
  const barres: Frets[] = [];
  if (e) barres.push(placeShape(e, mod12(root - 4)));
  if (a) barres.push(placeShape(a, mod12(root - 9)));
  barres.sort((p, q) => handPosition(p) - handPosition(q));
  candidates.push(...barres);
  if (position !== undefined && barres.length) {
    // Also the same shapes an octave up, so any position can be reached.
    for (const b of barres) if (b.every((f) => f === null || f + 12 <= 17)) candidates.push(b.map((f) => (f === null ? null : f + 12)));
  }
  let frets: Frets | null = null;
  if (position === undefined) frets = candidates[0] ?? null;
  else {
    let bestDist = Infinity;
    for (const c of candidates) {
      const d = Math.abs(handPosition(c) - position);
      if (d < bestDist) {
        bestDist = d;
        frets = c;
      }
    }
  }
  frets ??= searchVoicing({ root, type: chord.type }, position);
  frets ??= [null, null, null, null, null, null];
  if (chord.bass !== undefined && mod12(chord.bass) !== root) frets = addBass(frets, mod12(chord.bass));
  return { frets: [...frets], pitches: pitchesOf(frets) };
}

// ---------------------------------------------------------------- auto pad

/** The pad's voicing is kept around this pitch (D4). */
const PAD_CENTER = 62;
const PAD_LOW = 53;

/**
 * The soft pad added under slow styles: the chord's tones (at most four: the
 * 5th goes first, then the 9th when an 11th or 13th is there) in close
 * position, the inversion whose middle sits nearest D4, all held for
 * `length`. A 1+8 chord gives the root in two octaves; 1+5 gives root, 5th
 * and the root above.
 */
export function autoPad(chord: Chord, start: number, length: number, velocity: number): Note[] {
  let tones = [...new Set(CHORD_INTERVALS[chord.type].map(mod12))];
  if (chord.type === '1+8') tones = [0, 12];
  else if (chord.type === '1+5') tones = [0, 7, 12];
  else {
    if (tones.length > 4) {
      const roles = chordRoles(chord.type);
      if (roles.fifth === 7 && roles.third !== undefined) tones = tones.filter((t) => t !== 7);
    }
    if (tones.length > 4) tones = tones.filter((t) => t !== 2);
    tones = tones.slice(0, 4);
  }
  if (chord.type === '1+8' || chord.type === '1+5') {
    const base = PAD_LOW + mod12(chord.root - PAD_LOW);
    return tones.map((t) => note(base + t, start, length, velocity));
  }
  const sorted = [...tones].sort((p, q) => p - q);
  let best: number[] = [];
  let bestDist = Infinity;
  for (let r = 0; r < sorted.length; r++) {
    const order = [...sorted.slice(r), ...sorted.slice(0, r)];
    const first = PAD_LOW + mod12(chord.root + (order[0] as number) - PAD_LOW);
    const voicing = [first];
    for (const t of order.slice(1)) {
      const prev = voicing[voicing.length - 1] as number;
      voicing.push(prev + 1 + mod12(chord.root + t - prev - 1));
    }
    const mid = ((voicing[0] as number) + (voicing[voicing.length - 1] as number)) / 2;
    const dist = Math.abs(mid - PAD_CENTER);
    if (dist < bestDist) {
      bestDist = dist;
      best = voicing;
    }
  }
  return best.map((p) => note(p, start, length, velocity));
}

// ---------------------------------------------------------------- starter beats

/** General MIDI drum keys used by the starter beats. */
export const GM_DRUMS = {
  kick: 36,
  snare: 38,
  clap: 39,
  closedHat: 42,
  pedalHat: 44,
  openHat: 46,
  crash: 49,
  ride: 51,
  tambourine: 54,
  rimshot: 37,
} as const;

export interface BeatPattern {
  id: string;
  name: string;
  /** A tempo the beat suits. */
  tempo: number;
  beatsPerBar: number;
  beatUnit: number;
  bars: number;
  /** Swing that suits it (for quantize), 0–1. */
  swing: number;
  notes: Note[];
}

/**
 * One drum line: its key and one step string per bar. Each string divides the
 * bar evenly by its length (16 characters = 16ths in 4/4, 24 = 16th triplets,
 * 32 = 32nds). X = accent (115), x = normal (90), o = ghost (50), . = rest.
 */
interface Row {
  key: number;
  bars: string[];
}

interface BeatDef {
  id: string;
  name: string;
  tempo: number;
  beatsPerBar: number;
  beatUnit: number;
  swing: number;
  rows: Row[];
}

const k = GM_DRUMS;
const BEATS: BeatDef[] = [
  {
    id: 'house',
    name: 'House (four on the floor)',
    tempo: 124,
    beatsPerBar: 4,
    beatUnit: 4,
    swing: 0,
    rows: [
      { key: k.kick, bars: ['X...X...X...X...'] },
      { key: k.clap, bars: ['....X.......X...'] },
      { key: k.openHat, bars: ['..x...x...x...x.'] },
      { key: k.closedHat, bars: ['.o.o.o.o.o.o.o.o'] },
    ],
  },
  {
    id: 'trap',
    name: 'Trap (hat rolls)',
    tempo: 140,
    beatsPerBar: 4,
    beatUnit: 4,
    swing: 0,
    rows: [
      { key: k.kick, bars: ['X......x..X.....', 'X.....x...X..x..'] },
      { key: k.clap, bars: ['........X.......', '........X.......'] },
      { key: k.closedHat, bars: ['x.x.x.x.x.x.x.x.', 'x.x.....x.x.....'] },
      // Bar 2: a 16th-triplet roll on beat 2 and a 32nd roll on beat 4.
      { key: k.closedHat, bars: ['........................', '......oxoxox............'] },
      { key: k.closedHat, bars: ['................................', '........................oxoxXxXx'] },
      { key: k.openHat, bars: ['..............x.', '................'] },
    ],
  },
  {
    id: 'pop',
    name: 'Pop',
    tempo: 110,
    beatsPerBar: 4,
    beatUnit: 4,
    swing: 0,
    rows: [
      { key: k.kick, bars: ['X......xX.x.....'] },
      { key: k.snare, bars: ['....X.......X...'] },
      { key: k.closedHat, bars: ['x.x.x.x.x.x.x.x.'] },
    ],
  },
  {
    id: 'reggaeton',
    name: 'Reggaeton (dembow)',
    tempo: 95,
    beatsPerBar: 4,
    beatUnit: 4,
    swing: 0,
    rows: [
      { key: k.kick, bars: ['X...X...X...X...'] },
      { key: k.snare, bars: ['...x..x....x..x.'] },
      { key: k.closedHat, bars: ['x.x.x.x.x.x.x.x.'] },
    ],
  },
  {
    id: 'boom-bap',
    name: 'Hip hop (boom bap)',
    tempo: 90,
    beatsPerBar: 4,
    beatUnit: 4,
    swing: 0.5,
    rows: [
      { key: k.kick, bars: ['X.....x...X..x..'] },
      { key: k.snare, bars: ['....X.......X..o'] },
      { key: k.closedHat, bars: ['x.x.x.x.x.x.x.x.'] },
    ],
  },
  {
    id: 'dnb',
    name: 'Drum & bass',
    tempo: 174,
    beatsPerBar: 4,
    beatUnit: 4,
    swing: 0,
    rows: [
      { key: k.kick, bars: ['X.........X.....', 'X.........x..x..'] },
      { key: k.snare, bars: ['....X.......X...', '....X..o....X..o'] },
      { key: k.ride, bars: ['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.x.'] },
    ],
  },
  {
    id: 'hora',
    name: 'Hora (wedding dance)',
    tempo: 140,
    beatsPerBar: 4,
    beatUnit: 4,
    swing: 0,
    rows: [
      // The 3 + 3 + 2 feel: kicks on 1, the "and" of 2 and 4.
      { key: k.kick, bars: ['X.....X.....X...'] },
      { key: k.snare, bars: ['....X..o....X..x'] },
      { key: k.tambourine, bars: ['x.x.x.x.x.x.x.x.'] },
    ],
  },
  {
    id: 'six-eight',
    name: '6/8',
    tempo: 70,
    beatsPerBar: 6,
    beatUnit: 8,
    swing: 0,
    rows: [
      { key: k.kick, bars: ['X.......x...'] },
      { key: k.snare, bars: ['......X.....'] },
      { key: k.closedHat, bars: ['x.x.x.x.x.x.'] },
    ],
  },
  {
    id: 'waltz',
    name: 'Waltz (3/4)',
    tempo: 150,
    beatsPerBar: 3,
    beatUnit: 4,
    swing: 0,
    rows: [
      { key: k.kick, bars: ['X.....'] },
      { key: k.snare, bars: ['..o.o.'] },
      { key: k.pedalHat, bars: ['..x.x.'] },
    ],
  },
];

const STEP_VELOCITY: Record<string, number> = { X: 115, x: 90, o: 50 };
/** How long each drum hit is written (drum sounds play out whatever the length). */
const DRUM_LENGTH = PPQ / 8;

function buildBeat(def: BeatDef): BeatPattern {
  const barTicks = (def.beatsPerBar * PPQ * 4) / def.beatUnit;
  const bars = Math.max(...def.rows.map((r) => r.bars.length));
  const notes: Note[] = [];
  for (const row of def.rows) {
    row.bars.forEach((steps, bar) => {
      const step = barTicks / steps.length;
      [...steps].forEach((c, i) => {
        const v = STEP_VELOCITY[c];
        if (v !== undefined) notes.push(note(row.key, bar * barTicks + i * step, Math.min(DRUM_LENGTH, step), v));
      });
    });
  }
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  return { id: def.id, name: def.name, tempo: def.tempo, beatsPerBar: def.beatsPerBar, beatUnit: def.beatUnit, bars, swing: def.swing, notes };
}

/** The starter drum beats (house, trap, pop, reggaeton, boom bap, drum & bass, hora, 6/8, waltz), with fresh note ids each call. */
export function basicBeats(): BeatPattern[] {
  return BEATS.map(buildBeat);
}

/** One starter beat by id, or null. */
export function basicBeat(id: string): BeatPattern | null {
  const def = BEATS.find((b) => b.id === id);
  return def ? buildBeat(def) : null;
}
