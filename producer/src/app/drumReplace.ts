// Replace drums, on the song: the hits read from a drum clip (brain/notes/
// drumReplace.ts) played by other kits' sounds. Pure: the dialog (ui/
// ReplaceDrums.tsx) reads the audio, shows the hits and applies these in one
// undo step.
//
// Each drum row (kick, snare or clap, hats) becomes a row over the song (a
// song track, app/songTracks.ts) playing the chosen kit's key on every hit at
// or over the row's threshold, to the tick (at 480 a beat, under half a
// millisecond at any usual tempo), its velocity following the hit's
// loudness. Replace mutes the clip (it stays, muted: nothing is lost);
// Layer keeps it playing and blends the new sounds under it at each row's
// level. Either way the rows play in the song and in every export, as any
// row does. Write notes puts the hits on a drum part instead (app/toNotes.ts).

import type { AudioClip, Style } from '../model';
import { PPQ } from '../model';
import { audioTracksOf, updateClip, type SongTime } from './audioTracks';
import { MAX_SONG_TRACKS, songTracksOf } from './songTracks';
import { songTickOf, writeNotes, type SongNoteOut } from './toNotes';
import type { ReplaceHit, ReplaceRow } from '../brain/notes/drumReplace';

export type ReplaceMode = 'replace' | 'layer' | 'notes';

export interface RowSettings {
  on: boolean;
  /** The kit (a drum sound of the bank). */
  kit: string;
  /** The kit's key it plays. */
  key: number;
  /** Hits quieter than this (dB under the row's loudest) are left out. */
  threshold: number;
  /** The row's level (its song track's volume, 0–1). */
  level: number;
}

export type ReplaceSettings = Record<ReplaceRow, RowSettings>;

export const ROW_NAMES: Record<ReplaceRow, string> = { kick: 'Kick', snare: 'Snare / clap', hat: 'Hats' };

/** The keys each row can play (General MIDI drum map, as the kits have them). */
export const ROW_KEYS: Record<ReplaceRow, { key: number; name: string }[]> = {
  kick: [
    { key: 36, name: 'Kick' },
    { key: 35, name: 'Kick 2' },
  ],
  snare: [
    { key: 38, name: 'Snare' },
    { key: 40, name: 'Snare 2' },
    { key: 39, name: 'Clap' },
    { key: 37, name: 'Side stick' },
  ],
  hat: [
    { key: 42, name: 'Closed hat' },
    { key: 44, name: 'Pedal hat' },
    { key: 46, name: 'Open hat' },
    { key: 51, name: 'Ride' },
    { key: 70, name: 'Shaker' },
  ],
};

/** The rows as they start: every row on, the same kit, everything the reading found. */
export function defaultSettings(kit: string): ReplaceSettings {
  const row = (key: number): RowSettings => ({ on: true, kit, key, threshold: -30, level: 0.8 });
  return { kick: row(36), snare: row(38), hat: row(42) };
}

/** The hits of `row` that trigger (at or over its threshold). */
export function triggered(hits: readonly ReplaceHit[], row: ReplaceRow, s: RowSettings): ReplaceHit[] {
  return s.on ? hits.filter((h) => h.row === row && h.level >= s.threshold) : [];
}

/** The key a hit plays: an open hat on a closed-hat row plays the kit's open hat. */
export function hitKey(h: ReplaceHit, s: RowSettings): number {
  return h.open && s.key === 42 ? 46 : s.key;
}

/** The key a hit is written as on a drum part (General MIDI: kick 36, snare 38, clap 39, hats 42 and 46). */
export function partKey(h: ReplaceHit): number {
  return h.row === 'kick' ? 36 : h.row === 'snare' ? (h.clap ? 39 : 38) : h.open ? 46 : 42;
}

/** Song ticks a hit's note lasts (a drum sound rings on by itself). */
const HIT_LENGTH = PPQ / 8;

