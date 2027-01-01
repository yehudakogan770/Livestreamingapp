// Lumora Synth in plain TypeScript: renders one note of a patch sample by
// sample, following the browser's nodes (play.ts) step by step: the same wave
// tables, the Web Audio biquad formulas, the engine's envelopes (the Env class
// itself), the stereo panner's equal-power law. Used where there is no Web
// Audio: the tests, the tool that makes the preset library (levels, sorting
// out presets that sound alike or badly) and the keyboard export.

import { Env, mtof, type Adsr } from '../voice';
import {
  baseCutoff,
  driveAmount,
  envAmount,
  filterQ,
  lfoRate,
  unisonVoiceLevel,
  unisonVoice,
  type Lfo,
  type Osc,
  type Patch,
  type Wave,
} from './patch';
import { HARMONICS, noiseSamples, series, unisonPhase } from './waves';
import { DC_CUT, DC_Q, hasFm } from './play';
import { fixedDelta, lfoShape, noteRandom } from './mod';
import { tableSeries } from './wavetables';
import type { Series } from './waves';
import { GRAIN_DSP } from './grainDsp';
import { grainSource } from './grainSources';

/** One note of a recorded sound, as the sampler would play it (for the Brass, Strings and Bass layers). */
export interface SampleNote {
  /** The sample's channels at `rate`, from where the sound starts. */
  channels: Float32Array[];
  rate: number;
  /** Playback speed (pitch shift). */
  speed: number;
  /** Loop start and end in frames, if looped. */
  loop?: [number, number];
  /** Seconds of fade on release. */
  release: number;
  /** Recorded at one strength only: soft notes are darkened as the sampler does. */
  oneLayer: boolean;
}

export type SampleProvider = (sound: string, pitch: number, vel: number) => SampleNote | undefined;

export interface RenderOptions {
  sampleRate?: number;
  /** Seconds rendered. */
  seconds?: number;
  /** Seconds the key is held (then released). */
  hold?: number;
  /** Tempo for synced LFOs. */
  bpm?: number;
  layers?: SampleProvider;
}

export interface Rendered {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

// ---- Wave tables (as the browser's band-limited oscillators) -------------------------

const TABLE = 4096;
const COS = new Float32Array(TABLE);
const SIN = new Float32Array(TABLE);
for (let i = 0; i < TABLE; i++) {
  COS[i] = Math.cos((2 * Math.PI * i) / TABLE);
  SIN[i] = Math.sin((2 * Math.PI * i) / TABLE);
}

/** Harmonic counts tables are made for (each note uses the largest that stays under half the sample rate). */
const STEPS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 448, 512, 640, 768, 896, 1024];
const tables = new Map<string, Float32Array>();

function table(wave: Exclude<Wave, 'noise'>, phase: number, f: number, sr: number): Float32Array {
  return tableFor(series(wave, phase), `${wave}@${phase}`, f, sr);
}

/** A wavetable oscillator's table (its position fixed for the note). */
function wtTable(o: Osc, phase: number, f: number, sr: number): Float32Array | undefined {
  const s = tableSeries(o.table!, o.pos ?? 0, o.warp ?? 'none', o.warpAmt ?? 0, phase);
  return s ? tableFor(s, `t:${o.table}@${o.pos ?? 0}|${o.warp ?? 'none'}:${o.warpAmt ?? 0}|${phase}`, f, sr) : undefined;
}

function tableFor(s: Series, name: string, f: number, sr: number): Float32Array {
  const most = Math.min(s.imag.length - 1, HARMONICS, Math.max(1, Math.floor(sr / 2 / f)));
  let n = 1;
  for (const x of STEPS) if (x <= most) n = x;
  n = Math.min(n, s.imag.length - 1);
  const key = `${name}#${n}`;
  let tb = tables.get(key);
  if (!tb) {
    // One cycle, with one extra point for interpolation.
    tb = new Float32Array(TABLE + 1);
    const acc = new Float64Array(TABLE);
    for (let k = 1; k <= n; k++) {
      const re = s.real[k] ?? 0;
      const im = s.imag[k] ?? 0;
      if (re === 0 && im === 0) continue;
      for (let j = 0, idx = 0; j < TABLE; j++, idx = (idx + k) & (TABLE - 1)) acc[j]! += re * COS[idx]! + im * SIN[idx]!;
    }
    for (let j = 0; j < TABLE; j++) tb[j] = acc[j]!;
    tb[TABLE] = tb[0]!;
    tables.set(key, tb);
  }
  return tb;
}

