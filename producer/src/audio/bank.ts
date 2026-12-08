// Lumora Producer's sound bank. Every sound is synthesized with Web Audio as
// it plays (no sample files, nothing downloaded): layered and detuned
// oscillators, filters with envelopes, noise, FM, plucked strings
// (Karplus-Strong), drawbar organs, vowel filters for voices. Drum kits are
// made once per key into buffers (see drums.ts).

import { DRUM_NOTE_NAMES, KITS, drumBuffer } from './drums';
import type { SoundCategory, SoundInfo } from './types';
import { type Adsr, type PluckSpec, type Voice, clamp, harmonicWave, mtof, pluckBuffer, pulseWave } from './voice';

/** How a sound is made. */
export interface SoundDef extends SoundInfo {
  /** Loudness of the sound against the others (the engine's gain for a note at full velocity). */
  level: number;
  /** Add the nodes of one note to `v` (`vel` 0–1). Returns false when this key plays nothing. */
  build(v: Voice, pitch: number, vel: number): boolean;
}

// ---- Subtractive synth: oscillators → filter → amp ------------------------

interface OscSpec {
  type: OscillatorType | 'pulse25' | 'pulse12';
  semis?: number;
  cents?: number;
  level?: number;
  /** Several copies, spread in pitch by ±`spread` cents (supersaw). */
  unison?: number;
  spread?: number;
}

interface Patch {
  oscs: OscSpec[];
  /** A sine an octave down, after the filter. */
  sub?: number;
  /** Breath or air (noise into the filter). */
  noise?: number;
  /** Cutoff at middle C at velocity 0.8 (Hz). */
  cutoff: number;
  q?: number;
  filterType?: BiquadFilterType;
  /** Filter envelope: octaves above the cutoff at its peak, and how fast. */
  fenv?: { oct: number; a: number; d: number; s: number };
  /** 0: same cutoff for every key; 1: the cutoff follows the key. */
  keyTrack?: number;
  /** Octaves the cutoff moves between soft and hard playing. */
  velBright?: number;
  amp: Adsr;
  /** The pitch slides in from `semis` away over `time` seconds. */
  bend?: { semis: number; time: number };
  vibrato?: { rate: number; cents: number; delay: number };
  /** A slow filter wobble. */
  wobble?: { rate: number; oct: number };
  drive?: number;
  hp?: number;
  /** Stereo spread of unison copies, 0–1. */
  width?: number;
}

function cutoffFor(p: Patch, pitch: number, vel: number): number {
  const kt = p.keyTrack ?? 0.5;
  const vb = p.velBright ?? 1;
  return clamp(p.cutoff * Math.pow(2, ((pitch - 60) / 12) * kt) * Math.pow(2, (vel - 0.8) * vb * 2), 30, 18000);
}

function subtractive(v: Voice, pitch: number, vel: number, p: Patch): boolean {
  const ctx = v.ctx;
  const f = mtof(pitch);
  const mix = v.gain(1);
  const width = p.width ?? 0;
  const left = width > 0 ? v.panner(-width) : null;
  const right = width > 0 ? v.panner(width) : null;
  if (left && right) {
    left.connect(mix);
    right.connect(mix);
  }
  const oscs: OscillatorNode[] = [];
  for (const o of p.oscs) {
    const n = o.unison ?? 1;
    const spread = o.spread ?? 0;
    const freq = f * Math.pow(2, (o.semis ?? 0) / 12);
    for (let i = 0; i < n; i++) {
      const det = (o.cents ?? 0) + (n > 1 ? spread * ((2 * i) / (n - 1) - 1) : 0);
      const node =
        o.type === 'pulse25' || o.type === 'pulse12' ? v.wave(pulseWave(ctx, o.type === 'pulse25' ? 0.25 : 0.125), freq, det) : v.osc(o.type, freq, det);
      const g = v.gain((o.level ?? 1) / Math.sqrt(n));
      node.connect(g);
      g.connect(n > 1 && left && right ? (i % 2 ? right : left) : mix);
      oscs.push(node);
    }
  }
  if (p.noise) {
    const n = v.noise();
    const hp = v.filter('highpass', 1200);
    const g = v.gain(p.noise);
    v.chain(n, hp, g, mix);
  }
  if (p.bend) {
    for (const o of oscs) {
      const base = o.detune.value;
      o.detune.setValueAtTime(base + p.bend.semis * 100, v.t);
      o.detune.setTargetAtTime(base, v.t, p.bend.time / 3);
    }
  }
  if (p.vibrato)
    v.lfo(
      p.vibrato.rate,
      p.vibrato.cents,
      oscs.map((o) => o.detune),
      p.vibrato.delay,
    );

  const cut = cutoffFor(p, pitch, vel);
  const filter = v.filter(p.filterType ?? 'lowpass', cut, p.q ?? 0.8);
  if (p.fenv) {
    const peak = clamp(cut * Math.pow(2, p.fenv.oct * (0.4 + 0.6 * vel)), 30, 18000);
    const sus = clamp(cut * Math.pow(2, p.fenv.oct * p.fenv.s * (0.4 + 0.6 * vel)), 30, 18000);
    v.sweep(filter.frequency, cut, peak, p.fenv.a, p.fenv.d, sus);
  }
  if (p.wobble) v.lfo(p.wobble.rate, p.wobble.oct * 1200, [filter.detune]);
  const amp = v.amp(p.amp);
  v.chain(mix, filter, p.drive ? v.shaper(p.drive) : null, p.hp ? v.filter('highpass', p.hp) : null, amp, v.out);
  if (p.sub) {
    const s = v.osc('sine', f / 2);
    const g = v.gain(p.sub);
    v.chain(s, g, amp);
    if (p.bend) {
      s.detune.setValueAtTime(p.bend.semis * 100, v.t);
      s.detune.setTargetAtTime(0, v.t, p.bend.time / 3);
    }
  }
  return true;
}

// ---- FM keys and bells -----------------------------------------------------

/** One FM pair: a sine carrier whose pitch is moved by a sine modulator. */
function fmPair(v: Voice, f: number, ratio: number, index: number, indexEnd: number, decay: number, cents = 0): OscillatorNode {
  const car = v.osc('sine', f, cents);
  const mod = v.osc('sine', f * ratio, cents);
  const depth = v.gain(0);
  mod.connect(depth);
  depth.connect(car.frequency);
  v.sweep(depth.gain, 0, Math.max(index, 0.001) * f * ratio, 0.002, decay, indexEnd * f * ratio);
  return car;
}

/** How long a struck or plucked note rings, shorter for high notes. */
function ring(pitch: number, atC3: number, min = 0.4, max = 12): number {
  return clamp(atC3 * Math.pow(2, -(pitch - 48) / 20), min, max);
}

function electricPiano(v: Voice, pitch: number, vel: number, bright: number): boolean {
  const f = mtof(pitch);
  const decay = ring(pitch, 3.2, 0.6, 6);
  const body = fmPair(v, f, 1, (0.8 + 2.6 * vel) * bright, 0.25, 0.9 + 0.4 * (1 - vel));
  const tine = fmPair(v, f, 14, 1.2 + 2 * vel * bright, 0, 0.06);
  const tineGain = v.gain(0);
  v.sweep(tineGain.gain, 0, 0.18 + 0.25 * vel * bright, 0.002, 0.25, 0);
  const amp = v.amp({ a: 0.002, d: decay, s: 0, r: 0.25 });
  // The classic stereo tremolo of a suitcase electric piano.
  const pan = v.panner(0);
  if (pan) v.lfo(4.6, 0.35, [pan.pan]);
  v.chain(body, amp);
  v.chain(tine, tineGain, amp);
  v.chain(amp, pan, v.out);
  return true;
}

