// Automation on the audio clock: what a lane's 0–1 values mean for each
// parameter (gain, Hz, Q, cents), the lane turned into Web Audio events
// (setValueAtTime and linear or exponential ramps), and the few nodes a
// track gets for it in front of its fader: a high-pass and a low-pass
// filter, a gain and a panner, plus a reverb send of its own.
//
// Playing (play/transport.ts) and drawing a sound file (app/files.ts) both
// schedule the same events, so a sweep sounds the same in either.
//
// The nodes are made only for a track that has automation (they are set to
// let everything through when its lanes are empty), so a style without
// automation plays through exactly the same graph as before.

import type { AutoParam, AutoPoint } from '../model';
import { FX_AUTO_DEFS } from './fxAutomation';

/** One scheduled change of a parameter, in the parameter's own units, at a time on the audio clock. */
export interface AutoEvent {
  /** set: jump there; lin / exp: a linear or exponential ramp from the event before, ending there. */
  kind: 'set' | 'lin' | 'exp';
  time: number;
  value: number;
}

export interface AutoParamDef {
  label: string;
  /** The value (0–1) that leaves the sound as it is. */
  neutral: number;
  /**
   * How a straight line between two points is played: one linear ramp
   * ('lin', the units follow the value in a straight line), one exponential
   * ramp ('exp', frequencies: a straight line in octaves), or short linear
   * steps ('steps', units that bend: gain).
   */
  ramp: 'lin' | 'exp' | 'steps';
  /** 0–1 to the parameter's units. */
  toUnits(v: number): number;
  /** The value as shown on the screen ("1.2 kHz", "L40", "+5 st"). */
  show(v: number): string;
}

/** Lowest and highest filter frequency: 20 Hz … 20 kHz, ten octaves. */
const F_LOW = 20;
const F_RANGE = 1000;
/** Pitch lane: ±12 semitones. */
const PITCH_SEMIS = 12;

export function freqOf(v: number): number {
  return F_LOW * F_RANGE ** clamp01(v);
}
/** The lane value (0–1) of a filter frequency. */
export function freqValue(hz: number): number {
  return clamp01(Math.log(Math.max(F_LOW, hz) / F_LOW) / Math.log(F_RANGE));
}
/** The lane value (0–1) of a pitch change in semitones. */
export function pitchValue(semis: number): number {
  return clamp01(0.5 + semis / (2 * PITCH_SEMIS));
}

