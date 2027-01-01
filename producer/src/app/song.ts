// Song mode: a whole song as a row of parts (Intro, Main A for eight bars, a
// fill, Main B …), each a section looped to fill its bars, with a chord for
// every bar. Everything here is pure: the transport, the exports and the Song
// view all build on these functions.

import { withStepOrder } from './stepOrder';
import type { Chord, LaneSetting, Note, SectionId, SongPart, Style } from '../model';
import { SECTIONS, barTicks, newId, noteVelocity, tickSeconds } from '../model';
import { chordName, mod12 } from '../theory/chords';
import { HOLD, normalizeBar, parseBar, sameNotes } from '../theory/chordSpec';
import { fitExact } from '../theory/follow';
import { rootInOctave, trackFit } from '../theory/transpose';
import { clampTempo } from '../ui/tempo';

/** Most bars one part may play. */
export const MAX_PART_BARS = 256;
/** Most parts a song may have. */
export const MAX_SONG_PARTS = 400;

/** What kind of section it is (for colors and the default chords). */
export type SectionKind = 'intro' | 'main' | 'fill' | 'break' | 'ending';

export function sectionKind(id: SectionId): SectionKind {
  if (id === 'break') return 'break';
  if (id.startsWith('intro')) return 'intro';
  if (id.startsWith('main')) return 'main';
  if (id.startsWith('fill')) return 'fill';
  return 'ending';
}

/** Total bars of the song. */
export function songBars(song: readonly SongPart[]): number {
  return song.reduce((sum, p) => sum + p.bars, 0);
}

/** The bar each part starts on (0-based), in order. */
export function partStarts(song: readonly SongPart[]): number[] {
  const out: number[] = [];
  let at = 0;
  for (const p of song) {
    out.push(at);
    at += p.bars;
  }
  return out;
}

/** Which part plays song bar `bar` and the bar within that part. Null past the end. */
export function partAt(song: readonly SongPart[], bar: number): { index: number; offset: number } | null {
  if (!(bar >= 0)) return null;
  let at = 0;
  for (let i = 0; i < song.length; i++) {
    const p = song[i]!;
    if (bar < at + p.bars) return { index: i, offset: Math.floor(bar - at) };
    at += p.bars;
  }
  return null;
}

/**
 * Where each chord of a bar written with several ("F G", "C . . G7") starts,
 * in beats from the bar's start: the slots share the bar evenly (two chords
 * in 4/4 change on beat 3), never more slots than beats.
 */
export function slotBeats(slots: number, beatsPerBar: number): number[] {
  const bpb = Math.max(1, Math.round(beatsPerBar));
  const n = Math.max(1, Math.min(bpb, slots));
  return Array.from({ length: n }, (_, i) => Math.floor((i * bpb) / n));
}

/** A chord and the beat of its bar it starts on. */
export interface ChordSlot {
  beat: number;
  chord: Chord;
}

/**
 * The chords of every bar of the song, with the beat each starts on. A bar
 * with no chord (or one that can't be read) keeps the one before; the first
 * falls back to `start`. Every bar starts with the chord sounding on its
 * first beat (beat 0), then lists each change inside it.
 */
export function songChordSlots(song: readonly SongPart[], start: Chord, beatsPerBar = 4): ChordSlot[][] {
  const out: ChordSlot[][] = [];
  let cur = start;
  for (const p of song) {
    for (let b = 0; b < p.bars; b++) {
      const name = p.chords[b];
      const slots = name ? parseBar(name) : null;
      const bar: ChordSlot[] = [{ beat: 0, chord: cur }];
      if (slots && slots.length) {
        slotBeats(slots.length, beatsPerBar).forEach((beat, i) => {
          const c = slots[i];
          if (!c) return;
          cur = c;
          const last = bar[bar.length - 1]!;
          if (last.beat === beat) last.chord = c;
          else if (!sameChord(last.chord, c)) bar.push({ beat, chord: c });
        });
      }
      out.push(bar);
    }
  }
  return out;
}

/** The chord on the first beat of every bar of the song (see songChordSlots for the changes inside bars). */
export function songChords(song: readonly SongPart[], start: Chord): Chord[] {
  return songChordSlots(song, start).map((bar) => bar[0]!.chord);
}

/**
 * Every chord change of the song in ticks from its start, in time order,
 * beginning at tick 0: what the player and the exports follow.
 */