let pianoAmps: number[] | null = null;
/** The partials of a piano string, with the notch where the hammer strikes (1/8 along). */
function pianoSpectrum(): number[] {
  if (!pianoAmps) {
    pianoAmps = [0];
    for (let n = 1; n <= 32; n++) pianoAmps.push((Math.abs(Math.sin((n * Math.PI) / 8)) + 0.15) / Math.pow(n, 1.15));
  }
  return pianoAmps;
}

function piano(v: Voice, pitch: number, vel: number, detune: number, bright: number): boolean {
  const f = mtof(pitch);
  const wave = harmonicWave(v.ctx, 'piano', pianoSpectrum());
  // Two strings a hair apart in tune (the slow beating of a real piano), a third for honky-tonk.
  const s1 = v.wave(wave, f, -detune);
  const s2 = v.wave(wave, f, detune);
  // A touch of FM for the hammer's bright, slightly hard attack.
  const mod = v.osc('sine', f);
  const depth = v.gain(0);
  mod.connect(depth);
  depth.connect(s1.frequency);
  depth.connect(s2.frequency);
  v.sweep(depth.gain, 0, f * (0.3 + 1.2 * vel * bright), 0.002, 0.4, 0);

  const mix = v.gain(0.5);
  s1.connect(mix);
  s2.connect(mix);
  // Highs die away faster than the fundamental: a closing filter.
  const lp = v.filter('lowpass', f * 2, 0.5);
  const top = clamp(f * (3 + 16 * vel * bright), 400, 16000);
  v.sweep(lp.frequency, top * 0.8, top, 0.003, ring(pitch, 1.6, 0.3, 4), clamp(f * 2.5, 200, 8000));
  // Two-stage decay: a quick drop after the hit, then the long ring.
  const prompt = v.gain(1);
  prompt.gain.setValueAtTime(1, v.t);
  prompt.gain.setTargetAtTime(0.4, v.t + 0.01, 0.15);
  const amp = v.amp({ a: 0.002, d: ring(pitch, 7, 1.2, 14), s: 0, r: pitch < 40 ? 0.45 : 0.25 });
  v.chain(mix, lp, prompt, amp, v.out);

  // The hammer's thump.
  const n = v.noise();
  const bp = v.filter('bandpass', clamp(f * 3, 800, 5000), 0.9);
  const hg = v.gain(0);
  v.sweep(hg.gain, 0, 0.12 + 0.25 * vel, 0.001, 0.03, 0);
  v.chain(n, bp, hg, amp);
  return true;
}

function synthPiano(v: Voice, pitch: number, vel: number, house: boolean): boolean {
  const f = mtof(pitch);
  // House piano: the bright, hollow 90s rave piano. Synth piano: a softer, warm one.
  const amps = house ? [0, 1, 0.75, 0.55, 0.45, 0.2, 0.25, 0.1, 0.12, 0.05, 0.05] : [0, 1, 0.5, 0.33, 0.2, 0.15, 0.08, 0.05];
  const wave = harmonicWave(v.ctx, house ? 'housepiano' : 'synthpiano', amps);
  const a = v.wave(wave, f, -4);
  const b = v.wave(wave, f * 2, 3);
  const bg = v.gain(house ? 0.35 : 0.2);
  const mix = v.gain(0.6);
  a.connect(mix);
  v.chain(b, bg, mix);
  const lp = v.filter('lowpass', 1000, house ? 1.2 : 0.7);
  const top = clamp(f * (house ? 14 : 8) * (0.5 + vel), 600, 16000);
  v.sweep(lp.frequency, top, top, 0.002, house ? 0.5 : 0.8, clamp(f * 3, 300, 6000));
  const amp = v.amp({ a: 0.002, d: ring(pitch, house ? 2.2 : 3, 0.5, 6), s: house ? 0.15 : 0.08, r: 0.3 });
  v.chain(mix, lp, amp, v.out);
  return true;
}

function clavinet(v: Voice, pitch: number, vel: number): boolean {
  const f = mtof(pitch);
  const o = v.wave(pulseWave(v.ctx, 0.125), f);
  const bp = v.filter('bandpass', 1000, 1.2);
  const top = clamp(f * (6 + 10 * vel), 500, 9000);
  v.sweep(bp.frequency, top, top, 0.002, 0.25, clamp(f * 3, 400, 4000));
  const hp = v.filter('highpass', 120);
  const amp = v.amp({ a: 0.001, d: ring(pitch, 1.5, 0.3, 3), s: 0, r: 0.06 });
  v.chain(o, bp, hp, amp, v.out);
  return true;
}

/** Bells: inharmonic partials as sines, each dying away at its own speed. */
function bells(v: Voice, pitch: number, vel: number, parts: [number, number, number][], tremolo = 0): boolean {
  const f = mtof(pitch);
  const out = v.gain(1);
  let longest = 0;
  for (const [ratio, level, decay] of parts) {
    if (f * ratio > v.ctx.sampleRate * 0.45) continue;
    const o = v.osc('sine', f * ratio);
    const g = v.gain(0);
    const d = decay * clamp(Math.pow(2, -(pitch - 72) / 24), 0.4, 2);
    v.sweep(g.gain, 0, level * (ratio > 2 ? 0.4 + 0.6 * vel : 1), 0.001, d, 0);
    longest = Math.max(longest, d);
    v.chain(o, g, out);
  }
  const amp = v.amp({ a: 0.001, d: longest * 1.2, s: 0, r: 0.6 });
  if (tremolo) {
    const trem = v.gain(1 - tremolo);
    v.lfo(5.5, tremolo, [trem.gain]);
    v.chain(out, trem, amp, v.out);
  } else v.chain(out, amp, v.out);
  return true;
}

function fmBell(v: Voice, pitch: number, vel: number): boolean {
  const f = mtof(pitch);
  const d = ring(pitch, 6, 1, 8);
  const a = fmPair(v, f, 3.5, 2 + 3 * vel, 0.2, d * 0.5);
  const b = fmPair(v, f, 3.5, 1.5 + 2 * vel, 0.1, d * 0.4, 7);
  const amp = v.amp({ a: 0.001, d, s: 0, r: 0.8 });
  const g = v.gain(0.5);
  a.connect(g);
  b.connect(g);
  v.chain(g, amp, v.out);
  return true;
}

// ---- Organs ------------------------------------------------------------------

/** Footages of the nine drawbars, as harmonics of the 16' fundamental. */
const DRAWBAR_HARMONIC = [1, 3, 2, 4, 6, 8, 10, 12, 16];

/** A drawbar registration such as "888000000" as a wave (played an octave down). */
function drawbarWave(ctx: BaseAudioContext, reg: string): PeriodicWave {
  const amps = new Array<number>(17).fill(0);
  for (let i = 0; i < 9; i++) {
    const level = Number(reg[i] ?? '0');
    const h = DRAWBAR_HARMONIC[i] ?? 1;
    if (level > 0) amps[h] = (amps[h] ?? 0) + Math.pow(10, (-(8 - level) * 3) / 20);
  }
  return harmonicWave(ctx, `drawbar${reg}`, amps);
}

interface OrganSpec {
  reg: string;
  /** Rotating speaker (vibrato and tremolo). */
  leslie: number;
  /** Percussion: a harmonic that pings and dies away. */
  perc?: number;
  click: number;
  drive?: number;
  attack?: number;
  release?: number;
  /** A second rank a few cents off (a pipe organ's chorus). */
  chorus?: number;
}

