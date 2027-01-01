// One Knob effects and effect "traits": a few plain qualities of a sound
// (punch, warmth, space, pump, air, lo-fi, crush, squash, and for words also
// dark, tight, echo, width, thin, weight, glue), each 0–1, turned into the
// mixer's own effects (transient shaper, EQ, drive, compressor, multiband,
// sidechain pump, delay and reverb sends). Nothing new plays: every trait
// moves several settings of the effects the Mix page already has.
//
// Two uses share the same math:
// - One Knob effects: eight knobs per part (Track.fx.knobs). They are a layer
//   over the part's own settings: at 0 a knob changes nothing, and the Mix
//   page's settings stay as they were set (`trackMix` adds the knobs when the
//   part plays and in every sound file).
// - "Describe an effect" (app/fxWords.ts): words become traits, and the
//   traits are written into the part's or the master's effects (`withTraits`,
//   `masterWithTraits`), where they can be edited like any other setting.

import type { CompFx, DriveFx, DuckFx, EqFx, MasterFx, MultibandFx, OneKnob, Track, TrackFx, TransientFx } from '../model';
import { ONE_KNOBS } from '../model';
import { DEFAULT_DUCK, DEFAULT_GLUE, FLAT_EQ, RANGES } from './mixFx';
import { DEFAULT_MULTIBAND, DEFAULT_TRANSIENT } from './dynamics/settings';

export const TRAITS = [
  'punch',
  'warmth',
  'space',
  'pump',
  'air',
  'lofi',
  'crush',
  'squash',
  'dark',
  'tight',
  'echo',
  'width',
  'thin',
  'weight',
  'glue',
] as const;
export type Trait = (typeof TRAITS)[number];
/** How much of each trait: 0–1 (words may also give −1 … 0: "no reverb", "less drive", "clean"). */
export type Traits = Partial<Record<Trait, number>>;

export { ONE_KNOBS, type OneKnob };

export const ONE_KNOB_INFO: Record<OneKnob, { name: string; about: string }> = {
  punch: { name: 'Punch', about: 'Harder hits: transient attack up, the ring a touch shorter, a slow-attack compressor' },
  warmth: { name: 'Warmth', about: 'Soft saturation, a fuller low end and a gentler top' },
  space: { name: 'Space', about: 'More reverb, with a little of the tempo delay' },
  pump: { name: 'Pump', about: 'Sidechain pump: dips on every kick and swells back on the beat' },
  air: { name: 'Air', about: 'A bright high shelf and a clean low end' },
  lofi: { name: 'Lo-fi', about: 'Band-limited like an old sampler or radio, with a little grit' },
  crush: { name: 'Crush', about: 'Heavy drive, from crunchy to destroyed' },
  squash: { name: 'Squash', about: 'Multiband (OTT) compression: loud, dense, detail pulled up' },
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Between two frequencies on a log scale (how a filter sweep sounds even). */
const logLerp = (a: number, b: number, t: number) => a * (b / a) ** clamp(t, 0, 1);
/** Too little to hear: left out. */
const TINY = 0.01;
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Only the traits that do something, each clamped to −1 … 1; opposites folded together (−air is dark). */
function tidyTraits(t: Traits): Traits {
  const out: Traits = {};
  for (const k of TRAITS) {
    const v = t[k];
    if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) >= TINY) out[k] = clamp(v, -1, 1);
  }
  const fold = (a: Trait, b: Trait) => {
    const v = out[a];
    if (v !== undefined && v < 0) {
      out[b] = clamp((out[b] ?? 0) - v, -1, 1);
      delete out[a];
    }
  };
  fold('air', 'dark');
  fold('dark', 'air');
  fold('thin', 'weight');
  fold('weight', 'thin');
  return out;
}

const pos = (t: Traits, k: Trait) => Math.max(0, t[k] ?? 0);
const neg = (t: Traits, k: Trait) => Math.max(0, -(t[k] ?? 0));

// ---- EQ -------------------------------------------------------------------------------