const hz = (v: number) => {
  const f = freqOf(v);
  return f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`;
};
const pct = (v: number) => `${Math.round(clamp01(v) * 100)}%`;

const MACRO: AutoParamDef = { label: 'Macro', neutral: 0, ramp: 'lin', toUnits: clamp01, show: pct };

export const AUTO_DEFS: Record<AutoParam, AutoParamDef> = {
  // On top of the fader, as Expression (CC11) is: 100% leaves the mix as it is. Squared, as the fader is.
  volume: { label: 'Volume', neutral: 1, ramp: 'steps', toUnits: (v) => clamp01(v) ** 2, show: pct },
  pan: {
    label: 'Pan',
    neutral: 0.5,
    ramp: 'lin',
    toUnits: (v) => clamp01(v) * 2 - 1,
    show: (v) => {
      const p = Math.round((clamp01(v) * 2 - 1) * 50);
      return p === 0 ? 'C' : p < 0 ? `L${-p}` : `R${p}`;
    },
  },
  lowpass: { label: 'Low-pass', neutral: 1, ramp: 'exp', toUnits: freqOf, show: hz },
  highpass: { label: 'High-pass', neutral: 0, ramp: 'exp', toUnits: freqOf, show: hz },
  // Web Audio's low- and high-pass Q is in dB: −3 dB is flat (no peak), up to an 18 dB peak.
  resonance: { label: 'Resonance', neutral: 0, ramp: 'lin', toUnits: (v) => -3.01 + clamp01(v) * 21, show: pct },
  // A reverb send of its own, added to the mix's.
  reverb: { label: 'Reverb send', neutral: 0, ramp: 'lin', toUnits: clamp01, show: pct },
  pitch: {
    label: 'Pitch',
    neutral: 0.5,
    ramp: 'lin',
    toUnits: (v) => (clamp01(v) - 0.5) * 2 * PITCH_SEMIS * 100,
    show: (v) => {
      const s = Math.round((clamp01(v) - 0.5) * 2 * PITCH_SEMIS);
      return s === 0 ? '0 st' : `${s > 0 ? '+' : ''}${s} st`;
    },
  },
  macro1: MACRO,
  macro2: MACRO,
  macro3: MACRO,
  macro4: MACRO,
  // The part's effects and a granular sound's engine (fxAutomation.ts).
  ...FX_AUTO_DEFS,
};

export function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

/** How a bent line goes from 0 to 1 (`x` 0–1): straight at 0, slow then fast above 0, fast then slow below. */
export function bend(x: number, curve = 0): number {
  const c = Math.max(-1, Math.min(1, curve || 0));
  if (Math.abs(c) < 1e-3) return x;
  const k = c * 6;
  return (Math.exp(k * x) - 1) / (Math.exp(k) - 1);
}

/** A lane's value (0–1) at `tick`: before its first point, that point's; after its last, the last's; `neutral` with none. */
export function valueAt(points: readonly AutoPoint[] | undefined, tick: number, neutral: number): number {
  if (!points?.length) return neutral;
  const first = points[0]!;
  if (tick < first.tick) return first.value;
  // The last point at or before `tick` (the later of two on one tick: the jump has happened).
  let i = 0;
  while (i + 1 < points.length && points[i + 1]!.tick <= tick) i++;
  const a = points[i]!;
  const b = points[i + 1];
  if (!b) return a.value;
  const x = (tick - a.tick) / (b.tick - a.tick);
  return a.value + (b.value - a.value) * bend(x, a.curve);
}

/** Steps a bent line (or a gain line) is played in. */
export const CURVE_STEPS = 16;

/**
 * A lane as events in the parameter's units, from its first point to its
 * last, `clock` giving each tick's time on the audio clock. The first event
 * sets the first point's value; the value holds after the last.
 */
export function laneEvents(points: readonly AutoPoint[], def: AutoParamDef, clock: (tick: number) => number): AutoEvent[] {
  if (!points.length) return [];
  const out: AutoEvent[] = [{ kind: 'set', time: clock(points[0]!.tick), value: def.toUnits(points[0]!.value) }];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const tb = clock(b.tick);
    if (b.tick <= a.tick) {
      // Two points on one tick: a jump.
      out.push({ kind: 'set', time: tb, value: def.toUnits(b.value) });
      continue;
    }
    const kind = def.ramp === 'exp' ? 'exp' : 'lin';
    const curved = Math.abs(a.curve ?? 0) >= 1e-3;
    if (a.value === b.value || (!curved && def.ramp !== 'steps')) {
      out.push({ kind, time: tb, value: def.toUnits(b.value) });
      continue;
    }
    for (let s = 1; s <= CURVE_STEPS; s++) {
      const x = s / CURVE_STEPS;
      const tick = a.tick + (b.tick - a.tick) * x;
      out.push({ kind, time: s === CURVE_STEPS ? tb : clock(tick), value: def.toUnits(a.value + (b.value - a.value) * bend(x, a.curve)) });
    }
  }
  return out;
}

/** The value `events` give at time `t` (before the first: the first's value). */
export function eventValueAt(events: readonly AutoEvent[], t: number): number {
  if (!events.length) return NaN;
  let i = -1;
  while (i + 1 < events.length && events[i + 1]!.time <= t) i++;
  if (i < 0) return events[0]!.value;
  const a = events[i]!;
  const b = events[i + 1];
  if (!b || b.kind === 'set' || b.time <= a.time) return a.value;
  const x = (t - a.time) / (b.time - a.time);
  if (b.kind === 'exp' && a.value > 0 && b.value > 0) return a.value * (b.value / a.value) ** x;
  return a.value + (b.value - a.value) * x;
}

/**
 * `events` from time `t0` on: the value at `t0` set there, then the events
 * after it. Used to start in the middle (a piece of a long file, a change
 * made while playing).
 */
export function eventsFrom(events: readonly AutoEvent[], t0: number): AutoEvent[] {
  if (!events.length) return [];
  const value = eventValueAt(events, t0);
  return [{ kind: 'set', time: t0, value }, ...events.filter((e) => e.time > t0)];
}

/** Put `events` on `param` (what was scheduled from the first event's time on is replaced). */
export function applyEvents(param: AudioParam, events: readonly AutoEvent[]) {
  const first = events[0];
  if (!first) return;
  param.cancelScheduledValues(first.time);
  for (const e of events) {
    if (e.kind === 'set') param.setValueAtTime(e.value, e.time);
    else if (e.kind === 'exp' && e.value > 0) param.exponentialRampToValueAtTime(e.value, e.time);
    else param.linearRampToValueAtTime(e.value, e.time);
  }
}

// ---- A track's nodes --------------------------------------------------------------

/** The nodes automation moves on one track. */
export interface AutoNodes {
  highpass: BiquadFilterNode;
  lowpass: BiquadFilterNode;
  gain: GainNode;
  pan: StereoPannerNode | null;
  /** The track's own extra reverb send (after its fader and pan). */
  send: GainNode;
  /** The Pitch lane's events (cents), read as each drum hit starts; null: none. */
  pitch: AutoEvent[] | null;
  /** Seconds the track's sound is delayed before these nodes (the mixer's alignment); the events move by it. */
  latency?: () => number;
  /**
   * An effect lane's events (fxAutomation.ts) for the track's insert chain,
   * in the knob's units; null: no lane, the effect follows its knob from `from` on.
   */
  fx?: (param: AutoParam, events: readonly AutoEvent[] | null, from: number) => void;
}

/**
 * Put the automation nodes between a track's input and its fader: input →
 * high-pass → low-pass → gain → pan → fader, and a send from after the
 * track's pan (`post`) to the reverb. All start where they let the sound
 * through unchanged.
 */
export function createAutoNodes(ctx: BaseAudioContext, input: AudioNode, fader: AudioNode, post: AudioNode, reverbIn: AudioNode): AutoNodes {
  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = AUTO_DEFS.highpass.toUnits(AUTO_DEFS.highpass.neutral);
  highpass.Q.value = AUTO_DEFS.resonance.toUnits(0);
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = AUTO_DEFS.lowpass.toUnits(AUTO_DEFS.lowpass.neutral);
  lowpass.Q.value = AUTO_DEFS.resonance.toUnits(0);
  const gain = ctx.createGain();
  const pan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
  const send = ctx.createGain();
  send.gain.value = 0;
  input.disconnect();
  input.connect(highpass);
  highpass.connect(lowpass);
  lowpass.connect(gain);
  if (pan) {
    gain.connect(pan);
    pan.connect(fader);
  } else gain.connect(fader);
  post.connect(send);
  send.connect(reverbIn);
  return { highpass, lowpass, gain, pan, send, pitch: null };
}

/** The audio params a lane moves on `nodes` (none for pitch and the macros, which are not on the track). */
export function autoParams(nodes: AutoNodes, param: AutoParam): AudioParam[] {
  switch (param) {
    case 'volume':
      return [nodes.gain.gain];
    case 'pan':
      return nodes.pan ? [nodes.pan.pan] : [];
    case 'lowpass':
      return [nodes.lowpass.frequency];
    case 'highpass':
      return [nodes.highpass.frequency];
    case 'resonance':
      return [nodes.lowpass.Q, nodes.highpass.Q];
    case 'reverb':
      return [nodes.send.gain];
    default:
      return [];
  }
}

/** The pitch change (cents) for a hit starting at `t` on a track with `nodes`. */
export function pitchCents(nodes: AutoNodes | undefined, t: number): number {
  if (!nodes?.pitch?.length) return 0;
  const c = eventValueAt(nodes.pitch, t);
  return Number.isFinite(c) ? c : 0;
}
