// Automation lanes: editing them (each section has its own, like its notes),
// laying them out in time the way the music plays (a section looping, the
// chosen sections one after another, or the song part by part), and putting
// them on the sound engine's clock. Playing (play/transport.ts) and drawing a
// sound file (app/files.ts) use the same layout and the same events.

import type { AutoParam, AutoPoint, Section, SectionId, SongPart, Style, Track, TrackAutomation } from '../model';
import { AUTO_PARAMS, barTicks, sectionTicks } from '../model';
import type { SoundEngine } from '../audio/types';
import { AUTO_DEFS, applyEvents, autoParams, clamp01, eventsFrom, laneEvents, valueAt, type AutoEvent, type AutoParamDef } from '../audio/automation';
import { grainParam, macroParam } from '../audio/synth/play';
import { FX_AUTO_DEFS, FX_GROUP_NAMES, fxKnobValue, fxLaneLive, isFxParam, type FxAutoParam } from '../audio/fxAutomation';
import { synthPreset } from '../audio/synth/presets';
import { playablePatch } from '../audio/synth/userPatches';
import { CC, controllerEvent, type MidiEvent } from '../formats/midi';
import { laneSpan, partStarts } from './song';

// ---- Which lanes a track has --------------------------------------------------------

const MACROS = ['macro1', 'macro2', 'macro3', 'macro4'] as const;
const isMacro = (p: AutoParam): p is (typeof MACROS)[number] => p.startsWith('macro');

/** A Sound Designer sound's macros that move something (a route in its matrix), with their names and values. */
export function trackMacros(voice: string): { param: AutoParam; name: string; value: number }[] {
  const patch = playablePatch(voice)?.patch ?? synthPreset(voice)?.patch;
  if (!patch?.macros?.length || !patch.mod?.length) return [];
  const out: { param: AutoParam; name: string; value: number }[] = [];
  patch.macros.forEach((m, i) => {
    const param = MACROS[i];
    if (param && patch.mod!.some((r) => !r.off && r.source === param && r.amount !== 0)) out.push({ param, name: m.name || `Macro ${i + 1}`, value: m.value });
  });
  return out;
}

/** A granular sound's engine settings (none: the sound has no grains heard). */
function grainOf(voice: string) {
  const g = (playablePatch(voice)?.patch ?? synthPreset(voice)?.patch)?.grain;
  return g && g.level > 0 ? g : undefined;
}

/** A lane a track offers, and the group it is listed under (an effect's lanes; none: the part's own). */
export interface TrackParam {
  param: AutoParam;
  label: string;
  group?: string;
}

/**
 * The lanes a track offers: the mix and filter for every part, pitch for
 * drums, its sound's macros, the knobs of its effects that are on (Shaper,
 * Vocoder, Multiband, Transient) and a granular sound's engine.
 */
export function trackParams(track: Pick<Track, 'part' | 'voice'> & Partial<Pick<Track, 'fx'>>): TrackParam[] {
  const drums = track.part.startsWith('rhythm');
  const base: AutoParam[] = ['volume', 'pan', 'lowpass', 'highpass', 'resonance', 'reverb'];
  if (drums) base.push('pitch');
  const out: TrackParam[] = [
    ...base.map((param) => ({ param, label: AUTO_DEFS[param].label })),
    ...trackMacros(track.voice).map((m) => ({ param: m.param, label: m.name })),
  ];
  const grain = !!grainOf(track.voice);
  for (const p of Object.keys(FX_AUTO_DEFS) as FxAutoParam[]) {
    const d = FX_AUTO_DEFS[p];
    if (d.group === 'grain' ? grain : fxLaneLive(track.fx, p)) out.push({ param: p, label: d.label, group: FX_GROUP_NAMES[d.group] });
  }
  return out;
}

/** The value (0–1) of `param` on `track` that leaves the sound as it is (a macro or an effect: where its knob is). */
export function neutralOf(track: Pick<Track, 'voice'> & Partial<Pick<Track, 'fx'>>, param: AutoParam): number {
  if (isMacro(param)) return trackMacros(track.voice).find((m) => m.param === param)?.value ?? 0;
  if (isFxParam(param)) {
    const d = FX_AUTO_DEFS[param];
    if (d.group !== 'grain') return fxKnobValue(track.fx, param);
    const g = grainOf(track.voice) as unknown as Record<string, number> | undefined;
    return g ? d.fromUnits(g[d.key] ?? 0) : 0;
  }
  return AUTO_DEFS[param].neutral;
}