/** The EQ with the traits' cuts and shelves on top (undefined: the traits don't touch it). */
export function eqWithTraits(base: EqFx | undefined, t: Traits, master = false): EqFx | undefined {
  const lofi = pos(t, 'lofi');
  const thin = pos(t, 'thin');
  const air = pos(t, 'air');
  const dark = pos(t, 'dark');
  const warmth = pos(t, 'warmth');
  const weight = pos(t, 'weight');
  const clean = air + dark + warmth + weight + thin + lofi;
  if (clean < TINY) return base;
  const start: EqFx = base?.on ? { ...base } : { ...FLAT_EQ };
  // On the master the same words move less (a whole mix is shaped gently).
  const k = master ? 0.5 : 1;
  let lowCut = start.lowCut;
  if (lofi) lowCut = Math.max(lowCut, logLerp(20, master ? 120 : 380, lofi));
  if (thin) lowCut = Math.max(lowCut, logLerp(20, master ? 90 : 300, thin));
  if (air) lowCut = Math.max(lowCut, logLerp(20, master ? 25 : 60, air));
  let highCut = start.highCut;
  if (lofi) highCut = Math.min(highCut, logLerp(20000, master ? 7000 : 3200, lofi));
  if (dark) highCut = Math.min(highCut, logLerp(20000, master ? 9000 : 2600, dark));
  // Shelves and the bell: gains add; a band the user has set keeps its frequency.
  const lowOwn = !!base?.on && base.lowGain !== 0;
  const highOwn = !!base?.on && base.highGain !== 0;
  const midOwn = !!base?.on && base.midGain !== 0;
  const lowGain = start.lowGain + k * (3 * warmth + 5 * weight - 3 * thin);
  const highGain = start.highGain + k * (6 * air - 2.5 * warmth - 4 * dark);
  const midGain = start.midGain + k * 3 * lofi;
  const lowFreq = lowOwn ? start.lowFreq : weight > warmth ? 70 : warmth ? 180 : start.lowFreq;
  const highFreq = highOwn ? start.highFreq : air > dark ? 10000 : dark ? 5000 : warmth ? 7000 : start.highFreq;
  const midFreq = midOwn || !lofi ? start.midFreq : 1200;
  const midQ = midOwn || !lofi ? start.midQ : 0.8;
  return {
    on: true,
    lowCut: Math.round(clamp(lowCut, ...RANGES.lowCut)),
    highCut: Math.round(clamp(highCut, ...RANGES.highCut)),
    lowGain: r1(clamp(lowGain, ...RANGES.gain)),
    lowFreq: Math.round(clamp(lowFreq, ...RANGES.lowFreq)),
    midGain: r1(clamp(midGain, ...RANGES.gain)),
    midFreq: Math.round(clamp(midFreq, ...RANGES.midFreq)),
    midQ: r2(clamp(midQ, ...RANGES.midQ)),
    highGain: r1(clamp(highGain, ...RANGES.gain)),
    highFreq: Math.round(clamp(highFreq, ...RANGES.highFreq)),
  };
}

// ---- The part's inserts ---------------------------------------------------------------

function driveWithTraits(base: DriveFx | undefined, t: Traits): DriveFx | undefined {
  if (neg(t, 'crush') || neg(t, 'warmth') >= 0.5) return base ? { ...base, on: false } : undefined;
  const parts: { amount: number; mix: number }[] = [];
  const warmth = pos(t, 'warmth');
  const crush = pos(t, 'crush');
  const lofi = pos(t, 'lofi');
  if (warmth) parts.push({ amount: 0.28 * warmth, mix: 0.55 * warmth });
  if (crush) parts.push({ amount: 0.35 + 0.65 * crush, mix: 0.6 + 0.4 * crush });
  if (lofi) parts.push({ amount: 0.22 * lofi, mix: 0.5 * lofi });
  if (!parts.length) return base;
  if (base?.on) parts.push({ amount: base.amount, mix: base.mix });
  const amount = 1 - parts.reduce((m, p) => m * (1 - p.amount), 1);
  const mix = Math.max(...parts.map((p) => p.mix));
  return { on: true, amount: r2(clamp(amount, 0, 1)), mix: r2(clamp(mix, 0, 1)) };
}