export function songChordChanges(style: Pick<Style, 'beatsPerBar' | 'beatUnit' | 'source'>, song: readonly SongPart[]): { tick: number; chord: Chord }[] {
  const bar = barTicks(style);
  const beat = bar / Math.max(1, style.beatsPerBar);
  const out: { tick: number; chord: Chord }[] = [];
  songChordSlots(song, style.source, style.beatsPerBar).forEach((slots, b) => {
    for (const s of slots) out.push({ tick: b * bar + s.beat * beat, chord: s.chord });
  });
  return out;
}

/** The index in `changes` (sorted by tick) of the chord sounding at `tick`. */
export function changeAt(changes: readonly { tick: number }[], tick: number): number {
  let lo = 0;
  let hi = changes.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (changes[mid]!.tick <= tick) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The chord names of a progression, by scale step above `root`: I–vi–IV–V (C–Am–F–G in C). */
export function popProgression(root: number): string[] {
  return [
    chordName({ root: mod12(root), type: 'maj' }),
    chordName({ root: mod12(root + 9), type: 'min' }),
    chordName({ root: mod12(root + 5), type: 'maj' }),
    chordName({ root: mod12(root + 7), type: 'maj' }),
  ];
}

/**
 * Chords for a new part of `bars` bars of `section`: a Main gets the I–vi–IV–V
 * loop in the style's key, an Intro or Ending starts on the home chord, and a
 * fill or break keeps the chord before it.
 */
export function defaultChords(style: Pick<Style, 'source'>, section: SectionId, bars: number): string[] {
  const kind = sectionKind(section);
  const prog = popProgression(style.source.root);
  const out = new Array<string>(Math.max(0, bars)).fill('');
  if (kind === 'main') for (let b = 0; b < bars; b++) out[b] = prog[b % prog.length]!;
  else if ((kind === 'intro' || kind === 'ending') && bars > 0) out[0] = prog[0]!;
  return out;
}

/** A new part (a Main plays at least eight bars, whole loops of its section). */
export function makePart(style: Pick<Style, 'source' | 'sections'>, section: SectionId, bars?: number): SongPart {
  const len = style.sections[section]?.bars ?? 4;
  const n = clampBars(bars ?? (sectionKind(section) === 'main' ? Math.ceil(8 / len) * len : len));
  return { id: newId('p'), section, bars: n, chords: defaultChords(style, section, n) };
}

/**
 * A song made from the style's sections: Intro → Main A (8 bars) → Fill A →
 * Main B (8) → Fill B → Main A (8) → Ending, using only sections that exist.
 * With no Main, every section plays once in the keyboard's order.
 */
export function defaultSong(style: Pick<Style, 'source' | 'sections'>): SongPart[] {
  const has = (id: SectionId) => !!style.sections[id];
  const mains = SECTIONS.filter((s) => sectionKind(s) === 'main' && has(s));
  if (!mains.length) return SECTIONS.filter(has).map((s) => makePart(style, s));
  const intro = SECTIONS.find((s) => sectionKind(s) === 'intro' && has(s));
  const ending = SECTIONS.find((s) => sectionKind(s) === 'ending' && has(s));
  const a = mains[0]!;
  const b = mains[1] ?? a;
  const order: SectionId[] = [];
  if (intro) order.push(intro);
  const run = [a, b, a];
  run.forEach((m, i) => {
    order.push(m);
    const fill = FILL_FOR[m];
    if (i < run.length - 1 && fill && has(fill)) order.push(fill);
  });
  if (ending) order.push(ending);
  return order.map((s) => makePart(style, s));
}

/**
 * The style's song, or (for a style that has none yet) the default one made
 * from its sections. The default is stored only once the song is changed.
 */
export function songOf(style: Pick<Style, 'song' | 'source' | 'sections'>): SongPart[] {
  return style.song ?? defaultSong(style);
}

const FILL_FOR: Partial<Record<SectionId, SectionId>> = { mainA: 'fillA', mainB: 'fillB', mainC: 'fillC', mainD: 'fillD' };

function clampBars(n: number): number {
  return Math.min(MAX_PART_BARS, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)));
}

/** `chords` made exactly `bars` long (cut, or padded with "keep the chord"). */
function fitChords(chords: readonly string[], bars: number): string[] {
  const out = chords.slice(0, bars);
  while (out.length < bars) out.push('');
  return out;
}

// ---- Changes (each returns a new song; the old one is left as it was) -----

