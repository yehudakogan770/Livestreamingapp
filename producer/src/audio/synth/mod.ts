// Lumora Synth's modulation matrix, the math: what each source puts out, what
// each target is and how far a route's amount moves it. play.ts wires the
// routes into the browser's nodes with these numbers; the Sound Designer
// draws its rings and its LFO shapes with them; the tests check them.
//
// A route's amount is -1..1 of the target knob's whole range: amount 0.5 on
// Cutoff (20 Hz-20 kHz, about 10 octaves) with a source at full moves the
// cutoff 5 octaves; on Transpose (-24..+24) it moves the pitch 24 semitones.
// Knobs shown on a log scale move by octaves (in cents on the node), the rest
// in their own units. Sources are unipolar (0..1: envelopes, velocity, mod
// wheel, aftertouch, macros) or bipolar (-1..1: LFOs, key, pitch bend,
// random).

import { rng } from '../voice';
import { MOD_SOURCES, type Lfo, type ModRoute, type ModSource, type Patch } from './patch';

export interface SourceInfo {
  label: string;
  short: string;
  bipolar: boolean;
  /** Changes while a note plays (an envelope, LFO or control) rather than fixed when it starts. */
  moving: boolean;
}

export const SOURCE_INFO: Record<ModSource, SourceInfo> = {
  env1: { label: 'Envelope 1 (amp)', short: 'Env 1', bipolar: false, moving: true },
  env2: { label: 'Envelope 2 (filter)', short: 'Env 2', bipolar: false, moving: true },
  env3: { label: 'Envelope 3', short: 'Env 3', bipolar: false, moving: true },
  lfo1: { label: 'LFO 1', short: 'LFO 1', bipolar: true, moving: true },
  lfo2: { label: 'LFO 2', short: 'LFO 2', bipolar: true, moving: true },
  lfo3: { label: 'LFO 3', short: 'LFO 3', bipolar: true, moving: true },
  velocity: { label: 'Velocity', short: 'Velocity', bipolar: false, moving: false },
  key: { label: 'Key tracking', short: 'Key', bipolar: true, moving: false },
  modwheel: { label: 'Mod wheel', short: 'Mod wheel', bipolar: false, moving: true },
  aftertouch: { label: 'Aftertouch', short: 'Aftertouch', bipolar: false, moving: true },
  bend: { label: 'Pitch bend', short: 'Bend', bipolar: true, moving: true },
  random: { label: 'Random (per note)', short: 'Random', bipolar: true, moving: false },
  macro1: { label: 'Macro 1', short: 'Macro 1', bipolar: false, moving: true },
  macro2: { label: 'Macro 2', short: 'Macro 2', bipolar: false, moving: true },
  macro3: { label: 'Macro 3', short: 'Macro 3', bipolar: false, moving: true },
  macro4: { label: 'Macro 4', short: 'Macro 4', bipolar: false, moving: true },
};

export const isModSource = (x: unknown): x is ModSource => typeof x === 'string' && (MOD_SOURCES as readonly string[]).includes(x);

/** How a target moves on the node: by cents (log knobs and pitch), or in the knob's own units. */
export type TargetKind = 'cents' | 'linear';

export interface TargetInfo {
  key: string;
  label: string;
  /** The SYNTH_PARAMS path of its knob (`osc[].level`). */
  param: string;
  kind: TargetKind;
  /** How far amount 1 moves it, in cents or in the knob's units. */
  range: number;
}

const OCT = (lo: number, hi: number) => Math.log2(hi / lo) * 1200;

/** The targets of every oscillator `i` and of the rest of the voice. */
const OSC_TARGETS: [string, string, string, TargetKind, number][] = [
  ['semi', 'Transpose', 'osc[].semi', 'cents', 48 * 100],
  ['cents', 'Fine', 'osc[].cents', 'cents', 200],
  ['level', 'Level', 'osc[].level', 'linear', 1],
  ['detune', 'Unison detune', 'osc[].detune', 'linear', 200],
  ['pos', 'Wavetable position', 'osc[].pos', 'linear', 1],
  ['fm.index', 'FM amount', 'osc[].fm.index', 'linear', 12],
  ['warpAmt', 'Warp FM', 'osc[].warpAmt', 'linear', 1],
  ['pan', 'Pan', 'osc[].pan', 'linear', 2],
];

