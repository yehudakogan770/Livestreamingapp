// The drum kits: every hit is synthesized once into an AudioBuffer (in plain
// JavaScript, sample by sample) and kept, so a busy beat costs one buffer
// player per hit. The keys follow the General MIDI drum map that Yamaha
// keyboards use, plus Lumora's extra sounds (risers, impacts, shouts) on keys
// 84–100.

import { clamp, rng } from './voice';

// ---- What each kit sounds like --------------------------------------------

export interface KickSpec {
  /** Pitch at the hit and where it falls to (Hz). */
  f0: number;
  f1: number;
  /** Seconds for the pitch to fall. */
  sweep: number;
  /** Seconds at full level before the decay. */
  hold: number;
  /** Seconds to die away. */
  decay: number;
  /** Beater click, 0–1. */
  click: number;
  /** Distortion, 0–1. */
  drive: number;
  /** Drum shell (acoustic kicks), 0–1. */
  shell?: number;
}

export interface SnareSpec {
  tone: number;
  /** The second drum mode, as a ratio of the first. */
  tone2: number;
  toneDecay: number;
  noiseDecay: number;
  /** The snare wires' band (Hz). */
  hp: number;
  lp: number;
  /** Drum tone against wires, 0–1. */
  toneMix: number;
  snap: number;
  drive: number;
}

export interface ClapSpec {
  bp: number;
  q: number;
  decay: number;
  bursts: number;
  spacing: number;
}

export interface HatSpec {
  /** Pitch of the metal (1 = TR-808). */
  scale: number;
  hp: number;
  closed: number;
  pedal: number;
  open: number;
  /** Noise against metal, 0–1. */
  noise: number;
}

export interface TomSpec {
  base: number;
  decay: number;
  noise: number;
  /** How far the pitch falls at the hit (0.3 = from 30% higher). */
  sweep: number;
}

export interface CymSpec {
  crash: number;
  ride: number;
  noise: number;
}

export interface KitSpec {
  kick: KickSpec;
  kick2: KickSpec;
  snare: SnareSpec;
  snare2: SnareSpec;
  clap: ClapSpec;
  hat: HatSpec;
  tom: TomSpec;
  cym: CymSpec;
  /** Electronic kits get electronic percussion (808 cowbell and claves). */
  electronic: boolean;
}

/** The names of the keys a kit plays. */
export const DRUM_NOTE_NAMES: Record<number, string> = {
  25: 'Snare roll',
  26: 'Finger snap',
  27: 'High Q',
  28: 'Slap',
  29: 'Scratch push',
  30: 'Scratch pull',
  31: 'Sticks',
  32: 'Square click',
  33: 'Metronome click',
  34: 'Metronome bell',
  35: 'Kick 2',
  36: 'Kick',
  37: 'Side stick',
  38: 'Snare',
  39: 'Clap',
  40: 'Snare 2',
  41: 'Low floor tom',
  42: 'Closed hat',
  43: 'High floor tom',
  44: 'Pedal hat',
  45: 'Low tom',
  46: 'Open hat',
  47: 'Low-mid tom',
  48: 'High-mid tom',
  49: 'Crash',
  50: 'High tom',
  51: 'Ride',
  52: 'China cymbal',
  53: 'Ride bell',
  54: 'Tambourine',
  55: 'Splash',
  56: 'Cowbell',
  57: 'Crash 2',
  58: 'Vibraslap',
  59: 'Ride 2',
  60: 'Bongo high',
  61: 'Bongo low',
  62: 'Conga mute',
  63: 'Conga high',
  64: 'Conga low',
  65: 'Timbale high',
  66: 'Timbale low',
  67: 'Agogo high',
  68: 'Agogo low',
  69: 'Cabasa',
  70: 'Maracas',
  71: 'Whistle short',
  72: 'Whistle long',
  73: 'Guiro short',
  74: 'Guiro long',
  75: 'Claves',
  76: 'Wood block high',
  77: 'Wood block low',
  78: 'Cuica mute',
  79: 'Cuica open',
  80: 'Triangle mute',
  81: 'Triangle open',
  84: 'Riser',
  85: 'Downlifter',
  86: 'Impact',
  87: 'Reverse cymbal',
  88: 'Laser',
  89: 'Scratch',
  90: 'Air horn',
  91: '"Hey!"',
  92: '"Yeah"',
  93: 'Siren',
  94: 'Snap',
  95: 'Build-up snare',
  96: 'Sub drop',
  97: 'Short riser',
  98: 'Tape stop',
  99: 'Glitch',
  100: 'Big clap',
};

/**
 * Keys that cut each other off on the same track, as on a real kit: a closed
 * or pedal hat stops a ringing open hat (and the same for the short and long
 * whistle, guiro, cuica and triangle).
 */
export const EXCLUSIVE: Record<number, number> = {
  42: 1,
  44: 1,
  46: 1,
  71: 2,
  72: 2,
  73: 3,
  74: 3,
  78: 4,
  79: 4,
  80: 5,
  81: 5,
  29: 6,
  30: 6,
};

/** Keys whose length follows the note (risers, reverse cymbal, build-up snare). */
const STRETCHY: Record<number, number> = { 84: 4, 85: 2, 87: 2, 95: 4 };

// ---- Small sample-by-sample tools ------------------------------------------

type FilterType = 'lp' | 'hp' | 'bp' | 'peak';

