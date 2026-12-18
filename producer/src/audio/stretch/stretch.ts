// Time-stretch and pitch-shift: audio played to a new timeline (a map from
// output seconds to seconds of the original, any shape: a tempo, a tempo
// change, warp markers), with its pitch kept or moved by semitones and cents.
// Plain TypeScript on float arrays, so it runs the same in a Worker, on the
// page and in the tests.
//
// Three ways, as in the studio apps:
// - Beats: the audio is cut at each hit (and every ~1/16 between hits) and
//   each piece plays at its own speed where the timeline puts it; a gap is
//   filled by looping the piece's tail, an overlap cuts the tail short. The
//   hits stay exactly as recorded. Best for drums and drum loops.
// - Tones: a phase vocoder with a long window and its phases locked around
//   each spectral peak (Laroche and Dolson). Smooth for bass, pads, chords
//   and vocals.
// - Complex: the same phase vocoder with a shorter window, and each hit kept
//   whole: around every transient the stretch is moved away (the audio plays
//   at its own speed through the hit, with its own phases) and made up in
//   the quieter audio between hits. For full mixes and anything with both.
// A pitch shift stretches by the pitch ratio first and then resamples with
// a windowed-sinc filter, so the length never changes.

import { fft } from '../../brain/sounds/fft';

export type StretchMode = 'beats' | 'tones' | 'complex';
export const STRETCH_MODES: readonly StretchMode[] = ['beats', 'tones', 'complex'];

/** A point of the timeline: output second `out` plays the original's second `src`. */
export interface StretchPoint {
  out: number;
  src: number;
}

export interface StretchJob {
  /** One or two channels of the same length. */
  channels: Float32Array[];
  rate: number;
  /** The timeline (at least one point; between points it is a straight line, past the ends the end slope goes on). */
  points: StretchPoint[];
  /** Seconds of output. */
  length: number;
  /** Semitones up (cents as hundredths: 0.25 is 25 cents). */
  pitch: number;
  mode: StretchMode;
}

export type Progress = (done: number) => void;

/** Largest pitch shift (semitones) either way. */
export const MAX_SHIFT = 24;

// ---- Straight-line pieces ---------------------------------------------------------------

/** A rising piecewise-linear function, the end slopes going on past its ends. Quick for queries that move forward. */
export class Line {
  private readonly xs: Float64Array;
  private readonly ys: Float64Array;
  private seg = 0;

  constructor(xs: ArrayLike<number>, ys: ArrayLike<number>) {
    this.xs = Float64Array.from(xs);
    this.ys = Float64Array.from(ys);
  }

  get count(): number {
    return this.xs.length;
  }

  /** The slope of the piece `x` is on. */
  slope(x: number): number {
    const n = this.xs.length;
    if (n < 2) return 1;
    const i = this.find(x);
    return (this.ys[i + 1]! - this.ys[i]!) / (this.xs[i + 1]! - this.xs[i]!);
  }

  at(x: number): number {
    const n = this.xs.length;
    if (n === 0) return x;
    if (n === 1) return this.ys[0]! + (x - this.xs[0]!);
    const i = this.find(x);
    const x0 = this.xs[i]!;
    const y0 = this.ys[i]!;
    return y0 + ((x - x0) * (this.ys[i + 1]! - y0)) / (this.xs[i + 1]! - x0);
  }

  /** The same line the other way round (x from y). */
  inverse(): Line {
    return new Line(this.ys, this.xs);
  }

  /** The piece (index of its left point) `x` falls on: the first or last piece past the ends. */
  private find(x: number): number {
    const xs = this.xs;
    const last = xs.length - 2;
    let i = Math.min(this.seg, last);
    if (x >= xs[i]!) {
      while (i < last && x >= xs[i + 1]!) i++;
    } else {
      // Backward: a binary search.
      let lo = 0;
      let hi = i;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (xs[mid]! <= x) lo = mid;
        else hi = mid - 1;
      }
      i = lo;
    }
    this.seg = i;
    return i;
  }
}

