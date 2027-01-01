// Audio to notes, on the song: what an audio clip's notes, drum hits or
// chords (read by brain/notes) become as notes of the song, and where they
// are written. Pure: the dialog (ui/ToNotes.tsx) reads the audio, shows
// these notes and writes them in one undo step.
//
// Times: the reading gives seconds of the clip's audio; each is placed where
// the song plays it (audioToSong: a warped clip's beats land on the song's
// beats), then turned into song ticks through the song's tempo map.

import type { AudioClip, Note, SectionId, SongPart, Style } from '../model';
import { PPQ, newId } from '../model';
import { audioToSong, clipEnd, clipStart, songToAudio, type SongTime } from './audioTracks';
import { partStarts, songOf, tempoSeconds, tempoTick } from './song';
import { MAX_SONG_TRACKS, makeSongTrack, songTracksOf } from './songTracks';
import { snapToScale, type ScaleId } from '../theory/scales';
import { CHORD_TONES } from '../brain/notes/chordTones';
import type { NotesFound, NotesMode } from '../brain/notes/read';

/** Most bars a section may have. */
const MAX_SECTION_BARS = 255;

/** A note found, in song ticks. */
export interface SongNoteOut {
  tick: number;
  length: number;
  pitch: number;
  velocity: number;
}

/** The song's 16ths over the clip, for the reading. */
export interface ClipGrid {
  /** Seconds of the clip's audio, from where the clip begins (its `in`). */
  grid: number[];
  /** The song tick of the grid's first 16th (on a beat). */
  tick0: number;
  /** The 16th of its bar the first one is. */
  phase: number;
  barSteps: number;
}

const SIXTEENTH = PPQ / 4;

/** The song's 16ths from the beat at or before the clip's start to its end, as seconds of the clip's audio. */
export function clipGrid(t: SongTime, clip: AudioClip): ClipGrid {
  const a = tempoTick(t.map, clipStart(t, clip));
  const b = tempoTick(t.map, clipEnd(t, clip));
  const tick0 = Math.floor(a / PPQ) * PPQ;
  const grid: number[] = [];
  for (let k = tick0; k <= b + 1e-6; k += SIXTEENTH) grid.push(songToAudio(t, clip, tempoSeconds(t.map, k)) - clip.in);
  const barSteps = Math.max(1, Math.round(t.bar / SIXTEENTH));
  return { grid, tick0, phase: Math.round((((tick0 % t.bar) + t.bar) % t.bar) / SIXTEENTH), barSteps };
}

/** The song tick where second `a` of the read audio (from the clip's `in`) is heard. */
export function songTickOf(t: SongTime, clip: AudioClip, a: number): number {
  return tempoTick(t.map, audioToSong(t, clip, clip.in + a));
}

export interface PlaceOptions {
  /** Grid the notes start on, in ticks (0: as played). */
  quantize: number;
  /** Melody: each note moved to the nearest note of the scale. */
  scale: { root: number; scale: ScaleId } | null;
  /** Melody and chords: octaves up or down. */
  octave: number;
  /** Chords: a bass note under each chord. */
  bass: boolean;
}

export const DEFAULT_PLACE: PlaceOptions = { quantize: SIXTEENTH, scale: null, octave: 0, bass: true };

/** What was found, as song notes (in time order), for `clip` of the song. */
export function placeFound(found: NotesFound, t: SongTime, clip: AudioClip, opts: PlaceOptions): SongNoteOut[] {
  const q = opts.quantize;
  const snap = (tick: number) => (q > 0 ? Math.round(tick / q) * q : Math.round(tick));
  const shift = Math.round(clip.pitch ?? 0) + 12 * opts.octave;
  const end = tempoTick(t.map, clipEnd(t, clip));
  const out: SongNoteOut[] = [];
  const add = (a: number, b: number, pitch: number, velocity: number) => {
    const s = snap(a);
    let e = q > 0 ? Math.max(s + q, snap(b)) : Math.max(s + 1, Math.round(b));
    e = Math.min(e, Math.max(s + 1, Math.round(end)));
    if (pitch < 0 || pitch > 127 || s < 0) return;
    out.push({ tick: s, length: e - s, pitch, velocity: Math.max(1, Math.min(127, Math.round(velocity))) });
  };
  if (found.mode === 'melody') {
    for (const n of found.notes) {
      let p = n.pitch + shift;
      if (opts.scale) p = snapToScale(p, opts.scale.root, opts.scale.scale);
      add(songTickOf(t, clip, n.start), songTickOf(t, clip, n.end), p, n.velocity);
    }
    return monophonic(out);
  }
  if (found.mode === 'drums') {
    for (const h of found.hits) {
      const s = songTickOf(t, clip, h.start);
      add(s, s + SIXTEENTH / 2, h.pitch, h.velocity);
    }
    return dedupe(out);
  }
  for (const c of found.chords) {
    const a = songTickOf(t, clip, c.start);
    const b = songTickOf(t, clip, c.end);
    for (const p of chordVoicing(c.root, c.kind, opts.bass ? (c.bass ?? c.root) : null)) add(a, b, p + shift, 88);
  }
  return dedupe(out);
}

