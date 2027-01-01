// The mixer's effects as data: defaults, ranges, repair (files and storage
// never trust what they read), presets, and the math the sound engine and the
// Mixer page share (the sidechain duck's envelope, the delay's timing, the EQ's
// curve, the browser compressor's own makeup gain). The Web Audio nodes are
// in audio/channelFx.ts.
//
// Every effect is optional data on a track (Track.fx) or the style
// (Style.mixer): a style without them plays exactly as before, and a style
// saved for the keyboard (.sty) leaves them out (Yamaha styles can't hold them).

import { repairShaper } from './shaper/settings';
import type {
  CompFx,
  DelayBusFx,
  DelayTime,
  DriveFx,
  DuckCurve,
  DuckFx,
  DuckSync,
  EqFx,
  MasterFx,
  MixerFx,
  MultibandFx,
  OneKnob,
  TrackFx,
  TransientFx,
  VocoderFx,
} from '../model';
import { ONE_KNOBS } from '../model';
import { DEFAULT_MULTIBAND, DEFAULT_TRANSIENT, multibandSettings, transientSettings } from './dynamics/settings';
import { repairMastering } from './mastering/mastering';
import { DEFAULT_VOCODER, vocoderSettings, vocoderSource } from './vocoder/settings';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ---- Defaults and ranges ---------------------------------------------------------------

/** A flat EQ (on, changing nothing). */
export const FLAT_EQ: EqFx = {
  on: true,
  lowCut: 20,
  highCut: 20000,
  lowGain: 0,
  lowFreq: 100,
  midGain: 0,
  midFreq: 1000,
  midQ: 1,
  highGain: 0,
  highFreq: 8000,
};
export const DEFAULT_COMP: CompFx = { on: true, threshold: -18, ratio: 4, attack: 10, release: 150, makeup: 0 };
export const DEFAULT_DRIVE: DriveFx = { on: true, amount: 0.3, mix: 1 };
/** The classic pump: down on each kick, back up just in time for the next beat. */
export const DEFAULT_DUCK: DuckFx = { on: true, source: 'kick', amount: 0.8, attack: 4, hold: 20, release: 220, curve: 'smooth', sync: '1/4' };
export const DEFAULT_DELAY_BUS: DelayBusFx = { time: '1/8d', feedback: 0.35, lowCut: 250, highCut: 6000, pingPong: true };
/** The glue compressor: slow attack and a low ratio, so it holds the mix together without squashing it. */
export const DEFAULT_GLUE: CompFx = { on: true, threshold: -12, ratio: 2, attack: 30, release: 250, makeup: 0 };

/** Each number's range (what repair clamps to and the Mixer's knobs cover). */
export const RANGES = {
  lowCut: [20, 1000],
  highCut: [1000, 20000],
  lowFreq: [30, 600],
  midFreq: [150, 10000],
  midQ: [0.3, 8],
  highFreq: [1500, 16000],
  gain: [-15, 15],
  threshold: [-60, 0],
  ratio: [1, 20],
  attack: [0.1, 200],
  release: [10, 2000],
  makeup: [-12, 24],
  duckAttack: [0, 50],
  duckHold: [0, 450],
  duckRelease: [10, 1500],
  feedback: [0, 0.85],
  delayLowCut: [20, 2000],
  delayHighCut: [1000, 20000],
} as const;

export const DELAY_TIMES: readonly DelayTime[] = ['1/4', '1/8d', '1/8', '1/16'];
export const DELAY_TIME_NAMES: Record<DelayTime, string> = { '1/4': '1/4', '1/8d': '1/8 dotted', '1/8': '1/8', '1/16': '1/16' };
/** Each delay time in quarter-note beats. */
export const DELAY_BEATS: Record<DelayTime, number> = { '1/4': 1, '1/8d': 0.75, '1/8': 0.5, '1/16': 0.25 };

