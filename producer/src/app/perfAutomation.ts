// FX pads written as automation: the automation lanes are per part
// (app/automation.ts) and have low-pass, high-pass, resonance and a reverb
// send, so a filter sweep or a reverb throw played on a pad while a section
// plays can be written into every part's lanes of that section, where it
// plays again on every pass, in Song and in sound files. Beat repeat, tape
// stop, gate and the echo throw have no lane: they stay live only.

import type { AutoParam, AutoPoint, SectionId, Style } from '../model';
import { sectionTicks } from '../model';
import { setLane } from './automation';
import { freqValue } from '../audio/automation';

export type WritableFx = 'lowpass' | 'highpass' | 'reverb';

export interface FxGesture {
  kind: WritableFx;
  section: SectionId;
  /** Ticks into the section the pad was pressed and let go (let go after the section's end: its end). */
  from: number;
  to: number;
  /** Ticks the sweep takes to reach its far end. */
  sweep: number;
  /** Ticks the filter takes to open again after it is let go. */
  back: number;
  /** The sweep's far ends (Hz) and its resonance (lane value 0–1). */
  lowpassTo: number;
  highpassTo: number;
  resonance: number;
}

/** `points` with everything from `a` to `b` replaced by `made`. */
function splice(points: readonly AutoPoint[] | undefined, a: number, b: number, made: AutoPoint[]): AutoPoint[] {
  return [...(points ?? []).filter((p) => p.tick < a || p.tick > b), ...made].sort((x, y) => x.tick - y.tick);
}

/** The lanes a gesture writes, each with its points (in the section's ticks). */
export function gestureLanes(g: FxGesture, length: number): { param: AutoParam; points: AutoPoint[]; from: number; to: number }[] {
  const a = Math.max(0, Math.min(length, Math.round(g.from)));
  const b = Math.max(a, Math.min(length, Math.round(g.to)));
  if (g.kind === 'reverb') {
    // The send opens at once and shuts when let go (the reverb's tail rings on).
    const pts: AutoPoint[] = [
      { tick: a, value: 0 },
      { tick: a, value: 1 },
      { tick: b, value: 1 },
      { tick: b, value: 0 },
    ];
    return [{ param: 'reverb', points: pts, from: a, to: b }];
  }
  const rest = g.kind === 'lowpass' ? 1 : 0;
  const far = freqValue(g.kind === 'lowpass' ? g.lowpassTo : g.highpassTo);
  // Let go before the sweep's end: it stopped where it had got to (a straight line in octaves, as the pad sweeps).
  const share = g.sweep > 0 ? Math.min(1, (b - a) / g.sweep) : 1;
  const reached = rest + (far - rest) * share;
  const top = Math.min(b, a + Math.max(1, g.sweep));
  const end = Math.min(length, b + Math.max(1, g.back));
  const filter: AutoPoint[] = [
    { tick: a, value: rest },
    { tick: top, value: reached },
    { tick: b, value: reached },
    { tick: end, value: rest },
  ];
  const q = g.resonance * share;
  const res: AutoPoint[] = [
    { tick: a, value: 0 },
    { tick: top, value: q },
    { tick: b, value: q },
    { tick: end, value: 0 },
  ];
  return [
    { param: g.kind, points: filter, from: a, to: end },
    { param: 'resonance', points: res, from: a, to: end },
  ];
}

/** The style with `g` written into every part's lanes of its section (one change). */
export function writeGesture(style: Style, g: FxGesture): Style {
  const sec = style.sections[g.section];
  if (!sec) return style;
  const len = sectionTicks(style, sec);
  let out = style;
  for (const t of style.tracks) {
    for (const lane of gestureLanes(g, len)) {
      const now = out.sections[g.section]?.automation?.[t.id]?.[lane.param];
      out = setLane(out, g.section, t.id, lane.param, splice(now, lane.from, lane.to, lane.points));
    }
  }
  return out;
}
