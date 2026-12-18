// "Make sections for me": the rest of a style made from what is already
// there, the way an arranger keyboard's preset styles are built. Main B, C
// and D from Main A, each busier than the one before (more hats and
// percussion, ghost notes, bass and chord rhythm variations, wider voicings)
// with the same sounds; Fill A–D and the Break, each one bar fitted to its
// Main (the Main's groove, then a drum fill — snare rolls, tom runs — with
// bass and chord pickups into the next bar); and Intro A–C and Ending A–C
// from the Mains (a thinner start building in, and endings that land on one
// held final hit). Everything is written in the parts' own notes, so it
// follows the chord the left hand holds as the Mains do.

import type { Note, Section, SectionId, Style, Track } from '../model';
import { barTicks, newId } from '../model';
import { seeded } from '../theory/notation';

export const MAINS = ['mainA', 'mainB', 'mainC', 'mainD'] as const;
export const FILLS = ['fillA', 'fillB', 'fillC', 'fillD'] as const;
export const INTROS = ['introA', 'introB', 'introC'] as const;
export const ENDINGS = ['endingA', 'endingB', 'endingC'] as const;

/** The sections "Make sections for me" can make, and what each is made from. */
export const MADE_FROM: Partial<Record<SectionId, SectionId>> = {
  mainB: 'mainA',
  mainC: 'mainA',
  mainD: 'mainA',
  fillA: 'mainA',
  fillB: 'mainB',
  fillC: 'mainC',
  fillD: 'mainD',
  break: 'mainD',
  introA: 'mainA',
  introB: 'mainB',
  introC: 'mainC',
  endingA: 'mainA',
  endingB: 'mainB',
  endingC: 'mainD',
};

const KICKS = new Set([35, 36]);
const SNARES = new Set([37, 38, 39, 40]);
const HATS = new Set([42, 44, 46]);
const CYMBALS = new Set([49, 51, 52, 53, 55, 57, 59]);
const CRASH = 49;
const CLOSED_HAT = 42;
const OPEN_HAT = 46;
const SNARE = 38;
const SHAKER = 82;
const TAMBOURINE = 54;
const TOMS = [50, 48, 47, 45, 43, 41];

const clampVel = (v: number) => Math.max(1, Math.min(127, Math.round(v)));
const note = (pitch: number, start: number, length: number, velocity: number): Note => ({
  id: newId('n'),
  pitch,
  start: Math.round(start),
  length: Math.max(1, Math.round(length)),
  velocity: clampVel(velocity),
});
const copy = (ns: readonly Note[], shift = 0): Note[] => ns.map((n) => ({ ...n, id: newId('n'), start: n.start + shift }));
const key = (n: Pick<Note, 'pitch' | 'start'>) => `${n.pitch}:${n.start}`;

/** `ns` without two notes of the same key at the same time, and cut to end inside `len`. */
function tidy(ns: Note[], len: number): Note[] {
  const seen = new Set<string>();
  const out: Note[] = [];
  for (const n of [...ns].sort((a, b) => a.start - b.start || a.pitch - b.pitch)) {
    if (n.start < 0 || n.start >= len || seen.has(key(n))) continue;
    seen.add(key(n));
    out.push({ ...n, length: Math.max(1, Math.min(n.length, len - n.start)) });
  }
  return out;
}

/** The notes of `track` in `sec`. */
const partNotes = (sec: Section | undefined, t: Track): Note[] => sec?.notes[t.id] ?? [];

interface Grid {
  barT: number;
  beatT: number;
  step: number;
  beats: number;
}

function grid(style: Style): Grid {
  const barT = barTicks(style);
  const beatT = barT / style.beatsPerBar;
  return { barT, beatT, step: beatT / 4, beats: style.beatsPerBar };
}

// ---- Main B, C and D ------------------------------------------------------------