export const DUCK_CURVES: readonly DuckCurve[] = ['smooth', 'linear', 'swell', 'snap'];
export const DUCK_CURVE_NAMES: Record<DuckCurve, string> = { smooth: 'Smooth', linear: 'Linear', swell: 'Swell', snap: 'Snap' };
export const DUCK_SYNCS: readonly DuckSync[] = ['off', '1/2', '1/4', '1/8'];
export const DUCK_SYNC_NAMES: Record<DuckSync, string> = { off: 'Free (ms)', '1/2': '1/2 note', '1/4': '1/4 note', '1/8': '1/8 note' };
/** Each synced duck's length in quarter-note beats. */
export const DUCK_SYNC_BEATS: Record<Exclude<DuckSync, 'off'>, number> = { '1/2': 2, '1/4': 1, '1/8': 0.5 };

/** The sidechain source that listens to the kick keys of every drum part. */
export const KICK_SOURCE = 'kick';
/** The kick keys of a drum kit (Yamaha's soft kick, Kick 2 and Kick). */
export const KICK_KEYS: ReadonlySet<number> = new Set([24, 35, 36]);

/** A track's EQ, compressor and so on with every value in place (the defaults, off, where it has none). */
export const eqOf = (x: EqFx | undefined): EqFx => x ?? { ...FLAT_EQ, on: false };
export const compOf = (x: CompFx | undefined, glue = false): CompFx => x ?? { ...(glue ? DEFAULT_GLUE : DEFAULT_COMP), on: false };
export const driveOf = (x: DriveFx | undefined): DriveFx => x ?? { ...DEFAULT_DRIVE, on: false };
export const duckOf = (x: DuckFx | undefined): DuckFx => x ?? { ...DEFAULT_DUCK, on: false };
export const delayBusOf = (m: MixerFx | undefined): DelayBusFx => m?.delay ?? DEFAULT_DELAY_BUS;
export const multibandOf = (x: MultibandFx | undefined): MultibandFx => x ?? { ...DEFAULT_MULTIBAND, on: false };
export const transientOf = (x: TransientFx | undefined): TransientFx => x ?? { ...DEFAULT_TRANSIENT, on: false };
export const vocoderOf = (x: VocoderFx | undefined): VocoderFx => x ?? { ...DEFAULT_VOCODER, on: false, source: '', heard: false };

/** True when an EQ changes anything (on, with a cut or a band not at 0 dB). */
export function eqActive(eq: EqFx | undefined): boolean {
  return !!eq?.on && (eq.lowCut > 20 || eq.highCut < 20000 || eq.lowGain !== 0 || eq.midGain !== 0 || eq.highGain !== 0);
}

/** True when any of a track's effects is in use (an insert on, or a delay send). */
export function fxActive(fx: TrackFx | undefined): boolean {
  return (
    !!fx &&
    (eqActive(fx.eq) ||
      !!fx.comp?.on ||
      !!fx.drive?.on ||
      !!fx.duck?.on ||
      !!fx.multiband?.on ||
      !!fx.transient?.on ||
      !!fx.vocoder?.on ||
      (fx.delay ?? 0) > 0 ||
      (!!fx.knobs && Object.values(fx.knobs).some((v) => (v ?? 0) >= 0.01)))
  );
}

// ---- Sidechain ducking -----------------------------------------------------------------

/** A duck's shape in seconds. */
export interface DuckShape {
  attack: number;
  hold: number;
  release: number;
  curve: DuckCurve;
}

/** Longest a duck lasts (attack, hold and release): a long song drawn in pieces settles for 2 s before each. */
export const DUCK_MAX = 2;
/** Shortest attack: a duck that drops in no time clicks. */
const MIN_ATTACK = 0.001;