/** Add `part` at `at` (default: the end). */
export function addPart(song: readonly SongPart[], part: SongPart, at = song.length): SongPart[] {
  if (song.length >= MAX_SONG_PARTS) return [...song];
  const i = Math.max(0, Math.min(song.length, Math.round(at)));
  return [...song.slice(0, i), { ...part, bars: clampBars(part.bars), chords: fitChords(part.chords, clampBars(part.bars)) }, ...song.slice(i)];
}

/** Move part `index` by `by` places (−1 left, 1 right), stopping at the ends. */
export function movePart(song: readonly SongPart[], index: number, by: number): SongPart[] {
  const out = [...song];
  if (index < 0 || index >= out.length) return out;
  const to = Math.max(0, Math.min(out.length - 1, index + Math.round(by)));
  const [p] = out.splice(index, 1);
  out.splice(to, 0, p!);
  return out;
}

/** A copy of part `index` right after it (with a new id). */
export function duplicatePart(song: readonly SongPart[], index: number): SongPart[] {
  const p = song[index];
  if (!p || song.length >= MAX_SONG_PARTS) return [...song];
  return [...song.slice(0, index + 1), copyPart(p), ...song.slice(index + 1)];
}

/** A copy of `p` with a new id (its chords, lanes and played notes copied, not shared). */
export function copyPart(p: SongPart): SongPart {
  const out: SongPart = { ...p, id: newId('p'), chords: [...p.chords] };
  if (p.lanes) out.lanes = Object.fromEntries(Object.entries(p.lanes).map(([k, v]) => [k, { ...v }]));
  if (p.played) out.played = Object.fromEntries(Object.entries(p.played).map(([k, ns]) => [k, ns.map((n) => ({ ...n, id: newId('n') }))]));
  return out;
}

export function removePart(song: readonly SongPart[], index: number): SongPart[] {
  return song.filter((_, i) => i !== index);
}

/** Change how many bars part `index` plays (its chords are cut, or padded with "keep"). */
export function setPartBars(song: readonly SongPart[], index: number, bars: number): SongPart[] {
  return song.map((p, i) => (i === index ? { ...p, bars: clampBars(bars), chords: fitChords(p.chords, clampBars(bars)) } : p));
}

/** Play a different section in part `index` (bars and chords stay). */
export function setPartSection(song: readonly SongPart[], index: number, section: SectionId): SongPart[] {
  return song.map((p, i) => (i === index ? { ...p, section } : p));
}

/** Give part `index` a tempo of its own (30–300), or (undefined) play it at the style's tempo again. */
export function setPartTempo(song: readonly SongPart[], index: number, tempo: number | undefined): SongPart[] {
  return song.map((p, i) => {
    if (i !== index) return p;
    const { tempo: _old, ...rest } = p;
    return tempo === undefined || !Number.isFinite(tempo) ? rest : { ...rest, tempo: clampTempo(tempo) };
  });
}

/**
 * Set the chords of song bar `bar`: one name ("Am"), several to change inside
 * the bar ("F G", "C . . G7"), or "" to keep the one before. Names that can't
 * be read are stored as "".
 */
export function setBarChord(song: readonly SongPart[], bar: number, name: string): SongPart[] {
  const at = partAt(song, bar);
  if (!at) return [...song];
  const value = name.trim() ? normalizeBar(name) : '';
  return song.map((p, i) => {
    if (i !== at.index) return p;
    const chords = fitChords(p.chords, p.bars);
    chords[at.offset] = value;
    return { ...p, chords };
  });
}

/** The slots of a stored bar ("F G" → ["F", "G"], "C . G" → ["C", ".", "G"], "" → [""]). */
export function barSlots(text: string): string[] {
  const t = normalizeBar(text);
  return t ? t.split(' ') : [''];
}

/**
 * A bar's text with slot `slot` of `count` set to `name` ("" or "." holds the
 * chord before). Used to change one half of a split bar: setSlot("F G", 1, 2,
 * "G7") → "F G7".
 */
export function setSlot(text: string, slot: number, count: number, name: string): string {
  const slots = barSlots(text);
  const n = Math.max(1, count);
  const out = Array.from({ length: n }, (_, i) => (i < slots.length ? slots[i]! : HOLD) || HOLD);
  out[Math.max(0, Math.min(n - 1, slot))] = name.trim() || HOLD;
  return normalizeBar(out.join(' '));
}

/**
 * Fill part `index` with the bars of a chord chart (see parseChart): the
 * chart starts on the part's first bar; a part longer than the chart repeats
 * it (a four-bar loop over an eight-bar Main), and a chart longer than the
 * part makes the part longer.
 */
