// One-click mastering as data and as work on whole files: the presets, the
// settings' ranges and repair (files never trust what they read), the
// numbers the chain runs on, and the jobs done on a rendered mix: measuring
// its loudness and tonal balance, and mastering it to its loudness target
// (the trim and drive are found by measuring, mastering and measuring again).
// The sample math is in dsp.ts; playing it live is live.ts.

import type { MasteringFx, MasteringPreset, Style } from '../../model';
import { masteringDsp, type ChainSettings, type LoudnessReading } from './dsp';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const dsp = masteringDsp();

/** The level the trim brings every mix to before the chain (LUFS): the glue then acts the same on any mix. */
export const PRE_LEVEL = -18;

export const MASTERING_RANGES = {
  target: [-20, -6],
  ceiling: [-3, -0.1],
  lowCut: [20, 120],
  gain: [-6, 6],
  lowFreq: [40, 300],
  midFreq: [200, 5000],
  highFreq: [3000, 16000],
  threshold: [-30, 0],
  ratio: [1, 8],
  attack: [1, 100],
  glueRelease: [50, 1000],
  width: [0, 1.5],
  release: [20, 500],
} as const;

export interface MasteringPresetInfo {
  id: Exclude<MasteringPreset, 'custom'>;
  name: string;
  about: string;
  settings: Omit<MasteringFx, 'on' | 'preset' | 'fit'>;
}

export const MASTERING_PRESETS: readonly MasteringPresetInfo[] = [
  {
    id: 'edm-loud',
    name: 'EDM loud',
    about: 'Club and festival loudness: weight under the kick, air on top, glued, wide, lows in the middle',
    settings: {
      target: -8,
      ceiling: -0.8,
      lowCut: 25,
      lowGain: 1.5,
      lowFreq: 70,
      midGain: -1,
      midFreq: 350,
      highGain: 2,
      highFreq: 9000,
      glue: { on: true, threshold: -14, ratio: 2.5, attack: 30, release: 150 },
      width: 1.15,
      monoBass: true,
      clip: true,
      release: 60,
    },
  },
  {
    id: 'clean',
    name: 'Clean',
    about: 'Louder and even, with the tone and the punch of the mix left as they are',
    settings: {
      target: -12,
      ceiling: -1,
      lowCut: 20,
      lowGain: 0,
      lowFreq: 100,
      midGain: 0,
      midFreq: 1000,
      highGain: 0.5,
      highFreq: 12000,
      glue: { on: true, threshold: -10, ratio: 1.5, attack: 30, release: 250 },
      width: 1,
      monoBass: false,
      clip: false,
      release: 120,
    },
  },
  {
    id: 'warm',
    name: 'Warm',
    about: 'Fuller lows and low mids, a softer top, slow glue',
    settings: {
      target: -11,
      ceiling: -1,
      lowCut: 25,
      lowGain: 1.5,
      lowFreq: 150,
      midGain: 0.8,
      midFreq: 400,
      highGain: -1.5,
      highFreq: 8000,
      glue: { on: true, threshold: -14, ratio: 2, attack: 40, release: 300 },
      width: 0.95,
      monoBass: true,
      clip: false,
      release: 150,
    },
  },
  {
    id: 'streaming',
    name: 'Streaming −14 LUFS',
    about: 'The level Spotify, YouTube and Apple Music play at, with room for the peaks (−1 dBTP)',
    settings: {
      target: -14,
      ceiling: -1,
      lowCut: 25,
      lowGain: 0.5,
      lowFreq: 80,
      midGain: 0,
      midFreq: 1000,
      highGain: 1,
      highFreq: 10000,
      glue: { on: true, threshold: -12, ratio: 2, attack: 30, release: 200 },
      width: 1.05,
      monoBass: true,
      clip: false,
      release: 100,
    },
  },
];

/** Mastering with a preset's settings (on, nothing measured yet). */
export function masteringPreset(id: Exclude<MasteringPreset, 'custom'>): MasteringFx {
  const p = MASTERING_PRESETS.find((x) => x.id === id) ?? MASTERING_PRESETS[0]!;
  return { on: true, preset: p.id, ...structuredClone(p.settings) };
}

/** The preset's name, or "Custom". */
export function masteringName(m: Pick<MasteringFx, 'preset'>): string {
  return MASTERING_PRESETS.find((p) => p.id === m.preset)?.name ?? 'Custom';
}

