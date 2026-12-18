// Drum rolls and note repeat: one drum key struck again and again at a
// steady rate locked to the tempo (1/8 to 1/32, straight or triplet), as an
// MPC's Note Repeat or a DAW's roll tool does. A roll painted in the editor
// or entered in Step Rec can swell (velocity ramping up), fade (down) or
// stay flat.

import type { Note } from '../model';
import { PPQ, newId } from '../model';

export const ROLL_RATES = ['1/8', '1/8T', '1/16', '1/16T', '1/32', '1/32T'] as const;
export type RollRate = (typeof ROLL_RATES)[number];

export const ROLL_RATE_NAMES: Record<RollRate, string> = {
  '1/8': '1/8',
  '1/8T': '1/8 triplet',
  '1/16': '1/16',
  '1/16T': '1/16 triplet',
  '1/32': '1/32',
  '1/32T': '1/32 triplet',
};

/** Ticks between two hits at `rate` (a triplet: two thirds of the straight value). */
export function rollTicks(rate: RollRate): number {
  const den = Number(rate.slice(2).replace('T', ''));
  const straight = (PPQ * 4) / den;
  return rate.endsWith('T') ? Math.round((straight * 2) / 3) : straight;
}

/** How the velocity moves across a roll. */
export const ROLL_RAMPS = ['up', 'flat', 'down'] as const;
export type RollRamp = (typeof ROLL_RAMPS)[number];
export const ROLL_RAMP_NAMES: Record<RollRamp, string> = { up: 'Swell', flat: 'Flat', down: 'Fade' };

export interface RollSettings {
  rate: RollRate;
  ramp: RollRamp;
  /** The softest and hardest hits (1–127); a flat roll plays every hit at `high`. */
  low: number;
  high: number;
}

export const DEFAULT_ROLL: RollSettings = { rate: '1/16', ramp: 'up', low: 45, high: 115 };

const vel = (v: number) => Math.max(1, Math.min(127, Math.round(v)));

/** Velocity of hit `i` of `count` (a ramp from low to high, or high to low, or flat at high). */
export function rollVelocity(i: number, count: number, s: Pick<RollSettings, 'ramp' | 'low' | 'high'>): number {
  const lo = Math.min(s.low, s.high);
  const hi = Math.max(s.low, s.high);
  if (s.ramp === 'flat' || count <= 1) return vel(hi);
  const t = i / (count - 1);
  return vel(s.ramp === 'up' ? lo + (hi - lo) * t : hi - (hi - lo) * t);
}

/**
 * The hits of a roll on key `pitch` from tick `from` up to (not including)
 * `to`, the first on `from`. Each hit lasts half its step (at least a tick).
 */
export function makeRoll(pitch: number, from: number, to: number, s: RollSettings): Note[] {
  const step = rollTicks(s.rate);
  const start = Math.max(0, Math.round(from));
  const count = Math.max(0, Math.ceil((Math.round(to) - start) / step));
  const length = Math.max(1, Math.round(step / 2));
  const out: Note[] = [];
  for (let i = 0; i < count; i++) {
    out.push({ id: newId('n'), pitch, start: start + Math.round(i * step), length, velocity: rollVelocity(i, count, s) });
  }
  return out;
}

/**
 * Paint a roll into a part: the hits of key `pitch` between `from` and `to`
 * (in either order) are replaced by the roll's, cut at the part's end
 * (`end`). Other keys stay as they are. Returns the notes and the new hits' ids.
 */
export function paintRoll(notes: readonly Note[], pitch: number, from: number, to: number, s: RollSettings, end: number): { notes: Note[]; ids: string[] } {
  const a = Math.max(0, Math.min(from, to));
  const b = Math.min(end, Math.max(from, to));
  if (b <= a) return { notes: [...notes], ids: [] };
  const roll = makeRoll(pitch, a, b, s).filter((n) => n.start < end);
  const kept = notes.filter((n) => !(n.pitch === pitch && n.start >= a && n.start < b));
  return { notes: [...kept, ...roll], ids: roll.map((n) => n.id) };
}