/** The timeline's points tidied: in order, each later than the one before in both times. */
export function cleanPoints(points: readonly StretchPoint[]): StretchPoint[] {
  const sorted = points.filter((p) => Number.isFinite(p.out) && Number.isFinite(p.src)).sort((a, b) => a.out - b.out);
  const out: StretchPoint[] = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (last && (p.out - last.out < 1e-7 || p.src - last.src < 1e-7)) continue;
    out.push({ out: p.out, src: p.src });
  }
  if (!out.length) out.push({ out: 0, src: 0 });
  return out;
}

function isIdentity(points: readonly StretchPoint[]): boolean {
  return points.every((p) => Math.abs(p.out - p.src) < 1e-7);
}

// ---- The whole job ------------------------------------------------------------------------

/** The audio played to the job's timeline and pitch: `round(length × rate)` frames a channel. */
export function stretchAudio(job: StretchJob, progress: Progress = () => {}): Float32Array[] {
  const rate = job.rate;
  const outN = Math.max(1, Math.round(job.length * rate));
  const chans = job.channels.length ? job.channels.slice(0, 2) : [new Float32Array(0)];
  const pitch = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, Number.isFinite(job.pitch) ? job.pitch : 0));
  const ratio = Math.pow(2, pitch / 12);
  const points = cleanPoints(job.points);
  if (Math.abs(pitch) < 1e-4 && isIdentity(points)) {
    progress(1);
    return chans.map((c) => {
      const o = new Float32Array(outN);
      o.set(c.subarray(0, Math.min(c.length, outN)));
      return o;
    });
  }
  // Stretched by the pitch ratio more (in samples, `ratio` times as long), then read back `ratio` times as fast.
  const shifted = Math.abs(ratio - 1) > 1e-6;
  const zN = shifted ? Math.ceil(outN * ratio) + 64 : outN;
  const map = new Line(
    points.map((p) => p.out * rate * ratio),
    points.map((p) => p.src * rate),
  );
  const share = shifted ? 0.85 : 1;
  const part: Progress = (d) => progress(d * share);
  const z = job.mode === 'beats' ? beats(chans, rate, map, zN, part) : vocoder(chans, rate, map, zN, job.mode, part);
  if (!shifted) {
    progress(1);
    return z;
  }
  const out = z.map((c, i) => {
    const r = resample(c, ratio, outN);
    progress(share + ((1 - share) * (i + 1)) / z.length);
    return r;
  });
  return out;
}

// ---- Finding the hits --------------------------------------------------------------------

/**
 * Where the hits start (sample indexes, rising): the rise in loudness of the
 * audio with its highs lifted, frame by frame (~3 ms), above what is usual
 * around it; each moved back to the quiet just before it. `sensitivity` 0–1.
 */