/** A chord's notes: close, the root from C3 to B3, and its bass note (pitch class) an octave below when given. */
export function chordVoicing(root: number, kind: keyof typeof CHORD_TONES, bass: number | null): number[] {
  const r = 48 + (((root % 12) + 12) % 12);
  const out = CHORD_TONES[kind].map((x) => r + x);
  if (bass !== null) out.unshift(36 + (((bass % 12) + 12) % 12));
  return out;
}

/** One note at a time: two on one start keep the longer; a note ends where the next begins. */
function monophonic(notes: SongNoteOut[]): SongNoteOut[] {
  const by = new Map<number, SongNoteOut>();
  for (const n of notes) {
    const o = by.get(n.tick);
    if (!o || n.length > o.length) by.set(n.tick, n);
  }
  const out = [...by.values()].sort((a, b) => a.tick - b.tick);
  for (let i = 0; i + 1 < out.length; i++) {
    const n = out[i]!;
    const next = out[i + 1]!.tick;
    if (n.tick + n.length > next) out[i] = { ...n, length: Math.max(1, next - n.tick) };
  }
  return out;
}

/** The same key twice on one start kept once (the louder). */
function dedupe(notes: SongNoteOut[]): SongNoteOut[] {
  const by = new Map<string, SongNoteOut>();
  for (const n of notes) {
    const k = `${n.tick}:${n.pitch}`;
    const o = by.get(k);
    if (!o || n.velocity > o.velocity) by.set(k, n);
  }
  return [...by.values()].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
}

// ---- Writing ----------------------------------------------------------------------------

/** Where the notes go: a new row over the song, or a part of a section. */
export type NotesTarget =
  { kind: 'row'; name: string; voice: string } | { kind: 'part'; track: string; section: SectionId; replace: boolean; lengthen: boolean };

/** How the notes fit a section: the bars they need from the clip's first bar, and how many are past its end. */
export function sectionFit(style: Style, notes: readonly SongNoteOut[], section: SectionId, t: SongTime): { bars: number; need: number; past: number } {
  const bars = style.sections[section]?.bars ?? 0;
  if (!notes.length) return { bars, need: 0, past: 0 };
  const first = Math.floor(notes[0]!.tick / t.bar) * t.bar;
  const last = notes.reduce((m, n) => Math.max(m, n.tick - first), 0);
  const need = Math.floor(last / t.bar) + 1;
  return { bars, need, past: notes.filter((n) => n.tick - first >= bars * t.bar).length };
}

/**
 * `style` with `notes` written to `target`. A part: from its section's first
 * bar (the bar the clip starts in is the section's first), replacing the
 * part's notes there or added to them; past the section's end they are left
 * out unless `lengthen`. A row: a new song track, each note in the song part
 * it starts in. Null when nothing could be written.
 */
export function writeNotes(style: Style, notes: readonly SongNoteOut[], target: NotesTarget, t: SongTime): Style | null {
  if (!notes.length) return null;
  if (target.kind === 'part') {
    const sec = style.sections[target.section];
    if (!sec || !style.tracks.some((x) => x.id === target.track)) return null;
    const first = Math.floor(notes[0]!.tick / t.bar) * t.bar;
    const fit = sectionFit(style, notes, target.section, t);
    const bars = target.lengthen ? Math.min(MAX_SECTION_BARS, Math.max(sec.bars, fit.need)) : sec.bars;
    const end = bars * t.bar;
    const made: Note[] = [];
    for (const n of notes) {
      const start = n.tick - first;
      if (start < 0 || start >= end) continue;
      made.push({ id: newId('n'), pitch: n.pitch, start, length: Math.max(1, Math.min(n.length, end - start)), velocity: n.velocity });
    }
    if (!made.length) return null;
    const before = target.replace ? [] : (sec.notes[target.track] ?? []);
    const taken = new Set(made.map((n) => `${n.start}:${n.pitch}`));
    const merged = [...before.filter((n) => !taken.has(`${n.start}:${n.pitch}`)), ...made].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    return { ...style, sections: { ...style.sections, [target.section]: { ...sec, bars, notes: { ...sec.notes, [target.track]: merged } } } };
  }
  if (songTracksOf(style).length >= MAX_SONG_TRACKS) return null;
  const song = songOf(style);
  const starts = partStarts(song).map((b) => b * t.bar);
  const songEnd = song.reduce((s, p) => s + p.bars, 0) * t.bar;
  const row = makeSongTrack(target.name, target.voice);
  const played: Note[][] = song.map(() => []);
  for (const n of notes) {
    if (n.tick < 0 || n.tick >= songEnd) continue;
    let i = starts.length - 1;
    while (i > 0 && starts[i]! > n.tick) i--;
    played[i]!.push({
      id: newId('n'),
      pitch: n.pitch,
      start: n.tick - starts[i]!,
      length: Math.max(1, Math.min(n.length, songEnd - n.tick)),
      velocity: n.velocity,
    });
  }
  if (!played.some((p) => p.length)) return null;
  const parts: SongPart[] = song.map((p, i) => (played[i]!.length ? { ...p, played: { ...(p.played ?? {}), [row.id]: played[i]! } } : p));
  return { ...style, song: parts, songTracks: [...songTracksOf(style), row] };
}

/** The sound a new row plays, by what was read. */
export function rowVoice(mode: NotesMode): string {
  return mode === 'chords' ? 's-pro-grand' : 's-lead-saw';
}
