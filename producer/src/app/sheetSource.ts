// What the sheet music shows: a part of one section (as written, over the
// source chord), or a part (or only the chords) through the whole song, as
// the keyboard plays it, with the song's chord symbols and a mark at each
// section.

import type { SectionId, Style } from '../model';
import { PART_NAMES, barTicks } from '../model';
import { chordName } from '../theory/chords';
import { isMinorScale } from '../theory/scales';
import { buildSheet, keySignature, type KeySig, type Sheet, type SheetNote, type StaffChoice } from '../theory/sheet';
import { songBars, songChordChanges, songMarkers, songNotes, songOf } from './song';
import { readKey } from './midiSong';
import { withSongTracks } from './songTracks';
import { sectionName } from '../ui/sectionNames';

/** A part (a track or a song track's id), or the chords alone. */
export const CHORDS_ONLY = 'chords';

export type SheetScope = { kind: 'section'; section: SectionId } | { kind: 'song' };

export interface SheetRequest {
  scope: SheetScope;
  /** A track id, a song track id, or CHORDS_ONLY. */
  part: string;
  staff: StaffChoice;
  /** Quantize grid in ticks; 0: found from the notes. */
  grid: number;
}

/** The parts a sheet can show: the style's tracks, then (for the song) its played rows. */
export function sheetParts(style: Style, scope: SheetScope): { id: string; name: string; drums: boolean }[] {
  const tracks = style.tracks.map((t) => ({ id: t.id, name: t.name || PART_NAMES[t.part], drums: t.follow === 'fixed' || t.part.startsWith('rhythm') }));
  const own = scope.kind === 'song' ? (style.songTracks ?? []).map((t) => ({ id: t.id, name: t.name, drums: false })) : [];
  return [...tracks, ...own];
}

/** Whether `part` is a drum part (its sheet is a drum staff). */
export function isDrumPart(style: Style, part: string): boolean {
  const t = style.tracks.find((x) => x.id === part);
  return !!t && (t.follow === 'fixed' || t.part.startsWith('rhythm'));
}

/** The key the sheet is written in: the style's Scale lock, else C for a section (written over C), else read from the song. */
export function sheetKey(style: Style, scope: SheetScope, notes: readonly SheetNote[]): KeySig {
  if (style.scale) return keySignature(style.scale.root, isMinorScale(style.scale.scale));
  if (scope.kind === 'section') return keySignature(style.source.root, false);
  if (!notes.length) return keySignature(0, false);
  const k = readKey(notes.map((n) => ({ id: '', pitch: n.pitch, start: n.start, length: n.length, velocity: 100 })));
  return keySignature(k.root, k.minor);
}

export interface SheetData {
  sheet: Sheet;
  /** Ticks from the sheet's start of each bar (all bars the same length). */
  barTicks: number;
  title: string;
  subtitle: string;
}

/** The sheet for `req`. */
export function sheetFor(style: Style, req: SheetRequest): SheetData {
  const bar = barTicks(style);
  const drums = req.part !== CHORDS_ONLY && isDrumPart(style, req.part);
  const staff: StaffChoice = drums ? 'drums' : req.part === CHORDS_ONLY ? 'treble' : req.staff === 'drums' ? 'auto' : req.staff;
  const partName = req.part === CHORDS_ONLY ? 'Chords' : (sheetParts(style, req.scope).find((p) => p.id === req.part)?.name ?? 'Part');
  if (req.scope.kind === 'section') {
    const sec = style.sections[req.scope.section];
    const bars = sec?.bars ?? 1;
    const notes: SheetNote[] = req.part === CHORDS_ONLY ? [] : (sec?.notes[req.part] ?? []).filter((n) => n.start < bars * bar);
    const keyNotes = drums ? [] : notes;
    const sheet = buildSheet({
      notes,
      bars,
      beatsPerBar: style.beatsPerBar,
      beatUnit: style.beatUnit,
      staff,
      key: drums ? keySignature(0, false) : sheetKey(style, req.scope, keyNotes),
      grid: req.grid,
      chords: drums ? [] : [{ tick: 0, name: chordName(style.source) }],
      slashes: req.part === CHORDS_ONLY,
    });
    return { sheet, barTicks: bar, title: style.name || 'Untitled', subtitle: `${partName}, ${sectionName(req.scope.section)} · ${style.tempo} BPM` };
  }
  const song = songOf(style);
  const full = withSongTracks(style);
  const all = songNotes(full, song);
  const notes: SheetNote[] = req.part === CHORDS_ONLY ? [] : all.filter((n) => n.track === req.part);
  const pitched = new Set(style.tracks.filter((t) => t.follow !== 'fixed').map((t) => t.id));
  for (const t of style.songTracks ?? []) pitched.add(t.id);
  const keyFrom = all.filter((n) => pitched.has(n.track));
  const sheet = buildSheet({
    notes,
    bars: Math.max(1, songBars(song)),
    beatsPerBar: style.beatsPerBar,
    beatUnit: style.beatUnit,
    staff,
    key: drums ? keySignature(0, false) : sheetKey(style, req.scope, keyFrom),
    grid: req.grid,
    chords: drums ? [] : songChordChanges(style, song).map((c) => ({ tick: c.tick, name: chordName(c.chord) })),
    marks: songMarkers(style, song).map((m) => ({ bar: Math.round(m.tick / bar), text: sectionName(m.section) })),
    slashes: req.part === CHORDS_ONLY,
  });
  return { sheet, barTicks: bar, title: style.name || 'Untitled', subtitle: `${partName}, the whole song · ${style.tempo} BPM` };
}
