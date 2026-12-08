// Song mode: a whole song as a row of parts (Intro, Main A for eight bars, a
// fill, Main B …), each a section looped to fill its bars, with a chord for
// every bar. Everything here is pure: the transport, the exports and the Song
// view all build on these functions.

import type { Chord, SectionId, SongPart, Style } from '../model';
import { SECTIONS, barTicks, newId, noteVelocity } from '../model';
import { chordName, parseChord, mod12 } from '../theory/chords';
import { fitNote, rootInOctave, trackFit } from '../theory/transpose';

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

/** The chord of every bar of the song: a bar with no chord (or one that can't be read) keeps the one before; the first falls back to `start`. */
export function songChords(song: readonly SongPart[], start: Chord): Chord[] {
  const out: Chord[] = [];
  let cur = start;
  for (const p of song) {
    for (let b = 0; b < p.bars; b++) {
      const name = p.chords[b];
      const c = name ? parseChord(name) : null;
      if (c) cur = c;
      out.push(cur);
    }
  }
  return out;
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
  return [...song.slice(0, index + 1), { ...p, id: newId('p'), chords: [...p.chords] }, ...song.slice(index + 1)];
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

/** Set the chord of song bar `bar` ("" keeps the one before). Names that can't be read are stored as "". */
export function setBarChord(song: readonly SongPart[], bar: number, name: string): SongPart[] {
  const at = partAt(song, bar);
  if (!at) return [...song];
  const c = name.trim() ? parseChord(name) : null;
  const value = c ? chordName(c) : '';
  return song.map((p, i) => {
    if (i !== at.index) return p;
    const chords = fitChords(p.chords, p.bars);
    chords[at.offset] = value;
    return { ...p, chords };
  });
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
        const parsed = parseChord(c.slice(0, 40));
        return parsed ? chordName(parsed) : '';
      }),
      bars,
    );
    let id = typeof r.id === 'string' ? r.id.trim().slice(0, 100) : '';
    if (!id || used.has(id) || id === '__proto__') id = newId('p');
    used.add(id);
    out.push({ id, section: r.section as SectionId, bars, chords });
  }
  return out;
}

// ---- The song's notes ---------------------------------------------------------

/** A note of the whole song, already fitted to its bar's chord. Times in ticks from the song's start. */
export interface SongNote {
  track: string;
  pitch: number;
  velocity: number;
  start: number;
  length: number;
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
export function songNotes(style: Style, song: readonly SongPart[] = songOf(style)): SongNote[] {
  const bar = barTicks(style);
  const chords = songChords(song, style.source);
  const starts = partStarts(song);
  const out: SongNote[] = [];
  song.forEach((part, pi) => {
    const sec = style.sections[part.section];
    if (!sec || !(sec.bars > 0)) return;
    const partStart = starts[pi]!;
    const partEnd = (partStart + part.bars) * bar;
    for (let k = 0; k < part.bars; k += sec.bars) {
      const passStart = (partStart + k) * bar;
      const passEnd = Math.min(passStart + sec.bars * bar, partEnd);
      for (const track of style.tracks) {
        for (const n of sec.notes[track.id] ?? []) {
          const s = passStart + n.start;
          if (!(n.start >= 0) || s >= passEnd) continue;
          const e = Math.min(s + Math.max(1, n.length), passEnd);
          const velocity = noteVelocity(track, n.pitch, n.velocity);
          if (velocity === 0) continue;
          if (track.follow === 'fixed') {
            out.push({ track: track.id, pitch: n.pitch, velocity, start: s, length: e - s });
            continue;
          }
          // Split at each bar line the note crosses, refitting to that bar's chord (RTR: or stopping, or going to the root).
          const fit = trackFit(track);
          const rtr = track.rtr ?? 'retrigger';
          const firstChord = chords[Math.floor(s / bar)] ?? style.source;
          let last: SongNote | null = null;
          for (let segStart = s; segStart < e; ) {
            const b = Math.floor(segStart / bar);
            const segEnd = Math.min(e, (b + 1) * bar);
            const chord = chords[b] ?? style.source;
            const changed = segStart > s && !sameChord(chord, firstChord);
            if (changed && rtr === 'stop') break;
            const fitted = fitNote(n.pitch, style.source, chord, track.follow, fit);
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
        }
      }
    }
  });
  return out.sort((a, b) => a.start - b.start);
}

function sameChord(a: Chord, b: Chord): boolean {
  return a.root === b.root && a.type === b.type && a.bass === b.bass;
}