export function findOnsets(chans: readonly Float32Array[], rate: number, sensitivity = 0.5): number[] {
  const n = chans[0]?.length ?? 0;
  const hop = Math.max(32, Math.round(rate * 0.0029));
  const win = hop * 2;
  const frames = Math.floor((n - win) / hop) + 1;
  if (frames < 4) return [];
  const k = 1 / chans.length;
  const mono = (i: number) => {
    let s = 0;
    for (const c of chans) s += c[i]!;
    return s * k;
  };
  const e = new Float32Array(frames);
  let peak = 0;
  for (let f = 0; f < frames; f++) {
    let s = 0;
    const a = f * hop;
    let prev = mono(a);
    for (let i = a + 1; i < a + win; i++) {
      const x = mono(i);
      const d = x - 0.9 * prev;
      prev = x;
      s += d * d;
    }
    e[f] = s / win;
    if (e[f]! > peak) peak = e[f]!;
  }
  if (peak <= 1e-12) return [];
  const sens = Math.max(0, Math.min(1, sensitivity));
  const db = new Float32Array(frames);
  for (let f = 0; f < frames; f++) db[f] = 10 * Math.log10(Math.max(e[f]!, peak * 1e-9));
  const gate = 10 * Math.log10(peak) - (14 + 40 * sens);
  const look = 3;
  const onset = new Float32Array(frames);
  for (let f = 1; f < frames; f++) {
    let before = Infinity;
    for (let j = Math.max(0, f - look); j < f; j++) before = Math.min(before, db[j]!);
    onset[f] = db[f]! >= gate ? Math.max(0, db[f]! - before) : 0;
  }
  const rise = 3 + (1 - sens) * 12;
  const med = Math.round(0.1 * (rate / hop));
  const minGap = Math.round(0.045 * (rate / hop));
  const found: number[] = [];
  let lastF = -Infinity;
  const around: number[] = [];
  for (let f = 1; f < frames - 1; f++) {
    const v = onset[f]!;
    if (v < rise || v < onset[f - 1]! || v < onset[f + 1]!) continue;
    around.length = 0;
    for (let j = Math.max(0, f - med); j <= Math.min(frames - 1, f + med); j++) around.push(onset[j]!);
    around.sort((a, b) => a - b);
    if (v < around[Math.floor(around.length / 2)]! + rise) continue;
    if (f - lastF < minGap) {
      if (v > onset[lastF]!) {
        found[found.length - 1] = f;
        lastF = f;
      }
      continue;
    }
    found.push(f);
    lastF = f;
  }
  const out: number[] = [];
  for (const f of found) {
    let g = f;
    while (g > 0 && f - g < look + 1 && db[g - 1]! < db[g]!) g--;
    const a = g * hop;
    const b = Math.min(n, (f + 1) * hop + win);
    let pk = 0;
    for (let i = a; i < b; i++) pk = Math.max(pk, Math.abs(mono(i)));
    let at = a;
    while (at < b && Math.abs(mono(at)) < pk * 0.1) at++;
    at = Math.max(0, at - Math.round(rate * 0.001));
    // Onto a zero crossing close by (no click where a piece starts).
    const r = Math.round(rate * 0.0007);
    let best = at;
    for (let i = Math.max(1, at - r); i <= Math.min(n - 1, at + r); i++) {
      if (mono(i - 1) <= 0 && mono(i) > 0 && Math.abs(i - at) < Math.abs(best - at)) best = i;
    }
    if (!out.length || best - out[out.length - 1]! > minGap * hop * 0.5) out.push(best);
  }
  return out;
}

// ---- Beats: pieces at their own speed ----------------------------------------------------

/** Pieces longer than this (seconds) are cut between hits too. */
const MAX_PIECE = 0.11;