function lookup(tb: Float32Array, phase: number): number {
  const x = (phase - Math.floor(phase)) * TABLE;
  const i = x | 0;
  return tb[i]! + (tb[i + 1]! - tb[i]!) * (x - i);
}

// ---- Envelopes (the engine's own Env, on a param that only remembers) ---------------

const NO_PARAM = {
  setValueAtTime() {},
  linearRampToValueAtTime() {},
  setTargetAtTime() {},
  cancelScheduledValues() {},
} as unknown as AudioParam;

function env(base: number, peak: number, sustain: number, e: Adsr, release: number): Env {
  const v = new Env(NO_PARAM, 0, base, peak, sustain, e.a, e.d, e.r);
  v.release(release);
  return v;
}

// ---- LFOs (the browser's oscillator shapes, starting at the note) -----------------

function lfoValue(l: Lfo, phase: number): number {
  return lfoShape(l, phase);
}

function lfoGain(l: Lfo, depth: number, t: number): number {
  if (l.delay <= 0) return depth;
  if (t < l.delay) return 0;
  return depth * Math.min(1, (t - l.delay) / 0.4);
}

// ---- Biquad (the Web Audio formulas) ---------------------------------------------------

class Biquad {
  b0 = 1;
  b1 = 0;
  b2 = 0;
  a1 = 0;
  a2 = 0;
  x1 = [0, 0];
  x2 = [0, 0];
  y1 = [0, 0];
  y2 = [0, 0];
  constructor(
    readonly type: 'lp' | 'hp' | 'bp' | 'notch',
    readonly q: number,
    readonly sr: number,
  ) {}
  set(freq: number) {
    const nyq = this.sr / 2;
    // As Web Audio: a low pass at or over Nyquist passes everything (a high pass blocks everything).
    if ((this.type === 'lp' || this.type === 'hp') && freq >= nyq) {
      const pass = this.type === 'lp' ? 1 : 0;
      this.b0 = pass;
      this.b1 = this.b2 = this.a1 = this.a2 = 0;
      return;
    }
    const f = Math.max(freq, 10) / nyq;
    const w0 = Math.PI * f;
    const cw = Math.cos(w0);
    const sw = Math.sin(w0);
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    if (this.type === 'notch') {
      const alpha = sw / (2 * Math.max(this.q, 1e-4));
      b0 = 1;
      b1 = -2 * cw;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cw;
      a2 = 1 - alpha;
    } else if (this.type === 'bp') {
      const alpha = sw / (2 * Math.max(this.q, 1e-4));
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cw;
      a2 = 1 - alpha;
    } else {
      const alpha = sw / (2 * Math.pow(10, this.q / 20));
      a0 = 1 + alpha;
      a1 = -2 * cw;
      a2 = 1 - alpha;
      if (this.type === 'lp') {
        b0 = (1 - cw) / 2;
        b1 = 1 - cw;
        b2 = (1 - cw) / 2;
      } else {
        b0 = (1 + cw) / 2;
        b1 = -(1 + cw);
        b2 = (1 + cw) / 2;
      }
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }
  run(ch: number, x: number): number {
    const y = this.b0 * x + this.b1 * this.x1[ch]! + this.b2 * this.x2[ch]! - this.a1 * this.y1[ch]! - this.a2 * this.y2[ch]!;
    this.x2[ch] = this.x1[ch]!;
    this.x1[ch] = x;
    this.y2[ch] = this.y1[ch]!;
    this.y1[ch] = y;
    return y;
  }
}

// ---- One oscillator voice -----------------------------------------------------------

interface OscVoice {
  tb: Float32Array;
  f: number;
  /** Fixed detune as a frequency factor. */
  det: number;
  phase: number;
  gl: number;
  gr: number;
  fm?: { tb: Float32Array; ratio: number; phase: number; peak: number; sus: number; tau: number };
  pwm?: { width: number; amt: number; rate: number };
}

/** Panner gains for a mono input (equal power). */
function panGains(pan: number): [number, number] {
  if (pan === 0) return [1, 1];
  const x = ((Math.max(-1, Math.min(1, pan)) + 1) / 2) * (Math.PI / 2);
  return [Math.cos(x), Math.sin(x)];
}

/** Render one note of `patch` at `pitch` and velocity `vel` (0-1): the voice's output before the engine's level. */
export function renderNote(patch: Patch, pitch: number, vel: number, opts: RenderOptions = {}): Rendered {
  const sr = opts.sampleRate ?? 44100;
  const seconds = opts.seconds ?? 2;
  const hold = opts.hold ?? Math.min(1, seconds);
  const bpm = opts.bpm ?? 128;
  const n = Math.round(seconds * sr);
  const L = new Float32Array(n);
  const R = new Float32Array(n);

  // Oscillators.
  const voices: OscVoice[] = [];
  let stereo = false;
  const notes = patch.chord && patch.chord.length > 0 ? patch.chord : [0];
  const chordLevel = 1 / Math.sqrt(notes.length);
  for (const o of patch.osc) {
    if (o.level <= 0 || (o.wave === 'noise' && !o.table)) continue;
    for (const nn of notes) {
      for (let u = 0; u < o.unison; u++) {
        const uv = unisonVoice(o, u);
        const pan = Math.round(uv.pan * 10) / 10;
        if (pan !== 0) stereo = true;
        const [gl, gr] = panGains(pan);
        const lvl = unisonVoiceLevel(o, u) * chordLevel;
        const f = mtof(pitch + o.semi + nn);
        const ph = unisonPhase(o.table ? 'saw' : o.wave, u);
        const tb = (o.table ? wtTable(o, ph, f, sr) : undefined) ?? table(o.wave === 'noise' ? 'sine' : o.wave, ph, f, sr);
        const v: OscVoice = { tb, f, det: Math.pow(2, (o.cents + uv.cents) / 1200), phase: 0, gl: gl * lvl, gr: gr * lvl };
        if (o.fm && o.fm.index > 0) {
          const dev = f * o.fm.ratio;
          v.fm = { tb: table('sine', 0, f * o.fm.ratio, sr), ratio: o.fm.ratio, phase: 0, peak: o.fm.index * dev, sus: o.fm.index * o.fm.sustain * dev, tau: Math.max(o.fm.decay, 0.005) / 4 };
        }
        if (o.pwm && (o.wave === 'saw' || o.wave === 'softsaw')) v.pwm = { width: o.pwm.width, amt: o.pwm.depth > 0 ? Math.min(o.pwm.depth, o.pwm.width - 0.03) : 0, rate: o.pwm.rate };
        voices.push(v);
      }
    }
  }
  if (patch.sub && patch.sub.level > 0) {
    const f = mtof(pitch - 12 * patch.sub.octave);
    voices.push({ tb: table(patch.sub.wave, 0, f, sr), f, det: 1, phase: 0, gl: patch.sub.level, gr: patch.sub.level });
  }

  const noiseLevel = (patch.noise?.level ?? 0) + patch.osc.filter((o) => o.wave === 'noise' && !o.table).reduce((a, o) => a + o.level, 0);
  const noise = noiseLevel > 0 ? noiseSamples(sr) : null;
  const noiseDecay = patch.noise?.decay ?? 0;

  // Recorded layers.
  const layers: { note: SampleNote; level: number; env: Env; lp?: Biquad }[] = [];
  if (patch.layers && opts.layers) {
    for (const l of patch.layers) {
      const note = opts.layers(l.sound, pitch + l.semi, vel);
      if (!note) continue;
      if (note.channels.length > 1) stereo = true;
      const e = env(0, 1, 1, { a: 0.002, d: 0.01, s: 1, r: Math.max(note.release, 0.02) }, hold);
      let lp: Biquad | undefined;
      if (note.oneLayer && vel < 0.8) {
        lp = new Biquad('lp', 0.5, sr);
        lp.set(20000 * Math.pow(2, -(0.8 - vel) * 5));
      }
      layers.push({ note, level: l.level, env: e, lp });
    }
  }

  // The granular engine (its source must be loaded: a synth preset's always is), with the note-long modulation.
  const grain = renderGrains(patch, pitch, vel, sr, n);
  if (grain) stereo = true;

  // Pitch modulation (cents).
  const pe = patch.pitch && patch.pitch.semis !== 0 && patch.pitch.time > 0 ? patch.pitch : undefined;
  const pitchLfos = patch.lfo.filter((l) => l.target === 'pitch' && l.depth !== 0);

  // Filter.
  const f = patch.filter;
  const filters: Biquad[] = [];
  let cutoff = 0;
  let fenvAmt = 0;
  let fenv: Env | null = null;
  const filterLfos = patch.lfo.filter((l) => l.target === 'filter' && l.depth !== 0);
  // The reference renderer plays the low, high and band pass and the notch (the comb and formant filters are the browser's only).
  if (f.type === 'lp' || f.type === 'hp' || f.type === 'bp' || f.type === 'notch') {
    cutoff = baseCutoff(f, pitch, vel);
    const stages = f.slope === 24 ? 2 : 1;
    const q = f.type === 'notch' ? 0.4 + f.res * 8 : filterQ(f);
    for (let i = 0; i < stages; i++) filters.push(new Biquad(f.type, f.type === 'bp' || f.type === 'notch' ? q : stages === 2 ? q / 2 : q, sr));
    fenvAmt = envAmount(f, vel) * 1200;
    if (fenvAmt !== 0) fenv = env(0, fenvAmt, fenvAmt * patch.fenv.s, patch.fenv, hold);
    for (const bq of filters) bq.set(cutoff);
  }
  let dc: Biquad | null = null;
  if (hasFm(patch)) {
    dc = new Biquad('hp', DC_Q, sr);
    dc.set(DC_CUT);
  }
  const drive = f.drive > 0 ? driveAmount(f) : 0;
  const driveNorm = drive ? Math.tanh(drive) : 1;
  const pre = 0.5 + f.drive;
  const post = 1 / (0.5 + f.drive * 0.6);

  const amp = env(0, 1, patch.amp.s, patch.amp, hold);
  const ampLfos = patch.lfo.filter((l) => l.target === 'amp' && l.depth !== 0);
  const panLfos = patch.lfo.filter((l) => l.target === 'pan' && l.depth !== 0);

  const monoIn = !stereo;
  const BLOCK = 16;
  let detFactor = 1;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if (i % BLOCK === 0) {
      let cents = 0;
      if (pe) cents += pe.rise ? pe.semis * 100 * Math.min(1, t / pe.time) : pe.semis * 100 * Math.exp(-t / (pe.time / 4));
      for (const l of pitchLfos) cents += lfoGain(l, l.depth, t) * lfoValue(l, t * lfoRate(l, bpm));
      detFactor = Math.pow(2, cents / 1200);
      if (filters.length) {
        let fc = fenv ? fenv.valueAt(t) : 0;
        for (const l of filterLfos) fc += lfoGain(l, l.depth * 1200, t) * lfoValue(l, t * lfoRate(l, bpm));
        const freq = cutoff * Math.pow(2, fc / 1200);
        for (const bq of filters) bq.set(freq);
      }
    }
    let l = 0;
    let r = 0;
    for (const v of voices) {
      const det = detFactor * v.det;
      let freq = v.f * det;
      if (v.fm) {
        const fm = v.fm;
        const dev = fm.sus + (fm.peak - fm.sus) * Math.exp(-t / fm.tau);
        const m = lookup(fm.tb, fm.phase);
        fm.phase += (v.f * fm.ratio * det) / sr;
        freq += dev * m;
      }
      let x = lookup(v.tb, v.phase);
      if (v.pwm) {
        const w = v.pwm.width + v.pwm.amt * lfoShape({ shape: 'triangle' }, t * v.pwm.rate);
        x -= lookup(v.tb, v.phase - w * det);
      }
      v.phase += freq / sr;
      if (v.phase > 1e6) v.phase -= Math.floor(v.phase);
      l += x * v.gl;
      r += x * v.gr;
    }
    if (noise) {
      const g = noiseDecay > 0 ? noiseLevel * Math.exp(-t / (noiseDecay / 4)) : noiseLevel;
      const x = noise[i % noise.length]! * g;
      l += x;
      r += x;
    }
    for (const ly of layers) {
      const nt = ly.note;
      let pos = t * nt.rate * nt.speed;
      const len = nt.channels[0]!.length;
      if (nt.loop && pos >= nt.loop[1]) pos = nt.loop[0] + ((pos - nt.loop[0]) % (nt.loop[1] - nt.loop[0]));
      if (pos >= len - 1) continue;
      const j = pos | 0;
      const fr = pos - j;
      const g = ly.env.valueAt(t) * ly.level;
      const c0 = nt.channels[0]!;
      const c1 = nt.channels[1] ?? c0;
      let a = (c0[j]! + (c0[j + 1]! - c0[j]!) * fr) * g;
      let b = (c1[j]! + (c1[j + 1]! - c1[j]!) * fr) * g;
      if (ly.lp) {
        a = ly.lp.run(0, a);
        b = ly.lp.run(1, b);
      }
      l += a;
      r += b;
    }
    if (grain) {
      l += grain.L[i]!;
      r += grain.R[i]!;
    }
    if (dc) {
      l = dc.run(0, l);
      r = dc.run(1, r);
    }
    if (drive) {
      l = Math.tanh(drive * Math.max(-1, Math.min(1, l * pre))) / driveNorm * post;
      r = Math.tanh(drive * Math.max(-1, Math.min(1, r * pre))) / driveNorm * post;
    }
    for (const bq of filters) {
      l = bq.run(0, l);
      r = bq.run(1, r);
    }
    let g = amp.valueAt(t);
    for (const lf of ampLfos) {
      const d = Math.min(1, lf.depth);
      g *= 1 - d / 2 + lfoGain(lf, d / 2, t) * lfoValue(lf, t * lfoRate(lf, bpm));
    }
    l *= g;
    r *= g;
    for (const lf of panLfos) {
      const p = Math.max(-1, Math.min(1, lfoGain(lf, Math.min(1, lf.depth), t) * lfoValue(lf, t * lfoRate(lf, bpm))));
      if (monoIn) {
        const [gl, gr] = panGains(p === 0 ? 1e-9 : p);
        const m = l;
        l = m * gl;
        r = m * gr;
      } else if (p <= 0) {
        const x = ((p + 1) * Math.PI) / 2;
        const nl = l + r * Math.cos(x);
        r = r * Math.sin(x);
        l = nl;
      } else {
        const x = (p * Math.PI) / 2;
        const nr = r + l * Math.sin(x);
        l = l * Math.cos(x);
        r = nr;
      }
    }
    L[i] = l * patch.gain;
    R[i] = r * patch.gain;
  }
  return { left: L, right: R, sampleRate: sr };
}