function organ(v: Voice, pitch: number, vel: number, o: OrganSpec): boolean {
  const f = mtof(pitch);
  const wave = drawbarWave(v.ctx, o.reg);
  const osc = v.wave(wave, f / 2);
  const mix = v.gain(0.8);
  osc.connect(mix);
  const oscs = [osc];
  if (o.chorus) {
    const o2 = v.wave(wave, f / 2, o.chorus);
    const g = v.gain(0.5);
    v.chain(o2, g, mix);
    oscs.push(o2);
  }
  if (o.perc) {
    const p = v.osc('sine', f * o.perc);
    const g = v.gain(0);
    v.sweep(g.gain, 0, 0.5, 0.001, 0.3, 0);
    v.chain(p, g, mix);
  }
  if (o.click) {
    const n = v.noise();
    const hp = v.filter('highpass', 2500);
    const g = v.gain(0);
    v.sweep(g.gain, 0, o.click * (0.5 + 0.5 * vel), 0.0005, 0.008, 0);
    v.chain(n, hp, g, mix);
  }
  const amp = v.amp({ a: o.attack ?? 0.004, d: 0.01, s: 1, r: o.release ?? 0.04 });
  let last: AudioNode = mix;
  if (o.drive) last = v.chain(mix, v.shaper(o.drive), v.filter('lowpass', 5000));
  if (o.leslie) {
    v.lfo(
      5.8,
      9 * o.leslie,
      oscs.map((x) => x.detune),
    );
    const trem = v.gain(1 - 0.12 * o.leslie);
    v.lfo(5.8, 0.12 * o.leslie, [trem.gain]);
    last = v.chain(last, trem);
  }
  v.chain(last, amp, v.out);
  return true;
}

// ---- Plucked strings -----------------------------------------------------------

const NYLON: PluckSpec = { kind: 'nylon', decay: 3.2, damp: 0.5, bright: 0.45, pick: 0.18 };
const STEEL: PluckSpec = { kind: 'steel', decay: 4, damp: 0.3, bright: 0.85, pick: 0.13 };
const MUTED: PluckSpec = { kind: 'muted', decay: 0.28, damp: 0.5, bright: 0.4, pick: 0.2, max: 0.6 };
const ELECTRIC: PluckSpec = { kind: 'electric', decay: 5, damp: 0.25, bright: 0.7, pick: 0.25 };
const DRIVEN: PluckSpec = { kind: 'driven', decay: 7, damp: 0.2, bright: 0.8, pick: 0.2, max: 6 };
const SYNTH_PLUCK: PluckSpec = { kind: 'synthpluck', decay: 1.6, damp: 0.35, bright: 1, pick: 0.5 };
const PIZZ: PluckSpec = { kind: 'pizz', decay: 0.8, damp: 0.45, bright: 0.6, pick: 0.3, max: 1.5 };
const FINGER_BASS: PluckSpec = { kind: 'fingerbass', decay: 2.2, damp: 0.45, bright: 0.35, pick: 0.25, max: 3 };

interface PluckOptions {
  /** Body resonances: [Hz, Q, dB]. */
  body?: [number, number, number][];
  lp?: number;
  drive?: number;
  release?: number;
  /** A second string a few cents off (twelve-string or chorus). */
  chorus?: number;
}

function plucked(v: Voice, pitch: number, vel: number, spec: PluckSpec, o: PluckOptions = {}): boolean {
  const buf = pluckBuffer(v.ctx, spec, pitch);
  const src = v.buffer(buf);
  const mix = v.gain(1);
  src.connect(mix);
  if (o.chorus) {
    const s2 = v.buffer(buf, Math.pow(2, o.chorus / 1200));
    const g = v.gain(0.6);
    v.chain(s2, g, mix);
  }
  const nodes: (AudioNode | null)[] = [mix];
  for (const [freq, q, db] of o.body ?? []) {
    const b = v.filter('peaking', freq, q);
    b.gain.value = db;
    nodes.push(b);
  }
  nodes.push(v.filter('lowpass', clamp((o.lp ?? 9000) * (0.45 + 0.7 * vel), 300, 18000), 0.7));
  if (o.drive) nodes.push(v.shaper(o.drive), v.filter('lowpass', 4200, 0.9));
  const amp = v.amp({ a: 0.001, d: 0.05, s: 1, r: o.release ?? 0.12 });
  nodes.push(amp, v.out);
  v.chain(...nodes);
  v.naturalEnd = v.t + buf.duration;
  return true;
}

// ---- Voices (formant synthesis) ----------------------------------------------

/** Formants (Hz) and their strengths for a few vowels; "n" is the nasal hum. */
const VOWELS: Record<string, { f: number[]; a: number[] }> = {
  a: { f: [730, 1090, 2440, 3400], a: [1, 0.5, 0.25, 0.1] },
  e: { f: [530, 1840, 2480, 3500], a: [1, 0.4, 0.3, 0.1] },
  o: { f: [570, 840, 2410, 3400], a: [1, 0.45, 0.1, 0.05] },
  u: { f: [320, 870, 2240, 3300], a: [1, 0.25, 0.05, 0.03] },
  n: { f: [260, 1500, 2600, 3500], a: [1, 0.06, 0.04, 0.02] },
};

interface FormantBank {
  filters: BiquadFilterNode[];
  gains: GainNode[];
  out: GainNode;
}

function formants(v: Voice, input: AudioNode, vowel: string, scale: number, makeup: number): FormantBank {
  const vw = VOWELS[vowel] ?? VOWELS.a!;
  const out = v.gain(makeup);
  const filters: BiquadFilterNode[] = [];
  const gains: GainNode[] = [];
  for (let k = 0; k < 4; k++) {
    const fr = (vw.f[k] ?? 1000) * scale;
    const bp = v.filter('bandpass', fr, fr / (70 + k * 45));
    const g = v.gain(vw.a[k] ?? 0);
    v.chain(input, bp, g, out);
    filters.push(bp);
    gains.push(g);
  }
  return { filters, gains, out };
}

/** Glide the bank to another vowel between `from` and `to` (seconds). */
function morph(fb: FormantBank, vowel: string, scale: number, from: number, to: number) {
  const vw = VOWELS[vowel] ?? VOWELS.a!;
  for (let k = 0; k < 4; k++) {
    const fl = fb.filters[k];
    const g = fb.gains[k];
    if (!fl || !g) continue;
    const fr = (vw.f[k] ?? 1000) * scale;
    fl.frequency.setValueAtTime(fl.frequency.value, from);
    fl.frequency.linearRampToValueAtTime(fr, to);
    fl.Q.setValueAtTime(fl.Q.value, from);
    fl.Q.linearRampToValueAtTime(fr / (70 + k * 45), to);
    g.gain.setValueAtTime(g.gain.value, from);
    g.gain.linearRampToValueAtTime(vw.a[k] ?? 0, to);
  }
}

/** The buzz of the vocal folds: a sawtooth softened at the top, with vibrato. */
function glottis(v: Voice, f: number, voices: number[], vib: number, vibDelay: number): { out: GainNode; oscs: OscillatorNode[] } {
  const out = v.gain(1 / Math.sqrt(voices.length));
  const tilt = v.filter('lowpass', 2600, 0.5);
  tilt.connect(out);
  const oscs: OscillatorNode[] = [];
  voices.forEach((cents, i) => {
    const o = v.osc('sawtooth', f, cents);
    o.connect(tilt);
    oscs.push(o);
    // Each singer wobbles at their own speed.
    if (vib > 0) v.lfo(4.9 + i * 0.45, vib, [o.detune], vibDelay);
  });
  return { out, oscs };
}