/** A duck's shape at `tempo` (a synced duck fits the note value: it is all the way back up for the next beat). */
export function duckShape(d: Pick<DuckFx, 'attack' | 'hold' | 'release' | 'curve' | 'sync'>, tempo: number): DuckShape {
  const attack = clamp(d.attack / 1000, MIN_ATTACK, RANGES.duckAttack[1] / 1000);
  const hold = clamp(d.hold / 1000, 0, RANGES.duckHold[1] / 1000);
  let release = clamp(d.release / 1000, RANGES.duckRelease[0] / 1000, RANGES.duckRelease[1] / 1000);
  if (d.sync !== 'off') {
    const beats = DUCK_SYNC_BEATS[d.sync] ?? 1;
    const bpm = clamp(Number.isFinite(tempo) ? tempo : 120, 20, 400);
    release = clamp((beats * 60) / bpm - attack - hold, 0.01, RANGES.duckRelease[1] / 1000);
  }
  return { attack, hold, release, curve: d.curve };
}

/** Seconds from the kick to the end of the duck. */
export function duckLength(s: DuckShape): number {
  return s.attack + s.hold + s.release;
}

/** How far back up the sound is, `u` (0–1) of the way through the release. */
function recovery(curve: DuckCurve, u: number): number {
  switch (curve) {
    case 'linear':
      return u;
    case 'swell':
      // Stays down, then rises late: the strong breathing pump.
      return u ** 2.5;
    case 'snap':
      // Most of the way back at once, like a fast compressor letting go.
      return 1 - (1 - u) ** 3;
    default:
      // An S-curve: the classic pump.
      return (1 - Math.cos(Math.PI * u)) / 2;
  }
}

/** How deep one duck is (0: not at all, 1: all the way), `t` seconds after its kick. */
export function duckDepth(s: DuckShape, t: number): number {
  if (!(t >= 0)) return 0;
  if (t < s.attack) return Math.sin(((t / s.attack) * Math.PI) / 2);
  t -= s.attack;
  if (t < s.hold) return 1;
  t -= s.hold;
  if (t >= s.release) return 0;
  return 1 - recovery(s.curve, t / s.release);
}

/**
 * The ducked track's gain at time `t`, with kicks at `kicks` (seconds): one
 * duck per kick, overlapping ducks adding up but never past all the way
 * down. This is what the engine's nodes make (channelFx.ts: each kick plays
 * duckDepth as a buffer into a shaper that clamps at 1, then the amount).
 */
export function duckGain(s: DuckShape, amount: number, kicks: readonly number[], t: number): number {
  let sum = 0;
  for (const k of kicks) sum += duckDepth(s, t - k);
  return 1 - clamp(amount, 0, 1) * Math.min(1, sum);
}

/** One duck drawn at `rate` samples a second, from its kick to its end (the last sample is 0). */
export function duckSamples(s: DuckShape, rate: number): Float32Array {
  const n = Math.max(2, Math.ceil(duckLength(s) * rate) + 1);
  const out = new Float32Array(n);
  for (let i = 0; i < n - 1; i++) out[i] = duckDepth(s, i / rate);
  return out;
}

// ---- The delay -------------------------------------------------------------------------

/** Longest delay time (seconds). */
export const MAX_DELAY = 2;

/** Seconds between echoes for `time` at `tempo`. */
export function delaySeconds(time: DelayTime, tempo: number): number {
  const bpm = clamp(Number.isFinite(tempo) ? tempo : 120, 20, 400);
  return Math.min(MAX_DELAY, ((DELAY_BEATS[time] ?? 0.75) * 60) / bpm);
}

/** How long the echoes of a sound last after it (until about −60 dB). */
export function delayRing(bus: DelayBusFx, tempo: number): number {
  const t = delaySeconds(bus.time, tempo);
  const fb = clamp(bus.feedback, 0, RANGES.feedback[1]);
  const repeats = fb < 0.01 ? 1 : Math.ceil(Math.log(1e-3) / Math.log(fb)) + 1;
  return t * repeats;
}

// ---- The compressor --------------------------------------------------------------------

const db2lin = (db: number) => 10 ** (db / 20);
const lin2db = (x: number) => 20 * Math.log10(Math.max(x, 1e-30));