// ---- Repair --------------------------------------------------------------------------------

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}
function num(x: unknown, fallback: number, [lo, hi]: readonly [number, number]): number {
  return typeof x === 'number' && Number.isFinite(x) ? clamp(x, lo, hi) : fallback;
}
const PRESET_IDS: readonly MasteringPreset[] = ['edm-loud', 'clean', 'warm', 'streaming', 'custom'];

/** Mastering settings from anything (undefined when there are none). */
export function repairMastering(x: unknown): MasteringFx | undefined {
  if (!isObject(x)) return undefined;
  const preset = typeof x.preset === 'string' && (PRESET_IDS as readonly string[]).includes(x.preset) ? (x.preset as MasteringPreset) : 'custom';
  const d = (MASTERING_PRESETS.find((p) => p.id === preset) ?? MASTERING_PRESETS[3]!).settings;
  const R = MASTERING_RANGES;
  const g = isObject(x.glue) ? x.glue : {};
  const out: MasteringFx = {
    on: x.on !== false,
    preset,
    target: num(x.target, d.target, R.target),
    ceiling: num(x.ceiling, d.ceiling, R.ceiling),
    lowCut: num(x.lowCut, d.lowCut, R.lowCut),
    lowGain: num(x.lowGain, d.lowGain, R.gain),
    lowFreq: num(x.lowFreq, d.lowFreq, R.lowFreq),
    midGain: num(x.midGain, d.midGain, R.gain),
    midFreq: num(x.midFreq, d.midFreq, R.midFreq),
    highGain: num(x.highGain, d.highGain, R.gain),
    highFreq: num(x.highFreq, d.highFreq, R.highFreq),
    glue: {
      on: g.on !== false,
      threshold: num(g.threshold, d.glue.threshold, R.threshold),
      ratio: num(g.ratio, d.glue.ratio, R.ratio),
      attack: num(g.attack, d.glue.attack, R.attack),
      release: num(g.release, d.glue.release, R.glueRelease),
    },
    width: num(x.width, d.width, R.width),
    monoBass: typeof x.monoBass === 'boolean' ? x.monoBass : d.monoBass,
    clip: typeof x.clip === 'boolean' ? x.clip : d.clip,
    release: num(x.release, d.release, R.release),
  };
  if (isObject(x.fit)) {
    const f = x.fit;
    const db = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : null);
    const trim = db(f.trim, -48, 48);
    const drive = db(f.drive, -24, 36);
    const before = db(f.before, -120, 20);
    const after = db(f.after, -120, 20);
    const peak = db(f.peak, -120, 20);
    const range = db(f.range, 0, 60);
    if (trim !== null && drive !== null && before !== null && after !== null && peak !== null)
      out.fit = { trim, drive, before, after, peak, range: range ?? 0, key: typeof f.key === 'string' ? f.key.slice(0, 40) : '' };
  }
  return out;
}

// ---- The numbers the chain runs on ---------------------------------------------------------

/** The chain for `m`, with the trim and drive it was measured to need (none yet: a guess from the target). */
export function chainSettings(m: MasteringFx, gains: { trim: number; drive: number } | undefined = m.fit, out = 0): ChainSettings {
  return {
    trim: gains?.trim ?? 0,
    lowCut: m.lowCut,
    lowGain: m.lowGain,
    lowFreq: m.lowFreq,
    midGain: m.midGain,
    midFreq: m.midFreq,
    highGain: m.highGain,
    highFreq: m.highFreq,
    glueOn: m.glue.on,
    glueThreshold: m.glue.threshold,
    glueRatio: m.glue.ratio,
    glueAttack: m.glue.attack,
    glueRelease: m.glue.release,
    width: m.width,
    monoBass: m.monoBass,
    clip: m.clip,
    drive: gains?.drive ?? m.target - PRE_LEVEL,
    ceiling: m.ceiling,
    release: m.release,
    out,
  };
}

/** The chain as a plain safety limiter (−1 dBTP, nothing else): what "Original" plays through when comparing. */
export function bypassSettings(out = 0): ChainSettings {
  return {
    trim: 0,
    lowCut: 20,
    lowGain: 0,
    lowFreq: 100,
    midGain: 0,
    midFreq: 1000,
    highGain: 0,
    highFreq: 10000,
    glueOn: false,
    glueThreshold: 0,
    glueRatio: 1,
    glueAttack: 30,
    glueRelease: 200,
    width: 1,
    monoBass: false,
    clip: false,
    drive: 0,
    ceiling: -1,
    release: 120,
    out,
  };
}

// ---- Fingerprints (is the measurement still about this mix?) --------------------------------