function scaleFor(pitch: number): number {
  return pitch >= 60 ? 1.12 : pitch >= 52 ? 1.05 : 1;
}

function choir(v: Voice, pitch: number, vel: number, vowel: string): boolean {
  const f = mtof(pitch);
  const g = glottis(v, f, [-9, 0, 8, -3], 14, 0.2);
  const breath = v.noise();
  const bg = v.gain(0.05);
  v.chain(breath, bg, g.out);
  const fb = formants(v, g.out, vowel, scaleFor(pitch), vowel === 'u' ? 5 : 3.5);
  const amp = v.amp({ a: 0.35 - 0.15 * vel, d: 0.3, s: 0.9, r: 0.6 });
  v.chain(fb.out, v.filter('highpass', 90), amp, v.out);
  return true;
}

/** "Nah": a nasal hum that opens into an "ah". */
function nah(v: Voice, pitch: number, vel: number): boolean {
  const f = mtof(pitch);
  const scale = scaleFor(pitch);
  const g = glottis(v, f, [0, 6], 16, 0.3);
  // The voice scoops up a little into the note, as a singer does.
  for (const o of g.oscs) {
    o.frequency.setValueAtTime(f * 0.94, v.t);
    o.frequency.setTargetAtTime(f, v.t, 0.03);
  }
  const fb = formants(v, g.out, 'n', scale, 4);
  morph(fb, 'a', scale, v.t + 0.06, v.t + 0.15);
  // The nasal murmur: a low hum that fades as the mouth opens.
  const hum = v.filter('lowpass', 320, 4);
  const hg = v.gain(0);
  hg.gain.setValueAtTime(0.9, v.t);
  hg.gain.setValueAtTime(0.9, v.t + 0.05);
  hg.gain.linearRampToValueAtTime(0, v.t + 0.13);
  v.chain(g.out, hum, hg);
  // The mouth opening makes the vowel louder than the hum.
  const open = v.gain(0.35);
  open.gain.setValueAtTime(0.35, v.t);
  open.gain.setValueAtTime(0.35, v.t + 0.06);
  open.gain.linearRampToValueAtTime(1, v.t + 0.14);
  fb.out.connect(open);
  const amp = v.amp({ a: 0.015, d: 0.4, s: 0.85, r: 0.12 + 0.05 * (1 - vel) });
  v.chain(open, amp);
  hg.connect(amp);
  v.chain(amp, v.filter('highpass', 80), v.out);
  return true;
}

function voxChop(v: Voice, pitch: number, vel: number): boolean {
  const f = mtof(pitch);
  const scale = scaleFor(pitch);
  const g = glottis(v, f, [0], 0, 0);
  const fb = formants(v, g.out, 'o', scale, 4);
  morph(fb, 'a', scale, v.t + 0.02, v.t + 0.12);
  const amp = v.amp({ a: 0.005, d: 0.35, s: 0.0, r: 0.08 });
  const lp = v.filter('lowpass', 2000 + 6000 * vel, 0.7);
  v.chain(fb.out, lp, amp, v.out);
  return true;
}

function synthVoice(v: Voice, pitch: number, vel: number): boolean {
  const f = mtof(pitch);
  const scale = scaleFor(pitch);
  const g = glottis(v, f, [-6, 6], 10, 0.4);
  const fb = formants(v, g.out, 'o', scale, 4);
  morph(fb, 'a', scale, v.t + 0.2, v.t + 0.9);
  const amp = v.amp({ a: 0.12, d: 0.5, s: 0.8, r: 0.5 + 0.2 * vel });
  v.chain(fb.out, amp, v.out);
  return true;
}

// ---- Effects -------------------------------------------------------------------

function riser(v: Voice, pitch: number): boolean {
  const len = clamp(v.duration ?? 4, 0.5, 16);
  const n = v.noise();
  const bp = v.filter('bandpass', 300, 2.5);
  bp.frequency.setValueAtTime(250, v.t);
  bp.frequency.exponentialRampToValueAtTime(9000, v.t + len);
  const f = mtof(pitch);
  const saw = v.osc('sawtooth', f / 2);
  saw.detune.setValueAtTime(-1200, v.t);
  saw.detune.linearRampToValueAtTime(1200, v.t + len);
  const sg = v.gain(0.12);
  const slp = v.filter('lowpass', 400, 1);
  slp.frequency.setValueAtTime(400, v.t);
  slp.frequency.exponentialRampToValueAtTime(8000, v.t + len);
  const mix = v.gain(1);
  v.chain(n, bp, mix);
  v.chain(saw, slp, sg, mix);
  const amp = v.amp({ a: len, d: 0.1, s: 1, r: 0.05 });
  v.chain(mix, amp, v.out);
  return true;
}

function downlifter(v: Voice, pitch: number): boolean {
  const len = clamp(v.duration ?? 2, 0.5, 8);
  const n = v.noise();
  const lp = v.filter('lowpass', 10000, 1.5);
  lp.frequency.setValueAtTime(10000, v.t);
  lp.frequency.exponentialRampToValueAtTime(150, v.t + len);
  const tone = v.osc('sine', mtof(pitch) * 4);
  tone.frequency.exponentialRampToValueAtTime(mtof(pitch) / 4, v.t + len);
  const tg = v.gain(0.3);
  const mix = v.gain(1);
  v.chain(n, lp, mix);
  v.chain(tone, tg, mix);
  const amp = v.amp({ a: 0.01, d: len / 2.5, s: 0, r: 0.1 });
  v.chain(mix, amp, v.out);
  return true;
}

function impact(v: Voice, pitch: number, vel: number): boolean {
  const f = mtof(clamp(pitch, 24, 60));
  const boom = v.osc('sine', f * 3);
  boom.frequency.setValueAtTime(f * 3, v.t);
  boom.frequency.exponentialRampToValueAtTime(f, v.t + 0.15);
  boom.frequency.exponentialRampToValueAtTime(f * 0.7, v.t + 2);
  const bg = v.gain(1);
  const n = v.noise();
  const lp = v.filter('lowpass', 3000 + 3000 * vel, 0.8);
  const ng = v.gain(0);
  v.sweep(ng.gain, 0, 0.8, 0.001, 0.15, 0);
  const mix = v.gain(1);
  v.chain(boom, bg, mix);
  v.chain(n, lp, ng, mix);
  const amp = v.amp({ a: 0.001, d: 1.2, s: 0, r: 0.4 });
  v.chain(mix, v.shaper(0.4), amp, v.out);
  return true;
}

function laser(v: Voice, pitch: number): boolean {
  const f = mtof(pitch);
  const o = v.osc('square', f * 8);
  o.frequency.setValueAtTime(f * 8, v.t);
  o.frequency.exponentialRampToValueAtTime(f, v.t + 0.25);
  const lp = v.filter('lowpass', 6000, 2);
  const amp = v.amp({ a: 0.001, d: 0.3, s: 0, r: 0.05 });
  v.chain(o, lp, amp, v.out);
  return true;
}

function siren(v: Voice, pitch: number): boolean {
  const f = mtof(pitch);
  const o = v.osc('sawtooth', f, 350);
  const o2 = v.osc('square', f, 355);
  v.lfo(0.6, 350, [o.detune, o2.detune], 0, 'triangle');
  const g2 = v.gain(0.3);
  const lp = v.filter('lowpass', 3500, 1);
  const mix = v.gain(0.7);
  o.connect(mix);
  v.chain(o2, g2, mix);
  const amp = v.amp({ a: 0.03, d: 0.1, s: 1, r: 0.2 });
  v.chain(mix, lp, amp, v.out);
  return true;
}