/** The definition of `param` (a macro's value is its knob, 0–100%). */
export function defOf(param: AutoParam): AutoParamDef {
  return AUTO_DEFS[param];
}

// ---- Editing ------------------------------------------------------------------------------

/** A lane's points made tidy: inside the section, values 0–1, sorted, at most two on one tick. */
export function tidyLane(points: readonly AutoPoint[], length: number): AutoPoint[] {
  const out = points
    .filter((p) => Number.isFinite(p.tick) && Number.isFinite(p.value) && p.tick >= 0 && p.tick <= length)
    .map((p) => {
      const q: AutoPoint = { tick: Math.round(p.tick), value: Math.round(clamp01(p.value) * 1000) / 1000 };
      const c = Math.max(-1, Math.min(1, p.curve ?? 0));
      if (Math.abs(c) >= 0.01) q.curve = Math.round(c * 100) / 100;
      return q;
    })
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.tick - b.p.tick || a.i - b.i)
    .map((x) => x.p);
  // Three or more on one tick: keep the first and the last (the jump).
  return out.filter((p, i) => !(i > 0 && i + 1 < out.length && out[i - 1]!.tick === p.tick && out[i + 1]!.tick === p.tick));
}

/** `sec` with track `track`'s lane `param` set to `points` (empty: the lane goes). */
export function withLane(sec: Section, track: string, param: AutoParam, points: readonly AutoPoint[]): Section {
  const own: TrackAutomation = { ...(sec.automation?.[track] ?? {}) };
  if (points.length) own[param] = [...points];
  else delete own[param];
  const automation = { ...(sec.automation ?? {}) };
  if (Object.keys(own).length) automation[track] = own;
  else delete automation[track];
  const { automation: _old, ...rest } = sec;
  return Object.keys(automation).length ? { ...rest, automation } : rest;
}

/** The style with a lane of section `id` changed. */
export function setLane(style: Style, id: SectionId, track: string, param: AutoParam, points: readonly AutoPoint[]): Style {
  const sec = style.sections[id];
  if (!sec) return style;
  return { ...style, sections: { ...style.sections, [id]: withLane(sec, track, param, tidyLane(points, sectionTicks(style, sec))) } };
}

/**
 * Draw from (t0, v0) to (t1, v1) with the pencil or the line tool: the
 * points between are replaced by a straight line (`step` > 0: one point
 * every step, as the pencil leaves them; 0: just the two ends).
 */
export function drawLine(points: readonly AutoPoint[], t0: number, v0: number, t1: number, v1: number, step = 0): AutoPoint[] {
  const [a, b] =
    t0 <= t1
      ? [
          { t: t0, v: v0 },
          { t: t1, v: v1 },
        ]
      : [
          { t: t1, v: v1 },
          { t: t0, v: v0 },
        ];
  const kept = points.filter((p) => p.tick < a.t || p.tick > b.t);
  const made: AutoPoint[] = [];
  if (step > 0 && b.t > a.t) {
    for (let t = a.t; t < b.t; t += step) made.push({ tick: t, value: a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t) });
    made.push({ tick: b.t, value: b.v });
  } else {
    made.push({ tick: a.t, value: a.v });
    if (b.t !== a.t || b.v !== a.v) made.push({ tick: b.t, value: b.v });
  }
  return [...kept, ...made].sort((x, y) => x.tick - y.tick);
}

/** Lanes repeated or cut when a section changes length (as resizeSection does with notes). */
export function resizeAutomation(automation: Section['automation'], from: number, to: number, bar: number): Section['automation'] {
  if (!automation || from === to) return automation;
  const oldEnd = from * bar;
  const newEnd = to * bar;
  const out: Record<string, TrackAutomation> = {};
  for (const [track, lanes] of Object.entries(automation)) {
    const own: TrackAutomation = {};
    for (const p of AUTO_PARAMS) {
      const pts = lanes[p];
      if (!pts?.length) continue;
      let list = pts.filter((x) => x.tick <= Math.min(oldEnd, newEnd));
      if (to > from)
        for (let off = oldEnd; off < newEnd; off += oldEnd)
          list = list.concat(pts.filter((x) => x.tick + off <= newEnd).map((x) => ({ ...x, tick: x.tick + off })));
      if (to < from && pts.some((x) => x.tick > newEnd)) list.push({ tick: newEnd, value: valueAt(pts, newEnd, 0) });
      if (list.length) own[p] = tidyLane(list, newEnd);
    }
    if (Object.keys(own).length) out[track] = own;
  }
  return Object.keys(out).length ? out : undefined;
}