/** A two-pole filter (the classic audio-EQ-cookbook recipes). */
class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  constructor(private readonly sr: number) {}

  set(type: FilterType, freq: number, q = Math.SQRT1_2, gainDb = 0): this {
    const w = (2 * Math.PI * clamp(freq, 10, this.sr * 0.47)) / this.sr;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * Math.max(q, 0.05));
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    if (type === 'lp') {
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else if (type === 'hp') {
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else if (type === 'bp') {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else {
      const A = Math.pow(10, gainDb / 40);
      b0 = 1 + alpha * A;
      b1 = -2 * cos;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cos;
      a2 = 1 - alpha / A;
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }

  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

const TAU = Math.PI * 2;

/** Falls to −60 dB over `decay` seconds. */
function fall(t: number, decay: number): number {
  return Math.exp((-6.9 * t) / Math.max(decay, 0.001));
}

/** A sawtooth without the harsh aliasing of a plain ramp (polyBLEP). */
class Saw {
  private phase = 0;
  constructor(
    private readonly sr: number,
    start = 0,
  ) {
    this.phase = start;
  }
  next(freq: number): number {
    const dt = clamp(freq / this.sr, 0, 0.5);
    this.phase += dt;
    if (this.phase >= 1) this.phase -= 1;
    const p = this.phase;
    let y = 2 * p - 1;
    if (p < dt) {
      const x = p / dt;
      y -= x + x - x * x - 1;
    } else if (p > 1 - dt) {
      const x = (p - 1) / dt;
      y -= x * x + x + x + 1;
    }
    return y;
  }
}

/** The six square waves of the TR-808's cymbal and hats. */
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];

class Metal {
  private readonly phases = METAL.map(() => 0);
  private readonly incs: number[];
  constructor(sr: number, scale: number) {
    this.incs = METAL.map((f) => (f * scale) / sr);
  }
  next(): number {
    let y = 0;
    for (let i = 0; i < 6; i++) {
      let p = (this.phases[i] ?? 0) + (this.incs[i] ?? 0);
      if (p >= 1) p -= 1;
      this.phases[i] = p;
      y += p < 0.5 ? 1 : -1;
    }
    return y / 6;
  }
}

function buf(sr: number, seconds: number): Float32Array {
  return new Float32Array(Math.max(16, Math.floor(sr * seconds)));
}

/** Even out the peak to `level` and fade the very start and end (no clicks). */
function finish(d: Float32Array, sr: number, level = 1): Float32Array {
  let peak = 1e-9;
  for (let i = 0; i < d.length; i++) {
    const v = d[i] ?? 0;
    if (!Number.isFinite(v)) d[i] = 0;
    else if (Math.abs(v) > peak) peak = Math.abs(v);
  }
  const k = level / peak;
  const fadeOut = Math.min(d.length, Math.floor(sr * 0.004));
  const fadeIn = Math.min(d.length, 8);
  for (let i = 0; i < d.length; i++) {
    let v = (d[i] ?? 0) * k;
    if (i < fadeIn) v *= i / fadeIn;
    const left = d.length - i;
    if (left <= fadeOut) v *= left / fadeOut;
    d[i] = v;
  }
  return d;
}

function drive(x: number, amount: number): number {
  if (amount <= 0) return x;
  const k = 1 + amount * 6;
  return Math.tanh(x * k) / Math.tanh(k);
}

// ---- The kit pieces --------------------------------------------------------

function kick(sr: number, k: KickSpec, r: () => number): Float32Array {
  const d = buf(sr, k.hold + k.decay + 0.02);
  const clickHp = new Biquad(sr).set('hp', 1800, 0.8);
  const shellLp = new Biquad(sr).set('lp', 700, 1.2);
  let phase = 0;
  const tau = Math.max(k.sweep, 0.005) / 3;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const f = k.f1 + (k.f0 - k.f1) * Math.exp(-t / tau);
    phase += (TAU * f) / sr;
    const a = Math.min(1, t / 0.001) * (t < k.hold ? 1 : fall(t - k.hold, k.decay));
    const n = r() * 2 - 1;
    let y = Math.sin(phase) * a;
    y += clickHp.run(n) * Math.exp(-t / 0.0015) * k.click;
    if (k.shell) y += shellLp.run(n) * Math.exp(-t / 0.05) * k.shell * 2;
    d[i] = drive(y, k.drive);
  }
  return finish(d, sr);
}

function snare(sr: number, s: SnareSpec, r: () => number, pitch = 1): Float32Array {
  const d = buf(sr, Math.max(s.toneDecay, s.noiseDecay) + 0.02);
  const hp = new Biquad(sr).set('hp', s.hp, 0.7);
  const lp = new Biquad(sr).set('lp', s.lp, 0.7);
  const snapHp = new Biquad(sr).set('hp', 4000, 0.7);
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const f = s.tone * pitch * (1 + 0.6 * Math.exp(-t / 0.008));
    p1 += (TAU * f) / sr;
    p2 += (TAU * f * s.tone2) / sr;
    const tone = (Math.sin(p1) + 0.6 * Math.sin(p2)) * fall(t, s.toneDecay);
    const n = r() * 2 - 1;
    const wires = lp.run(hp.run(n)) * fall(t, s.noiseDecay);
    const snap = snapHp.run(n) * Math.exp(-t / 0.004) * s.snap;
    const y = (tone * s.toneMix + wires * (1 - s.toneMix) * 2 + snap) * Math.min(1, t / 0.0005);
    d[i] = drive(y, s.drive);
  }
  return finish(d, sr);
}

function clap(sr: number, c: ClapSpec, r: () => number): Float32Array {
  const last = (c.bursts - 1) * c.spacing;
  const d = buf(sr, last + c.decay + 0.02);
  const bp = new Biquad(sr).set('bp', c.bp, c.q);
  const air = new Biquad(sr).set('hp', 5000, 0.7);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    let e: number;
    if (t < last) {
      const k = Math.floor(t / c.spacing);
      e = Math.exp(-(t - k * c.spacing) / 0.0035);
    } else e = fall(t - last, c.decay);
    const n = r() * 2 - 1;
    d[i] = (bp.run(n) * 2.5 + air.run(n) * 0.25) * e;
  }
  return finish(d, sr);
}

function hat(sr: number, h: HatSpec, decay: number, r: () => number, pedal = false): Float32Array {
  const d = buf(sr, decay + 0.02);
  const metal = new Metal(sr, h.scale);
  const bp = new Biquad(sr).set('bp', 10000, 0.9);
  const hp = new Biquad(sr).set('hp', h.hp, 0.7);
  const hp2 = new Biquad(sr).set('hp', h.hp * 0.8, 0.7);
  const chick = new Biquad(sr).set('bp', 1200, 1.5);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const n = r() * 2 - 1;
    const src = metal.next() * (1 - h.noise) + n * h.noise;
    let y = hp2.run(hp.run(bp.run(src) * 3 + src * 0.3)) * Math.min(1, t / 0.0004) * fall(t, decay);
    if (pedal) y += chick.run(n) * Math.exp(-t / 0.012) * 0.6;
    d[i] = y;
  }
  return finish(d, sr);
}

type CymKind = 'crash' | 'crash2' | 'ride' | 'ride2' | 'china' | 'splash';

