// Song mode's audio tracks: recorded vocals, guitar or any sound file, as
// clips on rows under the song's parts. Everything here is pure (no audio,
// no storage): the timeline, the player, the exports and the tests build on
// these functions.
//
// A clip is anchored to a bar: it starts `offset` seconds after its bar
// begins, whatever tempo the parts before it play at. Where that is in the
// song's seconds goes through the song's tempo map (app/song.ts). The audio
// is never stretched: a clip plays at its own speed, so a faster part makes
// the bars pass under it sooner, not the voice faster.

import type { AudioClip, AudioTrack, SongPart, Style } from '../model';
import { barTicks, newId } from '../model';
import { songTempoMap, songTicks, tempoSeconds, tempoTick, type TempoChange } from './song';

/** Most audio tracks a song may have. */
export const MAX_AUDIO_TRACKS = 16;
/** Most clips one track may have. */
export const MAX_CLIPS = 400;
/** Shortest clip (seconds): trimming and splitting stop there. */
export const MIN_CLIP = 0.02;
export const MIN_GAIN = -48;
export const MAX_GAIN = 12;
/** Longest audio a clip may name (seconds): six hours. */
const MAX_SECONDS = 6 * 3600;

/** What a clip can snap to while it is moved or trimmed. */
export type Snap = 'bar' | 'beat' | 'off';

/** The song's clock, as the clips need it: its tempo map and its bars. */
export interface SongTime {
  map: TempoChange[];
  /** Ticks in a bar. */
  bar: number;
  /** Beats in a bar. */
  beats: number;
  /** The song's length in ticks. */
  ticks: number;
}

export function songTime(style: Pick<Style, 'beatsPerBar' | 'beatUnit' | 'tempo'>, song: readonly SongPart[]): SongTime {
  return { map: songTempoMap(style, song), bar: barTicks(style), beats: Math.max(1, style.beatsPerBar), ticks: songTicks(style, song) };
}

/** Seconds from the song's start to the start of bar `bar` (0-based; past the end the last tempo goes on). */
export function barSeconds(t: SongTime, bar: number): number {
  return tempoSeconds(t.map, bar * t.bar);
}

/** Where a clip starts, in seconds from the song's start. */
export function clipStart(t: SongTime, clip: Pick<AudioClip, 'bar' | 'offset'>): number {
  return barSeconds(t, clip.bar) + clip.offset;
}

export function clipEnd(t: SongTime, clip: Pick<AudioClip, 'bar' | 'offset' | 'length'>): number {
  return clipStart(t, clip) + clip.length;
}

/** The song time `sec` seconds from the start as a bar and seconds into it (before the start: bar 0, offset 0). */
export function anchorAt(t: SongTime, sec: number): { bar: number; offset: number } {
  if (!(sec > 0)) return { bar: 0, offset: 0 };
  let bar = Math.floor(tempoTick(t.map, sec) / t.bar + 1e-9);
  let start = barSeconds(t, bar);
  // Rounding at a bar line: keep the offset at 0 or more.
  if (start > sec) {
    bar = Math.max(0, bar - 1);
    start = barSeconds(t, bar);
  }
  return { bar, offset: Math.max(0, sec - start) };
}

/** Song seconds as a position on the bars (bar 2.5: halfway through the third bar), for drawing the timeline. */
export function secondsToBars(t: SongTime, sec: number): number {
  return tempoTick(t.map, sec) / t.bar;
}

/** A position on the bars as song seconds (the inverse of secondsToBars). */
export function barsToSeconds(t: SongTime, bars: number): number {
  return tempoSeconds(t.map, bars * t.bar);
}

/** `sec` moved to the nearest bar line or beat (at the tempo there); `off` leaves it as it is. Never before 0. */
export function snapSeconds(t: SongTime, sec: number, snap: Snap): number {
  if (snap === 'off') return Math.max(0, sec);
  const step = snap === 'bar' ? t.bar : t.bar / t.beats;
  const tick = Math.max(0, Math.round(tempoTick(t.map, Math.max(0, sec)) / step) * step);
  return tempoSeconds(t.map, tick);
}

// ---- Changes to a clip (each returns a new clip) ----------------------------------