const VOICE_TARGETS: TargetInfo[] = [
  { key: 'filter.cutoff', label: 'Cutoff', param: 'filter.cutoff', kind: 'cents', range: OCT(20, 20000) },
  { key: 'filter.res', label: 'Resonance', param: 'filter.res', kind: 'linear', range: 1 },
  { key: 'sub.level', label: 'Sub level', param: 'sub.level', kind: 'linear', range: 1 },
  { key: 'noise.level', label: 'Noise level', param: 'noise.level', kind: 'linear', range: 1 },
  { key: 'volume', label: 'Volume', param: 'volume', kind: 'linear', range: 1 },
  { key: 'pan', label: 'Pan', param: 'pan', kind: 'linear', range: 2 },
];

/** The granular engine's targets (when the patch has one). */
const GRAIN_TARGETS: TargetInfo[] = [
  { key: 'grain.position', label: 'Grain position', param: 'grain.position', kind: 'linear', range: 1 },
  { key: 'grain.scan', label: 'Grain scan', param: 'grain.scan', kind: 'linear', range: 4 },
  { key: 'grain.spray', label: 'Grain spray', param: 'grain.spray', kind: 'linear', range: 1 },
  { key: 'grain.size', label: 'Grain size', param: 'grain.size', kind: 'linear', range: 495 },
  { key: 'grain.density', label: 'Grain density', param: 'grain.density', kind: 'linear', range: 99 },
  { key: 'grain.semi', label: 'Grain pitch', param: 'grain.semi', kind: 'cents', range: 48 * 100 },
  { key: 'grain.pitchSpray', label: 'Grain pitch spray', param: 'grain.pitchSpray', kind: 'linear', range: 2400 },
  { key: 'grain.spread', label: 'Grain spread', param: 'grain.spread', kind: 'linear', range: 1 },
  { key: 'grain.reverse', label: 'Grain reverse', param: 'grain.reverse', kind: 'linear', range: 1 },
  { key: 'grain.level', label: 'Grain level', param: 'grain.level', kind: 'linear', range: 1 },
];

/** Most oscillators and LFOs the matrix reaches. */
export const MOD_OSCS = 4;
export const MOD_LFOS = 3;

/** Information about target `key` (undefined: not a target). */
export function targetInfo(key: string): TargetInfo | undefined {
  const o = /^osc\.(\d)\.(.+)$/.exec(key);
  if (o) {
    const i = Number(o[1]);
    const t = OSC_TARGETS.find((x) => x[0] === o[2]);
    if (!t || i >= MOD_OSCS) return undefined;
    return { key, label: `Osc ${i + 1} ${t[1].toLowerCase()}`, param: t[2], kind: t[3], range: t[4] };
  }
  const l = /^lfo\.(\d)\.rate$/.exec(key);
  if (l) {
    const i = Number(l[1]);
    if (i >= MOD_LFOS) return undefined;
    return { key, label: `LFO ${i + 1} rate`, param: 'lfo[].rate', kind: 'cents', range: OCT(0.01, 40) };
  }
  return VOICE_TARGETS.find((t) => t.key === key) ?? GRAIN_TARGETS.find((t) => t.key === key);
}

/** Every target of `p` (its oscillators and LFOs), for the matrix's lists. */
export function modTargets(p: Patch): TargetInfo[] {
  const out: TargetInfo[] = [];
  p.osc.slice(0, MOD_OSCS).forEach((o, i) => {
    for (const [k] of OSC_TARGETS) {
      if (k === 'pos' && !o.table) continue;
      if (k === 'fm.index' && !o.fm) continue;
      if (k === 'warpAmt' && o.warp !== 'fm') continue;
      out.push(targetInfo(`osc.${i}.${k}`)!);
    }
  });
  if (p.grain) out.push(...GRAIN_TARGETS);
  out.push(...VOICE_TARGETS);
  p.lfo.slice(0, MOD_LFOS).forEach((_l, i) => out.push(targetInfo(`lfo.${i}.rate`)!));
  return out;
}

/** The routes that are on and reach `target`. */
export function routesTo(p: Patch, target: string): ModRoute[] {
  return (p.mod ?? []).filter((r) => !r.off && r.target === target && r.amount !== 0);
}

/** How far a route moves its target with its source at `value` (cents or knob units). */
export function routeDelta(r: ModRoute, value: number): number {
  const t = targetInfo(r.target);
  return t ? r.amount * t.range * value : 0;
}

/** The fixed sources' values for one note (velocity 0-1, key around middle C, a random value). */
export interface NoteValues {
  velocity: number;
  pitch: number;
  random: number;
}

