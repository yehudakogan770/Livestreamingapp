// The Jam: playing along with the style (sections and fills chosen live,
// chords from the left hand or the chord buttons, a melody on the right
// hand) turned into a song to fix afterwards in the Clips view. The
// recorder (play/jam.ts) keeps what happened on the audio clock; this file
// turns it into song parts: one part a run of a section (its bars counted
// from when it started and ended), the chords of every bar (on the beat
// nearest to where they were played), and the notes played, kept in the
// part they were played over (SongPart.played) on one song track a hand voice.

import type { Chord, Note, SectionId, SongPart, SongTrack, Style } from '../model';
import { PPQ, barTicks, newId } from '../model';
import { MAX_PART_BARS, MAX_SONG_PARTS, partStarts, songOf } from './song';
import { normalizeBar } from '../theory/chordSpec';
import { exactName } from '../theory/chordSpec';
import { sameNotes } from '../theory/chordSpec';
import { makeSongTrack, songTracksOf, usedSongTracks } from './songTracks';
import { clampTempo } from '../ui/tempo';

/** What the recorder kept, every time in seconds on the audio clock. */
export interface JamLog {
  /** Each pass of a section as it started. */
  passes: { section: SectionId; at: number; tickSec: number }[];
  /** A pass going on at a new tempo from `from`: its tick 0 falls at `origin`. */
  retimes: { from: number; origin: number; tickSec: number }[];
  /** When the style stopped (or the Jam was ended). */
  end: number;
  /** The chord held when the first pass started. */
  startChord: Chord;
  chords: { chord: Chord; at: number }[];
  notes: { channel: string; voice: string; pitch: number; velocity: number; at: number; end: number; exact: boolean }[];
  /** Seconds from a sound being scheduled to it being heard: what was played by hand to it is that much late. */
  latency: number;
}

/** A song track for one channel of played notes: its name and level. */
export interface JamVoice {
  name: string;
  volume: number;
}

export interface JamResult {
  parts: SongPart[];
  tracks: SongTrack[];
  bars: number;
  chords: number;
  notes: number;
}

/** A pass of the Jam laid out in song ticks. */
interface Pass {
  section: SectionId;
  at: number;
  tickSec: number;
  /** Song tick it starts on (whole bars). */
  tick: number;
  bars: number;
  /** A tick's length at its end. */
  endTickSec: number;
}

/**
 * The song made from a Jam, or null when less than a bar was played.
 * `voices` names each channel's song track (the hands: "Right 1"…).
 */
export function jamArrangement(style: Style, log: JamLog, voices: Record<string, JamVoice>): JamResult | null {
  const bar = barTicks(style);
  const beatTicks = (PPQ * 4) / style.beatUnit;
  const ordered = [...log.passes].filter((p) => Number.isFinite(p.at) && p.tickSec > 0).sort((a, b) => a.at - b.at);
  if (!ordered.length) return null;

  // Where a time falls in the pass playing then (ticks from that pass's start), following any tempo change.
  const retimes = [...log.retimes].sort((a, b) => a.from - b.from);
  const inPass = (p: { at: number; tickSec: number }, until: number, t: number) => {
    let origin = p.at;
    let tickSec = p.tickSec;
    for (const r of retimes) if (r.from >= p.at && r.from <= t && r.from < until) ((origin = r.origin), (tickSec = r.tickSec));
    return (t - origin) / tickSec;
  };

  // Each pass's whole bars: a pass cut by the next one ends where it ended; the last counts a bar begun past its first quarter.
  const passes: Pass[] = [];
  let tick = 0;
  ordered.forEach((p, i) => {
    const next = ordered[i + 1];
    const until = next ? next.at : log.end;
    const raw = inPass(p, until, until) / bar;
    let bars = next ? Math.round(raw) : Math.floor(raw + 1e-6) + (raw - Math.floor(raw + 1e-6) > 0.25 ? 1 : 0);
    if (!Number.isFinite(bars)) bars = 0;
    if (bars <= 0) return;
    // The tempo it ended at (a Tap Tempo during it): the part's.
    const last = retimes.filter((r) => r.from >= p.at && r.from < until).pop();
    passes.push({ section: p.section, at: p.at, tickSec: p.tickSec, tick, bars, endTickSec: last?.tickSec ?? p.tickSec });
    tick += bars * bar;
  });
  const total = tick;
  if (!passes.length || total <= 0) return null;

  /** The song tick of audio time `t` (before the first pass: negative, at its tempo). */
  const tickAt = (t: number) => {
    let i = passes.length - 1;
    while (i > 0 && passes[i]!.at > t) i--;
    const p = passes[i]!;
    const until = passes[i + 1]?.at ?? Infinity;
    return p.tick + inPass(p, until, t);
  };

  // The parts: a run of the same section (at the same tempo) is one part.
  const tempoOf = (p: Pass) => {
    const t = clampTempo(Math.round(60 / (p.endTickSec * PPQ)));
    return Math.abs(t - style.tempo) >= 1 ? t : undefined;
  };
  const parts: SongPart[] = [];
  const partTicks: number[] = [];
  for (const p of passes) {
    const tempo = tempoOf(p);
    const last = parts[parts.length - 1];
    if (last && last.section === p.section && last.tempo === tempo && last.bars + p.bars <= MAX_PART_BARS) {
      last.bars += p.bars;
      continue;
    }
    if (parts.length >= MAX_SONG_PARTS) break;
    partTicks.push(p.tick);
    parts.push({ id: newId('p'), section: p.section, bars: p.bars, chords: [], ...(tempo !== undefined ? { tempo } : {}) });
  }
  const songTicks = parts.reduce((s, p) => s + p.bars * bar, 0);

  // The chords, each on the beat nearest to where it was played.
  const beats = Math.round(songTicks / beatTicks);
  const atBeat: Chord[] = new Array(beats).fill(log.startChord);
  const changes = log.chords
    .map((c) => ({ chord: c.chord, beat: Math.max(0, Math.round(tickAt(c.at - log.latency) / beatTicks)), at: c.at }))
    .filter((c) => c.beat < beats)
    .sort((a, b) => a.beat - b.beat || a.at - b.at);
  for (const c of changes) for (let b = c.beat; b < beats; b++) atBeat[b] = c.chord;
  const bpb = Math.max(1, Math.round(bar / beatTicks));
  let prev: Chord | null = null;
  let chordCount = 0;
  const barTexts: string[] = [];
  for (let b = 0; b * bpb < beats; b++) {
    const slots = atBeat.slice(b * bpb, b * bpb + bpb);
    const text = barText(slots, prev);
    if (text) chordCount += text.split(' ').filter((t) => t !== '.').length;
    barTexts.push(text);
    prev = slots[slots.length - 1] ?? prev;
  }
  let at = 0;
  for (const p of parts) {
    p.chords = barTexts.slice(at, at + p.bars);
    while (p.chords.length < p.bars) p.chords.push('');
    at += p.bars;
  }

  // The notes, by channel (hand voice), into the part they start in.
  const tracks = new Map<string, SongTrack>();
  let noteCount = 0;
  for (const n of [...log.notes].sort((a, b) => a.at - b.at)) {
    const late = n.exact ? 0 : log.latency;
    let start = Math.round(tickAt(n.at - late));
    const end = Math.round(tickAt(n.end - late));
    if (start < -beatTicks / 2 || start >= songTicks) continue;
    start = Math.max(0, start);
    let i = partTicks.length - 1;
    while (i > 0 && partTicks[i]! > start) i--;
    const part = parts[i]!;
    let track = tracks.get(n.channel);
    if (!track) {
      const v = voices[n.channel];
      track = makeSongTrack(v?.name ?? 'Played', n.voice, v?.volume ?? 0.8);
      tracks.set(n.channel, track);
    }
    const played = (part.played ??= {});
    const list = (played[track.id] ??= []);
    const note: Note = {
      id: newId('n'),
      pitch: Math.max(0, Math.min(127, n.pitch)),
      start: start - partTicks[i]!,
      length: Math.max(PPQ / 16, end - start),
      velocity: Math.max(1, Math.min(127, Math.round(n.velocity))),
    };
    list.push(note);
    noteCount++;
  }
  return { parts, tracks: [...tracks.values()], bars: songTicks / bar, chords: chordCount, notes: noteCount };
}