/** The grains of one note of `patch` (before the filter and amp), or null when it has none or its sound isn't loaded. */
export function renderGrains(patch: Patch, pitch: number, vel: number, sr: number, n: number): { L: Float32Array; R: Float32Array } | null {
  const g = patch.grain;
  if (!g) return null;
  const src = grainSource(g.source);
  if (!src) return null;
  const note = { velocity: vel, pitch, random: (patch.mod ?? []).some((r) => r.source === 'random' && !r.off) ? noteRandom() : 0 };
  const fx = (k: string) => (patch.mod ? fixedDelta(patch, `grain.${k}`, note) : 0);
  const seed = (Math.floor((noteRandom() + 1) * 1e6) * 131 + pitch * 7919) >>> 0;
  const v = GRAIN_DSP.makeVoice(sr, src, { shape: g.shape, mode: g.mode, snap: g.snap, seed, rootHz: mtof(src.root) });
  const params = {
    position: g.position + fx('position'),
    scan: g.scan + fx('scan'),
    spray: g.spray + fx('spray'),
    size: g.size + fx('size'),
    density: g.density + fx('density'),
    pitchSpray: g.pitchSpray + fx('pitchSpray'),
    spread: g.spread + fx('spread'),
    reverse: g.reverse + fx('reverse'),
    level: g.level + fx('level'),
    detune: g.semi * 100 + fx('semi') + (g.mode === 'fixed' ? 0 : (pitch - src.root) * 100),
    freeze: g.freeze ? 1 : 0,
  };
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let at = 0; at < n; at += 128) {
    const m = Math.min(128, n - at);
    v.process(L.subarray(at, at + m), R.subarray(at, at + m), m, params);
  }
  return { L, R };
}

/** Seconds a note of `patch` takes to fall silent after release (for how long to render). */
export function releaseTime(p: Patch): number {
  return Math.max(p.amp.r, 0.02) * 1.4;
}