function transientWithTraits(base: TransientFx | undefined, t: Traits): TransientFx | undefined {
  const punch = pos(t, 'punch');
  const tight = t.tight ?? 0;
  if (!punch && !tight && !neg(t, 'punch')) return base;
  const start = base?.on ? base : { ...DEFAULT_TRANSIENT, on: true };
  const attack = start.attack + 0.7 * punch - 0.5 * neg(t, 'punch') + 0.1 * Math.max(0, tight);
  // Tight: a shorter ring; loose (−tight): a longer one.
  const sustain = start.sustain - 0.15 * punch - 0.7 * tight;
  // A harder attack is louder: a little less out.
  const out = start.out - 1.5 * Math.max(0, attack - start.attack);
  return { ...start, on: true, attack: r2(clamp(attack, -1, 1)), sustain: r2(clamp(sustain, -1, 1)), out: r1(clamp(out, -24, 24)) };
}

/** The compressor the traits call for (the strongest one), unless the part has its own on. */
function compWithTraits(base: CompFx | undefined, t: Traits, master = false): CompFx | undefined {
  if (base?.on) return base;
  const punch = pos(t, 'punch');
  const glue = pos(t, 'glue');
  const tight = pos(t, 'tight');
  const top = Math.max(punch, glue, tight);
  if (top < TINY) return base;
  if (master) {
    // The master's glue: gentle whichever word asked.
    return { on: true, threshold: r1(-6 - 8 * top), ratio: r1(1.5 + 0.8 * top), attack: punch === top ? 30 : 20, release: 200, makeup: r1(1 + 2 * top) };
  }
  if (punch === top) return { on: true, threshold: r1(-10 - 10 * punch), ratio: r1(3 + 2 * punch), attack: 20, release: 100, makeup: r1(2 + 3 * punch) };
  if (tight === top) return { on: true, threshold: r1(-12 - 8 * tight), ratio: 4, attack: 5, release: 80, makeup: r1(1 + 3 * tight) };
  return { on: true, threshold: r1(-8 - 8 * glue), ratio: 2, attack: 30, release: 200, makeup: r1(1 + 2 * glue) };
}

function multibandWithTraits(base: MultibandFx | undefined, t: Traits): MultibandFx | undefined {
  const squash = t.squash ?? 0;
  if (squash <= -0.5) return base ? { ...base, on: false } : undefined;
  if (squash < TINY) return base;
  if (base?.on) return { ...base, depth: r2(Math.max(base.depth, squash)) };
  return { ...DEFAULT_MULTIBAND, on: true, depth: r2(squash), outGain: r1(5 * squash) };
}

function duckWithTraits(base: DuckFx | undefined, t: Traits): DuckFx | undefined {
  const pump = t.pump ?? 0;
  if (pump <= -0.5) return base ? { ...base, on: false } : undefined;
  if (pump < TINY) return base;
  const amount = 0.3 + 0.6 * pump;
  if (base?.on) return { ...base, amount: r2(Math.max(base.amount, amount)) };
  return { ...DEFAULT_DUCK, amount: r2(amount) };
}

/** A send (0–1) with the traits' share added; −1 of the main trait takes it all away. */
function sendWithTraits(base: number, add: number, cut: number): number {
  const v = (base + add) * (1 - clamp(cut, 0, 1));
  return r2(clamp(v, 0, 1));
}