function cymbal(sr: number, c: CymSpec, kind: CymKind, r: () => number, decayOverride?: number): Float32Array {
  const ride = kind === 'ride' || kind === 'ride2';
  const decay = decayOverride ?? (ride ? c.ride : kind === 'splash' ? c.crash * 0.4 : kind === 'crash2' ? c.crash * 1.15 : c.crash);
  const scale = kind === 'crash2' ? 1.7 : kind === 'splash' ? 2 : kind === 'ride2' ? 1.3 : kind === 'china' ? 1.25 : 1.5;
  const d = buf(sr, decay + 0.05);
  const m1 = new Metal(sr, scale);
  const m2 = new Metal(sr, scale * 1.4142);
  const hp = new Biquad(sr).set('hp', ride ? 4500 : kind === 'china' ? 2000 : 3200, 0.7);
  const bp = new Biquad(sr).set('bp', ride ? 7000 : 8500, 0.6);
  const nlp = new Biquad(sr).set('lp', 13000, 0.7);
  const noise = ride ? c.noise * 0.4 : c.noise;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const metal = (m1.next() + m2.next()) * 0.5;
    const src = metal * (1 - noise) + nlp.run(r() * 2 - 1) * noise;
    const e = ride ? 0.35 * Math.exp(-t / 0.03) + 0.65 * fall(t, decay) : 0.55 * Math.exp(-t / 0.07) + 0.45 * fall(t, decay);
    let y = hp.run(bp.run(src) * 2 + src * 0.5) * e * Math.min(1, t / 0.001);
    if (kind === 'china') y = drive(y * 2, 0.6);
    d[i] = y;
  }
  return finish(d, sr);
}

function rideBell(sr: number, r: () => number): Float32Array {
  const d = buf(sr, 2);
  const parts = [820, 1205, 1714, 2099, 2722, 3400];
  const metal = new Metal(sr, 2.2);
  const hp = new Biquad(sr).set('hp', 3000, 0.7);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    let y = 0;
    for (let k = 0; k < parts.length; k++) y += (Math.sin(TAU * (parts[k] ?? 0) * t) / (k + 1)) * fall(t, 1.8 - k * 0.2);
    y += hp.run(metal.next() + (r() - 0.5) * 0.2) * fall(t, 0.6) * 0.5;
    d[i] = y * Math.min(1, t / 0.0005);
  }
  return finish(d, sr);
}

function tom(sr: number, tm: TomSpec, mult: number, r: () => number): Float32Array {
  const decay = tm.decay / Math.pow(mult, 0.35);
  const d = buf(sr, decay + 0.02);
  const f0 = tm.base * mult;
  const lp = new Biquad(sr).set('lp', f0 * 5, 0.7);
  let p = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const f = f0 * (1 + tm.sweep * Math.exp(-t / 0.06));
    p += (TAU * f) / sr;
    const y = Math.sin(p) * fall(t, decay) + lp.run(r() * 2 - 1) * Math.exp(-t / 0.03) * tm.noise * 2;
    d[i] = y * Math.min(1, t / 0.0007);
  }
  return finish(d, sr);
}

/** A struck tone with a falling pitch and a slap of noise (bongos, congas, timbales). */
function hand(sr: number, f: number, decay: number, slap: number, r: () => number, ring = 0): Float32Array {
  const d = buf(sr, decay + 0.03);
  const bp = new Biquad(sr).set('bp', 1600, 1.2);
  let p = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    p += (TAU * f * (1 + 0.15 * Math.exp(-t / 0.02))) / sr;
    let y = Math.sin(p) * fall(t, decay) + bp.run(r() * 2 - 1) * Math.exp(-t / 0.008) * slap * 3;
    if (ring) y += Math.sin(p * 2.71) * fall(t, decay * 1.3) * ring;
    d[i] = y * Math.min(1, t / 0.0005);
  }
  return finish(d, sr);
}

/** Pure decaying partials (claves, agogo, triangle, metronome bell). */
function partials(sr: number, freqs: number[], decay: number, len = decay): Float32Array {
  const d = buf(sr, len + 0.02);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    let y = 0;
    for (let k = 0; k < freqs.length; k++) y += (Math.sin(TAU * (freqs[k] ?? 0) * t) / (1 + k * 0.6)) * fall(t, decay / (1 + k * 0.3));
    d[i] = y * Math.min(1, t / 0.0005);
  }
  return finish(d, sr);
}

/** Filtered noise with an attack and a decay (shakers, slaps). */
function shaped(sr: number, type: FilterType, freq: number, q: number, attack: number, decay: number, r: () => number): Float32Array {
  const d = buf(sr, attack + decay + 0.02);
  const f = new Biquad(sr).set(type, freq, q);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const e = t < attack ? t / attack : fall(t - attack, decay);
    d[i] = f.run(r() * 2 - 1) * e;
  }
  return finish(d, sr);
}

function sideStick(sr: number, f: number, r: () => number): Float32Array {
  const d = buf(sr, 0.12);
  const bp = new Biquad(sr).set('bp', 2200, 1.5);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    d[i] = Math.sin(TAU * f * t) * Math.exp(-t / 0.01) + Math.sin(TAU * 480 * t) * Math.exp(-t / 0.025) * 0.5 + bp.run(r() * 2 - 1) * Math.exp(-t / 0.006) * 2;
  }
  return finish(d, sr);
}

function cowbell(sr: number, electronic: boolean, r: () => number): Float32Array {
  const d = buf(sr, 0.5);
  const bp = new Biquad(sr).set('bp', electronic ? 2600 : 1800, 1.2);
  const hp = new Biquad(sr).set('hp', 500, 0.7);
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    p1 += 540 / sr;
    p2 += 800 / sr;
    const sq = (p1 % 1 < 0.5 ? 1 : -1) + (p2 % 1 < 0.5 ? 1 : -1);
    const src = electronic ? sq : sq * 0.7 + (r() - 0.5) * 0.3;
    const e = 0.7 * Math.exp(-t / 0.012) + 0.3 * fall(t, electronic ? 0.35 : 0.25);
    d[i] = hp.run(bp.run(src) * 2 + src * 0.3) * e * Math.min(1, t / 0.0005);
  }
  return finish(d, sr);
}

function tambourine(sr: number, r: () => number): Float32Array {
  const d = buf(sr, 0.35);
  const bp = new Biquad(sr).set('bp', 9000, 1.4);
  const metal = new Metal(sr, 7);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    let e = 0;
    for (let k = 0; k < 3; k++) if (t >= k * 0.011) e += Math.exp(-(t - k * 0.011) / 0.012) * (1 - k * 0.25);
    e += fall(t, 0.3) * 0.25;
    d[i] = bp.run((r() * 2 - 1) * 0.7 + metal.next() * 0.3) * e;
  }
  return finish(d, sr);
}

function whistle(sr: number, len: number): Float32Array {
  const d = buf(sr, len);
  let p = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    p += (TAU * (2350 + 70 * Math.sin(TAU * 38 * t))) / sr;
    const e = Math.min(1, t / 0.012) * Math.min(1, (len - t) / 0.03);
    d[i] = Math.sin(p) * Math.max(0, e);
  }
  return finish(d, sr);
}