/** One row's triggered hits as song notes (`hits` read from the clip's audio, from its `in`). */
export function rowNotes(t: SongTime, clip: AudioClip, hits: readonly ReplaceHit[], row: ReplaceRow, s: RowSettings): SongNoteOut[] {
  return triggered(hits, row, s)
    .filter((h) => h.at >= 0 && h.at < clip.length)
    .map((h) => ({ tick: Math.round(songTickOf(t, clip, h.at)), length: HIT_LENGTH, pitch: hitKey(h, s), velocity: h.velocity }));
}

/** Every triggered hit as drum part notes, quantized to `quantize` ticks (0: as played). */
export function partNotes(t: SongTime, clip: AudioClip, hits: readonly ReplaceHit[], settings: ReplaceSettings, quantize: number): SongNoteOut[] {
  const out = new Map<string, SongNoteOut>();
  for (const row of ['kick', 'snare', 'hat'] as const) {
    for (const h of triggered(hits, row, settings[row])) {
      if (!(h.at >= 0 && h.at < clip.length)) continue;
      const raw = songTickOf(t, clip, h.at);
      const tick = quantize > 0 ? Math.round(raw / quantize) * quantize : Math.round(raw);
      const n = { tick, length: HIT_LENGTH, pitch: partKey(h), velocity: h.velocity };
      const k = `${tick}:${n.pitch}`;
      if (!out.has(k) || out.get(k)!.velocity < n.velocity) out.set(k, n);
    }
  }
  return [...out.values()].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
}

/** Rows over the song Replace or Layer would add (the rows that are on and have hits over their threshold). */
export function rowsToAdd(hits: readonly ReplaceHit[], settings: ReplaceSettings): ReplaceRow[] {
  return (['kick', 'snare', 'hat'] as const).filter((r) => triggered(hits, r, settings[r]).length > 0);
}

/** Whether the song has room for `n` more rows over it. */
export function roomFor(style: Style, n: number): boolean {
  return songTracksOf(style).length + n <= MAX_SONG_TRACKS;
}

/**
 * `style` with the clip's drums replaced or layered: a row over the song
 * for each row with hits (named after the row and the clip, at the row's
 * level, no reverb: the kit brings its own room), and in Replace the clip
 * muted. Null when nothing would be added (no hits, no room, or every hit
 * past the song's end). `written` counts the notes per row.
 */
export function applyReplace(
  style: Style,
  clipId: string,
  t: SongTime,
  hits: readonly ReplaceHit[],
  settings: ReplaceSettings,
  mode: 'replace' | 'layer',
): { style: Style; written: Partial<Record<ReplaceRow, number>> } | null {
  const clip = audioTracksOf(style)
    .flatMap((x) => x.clips)
    .find((c) => c.id === clipId);
  if (!clip) return null;
  const rows = rowsToAdd(hits, settings);
  if (!rows.length || !roomFor(style, rows.length)) return null;
  let s = style;
  const written: Partial<Record<ReplaceRow, number>> = {};
  for (const row of rows) {
    const set = settings[row];
    const notes = rowNotes(t, clip, hits, row, set);
    const name = `${ROW_NAMES[row].replace(' / ', ' ')} (${clip.name.slice(0, 40)})`;
    const next = writeNotes(s, notes, { kind: 'row', name, voice: set.kit }, t);
    if (!next) continue;
    const tracks = songTracksOf(next);
    const made = tracks[tracks.length - 1]!;
    const level = Math.max(0, Math.min(1, set.level));
    s = { ...next, songTracks: tracks.map((x) => (x.id === made.id ? { ...x, volume: level, reverb: 0 } : x)) };
    written[row] = (next.song ?? []).reduce((n, p) => n + (p.played?.[made.id]?.length ?? 0), 0);
  }
  if (s === style) return null;
  if (mode === 'replace') s = { ...s, audioTracks: updateClip(audioTracksOf(s), clipId, (c) => ({ ...c, mute: true })) };
  return { style: s, written };
}