function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** A fingerprint of everything that changes what the mastering hears and does (not its measurement, not on/off). */
export function masteringKey(style: Style, m: MasteringFx | undefined): string {
  let settings: Omit<MasteringFx, 'fit' | 'on' | 'preset'> | null = null;
  if (m) {
    const { fit: _fit, on: _on, preset: _preset, ...rest } = m;
    settings = rest;
  }
  const mixer = style.mixer ? { ...style.mixer, master: style.mixer.master ? { ...style.mixer.master, mastering: undefined } : undefined } : undefined;
  return fnv(JSON.stringify([style.tempo, style.tracks, style.sections, style.song ?? null, style.audioTracks ?? null, mixer ?? null, settings, style.source, ...(style.songTracks?.length ? [style.songTracks] : [])]));
}

/** True when `m` was measured for this very mix and these settings. */
export function fitCurrent(style: Style, m: MasteringFx): boolean {
  return !!m.fit && m.fit.key === masteringKey(style, m);
}

// ---- Work on whole files (in a worker: mastering.worker.ts, or here in tests) -------------------

/** Frames done between progress reports and breaks. */
const BLOCK = 8192;

/** The loudness of a whole file. */
export function measure(channels: readonly Float32Array[], rate: number, truePeak = true): LoudnessReading {
  const meter = dsp.makeMeter(rate, truePeak);
  const l = channels[0]!;
  const r = channels[1] ?? null;
  for (let i = 0; i < l.length; i += BLOCK) meter.add(l, r, Math.min(BLOCK, l.length - i), i);
  return meter.read();
}

/** The file through the chain, lined up with the original (the limiter's look-ahead taken out). */
export function processFile(
  channels: readonly Float32Array[],
  rate: number,
  s: ChainSettings,
  onProgress?: (done: number) => void,
): [Float32Array, Float32Array] {
  const src = channels.length ? channels : [new Float32Array(0)];
  const n = src[0]!.length;
  const chain = dsp.makeChain(rate, s);
  const lat = chain.latency;
  const left = new Float32Array(n + lat);
  const right = new Float32Array(n + lat);
  left.set(src[0]!);
  right.set(src[1] ?? src[0]!);
  for (let i = 0; i < left.length; i += BLOCK) {
    const m = Math.min(BLOCK, left.length - i);
    chain.process(left.subarray(i, i + m), right.subarray(i, i + m), m);
    if (onProgress && (i / BLOCK) % 16 === 0) onProgress(i / left.length);
  }
  return [left.slice(lat), right.slice(lat)];
}

/** A mix with nothing to measure (silence). */
export class SilentMixError extends Error {
  constructor() {
    super('There is nothing to master yet: the mix is silent.');
    this.name = 'SilentMixError';
  }
}

export interface FitResult {
  trim: number;
  drive: number;
  before: LoudnessReading;
  after: LoudnessReading;
  /** The mastered file. */
  out: [Float32Array, Float32Array];
}

/** Most drive into the limiter (dB): past it a mix is crushed, not louder. */
export const MAX_DRIVE = 30;

/** A long file finds its drive on a sample of itself: 12 stretches of 5 s spread over it, each after 1 s to settle. */
const SAMPLE_PARTS = 12;
const SAMPLE_LEN = 5;
const SAMPLE_SETTLE = 1;

/** The integrated loudness of the file through the chain (a long file: of its sample). */
function loudnessThrough(channels: readonly Float32Array[], rate: number, s: ChainSettings): number {
  const n = channels[0]!.length;
  const len = Math.round(SAMPLE_LEN * rate);
  if (n < SAMPLE_PARTS * len * 1.5) return measure(processFile(channels, rate, s), rate, false).integrated;
  const settle = Math.round(SAMPLE_SETTLE * rate);
  const chain = dsp.makeChain(rate, s);
  const meter = dsp.makeMeter(rate, false);
  const lat = chain.latency;
  const l0 = channels[0]!;
  const r0 = channels[1] ?? l0;
  for (let k = 0; k < SAMPLE_PARTS; k++) {
    const start = Math.max(0, Math.round(((k + 0.5) * n) / SAMPLE_PARTS - len / 2));
    const from = Math.max(0, start - settle);
    const to = Math.min(n, start + len);
    const l = new Float32Array(to - from + lat);
    const r = new Float32Array(to - from + lat);
    l.set(l0.subarray(from, to));
    r.set(r0.subarray(from, to));
    chain.reset();
    for (let i = 0; i < l.length; i += BLOCK) {
      const m = Math.min(BLOCK, l.length - i);
      chain.process(l.subarray(i, i + m), r.subarray(i, i + m), m);
    }
    meter.add(l, r, to - start, start - from + lat);
  }
  return meter.read().integrated;
}