/**
 * The gain a browser's compressor adds by itself (its "makeup", worked out
 * from its threshold, knee and ratio, as the Web Audio spec and every
 * browser's DynamicsCompressor do: the full-scale gain of its curve, to the
 * power −0.6). The engine divides it out, so a compressor's Makeup is what it
 * says. Linear gain.
 */
export function compressorAutoMakeup(threshold: number, knee: number, ratio: number): number {
  const linearThreshold = db2lin(threshold);
  const kneeCurve = (x: number, k: number) => (x < linearThreshold ? x : linearThreshold + (1 - Math.exp(-k * (x - linearThreshold))) / k);
  const slopeAt = (x: number, k: number) => {
    if (x < linearThreshold) return 1;
    const x2 = x * 1.001;
    return (lin2db(kneeCurve(x2, k)) - lin2db(kneeCurve(x, k))) / (lin2db(x2) - lin2db(x));
  };
  const kneeThresholdDb = threshold + knee;
  const kneeThreshold = db2lin(kneeThresholdDb);
  // The knee's sharpness, so its slope at its end is 1 / ratio.
  let minK = 0.1;
  let maxK = 10000;
  let k = 5;
  for (let i = 0; i < 15; i++) {
    if (slopeAt(kneeThreshold, k) < 1 / ratio) maxK = k;
    else minK = k;
    k = Math.sqrt(minK * maxK);
  }
  const yKneeDb = lin2db(kneeCurve(kneeThreshold, k));
  const full = 1 < kneeThreshold ? kneeCurve(1, k) : db2lin(yKneeDb + (0 - kneeThresholdDb) / ratio);
  return (1 / full) ** 0.6;
}

/** The knee of the track and glue compressors (dB). */
export const COMP_KNEE = 6;
/** The look-ahead every browser's compressor delays its sound by (seconds); the engine lines the other tracks up with it. */
export const COMP_LATENCY = 0.006;

// ---- Drive -----------------------------------------------------------------------------

/** How hard the drive pushes into the curve (a gain) for amount 0–1: up to +30 dB. */
export function driveGain(amount: number): number {
  return db2lin(clamp(amount, 0, 1) * 30);
}

/** The drive's soft-clipping curve over input −1…1, and the gain after it that keeps the level about the same. */
export function driveCurve(amount: number, points = 2049): { curve: Float32Array<ArrayBuffer>; makeup: number } {
  const g = driveGain(amount);
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const x = (i / (points - 1)) * 2 - 1;
    curve[i] = Math.tanh(g * x);
  }
  // A sound at about −12 dBFS keeps its level, however hard the drive.
  const ref = 0.25;
  return { curve, makeup: ref / Math.tanh(g * ref) };
}

// ---- The EQ's curve (for the Mixer page) -----------------------------------------------

type Biquad = [number, number, number, number, number, number];

/** The Web Audio biquads' coefficients (the Audio EQ Cookbook, as the spec has them). Q of low/high-pass in dB. */
function biquad(type: 'lowshelf' | 'highshelf' | 'peaking' | 'highpass' | 'lowpass', f: number, q: number, gain: number, rate: number): Biquad {
  const w0 = (2 * Math.PI * clamp(f, 1, rate / 2 - 1)) / rate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const A = 10 ** (gain / 40);
  switch (type) {
    case 'lowpass':
    case 'highpass': {
      const alpha = sin / (2 * 10 ** (q / 20));
      const b1 = type === 'lowpass' ? 1 - cos : -(1 + cos);
      return [Math.abs(b1) / 2, b1, Math.abs(b1) / 2, 1 + alpha, -2 * cos, 1 - alpha];
    }
    case 'peaking': {
      const alpha = sin / (2 * q);
      return [1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A];
    }
    default: {
      // Shelf slope 1.
      const alpha = (sin / 2) * Math.SQRT2;
      const s = 2 * Math.sqrt(A) * alpha;
      if (type === 'lowshelf')
        return [
          A * (A + 1 - (A - 1) * cos + s),
          2 * A * (A - 1 - (A + 1) * cos),
          A * (A + 1 - (A - 1) * cos - s),
          A + 1 + (A - 1) * cos + s,
          -2 * (A - 1 + (A + 1) * cos),
          A + 1 + (A - 1) * cos - s,
        ];
      return [
        A * (A + 1 + (A - 1) * cos + s),
        -2 * A * (A - 1 + (A + 1) * cos),
        A * (A + 1 + (A - 1) * cos - s),
        A + 1 - (A - 1) * cos + s,
        2 * (A - 1 - (A + 1) * cos),
        A + 1 - (A - 1) * cos - s,
      ];
    }
  }
}

