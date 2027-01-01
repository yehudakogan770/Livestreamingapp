// Replace drums: every kick, snare or clap and hi-hat hit of a drum clip (a
// loop, or the drums stem from the stem splitter), at the sample it starts
// and how loud it is, for playing another kit's sounds on them (ui/
// ReplaceDrums.tsx, app/drumReplace.ts).
//
// 1. Where something starts: the peaks of the rise of eight bands together
//    (the drum-step model's bands, brain/sounds/drumSteps.ts), frame by frame
//    (about 11.6 ms), anywhere: not only on the 16ths of a grid.
// 2. What it is: the drum-step model read at each of those moments. It was
//    trained on the app's own kits in mixes and says kick, snare or clap, and
//    hat for each moment on its own, so a snare and a hat on the same moment
//    are both found. Its "where in the beat" inputs are averaged out (the
//    clip's beat is not known here). Two helpers learn from the clip itself:
//    a kick under a snare (the model hears the snare) when the lows rise as on
//    the clip's clear kicks, and a ghost note when its bands rise in the
//    shape of the clip's clear snares.
// 3. Exactly when: each hit's own band (under 1 kHz for a kick, above 1 kHz
//    for a snare, above 6 kHz for a hat), filtered both ways (no delay): the
//    sample where the band stands out most over what came just before it.
// 4. How loud: the band's peak just after that, in dB under the row's
//    loudest hit.

import { DRUM_STEP_FEATURES, bandLevels, stepFeatures, stepChances } from '../sounds/drumSteps';
import { resample } from '../sounds/fft';
import { ANALYSIS_RATE, internals } from '../sounds/songAnalysis';
import { soundKind, type SoundKind } from './soundKind';

import { QUIETEST, REPLACE_ROWS, type ReplaceRow } from './replaceRows';

export { QUIETEST, REPLACE_ROWS, type ReplaceRow };

export interface ReplaceHit {
  row: ReplaceRow;
  /** Seconds from the start of the audio read, to the sample. */
  at: number;
  /** Loudness in dB under the row's loudest hit (0 for the loudest, always ≤ 0). */
  level: number;
  /** 1–127, from `level`. */
  velocity: number;
  /** A hat that rings on (an open hat). */
  open?: boolean;
  /** A snare row hit with little drum under its noise (a clap). */
  clap?: boolean;
}

export interface DrumsRead {
  hits: ReplaceHit[];
  /** Drums, notes or both (brain/notes/soundKind.ts), so the dialog can warn. */
  sound: SoundKind;
  /** Seconds of audio read. */
  seconds: number;
}

/** The model's chance each row must reach for a hit (measured on drums/replace-eval.ts's loops). */
const SURE: Record<ReplaceRow, number> = { kick: 0.5, snare: 0.3, hat: 0.5 };
/** dB of loudness a step of velocity is worth: the loudest is 127, 40 dB under it is 1. */
const DB_PER_VELOCITY = 40 / 126;

/** A biquad (RBJ) low- or high-pass, run forward then backward over `x` (no delay). */
function filterBothWays(x: Float32Array, rate: number, hz: number, kind: 'low' | 'high'): Float32Array {
  const w = (2 * Math.PI * Math.min(hz, rate * 0.45)) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (kind === 'low' ? (1 - cos) / 2 : (1 + cos) / 2) / a0;
  const b1 = (kind === 'low' ? 1 - cos : -(1 + cos)) / a0;
  const b2 = b0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  const y = new Float32Array(x.length);
  const run = (src: Float32Array, dst: Float32Array, back: boolean) => {
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    const n = src.length;
    for (let k = 0; k < n; k++) {
      const i = back ? n - 1 - k : k;
      const v = src[i]!;
      const o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = v;
      y2 = y1;
      y1 = o;
      dst[i] = o;
    }
  };
  run(x, y, false);
  const z = new Float32Array(x.length);
  run(y, z, true);
  return z;
}

/** Each row's band for timing and loudness. */
const BAND: Record<ReplaceRow, { hz: number; kind: 'low' | 'high'; hold: number; rise: number }> = {
  kick: { hz: 1000, kind: 'low', hold: 0.012, rise: 0.001 },
  snare: { hz: 1000, kind: 'high', hold: 0.0015, rise: 0.0004 },
  hat: { hz: 6000, kind: 'high', hold: 0.0015, rise: 0.0004 },
};

/**
 * Where a hit of one band starts near second `c`: the band's peak within
 * [`lo`, `hi`], then the last sample before it where everything in the
 * `holdSec` before is still well under it (a tenth of the peak's level over
 * the quiet, or the tail of the hit before, whichever is louder). The hold is
 * longer than half a cycle of the band's lowest tone, so a kick's slow
 * wave doesn't read as quiet between its peaks. Returns the sample and the peak (linear).
 */