/**
 * A bar's chords as Song mode writes them, from the chord on each beat:
 * "" when it keeps the chord before, one name, two ("F G": on beats 1 and 3)
 * or one slot a beat with "." holding ("C . . G7").
 */
export function barText(slots: readonly Chord[], prev: Chord | null): string {
  if (!slots.length) return '';
  const same = (a: Chord, b: Chord) => sameNotes(a, b);
  const first = slots[0]!;
  if (slots.every((c) => same(c, first))) return prev && same(prev, first) ? '' : normalizeBar(exactName(first));
  const half = slots.length / 2;
  if (Number.isInteger(half) && slots.slice(0, half).every((c) => same(c, first)) && slots.slice(half).every((c) => same(c, slots[half]!)))
    return normalizeBar(`${exactName(first)} ${exactName(slots[half]!)}`);
  // One slot a beat: "." holds the chord before, but a hold at the end is written as the name (Song mode drops trailing holds).
  const tokens = slots.map((c, i) => (i > 0 && same(c, slots[i - 1]!) ? '.' : exactName(c)));
  for (let i = tokens.length - 1; i > 0 && tokens[i] === '.'; i--) tokens[i] = exactName(slots[i]!);
  return normalizeBar(tokens.join(' '));
}

/** Where a Jam goes: in place of the song, or after it. */
export type JamPlace = 'replace' | 'append';

/**
 * The style with the Jam's song: in place of the song (song tracks no part
 * plays any more are let go) or after it. The song tracks are named "Jam 2:
 * Right 1" when an earlier Jam kept its own.
 */
export function applyJam(style: Style, jam: JamResult, place: JamPlace): Style {
  const before = place === 'replace' ? [] : songOf(style);
  const song = [...before, ...jam.parts].slice(0, MAX_SONG_PARTS);
  const kept = usedSongTracks(songTracksOf(style), song);
  const taken = new Set(kept.map((t) => t.name));
  let n = 1;
  while (jam.tracks.some((t) => taken.has(`Jam ${n}: ${t.name}`))) n++;
  const named = jam.tracks.map((t) => ({ ...t, name: `Jam ${n}: ${t.name}` }));
  const songTracks = [...kept, ...named];
  const { songTracks: _old, ...rest } = style;
  return { ...rest, song, ...(songTracks.length ? { songTracks } : {}) };
}

/** The bar the Jam starts at in the song after applyJam (0 when it replaced the song). */
export function jamStartBar(style: Style, place: JamPlace): number {
  if (place === 'replace') return 0;
  const song = songOf(style);
  const starts = partStarts(song);
  return song.length ? starts[starts.length - 1]! + song[song.length - 1]!.bars : 0;
}