function beats(chans: Float32Array[], rate: number, map: Line, zN: number, progress: Progress): Float32Array[] {
  const n = chans[0]!.length;
  const z = chans.map(() => new Float32Array(zN));
  if (n === 0) return z;
  const inv = map.inverse();
  const onsets = findOnsets(chans, rate, 0.6);
  // The cuts: the start, every hit (hard), and soft cuts between hits so no piece is long.
  const cuts: { src: number; hard: boolean }[] = [];
  const marks = [0, ...onsets.filter((o) => o > 0 && o < n), n];
  const maxPiece = Math.round(MAX_PIECE * rate);
  for (let i = 0; i + 1 < marks.length; i++) {
    const a = marks[i]!;
    const b = marks[i + 1]!;
    cuts.push({ src: a, hard: i > 0 });
    const pieces = Math.ceil((b - a) / maxPiece);
    for (let p = 1; p < pieces; p++) cuts.push({ src: Math.round(a + ((b - a) * p) / pieces), hard: false });
  }
  cuts.push({ src: n, hard: true });
  const outAt = cuts.map((c) => Math.round(inv.at(c.src)));
  const XS = Math.round(0.008 * rate);
  const XH = Math.max(1, Math.round(0.002 * rate));
  const X0 = Math.max(1, Math.round(0.0005 * rate));
  // The crossfade at each soft cut (both sides use it).
  const xf = cuts.map((c, i) => {
    if (c.hard || i === 0) return 0;
    const before = c.src - cuts[i - 1]!.src;
    const after = (cuts[i + 1]?.src ?? n) - c.src;
    return Math.max(1, Math.min(XS, Math.floor(before / 3), Math.floor(after / 3)));
  });
  const grain = (o: number, s: number, len: number, fin: number, fout: number) => {
    if (len <= 0) return;
    const fi = Math.max(1, Math.min(fin, len));
    const fo = Math.max(1, Math.min(fout, len));
    const i0 = Math.max(0, -o, -s);
    const i1 = Math.min(len, zN - o, n - s);
    for (let c = 0; c < z.length; c++) {
      const dst = z[c]!;
      const src = chans[c]!;
      for (let i = i0; i < i1; i++) {
        let g = 1;
        if (i < fi) g = (i + 0.5) / fi;
        const r = len - i;
        if (r <= fo) g = Math.min(g, (r - 0.5) / fo);
        dst[o + i]! += src[s + i]! * g;
      }
    }
  };
  const count = cuts.length - 1;
  for (let i = 0; i < count; i++) {
    const s0 = cuts[i]!.src;
    const s1 = cuts[i + 1]!.src;
    const o0 = outAt[i]!;
    const o1 = outAt[i + 1]!;
    if (o1 <= 0 || o0 >= zN) continue;
    const S = s1 - s0;
    const D = o1 - o0;
    if (S <= 0 || D <= 0) continue;
    const hardEnd = cuts[i + 1]!.hard;
    const fin = cuts[i]!.hard ? X0 : i === 0 ? X0 : xf[i]!;
    const xEnd = hardEnd ? 0 : xf[i + 1]!;
    const fEnd = hardEnd ? XH : xEnd;
    if (D <= S) {
      grain(o0, s0, D + xEnd, fin, Math.min(fEnd, Math.floor((D + xEnd) / 2)));
    } else {
      // Longer than the piece: its tail looped (crossfaded) until the next cut.
      const Lw = Math.max(1, Math.min(Math.round(0.06 * rate), Math.round(S * 0.5)));
      const XL = Math.max(1, Math.min(XS, Math.floor(Lw / 2), Math.floor(S / 4)));
      grain(o0, s0, S, fin, XL);
      const from = s0 + S - Lw - XL;
      const end = o0 + D + xEnd;
      for (let g = o0 + S - XL; g < end; g += Lw) {
        const natural = Lw + XL;
        if (g + natural >= end) {
          const len = end - g;
          grain(g, from, len, XL, Math.min(fEnd || XH, Math.floor(len / 2)));
          break;
        }
        grain(g, from, natural, XL, XL);
      }
    }
    if (i % 256 === 0) progress(i / count);
  }
  progress(1);
  return z;
}

// ---- Tones and Complex: the phase vocoder ------------------------------------------------

/** A power of two near `seconds` at `rate`. */
function fftSize(rate: number, seconds: number): number {
  return Math.max(256, Math.pow(2, Math.round(Math.log2(rate * seconds))));
}

function princarg(p: number): number {
  return p - 2 * Math.PI * Math.round(p / (2 * Math.PI));
}

/** Zero outside its knots, straight lines between them. */
function knotAt(us: number[], ds: number[], u: number, from: number): { v: number; i: number } {
  let i = from;
  while (i < us.length - 1 && u >= us[i + 1]!) i++;
  if (u < us[0]! || u > us[us.length - 1]! || us.length < 2) return { v: 0, i };
  const u0 = us[i]!;
  const u1 = us[i + 1]!;
  return { v: ds[i]! + ((u - u0) * (ds[i + 1]! - ds[i]!)) / (u1 - u0 || 1), i };
}