function guiro(sr: number, len: number, r: () => number): Float32Array {
  const d = buf(sr, len);
  const bp = new Biquad(sr).set('bp', 3500, 2);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const scrape = Math.pow(0.5 + 0.5 * Math.sin(TAU * 32 * t), 4);
    const e = Math.min(1, t / 0.01) * Math.max(0, Math.min(1, (len - t) / 0.03));
    d[i] = bp.run(r() * 2 - 1) * scrape * e;
  }
  return finish(d, sr);
}

function cuica(sr: number, open: boolean): Float32Array {
  const len = open ? 0.35 : 0.13;
  const d = buf(sr, len);
  let p = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const x = t / len;
    const f = open ? 350 + 450 * x : 620 - 180 * x;
    p += (TAU * f) / sr;
    const e = Math.min(1, t / 0.01) * Math.max(0, Math.min(1, (len - t) / 0.04));
    d[i] = (Math.sin(p) + 0.3 * Math.sin(2 * p)) * e;
  }
  return finish(d, sr);
}

function vibraslap(sr: number, r: () => number): Float32Array {
  const d = buf(sr, 0.9);
  const bp = new Biquad(sr).set('bp', 2600, 3);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const rattle = Math.pow(0.5 + 0.5 * Math.sin(TAU * 27 * t), 8);
    d[i] = bp.run(r() * 2 - 1) * rattle * fall(t, 0.85);
  }
  return finish(d, sr);
}

function snap(sr: number, r: () => number): Float32Array {
  const d = buf(sr, 0.16);
  const bp = new Biquad(sr).set('bp', 2300, 2.5);
  const lo = new Biquad(sr).set('bp', 1100, 1.5);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const n = r() * 2 - 1;
    d[i] = bp.run(n) * Math.exp(-t / 0.02) * 2 + lo.run(n) * Math.exp(-t / 0.004) * 2;
  }
  return finish(d, sr);
}

function sweepTone(sr: number, from: number, to: number, len: number, decay: number): Float32Array {
  const d = buf(sr, len);
  let p = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    p += (TAU * (to + (from - to) * Math.exp(-t / (len / 4)))) / sr;
    d[i] = Math.sin(p) * fall(t, decay);
  }
  return finish(d, sr);
}

function squareClick(sr: number): Float32Array {
  const d = buf(sr, 0.02);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    d[i] = ((t * 1000) % 1 < 0.5 ? 1 : -1) * Math.exp(-t / 0.004);
  }
  return finish(d, sr);
}

// ---- Lumora's extras --------------------------------------------------------

/** White noise sweeping up through a band filter, growing to the end. */
function riser(sr: number, len: number, r: () => number): Float32Array {
  const d = buf(sr, len);
  const bp = new Biquad(sr);
  const air = new Biquad(sr);
  let p = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const x = t / len;
    if (i % 32 === 0) {
      const f = 250 * Math.pow(9000 / 250, Math.pow(x, 1.5));
      bp.set('bp', f, 2.5);
      air.set('hp', f * 0.7, 0.7);
    }
    const n = r() * 2 - 1;
    p += (TAU * (180 * Math.pow(8, x * x))) / sr;
    const tone = Math.sin(p + 0.8 * Math.sin(p * 2)) * 0.12;
    const e = Math.pow(x, 1.8) * Math.min(1, (len - t) / 0.015);
    d[i] = (bp.run(n) * 2 + air.run(n) * 0.3 + tone) * Math.max(0, e);
  }
  return finish(d, sr);
}

/** White noise falling through a closing filter, fading out. */
function downlifter(sr: number, len: number, r: () => number): Float32Array {
  const d = buf(sr, len);
  const lp = new Biquad(sr);
  let p = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const x = t / len;
    if (i % 32 === 0) lp.set('lp', 11000 * Math.pow(150 / 11000, Math.pow(x, 0.7)), 1.5);
    p += (TAU * (900 * Math.pow(50 / 900, x))) / sr;
    const e = Math.pow(1 - x, 1.5) * Math.min(1, t / 0.01);
    d[i] = (lp.run(r() * 2 - 1) + Math.sin(p) * 0.35 * (1 - x)) * e;
  }
  return finish(d, sr);
}

function impact(sr: number, r: () => number): Float32Array {
  const d = buf(sr, 2.8);
  const crack = new Biquad(sr).set('lp', 4000, 0.8);
  const tail = new Biquad(sr).set('lp', 500, 0.8);
  let p = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    p += (TAU * (32 + 70 * Math.exp(-t / 0.12))) / sr;
    const n = r() * 2 - 1;
    const boom = drive(Math.sin(p) * fall(t, 2.6), 0.35);
    d[i] = (boom + crack.run(n) * Math.exp(-t / 0.05) * 1.2 + tail.run(n) * fall(t, 1.8) * 0.5) * Math.min(1, t / 0.001);
  }
  return finish(d, sr);
}

function laser(sr: number): Float32Array {
  const d = buf(sr, 0.4);
  let p = 0;
  let pm = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const f = 120 + 3200 * Math.exp(-t / 0.045);
    p += (TAU * f) / sr;
    pm += (TAU * f * 1.5) / sr;
    d[i] = Math.sin(p + 2.2 * Math.sin(pm) * Math.exp(-t / 0.1)) * fall(t, 0.38) * Math.min(1, t / 0.001);
  }
  return finish(d, sr);
}

/** A record pushed back and forth under the needle. */
function scratch(sr: number, r: () => number, moves: number[][] = SCRATCH): Float32Array {
  // The "record": a buzzy, voice-like tone.
  const matLen = Math.floor(sr * 1.2);
  const mat = new Float32Array(matLen);
  const saw = new Saw(sr);
  const saw2 = new Saw(sr, 0.3);
  const form = new Biquad(sr).set('bp', 1300, 1.5);
  const form2 = new Biquad(sr).set('bp', 700, 2);
  for (let i = 0; i < matLen; i++) {
    const s = saw.next(140) + saw2.next(211) * 0.6 + (r() - 0.5) * 0.4;
    mat[i] = form.run(s) * 1.5 + form2.run(s);
  }
  const end = moves[moves.length - 1]?.[0] ?? 0.4;
  const d = buf(sr, end + 0.02);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    // Where the needle is: eased between the points [time, position].
    let pos = moves[0]?.[1] ?? 0;
    let speed = 0;
    for (let k = 1; k < moves.length; k++) {
      const a = moves[k - 1];
      const b = moves[k];
      if (!a || !b) continue;
      const [ta, pa] = a as [number, number];
      const [tb, pb] = b as [number, number];
      if (t >= ta && t <= tb) {
        const x = (t - ta) / (tb - ta);
        pos = pa + (pb - pa) * (0.5 - 0.5 * Math.cos(Math.PI * x));
        speed = ((pb - pa) * Math.PI * Math.sin(Math.PI * x)) / (2 * (tb - ta));
        break;
      }
      if (t > tb) pos = pb;
    }
    const idx = clamp(pos * sr, 0, matLen - 2);
    const j = Math.floor(idx);
    const fr = idx - j;
    const v = (mat[j] ?? 0) * (1 - fr) + (mat[j + 1] ?? 0) * fr;
    d[i] = v * Math.min(1, Math.abs(speed) / 0.6);
  }
  return finish(d, sr);
}
const SCRATCH = [
  [0, 0.1],
  [0.11, 0.3],
  [0.2, 0.14],
  [0.38, 0.4],
];