/** The clip moved to start at song second `sec` (snapped), anchored to the bar it then starts in. */
export function moveClip(t: SongTime, clip: AudioClip, sec: number, snap: Snap = 'off'): AudioClip {
  return { ...clip, ...anchorAt(t, snapSeconds(t, sec, snap)) };
}

/**
 * The clip's start trimmed to song second `sec` (snapped): its end stays
 * where it is. It can't start before its audio does, or end up shorter than
 * MIN_CLIP.
 */
export function trimStart(t: SongTime, clip: AudioClip, sec: number, snap: Snap = 'off'): AudioClip {
  const start = clipStart(t, clip);
  const end = start + clip.length;
  let at = snapSeconds(t, sec, snap);
  at = Math.max(start - clip.in, Math.min(end - MIN_CLIP, at));
  const by = at - start;
  return fitFades({ ...clip, ...anchorAt(t, at), in: clip.in + by, length: clip.length - by });
}

/** The clip's end trimmed to song second `sec` (snapped), up to the end of its audio (`duration` seconds long). */
export function trimEnd(t: SongTime, clip: AudioClip, sec: number, duration: number, snap: Snap = 'off'): AudioClip {
  const start = clipStart(t, clip);
  const at = snapSeconds(t, sec, snap);
  const most = Math.max(MIN_CLIP, duration - clip.in);
  return fitFades({ ...clip, length: Math.max(MIN_CLIP, Math.min(most, at - start)) });
}

/**
 * The clip cut in two at song second `sec`: the first keeps its fade-in, the
 * second its fade-out. Null when `sec` isn't inside it (or either half
 * would be shorter than MIN_CLIP).
 */
export function splitClip(t: SongTime, clip: AudioClip, sec: number): [AudioClip, AudioClip] | null {
  const start = clipStart(t, clip);
  const cut = sec - start;
  if (!(cut >= MIN_CLIP) || !(clip.length - cut >= MIN_CLIP)) return null;
  const a: AudioClip = fitFades({ ...clip, length: cut, fadeOut: 0 });
  const b: AudioClip = fitFades({ ...clip, id: newId('c'), ...anchorAt(t, sec), in: clip.in + cut, length: clip.length - cut, fadeIn: 0 });
  return [a, b];
}

/** The fades kept within the clip (together never longer than it). */
export function fitFades(clip: AudioClip): AudioClip {
  const fadeIn = clamp(clip.fadeIn, 0, clip.length);
  const fadeOut = clamp(clip.fadeOut, 0, clip.length - fadeIn);
  return fadeIn === clip.fadeIn && fadeOut === clip.fadeOut ? clip : { ...clip, fadeIn, fadeOut };
}

export function setFades(clip: AudioClip, fadeIn: number, fadeOut: number): AudioClip {
  return fitFades({ ...clip, fadeIn: Math.max(0, fadeIn), fadeOut: Math.max(0, fadeOut) });
}

export function setGain(clip: AudioClip, db: number): AudioClip {
  return { ...clip, gain: clamp(Math.round(db * 10) / 10, MIN_GAIN, MAX_GAIN) };
}

/** dB as a gain (×). */
export function dbGain(db: number): number {
  return Math.pow(10, db / 20);
}

/** The fader (0–1) as a gain, the same law as the parts' (audio/engine.ts). */
export function faderGain(v: number): number {
  const x = clamp(v, 0, 1);
  return x * x;
}

// ---- Takes ---------------------------------------------------------------------------

/** Every take of a clip, the heard one included, each once. */
export function takesOf(clip: Pick<AudioClip, 'audio' | 'takes'>): string[] {
  const out = [...(clip.takes ?? [])];
  if (!out.includes(clip.audio)) out.push(clip.audio);
  return out;
}

/** A new take recorded over `clip`: it becomes the one heard, the earlier ones stay to choose from. */
export function addTake(clip: AudioClip, audio: string, length: number): AudioClip {
  return fitFades({ ...clip, audio, takes: [...takesOf(clip).filter((a) => a !== audio), audio], in: 0, length: Math.max(MIN_CLIP, length) });
}

/** Hear take `audio` of the clip (one of its takes; the clip keeps its place, trim and length where the take is long enough). */
export function chooseTake(clip: AudioClip, audio: string, duration: number): AudioClip {
  if (!takesOf(clip).includes(audio)) return clip;
  const most = Math.max(MIN_CLIP, duration - clip.in);
  return fitFades({ ...clip, audio, length: Math.min(clip.length, most) });
}