export function refineOnset(
  band: Float32Array,
  rate: number,
  c: number,
  holdSec = 0.002,
  riseSec = 0.0004,
  lo = c - 0.015,
  hi = c + 0.02,
): { at: number; peak: number } {
  const a = Math.max(0, Math.floor(lo * rate));
  const b = Math.min(band.length - 1, Math.ceil(hi * rate));
  let p = a;
  let peak = 0;
  for (let i = a; i <= b; i++) {
    const v = Math.abs(band[i]!);
    if (v > peak) [peak, p] = [v, i];
  }
  if (!(peak > 0)) return { at: Math.round(c * rate), peak: 0 };
  const hold = Math.max(4, Math.round(rate * holdSec));
  const from = Math.max(0, a - hold);
  // before[s]: the loudest sample in the hold before s (a running maximum, kept with a queue).
  const n = p - from + 1;
  const before = new Float32Array(n);
  const q = new Int32Array(n + 1);
  let qh = 0;
  let qt = 0;
  for (let s = from; s <= p; s++) {
    while (qh < qt && q[qh]! < s - hold) qh++;
    before[s - from] = qh < qt ? Math.abs(band[q[qh]!]!) : 0;
    const v = Math.abs(band[s]!);
    while (qh < qt && Math.abs(band[q[qt - 1]!]!) <= v) qt--;
    q[qt++] = s;
  }
  // The onset: where the next moment (`rise` long) stands out most over the hold before it.
  const rise = Math.max(2, Math.round(rate * riseSec));
  const eps = peak / 30;
  let at = p;
  let best = -1;
  for (let s = Math.max(from + hold, a); s <= p; s++) {
    let after = 0;
    for (let k = s; k < Math.min(band.length, s + rise); k++) after = Math.max(after, Math.abs(band[k]!));
    const score = after / Math.max(eps, before[s - from]!);
    if (score > best) [best, at] = [score, s];
  }
  return { at, peak };
}

/** Peaks of `x` (frames) that are the largest within ±`half` frames and above `floor`. */
function peaks(x: Float32Array, half: number, floor: number): number[] {
  const out: number[] = [];
  for (let t = 0; t < x.length; t++) {
    const v = x[t]!;
    if (!(v > floor)) continue;
    let top = true;
    for (let k = Math.max(0, t - half); k <= Math.min(x.length - 1, t + half) && top; k++) if (x[k]! > v || (x[k]! === v && k < t)) top = false;
    if (top) out.push(t);
  }
  return out;
}

/** Velocity (1–127) of a hit `db` under the row's loudest. */
export function levelVelocity(db: number): number {
  return Math.max(1, Math.min(127, Math.round(127 + db / DB_PER_VELOCITY)));
}