function vocoder(chans: Float32Array[], rate: number, map: Line, zN: number, mode: 'tones' | 'complex', progress: Progress): Float32Array[] {
  const n = chans[0]!.length;
  const stereo = chans.length > 1;
  const L = chans[0]!;
  const R = stereo ? chans[1]! : null;
  const N = fftSize(rate, mode === 'tones' ? 0.085 : 0.043);
  const H = N / 4;
  const half = N / 2;
  const bins = half + 1;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);

  // Complex: zones around each hit where the audio plays at its own speed and phases.
  const zones: { u0: number; u1: number; uT: number; T: number }[] = [];
  const kU: number[] = [];
  const kD: number[] = [];
  if (mode === 'complex') {
    const inv = map.inverse();
    const Zw = half + H;
    let lastU = -Infinity;
    let lastD = 0;
    for (const T of findOnsets(chans, rate, 0.5)) {
      const uT = inv.at(T);
      const u0 = uT - Zw;
      const u1 = uT + Zw;
      if (u1 < 0 || u0 > zN) continue;
      const dl = T - Zw - map.at(u0);
      const dr = T + Zw - map.at(u1);
      // The ramp from the last zone (or nothing) to this one must keep the audio moving forward at a sane speed.
      const rampFrom = Number.isFinite(lastU) ? lastU : u0 - 4 * Zw;
      if (u0 - rampFrom < Zw) continue;
      const orig = map.at(u0) - map.at(rampFrom);
      const now = orig + dl - lastD;
      if (!(orig > 0) || now < 0.3 * orig || now > 3 * orig) continue;
      if (!Number.isFinite(lastU)) {
        kU.push(rampFrom);
        kD.push(0);
      }
      kU.push(u0, u1);
      kD.push(dl, dr);
      zones.push({ u0, u1, uT, T });
      lastU = u1;
      lastD = dr;
    }
    // After the last zone, back to the plain timeline.
    if (zones.length) {
      const end = lastU + 4 * Zw;
      const orig = map.at(end) - map.at(lastU);
      const now = orig - lastD;
      if (orig > 0 && now >= 0.3 * orig && now <= 3 * orig) {
        kU.push(end);
        kD.push(0);
      } else {
        // Can't ramp back: drop the last zone (its knots too).
        zones.pop();
        kU.splice(-2, 2);
        kD.splice(-2, 2);
        if (zones.length) {
          const z = zones[zones.length - 1]!;
          kU.push(z.u1 + 4 * Zw);
          kD.push(0);
        } else {
          kU.length = 0;
          kD.length = 0;
        }
      }
    }
  }
  let zoneI = 0;
  let knotI = 0;
  /** Where frame centre `u` (output samples) reads the original, and whether it is inside a hit's zone. */
  const read = (u: number): { c: number; keep: boolean } => {
    while (zoneI < zones.length && zones[zoneI]!.u1 < u) zoneI++;
    const z = zones[zoneI];
    if (z && u >= z.u0 && u <= z.u1) return { c: Math.round(z.T + (u - z.uT)), keep: true };
    if (!kU.length) return { c: Math.round(map.at(u)), keep: false };
    const k = knotAt(kU, kD, u, knotI);
    knotI = k.i;
    return { c: Math.round(map.at(u) + k.v), keep: false };
  };

  const zL = new Float32Array(zN);
  const zR = R ? new Float32Array(zN) : null;
  const wsum = new Float32Array(zN);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const pre = new Float64Array(N);
  const pim = new Float64Array(N);
  // This frame's spectra by channel, the mono reference's phase and magnitude, the last frame's output phases.
  const aRe = new Float64Array(bins);
  const aIm = new Float64Array(bins);
  const bRe = new Float64Array(bins);
  const bIm = new Float64Array(bins);
  const mag = new Float64Array(bins);
  const ph = new Float64Array(bins);
  const pph = new Float64Array(bins);
  const outPh = new Float64Array(bins);
  const prevOut = new Float64Array(bins);
  const freq = new Float64Array(bins);
  const peaks = new Int32Array(bins);
  let fresh = true;

  const sample = (x: Float32Array, i: number) => (i >= 0 && i < n ? x[i]! : 0);
  const first = -Math.ceil(half / H) - 1;
  const last = Math.ceil((zN + half) / H) + 1;
  const total = last - first;
  for (let j = first; j <= last; j++) {
    const u = j * H;
    const { c, keep } = read(u);
    const a = c - half;
    const p = c - H - half;
    if (R) {
      for (let i = 0; i < N; i++) {
        const w = win[i]!;
        re[i] = sample(L, a + i) * w;
        im[i] = sample(R, a + i) * w;
        pre[i] = (sample(L, p + i) + sample(R, p + i)) * 0.5 * w;
        pim[i] = 0;
      }
      fft(re, im);
      fft(pre, pim);
      for (let k = 0; k < bins; k++) {
        const m = (N - k) % N;
        aRe[k] = (re[k]! + re[m]!) * 0.5;
        aIm[k] = (im[k]! - im[m]!) * 0.5;
        bRe[k] = (im[k]! + im[m]!) * 0.5;
        bIm[k] = -(re[k]! - re[m]!) * 0.5;
        const mr = (aRe[k]! + bRe[k]!) * 0.5;
        const mi = (aIm[k]! + bIm[k]!) * 0.5;
        mag[k] = Math.sqrt(mr * mr + mi * mi);
        ph[k] = Math.atan2(mi, mr);
        pph[k] = Math.atan2(pim[k]!, pre[k]!);
      }
    } else {
      // One channel: this frame and the one a hop before in one transform.
      for (let i = 0; i < N; i++) {
        const w = win[i]!;
        re[i] = sample(L, a + i) * w;
        im[i] = sample(L, p + i) * w;
      }
      fft(re, im);
      for (let k = 0; k < bins; k++) {
        const m = (N - k) % N;
        aRe[k] = (re[k]! + re[m]!) * 0.5;
        aIm[k] = (im[k]! - im[m]!) * 0.5;
        const pr = (im[k]! + im[m]!) * 0.5;
        const pi = -(re[k]! - re[m]!) * 0.5;
        mag[k] = Math.sqrt(aRe[k]! * aRe[k]! + aIm[k]! * aIm[k]!);
        ph[k] = Math.atan2(aIm[k]!, aRe[k]!);
        pph[k] = Math.atan2(pi, pr);
      }
    }

    if (fresh || keep) {
      for (let k = 0; k < bins; k++) outPh[k] = ph[k]!;
      fresh = false;
    } else {
      for (let k = 0; k < bins; k++) {
        const omega = (2 * Math.PI * k) / N;
        freq[k] = omega + princarg(ph[k]! - pph[k]! - omega * H) / H;
      }
      // Peaks: louder than two bins either side.
      let top = 0;
      for (let k = 0; k < bins; k++) if (mag[k]! > top) top = mag[k]!;
      const floor = top * 1e-6;
      let np = 0;
      for (let k = 2; k < bins - 2; k++) {
        const m = mag[k]!;
        if (m > floor && m > mag[k - 1]! && m >= mag[k + 1]! && m > mag[k - 2]! && m >= mag[k + 2]!) peaks[np++] = k;
      }
      if (np === 0) {
        for (let k = 0; k < bins; k++) outPh[k] = prevOut[k]! + freq[k]! * H;
      } else {
        // Each peak moves on by its own frequency; the bins around it keep their phase against it.
        let start = 0;
        for (let q = 0; q < np; q++) {
          const pk = peaks[q]!;
          let end = bins - 1;
          if (q + 1 < np) {
            const nx = peaks[q + 1]!;
            end = pk;
            for (let k = pk + 1; k < nx; k++) if (mag[k]! < mag[end]!) end = k;
          }
          const o = prevOut[pk]! + freq[pk]! * H;
          const base = ph[pk]!;
          for (let k = start; k <= end; k++) outPh[k] = o + (ph[k]! - base);
          start = end + 1;
        }
      }
    }
    // Turn each channel's bins by the mono reference's change, so the stereo image holds.
    for (let k = 0; k < bins; k++) {
      prevOut[k] = princarg(outPh[k]!);
      if (k === 0 || k === half) continue;
      const th = outPh[k]! - ph[k]!;
      const cs = Math.cos(th);
      const sn = Math.sin(th);
      const ar = aRe[k]!;
      const ai = aIm[k]!;
      aRe[k] = ar * cs - ai * sn;
      aIm[k] = ar * sn + ai * cs;
      if (R) {
        const br = bRe[k]!;
        const bi = bIm[k]!;
        bRe[k] = br * cs - bi * sn;
        bIm[k] = br * sn + bi * cs;
      }
    }
    // Back to sound: both channels in one inverse transform (L real, R imaginary), as conj(FFT(conj(Z))) / N.
    for (let k = 0; k < bins; k++) {
      const ar = aRe[k]!;
      const ai = k === 0 || k === half ? 0 : aIm[k]!;
      const br = R ? bRe[k]! : 0;
      const bi = R && k !== 0 && k !== half ? bIm[k]! : 0;
      re[k] = ar - bi;
      im[k] = -(ai + br);
      if (k > 0 && k < half) {
        re[N - k] = ar + bi;
        im[N - k] = -(-ai + br);
      }
    }
    fft(re, im);
    const o = u - half;
    const i0 = Math.max(0, -o);
    const i1 = Math.min(N, zN - o);
    for (let i = i0; i < i1; i++) {
      const w = win[i]!;
      zL[o + i]! += (re[i]! / N) * w;
      if (zR) zR[o + i]! += (-im[i]! / N) * w;
      wsum[o + i]! += w * w;
    }
    if ((j - first) % 128 === 0) progress((j - first) / total);
  }
  for (let i = 0; i < zN; i++) {
    const s = wsum[i]!;
    const g = s > 1e-3 ? 1 / s : 0;
    zL[i]! *= g;
    if (zR) zR[i]! *= g;
  }
  progress(1);
  return zR ? [zL, zR] : [zL];
}