/** Drums one level busier (1–3): hats, ghost notes, open hats and kick pushes added. */
function busierDrums(src: readonly Note[], level: number, g: Grid, len: number, rnd: () => number): Note[] {
  const out = copy(src);
  const has = new Set(out.map(key));
  const add = (pitch: number, start: number, velocity: number) => {
    const n = note(pitch, start, 60, velocity);
    if (start >= 0 && start < len && !has.has(key(n))) {
      has.add(key(n));
      out.push(n);
    }
  };
  const hats = src.filter((n) => HATS.has(n.pitch));
  const hatVel = hats.length ? hats.reduce((a, n) => a + n.velocity, 0) / hats.length : 80;
  const snares = src.filter((n) => SNARES.has(n.pitch));
  const snareKey = snares[0]?.pitch ?? SNARE;
  for (let t = 0; t < len; t += g.step) {
    const inBeat = t % g.beatT;
    const offbeat = inBeat === g.beatT / 2;
    const sixteenth = inBeat === g.step || inBeat === 3 * g.step;
    // Main B: closed hats on every eighth where there are none.
    if (level >= 1 && (inBeat === 0 || offbeat) && !src.some((n) => HATS.has(n.pitch) && n.start === t)) add(CLOSED_HAT, t, hatVel * (offbeat ? 0.85 : 0.7));
    // Main C: soft sixteenths between them, and ghost snares before the backbeat.
    if (level >= 2 && sixteenth) add(CLOSED_HAT, t, hatVel * 0.5);
    if (level >= 2 && inBeat === 3 * g.step && Math.floor(t / g.beatT) % 2 === 0 && rnd() < 0.6) add(snareKey, t, 42);
    // Main D: an open hat at the end of each bar, a kick push into every other bar.
    if (level >= 3 && t % g.barT === g.barT - g.beatT / 2) add(OPEN_HAT, t, hatVel * 0.95);
    if (level >= 3 && t % (2 * g.barT) === 2 * g.barT - g.step) add(36, t, 92);
  }
  // Main C and D open with a cymbal.
  if (level >= 2 && !src.some((n) => n.start === 0 && CYMBALS.has(n.pitch))) add(CRASH, 0, level === 3 ? 116 : 104);
  // Played a little harder, as an arranger's Mains are.
  return out.map((n) => ({ ...n, velocity: clampVel(n.velocity * (1 + level * 0.02)) }));
}

/** A percussion layer one level busier: shaker sixteenths and a tambourine on the backbeat (Rhythm 2). */
function busierPerc(src: readonly Note[], level: number, g: Grid, len: number): Note[] {
  const out = copy(src);
  const has = new Set(out.map(key));
  const add = (pitch: number, start: number, velocity: number) => {
    const n = note(pitch, start, 60, velocity);
    if (!has.has(key(n))) {
      has.add(key(n));
      out.push(n);
    }
  };
  for (let t = 0; t < len; t += g.step) {
    const inBeat = t % g.beatT;
    if (level >= 1 && (inBeat === 0 || inBeat === g.beatT / 2)) add(SHAKER, t, inBeat === 0 ? 70 : 56);
    if (level >= 2) add(SHAKER, t, inBeat === 0 ? 72 : 48);
    if (level >= 3 && Math.floor(t / g.beatT) % 2 === 1 && inBeat === 0) add(TAMBOURINE, t, 90);
  }
  return out;
}

/** A bass line one level busier: octave pops and eighth-note repeats in its gaps. */
function busierBass(src: readonly Note[], level: number, g: Grid, len: number): Note[] {
  const out = copy(src);
  const sorted = [...src].sort((a, b) => a.start - b.start);
  sorted.forEach((n, i) => {
    const next = sorted[i + 1]?.start ?? len;
    const gap = next - (n.start + Math.min(n.length, g.beatT / 2));
    // Main B: an octave pop on the off-beat after a long note.
    if (level >= 1 && next - n.start >= g.beatT && (i % 2 === 1 || level >= 2)) {
      const at = n.start + g.beatT / 2;
      if (at < next) out.push(note(n.pitch + 12, at, Math.min(g.beatT / 2, next - at) * 0.8, n.velocity * 0.8));
    }
    // Main C: the root repeated in eighths through the gaps.
    if (level >= 2 && gap >= g.beatT)
      for (let t = n.start + g.beatT; t + g.beatT / 2 <= next; t += g.beatT / 2) out.push(note(n.pitch, t, g.beatT / 2 - g.step / 2, n.velocity * 0.85));
  });
  // Main D: the last beat of every second bar walks up into the next.
  if (level >= 3 && sorted.length)
    for (let b = 1; b * g.barT <= len; b += 2) {
      const end = b * g.barT;
      const root = sorted.find((n) => n.start % g.barT === 0)?.pitch ?? sorted[0]!.pitch;
      const t0 = end - g.beatT;
      for (let i = out.length - 1; i >= 0; i--) if (out[i]!.start >= t0 && out[i]!.start < end) out.splice(i, 1);
      [-5, -3, -1].forEach((d, k) => out.push(note(root + 12 + d, t0 + (k * g.beatT) / 3, g.beatT / 3 - 10, 96)));
    }
  // Long notes stop where the next one starts.
  const byStart = tidy(out, len);
  return byStart.map((n, i) => {
    const next = byStart.slice(i + 1).find((m) => m.start > n.start);
    return next && n.start + n.length > next.start ? { ...n, length: Math.max(g.step / 2, next.start - n.start) } : n;
  });
}