/**
 * Master a file to its loudness target: measure it, set the trim, then find
 * the drive (master, measure, correct, until within 0.05 LU; a long file on
 * a sample of itself), master the whole file and check it (one more pass
 * when it is more than 0.15 LU off). A mix the limiter can't make that loud
 * stops where it is. `start`: the drive to try first (the last
 * measurement's), which usually needs no correcting.
 */
export function fitFile(
  channels: readonly Float32Array[],
  rate: number,
  m: MasteringFx,
  start?: { drive: number },
  onProgress?: (done: number) => void,
): FitResult {
  const before = measure(channels, rate, false);
  if (!Number.isFinite(before.integrated)) throw new SilentMixError();
  const trim = clamp(PRE_LEVEL - before.integrated, -48, 48);
  let drive = clamp(start?.drive ?? m.target - PRE_LEVEL, -24, 36);
  // Each try steps by the miss over how much the loudness followed the last step (the limiter gives less back the harder it works).
  const tries = 8;
  let last: { drive: number; lufs: number } | null = null;
  for (let i = 0; i < tries; i++) {
    onProgress?.((0.4 * i) / tries);
    const lufs = loudnessThrough(channels, rate, chainSettings(m, { trim, drive }));
    const diff = m.target - lufs;
    if (!Number.isFinite(diff) || Math.abs(diff) < 0.05) break;
    const slope = last && Math.abs(drive - last.drive) > 0.01 ? clamp((lufs - last.lufs) / (drive - last.drive), 0.05, 1) : 1;
    last = { drive, lufs };
    const next = clamp(drive + clamp(diff / slope, -18, 18), -24, MAX_DRIVE);
    if (Math.abs(next - drive) < 0.01) break;
    drive = next;
  }
  let out = processFile(channels, rate, chainSettings(m, { trim, drive }), (d) => onProgress?.(0.4 + 0.5 * d));
  let after = measure(out, rate, false);
  const diff = m.target - after.integrated;
  if (Number.isFinite(diff) && Math.abs(diff) > 0.15 && drive < MAX_DRIVE) {
    drive = clamp(drive + diff, -24, MAX_DRIVE);
    out = processFile(channels, rate, chainSettings(m, { trim, drive }));
  }
  // The true peaks, now that the drive is settled.
  after = measure(out, rate);
  onProgress?.(1);
  return { trim, drive, before, after, out };
}

/** How the sound's energy shares out over the lows (under 250 Hz), mids and highs (over 4 kHz): dB of the whole. */
export interface TonalBalance {
  low: number;
  mid: number;
  high: number;
}

/** The tonal balance of a file (24 dB/octave crossovers at 250 Hz and 4 kHz). */
export function tonalBalance(channels: readonly Float32Array[], rate: number): TonalBalance {
  const q = Math.SQRT1_2;
  const lp250 = dsp.biquad('lowpass', 250, q, 0, rate);
  const hp250 = dsp.biquad('highpass', 250, q, 0, rate);
  const lp4k = dsp.biquad('lowpass', 4000, q, 0, rate);
  const hp4k = dsp.biquad('highpass', 4000, q, 0, rate);
  const run = (c: number[]) => {
    let z1 = 0;
    let z2 = 0;
    const [b0, b1, b2, a1, a2] = c as [number, number, number, number, number];
    return (x: number) => {
      const y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      return y;
    };
  };
  let lo = 0;
  let mi = 0;
  let hi = 0;
  for (const ch of channels.slice(0, 2)) {
    const low = [run(lp250), run(lp250)];
    const mid = [run(hp250), run(hp250), run(lp4k), run(lp4k)];
    const high = [run(hp4k), run(hp4k)];
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i]!;
      const a = low[1]!(low[0]!(x));
      const b = mid[3]!(mid[2]!(mid[1]!(mid[0]!(x))));
      const c = high[1]!(high[0]!(x));
      lo += a * a;
      mi += b * b;
      hi += c * c;
    }
  }
  const total = lo + mi + hi;
  const db = (e: number) => (total > 0 && e > 0 ? 10 * Math.log10(e / total) : -Infinity);
  return { low: db(lo), mid: db(mi), high: db(hi) };
}

/** What comparing needs of a file: its loudness and its tonal balance. */
export interface FileAnalysis {
  loudness: LoudnessReading;
  tonal: TonalBalance;
}

export function analyzeFile(channels: readonly Float32Array[], rate: number): FileAnalysis {
  return { loudness: measure(channels, rate), tonal: tonalBalance(channels, rate) };
}