function magnitude([b0, b1, b2, a0, a1, a2]: Biquad, f: number, rate: number): number {
  const w = (2 * Math.PI * f) / rate;
  const c1 = Math.cos(w);
  const s1 = Math.sin(w);
  const c2 = Math.cos(2 * w);
  const s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2;
  const ni = -(b1 * s1 + b2 * s2);
  const dr = a0 + a1 * c1 + a2 * c2;
  const di = -(a1 * s1 + a2 * s2);
  return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
}

/** Q (in dB, as Web Audio takes it for low/high-pass) of each of the two filters of a 24 dB/octave cut. */
export const CUT_Q_DB = -3.0103;

/** The filters an EQ is made of (what channelFx.ts builds). */
export function eqStages(eq: EqFx): { type: 'lowshelf' | 'highshelf' | 'peaking' | 'highpass' | 'lowpass'; f: number; q: number; gain: number }[] {
  const out: ReturnType<typeof eqStages> = [];
  if (eq.lowCut > 20) out.push({ type: 'highpass', f: eq.lowCut, q: CUT_Q_DB, gain: 0 }, { type: 'highpass', f: eq.lowCut, q: CUT_Q_DB, gain: 0 });
  out.push({ type: 'lowshelf', f: eq.lowFreq, q: 1, gain: eq.lowGain });
  out.push({ type: 'peaking', f: eq.midFreq, q: eq.midQ, gain: eq.midGain });
  out.push({ type: 'highshelf', f: eq.highFreq, q: 1, gain: eq.highGain });
  if (eq.highCut < 20000) out.push({ type: 'lowpass', f: eq.highCut, q: CUT_Q_DB, gain: 0 }, { type: 'lowpass', f: eq.highCut, q: CUT_Q_DB, gain: 0 });
  return out;
}

/** The EQ's response in dB at each of `freqs` (Hz). */
export function eqResponse(eq: EqFx, freqs: readonly number[], rate = 48000): number[] {
  const stages = eq.on ? eqStages(eq).map((s) => biquad(s.type, s.f, s.q, s.gain, rate)) : [];
  return freqs.map((f) => lin2db(stages.reduce((m, b) => m * magnitude(b, f, rate), 1)));
}

/**
 * `channels` through `eq`'s filters, as the Web Audio biquads do it (new
 * arrays; the EQ's on/off is ignored). For working out what an EQ does to a
 * part already drawn, without drawing it again.
 */
export function eqFilter(eq: EqFx, channels: readonly Float32Array[], rate: number): Float32Array[] {
  const stages = eqStages(eq).map((s) => biquad(s.type, s.f, s.q, s.gain, rate));
  return channels.map((ch) => {
    const out = Float32Array.from(ch);
    for (const [b0, b1, b2, a0, a1, a2] of stages) {
      const n0 = b0 / a0;
      const n1 = b1 / a0;
      const n2 = b2 / a0;
      const d1 = a1 / a0;
      const d2 = a2 / a0;
      let z1 = 0;
      let z2 = 0;
      for (let i = 0; i < out.length; i++) {
        const x = out[i]!;
        const y = n0 * x + z1;
        z1 = n1 * x - d1 * y + z2;
        z2 = n2 * x - d2 * y;
        out[i] = y;
      }
    }
    return out;
  });
}