export function setPartChords(song: readonly SongPart[], index: number, bars: readonly string[]): SongPart[] {
  const p = song[index];
  if (!p || !bars.length) return [...song];
  const n = clampBars(Math.max(p.bars, bars.length));
  const chords = Array.from({ length: n }, (_, b) => normalizeBar(bars[b % bars.length] ?? ''));
  return song.map((q, i) => (i === index ? { ...q, bars: n, chords } : q));
}

// ---- Reading a stored song --------------------------------------------------

/** A clean song from anything stored (a file, an older version). Unknown sections and broken parts are dropped. */
export function repairSong(x: unknown): SongPart[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out: SongPart[] = [];
  const used = new Set<string>();
  for (const p of x) {
    if (out.length >= MAX_SONG_PARTS) break;
    if (typeof p !== 'object' || p === null) continue;
    const r = p as Record<string, unknown>;
    if (typeof r.section !== 'string' || !(SECTIONS as readonly string[]).includes(r.section)) continue;
    const bars = clampBars(typeof r.bars === 'number' ? r.bars : Number(r.bars));
    const chordsIn = Array.isArray(r.chords) ? r.chords : [];
    const chords = fitChords(
      chordsIn.map((c) => {
        if (typeof c !== 'string' || !c.trim()) return '';
        return normalizeBar(c.slice(0, 120));
      }),
      bars,
    );
    let id = typeof r.id === 'string' ? r.id.trim().slice(0, 100) : '';
    if (!id || used.has(id) || id === '__proto__') id = newId('p');
    used.add(id);
    const tempo = typeof r.tempo === 'number' && Number.isFinite(r.tempo) ? clampTempo(r.tempo) : undefined;
    const lanes = repairLanes(r.lanes);
    const played = repairPlayed(r.played);
    out.push({
      id,
      section: r.section as SectionId,
      bars,
      chords,
      ...(tempo !== undefined ? { tempo } : {}),
      ...(lanes ? { lanes } : {}),
      ...(played ? { played } : {}),
    });
  }
  return out;
}

const isKey = (k: string) => !!k && k.length <= 100 && k !== '__proto__' && k !== 'constructor' && k !== 'prototype';

/** A part's lanes from anything stored (none when there are none worth keeping). */
function repairLanes(x: unknown): Record<string, LaneSetting> | undefined {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return undefined;
  const out: Record<string, LaneSetting> = {};
  for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
    if (!isKey(k) || typeof v !== 'object' || v === null) continue;
    const r = v as Record<string, unknown>;
    const lane: LaneSetting = {};
    if (r.off === true) lane.off = true;
    if (typeof r.section === 'string' && (SECTIONS as readonly string[]).includes(r.section)) lane.section = r.section as SectionId;
    if (typeof r.from === 'number' && Number.isFinite(r.from) && r.from > 0) lane.from = Math.min(MAX_PART_BARS, Math.floor(r.from));
    if (typeof r.to === 'number' && Number.isFinite(r.to) && r.to >= 1) lane.to = Math.min(MAX_PART_BARS, Math.ceil(r.to));
    if (typeof r.start === 'number' && Number.isFinite(r.start) && r.start >= 1) lane.start = Math.min(MAX_PART_BARS, Math.floor(r.start));
    if (Object.keys(lane).length) out[k] = lane;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Most notes played by hand kept in one part's row. */
const MAX_PLAYED = 20000;

/** A part's played notes from anything stored. */
function repairPlayed(x: unknown): Record<string, Note[]> | undefined {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return undefined;
  const out: Record<string, Note[]> = {};
  for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
    if (!isKey(k) || !Array.isArray(v)) continue;
    const notes: Note[] = [];
    for (const n of v.slice(0, MAX_PLAYED)) {
      if (typeof n !== 'object' || n === null) continue;
      const r = n as Record<string, unknown>;
      const num = (y: unknown) => (typeof y === 'number' && Number.isFinite(y) ? y : NaN);
      const pitch = Math.round(num(r.pitch));
      const start = Math.round(num(r.start));
      const length = Math.round(num(r.length));
      const velocity = Math.round(num(r.velocity));
      if (!(pitch >= 0 && pitch <= 127 && start >= 0 && length >= 1 && velocity >= 1)) continue;
      notes.push({ id: typeof r.id === 'string' && r.id ? r.id.slice(0, 100) : newId('n'), pitch, start, length, velocity: Math.min(127, velocity) });
    }
    if (notes.length) out[k] = notes.sort((a, b) => a.start - b.start);
  }
  return Object.keys(out).length ? out : undefined;
}