function airHorn(sr: number): Float32Array {
  const blasts = [
    [0, 0.11],
    [0.15, 0.26],
    [0.3, 0.95],
  ];
  const d = buf(sr, 1);
  const saws = [new Saw(sr), new Saw(sr, 0.21), new Saw(sr, 0.57), new Saw(sr, 0.83)];
  const tune = [1, 1.008, 0.995, 1.5];
  const lvl = [1, 0.8, 0.8, 0.3];
  const body = new Biquad(sr).set('peak', 1500, 1.2, 8);
  const lp = new Biquad(sr).set('lp', 5000, 0.7);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    let gate = 0;
    let bend = 1;
    for (const [a, b] of blasts as [number, number][]) {
      if (t >= a && t < b) {
        gate = Math.min(1, (t - a) / 0.006, (b - t) / 0.015);
        const x = (t - a) / (b - a);
        bend = 1 - 0.04 * Math.max(0, x - 0.75) * 4;
      }
    }
    let y = 0;
    for (let k = 0; k < 4; k++) y += (saws[k]?.next(466 * (tune[k] ?? 1) * bend) ?? 0) * (lvl[k] ?? 0);
    d[i] = drive(lp.run(body.run(y * 0.4)), 0.5) * gate;
  }
  return finish(d, sr);
}

/** Formants (F1–F4 in Hz) and strengths of the vowels the shouts use. */
const VOWEL: Record<string, { f: number[]; a: number[] }> = {
  a: { f: [730, 1090, 2440, 3400], a: [1, 0.55, 0.3, 0.12] },
  e: { f: [530, 1840, 2480, 3500], a: [1, 0.5, 0.35, 0.12] },
  i: { f: [300, 2200, 2950, 3600], a: [1, 0.35, 0.3, 0.1] },
  h: { f: [600, 1500, 2500, 3500], a: [0.6, 0.8, 0.7, 0.4] },
};

function mixVowel(x: string, y: string, k: number): { f: number[]; a: number[] } {
  const a = VOWEL[x] ?? VOWEL.a!;
  const b = VOWEL[y] ?? VOWEL.a!;
  return {
    f: a.f.map((v, i) => v + ((b.f[i] ?? v) - v) * k),
    a: a.a.map((v, i) => v + ((b.a[i] ?? v) - v) * k),
  };
}

/** One shouted syllable: a buzzing voice through moving vowel filters. */
function shout(
  sr: number,
  len: number,
  r: () => number,
  pitch: (x: number) => number,
  vowel: (t: number) => { f: number[]; a: number[] },
  amp: (t: number) => number,
  breath: (t: number) => number,
  formantScale = 1,
  delay = 0,
): Float32Array {
  const d = buf(sr, len + delay);
  const saw = new Saw(sr, r());
  const bps = [0, 1, 2, 3].map(() => new Biquad(sr));
  const tilt = new Biquad(sr).set('lp', 2200, 0.6);
  let v = vowel(0);
  const off = Math.floor(delay * sr);
  for (let i = off; i < d.length; i++) {
    const t = (i - off) / sr;
    if ((i - off) % 32 === 0) {
      v = vowel(t);
      for (let k = 0; k < 4; k++) {
        const f = (v.f[k] ?? 1000) * formantScale;
        bps[k]?.set('bp', f, f / (60 + k * 40));
      }
    }
    const jitter = 1 + (r() - 0.5) * 0.01;
    const src = tilt.run(saw.next(pitch(t / len) * jitter)) * amp(t) + (r() * 2 - 1) * breath(t) * 0.5;
    let y = 0;
    for (let k = 0; k < 4; k++) y += (bps[k]?.run(src) ?? 0) * (v.a[k] ?? 0);
    d[i] = y;
  }
  return d;
}

function hey(sr: number, r: () => number): Float32Array {
  const len = 0.42;
  const voices: [number, number, number][] = [
    [225, 0, 1],
    [252, 0.008, 1.05],
    [287, 0.015, 1.1],
  ];
  const d = buf(sr, len + 0.03);
  for (const [f0, delay, scale] of voices) {
    const v = shout(
      sr,
      len,
      r,
      (x) => f0 * (1.1 - 0.18 * x),
      (t) => (t < 0.05 ? VOWEL.h! : t < 0.25 ? VOWEL.e! : mixVowel('e', 'i', Math.min(1, (t - 0.25) / 0.12))),
      (t) => (t < 0.04 ? 0 : Math.min(1, (t - 0.04) / 0.025) * (t > 0.2 ? fall(t - 0.2, 0.22) : 1)),
      (t) => (t < 0.06 ? Math.min(1, t / 0.01) : 0.08 * fall(t - 0.06, 0.2)),
      scale,
      delay,
    );
    for (let i = 0; i < d.length; i++) d[i] = (d[i] ?? 0) + (v[i] ?? 0);
  }
  for (let i = 0; i < d.length; i++) d[i] = drive((d[i] ?? 0) * 1.5, 0.3);
  return finish(d, sr);
}