// ---- Repair (files and storage) --------------------------------------------------------

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}
function num(x: unknown, fallback: number, [lo, hi]: readonly [number, number]): number {
  return typeof x === 'number' && Number.isFinite(x) ? clamp(x, lo, hi) : fallback;
}
function pick<T extends string>(x: unknown, options: readonly T[], fallback: T): T {
  return typeof x === 'string' && (options as readonly string[]).includes(x) ? (x as T) : fallback;
}

function repairEq(x: unknown): EqFx | undefined {
  if (!isObject(x)) return undefined;
  const d = FLAT_EQ;
  return {
    on: x.on !== false,
    lowCut: num(x.lowCut, d.lowCut, RANGES.lowCut),
    highCut: num(x.highCut, d.highCut, RANGES.highCut),
    lowGain: num(x.lowGain, d.lowGain, RANGES.gain),
    lowFreq: num(x.lowFreq, d.lowFreq, RANGES.lowFreq),
    midGain: num(x.midGain, d.midGain, RANGES.gain),
    midFreq: num(x.midFreq, d.midFreq, RANGES.midFreq),
    midQ: num(x.midQ, d.midQ, RANGES.midQ),
    highGain: num(x.highGain, d.highGain, RANGES.gain),
    highFreq: num(x.highFreq, d.highFreq, RANGES.highFreq),
  };
}

function repairComp(x: unknown, d: CompFx): CompFx | undefined {
  if (!isObject(x)) return undefined;
  return {
    on: x.on !== false,
    threshold: num(x.threshold, d.threshold, RANGES.threshold),
    ratio: num(x.ratio, d.ratio, RANGES.ratio),
    attack: num(x.attack, d.attack, RANGES.attack),
    release: num(x.release, d.release, RANGES.release),
    makeup: num(x.makeup, d.makeup, RANGES.makeup),
  };
}

function repairDrive(x: unknown): DriveFx | undefined {
  if (!isObject(x)) return undefined;
  return { on: x.on !== false, amount: num(x.amount, DEFAULT_DRIVE.amount, [0, 1]), mix: num(x.mix, DEFAULT_DRIVE.mix, [0, 1]) };
}

function repairDuck(x: unknown): DuckFx | undefined {
  if (!isObject(x)) return undefined;
  const d = DEFAULT_DUCK;
  const source = typeof x.source === 'string' && x.source.trim() ? x.source.trim().slice(0, 100) : KICK_SOURCE;
  return {
    on: x.on !== false,
    source,
    amount: num(x.amount, d.amount, [0, 1]),
    attack: num(x.attack, d.attack, RANGES.duckAttack),
    hold: num(x.hold, d.hold, RANGES.duckHold),
    release: num(x.release, d.release, RANGES.duckRelease),
    curve: pick(x.curve, DUCK_CURVES, d.curve),
    sync: pick(x.sync, DUCK_SYNCS, d.sync),
  };
}

function repairMultiband(x: unknown): MultibandFx | undefined {
  if (!isObject(x)) return undefined;
  return { on: x.on !== false, ...multibandSettings(x) };
}

function repairTransient(x: unknown): TransientFx | undefined {
  if (!isObject(x)) return undefined;
  return { on: x.on !== false, ...transientSettings(x) };
}

function repairVocoder(x: unknown): VocoderFx | undefined {
  if (!isObject(x)) return undefined;
  return { on: x.on !== false, source: vocoderSource(x.source), heard: x.heard === true, ...vocoderSettings(x) };
}