// ---- Laid out in time ----------------------------------------------------------------------

/** One pass of a section in a piece: where it starts and how long it plays (ticks). */
export interface AutoSpan {
  section: SectionId;
  start: number;
  length: number;
  /** Only this track's lanes (a song part whose lanes differ, see songSpans); none: every track's. */
  track?: string;
  /** Nothing plays here on that track (its lane is silent): its lanes sit at their neutral value. */
  silent?: boolean;
  /** Ticks into its section the span begins (a lane that comes in partway through its loop); none: its start. */
  offset?: number;
}

/** Sections one after another (as app/files.ts sectionNotes plays them: each Main `times` times). */
export function sectionSpans(style: Style, sections: readonly SectionId[], times = 1): AutoSpan[] {
  const out: AutoSpan[] = [];
  let at = 0;
  for (const s of sections)
    for (let i = 0; i < (s.startsWith('main') ? times : 1); i++) {
      const sec = style.sections[s];
      if (!sec) continue;
      const length = sectionTicks(style, sec);
      out.push({ section: s, start: at, length });
      at += length;
    }
  return out;
}

/** The song, part by part: each part loops its section to fill its bars (as songNotes does). */
export function songSpans(style: Style, song: readonly SongPart[]): AutoSpan[] {
  const bar = barTicks(style);
  const starts = partStarts(song);
  const out: AutoSpan[] = [];
  song.forEach((part, i) => {
    const partEnd = (starts[i]! + part.bars) * bar;
    const passes = (section: SectionId, track?: string, startBar = 0) => {
      const sec = style.sections[section];
      if (!sec || !(sec.bars > 0)) return;
      for (let k = -(startBar % sec.bars); k < part.bars; k += sec.bars) {
        const pass = (starts[i]! + k) * bar;
        const start = Math.max(pass, starts[i]! * bar);
        const offset = start - pass;
        out.push({ section, start, length: Math.min(sec.bars * bar - offset, partEnd - start), ...(track ? { track } : {}), ...(offset ? { offset } : {}) });
      }
    };
    if (!part.lanes || !Object.keys(part.lanes).length) {
      passes(part.section);
      return;
    }
    // Lanes of their own (the Clips view): each track follows the section its lane plays, or rests.
    for (const t of style.tracks) {
      const lane = laneSpan(part, t.id);
      if (lane) passes(lane.section, t.id, lane.start);
      else out.push({ section: part.section, start: starts[i]! * bar, length: part.bars * bar, track: t.id, silent: true });
    }
  });
  return out;
}

/** Every lane of a piece, by track and parameter, in ticks from the piece's start. */
export type AutoTimeline = Map<string, Map<AutoParam, AutoPoint[]>>;

/**
 * The lanes of `spans` joined into one line per track and parameter. A
 * parameter used anywhere in the piece starts each pass at that section's
 * value (its own lane, or the neutral value in a section without one), so a
 * sweep in the build-up never carries into the drop.
 */
export function automationTimeline(style: Style, spans: readonly AutoSpan[]): AutoTimeline {
  const out: AutoTimeline = new Map();
  for (const track of style.tracks) {
    const used = new Set<AutoParam>();
    const mine = spans.filter((sp) => !sp.track || sp.track === track.id);
    const laneOf = (sp: AutoSpan, p: AutoParam) => (sp.silent ? undefined : style.sections[sp.section]?.automation?.[track.id]?.[p]);
    for (const sp of mine) for (const p of AUTO_PARAMS) if (laneOf(sp, p)?.length) used.add(p);
    if (!used.size) continue;
    const lanes = new Map<AutoParam, AutoPoint[]>();
    for (const param of AUTO_PARAMS) {
      if (!used.has(param)) continue;
      const neutral = neutralOf(track, param);
      const line: AutoPoint[] = [];
      for (const sp of mine) {
        const lane = laneOf(sp, param);
        if (!lane?.length) {
          line.push({ tick: sp.start, value: neutral }, { tick: sp.start + sp.length, value: neutral });
          continue;
        }
        const o = sp.offset ?? 0;
        const atZero = lane.filter((p) => p.tick <= o);
        line.push({ tick: sp.start, value: valueAt(lane, o, neutral), curve: atZero.length ? atZero[atZero.length - 1]!.curve : 0 });
        for (const p of lane) if (p.tick > o && p.tick < o + sp.length) line.push({ ...p, tick: sp.start + p.tick - o });
        line.push({ tick: sp.start + sp.length, value: valueAt(lane, o + sp.length, neutral) });
      }
      lanes.set(param, line);
    }
    out.set(track.id, lanes);
  }
  return out;
}