/** The kick, snare or clap and hat hits of `mono` (at `rate`). */
export async function readDrumHits(mono: Float32Array, rate: number): Promise<DrumsRead> {
  const seconds = mono.length / rate;
  const sound = soundKind(mono, rate);
  if (mono.length < rate * 0.05) return { hits: [], sound, seconds };
  const x = resample(mono, rate, ANALYSIS_RATE);
  const f = await internals.frameFeatures(x, () => {}, 0, 1);
  const level = bandLevels(f.eBands, f.count);
  // 1. Where things start: the bands' rises together (as the drum-step model finds an attack).
  const NB = level.length / f.count;
  const rise = new Float32Array(f.count);
  const L = (t: number, b: number) => level[Math.min(f.count - 1, Math.max(0, t)) * NB + b]!;
  for (let t = 0; t < f.count; t++) {
    let s = 0;
    for (let b = 0; b < NB; b++) s += Math.max(0, L(t, b) - Math.min(L(t - 1, b), L(t - 2, b), L(t - 3, b)));
    rise[t] = s;
  }
  const sorted = Float32Array.from(rise).sort();
  const top = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
  const at = peaks(rise, 1, Math.max(1e-6, top * 0.03));
  // 2. What starts there: the model on each, its place in the beat averaged over the four.
  const F = DRUM_STEP_FEATURES;
  const feats = new Float32Array(at.length * 4 * F);
  at.forEach((t, i) => {
    const c = t / f.rate;
    const one = stepFeatures(level, f.flatMid, f.count, f.rate, [c, c + 0.055]).subarray(0, F);
    for (let ph = 0; ph < 4; ph++) {
      const o = (i * 4 + ph) * F;
      feats.set(one, o);
      for (let k = 0; k < 4; k++) feats[o + F - 4 + k] = k === ph ? 1 : 0;
    }
  });
  const ch = stepChances(feats, at.length * 4);
  const chance = (i: number, k: number) => (ch[i * 4 * 4 + k]! + ch[(i * 4 + 1) * 4 + k]! + ch[(i * 4 + 2) * 4 + k]! + ch[(i * 4 + 3) * 4 + k]!) / 4;
  // A kick under a snare or clap: the model hears the snare and often not the kick. Taken as one when
  // the lows (30–90 Hz) rise and ring about as much as on this clip's own clear kicks.
  const rise0 = (i: number) => feats[i * 4 * F]!;
  const after0 = (i: number) => feats[i * 4 * F + 3]!;
  const clear = at.map((_, i) => i).filter((i) => chance(i, 0) >= 0.7 && chance(i, 1) < 0.2);
  const med = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1] ?? Infinity;
  const kickRise = med(clear.map(rise0));
  const kickRing = med(clear.map(after0));
  const kickUnder = (i: number) => clear.length >= 2 && chance(i, 1) >= SURE.snare && rise0(i) >= kickRise * 0.6 && after0(i) >= kickRing - 0.8;
  // Ghost notes: a quiet snare the model is unsure of, whose bands rise in the same shape as this clip's own
  // clear snares (and not as its hats).
  const shape = (i: number) => {
    const v = Array.from({ length: 8 }, (_, b) => feats[i * 4 * F + b * 6 + 2]! - feats[i * 4 * F + b * 6 + 1]!);
    const n = Math.hypot(...v) || 1;
    return v.map((x) => x / n);
  };
  const mean = (ids: number[]) => {
    if (ids.length < 2) return null;
    const m = new Array(8).fill(0);
    for (const i of ids) shape(i).forEach((x, b) => (m[b] += x / ids.length));
    const n = Math.hypot(...m) || 1;
    return m.map((x) => x / n);
  };
  const snareShape = mean(at.map((_, i) => i).filter((i) => chance(i, 1) >= 0.7 && chance(i, 0) < 0.2 && chance(i, 2) < 0.9));
  const hatShape = mean(at.map((_, i) => i).filter((i) => chance(i, 2) >= 0.8 && chance(i, 1) < 0.05 && chance(i, 0) < 0.05));
  const cos = (a: number[], b: number[]) => a.reduce((s, x, k) => s + x * b[k]!, 0);
  const ghost = (i: number) => {
    if (!snareShape || chance(i, 0) >= SURE.kick || chance(i, 1) < 0.03) return false;
    const v = shape(i);
    const sn = cos(v, snareShape);
    return sn >= 0.9 && (!hatShape || sn > cos(v, hatShape) + 0.05);
  };
  // 3. Exactly when, in each row's band at the clip's own rate.
  const bands = Object.fromEntries(REPLACE_ROWS.map((r) => [r, filterBothWays(mono, rate, BAND[r].hz, BAND[r].kind)])) as Record<ReplaceRow, Float32Array>;
  const raw: (ReplaceHit & { peak: number })[] = [];
  at.forEach((t, i) => {
    const c = t / f.rate;
    const rows: [ReplaceRow, number][] = [
      ['kick', kickUnder(i) ? 1 : chance(i, 0)],
      ['snare', ghost(i) ? 1 : chance(i, 1)],
      ['hat', Math.max(chance(i, 2), chance(i, 3))],
    ];
    for (const [row, p] of rows) {
      if (p < SURE[row]) continue;
      const r = refineOnset(bands[row], rate, c, BAND[row].hold, BAND[row].rise);
      if (!(r.peak > 0)) continue;
      const hit: ReplaceHit & { peak: number } = { row, at: r.at / rate, level: 0, velocity: 127, peak: r.peak };
      if (row === 'hat' && chance(i, 3) > chance(i, 2)) hit.open = true;
      if (row === 'snare') {
        // A clap: little of a drum's body (150–400 Hz) against its noise, with no kick on the moment.
        const body = L(t + 1, 2) - L(t - 2, 2);
        const noise = L(t + 1, 4) - L(t - 2, 4);
        if (chance(i, 0) < SURE.kick && body < noise * 0.35) hit.clap = true;
      }
      raw.push(hit);
    }
  });
  // One hit per row within 30 ms (the louder).
  const hits: (ReplaceHit & { peak: number })[] = [];
  raw.sort((a, b) => a.at - b.at);
  for (const h of raw) {
    const near = hits.find((o) => o.row === h.row && Math.abs(o.at - h.at) < 0.03);
    if (!near) hits.push(h);
    else if (h.peak > near.peak) Object.assign(near, h);
  }
  // 4. How loud, against the row's loudest (its 98th percentile, so one odd peak doesn't push the rest down).
  for (const row of REPLACE_ROWS) {
    const own = hits.filter((h) => h.row === row);
    if (!own.length) continue;
    const ps = own.map((h) => h.peak).sort((a, b) => a - b);
    const ref = ps[Math.min(ps.length - 1, Math.floor(ps.length * 0.98))]!;
    for (const h of own) {
      h.level = Math.max(QUIETEST, Math.min(0, 20 * Math.log10(h.peak / ref)));
      h.velocity = levelVelocity(h.level);
    }
  }
  return {
    hits: hits.map(({ peak: _p, ...h }) => h).sort((a, b) => a.at - b.at || REPLACE_ROWS.indexOf(a.row) - REPLACE_ROWS.indexOf(b.row)),
    sound,
    seconds,
  };
}