function yeah(sr: number, r: () => number): Float32Array {
  const len = 0.6;
  const d = buf(sr, len + 0.03);
  const vowel = (t: number) =>
    t < 0.06 ? VOWEL.i! : t < 0.17 ? mixVowel('i', 'e', (t - 0.06) / 0.11) : t < 0.32 ? mixVowel('e', 'a', (t - 0.17) / 0.15) : VOWEL.a!;
  const pitch = (x: number) => 200 * (x < 0.15 ? 0.95 + x * 0.6 : 1.04 - (x - 0.15) * 0.36);
  const amp = (t: number) => Math.min(1, t / 0.03) * (t > 0.38 ? fall(t - 0.38, 0.25) : 1);
  for (const [k, delay] of [
    [1, 0],
    [1.005, 0.012],
  ] as [number, number][]) {
    const v = shout(
      sr,
      len,
      r,
      (x) => pitch(x) * k,
      vowel,
      amp,
      (t) => 0.05 * amp(t),
      1,
      delay,
    );
    for (let i = 0; i < d.length; i++) d[i] = (d[i] ?? 0) + (v[i] ?? 0);
  }
  return finish(d, sr);
}

function siren(sr: number): Float32Array {
  const len = 2.5;
  const d = buf(sr, len);
  const saw = new Saw(sr);
  const lp = new Biquad(sr).set('lp', 3000, 1);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const tri = 1 - Math.abs(((t * 0.8) % 1) * 2 - 1);
    const f = 650 + 450 * (0.5 - 0.5 * Math.cos(Math.PI * tri));
    const e = Math.min(1, t / 0.03) * Math.min(1, (len - t) / 0.25);
    d[i] = lp.run(saw.next(f) + saw.next(f * 1.003) * 0.5) * e;
  }
  return finish(d, sr);
}

/** Snare hits getting faster, higher and louder, ending at full speed. */
function buildUp(sr: number, s: SnareSpec, len: number, r: () => number): Float32Array {
  const hit = snare(sr, { ...s, noiseDecay: Math.min(s.noiseDecay, 0.16), toneDecay: Math.min(s.toneDecay, 0.1) }, r);
  const d = buf(sr, len + 0.2);
  const steps: [number, number][] = [
    [0, len / 8],
    [0.5, len / 16],
    [0.75, len / 32],
    [0.875, len / 64],
  ];
  let t = 0;
  while (t < len - 1e-6) {
    const x = t / len;
    let step = len / 8;
    for (const [from, st] of steps) if (x >= from - 1e-9) step = st;
    const rate = 1 + 0.5 * x;
    const gain = 0.3 + 0.7 * x;
    const start = Math.floor(t * sr);
    for (let i = 0; ; i++) {
      const src = i * rate;
      const j = Math.floor(src);
      if (j + 1 >= hit.length || start + i >= d.length) break;
      const fr = src - j;
      d[start + i] = (d[start + i] ?? 0) + ((hit[j] ?? 0) * (1 - fr) + (hit[j + 1] ?? 0) * fr) * gain;
    }
    t += step;
  }
  return finish(d, sr);
}

function snareRoll(sr: number, s: SnareSpec, r: () => number): Float32Array {
  const hit = snare(sr, { ...s, noiseDecay: 0.1, toneDecay: 0.06 }, r);
  const d = buf(sr, 1.1);
  for (let k = 0; k * 0.032 < 1; k++) {
    const start = Math.floor(k * 0.032 * sr);
    const g = 0.6 + 0.4 * Math.sin(k * 1.7) * 0.5;
    for (let i = 0; i < hit.length && start + i < d.length; i++) d[start + i] = (d[start + i] ?? 0) + (hit[i] ?? 0) * g;
  }
  return finish(d, sr);
}

function subDrop(sr: number): Float32Array {
  const len = 2.2;
  const d = buf(sr, len);
  let p = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const x = t / len;
    p += (TAU * (95 * Math.pow(30 / 95, x))) / sr;
    d[i] = drive(Math.sin(p) * Math.min(1, t / 0.005) * Math.pow(1 - x, 0.6), 0.3);
  }
  return finish(d, sr);
}

function tapeStop(sr: number): Float32Array {
  const len = 0.9;
  const d = buf(sr, len);
  const saws = [new Saw(sr), new Saw(sr, 0.3), new Saw(sr, 0.6)];
  const notes = [220, 261.63, 329.63];
  const lp = new Biquad(sr);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const x = t / len;
    const rate = Math.pow(1 - x, 2);
    if (i % 32 === 0) lp.set('lp', 300 + 4000 * rate, 0.8);
    let y = 0;
    for (let k = 0; k < 3; k++) y += saws[k]?.next((notes[k] ?? 220) * rate) ?? 0;
    d[i] = lp.run(y) * Math.min(1, t / 0.005) * Math.min(1, (len - t) / 0.05);
  }
  return finish(d, sr);
}

function glitch(sr: number, r: () => number): Float32Array {
  const d = buf(sr, 0.5);
  const saw = new Saw(sr);
  const bp = new Biquad(sr).set('bp', 2000, 1);
  for (let i = 0; i < d.length; i++) {
    const t = i / sr;
    const k = Math.floor(t / 0.0625);
    const local = t - k * 0.0625;
    const on = local < 0.035 ? Math.min(1, local / 0.002, (0.035 - local) / 0.003) : 0;
    const f = 880 * Math.pow(0.82, k);
    d[i] = (saw.next(f) * 0.6 + bp.run(r() * 2 - 1) * (k % 2 ? 0.8 : 0.2)) * on;
  }
  return finish(d, sr);
}

function reverse(d: Float32Array, sr: number): Float32Array {
  d.reverse();
  return finish(d, sr);
}

// ---- Putting a kit together -------------------------------------------------

const TOM_RATIO: Record<number, number> = { 41: 1, 43: 1.19, 45: 1.41, 47: 1.68, 48: 2, 50: 2.38 };

/**
 * The samples of key `key` of `kit` (null for a key the kit leaves silent).
 * `length` is the note's length, used by the keys that stretch to fit it.
 */