/** Chords one level busier: an off-beat answer to each hit, a wider voicing, pushes into each bar. */
function busierChords(src: readonly Note[], level: number, g: Grid, len: number, pad: boolean): Note[] {
  let out = copy(src);
  const hits = new Map<number, Note[]>();
  for (const n of src) hits.set(n.start, [...(hits.get(n.start) ?? []), n]);
  const starts = [...hits.keys()].sort((a, b) => a - b);
  // Main C: the top note an octave up (a wider voicing).
  if (level >= 2)
    for (const s of starts) {
      const top = hits.get(s)!.reduce((a, n) => (n.pitch > a.pitch ? n : a));
      if (top.pitch + 12 <= 108) out.push({ ...top, id: newId('n'), pitch: top.pitch + 12, velocity: clampVel(top.velocity * 0.8) });
    }
  if (pad) return tidy(out, len);
  // Main B: short chords answer long ones on the off-beat after them.
  if (level >= 1)
    starts.forEach((s, i) => {
      const next = starts[i + 1] ?? len;
      const at = s + g.beatT * 1.5;
      if (next - s >= g.beatT * 2 && at < next) {
        out = out.map((n) => (n.start === s ? { ...n, length: Math.min(n.length, at - s - g.step / 2) } : n));
        for (const n of hits.get(s)!) out.push(note(n.pitch, at, g.beatT / 2, n.velocity * 0.85));
      }
    });
  // Main D: a push on the last eighth of every bar.
  if (level >= 3 && starts.length) {
    const voicing = hits.get(starts[0]!)!;
    for (let b = 1; b * g.barT <= len; b++) {
      const at = b * g.barT - g.beatT / 2;
      out = out.map((n) => (n.start < at && n.start + n.length > at ? { ...n, length: Math.max(g.step, at - n.start) } : n));
      for (const n of voicing) out.push(note(n.pitch, at, g.beatT / 2 - g.step / 2, n.velocity * 0.95));
    }
  }
  return tidy(out, len);
}

/** A melody one level busier: Main D doubles it an octave up. */
function busierMelody(src: readonly Note[], level: number, len: number): Note[] {
  const out = copy(src);
  if (level >= 3) for (const n of src) if (n.pitch + 12 <= 108) out.push({ ...n, id: newId('n'), pitch: n.pitch + 12, velocity: clampVel(n.velocity * 0.7) });
  return tidy(out, len);
}

function busier(t: Track, src: readonly Note[], level: number, g: Grid, len: number, rnd: () => number, kitFirst: boolean): Note[] {
  if (!src.length) {
    // A percussion part that is empty in Main A joins in from Main C.
    return t.part === 'rhythm2' && level >= 2 ? busierPerc([], level - 1, g, len) : [];
  }
  if (t.follow === 'fixed') return kitFirst ? busierDrums(src, level, g, len, rnd) : busierPerc(src, level, g, len);
  if (t.follow === 'bass') return busierBass(src, level, g, len);
  if (t.follow === 'chord') return busierChords(src, level, g, len, t.part === 'pad');
  return busierMelody(src, level, len);
}

// ---- Fills and the Break --------------------------------------------------------------

/** The drum figure of Fill A–D (`level` 0–3) from `from` to the end of the bar. */
function fillFigure(level: number, from: number, g: Grid, snareKey: number): Note[] {
  const out: Note[] = [];
  const end = g.barT;
  const ramp = (i: number, n: number, v0: number, v1: number) => (n <= 1 ? v1 : v0 + ((v1 - v0) * i) / (n - 1));
  const pts: number[] = [];
  for (let t = from; t < end; t += g.step) pts.push(t);
  pts.forEach((t, i) => {
    const f = i / Math.max(1, pts.length - 1);
    let pitch = snareKey;
    // Fill A: a snare figure; B: a snare roll; C: down the toms; D: a roll, then the toms.
    if (level === 2) pitch = TOMS[Math.min(TOMS.length - 1, Math.floor(f * 4) + (i % 2))]!;
    if (level === 3 && f >= 0.5) pitch = TOMS[Math.min(TOMS.length - 1, Math.floor((f - 0.5) * 8))]!;
    if (level === 0 && i % 2 === 1 && t < end - g.beatT) return;
    out.push(note(pitch, t, 60, ramp(i, pts.length, 64, 120)));
  });
  // The kick under the fill, on the beats.
  for (let t = from; t < end; t += g.beatT) out.push(note(36, t, 60, 100));
  // Fill D: a doubled snare (32nds) on the very last eighth.
  if (level === 3) for (let t = end - g.beatT / 2; t < end; t += g.step / 2) out.push(note(snareKey, t, 30, 118));
  return out;
}

