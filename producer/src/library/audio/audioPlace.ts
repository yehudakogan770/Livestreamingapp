// Where an audio loop or one-shot of the library goes, and how it follows the song: the tempo it
// is stretched to, the semitones it is moved to reach the song's key, and the clips it becomes
// on an audio track (warped, so it keeps to the song's beats through every tempo change).
// Pure functions (the tests check them); the audio itself is in audioRender.ts.

import type { AudioClip, AudioTrack, WarpMode } from '../../model';
import { MAX_AUDIO_TRACKS, barSeconds, makeAudioTrack, makeClip, placeByZero, songBeatAt, updateTrack, type SongTime } from '../../app/audioTracks';
import { steadyWarp } from '../../app/warp';
import type { StretchJob } from '../../audio/stretch/stretch';
import type { LoopKey } from '../loops/loopCatalog';
import type { AudioItem } from './audioCatalog';

/** The semitones (−6 … +5) that move key `from` to key `to`; a minor loop in a major song goes to its relative minor, and the other way. */
export function keyShift(from: LoopKey, to: LoopKey): number {
  let target = to.root;
  if (from.minor && !to.minor) target = to.root + 9;
  else if (!from.minor && to.minor) target = to.root + 3;
  const d = (((target - from.root) % 12) + 12) % 12;
  return d > 5 ? d - 12 : d;
}

/** Semitones an item is moved to play in the song's key (0 for drums, noise and when no key is known). */
export function itemShift(item: Pick<AudioItem, 'key' | 'note'>, songKey: LoopKey | null): number {
  if (!songKey) return 0;
  if (item.key) return keyShift(item.key, songKey);
  if (item.note !== undefined) return keyShift({ root: item.note, minor: false }, { root: songKey.root, minor: false });
  return 0;
}

/** How a clip of the item is stretched (its warp mode). */
export function itemMode(item: Pick<AudioItem, 'stretch'>): WarpMode {
  return item.stretch;
}

/** How the item is heard: at the song's tempo and key, or as it was made. */
export interface Hearing {
  bpm: number;
  pitch: number;
}

/** The tempo and transpose of an item in a song (a one-shot keeps its own speed). */
export function hearing(item: AudioItem, songBpm: number | null, songKey: LoopKey | null): Hearing {
  return { bpm: item.kind === 'loop' && songBpm ? songBpm : item.bpm, pitch: itemShift(item, songKey) };
}

/**
 * The stretch job that plays `channels` (the item at its own tempo) at `h`: a loop lasts exactly
 * its bars at the new tempo. Null when nothing needs to change.
 */
export function stretchJob(item: AudioItem, channels: Float32Array[], rate: number, h: Hearing): StretchJob | null {
  const seconds = (channels[0]?.length ?? 0) / rate;
  const ratio = item.kind === 'loop' ? item.bpm / h.bpm : 1;
  if (Math.abs(ratio - 1) < 1e-6 && !h.pitch) return null;
  const length = seconds * ratio;
  return {
    channels,
    rate,
    points: [
      { out: 0, src: 0 },
      { out: length, src: seconds },
    ],
    length,
    pitch: h.pitch,
    mode: item.stretch,
  };
}

export interface PlaceOptions {
  /** The audio track (null: a new one named after the item). */
  track: string | null;
  /** The song bar the first clip starts on (0-based). */
  bar: number;
  /** How many times a loop is placed one after another (one-shots: once). */
  times: number;
  /** Semitones to the song's key. */
  pitch: number;
}

export interface Placed {
  tracks: AudioTrack[];
  track: string;
  clips: AudioClip[];
}

/**
 * The audio tracks with the item placed: a loop as `times` warped clips, one after another from
 * bar `bar`, each lasting the item's bars of the song at any tempo; a one-shot as one clip on the
 * bar line (at its own speed). Null when no track can be added.
 */
export function placeItem(tracks: readonly AudioTrack[], t: SongTime, item: AudioItem, audio: string, seconds: number, opts: PlaceOptions): Placed | null {
  let list = [...tracks];
  let target = opts.track && list.some((x) => x.id === opts.track) ? opts.track : null;
  if (!target) {
    if (list.length >= MAX_AUDIO_TRACKS) return null;
    const made = makeAudioTrack(list, item.name.replace(/\s*·.*$/, ''));
    list = [...list, made];
    target = made.id;
  }
  const clips: AudioClip[] = [];
  const name = item.name;
  const pitch = Math.round(opts.pitch * 100) / 100;
  const times = item.kind === 'loop' ? Math.max(1, Math.min(64, Math.round(opts.times))) : 1;
  // A loop's beat 0 goes on a song beat (quarter notes): bar `bar`, then a loop's length later each time.
  const zero = songBeatAt(t, barSeconds(t, Math.max(0, opts.bar)));
  for (let i = 0; i < times; i++) {
    let clip = makeClip(t, audio, name, seconds, barSeconds(t, Math.max(0, opts.bar)));
    clip = { ...clip, ...(pitch ? { pitch } : {}), stretch: item.stretch };
    if (item.kind === 'loop') clip = placeByZero(t, { ...clip, warp: steadyWarp(item.bpm, 0) }, zero + i * item.bars * 4);
    clips.push(clip);
  }
  return { tracks: updateTrack(list, target, (x) => ({ ...x, clips: [...x.clips, ...clips] })), track: target, clips };
}