/** Only the heard take is kept (the others are let go). */
export function keepTake(clip: AudioClip): AudioClip {
  const { takes: _t, ...rest } = clip;
  return rest;
}

/**
 * `clips` with the stretch [from, to) (song seconds) cut out of them: a clip
 * across it keeps its parts before and after (what a new take recorded
 * there replaces). Pieces shorter than MIN_CLIP are dropped.
 */
export function carveOut(t: SongTime, clips: readonly AudioClip[], from: number, to: number): AudioClip[] {
  const out: AudioClip[] = [];
  for (const c of clips) {
    const cs = clipStart(t, c);
    const ce = cs + c.length;
    if (ce <= from || cs >= to) {
      out.push(c);
      continue;
    }
    if (from - cs >= MIN_CLIP) out.push(fitFades({ ...c, length: from - cs, fadeOut: 0 }));
    if (ce - to >= MIN_CLIP) out.push(fitFades({ ...c, id: newId('c'), ...anchorAt(t, to), in: c.in + (to - cs), length: ce - to, fadeIn: 0 }));
  }
  return out;
}

/**
 * A take recorded on track `trackId` from song second `sec`, `duration`
 * seconds long. Recorded again where a clip starts (within 50 ms): it joins
 * that clip's takes and is the one heard. Elsewhere it is a new clip, cut
 * out of any clip it covers. Returns the tracks and the clip's id.
 */
export function placeTake(
  tracks: readonly AudioTrack[],
  trackId: string,
  t: SongTime,
  audio: string,
  name: string,
  duration: number,
  sec: number,
): { tracks: AudioTrack[]; clip: string } {
  const track = tracks.find((x) => x.id === trackId);
  if (!track) return { tracks: [...tracks], clip: '' };
  const same = track.clips.find((c) => Math.abs(clipStart(t, c) - sec) < 0.05);
  if (same) {
    const others = carveOut(
      t,
      track.clips.filter((c) => c !== same),
      sec,
      sec + duration,
    );
    const taken = { ...addTake(same, audio, duration), ...anchorAt(t, sec) };
    return { tracks: updateTrack(tracks, trackId, (x) => ({ ...x, clips: [...others, taken] })), clip: same.id };
  }
  const clip = makeClip(t, audio, name, duration, sec);
  return {
    tracks: updateTrack(tracks, trackId, (x) => ({ ...x, clips: [...carveOut(t, x.clips, sec, sec + duration), clip] })),
    clip: clip.id,
  };
}

// ---- Tracks ----------------------------------------------------------------------------

export function audioTracksOf(style: Pick<Style, 'audioTracks'>): AudioTrack[] {
  return style.audioTracks ?? [];
}

/** A new, empty track ("Audio 2"). */
export function makeAudioTrack(existing: readonly AudioTrack[], name?: string): AudioTrack {
  const taken = new Set(existing.map((t) => t.name));
  let n = existing.length + 1;
  while (taken.has(`Audio ${n}`)) n++;
  return { id: newId('a'), name: name?.trim().slice(0, 60) || `Audio ${n}`, volume: 0.8, pan: 0, mute: false, solo: false, clips: [] };
}

/** A new clip of a whole piece of audio, starting at song second `sec`. */
export function makeClip(t: SongTime, audio: string, name: string, duration: number, sec: number): AudioClip {
  return {
    id: newId('c'),
    name: name.trim().slice(0, 80) || 'Audio',
    audio,
    ...anchorAt(t, sec),
    in: 0,
    length: Math.max(MIN_CLIP, duration),
    gain: 0,
    fadeIn: 0,
    fadeOut: 0,
    mute: false,
  };
}

/** `tracks` with track `id` changed by `fn`. */
export function updateTrack(tracks: readonly AudioTrack[], id: string, fn: (t: AudioTrack) => AudioTrack): AudioTrack[] {
  return tracks.map((t) => (t.id === id ? fn(t) : t));
}

