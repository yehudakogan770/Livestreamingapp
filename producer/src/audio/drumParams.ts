// Drum Setup's per-key parameters, as the Style Creator of a Yamaha PSR-SX /
// Genos keyboard lists them (the XG drum setup underneath): the level, pan
// and effect depths, pitch, filter and envelope of each key, its alternate
// group and whether it hears note-off. Each has the keyboard's own range and
// default; a track keeps only the values changed from the default.
//
// Also here: what a key's values do to the sound (keyTone), for the engine
// (audio/drumTone.ts plays them, live and when rendering a file).

import type { DrumKeySetup, Track } from '../model';

export type DrumParamId = 'level' | keyof DrumKeySetup;

/** The pages of the Drum Setup window, as on the keyboard. */
export type DrumPage = 'instrument' | 'mix' | 'tone';

export interface DrumParam {
  id: DrumParamId;
  /** The keyboard's name for it. */
  name: string;
  /** Shorter, for a narrow screen. */
  short: string;
  min: number;
  max: number;
  def: number;
  page: DrumPage;
  /** The XG Drum Setup NRPN (MSB; the LSB is the key) that sets it on the keyboard; none for settings only Lumora plays. */
  nrpn?: number;
  /** True when the NRPN value is −64 … +63 around 64 (written as value + 64). */
  relative?: boolean;
  /** The heading it sits under on its page (Pitch, Filter, EG), shown with the short name. */
  group?: string;
}

export const DRUM_PARAMS: readonly DrumParam[] = [
  { id: 'level', name: 'Volume', short: 'Volume', min: 0, max: 127, def: 127, page: 'mix', nrpn: 0x1a },
  { id: 'pan', name: 'Pan', short: 'Pan', min: 0, max: 127, def: 64, page: 'mix', nrpn: 0x1c },
  { id: 'reverb', name: 'Reverb Depth', short: 'Reverb', min: 0, max: 127, def: 127, page: 'mix', nrpn: 0x1d },
  { id: 'chorus', name: 'Chorus Depth', short: 'Chorus', min: 0, max: 127, def: 0, page: 'mix', nrpn: 0x1e },
  { id: 'variation', name: 'DSP Depth', short: 'DSP', min: 0, max: 127, def: 0, page: 'mix', nrpn: 0x1f },
  { id: 'coarse', name: 'Pitch Coarse', short: 'Coarse', min: -64, max: 63, def: 0, page: 'tone', nrpn: 0x18, relative: true, group: 'Pitch' },
  { id: 'fine', name: 'Pitch Fine', short: 'Fine', min: -64, max: 63, def: 0, page: 'tone', nrpn: 0x19, relative: true, group: 'Pitch' },
  { id: 'cutoff', name: 'Filter Cutoff', short: 'Cutoff', min: -64, max: 63, def: 0, page: 'tone', nrpn: 0x14, relative: true, group: 'Filter' },
  { id: 'resonance', name: 'Filter Resonance', short: 'Resonance', min: -64, max: 63, def: 0, page: 'tone', nrpn: 0x15, relative: true, group: 'Filter' },
  { id: 'attack', name: 'EG Attack', short: 'Attack', min: -64, max: 63, def: 0, page: 'tone', nrpn: 0x16, relative: true, group: 'EG' },
  { id: 'decay', name: 'EG Decay', short: 'Decay', min: -64, max: 63, def: 0, page: 'tone', nrpn: 0x17, relative: true, group: 'EG' },
  { id: 'group', name: 'Alternate Group', short: 'Alt Group', min: 0, max: 127, def: 0, page: 'instrument' },
  { id: 'keyOff', name: 'Rcv Note Off', short: 'Note Off', min: 0, max: 1, def: 0, page: 'instrument' },
];

export const DRUM_PARAM: Record<DrumParamId, DrumParam> = Object.fromEntries(DRUM_PARAMS.map((p) => [p.id, p])) as Record<DrumParamId, DrumParam>;

/** The keys of DrumKeySetup (every parameter but the level, which lives in Track.drumLevel). */
export const SETUP_KEYS = DRUM_PARAMS.filter((p) => p.id !== 'level').map((p) => p.id as keyof DrumKeySetup);

/** A value as the keyboard shows it. */
export function showDrumValue(id: DrumParamId, v: number): string {
  if (id === 'pan') return v <= 0 ? 'Rnd' : v === 64 ? 'C' : v < 64 ? `L${64 - v}` : `R${v - 64}`;
  if (id === 'group') return v <= 0 ? 'Kit' : String(v);
  if (id === 'keyOff') return v ? 'On' : 'Off';
  if (DRUM_PARAM[id].relative && v > 0) return `+${v}`;
  // A true minus sign (the hyphen sits low and narrow next to the digits).
  return v < 0 ? `\u2212${-v}` : String(v);
}