/**
 * Put a piece's automation on `engine` from time `from` (seconds on its
 * clock) on; `clock` gives the time of each tick of the piece. A track
 * without lanes that had automation nodes goes back to neutral.
 */
export function scheduleAutomation(engine: SoundEngine, style: Style, timeline: AutoTimeline, clock: (tick: number) => number, from: number) {
  if (!engine.automation) return;
  const t0 = Math.max(0, from);
  for (const track of style.tracks) {
    const lanes = timeline.get(track.id);
    const nodes = engine.automation(track.id, !!lanes);
    if (!nodes) continue;
    for (const param of AUTO_PARAMS) {
      const line = lanes?.get(param);
      const def = AUTO_DEFS[param];
      // Pitch is read as a hit starts, a granular sound's engine with its notes, and the transient shaper is first
      // in the inserts; the rest moves with the delay before them (the mixer's alignment).
      const early = param === 'pitch' || param.startsWith('grain') || param.startsWith('transient');
      const late = early ? 0 : (nodes.latency?.() ?? 0);
      const events: AutoEvent[] = line
        ? eventsFrom(
            laneEvents(line, def, (tick) => clock(tick) + late),
            t0,
          )
        : [{ kind: 'set', time: t0, value: def.toUnits(neutralOf(track, param)) }];
      if (param === 'pitch') {
        nodes.pitch = line ? events : null;
        continue;
      }
      if (isFxParam(param)) {
        const d = FX_AUTO_DEFS[param];
        if (d.group === 'grain') {
          // On the sound itself: each note adds this to its own value (0: the knob as it is).
          const p = grainParam(engine.ctx, track.voice, d.key, !!line);
          const knob = d.toUnits(neutralOf(track, param));
          if (p)
            applyEvents(
              p,
              line ? events.map((e) => ({ ...e, kind: e.kind === 'exp' ? 'lin' : e.kind, value: e.value - knob })) : [{ kind: 'set', time: t0, value: 0 }],
            );
        } else nodes.fx?.(param, line ? events : null, t0);
        continue;
      }
      if (isMacro(param)) {
        // On the sound itself (every track playing it): moved only by a lane, put back without one.
        const i = MACROS.indexOf(param);
        const p = macroParam(engine.ctx, track.voice, i, neutralOf(track, param), !!line);
        if (p) applyEvents(p, events);
        continue;
      }
      for (const p of autoParams(nodes, param)) applyEvents(p, events);
    }
  }
}

/** Every track's automation back to neutral at `at` (stopped: the keys play the plain sound). */
export function resetAutomation(engine: SoundEngine, style: Style, at: number) {
  scheduleAutomation(engine, style, new Map(), () => at, at);
}

// ---- MIDI files ------------------------------------------------------------------------------

/**
 * A track's Volume lanes as Expression (CC11) for a MIDI file: a message at
 * each point and along each ramp whenever the value moves by one step.
 * `scale` turns model ticks into file ticks. None when the track has no
 * Volume lane in the piece.
 */
export function expressionEvents(timeline: AutoTimeline, track: string, channel: number, scale: number): MidiEvent[] {
  const line = timeline.get(track)?.get('volume');
  if (!line?.length) return [];
  const out: MidiEvent[] = [];
  let last = -1;
  const put = (tick: number, v: number) => {
    const cc = Math.round(clamp01(v) * 127);
    if (cc === last) return;
    last = cc;
    out.push(controllerEvent(Math.round(tick * scale), channel, CC.expression, cc));
  };
  const step = 30; // a 64th note
  for (let i = 0; i < line.length; i++) {
    const a = line[i]!;
    put(a.tick, a.value);
    const b = line[i + 1];
    if (!b || b.tick <= a.tick) continue;
    for (let t = a.tick + step; t < b.tick; t += step) put(t, valueAt([a, b], t, a.value));
  }
  return out;
}
