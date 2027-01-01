// The song's audio tracks in the exports: each track drawn offline (its
// clips with their gain and fades, the track's volume and pan) and added to
// the parts' mix, or saved as a file of its own beside the parts' files.
// Warped and transposed clips are drawn from their stretched audio.

import type { AudioTrack, SongPart, Style } from '../model';
import { audioFeedsOnly, audioHeard, audioTracksOf, automateClip, clipPlays, faderGain, songTime, type ClipPlay, type SongTime } from './audioTracks';
import { loadClipBuffer } from '../play/warpBuffers';

/** The song's audio, loaded and ready to draw. */
export interface SongAudio {
  time: SongTime;
  /** The tracks heard in the mix that have clips, in order. */
  tracks: AudioTrack[];
  /** By audio id, and by stretched audio's key (bufferKey). */
  buffers: Map<string, AudioBuffer>;
  /** Song seconds the last heard clip ends. */
  end: number;
}

/** Audio that isn't on this device (a song made on another device, opened from the account). */
export class AudioMissingError extends Error {
  constructor(names: string[]) {
    super(
      `The audio of ${names.length === 1 ? `“${names[0]}”` : `${names.length} clips`} isn’t on this device. Open the song’s project file (.lumbeat) from the device it was recorded on, or mute ${names.length === 1 ? 'that clip' : 'those clips'}, and try again.`,
    );
    this.name = 'AudioMissingError';
  }
}

/**
 * The song's heard audio tracks with their audio loaded (null: none to
 * play). Throws AudioMissingError when a clip's audio isn't on this device,
 * rather than leaving it out of the file without a word.
 */
export async function loadSongAudio(style: Style, song: readonly SongPart[]): Promise<SongAudio | null> {
  const time = songTime(style, song);
  const tracks = audioTracksOf(style).filter((t) => (audioHeard(style, t) || audioFeedsOnly(style, t)) && t.clips.some((c) => !c.mute));
  if (!tracks.length) return null;
  const plays = clipPlays({ ...style, audioTracks: tracks }, time, 0);
  if (!plays.length) return null;
  const buffers = new Map<string, AudioBuffer>();
  const missing: string[] = [];
  for (const p of plays) {
    const key = bufferKey(p);
    if (buffers.has(key)) continue;
    const b = await loadClipBuffer(p);
    if (b) buffers.set(key, b);
    else {
      const clip = tracks.flatMap((t) => t.clips).find((c) => c.id === p.clip);
      missing.push(clip?.name ?? 'Audio');
    }
  }
  if (missing.length) throw new AudioMissingError(missing);
  const end = Math.max(0, ...plays.map((p) => p.at + p.length));
  return { time, tracks, buffers, end };
}

/** Where a play's audio is kept in SongAudio.buffers. */
export function bufferKey(p: Pick<ClipPlay, 'audio' | 'render'>): string {
  return p.render ? `r:${p.render.key}` : p.audio;
}

/**
 * Draw audio tracks `ids` (all heard tracks when left out) into a stereo
 * buffer of `frames` frames at `rate`, song second 0 at `lead` seconds in.
 * `pre`: before each track's fader and pan (what a vocoder listening to it hears).
 */
export async function renderAudioTracks(
  style: Style,
  audio: SongAudio,
  frames: number,
  rate: number,
  lead: number,
  ids?: readonly string[],
  pre = false,
): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.max(1, frames), rate);
  const tracks = audio.tracks.filter((t) => !ids || ids.includes(t.id));
  for (const track of tracks) {
    const gain = ctx.createGain();
    gain.gain.value = pre ? 1 : faderGain(track.volume);
    const pan = !pre && typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    if (pan) {
      pan.pan.value = Math.max(-1, Math.min(1, track.pan));
      gain.connect(pan).connect(ctx.destination);
    } else gain.connect(ctx.destination);
    for (const p of clipPlays({ ...style, audioTracks: [track] }, audio.time, 0)) {
      const buffer = audio.buffers.get(bufferKey(p));
      if (!buffer || p.from >= buffer.duration) continue;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const g = ctx.createGain();
      const when = lead + p.at;
      automateClip(g.gain, p, when);
      src.connect(g).connect(gain);
      src.start(when, p.from, Math.min(p.length, buffer.duration - p.from));
    }
  }
  return ctx.startRendering();
}

/** Samples above this are softly rounded off when audio tracks are added to the parts' mix (about −0.9 dBFS). */
const KNEE = 0.9;

/** A sample kept under full scale: unchanged below KNEE, smoothly bent toward 1 above it. */
export function softClip(v: number): number {
  const a = Math.abs(v);
  if (a <= KNEE) return v;
  const room = 1 - KNEE;
  return Math.sign(v) * (KNEE + room * Math.tanh((a - KNEE) / room));
}

/**
 * `a` and `b` added into a new stereo buffer `frames` long (the longer of
 * the two, or more). `limit`: keep the sum under full scale (softClip).
 */
export function addBuffers(a: AudioBuffer, b: AudioBuffer | null, frames: number, limit: boolean): AudioBuffer {
  const out = new AudioBuffer({ numberOfChannels: 2, length: Math.max(1, frames), sampleRate: a.sampleRate });
  for (let c = 0; c < 2; c++) {
    const o = out.getChannelData(c);
    const x = a.getChannelData(Math.min(c, a.numberOfChannels - 1));
    o.set(x.subarray(0, Math.min(x.length, o.length)));
    if (b) {
      const y = b.getChannelData(Math.min(c, b.numberOfChannels - 1));
      const n = Math.min(y.length, o.length);
      for (let i = 0; i < n; i++) o[i]! += y[i]!;
    }
    if (limit) for (let i = 0; i < o.length; i++) o[i] = softClip(o[i]!);
  }
  return out;
}

/** A file's name for audio track `index` ("A1 Lead vocal"), never one of `taken`. */
export function audioStemName(track: AudioTrack, index: number, taken: Set<string>): string {
  const own = track.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'Audio';
  let name = `A${index + 1} ${own}`;
  let i = 2;
  while (taken.has(name)) name = `A${index + 1} ${own} ${i++}`;
  taken.add(name);
  return name;
}