/** A typed value ("L20", "r5", "C", "rnd", "+12", "on") in the parameter's numbers; null when it can't be read. */
export function parseDrumValue(id: DrumParamId, text: string): number | null {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/\u2212/g, '-');
  if (!t) return null;
  if (id === 'pan') {
    if (t === 'c' || t === 'center') return 64;
    if (t.startsWith('rnd') || t.startsWith('rand')) return 0;
    const m = /^([lr])\s*(\d+)$/.exec(t);
    if (m) return clampParam(id, m[1] === 'l' ? 64 - Number(m[2]) : 64 + Number(m[2]));
  }
  if (id === 'group' && (t === 'kit' || t === 'off')) return 0;
  if (id === 'keyOff') {
    if (t === 'on') return 1;
    if (t === 'off') return 0;
  }
  if (!/^[+-]?\d+$/.test(t)) return null;
  return clampParam(id, Number(t));
}

export function clampParam(id: DrumParamId, v: number): number {
  const p = DRUM_PARAM[id];
  if (!Number.isFinite(v)) return p.def;
  return Math.min(p.max, Math.max(p.min, Math.round(v)));
}

type SetupHolder = Pick<Track, 'drumLevel' | 'drumSetup'>;

/** Key `pitch`'s value of `id` on `track` (the default when it hasn't been changed). */
export function drumValue(track: SetupHolder, pitch: number, id: DrumParamId): number {
  const v = id === 'level' ? track.drumLevel?.[pitch] : track.drumSetup?.[pitch]?.[id];
  return v === undefined ? DRUM_PARAM[id].def : v;
}

/** Every value of key `pitch` (level included), defaults filled in. */
export function drumValues(track: SetupHolder, pitch: number): Record<DrumParamId, number> {
  return Object.fromEntries(DRUM_PARAMS.map((p) => [p.id, drumValue(track, pitch, p.id)])) as Record<DrumParamId, number>;
}

/** Whether key `pitch` has any value changed. */
export function keyEdited(track: SetupHolder, pitch: number): boolean {
  const level = track.drumLevel?.[pitch];
  return (level !== undefined && level !== DRUM_PARAM.level.def) || Object.keys(track.drumSetup?.[pitch] ?? {}).length > 0;
}

/** The keys with any value changed, low to high. */
export function editedKeys(track: SetupHolder): number[] {
  const keys = new Set<number>();
  for (const k of Object.keys(track.drumLevel ?? {})) if (keyEdited(track, Number(k))) keys.add(Number(k));
  for (const k of Object.keys(track.drumSetup ?? {})) if (keyEdited(track, Number(k))) keys.add(Number(k));
  return [...keys].sort((a, b) => a - b);
}

/**
 * `track`'s Drum Setup fields with key `pitch` set to `values` (missing
 * values go back to their defaults; defaults are not kept). Returns the two
 * fields, either left out when empty, for `{ ...rest, ...fields }`.
 */
export function withKeyValues(track: SetupHolder, pitch: number, values: Partial<Record<DrumParamId, number>>): SetupHolder {
  const levels = { ...(track.drumLevel ?? {}) };
  const setups: Record<string, DrumKeySetup> = { ...(track.drumSetup ?? {}) };
  const level = values.level === undefined ? DRUM_PARAM.level.def : clampParam('level', values.level);
  if (level === DRUM_PARAM.level.def) delete levels[pitch];
  else levels[pitch] = level;
  const own: DrumKeySetup = {};
  for (const id of SETUP_KEYS) {
    const v = values[id];
    if (v === undefined) continue;
    const c = clampParam(id, v);
    if (c !== DRUM_PARAM[id].def) own[id] = c;
  }
  if (Object.keys(own).length) setups[pitch] = own;
  else delete setups[pitch];
  const out: SetupHolder = {};
  if (Object.keys(levels).length) out.drumLevel = levels;
  if (Object.keys(setups).length) out.drumSetup = setups;
  return out;
}

/** `track`'s Drum Setup fields with one value of key `pitch` changed. */
export function withDrumValue(track: SetupHolder, pitch: number, id: DrumParamId, v: number): SetupHolder {
  return withKeyValues(track, pitch, { ...drumValues(track, pitch), [id]: v });
}

/**
 * Drum Setup values read from anywhere (a saved style, a file): kept for
 * keys 0–127 and known parameters in range, rounded; defaults and anything
 * else left out.
 */
export function repairDrumSetup(x: unknown): Record<string, DrumKeySetup> | undefined {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return undefined;
  const out: Record<string, DrumKeySetup> = {};
  for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
    const key = Number(k);
    if (!Number.isInteger(key) || key < 0 || key > 127 || typeof v !== 'object' || v === null) continue;
    const own: DrumKeySetup = {};
    for (const id of SETUP_KEYS) {
      const val = (v as Record<string, unknown>)[id];
      if (typeof val !== 'number' || !Number.isFinite(val)) continue;
      const c = clampParam(id, val);
      if (c !== DRUM_PARAM[id].def) own[id] = c;
    }
    if (Object.keys(own).length) out[key] = own;
  }
  return Object.keys(out).length ? out : undefined;
}