// ---- The song's tempo ----------------------------------------------------------

/** A tempo from `tick` on, and the seconds from the song's start at which it begins. */
export interface TempoChange {
  tick: number;
  tempo: number;
  sec: number;
}

/**
 * The song's tempo map: where each part with a tempo other than the one
 * before starts (a part without its own plays at the style's tempo). Always
 * starts at tick 0. A song with no part tempos is one entry: the style's.
 */
export function songTempoMap(style: Pick<Style, 'beatsPerBar' | 'beatUnit' | 'tempo'>, song: readonly SongPart[]): TempoChange[] {
  const bar = barTicks(style);
  const starts = partStarts(song);
  const out: TempoChange[] = [];
  song.forEach((p, i) => {
    const tempo = p.tempo ?? style.tempo;
    const tick = starts[i]! * bar;
    const last = out[out.length - 1];
    if (last && last.tempo === tempo) return;
    const sec = last ? last.sec + (tick - last.tick) * tickSeconds(last.tempo) : 0;
    if (last && last.tick === tick) out[out.length - 1] = { tick, tempo, sec: last.sec };
    else out.push({ tick, tempo, sec });
  });
  if (!out.length || out[0]!.tick > 0) out.unshift({ tick: 0, tempo: style.tempo, sec: 0 });
  return out;
}

/** Seconds from the song's start to `tick`. */
export function tempoSeconds(map: readonly TempoChange[], tick: number): number {
  const c = map[changeAt(map, tick)];
  if (!c) return 0;
  return c.sec + (tick - c.tick) * tickSeconds(c.tempo);
}

/** The tick heard `sec` seconds from the song's start (before the start: negative, at the first tempo). */
export function tempoTick(map: readonly TempoChange[], sec: number): number {
  let lo = 0;
  let hi = map.length - 1;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (map[mid]!.sec <= sec) lo = mid;
    else hi = mid - 1;
  }
  const c = map[lo]!;
  return c.tick + (sec - c.sec) / tickSeconds(c.tempo);
}

/** The tempo at `tick`. */
export function tempoAt(map: readonly TempoChange[], tick: number): number {
  return map[changeAt(map, tick)]?.tempo ?? 120;
}

/** Seconds the whole song lasts. */
export function songSeconds(style: Pick<Style, 'beatsPerBar' | 'beatUnit' | 'tempo'>, song: readonly SongPart[]): number {
  return tempoSeconds(songTempoMap(style, song), songTicks(style, song));
}

// ---- The song's notes ---------------------------------------------------------

/** A note of the whole song, already fitted to its bar's chord. Times in ticks from the song's start. */
export interface SongNote {
  track: string;
  pitch: number;
  velocity: number;
  start: number;
  length: number;
  /** 808 glide: ms it slides into the next note of its part (Note.slide). */
  slide?: number;
}

/** Where each part starts, as a marker for exports (ticks from the song's start). */
export interface SongMarker {
  tick: number;
  section: SectionId;
}

/** Ticks of the whole song. */
export function songTicks(style: Pick<Style, 'beatsPerBar' | 'beatUnit'>, song: readonly SongPart[]): number {
  return songBars(song) * barTicks(style);
}

export function songMarkers(style: Pick<Style, 'beatsPerBar' | 'beatUnit'>, song: readonly SongPart[]): SongMarker[] {
  const bar = barTicks(style);
  const starts = partStarts(song);
  return song.map((p, i) => ({ tick: starts[i]! * bar, section: p.section }));
}

/**
 * Every note of the song in time order, the way the keyboard would play it:
 * each part loops its section until its bars are filled, a note never runs
 * past its section's loop or its part, and every part that follows the chord
 * is fitted to its bar's chord. A held note that crosses a chord change is
 * played again in the new chord (as an arranger does); when the new chord
 * keeps its pitch, it simply goes on sounding. A part whose section no
 * longer exists is silent. Muted tracks are included (callers decide).
 */