// ---- Reading back faster or slower (the pitch) -------------------------------------------

const TAPS = 12;
const TABLE = 512;
/** Fractions of a sample the resampler's filters are made for. */
const PHASES = 2048;

/** `x` read `step` times as fast, `outN` samples, through a windowed-sinc filter (no folding highs when going up). */
export function resample(x: Float32Array, step: number, outN: number): Float32Array {
  const out = new Float32Array(outN);
  const fc = Math.min(1, 1 / step) * 0.96;
  const W = Math.ceil(TAPS / fc);
  // The filter, sampled finely from 0 to W.
  const size = W * TABLE + 2;
  const h = new Float32Array(size);
  for (let k = 0; k < size; k++) {
    const t = k / TABLE;
    if (t >= W) continue;
    const s = t === 0 ? 1 : Math.sin(Math.PI * fc * t) / (Math.PI * fc * t);
    // Blackman window.
    const r = 0.5 + (0.5 * t) / W;
    const bw = 0.42 - 0.5 * Math.cos(2 * Math.PI * r) + 0.08 * Math.cos(4 * Math.PI * r);
    h[k] = fc * s * bw;
  }
  // A ready filter for each of PHASES fractions of a sample (tap m reads x[i0 - W + 1 + m]).
  const T2 = 2 * W;
  const bank = new Float32Array((PHASES + 1) * T2);
  const tableAt = (d: number) => {
    const k = Math.floor(d * TABLE);
    if (k + 1 >= size) return 0;
    const f = d * TABLE - k;
    return h[k]! + (h[k + 1]! - h[k]!) * f;
  };
  for (let p = 0; p <= PHASES; p++) {
    const f = p / PHASES;
    for (let m = 0; m < T2; m++) bank[p * T2 + m] = tableAt(Math.abs(m - (W - 1) - f));
  }
  const n = x.length;
  for (let t = 0; t < outN; t++) {
    const pos = t * step;
    const i0 = Math.floor(pos);
    const off = Math.round((pos - i0) * PHASES) * T2;
    const base = i0 - W + 1;
    let sum = 0;
    if (base >= 0 && base + T2 <= n) {
      for (let m = 0; m < T2; m++) sum += x[base + m]! * bank[off + m]!;
    } else {
      for (let m = 0; m < T2; m++) {
        const j = base + m;
        if (j >= 0 && j < n) sum += x[j]! * bank[off + m]!;
      }
    }
    out[t] = sum;
  }
  return out;
}
