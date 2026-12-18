// Humanize a whole part or section: timing and velocity moved by a chosen
// amount, the way a drummer plays (the kick steady, the snare a little
// looser, hats and percussion freer and their velocities the most varied),
// plus accents (downbeats, backbeats or both) and an off-beat lift for hats.
// The same seed always gives the same result, so Undo and Redo stay exact.

import type { Note, Section, SectionId, Style, Track } from '../model';
import { barTicks } from '../model';
import { seeded } from '../theory/notation';
import { isMegaVoice, keepMegaZone } from '../theory/megaVoice';

export type AccentPattern = 'none' | 'downbeats' | 'backbeats' | 'both';
export const ACCENT_PATTERNS: readonly [AccentPattern, string][] = [
  ['none', 'No accents'],
  ['downbeats', 'Downbeats (1 and 3)'],
  ['backbeats', 'Backbeats (2 and 4)'],
  ['both', 'Downbeats and backbeats'],
];

export interface HumanizeSettings {
  /** 0–100: how far notes move in time (100 = up to a 32nd note). */
  timing: number;
  /** 0–100: how much velocities vary (100 = up to ±24 on the freest drums). */
  velocity: number;
  accents: AccentPattern;
  /** 0–100: how much the accents stand out (100 = +24 on accents, −12 off them). */
  accentAmount: number;
  seed?: number;
}

/** How free each kind of drum is (timing, velocity), as a drummer plays: the kick tight, hats loose. */
export function drumFreedom(pitch: number): readonly [timing: number, velocity: number] {
  if (pitch === 35 || pitch === 36) return [0.3, 0.35];
  if (pitch >= 37 && pitch <= 40) return [0.6, 0.6];
  if (pitch === 42 || pitch === 44 || pitch === 46) return [0.9, 1];
  if (pitch === 49 || pitch === 51 || pitch === 52 || pitch === 53 || pitch === 55 || pitch === 57 || pitch === 59) return [0.5, 0.5];
  if (pitch >= 41 && pitch <= 50) return [0.6, 0.65];
  return [1, 0.9];
}

const clampVel = (v: number) => Math.max(1, Math.min(127, Math.round(v)));

/**
 * `notes` humanized. `drums`: the part plays drums (each key gets its own
 * freedom); otherwise every note moves alike and notes struck together (a
 * chord) move together. Starts stay inside `len`.
 */
export function humanizePart(
  notes: readonly Note[],
  s: HumanizeSettings,
  o: { drums: boolean; barT: number; beatT: number; len: number; seed: string; mega?: boolean },
): Note[] {
  const rnd = seeded(`${o.seed}:${s.seed ?? 1}`);
  const maxT = (o.beatT / 8) * (s.timing / 100);
  const maxV = 24 * (s.velocity / 100);
  const accUp = 24 * (s.accentAmount / 100);
  const accDown = 12 * (s.accentAmount / 100);
  const chordShift = new Map<number, number>();
  return notes.map((n) => {
    const [ft, fv] = o.drums ? drumFreedom(n.pitch) : [0.7, 0.6];
    const r = () => rnd() * 2 - 1;
    let dt: number;
    if (o.drums) dt = r() * maxT * ft;
    else {
      // A chord stays together.
      if (!chordShift.has(n.start)) chordShift.set(n.start, r() * maxT * ft);
      dt = chordShift.get(n.start)!;
    }
    let v = n.velocity + r() * maxV * fv;
    // Accents on the grid of the beat (the note as written).
    if (s.accents !== 'none' && accUp > 0) {
      const inBar = n.start % o.barT;
      const beat = Math.round(inBar / o.beatT);
      const onBeat = Math.abs(inBar - beat * o.beatT) < o.beatT / 16;
      const beats = Math.round(o.barT / o.beatT);
      const down = onBeat && beat % 2 === 0 && beat < beats;
      const back = onBeat && beat % 2 === 1;
      const accented = (s.accents === 'downbeats' || s.accents === 'both') && down ? true : (s.accents === 'backbeats' || s.accents === 'both') && back;
      if (accented) v += accUp * (o.drums ? fv + 0.4 : 0.8);
      else if (!onBeat && o.drums && (n.pitch === 42 || n.pitch === 44)) v -= accDown * 0.5;
      else if (!onBeat) v -= accDown * (o.drums ? fv : 0.5);
    }
    const start = Math.max(0, Math.min(o.len - 1, Math.round(n.start + dt)));
    // A note pushed late ends where the part does.
    // A Mega Voice's velocity stays in its way of playing (theory/megaVoice.ts).
    return { ...n, start, length: Math.max(1, Math.min(n.length, o.len - start)), velocity: o.mega ? keepMegaZone(n.velocity, v) : clampVel(v) };
  });
}

/** The tracks of `style` a humanize applies to: all of them, or one. */
export type HumanizeScope = { section: SectionId; trackId?: string } | { allSections: true; trackId?: string };

/** `style` with the notes of the scope humanized. */
export function humanizeStyle(style: Style, scope: HumanizeScope, s: HumanizeSettings): Style {
  const barT = barTicks(style);
  const beatT = barT / style.beatsPerBar;
  const ids = 'section' in scope ? [scope.section] : (Object.keys(style.sections) as SectionId[]);
  const sections = { ...style.sections };
  let changed = false;
  for (const id of ids) {
    const sec = sections[id];
    if (!sec) continue;
    const notes: Section['notes'] = { ...sec.notes };
    for (const t of style.tracks as Track[]) {
      if (scope.trackId && t.id !== scope.trackId) continue;
      const ns = notes[t.id];
      if (!ns?.length) continue;
      notes[t.id] = humanizePart(ns, s, { drums: t.follow === 'fixed', barT, beatT, len: sec.bars * barT, seed: `${id}:${t.id}`, mega: isMegaVoice(t.voice) });
      changed = true;
    }
    sections[id] = { ...sec, notes };
  }
  return changed ? { ...style, sections } : style;
}