/** A part's effects and reverb send with `traits` written into them. */
export function withTraits(fx: TrackFx | undefined, reverb: number, traits: Traits): { fx: TrackFx | undefined; reverb: number } {
  const t = tidyTraits(traits);
  const f: TrackFx = { ...(fx ?? {}) };
  const set = <K extends keyof TrackFx>(k: K, v: TrackFx[K] | undefined) => {
    if (v === undefined) delete f[k];
    else f[k] = v;
  };
  set('transient', transientWithTraits(f.transient, t));
  set('eq', eqWithTraits(f.eq, t));
  set('drive', driveWithTraits(f.drive, t));
  set('comp', compWithTraits(f.comp, t));
  set('multiband', multibandWithTraits(f.multiband, t));
  set('duck', duckWithTraits(f.duck, t));
  const space = pos(t, 'space');
  // Sends are kept to what still sounds like the part (a send past these buries it), unless it was set higher.
  const delayAdd = 0.35 * pos(t, 'echo') + 0.12 * space + 0.15 * pos(t, 'width');
  const delay = Math.min(sendWithTraits(f.delay ?? 0, delayAdd, Math.max(neg(t, 'echo'), neg(t, 'space'))), Math.max(f.delay ?? 0, 0.5));
  set('delay', delay > 0 ? delay : undefined);
  const revAdd = 0.45 * space + 0.1 * pos(t, 'width');
  const rev = Math.min(sendWithTraits(reverb, revAdd, neg(t, 'space')), Math.max(reverb, 0.75));
  return { fx: Object.keys(f).length ? f : undefined, reverb: rev };
}

/** What the master can't do with these traits (reverb, delay and pump are a part's sends and inserts). */
export function masterCannot(traits: Traits): Trait[] {
  const t = tidyTraits(traits);
  return (['space', 'echo', 'pump', 'crush', 'width'] as const).filter((k) => (t[k] ?? 0) > 0);
}

/** The master's EQ, glue compressor and multiband with `traits` written into them. */
export function masterWithTraits(master: MasterFx | undefined, traits: Traits): MasterFx {
  const t = tidyTraits(traits);
  const m: MasterFx = { ...(master ?? {}) };
  const eq = eqWithTraits(m.eq, t, true);
  if (eq) m.eq = eq;
  const glue = compWithTraits(m.glue ?? { ...DEFAULT_GLUE, on: false }, t, true);
  if (glue?.on) m.glue = glue;
  const mb = multibandWithTraits(m.multiband, { squash: (t.squash ?? 0) * 0.6 });
  if (mb) m.multiband = mb;
  else delete m.multiband;
  return m;
}

// ---- One Knob: the layer over a part's own settings -----------------------------------

export type KnobValues = Partial<Record<OneKnob, number>>;

/** The knobs turned up on a part (none: an empty object). */
export function knobsOf(fx: TrackFx | undefined): KnobValues {
  return fx?.knobs ?? {};
}

export function knobsActive(fx: TrackFx | undefined): boolean {
  const k = fx?.knobs;
  return !!k && ONE_KNOBS.some((id) => (k[id] ?? 0) >= TINY);
}

/** Knob `id` of a part's effects set to `v` (0 takes it away; no knobs left: no `knobs`). */
export function setKnob(fx: TrackFx | undefined, id: OneKnob, v: number): TrackFx | undefined {
  const knobs: KnobValues = { ...knobsOf(fx) };
  const val = r2(clamp(v, 0, 1));
  if (val >= TINY) knobs[id] = val;
  else delete knobs[id];
  const out: TrackFx = { ...(fx ?? {}) };
  if (Object.keys(knobs).length) out.knobs = knobs;
  else delete out.knobs;
  return Object.keys(out).length ? out : undefined;
}

/**
 * What a part plays with: its own effects and reverb send with its One Knob
 * effects on top. The sound engine, the sound files and the sidechain all
 * read this, so a knob is heard everywhere the part is.
 */
export function trackMix(t: Pick<Track, 'fx' | 'reverb'>): { fx: TrackFx | undefined; reverb: number } {
  if (!knobsActive(t.fx)) return { fx: t.fx, reverb: t.reverb };
  const { knobs, ...own } = t.fx!;
  return withTraits(Object.keys(own).length ? own : undefined, t.reverb, knobs as Traits);
}

/** The effects a part plays with (its own and its knobs'). */
export const playedFx = (t: Pick<Track, 'fx' | 'reverb'>): TrackFx | undefined => trackMix(t).fx;