/** Where a fill takes over from the groove: half a bar for A and B, the last three beats for C and D. */
function fillStart(level: number, g: Grid): number {
  const beats = level >= 2 ? Math.max(1, g.beats - 1) : Math.max(1, Math.ceil(g.beats / 2));
  return g.barT - beats * g.beatT;
}

/** The lowest note sounding at the start of `ns` (the root the part plays). */
function firstRoot(ns: readonly Note[]): number | null {
  if (!ns.length) return null;
  const t0 = Math.min(...ns.map((n) => n.start));
  return Math.min(...ns.filter((n) => n.start === t0).map((n) => n.pitch));
}

/** The chord a chord part plays first (its pitches). */
function firstChord(ns: readonly Note[]): number[] {
  if (!ns.length) return [];
  const t0 = Math.min(...ns.map((n) => n.start));
  return ns.filter((n) => n.start === t0).map((n) => n.pitch);
}

/** The last bar of `ns` (a Main) moved to bar 0. */
function lastBar(ns: readonly Note[], bars: number, g: Grid): Note[] {
  const from = (bars - 1) * g.barT;
  return copy(
    ns.filter((n) => n.start >= from),
    -from,
  );
}

/** One bar of fill for `t` from its Main's notes. */
function fillPart(t: Track, main: Section, level: number, g: Grid, kitFirst: boolean): Note[] {
  const src = lastBar(partNotes(main, t), main.bars, g);
  const from = fillStart(level, g);
  const before = src.filter((n) => n.start < from).map((n) => ({ ...n, length: Math.min(n.length, from - n.start) }));
  if (t.follow === 'fixed') {
    if (!kitFirst) return level >= 2 ? before : tidy(src, g.barT);
    const snareKey = partNotes(main, t).find((n) => SNARES.has(n.pitch))?.pitch ?? SNARE;
    return tidy([...before.filter((n) => !CYMBALS.has(n.pitch) || n.start === 0), ...fillFigure(level, from, g, snareKey)], g.barT);
  }
  const all = partNotes(main, t);
  if (t.follow === 'bass') {
    const root = firstRoot(all);
    if (root === null) return [];
    // A walk up the scale into the root of the next bar (5th, 6th, 7th).
    const walk = level === 0 ? [root + 7] : [root + 7 - 12, root + 9 - 12, root + 11 - 12].map((p) => (p < 28 ? p + 12 : p));
    const t0 = g.barT - g.beatT;
    const step = g.beatT / walk.length;
    return tidy(
      [
        ...before.map((n) => ({ ...n, length: Math.min(n.length, t0 - n.start) })).filter((n) => n.start < t0),
        ...walk.map((p, i) => note(p, t0 + i * step, step * 0.85, 96 + i * 6)),
      ],
      g.barT,
    );
  }
  if (t.follow === 'chord') {
    if (t.part === 'pad') return tidy(src, g.barT);
    const chord = firstChord(all);
    // Band hits: on the fill's first beat for C and D, and on the last off-beat.
    const hits = level >= 2 ? [from, g.barT - g.beatT / 2] : [g.barT - g.beatT / 2];
    const cut = level >= 1 ? before : src.filter((n) => n.start < g.barT - g.beatT / 2);
    return tidy([...cut, ...hits.flatMap((h) => chord.map((p) => note(p, h, g.beatT * 0.45, 110)))], g.barT);
  }
  // Melodies stop before the fill (C and D) or carry on (A and B).
  return level >= 2 ? tidy(before, g.barT) : tidy(src, g.barT);
}