function airHorn(v: Voice, pitch: number, vel: number): boolean {
  return subtractive(v, pitch, vel, {
    oscs: [
      { type: 'sawtooth', unison: 3, spread: 10 },
      { type: 'square', semis: 7, level: 0.25 },
    ],
    cutoff: 4500,
    q: 1,
    keyTrack: 0,
    amp: { a: 0.008, d: 0.1, s: 0.9, r: 0.06 },
    bend: { semis: 0.6, time: 0.06 },
    drive: 0.5,
    hp: 250,
  });
}

// ---- Drum kits ---------------------------------------------------------------------

function drumKit(v: Voice, kitId: string, pitch: number, vel: number): boolean {
  const kit = KITS[kitId];
  if (!kit) return false;
  const buf = drumBuffer(v.ctx, kitId, kit, pitch, v.duration);
  if (!buf) return false;
  const src = v.buffer(buf);
  // Softer hits are darker as well as quieter.
  const cut = 1500 * Math.pow(2, vel * 4);
  if (cut < 16000) v.chain(src, v.filter('lowpass', cut, 0.6), v.out);
  else src.connect(v.out);
  v.oneShotEnd = v.t + buf.duration;
  return true;
}

// ---- The bank --------------------------------------------------------------------

const MELODIC = { msb: 0, lsb: 0 };

function def(
  id: string,
  name: string,
  category: SoundCategory,
  program: number,
  tags: string[],
  level: number,
  build: (v: Voice, pitch: number, vel: number) => boolean,
): SoundDef {
  return { id, name, category, drums: false, match: { program, ...MELODIC }, tags, level, build };
}

function patch(id: string, name: string, category: SoundCategory, program: number, tags: string[], level: number, p: Patch): SoundDef {
  return def(id, name, category, program, tags, level, (v, pitch, vel) => subtractive(v, pitch, vel, p));
}

function kitDef(id: string, name: string, kit: string, program: number, tags: string[]): SoundDef {
  return {
    id,
    name,
    category: 'Drum kits',
    drums: true,
    match: { program, msb: 127, lsb: 0 },
    tags,
    level: 0.9,
    build: (v, pitch, vel) => drumKit(v, kit, pitch, vel),
  };
}

const SAW = (o: Partial<OscSpec> = {}): OscSpec => ({ type: 'sawtooth', ...o });