/** A track's effects from anything (undefined when it has none worth keeping). */
export function repairTrackFx(x: unknown): TrackFx | undefined {
  if (!isObject(x)) return undefined;
  const out: TrackFx = {};
  const transient = repairTransient(x.transient);
  if (transient) out.transient = transient;
  const eq = repairEq(x.eq);
  if (eq) out.eq = eq;
  const drive = repairDrive(x.drive);
  if (drive) out.drive = drive;
  const comp = repairComp(x.comp, DEFAULT_COMP);
  if (comp) out.comp = comp;
  const multiband = repairMultiband(x.multiband);
  if (multiband) out.multiband = multiband;
  const vocoder = repairVocoder(x.vocoder);
  if (vocoder) out.vocoder = vocoder;
  const duck = repairDuck(x.duck);
  if (duck) out.duck = duck;
  const shaper = repairShaper(x.shaper);
  if (shaper) out.shaper = shaper;
  const delay = num(x.delay, 0, [0, 1]);
  if (delay > 0) out.delay = delay;
  const knobs = repairKnobs(x.knobs);
  if (knobs) out.knobs = knobs;
  return Object.keys(out).length ? out : undefined;
}

/** One Knob values from anything: 0–1 each, the ones at 0 left out (audio/oneKnob.ts). */
export function repairKnobs(x: unknown): Partial<Record<OneKnob, number>> | undefined {
  if (!isObject(x)) return undefined;
  const out: Partial<Record<OneKnob, number>> = {};
  for (const id of ONE_KNOBS) {
    const v = x[id];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0.01) out[id] = Math.round(clamp(v, 0, 1) * 100) / 100;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The style's mixer settings from anything (undefined when it has none). */
export function repairMixer(x: unknown): MixerFx | undefined {
  if (!isObject(x)) return undefined;
  const out: MixerFx = {};
  if (isObject(x.delay)) {
    const d = DEFAULT_DELAY_BUS;
    const lowCut = num(x.delay.lowCut, d.lowCut, RANGES.delayLowCut);
    out.delay = {
      time: pick(x.delay.time, DELAY_TIMES, d.time),
      feedback: num(x.delay.feedback, d.feedback, RANGES.feedback),
      lowCut,
      highCut: Math.max(lowCut, num(x.delay.highCut, d.highCut, RANGES.delayHighCut)),
      pingPong: typeof x.delay.pingPong === 'boolean' ? x.delay.pingPong : d.pingPong,
    };
  }
  if (isObject(x.master)) {
    const master: MasterFx = {};
    const eq = repairEq(x.master.eq);
    if (eq) master.eq = eq;
    const glue = repairComp(x.master.glue, DEFAULT_GLUE);
    if (glue) master.glue = glue;
    const multiband = repairMultiband(x.master.multiband);
    if (multiband) master.multiband = multiband;
    const mastering = repairMastering(x.master.mastering);
    if (mastering) master.mastering = mastering;
    if (Object.keys(master).length) out.master = master;
  }
  return Object.keys(out).length ? out : undefined;
}

/** A sidechain source naming a track whose id changed (a file's ids repaired): follow it to the new id. */
export function renameDuckSource(fx: TrackFx | undefined, ids: ReadonlyMap<string, string>): TrackFx | undefined {
  // The vocoder's modulator part follows too.
  const vs = fx?.vocoder?.source;
  if (fx?.vocoder && vs?.startsWith('part:')) {
    const to = ids.get(vs.slice(5));
    if (to !== undefined && to !== vs.slice(5)) fx = { ...fx, vocoder: { ...fx.vocoder, source: `part:${to}` } };
  }
  // The Shaper's trigger part follows too.
  const sh = fx?.shaper?.source;
  const shTo = sh && sh !== KICK_SOURCE ? ids.get(sh) : undefined;
  if (fx?.shaper && shTo !== undefined && shTo !== sh) fx = { ...fx, shaper: { ...fx.shaper, source: shTo } };
  const src = fx?.duck?.source;
  if (!fx?.duck || !src || src === KICK_SOURCE) return fx;
  const to = ids.get(src);
  return to === undefined || to === src ? fx : { ...fx, duck: { ...fx.duck, source: to } };
}

// ---- Presets ---------------------------------------------------------------------------

export interface TrackPreset {
  id: string;
  name: string;
  /** A few words on what it does. */
  about: string;
  fx: TrackFx;
  /** The reverb send it sets (left as it is when not given). */
  reverb?: number;
}

const eq = (x: Partial<EqFx>): EqFx => ({ ...FLAT_EQ, ...x });

export const TRACK_PRESETS: readonly TrackPreset[] = [
  {
    id: 'edm-pump',
    name: 'EDM pump',
    about: 'Ducks under every kick and comes back on the beat; lows cleared for the kick',
    fx: { eq: eq({ lowCut: 120 }), duck: { ...DEFAULT_DUCK, amount: 0.85, attack: 3, hold: 25, curve: 'smooth', sync: '1/4' } },
  },
  {
    id: 'punchy-drums',
    name: 'Punchy drums',
    about: 'Weight at 60 Hz, less box, air on top, a slow-attack compressor and a touch of drive',
    fx: {
      eq: eq({ lowCut: 30, lowGain: 3, lowFreq: 60, midGain: -2.5, midFreq: 400, midQ: 1.2, highGain: 2.5, highFreq: 9000 }),
      drive: { on: true, amount: 0.2, mix: 0.5 },
      comp: { on: true, threshold: -16, ratio: 4, attack: 15, release: 90, makeup: 3 },
    },
  },
  {
    id: 'wide-pad',
    name: 'Wide pad',
    about: 'Thin lows, soft mids, open top, ping-pong echoes, more reverb and a gentle pump',
    fx: {
      eq: eq({ lowCut: 220, midGain: -2, midFreq: 600, midQ: 0.8, highGain: 2, highFreq: 8000 }),
      duck: { ...DEFAULT_DUCK, amount: 0.55, attack: 8, hold: 10, curve: 'smooth', sync: '1/4' },
      delay: 0.25,
    },
    reverb: 0.4,
  },
  {
    id: 'tight-bass',
    name: 'Tight bass',
    about: 'Even level, clean lows, and out of the kick’s way for a moment',
    fx: {
      eq: eq({ lowCut: 30, lowGain: 2, lowFreq: 70, midGain: -3, midFreq: 250, midQ: 1.4, highCut: 8000 }),
      comp: { on: true, threshold: -18, ratio: 5, attack: 20, release: 120, makeup: 3 },
      duck: { ...DEFAULT_DUCK, amount: 0.7, attack: 2, hold: 15, release: 140, curve: 'snap', sync: 'off' },
    },
  },
  {
    id: 'gritty-lead',
    name: 'Gritty lead',
    about: 'Driven, bright, with dotted echoes',
    fx: { eq: eq({ lowCut: 150, highGain: 2, highFreq: 6000 }), drive: { on: true, amount: 0.45, mix: 0.8 }, delay: 0.2 },
  },
  {
    id: 'vocal-clean',
    name: 'Vocal clean',
    about: 'Rumble cut, less mud, presence, a smooth compressor and a little echo',
    fx: {
      eq: eq({ lowCut: 100, midGain: -2, midFreq: 300, midQ: 1, highGain: 3, highFreq: 10000 }),
      comp: { on: true, threshold: -20, ratio: 3, attack: 5, release: 120, makeup: 4 },
      delay: 0.12,
    },
    reverb: 0.25,
  },
];

export interface MasterPreset {
  id: string;
  name: string;
  about: string;
  master: MasterFx;
}

export const MASTER_PRESETS: readonly MasterPreset[] = [
  {
    id: 'club',
    name: 'Club master',
    about: 'A little more low end and air, glued with a 2:1 compressor',
    master: {
      eq: eq({ lowCut: 25, lowGain: 1.5, lowFreq: 60, highGain: 1.5, highFreq: 10000 }),
      glue: { on: true, threshold: -14, ratio: 2, attack: 30, release: 200, makeup: 2 },
    },
  },
  {
    id: 'gentle-glue',
    name: 'Gentle glue',
    about: 'Holds the mix together without changing its tone',
    master: { glue: { on: true, threshold: -10, ratio: 1.5, attack: 30, release: 300, makeup: 1 } },
  },
];