export function songNotes(played: Style, song: readonly SongPart[] = songOf(played)): SongNote[] {
  // Each part's step order, as it plays (app/stepOrder.ts).
  const style = withStepOrder(played);
  const bar = barTicks(style);
  const changes = songChordChanges(style, song);
  const chordAt = (tick: number) => changes[changeAt(changes, tick)]?.chord ?? style.source;
  const starts = partStarts(song);
  const out: SongNote[] = [];
  song.forEach((part, pi) => {
    const partStart = starts[pi]!;
    const partEnd = (partStart + part.bars) * bar;
    for (const track of style.tracks) {
      // The track's lane in this part (the Clips view): its section, the bars it plays, or silent.
      const lane = laneSpan(part, track.id);
      if (!lane) continue;
      const sec = style.sections[lane.section];
      if (!sec || !(sec.bars > 0)) continue;
      const lo = (partStart + lane.from) * bar;
      const hi = (partStart + lane.to) * bar;
      // A lane that comes in partway through its section's loop (its start) begins with that pass's rest.
      for (let k = -(lane.start % sec.bars); k < part.bars; k += sec.bars) {
        const passStart = (partStart + k) * bar;
        const passEnd = Math.min(passStart + sec.bars * bar, partEnd, hi);
        if (passEnd <= lo) continue;
        for (const n of sec.notes[track.id] ?? []) {
          const s = passStart + n.start;
          if (!(n.start >= 0) || s >= passEnd || s < lo) continue;
          const e = Math.min(s + Math.max(1, n.length), passEnd);
          const velocity = noteVelocity(track, n.pitch, n.velocity);
          if (velocity === 0) continue;
          if (track.follow === 'fixed') {
            out.push({ track: track.id, pitch: n.pitch, velocity, start: s, length: e - s, ...(n.slide ? { slide: n.slide } : {}) });
            continue;
          }
          const before = out.length;
          // Split at each chord change the note crosses, refitting to the new chord (RTR: or stopping, or going to the root).
          const fit = trackFit(track);
          const rtr = track.rtr ?? 'retrigger';
          const firstChord = chordAt(s);
          let last: SongNote | null = null;
          for (let segStart = s; segStart < e; ) {
            const ci = changeAt(changes, segStart);
            const segEnd = Math.min(e, changes[ci + 1]?.tick ?? Infinity);
            const chord = changes[ci]?.chord ?? style.source;
            const changed = segStart > s && !sameChord(chord, firstChord);
            if (changed && rtr === 'stop') break;
            const fitted = fitExact(n.pitch, style.source, chord, track.follow, fit);
            const pitch = fitted !== null && changed && rtr === 'retriggerToRoot' ? rootInOctave(fitted, chord) : fitted;
            if (pitch !== null) {
              if (last && last.pitch === pitch && last.start + last.length === segStart) last.length += segEnd - segStart;
              else {
                last = { track: track.id, pitch, velocity, start: segStart, length: segEnd - segStart };
                out.push(last);
              }
            } else last = null;
            segStart = segEnd;
          }
          // A slide goes from the note's last piece into the next note (app/glide.ts).
          if (n.slide && last && out.length > before && last.start + last.length === e) last.slide = n.slide;
        }
      }
    }
    // Notes played by hand over the part (a Jam): as played, never fitted to the chords.
    for (const st of style.songTracks ?? []) {
      for (const n of part.played?.[st.id] ?? []) {
        if (!(n.start >= 0) || n.start >= part.bars * bar || !(n.velocity > 0)) continue;
        out.push({ track: st.id, pitch: n.pitch, velocity: Math.min(127, n.velocity), start: partStart * bar + n.start, length: Math.max(1, n.length) });
      }
    }
  });
  return out.sort((a, b) => a.start - b.start);
}

/**
 * What track `track` plays in `part`: its section, the bars (0-based in
 * the part, `to` not included) and the bar of its section it is at when the
 * part starts, or null when its lane is silent there.
 */
export function laneSpan(
  part: Pick<SongPart, 'section' | 'bars' | 'lanes'>,
  track: string,
): { section: SectionId; from: number; to: number; start: number } | null {
  const lane = part.lanes?.[track];
  if (!lane) return { section: part.section, from: 0, to: part.bars, start: 0 };
  if (lane.off) return null;
  const from = Math.max(0, Math.min(part.bars, Math.floor(lane.from ?? 0)));
  const to = Math.max(from, Math.min(part.bars, Math.ceil(lane.to ?? part.bars)));
  if (to <= from) return null;
  return { section: lane.section ?? part.section, from, to, start: Math.max(0, Math.floor(lane.start ?? 0)) };
}

function sameChord(a: Chord, b: Chord): boolean {
  return sameNotes(a, b);
}