const DEFS: SoundDef[] = [
  // Drum kits
  kitDef('kit-edm', 'EDM Kit', 'edm', 24, ['edm', 'electronic', 'punchy', 'risers']),
  kitDef('kit-trap', 'Trap Kit', 'trap', 25, ['trap', 'hip hop', '808', 'tight hats']),
  kitDef('kit-house', 'House Kit', 'house', 24, ['house', '909', 'dance']),
  kitDef('kit-bigroom', 'Big Room Kit', 'bigroom', 16, ['big room', 'festival', 'distorted kick']),
  kitDef('kit-808', '808 Kit', '808', 25, ['808', 'analog', 'classic']),
  kitDef('kit-acoustic', 'Acoustic Kit', 'acoustic', 0, ['acoustic', 'pop', 'rock', 'live']),

  // Bass
  patch('bass-sub', 'Sub Bass', 'Bass', 38, ['sub', 'sine', 'deep', 'edm'], 0.85, {
    oscs: [{ type: 'sine' }, { type: 'triangle', semis: 12, level: 0.08 }],
    cutoff: 900,
    keyTrack: 0,
    velBright: 0,
    amp: { a: 0.006, d: 0.1, s: 1, r: 0.08 },
    drive: 0.15,
  }),
  patch('bass-reese', 'Reese Bass', 'Bass', 39, ['reese', 'dnb', 'detuned', 'dark'], 0.55, {
    oscs: [SAW({ cents: -14 }), SAW({ cents: 14 }), SAW({ semis: -12, level: 0.4, cents: 5 })],
    sub: 0.5,
    cutoff: 650,
    q: 1.5,
    keyTrack: 0.3,
    wobble: { rate: 0.35, oct: 0.6 },
    amp: { a: 0.01, d: 0.2, s: 1, r: 0.12 },
    drive: 0.35,
    width: 0.3,
  }),
  patch('bass-dark', 'Dark Bass', 'Bass', 38, ['dark', 'deep', 'edm', 'moody'], 0.6, {
    oscs: [SAW({ cents: -5 }), { type: 'square', cents: 5, level: 0.6 }],
    sub: 0.6,
    cutoff: 260,
    q: 2,
    keyTrack: 0.4,
    fenv: { oct: 1.6, a: 0.005, d: 0.3, s: 0.2 },
    amp: { a: 0.005, d: 0.3, s: 0.85, r: 0.1 },
    drive: 0.2,
  }),
  patch('bass-bend', 'Bend Bass', 'Bass', 38, ['bend', 'slide', 'pitch', 'edm'], 0.6, {
    oscs: [SAW(), { type: 'square', semis: -12, level: 0.5 }],
    sub: 0.5,
    cutoff: 500,
    q: 3,
    keyTrack: 0.5,
    fenv: { oct: 2, a: 0.01, d: 0.25, s: 0.3 },
    bend: { semis: -7, time: 0.16 },
    amp: { a: 0.005, d: 0.3, s: 0.85, r: 0.1 },
    drive: 0.3,
  }),
  patch('bass-drop', 'Drop Bass', 'Bass', 39, ['bend', 'drop', 'dive', 'edm'], 0.6, {
    oscs: [SAW({ cents: -8 }), SAW({ cents: 8 })],
    sub: 0.5,
    cutoff: 700,
    q: 2,
    fenv: { oct: 1.5, a: 0.005, d: 0.3, s: 0.3 },
    bend: { semis: 12, time: 0.2 },
    amp: { a: 0.004, d: 0.3, s: 0.85, r: 0.1 },
    drive: 0.4,
  }),
  def('bass-808', '808 Bass', 'Bass', 38, ['808', 'trap', 'boom', 'glide'], 0.9, (v, pitch, vel) =>
    subtractive(v, pitch, vel, {
      oscs: [{ type: 'sine' }, { type: 'triangle', level: 0.15 }],
      cutoff: 2000,
      keyTrack: 0,
      velBright: 0,
      bend: { semis: 3, time: 0.05 },
      amp: { a: 0.003, d: ring(pitch, 2.5, 0.8, 4), s: 0, r: 0.12 },
      drive: 0.45,
    }),
  ),
  patch('bass-synth', 'Synth Bass', 'Bass', 38, ['classic', 'analog', 'funk'], 0.6, {
    oscs: [SAW(), { type: 'square', level: 0.5, cents: -6 }],
    cutoff: 350,
    q: 4,
    fenv: { oct: 3, a: 0.003, d: 0.2, s: 0.15 },
    amp: { a: 0.003, d: 0.4, s: 0.7, r: 0.08 },
  }),
  patch('bass-wobble', 'Wobble Bass', 'Bass', 39, ['wobble', 'dubstep', 'growl'], 0.55, {
    oscs: [SAW({ cents: -10 }), SAW({ cents: 10 }), { type: 'square', semis: -12, level: 0.5 }],
    cutoff: 500,
    q: 6,
    keyTrack: 0.2,
    wobble: { rate: 3, oct: 1.8 },
    amp: { a: 0.005, d: 0.2, s: 1, r: 0.1 },
    drive: 0.6,
  }),
  def('bass-finger', 'Finger Bass', 'Bass', 33, ['electric bass', 'finger', 'funk', 'pop'], 0.8, (v, pitch, vel) =>
    plucked(v, pitch, vel, FINGER_BASS, {
      body: [[120, 1, 3]],
      lp: 2500,
      release: 0.08,
    }),
  ),

  // Synth lead
  patch('lead-supersaw', 'Supersaw Lead', 'Synth lead', 81, ['supersaw', 'edm', 'trance', 'big'], 0.4, {
    oscs: [SAW({ unison: 7, spread: 28 }), SAW({ semis: 12, level: 0.25, unison: 2, spread: 12 })],
    cutoff: 3500,
    q: 0.9,
    fenv: { oct: 1, a: 0.01, d: 0.4, s: 0.4 },
    amp: { a: 0.006, d: 0.3, s: 0.9, r: 0.25 },
    hp: 150,
    width: 0.7,
  }),
  patch('lead-square', 'Square Lead', 'Synth lead', 80, ['square', 'retro', 'bright'], 0.4, {
    oscs: [{ type: 'square' }, { type: 'square', cents: 7, level: 0.5 }],
    cutoff: 3000,
    q: 1.2,
    fenv: { oct: 1, a: 0.005, d: 0.3, s: 0.5 },
    vibrato: { rate: 5.5, cents: 14, delay: 0.35 },
    amp: { a: 0.005, d: 0.2, s: 0.85, r: 0.12 },
  }),
  patch('lead-saw', 'Saw Lead', 'Synth lead', 81, ['saw', 'classic', 'mono'], 0.45, {
    oscs: [SAW({ cents: -6 }), SAW({ cents: 6 })],
    cutoff: 2500,
    q: 2,
    fenv: { oct: 1.5, a: 0.005, d: 0.25, s: 0.4 },
    vibrato: { rate: 5.2, cents: 12, delay: 0.4 },
    amp: { a: 0.004, d: 0.2, s: 0.9, r: 0.12 },
  }),
  patch('lead-bigroom', 'Big Room Lead', 'Synth lead', 81, ['big room', 'festival', 'stab', 'edm'], 0.35, {
    oscs: [SAW({ unison: 5, spread: 22 }), { type: 'square', semis: -12, level: 0.5 }, SAW({ semis: 12, level: 0.3 })],
    cutoff: 5000,
    q: 1,
    fenv: { oct: 1, a: 0.003, d: 0.2, s: 0.5 },
    amp: { a: 0.003, d: 0.25, s: 0.85, r: 0.15 },
    drive: 0.5,
    hp: 120,
    width: 0.6,
  }),
  patch('lead-chip', 'Chip Lead', 'Synth lead', 80, ['chiptune', '8-bit', 'game'], 0.35, {
    oscs: [{ type: 'pulse25' }],
    cutoff: 12000,
    keyTrack: 0,
    velBright: 0,
    vibrato: { rate: 6, cents: 20, delay: 0.25 },
    amp: { a: 0.002, d: 0.1, s: 0.9, r: 0.04 },
  }),

  // Synth pluck
  patch('pluck-synth', 'Pluck Synth', 'Synth pluck', 81, ['pluck', 'edm', 'short', 'house'], 0.5, {
    oscs: [SAW({ cents: -7 }), SAW({ cents: 7 }), { type: 'square', semis: 12, level: 0.25 }],
    cutoff: 400,
    q: 2,
    fenv: { oct: 3.5, a: 0.002, d: 0.22, s: 0 },
    amp: { a: 0.002, d: 0.6, s: 0, r: 0.15 },
    width: 0.4,
  }),
  patch('pluck-future', 'Future Pluck', 'Synth pluck', 81, ['future bass', 'supersaw', 'chords'], 0.45, {
    oscs: [SAW({ unison: 5, spread: 25 })],
    cutoff: 600,
    q: 1.5,
    fenv: { oct: 3, a: 0.003, d: 0.35, s: 0.1 },
    amp: { a: 0.003, d: 0.9, s: 0, r: 0.2 },
    width: 0.7,
  }),
  def('pluck-bell', 'Bell Pluck', 'Synth pluck', 98, ['bell', 'fm', 'glassy'], 0.5, (v, pitch, vel) => {
    const f = mtof(pitch);
    const car = fmPair(v, f, 3, 1 + 2.5 * vel, 0, 0.3);
    const car2 = fmPair(v, f, 1, 0.8, 0, 0.5, 5);
    const amp = v.amp({ a: 0.001, d: ring(pitch, 1.4, 0.3, 2.5), s: 0, r: 0.15 });
    const g = v.gain(0.6);
    car.connect(g);
    car2.connect(g);
    v.chain(g, amp, v.out);
    return true;
  }),
  def('pluck-string', 'String Pluck', 'Synth pluck', 46, ['pluck', 'string', 'harp-like', 'bright'], 0.8, (v, pitch, vel) =>
    plucked(v, pitch, vel, SYNTH_PLUCK, { lp: 12000, chorus: 6, release: 0.2 }),
  ),

  // Synth brass
  patch('brass-saw', 'Saw Brass', 'Synth brass', 62, ['brass', 'saw', 'stab', 'edm'], 0.45, {
    oscs: [SAW({ cents: -9 }), SAW({ cents: 9 }), SAW({ semis: -12, level: 0.35 })],
    cutoff: 500,
    q: 1.6,
    fenv: { oct: 2.6, a: 0.05, d: 0.35, s: 0.55 },
    bend: { semis: -0.4, time: 0.08 },
    vibrato: { rate: 5, cents: 6, delay: 0.5 },
    amp: { a: 0.02, d: 0.3, s: 0.85, r: 0.18 },
    width: 0.3,
  }),
  patch('brass-poly', 'Poly Brass', 'Synth brass', 63, ['brass', 'analog', '80s'], 0.45, {
    oscs: [SAW({ cents: -6 }), { type: 'pulse25', cents: 6, level: 0.8 }],
    cutoff: 450,
    q: 1,
    fenv: { oct: 2.2, a: 0.12, d: 0.6, s: 0.6 },
    amp: { a: 0.06, d: 0.4, s: 0.85, r: 0.3 },
    width: 0.3,
  }),
  patch('brass-stab', 'Brass Stab', 'Synth brass', 62, ['stab', 'hit', 'short'], 0.45, {
    oscs: [SAW({ unison: 3, spread: 12 }), SAW({ semis: 12, level: 0.3 })],
    cutoff: 700,
    q: 1.4,
    fenv: { oct: 2.8, a: 0.008, d: 0.25, s: 0.2 },
    bend: { semis: -0.6, time: 0.05 },
    amp: { a: 0.004, d: 0.45, s: 0.25, r: 0.12 },
  }),

  // Pad
  patch('pad-soft', 'Soft Pad', 'Pad', 88, ['soft', 'warm', 'ambient', 'slow'], 0.4, {
    oscs: [{ type: 'triangle', cents: -5 }, { type: 'triangle', cents: 5 }, SAW({ level: 0.25, cents: 2 })],
    cutoff: 1100,
    q: 0.7,
    keyTrack: 0.4,
    velBright: 0.5,
    wobble: { rate: 0.2, oct: 0.4 },
    vibrato: { rate: 4, cents: 4, delay: 0 },
    amp: { a: 0.8, d: 1, s: 0.9, r: 1.4 },
    width: 0.5,
  }),
  patch('pad-warm', 'Warm Pad', 'Pad', 89, ['warm', 'analog', 'lush'], 0.35, {
    oscs: [SAW({ unison: 4, spread: 14 })],
    cutoff: 900,
    q: 0.9,
    fenv: { oct: 0.8, a: 1, d: 2, s: 0.6 },
    amp: { a: 0.5, d: 1, s: 0.9, r: 1.2 },
    width: 0.6,
  }),
  patch('pad-supersaw', 'Supersaw Pad', 'Pad', 90, ['supersaw', 'trance', 'big', 'edm'], 0.3, {
    oscs: [SAW({ unison: 7, spread: 30 })],
    cutoff: 2500,
    q: 0.8,
    amp: { a: 0.35, d: 0.5, s: 0.9, r: 0.9 },
    hp: 200,
    width: 0.8,
  }),
  patch('pad-glass', 'Glass Pad', 'Pad', 94, ['glass', 'airy', 'bright', 'shimmer'], 0.4, {
    oscs: [{ type: 'sine' }, { type: 'triangle', semis: 12, level: 0.5, cents: 4 }, { type: 'sine', semis: 19, level: 0.15 }],
    noise: 0.04,
    cutoff: 6000,
    keyTrack: 0,
    amp: { a: 0.45, d: 1, s: 0.85, r: 1.5 },
    vibrato: { rate: 3.5, cents: 5, delay: 0 },
    hp: 250,
  }),
  patch('pad-dark', 'Dark Pad', 'Pad', 95, ['dark', 'cinematic', 'moody'], 0.4, {
    oscs: [SAW({ cents: -7 }), { type: 'square', semis: -12, level: 0.6, cents: 7 }],
    cutoff: 450,
    q: 3,
    keyTrack: 0.3,
    velBright: 0.4,
    wobble: { rate: 0.12, oct: 0.8 },
    amp: { a: 1.2, d: 1, s: 0.9, r: 1.8 },
  }),

  // Keys
  def('keys-ep', 'Electric Piano', 'Keys', 4, ['electric piano', 'fm', 'soul', 'r&b'], 0.55, (v, p, vel) => electricPiano(v, p, vel, 1)),
  def('keys-ep-bright', 'Bright EP', 'Keys', 5, ['electric piano', 'fm', '80s', 'ballad'], 0.5, (v, p, vel) => electricPiano(v, p, vel, 1.8)),
  def('keys-piano-synth', 'Synth Piano', 'Keys', 2, ['piano-like', 'synth', 'soft'], 0.5, (v, p, vel) => synthPiano(v, p, vel, false)),
  def('keys-piano-house', 'House Piano', 'Keys', 1, ['house', 'rave', '90s', 'piano-like'], 0.45, (v, p, vel) => synthPiano(v, p, vel, true)),
  def('keys-clav', 'Clavinet', 'Keys', 7, ['clav', 'funk', 'percussive'], 0.5, clavinet),

  // Piano
  def('piano-grand', 'Grand Piano', 'Piano', 0, ['piano', 'acoustic', 'concert'], 0.55, (v, p, vel) => piano(v, p, vel, 0.8, 1)),
  def('piano-bright', 'Bright Piano', 'Piano', 1, ['piano', 'pop', 'bright'], 0.55, (v, p, vel) => piano(v, p, vel, 1, 1.5)),
  def('piano-honky', 'Honky-Tonk Piano', 'Piano', 3, ['piano', 'saloon', 'detuned'], 0.5, (v, p, vel) => piano(v, p, vel, 11, 1.2)),

  // Organ
  def('organ-drawbar', 'Drawbar Organ', 'Organ', 16, ['organ', 'drawbar', 'gospel', 'soul'], 0.45, (v, p, vel) =>
    organ(v, p, vel, { reg: '888000000', leslie: 1, click: 0.3 }),
  ),
  def('organ-jazz', 'Jazz Organ', 'Organ', 17, ['organ', 'jazz', 'percussion'], 0.45, (v, p, vel) =>
    organ(v, p, vel, { reg: '868000000', leslie: 0.6, perc: 3, click: 0.4 }),
  ),
  def('organ-rock', 'Rock Organ', 'Organ', 18, ['organ', 'rock', 'overdrive'], 0.4, (v, p, vel) =>
    organ(v, p, vel, { reg: '888888888', leslie: 1.2, click: 0.35, drive: 0.45 }),
  ),
  def('organ-church', 'Pipe Organ', 'Organ', 19, ['organ', 'pipe', 'majestic'], 0.4, (v, p, vel) =>
    organ(v, p, vel, { reg: '868806004', leslie: 0, click: 0.1, attack: 0.07, release: 0.3, chorus: 3 }),
  ),
  def('organ-house', 'House Organ', 'Organ', 17, ['house', '90s', 'bass organ', 'dance'], 0.45, (v, pitch, vel) => {
    const f = mtof(pitch);
    const wave = harmonicWave(v.ctx, 'houseorgan', [0, 1, 0.6, 0.5, 0.25, 0, 0.2, 0, 0.1]);
    const o = v.wave(wave, f);
    const lp = v.filter('lowpass', 2000, 0.8);
    const top = clamp(f * 12 * (0.5 + vel), 800, 12000);
    v.sweep(lp.frequency, top, top, 0.002, 0.25, clamp(f * 4, 400, 6000));
    const amp = v.amp({ a: 0.002, d: 0.3, s: 0.45, r: 0.08 });
    v.chain(o, lp, amp, v.out);
    return true;
  }),

  // Guitar
  def('guitar-nylon', 'Nylon Guitar', 'Guitar', 24, ['guitar', 'nylon', 'classical', 'acoustic'], 0.85, (v, p, vel) =>
    plucked(v, p, vel, NYLON, {
      body: [
        [105, 1.2, 5],
        [220, 1.5, 3],
        [2800, 1, -3],
      ],
      lp: 5000,
    }),
  ),
  def('guitar-steel', 'Steel Guitar', 'Guitar', 25, ['guitar', 'steel', 'acoustic', 'strum'], 0.8, (v, p, vel) =>
    plucked(v, p, vel, STEEL, {
      body: [
        [100, 1.2, 4],
        [200, 1.4, 3],
        [3500, 0.8, 2],
      ],
      lp: 11000,
      chorus: 3,
    }),
  ),
  def('guitar-muted', 'Muted Guitar', 'Guitar', 28, ['guitar', 'muted', 'funk', 'chuck'], 0.9, (v, p, vel) =>
    plucked(v, p, vel, MUTED, { body: [[180, 1, 4]], lp: 3000, release: 0.05 }),
  ),
  def('guitar-clean', 'Clean Electric', 'Guitar', 27, ['guitar', 'electric', 'clean', 'chorus'], 0.75, (v, p, vel) =>
    plucked(v, p, vel, ELECTRIC, {
      body: [
        [400, 0.8, 2],
        [2500, 1, 3],
      ],
      lp: 7000,
      chorus: 7,
    }),
  ),
  def('guitar-drive', 'Overdrive Guitar', 'Guitar', 29, ['guitar', 'overdrive', 'rock', 'distorted'], 0.5, (v, p, vel) =>
    plucked(v, p, vel, DRIVEN, { body: [[800, 0.7, 4]], lp: 9000, drive: 0.75, release: 0.15 }),
  ),

  // Strings
  patch('strings-ensemble', 'Strings Ensemble', 'Strings', 48, ['strings', 'orchestra', 'ensemble', 'lush'], 0.38, {
    oscs: [SAW({ unison: 4, spread: 12 }), SAW({ semis: -12, level: 0.3, cents: 4 })],
    cutoff: 2400,
    q: 0.6,
    keyTrack: 0.5,
    fenv: { oct: 0.6, a: 0.3, d: 1, s: 0.5 },
    vibrato: { rate: 5.6, cents: 9, delay: 0.3 },
    amp: { a: 0.28, d: 0.5, s: 0.9, r: 0.5 },
    hp: 120,
    width: 0.6,
  }),
  patch('strings-slow', 'Slow Strings', 'Strings', 49, ['strings', 'slow', 'cinematic'], 0.38, {
    oscs: [SAW({ unison: 4, spread: 14 })],
    cutoff: 1800,
    q: 0.6,
    fenv: { oct: 0.8, a: 1, d: 1.5, s: 0.6 },
    vibrato: { rate: 5.2, cents: 10, delay: 0.6 },
    amp: { a: 0.9, d: 0.5, s: 0.95, r: 1 },
    hp: 120,
    width: 0.6,
  }),
  patch('strings-synth', 'Synth Strings', 'Strings', 50, ['synth strings', 'disco', 'retro'], 0.38, {
    oscs: [SAW({ unison: 3, spread: 18 }), SAW({ semis: 12, unison: 2, spread: 10, level: 0.5 })],
    cutoff: 3500,
    q: 0.8,
    amp: { a: 0.12, d: 0.4, s: 0.85, r: 0.5 },
    vibrato: { rate: 6, cents: 6, delay: 0 },
    hp: 200,
    width: 0.7,
  }),
  def('strings-pizz', 'Pizzicato Strings', 'Strings', 45, ['pizzicato', 'plucked', 'orchestra'], 0.85, (v, p, vel) =>
    plucked(v, p, vel, PIZZ, {
      body: [
        [300, 1, 4],
        [1000, 1.2, 2],
      ],
      lp: 4000,
      chorus: 9,
    }),
  ),

  // Brass
  patch('brass-section', 'Brass Section', 'Brass', 61, ['brass', 'section', 'horns', 'big band'], 0.42, {
    oscs: [SAW({ unison: 3, spread: 9 }), SAW({ semis: -12, level: 0.2 })],
    noise: 0.03,
    cutoff: 450,
    q: 1,
    keyTrack: 0.7,
    fenv: { oct: 2.6, a: 0.07, d: 0.4, s: 0.6 },
    bend: { semis: -0.5, time: 0.07 },
    vibrato: { rate: 5.4, cents: 10, delay: 0.45 },
    amp: { a: 0.04, d: 0.3, s: 0.85, r: 0.2 },
    width: 0.4,
  }),
  patch('brass-trumpet', 'Trumpet', 'Brass', 56, ['trumpet', 'solo', 'jazz'], 0.45, {
    oscs: [SAW()],
    noise: 0.03,
    cutoff: 700,
    q: 1.2,
    keyTrack: 0.8,
    fenv: { oct: 2.4, a: 0.05, d: 0.3, s: 0.6 },
    bend: { semis: -0.7, time: 0.06 },
    vibrato: { rate: 5.6, cents: 12, delay: 0.4 },
    amp: { a: 0.03, d: 0.25, s: 0.85, r: 0.12 },
  }),
  patch('brass-trombone', 'Trombone', 'Brass', 57, ['trombone', 'low brass'], 0.5, {
    oscs: [SAW()],
    noise: 0.02,
    cutoff: 380,
    q: 1,
    keyTrack: 0.7,
    fenv: { oct: 2, a: 0.08, d: 0.4, s: 0.55 },
    bend: { semis: -0.8, time: 0.09 },
    vibrato: { rate: 5, cents: 8, delay: 0.5 },
    amp: { a: 0.05, d: 0.3, s: 0.85, r: 0.15 },
  }),
  patch('brass-horn', 'French Horn', 'Brass', 60, ['horn', 'mellow', 'orchestra'], 0.55, {
    oscs: [SAW(), { type: 'triangle', level: 0.6 }],
    cutoff: 350,
    q: 0.7,
    keyTrack: 0.6,
    fenv: { oct: 1.3, a: 0.12, d: 0.5, s: 0.6 },
    vibrato: { rate: 5, cents: 6, delay: 0.5 },
    amp: { a: 0.08, d: 0.4, s: 0.9, r: 0.25 },
  }),

  // Vocal
  def('vocal-aah', 'Choir Aah', 'Vocal', 52, ['choir', 'aah', 'voices'], 0.5, (v, p, vel) => choir(v, p, vel, 'a')),
  def('vocal-ooh', 'Choir Ooh', 'Vocal', 53, ['choir', 'ooh', 'soft'], 0.5, (v, p, vel) => choir(v, p, vel, 'u')),
  def('vocal-nah', 'Nah Voice', 'Vocal', 54, ['nah', 'voice', 'vocal chop', 'edm'], 0.55, nah),
  def('vocal-chop', 'Vox Chop', 'Vocal', 85, ['vocal chop', 'oh', 'future bass'], 0.55, voxChop),
  def('vocal-synth', 'Synth Voice', 'Vocal', 54, ['synth voice', 'vocoder-like', 'pad'], 0.45, synthVoice),

  // Bells
  def('bells-tubular', 'Tubular Bells', 'Bells', 14, ['bells', 'chimes', 'church bells'], 0.4, (v, p, vel) =>
    bells(v, p, vel, [
      [1, 1, 4],
      [2.76, 0.6, 2.5],
      [5.4, 0.4, 1.5],
      [8.93, 0.25, 0.8],
      [0.5, 0.3, 3],
    ]),
  ),
  def('bells-glock', 'Glockenspiel', 'Bells', 9, ['glockenspiel', 'bright', 'toy'], 0.4, (v, p, vel) =>
    bells(v, p, vel, [
      [1, 1, 1.6],
      [2.76, 0.4, 0.5],
      [5.4, 0.25, 0.25],
    ]),
  ),
  def('bells-musicbox', 'Music Box', 'Bells', 10, ['music box', 'lullaby', 'tiny'], 0.45, (v, p, vel) =>
    bells(v, p, vel, [
      [1, 1, 1.2],
      [3, 0.2, 0.4],
      [6.1, 0.15, 0.15],
    ]),
  ),
  def('bells-vibes', 'Vibraphone', 'Bells', 11, ['vibraphone', 'jazz', 'mallet'], 0.45, (v, p, vel) =>
    bells(
      v,
      p,
      vel,
      [
        [1, 1, 3],
        [4, 0.25, 0.8],
        [10, 0.08, 0.2],
      ],
      0.35,
    ),
  ),
  def('bells-fm', 'FM Bell', 'Bells', 112, ['bell', 'fm', 'digital', 'crystal'], 0.45, fmBell),

  // FX
  def('fx-riser', 'Riser', 'FX', 119, ['riser', 'build-up', 'sweep', 'edm'], 0.55, (v, p) => riser(v, p)),
  def('fx-downlifter', 'Downlifter', 'FX', 103, ['downlifter', 'sweep down', 'transition'], 0.55, (v, p) => downlifter(v, p)),
  def('fx-impact', 'Impact', 'FX', 55, ['impact', 'boom', 'hit', 'drop'], 0.8, impact),
  def('fx-laser', 'Laser', 'FX', 103, ['laser', 'zap', 'sci-fi'], 0.4, (v, p) => laser(v, p)),
  def('fx-siren', 'Siren', 'FX', 103, ['siren', 'alarm', 'rave'], 0.35, (v, p) => siren(v, p)),
  def('fx-airhorn', 'Air Horn', 'FX', 61, ['air horn', 'dancehall', 'hype'], 0.4, airHorn),
];

const BY_ID = new Map(DEFS.map((d) => [d.id, d]));

/** Every sound in the bank, for the sound browser and the engine. */
export const SOUNDS: SoundInfo[] = DEFS.map(({ id, name, category, drums, match, tags }) => ({ id, name, category, drums, match, tags }));

/** How sound `id` is made (undefined for an unknown id). */
export function soundDef(id: string): SoundDef | undefined {
  return BY_ID.get(id);
}

/** Names of the keys of a drum kit (General MIDI map plus Lumora's extras). */
export { DRUM_NOTE_NAMES };