// ---- What the values do to the sound ----------------------------------------

/**
 * A drum key's Drum Setup turned into what the engine does to each hit. The
 * keyboard's numbers become sound: the level a volume (squared, as a fader),
 * pitch a detune, cutoff a low-pass (or, raised, a high shelf: brighter),
 * the envelope an attack ramp and a faster fade, the depths sends.
 */
export interface KeyTone {
  /** The key the note is written on (the alternate group's member). */
  key: number;
  /** 0–1. */
  gain: number;
  /** −1 … 1, 'random' for a new place each hit, undefined to leave the sound where it is. */
  pan?: number | 'random';
  /** Pitch change in cents. */
  cents: number;
  /** Low-pass frequency in Hz, when the cutoff is lowered or the resonance changed. */
  cutoff?: number;
  /** The low-pass's Q. */
  q?: number;
  /** High-shelf boost in dB above 3 kHz, when the cutoff is raised. */
  bright?: number;
  /** Attack time in seconds (0: as recorded). */
  attack: number;
  /** Seconds to fade to −60 dB after the attack, when the decay is shortened. */
  decay?: number;
  /** Share of the part's reverb send (1: all of it). */
  reverb: number;
  /** Chorus and DSP sends (0–1). */
  chorus: number;
  variation: number;
  /** Alternate group (0: the kit's own, such as the hi-hats). */
  group: number;
  /** Let go of the hit (a short fade) at note-off. */
  keyOff: boolean;
}

/** Low-pass frequency at cutoff `v` (below 0): an octave every 8 steps down from 18 kHz (−64: about 70 Hz). */
export function cutoffHz(v: number): number {
  return 18000 * 2 ** (Math.min(0, v) / 8);
}

/** The filter's Q at resonance `v`: 0.707 at 0, doubling every 16 steps (+63: about 11). */
export function resonanceQ(v: number): number {
  return Math.SQRT1_2 * 2 ** (v / 16);
}

/** Attack seconds at `v` (above 0): 1 ms doubling every 7 steps (+63: about half a second). */
export function attackSeconds(v: number): number {
  return v > 0 ? 0.001 * 2 ** (v / 7) : 0;
}

/** Seconds to −60 dB at decay `v` (below 0): 2 s halving every 8 steps (−64: about 8 ms). */
export function decaySeconds(v: number): number | undefined {
  return v < 0 ? 2 * 2 ** (v / 8) : undefined;
}

/** Pan of a keyboard pan value (1–127, 64 center) as −1 … 1; 0 is random. */
export function panOf(v: number): number | 'random' {
  if (v <= 0) return 'random';
  return v >= 64 ? Math.min(1, (v - 64) / 63) : Math.max(-1, (v - 64) / 63);
}

/**
 * What the Drum Setup of key `pitch` does to `track`'s hits, or undefined
 * when the key is as the kit has it (nothing to do: the engine plays it as
 * before). Only drum parts (played as written) have a Drum Setup.
 */
export function keyTone(track: Pick<Track, 'follow' | 'drumLevel' | 'drumSetup'>, pitch: number): KeyTone | undefined {
  if (track.follow !== 'fixed' || !keyEdited(track, pitch)) return undefined;
  const v = drumValues(track, pitch);
  const tone: KeyTone = {
    key: pitch,
    gain: (v.level / 127) ** 2,
    cents: v.coarse * 100 + v.fine,
    attack: attackSeconds(v.attack),
    reverb: v.reverb / 127,
    chorus: v.chorus / 127,
    variation: v.variation / 127,
    group: v.group,
    keyOff: v.keyOff > 0,
  };
  if (v.pan !== DRUM_PARAM.pan.def) tone.pan = panOf(v.pan);
  if (v.cutoff < 0 || v.resonance !== 0) {
    tone.cutoff = v.cutoff < 0 ? cutoffHz(v.cutoff) : 16000;
    tone.q = resonanceQ(v.resonance);
  }
  if (v.cutoff > 0) tone.bright = (v.cutoff / 63) * 9;
  const decay = decaySeconds(v.decay);
  if (decay !== undefined) tone.decay = decay;
  return tone;
}

/** How long a hit rings with `tone` applied, given how long it rings as recorded (seconds). */
export function toneRing(tone: KeyTone | undefined, ring: number): number {
  if (!tone) return ring;
  let r = ring / 2 ** (tone.cents / 1200);
  if (tone.decay !== undefined) r = Math.min(r, tone.attack + tone.decay);
  return r + tone.attack;
}