/** The value of a source that is fixed for the note (undefined for a moving source). */
export function fixedValue(s: ModSource, n: NoteValues): number | undefined {
  switch (s) {
    case 'velocity':
      return n.velocity;
    case 'key':
      return Math.max(-1, Math.min(1, (n.pitch - 60) / 60));
    case 'random':
      return n.random;
    default:
      return undefined;
  }
}

/** The part of `target`'s modulation fixed when the note starts (velocity, key, random), in cents or knob units. */
export function fixedDelta(p: Patch, target: string, n: NoteValues): number {
  let d = 0;
  for (const r of routesTo(p, target)) {
    const v = fixedValue(r.source, n);
    if (v !== undefined) d += routeDelta(r, v);
  }
  return d;
}

/** The routes to `target` with a moving source. */
export function movingRoutes(p: Patch, target: string): ModRoute[] {
  return routesTo(p, target).filter((r) => SOURCE_INFO[r.source].moving);
}

/** True when anything moves `target` while a note plays. */
export function moves(p: Patch, target: string): boolean {
  return movingRoutes(p, target).length > 0;
}

let randomNote = rng(0x5eed);
/** A random value -1..1 for a new note (the same series every time the app starts, so renders repeat). */
export function noteRandom(): number {
  return randomNote() * 2 - 1;
}

/** Start the per-note random values again (a render starts from the same point each time). */
export function resetNoteRandom() {
  randomNote = rng(0x5eed);
}

/** For the knob rings: the widest a knob moves either way, as a share of its range (-1..1 summed). */
export function ringAmount(p: Patch, target: string): { up: number; down: number } {
  let up = 0;
  let down = 0;
  for (const r of routesTo(p, target)) {
    const bi = SOURCE_INFO[r.source].bipolar;
    if (r.amount > 0) {
      up += r.amount;
      if (bi) down += r.amount;
    } else {
      down -= r.amount;
      if (bi) up -= r.amount;
    }
  }
  return { up: Math.min(1, up), down: Math.min(1, down) };
}

// ---- LFO shapes ----------------------------------------------------------------------

/** The plain shapes the browser's oscillators play. */
export const NATIVE_SHAPES = ['sine', 'triangle', 'square', 'saw'] as const;
export const isNativeShape = (l: Lfo) => (NATIVE_SHAPES as readonly string[]).includes(l.shape) && !l.free;

/** Steps in a random (sample and hold) LFO's cycle; its rate is steps a second. */
export const RANDOM_STEPS = 32;

/** The default drawn shape (a rise and a fall), for a new custom LFO. */
export const DEFAULT_POINTS = [-1, -0.5, 0, 0.5, 1, 0.5, 0, -0.5];

/** The value (-1..1) of LFO `l` at `phase` cycles (random: steps a cycle of RANDOM_STEPS, seeded by `seed`). */
export function lfoShape(l: Pick<Lfo, 'shape' | 'points' | 'steps'>, phase: number, seed = 1): number {
  const p = phase - Math.floor(phase);
  switch (l.shape) {
    case 'sine':
      return Math.sin(2 * Math.PI * p);
    case 'triangle':
      return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
    case 'square':
      return p < 0.5 ? 1 : -1;
    case 'saw':
      return p < 0.5 ? 2 * p : 2 * p - 2;
    case 'ramp':
      return 1 - 2 * p;
    case 'random': {
      const step = Math.floor(p * RANDOM_STEPS);
      const r = rng((seed * 7919 + step * 104729) >>> 0);
      return r() * 2 - 1;
    }
    case 'custom': {
      const pts = l.points && l.points.length >= 2 ? l.points : DEFAULT_POINTS;
      const n = pts.length;
      const x = p * n;
      const i = Math.floor(x) % n;
      if (l.steps) return pts[i]!;
      const a = pts[i]!;
      const b = pts[(i + 1) % n]!;
      return a + (b - a) * (x - Math.floor(x));
    }
  }
}

/** One cycle of `l` at `n` points (an LFO's buffer, and its picture). */
export function lfoCycle(l: Pick<Lfo, 'shape' | 'points' | 'steps'>, n: number, seed = 1): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = lfoShape(l, i / n, seed);
  return out;
}

/** Cycles of the LFO's buffer per second at its rate (random: RANDOM_STEPS steps a cycle, the rate in steps a second). */
export function lfoCyclesPerSecond(l: Lfo, rate: number): number {
  return l.shape === 'random' ? rate / RANDOM_STEPS : rate;
}
