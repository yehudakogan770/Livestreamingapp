// "Make a build-up" and the drop: one click writes an EDM build-up into the
// last bars of a section — a high-pass sweep (and a reverb wash) on the
// chosen parts (a Shaper on them pumping harder), a snare roll that speeds up from quarters to 32nds with its
// velocity, pitch and volume rising, a riser — then the drop's helpers:
// silence for the last beat, and an impact with a crash on the 1 of the
// section the drop lands on. Everything it writes is ordinary notes and
// automation lanes, so it can be edited (and undone) like anything else.

import type { AutoParam, AutoPoint, KeySound, Note, SectionId, Style, Track } from '../model';
import { PPQ, barTicks, newId, sectionTicks } from '../model';
import { snareBuildUp } from '../theory/patterns';
import { freqValue, pitchValue, valueAt } from '../audio/automation';
import { neutralOf, tidyLane, withLane } from './automation';
import { fxBeats, fxKeySound } from '../library/fx/fxSounds';

/** The drum keys it writes (General MIDI, plus Lumora's extra keys every kit plays). */
export const SNARE_KEY = 38;
export const CLAP_KEY = 39;
export const BUILD_SNARE_KEY = 95;
export const CRASH_KEY = 49;
export const RISER_KEY = 84;
export const IMPACT_KEY = 86;

export interface BuildUpOptions {
  /** The section it goes in, and how many of its last bars it takes. */
  section: SectionId;
  bars: number;
  /** Parts that get the high-pass sweep (and the reverb wash). */
  sweep: readonly string[];
  /** Where the high-pass ends (Hz). */
  sweepTo: number;
  /** The reverb send rises on the swept parts too. */
  wash: boolean;
  /**
   * Swept parts with a Shaper on pump harder into the drop: its depth rises
   * from its knob to full (optional: none, as before, leaves it as it is).
   */
  pump?: boolean;
  /** The snare roll: on which drum part and key; `replace` clears that part's notes in the bars first. */
  roll: { track: string; key: number; replace: boolean } | null;
  /** How far the roll's pitch climbs (semitones, 0: it doesn't). */
  pitchRise: number;
  /** The roll's volume swells from half to full. */
  swell: boolean;
  /**
   * A riser across the build-up, on the roll's part (or the first drum part)
   * on the riser key: the kit's own riser ('kit'), or any sound by its id
   * (riserSoundId: a synth riser, or one from a sound library), set as that
   * key's own sound. An EDM FX from the Loops & FX library (an id of
   * fxSoundIds) is placed to end on the drop, whatever its length.
   */
  riser: 'off' | 'kit' | { riserSoundId: string };
  /** The drop: every part goes silent for the last beat. */
  cutLastBeat: boolean;
  /**
   * The drop: an impact and a crash on the 1 of this section, on this drum part;
   * `soundId` (an EDM FX id, see fxSoundIds('impact')) plays instead of the kit's impact.
   */
  impact: { section: SectionId; track: string; soundId?: string } | null;
}

/** Sensible choices for `section` of `style`: the last 4 bars (or all), every part sweeping but the drums, a snare roll on the second drum part. */
export function defaultBuildUp(style: Style, section: SectionId): BuildUpOptions {
  const sec = style.sections[section];
  const drums = style.tracks.filter((t) => t.part.startsWith('rhythm'));
  const rollTrack = drums.find((t) => t.part === 'rhythm2') ?? drums[0];
  return {
    section,
    bars: Math.max(1, Math.min(4, sec?.bars ?? 4)),
    sweep: style.tracks.filter((t) => !t.part.startsWith('rhythm')).map((t) => t.id),
    sweepTo: 1200,
    wash: true,
    pump: true,
    roll: rollTrack ? { track: rollTrack.id, key: SNARE_KEY, replace: true } : null,
    pitchRise: 7,
    swell: true,
    riser: 'kit',
    cutLastBeat: true,
    impact: null,
  };
}

/** `points` with the stretch from `from` to `to` replaced by `made` (what is before or after stays). */
function putRange(points: readonly AutoPoint[] | undefined, made: readonly AutoPoint[], from: number, to: number): AutoPoint[] {
  return [...(points ?? []).filter((p) => p.tick < from || p.tick > to), ...made].sort((a, b) => a.tick - b.tick);
}