/** `tracks` with clip `clipId` changed by `fn` (a list: one clip may become two). */
export function updateClip(tracks: readonly AudioTrack[], clipId: string, fn: (c: AudioClip) => AudioClip | AudioClip[] | null): AudioTrack[] {
  return tracks.map((t) => {
    if (!t.clips.some((c) => c.id === clipId)) return t;
    return { ...t, clips: t.clips.flatMap((c) => (c.id === clipId ? (fn(c) ?? []) : [c])) };
  });
}

/** The clip with `id`, and its track. */
export function findClip(tracks: readonly AudioTrack[], id: string): { track: AudioTrack; clip: AudioClip } | null {
  for (const track of tracks) {
    const clip = track.clips.find((c) => c.id === id);
    if (clip) return { track, clip };
  }
  return null;
}

/** A soloed audio track: then only soloed tracks (audio or parts) are heard. */
export function audioSolo(style: Pick<Style, 'audioTracks'>): boolean {
  return audioTracksOf(style).some((t) => t.solo);
}

/** Whether audio track `t` is heard in the mix (its mute, and solo on any track of the song). */
export function audioHeard(style: Pick<Style, 'audioTracks' | 'tracks'>, t: AudioTrack): boolean {
  if (t.mute) return false;
  const solo = style.tracks.some((x) => x.solo) || audioSolo(style);
  return !solo || t.solo;
}

/**
 * The style as the song's parts are heard beside its audio tracks: with an
 * audio track soloed, every part not soloed is muted (as in any studio app).
 */
export function partsWithAudioSolo(style: Style): Style {
  if (!audioSolo(style)) return style;
  return { ...style, tracks: style.tracks.map((t) => (t.solo ? t : { ...t, mute: true })) };
}

/** Every audio id the style's clips name (heard takes and kept takes), each once. */
export function audioIds(style: Pick<Style, 'audioTracks'>): string[] {
  const out = new Set<string>();
  for (const t of audioTracksOf(style)) for (const c of t.clips) for (const a of takesOf(c)) out.add(a);
  return [...out];
}

// ---- Playing ---------------------------------------------------------------------------

/** One clip to play: when (song seconds), from where in its audio, for how long, and how loud. */
export interface ClipPlay {
  track: string;
  clip: string;
  audio: string;
  /** Song seconds it starts. */
  at: number;
  /** Seconds into its audio. */
  from: number;
  /** Seconds it plays. */
  length: number;
  /** The clip's gain (×). The track's volume and pan are applied apart. */
  gain: number;
  fadeIn: number;
  fadeOut: number;
  /** Seconds of the clip already past when playing starts mid-clip (its fade-in is partly over). */
  skipped: number;
}

/**
 * The clips to play from song second `from` on: heard tracks only (mute and
 * solo), unmuted clips, each cut to what is left after `from`. Sorted by start.
 */