export function drumSamples(sr: number, kit: KitSpec, key: number, length?: number): Float32Array | null {
  const r = rng(key * 1013 + 7);
  const stretch = STRETCHY[key];
  const len = stretch === undefined ? 0 : clamp(length !== undefined && length >= 0.5 ? length : stretch, 0.5, 16);
  const tm = TOM_RATIO[key];
  if (tm !== undefined) return tom(sr, kit.tom, tm, r);
  switch (key) {
    case 25:
      return snareRoll(sr, kit.snare, r);
    case 26:
    case 94:
      return snap(sr, r);
    case 27:
      return sweepTone(sr, 2200, 400, 0.08, 0.07);
    case 28:
      return shaped(sr, 'bp', 1500, 1, 0.001, 0.05, r);
    case 29:
      return scratch(sr, r, [
        [0, 0.1],
        [0.12, 0.28],
      ]);
    case 30:
      return scratch(sr, r, [
        [0, 0.3],
        [0.12, 0.12],
      ]);
    case 31:
      return partials(sr, [2600, 3900], 0.04);
    case 32:
      return squareClick(sr);
    case 33:
      return partials(sr, [2000], 0.03);
    case 34:
      return partials(sr, [2200, 3300, 5100], 0.4);
    case 35:
      return kick(sr, kit.kick2, r);
    case 36:
      return kick(sr, kit.kick, r);
    case 37:
      return sideStick(sr, kit.electronic ? 1700 : 1400, r);
    case 38:
      return snare(sr, kit.snare, r);
    case 39:
      return clap(sr, kit.clap, r);
    case 40:
      return snare(sr, kit.snare2, r);
    case 42:
      return hat(sr, kit.hat, kit.hat.closed, r);
    case 44:
      return hat(sr, kit.hat, kit.hat.pedal, r, true);
    case 46:
      return hat(sr, kit.hat, kit.hat.open, r);
    case 49:
      return cymbal(sr, kit.cym, 'crash', r);
    case 51:
      return cymbal(sr, kit.cym, 'ride', r);
    case 52:
      return cymbal(sr, kit.cym, 'china', r);
    case 53:
      return rideBell(sr, r);
    case 54:
      return tambourine(sr, r);
    case 55:
      return cymbal(sr, kit.cym, 'splash', r);
    case 56:
      return cowbell(sr, kit.electronic, r);
    case 57:
      return cymbal(sr, kit.cym, 'crash2', r);
    case 58:
      return vibraslap(sr, r);
    case 59:
      return cymbal(sr, kit.cym, 'ride2', r);
    case 60:
      return hand(sr, 420, 0.14, 0.4, r);
    case 61:
      return hand(sr, 300, 0.18, 0.4, r);
    case 62:
      return hand(sr, 340, 0.05, 0.8, r);
    case 63:
      return hand(sr, 320, 0.25, 0.5, r);
    case 64:
      return hand(sr, 220, 0.32, 0.5, r);
    case 65:
      return hand(sr, 760, 0.35, 0.6, r, 0.35);
    case 66:
      return hand(sr, 520, 0.4, 0.6, r, 0.35);
    case 67:
      return partials(sr, [910, 2440], 0.3);
    case 68:
      return partials(sr, [640, 1720], 0.35);
    case 69:
      return shaped(sr, 'hp', 5000, 0.7, 0.006, 0.08, r);
    case 70:
      return shaped(sr, 'hp', 7000, 0.7, 0.004, 0.05, r);
    case 71:
      return whistle(sr, 0.12);
    case 72:
      return whistle(sr, 0.45);
    case 73:
      return guiro(sr, 0.13, r);
    case 74:
      return guiro(sr, 0.42, r);
    case 75:
      return partials(sr, kit.electronic ? [2500] : [2500, 6200], 0.05);
    case 76:
      return partials(sr, [1800, 4100], 0.05);
    case 77:
      return partials(sr, [1250, 2900], 0.06);
    case 78:
      return cuica(sr, false);
    case 79:
      return cuica(sr, true);
    case 80:
      return partials(sr, [4200, 5970, 8820, 11600], 0.12);
    case 81:
      return partials(sr, [4200, 5970, 8820, 11600], 1.4);
    case 84:
      return riser(sr, len, r);
    case 85:
      return downlifter(sr, len, r);
    case 86:
      return impact(sr, r);
    case 87:
      return reverse(cymbal(sr, kit.cym, 'crash', r, len), sr);
    case 88:
      return laser(sr);
    case 89:
      return scratch(sr, r);
    case 90:
      return airHorn(sr);
    case 91:
      return hey(sr, r);
    case 92:
      return yeah(sr, r);
    case 93:
      return siren(sr);
    case 95:
      return buildUp(sr, kit.snare, len, r);
    case 96:
      return subDrop(sr);
    case 97:
      return riser(sr, 1, r);
    case 98:
      return tapeStop(sr);
    case 99:
      return glitch(sr, r);
    case 100:
      return clap(sr, { ...kit.clap, decay: kit.clap.decay * 2.2, bursts: 5, spacing: kit.clap.spacing * 1.2 }, r);
    default:
      return null;
  }
}

/** How loud each piece sits in the kit (peak level of its buffer). */
function pieceLevel(key: number): number {
  if (key === 35 || key === 36) return 1;
  if (key === 38 || key === 40 || key === 39 || key === 100) return 0.85;
  if (key === 42 || key === 44) return 0.42;
  if (key === 46) return 0.4;
  if (key === 49 || key === 52 || key === 55 || key === 57 || key === 87) return 0.45;
  if (key === 51 || key === 59 || key === 53) return 0.35;
  if (key >= 41 && key <= 50) return 0.8;
  if (key === 86 || key === 96) return 1;
  if (key >= 84) return 0.7;
  return 0.6;
}

const drumCache = new Map<string, AudioBuffer>();
const DRUM_CACHE_SIZE = 600;

/** The buffer of key `key` of kit `kitId`, made the first time and kept. */
export function drumBuffer(ctx: BaseAudioContext, kitId: string, kit: KitSpec, key: number, length?: number): AudioBuffer | null {
  const sr = ctx.sampleRate;
  const stretch = STRETCHY[key] !== undefined && length !== undefined && length >= 0.5 ? Math.round(clamp(length, 0.5, 16) * 4) / 4 : 0;
  const cacheKey = `${sr}|${kitId}|${key}|${stretch}`;
  const hit = drumCache.get(cacheKey);
  if (hit) return hit;
  const d = drumSamples(sr, kit, key, stretch || undefined);
  if (!d) return null;
  const level = pieceLevel(key);
  for (let i = 0; i < d.length; i++) d[i] = (d[i] ?? 0) * level;
  const b = ctx.createBuffer(1, d.length, sr);
  b.getChannelData(0).set(d);
  drumCache.set(cacheKey, b);
  if (drumCache.size > DRUM_CACHE_SIZE) {
    const first = drumCache.keys().next().value;
    if (first !== undefined) drumCache.delete(first);
  }
  return b;
}

// ---- The kits ---------------------------------------------------------------

const SNARE_808: SnareSpec = { tone: 180, tone2: 1.85, toneDecay: 0.12, noiseDecay: 0.18, hp: 1800, lp: 11000, toneMix: 0.55, snap: 0.2, drive: 0 };