/** The style with the build-up (and the drop helpers) written in. */
export function makeBuildUp(style: Style, o: BuildUpOptions): Style {
  const sec0 = style.sections[o.section];
  if (!sec0) return style;
  let sec = { ...sec0, notes: { ...sec0.notes } };
  const len = sectionTicks(style, sec);
  const bar = barTicks(style);
  const beat = (PPQ * 4) / style.beatUnit;
  const bars = Math.max(1, Math.min(sec.bars, Math.round(o.bars)));
  const start = Math.max(0, len - bars * bar);
  const end = len;
  const cutAt = o.cutLastBeat ? Math.max(start, end - beat) : end;
  const tracks = new Map(style.tracks.map((t) => [t.id, t]));
  const lane = (track: string, param: AutoParam) => sec.automation?.[track]?.[param];
  const setLaneHere = (track: string, param: AutoParam, points: AutoPoint[]) => {
    sec = withLane(sec, track, param, tidyLane(points, len));
  };

  // High-pass sweep, slow at first and fast at the end, and the reverb wash.
  for (const id of o.sweep) {
    if (!tracks.has(id)) continue;
    setLaneHere(
      id,
      'highpass',
      putRange(
        lane(id, 'highpass'),
        [
          { tick: start, value: 0, curve: 0.5 },
          { tick: end, value: freqValue(o.sweepTo) },
        ],
        start,
        end,
      ),
    );
    if (o.wash)
      setLaneHere(
        id,
        'reverb',
        putRange(
          lane(id, 'reverb'),
          [
            { tick: start, value: 0, curve: 0.4 },
            { tick: end, value: 0.45 },
          ],
          start,
          end,
        ),
      );
  }

  // The Shaper pumping harder and harder (the drop's sections play its knob again).
  if (o.pump)
    for (const id of o.sweep) {
      const t = tracks.get(id);
      if (!t?.fx?.shaper?.on) continue;
      const from = neutralOf(t, 'shaperDepth');
      if (from >= 1) continue;
      setLaneHere(
        id,
        'shaperDepth',
        putRange(
          lane(id, 'shaperDepth'),
          [
            { tick: start, value: from, curve: 0.4 },
            { tick: end, value: 1 },
          ],
          start,
          end,
        ),
      );
    }

  // The snare roll: quarters, eighths, 16ths, 32nds, louder all the way.
  const roll = o.roll && tracks.has(o.roll.track) ? o.roll : null;
  if (roll) {
    const hits = snareBuildUp({ bars, beatsPerBar: style.beatsPerBar, beatUnit: style.beatUnit, pitch: roll.key }).notes;
    const kept = hits.map((n) => ({ ...n, start: n.start + start })).filter((n) => n.start < cutAt);
    // Louder all the way to the last hit kept (soft at first, full at the drop).
    const notes: Note[] = kept.map((n, i) => ({
      ...n,
      length: Math.max(1, Math.min(n.length, cutAt - n.start)),
      velocity: Math.round(56 + ((127 - 56) * i) / Math.max(1, kept.length - 1)),
    }));
    const others = (sec.notes[roll.track] ?? []).filter((n) => !roll.replace || n.start < start || n.start >= end);
    sec.notes[roll.track] = [...others, ...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    if (o.pitchRise)
      setLaneHere(
        roll.track,
        'pitch',
        putRange(
          lane(roll.track, 'pitch'),
          [
            { tick: start, value: pitchValue(0), curve: 0.35 },
            { tick: cutAt, value: pitchValue(o.pitchRise) },
          ],
          start,
          end,
        ),
      );
    if (o.swell)
      setLaneHere(
        roll.track,
        'volume',
        putRange(
          lane(roll.track, 'volume'),
          [
            { tick: start, value: 0.55, curve: -0.3 },
            { tick: cutAt, value: 1 },
          ],
          start,
          end,
        ),
      );
  }

  // The riser, from the start of the build-up to the drop.
  let keySounds: { track: string; sound: KeySound } | null = null;
  const riserTrack = roll ? tracks.get(roll.track) : style.tracks.find((t) => t.part.startsWith('rhythm'));
  if (o.riser !== 'off' && riserTrack) {
    // An FX from the library plays its whole length once, so it starts where it ends on the drop.
    const fx = typeof o.riser === 'object' ? fxKeySound(o.riser.riserSoundId) : undefined;
    const fxLen = fx && typeof o.riser === 'object' ? Math.round(fxBeats(o.riser.riserSoundId, style.tempo) * PPQ) : 0;
    const at = fx ? Math.max(0, end - fxLen) : start;
    const own = (sec.notes[riserTrack.id] ?? []).filter((n) => !(n.pitch === RISER_KEY && n.start >= Math.min(at, start) && n.start < end));
    own.push({ id: newId('n'), pitch: RISER_KEY, start: at, length: Math.max(1, (fx ? end : cutAt) - at), velocity: fx ? 100 : 110 });
    sec.notes[riserTrack.id] = own.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    if (typeof o.riser === 'object') keySounds = { track: riserTrack.id, sound: fx ?? { voice: o.riser.riserSoundId, pitch: 60 } };
  }

  // The drop: silence for the last beat on every part.
  if (o.cutLastBeat && cutAt < end) {
    for (const t of style.tracks) {
      const pts = lane(t.id, 'volume');
      const at = valueAt(pts, cutAt, neutralOf(t, 'volume'));
      setLaneHere(t.id, 'volume', [
        ...(pts ?? []).filter((p) => p.tick < cutAt),
        { tick: cutAt, value: at },
        { tick: cutAt, value: 0 },
        { tick: end, value: 0 },
      ]);
    }
  }

  let out: Style = { ...style, sections: { ...style.sections, [o.section]: sec } };

  // The drop: an impact and a crash on the 1 of the section it lands on.
  const imp = o.impact && out.sections[o.impact.section] && tracks.has(o.impact.track) ? o.impact : null;
  if (imp) {
    const target = out.sections[imp.section]!;
    const own = [...(target.notes[imp.track] ?? [])];
    for (const [key, velocity] of [
      [IMPACT_KEY, 120],
      [CRASH_KEY, 112],
    ] as const) {
      if (!own.some((n) => n.pitch === key && n.start === 0)) own.push({ id: newId('n'), pitch: key, start: 0, length: PPQ, velocity });
    }
    own.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    out = { ...out, sections: { ...out.sections, [imp.section]: { ...target, notes: { ...target.notes, [imp.track]: own } } } };
    const sound = imp.soundId ? fxKeySound(imp.soundId) : undefined;
    if (sound) out = { ...out, tracks: out.tracks.map((t: Track) => (t.id === imp.track ? { ...t, keySounds: { ...(t.keySounds ?? {}), [IMPACT_KEY]: sound } } : t)) };
  }

  if (keySounds) {
    const { track, sound } = keySounds;
    out = { ...out, tracks: out.tracks.map((t: Track) => (t.id === track ? { ...t, keySounds: { ...(t.keySounds ?? {}), [RISER_KEY]: sound } } : t)) };
  }
  return out;
}