export function clipPlays(style: Pick<Style, 'audioTracks' | 'tracks'>, t: SongTime, from = 0): ClipPlay[] {
  const out: ClipPlay[] = [];
  for (const track of audioTracksOf(style)) {
    if (!audioHeard(style, track)) continue;
    for (const c of track.clips) {
      if (c.mute || !(c.length > 0)) continue;
      const at = clipStart(t, c);
      const end = at + c.length;
      if (end <= from) continue;
      const skipped = Math.max(0, from - at);
      out.push({
        track: track.id,
        clip: c.id,
        audio: c.audio,
        at: at + skipped,
        from: c.in + skipped,
        length: c.length - skipped,
        gain: dbGain(c.gain),
        fadeIn: c.fadeIn,
        fadeOut: c.fadeOut,
        skipped,
      });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * The clip's own level at `pos` seconds into it (0 … 1, before its gain):
 * linear fades in and out.
 */
export function fadeLevelAt(clip: Pick<AudioClip, 'length' | 'fadeIn' | 'fadeOut'>, pos: number): number {
  if (pos < 0 || pos > clip.length) return 0;
  let g = 1;
  if (clip.fadeIn > 0 && pos < clip.fadeIn) g = Math.min(g, pos / clip.fadeIn);
  if (clip.fadeOut > 0 && pos > clip.length - clip.fadeOut) g = Math.min(g, (clip.length - pos) / clip.fadeOut);
  return g;
}

/**
 * Put a clip's level on a gain parameter: its gain, with its fades as linear
 * ramps, starting `when` (audio-clock seconds) at `play.skipped` into the clip.
 */
export function automateClip(param: AudioParam, play: ClipPlay, when: number) {
  const total = play.length + play.skipped;
  const shape = { length: total, fadeIn: play.fadeIn, fadeOut: play.fadeOut };
  const g = play.gain;
  const at = (pos: number) => when + (pos - play.skipped);
  param.cancelScheduledValues(0);
  param.setValueAtTime(g * fadeLevelAt(shape, play.skipped), when);
  const inEnd = Math.min(play.fadeIn, total);
  if (inEnd > play.skipped) param.linearRampToValueAtTime(g * fadeLevelAt(shape, inEnd), at(inEnd));
  const outStart = Math.max(total - play.fadeOut, inEnd, play.skipped);
  if (play.fadeOut > 0) {
    if (outStart > play.skipped) param.setValueAtTime(g * fadeLevelAt(shape, outStart), at(outStart));
    param.linearRampToValueAtTime(0, at(total));
  }
}

// ---- Reading a stored song ---------------------------------------------------------------

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}
function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}
function num(x: unknown, fallback: number, lo: number, hi: number): number {
  return typeof x === 'number' && Number.isFinite(x) ? clamp(x, lo, hi) : fallback;
}
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
function id(x: unknown, used: Set<string>, prefix: string): string {
  let v = typeof x === 'string' ? x.trim().slice(0, 100) : '';
  if (!v || UNSAFE.has(v) || used.has(v)) v = newId(prefix);
  used.add(v);
  return v;
}
/** An audio id as stored: letters, digits, dashes and underscores. */
function audioRef(x: unknown): string | null {
  return typeof x === 'string' && /^[\w-]{1,100}$/.test(x) ? x : null;
}

/** Clean audio tracks from anything stored (a file, an older version). Broken clips are dropped. */
export function repairAudioTracks(x: unknown): AudioTrack[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out: AudioTrack[] = [];
  const used = new Set<string>();
  for (const t of x) {
    if (out.length >= MAX_AUDIO_TRACKS) break;
    if (!isObject(t)) continue;
    const clips: AudioClip[] = [];
    for (const c of Array.isArray(t.clips) ? t.clips : []) {
      if (clips.length >= MAX_CLIPS) break;
      if (!isObject(c)) continue;
      const audio = audioRef(c.audio);
      if (!audio) continue;
      const takes = Array.isArray(c.takes) ? [...new Set(c.takes.map(audioRef).filter((a): a is string => !!a))].slice(0, 64) : [];
      const length = num(c.length, NaN, MIN_CLIP, MAX_SECONDS);
      if (!Number.isFinite(length)) continue;
      clips.push(
        fitFades({
          id: id(c.id, used, 'c'),
          name: typeof c.name === 'string' ? c.name.slice(0, 80) : 'Audio',
          audio,
          ...(takes.length > 1 || (takes.length === 1 && takes[0] !== audio) ? { takes: takes.includes(audio) ? takes : [...takes, audio] } : {}),
          bar: Math.round(num(c.bar, 0, 0, 100_000)),
          offset: num(c.offset, 0, 0, MAX_SECONDS),
          in: num(c.in, 0, 0, MAX_SECONDS),
          length,
          gain: num(c.gain, 0, MIN_GAIN, MAX_GAIN),
          fadeIn: num(c.fadeIn, 0, 0, MAX_SECONDS),
          fadeOut: num(c.fadeOut, 0, 0, MAX_SECONDS),
          mute: c.mute === true,
        }),
      );
    }
    out.push({
      id: id(t.id, used, 'a'),
      name: (typeof t.name === 'string' ? t.name.slice(0, 60).trim() : '') || `Audio ${out.length + 1}`,
      volume: num(t.volume, 0.8, 0, 1),
      pan: num(t.pan, 0, -1, 1),
      mute: t.mute === true,
      solo: t.solo === true,
      clips,
    });
  }
  return out;
}

/** Song seconds where the last clip of any track ends (0 with none). */
export function audioEnd(style: Pick<Style, 'audioTracks'>, t: SongTime): number {
  let end = 0;
  for (const track of audioTracksOf(style)) for (const c of track.clips) end = Math.max(end, clipEnd(t, c));
  return end;
}