export const KITS: Record<string, KitSpec> = {
  edm: {
    kick: { f0: 260, f1: 48, sweep: 0.06, hold: 0.05, decay: 0.45, click: 0.5, drive: 0.4 },
    kick2: { f0: 200, f1: 45, sweep: 0.08, hold: 0.08, decay: 0.7, click: 0.2, drive: 0.3 },
    snare: { tone: 200, tone2: 1.6, toneDecay: 0.12, noiseDecay: 0.22, hp: 1500, lp: 9000, toneMix: 0.35, snap: 0.4, drive: 0.2 },
    snare2: { tone: 230, tone2: 1.7, toneDecay: 0.08, noiseDecay: 0.16, hp: 2500, lp: 12000, toneMix: 0.25, snap: 0.6, drive: 0.1 },
    clap: { bp: 1200, q: 1.1, decay: 0.3, bursts: 4, spacing: 0.009 },
    hat: { scale: 1, hp: 7000, closed: 0.06, pedal: 0.08, open: 0.45, noise: 0.4 },
    tom: { base: 90, decay: 0.45, noise: 0.1, sweep: 0.35 },
    cym: { crash: 2.2, ride: 2.6, noise: 0.5 },
    electronic: true,
  },
  trap: {
    kick: { f0: 180, f1: 42, sweep: 0.05, hold: 0.1, decay: 1.4, click: 0.15, drive: 0.45 },
    kick2: { f0: 150, f1: 40, sweep: 0.06, hold: 0.15, decay: 2.2, click: 0.05, drive: 0.35 },
    snare: { tone: 240, tone2: 1.7, toneDecay: 0.07, noiseDecay: 0.17, hp: 2000, lp: 11000, toneMix: 0.25, snap: 0.6, drive: 0.15 },
    snare2: { tone: 280, tone2: 1.6, toneDecay: 0.05, noiseDecay: 0.12, hp: 3000, lp: 13000, toneMix: 0.2, snap: 0.7, drive: 0.1 },
    clap: { bp: 1500, q: 1.3, decay: 0.22, bursts: 3, spacing: 0.007 },
    hat: { scale: 1.15, hp: 9000, closed: 0.035, pedal: 0.05, open: 0.3, noise: 0.3 },
    tom: { base: 100, decay: 0.6, noise: 0.05, sweep: 0.2 },
    cym: { crash: 1.8, ride: 2.2, noise: 0.5 },
    electronic: true,
  },
  house: {
    kick: { f0: 300, f1: 50, sweep: 0.04, hold: 0.02, decay: 0.5, click: 0.35, drive: 0.25 },
    kick2: { f0: 240, f1: 46, sweep: 0.05, hold: 0.04, decay: 0.65, click: 0.25, drive: 0.2 },
    snare: { tone: 185, tone2: 1.78, toneDecay: 0.1, noiseDecay: 0.25, hp: 1200, lp: 8000, toneMix: 0.45, snap: 0.3, drive: 0.1 },
    snare2: { tone: 210, tone2: 1.78, toneDecay: 0.08, noiseDecay: 0.2, hp: 1800, lp: 10000, toneMix: 0.35, snap: 0.4, drive: 0.1 },
    clap: { bp: 1100, q: 1, decay: 0.35, bursts: 4, spacing: 0.01 },
    hat: { scale: 1.05, hp: 8000, closed: 0.05, pedal: 0.07, open: 0.35, noise: 0.6 },
    tom: { base: 95, decay: 0.4, noise: 0.15, sweep: 0.3 },
    cym: { crash: 2, ride: 2.4, noise: 0.6 },
    electronic: true,
  },
  acoustic: {
    kick: { f0: 110, f1: 55, sweep: 0.03, hold: 0, decay: 0.35, click: 0.3, drive: 0, shell: 0.25 },
    kick2: { f0: 95, f1: 50, sweep: 0.04, hold: 0, decay: 0.45, click: 0.2, drive: 0, shell: 0.3 },
    snare: { tone: 190, tone2: 1.6, toneDecay: 0.15, noiseDecay: 0.28, hp: 500, lp: 7000, toneMix: 0.4, snap: 0.2, drive: 0 },
    snare2: { tone: 215, tone2: 1.65, toneDecay: 0.12, noiseDecay: 0.24, hp: 900, lp: 9000, toneMix: 0.35, snap: 0.35, drive: 0 },
    clap: { bp: 1000, q: 0.9, decay: 0.25, bursts: 4, spacing: 0.011 },
    hat: { scale: 1.6, hp: 6000, closed: 0.07, pedal: 0.09, open: 0.8, noise: 0.7 },
    tom: { base: 95, decay: 0.7, noise: 0.25, sweep: 0.15 },
    cym: { crash: 2.8, ride: 3.5, noise: 0.6 },
    electronic: false,
  },
  '808': {
    kick: { f0: 120, f1: 47, sweep: 0.03, hold: 0, decay: 0.9, click: 0.05, drive: 0 },
    kick2: { f0: 110, f1: 44, sweep: 0.04, hold: 0, decay: 1.6, click: 0.03, drive: 0.1 },
    snare: SNARE_808,
    snare2: { ...SNARE_808, tone: 210, toneMix: 0.4, noiseDecay: 0.22 },
    clap: { bp: 1000, q: 1, decay: 0.25, bursts: 4, spacing: 0.01 },
    hat: { scale: 1, hp: 7000, closed: 0.045, pedal: 0.06, open: 0.5, noise: 0.1 },
    tom: { base: 85, decay: 0.45, noise: 0, sweep: 0.12 },
    cym: { crash: 1.6, ride: 2, noise: 0.15 },
    electronic: true,
  },
  bigroom: {
    kick: { f0: 400, f1: 50, sweep: 0.05, hold: 0.07, decay: 0.55, click: 0.6, drive: 0.8 },
    kick2: { f0: 320, f1: 45, sweep: 0.07, hold: 0.1, decay: 0.8, click: 0.4, drive: 0.9 },
    snare: { tone: 210, tone2: 1.6, toneDecay: 0.15, noiseDecay: 0.3, hp: 1000, lp: 10000, toneMix: 0.35, snap: 0.5, drive: 0.5 },
    snare2: { tone: 240, tone2: 1.7, toneDecay: 0.12, noiseDecay: 0.26, hp: 1500, lp: 12000, toneMix: 0.3, snap: 0.6, drive: 0.4 },
    clap: { bp: 1300, q: 1.1, decay: 0.45, bursts: 4, spacing: 0.011 },
    hat: { scale: 1.1, hp: 8500, closed: 0.05, pedal: 0.07, open: 0.4, noise: 0.5 },
    tom: { base: 80, decay: 0.7, noise: 0.2, sweep: 0.4 },
    cym: { crash: 2.8, ride: 2.8, noise: 0.55 },
    electronic: true,
  },
};
