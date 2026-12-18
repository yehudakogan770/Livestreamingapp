// Song tracks: rows of notes played by hand over the song (a Jam's Right 1,
// Right 2 and Left), each with its own sound and mix. The notes themselves
// live in the song parts (SongPart.played), so moving or copying a part in
// the Clips view takes what was played over it along.
//
// Everything that plays or saves the song (the transport, WAV, MP3, the
// parts' files and MIDI) sees a song track as one more track: withSongTracks
// adds them to the style's tracks for those, and songNotes lays out their notes.

import type { Note, SongPart, SongTrack, Style, Track } from '../model';
import { STRAIGHT_GROOVE } from '../theory/groove';
import { migrateVoice } from '../audio/bank';
import { newId } from '../model';

/** Most song tracks a style keeps. */
export const MAX_SONG_TRACKS = 12;

/** The style's song tracks (none for styles made before them). */
export function songTracksOf(style: Pick<Style, 'songTracks'>): SongTrack[] {
  return style.songTracks ?? [];
}

/**
 * A song track as a track, for playing and saving: never fitted to the
 * chords (its notes are laid out as played) and never grooved (they are
 * already in the time they were played). On its own MIDI channel like a
 * phrase part.
 */
export function songTrackAsTrack(t: SongTrack): Track {
  return {
    id: t.id,
    part: 'phrase1',
    name: t.name,
    voice: t.voice,
    follow: 'melody',
    volume: t.volume,
    pan: t.pan,
    reverb: t.reverb,
    mute: t.mute,
    solo: t.solo,
    groove: STRAIGHT_GROOVE,
  };
}

/** `style` with its song tracks among its tracks (what the song plays and saves); the same style when it has none. */
export function withSongTracks(style: Style): Style {
  const own = style.songTracks;
  if (!own?.length) return style;
  return { ...style, tracks: [...style.tracks, ...own.map(songTrackAsTrack)] };
}

/** A new song track playing `voice`. */
export function makeSongTrack(name: string, voice: string, volume = 0.8): SongTrack {
  return { id: newId('j'), name: name.slice(0, 60), voice, volume: clamp(volume, 0, 1), pan: 0, reverb: 0.2, mute: false, solo: false };
}

/** Song tracks that no part of `song` plays any note on are left out. */
export function usedSongTracks(tracks: readonly SongTrack[], song: readonly SongPart[]): SongTrack[] {
  return tracks.filter((t) => song.some((p) => (p.played?.[t.id]?.length ?? 0) > 0));
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

/** The song tracks of anything stored (a file, an older version); ids already used by tracks (`taken`) are given new ones. */
export function repairSongTracks(x: unknown, taken: ReadonlySet<string>): { tracks: SongTrack[]; renamed: Map<string, string> } | undefined {
  if (!Array.isArray(x)) return undefined;
  const out: SongTrack[] = [];
  const renamed = new Map<string, string>();
  const used = new Set(taken);
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : d);
  for (const t of x) {
    if (out.length >= MAX_SONG_TRACKS) break;
    if (typeof t !== 'object' || t === null) continue;
    const r = t as Record<string, unknown>;
    const voice = typeof r.voice === 'string' && r.voice.trim() ? migrateVoice(r.voice.trim().slice(0, 100)) : '';
    if (!voice) continue;
    const was = typeof r.id === 'string' ? r.id.trim().slice(0, 100) : '';
    let id = was;
    if (!id || UNSAFE.has(id) || used.has(id)) id = newId('j');
    if (was && was !== id) renamed.set(was, id);
    used.add(id);
    out.push({
      id,
      name: (typeof r.name === 'string' ? r.name.trim().slice(0, 60) : '') || 'Played',
      voice,
      volume: num(r.volume, 0.8, 0, 1),
      pan: num(r.pan, 0, -1, 1),
      reverb: num(r.reverb, 0.2, 0, 1),
      mute: r.mute === true,
      solo: r.solo === true,
    });
  }
  return { tracks: out, renamed };
}

/**
 * The song's lanes and played notes made to match the tracks and song
 * tracks kept: renamed ids followed, and anything naming a track that is
 * gone left out.
 */
export function fitSongToTracks(
  song: readonly SongPart[],
  tracks: readonly Pick<Track, 'id'>[],
  songTracks: readonly SongTrack[],
  renamedTracks: ReadonlyMap<string, string> = new Map(),
  renamedSongTracks: ReadonlyMap<string, string> = new Map(),
): SongPart[] {
  const trackIds = new Set(tracks.map((t) => t.id));
  const songIds = new Set(songTracks.map((t) => t.id));
  return song.map((p) => {
    if (!p.lanes && !p.played) return p;
    const { lanes: l0, played: p0, ...rest } = p;
    const out: SongPart = { ...rest };
    if (l0) {
      const lanes: NonNullable<SongPart['lanes']> = {};
      for (const [k, v] of Object.entries(l0)) {
        const id = trackIds.has(k) ? k : renamedTracks.get(k);
        if (id && trackIds.has(id)) lanes[id] = v;
      }
      if (Object.keys(lanes).length) out.lanes = lanes;
    }
    if (p0) {
      const played: Record<string, Note[]> = {};
      for (const [k, v] of Object.entries(p0)) {
        const id = songIds.has(k) && !renamedSongTracks.has(k) ? k : renamedSongTracks.get(k);
        if (id && songIds.has(id)) played[id] = v;
      }
      if (Object.keys(played).length) out.played = played;
    }
    return out;
  });
}