/** The Break: everyone hits beat 1 and stops; the drums pick the band up on the last beat. */
function breakPart(t: Track, main: Section, g: Grid, kitFirst: boolean): Note[] {
  const all = partNotes(main, t);
  if (!all.length) return [];
  const hold = g.beatT * 0.9;
  if (t.follow === 'fixed') {
    if (!kitFirst) return [];
    const snareKey = all.find((n) => SNARES.has(n.pitch))?.pitch ?? SNARE;
    const t0 = g.barT - g.beatT;
    return [note(36, 0, 60, 118), note(CRASH, 0, 60, 112), ...[1, 2, 3].map((i) => note(snareKey, t0 + i * g.step, 60, 64 + i * 16))];
  }
  if (t.follow === 'bass') return [note(firstRoot(all)!, 0, hold, 112)];
  if (t.follow === 'chord') return firstChord(all).map((p) => note(p, 0, t.part === 'pad' ? g.beatT * 2 : hold, t.part === 'pad' ? 84 : 110));
  return [];
}

// ---- Intros and endings ------------------------------------------------------------

/** Bars of Intro A–C and Ending A–C, as the keyboard's presets have them. */
const FRAME_BARS: Partial<Record<SectionId, number>> = { introA: 2, introB: 4, introC: 4, endingA: 2, endingB: 3, endingC: 4 };

/** `ns` (a Main of `bars` bars) looped or cut to `to` bars. */
function loopTo(ns: readonly Note[], bars: number, to: number, g: Grid): Note[] {
  const out: Note[] = [];
  for (let at = 0; at < to; at += bars) out.push(...copy(ns, at * g.barT).filter((n) => n.start < to * g.barT));
  return tidy(out, to * g.barT);
}

/** An intro: the Main with the parts coming in (drums and pad first, then bass, then everyone), a fill in its last bar. */
function introPart(t: Track, main: Section, id: SectionId, g: Grid, kitFirst: boolean): Note[] {
  const bars = FRAME_BARS[id]!;
  const level = INTROS.indexOf(id as (typeof INTROS)[number]);
  const body = loopTo(partNotes(main, t), main.bars, bars, g);
  const last = (bars - 1) * g.barT;
  // Which bar each part comes in at: kit and pad from the start; bass and chords halfway; melodies in the last bar (Intro C: everyone).
  const entry = level === 2 ? 0 : t.follow === 'fixed' || t.part === 'pad' ? 0 : t.follow === 'bass' || t.follow === 'chord' ? Math.floor(bars / 2) : bars - 1;
  const played = body.filter((n) => n.start >= entry * g.barT);
  const fillLevel = Math.min(3, level + 1);
  const fill = fillPart(t, { bars: 1, notes: { [t.id]: lastBar(partNotes(main, t), main.bars, g) } }, fillLevel, g, kitFirst);
  const out = [...played.filter((n) => n.start < last).map((n) => ({ ...n, length: Math.min(n.length, last - n.start) })), ...copy(fill, last)];
  if (t.follow === 'fixed' && kitFirst && level === 2) out.push(note(CRASH, 0, 60, 108));
  return tidy(out, bars * g.barT);
}

/** An ending: the Main, a fill, then one final hit held by the whole band. */
function endingPart(t: Track, main: Section, id: SectionId, g: Grid, kitFirst: boolean): Note[] {
  const bars = FRAME_BARS[id]!;
  const level = ENDINGS.indexOf(id as (typeof ENDINGS)[number]);
  const all = partNotes(main, t);
  if (!all.length) return [];
  const play = bars - 1;
  const hitAt = play * g.barT;
  const body = loopTo(all, main.bars, play, g);
  const fillBar = play - 1;
  const fill = fillPart(t, { bars: 1, notes: { [t.id]: lastBar(all, main.bars, g) } }, Math.min(3, level + 1), g, kitFirst);
  const out = [...body.filter((n) => n.start < fillBar * g.barT), ...copy(fill, fillBar * g.barT)];
  const hold = Math.min(g.barT - g.step, g.beatT * 3);
  if (t.follow === 'fixed') {
    if (kitFirst) out.push(note(36, hitAt, 60, 120), note(CRASH, hitAt, 60, 120));
  } else if (t.follow === 'bass') out.push(note(firstRoot(all)!, hitAt, hold, 114));
  else if (t.follow === 'chord') for (const p of firstChord(all)) out.push(note(p, hitAt, t.part === 'pad' ? g.barT - g.step : hold, 110));
  else {
    const root = firstRoot(all)!;
    out.push(note(root, hitAt, hold, 104));
  }
  return tidy(out, bars * g.barT);
}

// ---- Putting it together -----------------------------------------------------------

/** Whether `t` is the style's main kit (the first drum part) rather than a percussion layer. */
function kitTracks(style: Style): Set<string> {
  const drums = style.tracks.filter((t) => t.follow === 'fixed');
  const kit = drums.find((t) => t.part === 'rhythm1') ?? drums[0];
  return new Set(kit ? [kit.id] : []);
}

/** Notes of `section` for every part, made from the section it is made from. */
export function madeSection(style: Style, id: SectionId, sources: Partial<Record<SectionId, Section>> = style.sections): Section | null {
  const fromId = MADE_FROM[id];
  const from = fromId && (sources[fromId] ?? (fromId !== 'mainA' ? sources.mainA : undefined));
  if (!from || !Object.values(from.notes).some((ns) => ns.length)) return null;
  const g = grid(style);
  const kits = kitTracks(style);
  const notes: Record<string, Note[]> = {};
  let bars = 1;
  const mainLevel = MAINS.indexOf(id as (typeof MAINS)[number]);
  if (mainLevel > 0) {
    bars = from.bars;
    const len = bars * g.barT;
    const rnd = seeded(`${style.id}:${id}`);
    for (const t of style.tracks) notes[t.id] = busier(t, partNotes(from, t), mainLevel, g, len, rnd, kits.has(t.id));
  } else if ((FILLS as readonly string[]).includes(id)) {
    const level = FILLS.indexOf(id as (typeof FILLS)[number]);
    for (const t of style.tracks) notes[t.id] = fillPart(t, from, level, g, kits.has(t.id));
  } else if (id === 'break') {
    for (const t of style.tracks) notes[t.id] = breakPart(t, from, g, kits.has(t.id));
  } else if ((INTROS as readonly string[]).includes(id)) {
    bars = FRAME_BARS[id]!;
    for (const t of style.tracks) notes[t.id] = introPart(t, from, id, g, kits.has(t.id));
  } else if ((ENDINGS as readonly string[]).includes(id)) {
    bars = FRAME_BARS[id]!;
    for (const t of style.tracks) notes[t.id] = endingPart(t, from, id, g, kits.has(t.id));
  } else return null;
  for (const k of Object.keys(notes)) if (!notes[k]!.length) delete notes[k];
  return { bars, notes };
}

/** Whether a section has any notes (making it again replaces them). */
export function hasNotes(style: Style, id: SectionId): boolean {
  return Object.values(style.sections[id]?.notes ?? {}).some((ns) => ns.length > 0);
}

/**
 * `style` with the chosen sections made (in the order Mains, fills, break,
 * intros, endings, so a fill fits a Main made in the same go). Sections
 * whose source has no notes are left as they are. Returns the style and the
 * sections made.
 */
export function makeSections(style: Style, ids: readonly SectionId[], o: { crashOnNext?: boolean } = {}): { style: Style; made: SectionId[] } {
  const order: SectionId[] = [
    'mainB',
    'mainC',
    'mainD',
    'fillA',
    'fillB',
    'fillC',
    'fillD',
    'break',
    'introA',
    'introB',
    'introC',
    'endingA',
    'endingB',
    'endingC',
  ];
  const sections = { ...style.sections };
  const made: SectionId[] = [];
  for (const id of order) {
    if (!ids.includes(id)) continue;
    const sec = madeSection({ ...style, sections }, id, sections);
    if (!sec) continue;
    sections[id] = sec;
    made.push(id);
  }
  // A crash on the next 1: each Main a new fill leads into starts with one.
  if (o.crashOnNext) {
    const kit = [...kitTracks(style)][0];
    for (const f of made.filter((x) => (FILLS as readonly string[]).includes(x))) {
      const main = MAINS[FILLS.indexOf(f as (typeof FILLS)[number])]!;
      const sec = sections[main];
      if (!kit || !sec) continue;
      const ns = sec.notes[kit] ?? [];
      if (ns.some((n) => n.start === 0 && CYMBALS.has(n.pitch))) continue;
      sections[main] = { ...sec, notes: { ...sec.notes, [kit]: [...ns, note(CRASH, 0, 60, 110)] } };
    }
  }
  return { style: made.length ? { ...style, sections } : style, made };
}

/** How busy a section is: notes a bar. */
export function density(style: Style, id: SectionId): number {
  const sec = style.sections[id];
  if (!sec) return 0;
  return Object.values(sec.notes).reduce((a, ns) => a + ns.length, 0) / sec.bars;
}
