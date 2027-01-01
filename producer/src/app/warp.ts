// Warping an audio clip: its own beat grid (a tempo and warp markers) says
// on which of its beats each moment of the audio falls; warped, those beats
// play on the song's beats, so the clip follows the song's tempo and every
// tempo change. Transpose moves its pitch without changing its length.
// Everything here is pure; app/audioTracks.ts places clips with it, and
// play/warpBuffers.ts makes the stretched audio.

import type { AudioClip, ClipWarp, WarpMarker, WarpMode } from '../model';
import { isTuned } from './tune';
import { isPitchEdited } from './pitchEdit';

export const WARP_MODES: readonly WarpMode[] = ['beats', 'tones', 'complex'];

export const WARP_MODE_NAMES: Record<WarpMode, string> = { beats: 'Beats', tones: 'Tones', complex: 'Complex' };

export const WARP_MODE_HINTS: Record<WarpMode, string> = {
  beats: 'Drums and drum loops: every hit kept exactly as recorded',
  tones: 'Held sounds: bass, pads, chords, vocals',
  complex: 'Full mixes and anything with both hits and held sounds',
};

/** The audio tempo range a clip may be given (BPM). */
export const MIN_CLIP_BPM = 30;
export const MAX_CLIP_BPM = 300;
/** Most warp markers a clip may have. */
export const MAX_MARKERS = 4000;
/** Largest transpose either way (semitones). */
export const MAX_PITCH = 24;
/** Closest two markers may be: in the audio (seconds) and on the beats. */
export const MARKER_GAP = 0.01;
export const MARKER_BEAT_GAP = 1 / 32;

/** Whether the clip follows the song's tempo. */
export function isWarped(clip: Pick<AudioClip, 'warp'>): clip is { warp: ClipWarp } {
  const w = clip.warp;
  return !!w && w.on && w.bpm > 0 && w.markers.length > 0;
}

/** Transpose in semitones (0 when not set). */
export function clipPitch(clip: Pick<AudioClip, 'pitch'>): number {
  return clip.pitch && Number.isFinite(clip.pitch) ? clip.pitch : 0;
}

export function clipMode(clip: Pick<AudioClip, 'stretch'>): WarpMode {
  return clip.stretch ?? 'complex';
}

/** Whether the clip is heard through the stretcher (warped or transposed) or the tuner (app/tune.ts). */
export function needsRender(clip: Pick<AudioClip, 'warp' | 'pitch' | 'tune' | 'pitchEdit' | 'audio'>): boolean {
  return isWarped(clip) || Math.abs(clipPitch(clip)) > 1e-4 || isTuned(clip) || isPitchEdited(clip);
}

/** Beats a second before the first marker (`end` false) or after the last: the tempo between the two markers there, or the clip's tempo with one. */
function edgeRate(w: ClipWarp, end: boolean): number {
  const m = w.markers;
  if (m.length < 2) return w.bpm / 60;
  const [p, q] = end ? [m[m.length - 2]!, m[m.length - 1]!] : [m[0]!, m[1]!];
  return (q.beat - p.beat) / (q.at - p.at);
}

/** The clip's beat at second `a` of its audio (past the markers, the tempo next to them goes on). */
export function audioBeat(w: ClipWarp, a: number): number {
  const m = w.markers;
  const first = m[0]!;
  if (m.length === 1 || a <= first.at) return first.beat + (a - first.at) * edgeRate(w, false);
  const last = m[m.length - 1]!;
  if (a >= last.at) return last.beat + (a - last.at) * edgeRate(w, true);
  let lo = 0;
  let hi = m.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (m[mid]!.at <= a) lo = mid;
    else hi = mid;
  }
  const p = m[lo]!;
  const q = m[hi]!;
  return p.beat + ((a - p.at) * (q.beat - p.beat)) / (q.at - p.at);
}

/** The second of the audio on the clip's beat `b` (audioBeat the other way). */
export function beatAudio(w: ClipWarp, b: number): number {
  const m = w.markers;
  const first = m[0]!;
  if (m.length === 1 || b <= first.beat) return first.at + (b - first.beat) / edgeRate(w, false);
  const last = m[m.length - 1]!;
  if (b >= last.beat) return last.at + (b - last.beat) / edgeRate(w, true);
  let lo = 0;
  let hi = m.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (m[mid]!.beat <= b) lo = mid;
    else hi = mid;
  }
  const p = m[lo]!;
  const q = m[hi]!;
  return p.at + ((b - p.beat) * (q.at - p.at)) / (q.beat - p.beat);
}

/** The audio's tempo between markers `i` and `i + 1` (the clip's tempo past the last). */
export function localTempo(w: ClipWarp, i: number): number {
  const p = w.markers[i];
  const q = w.markers[i + 1];
  if (!p || !q) return w.bpm;
  return ((q.beat - p.beat) / (q.at - p.at)) * 60;
}

function clampBpm(bpm: number): number {
  return Math.max(MIN_CLIP_BPM, Math.min(MAX_CLIP_BPM, Math.round(bpm * 100) / 100));
}

/** A warp from a tempo reading (audio/stretch/tempo.ts). */
export function warpFromReading(r: { bpm: number; markers: readonly WarpMarker[] }): ClipWarp {
  return tidyWarp({ on: true, bpm: clampBpm(r.bpm), markers: r.markers.map((m) => ({ at: m.at, beat: m.beat })) });
}

/** A steady warp: `bpm`, its downbeat at `downbeat` seconds. */
export function steadyWarp(bpm: number, downbeat = 0): ClipWarp {
  return { on: true, bpm: clampBpm(bpm), markers: [{ at: Math.max(0, downbeat), beat: 0 }] };
}

/**
 * The clip's tempo typed in: a steady grid at `bpm` from its first marker
 * (the other markers, which said where the playing drifted, are let go).
 */
export function setWarpTempo(w: ClipWarp, bpm: number): ClipWarp {
  if (!(bpm > 0)) return w;
  const first = w.markers[0]!;
  return { ...w, bpm: clampBpm(bpm), markers: [{ at: first.at, beat: first.beat }] };
}

/** The clip's tempo doubled (`k` 2) or halved (0.5): every marker's beat counted that much from the first (a reading off by an octave). */
export function scaleWarp(w: ClipWarp, k: number): ClipWarp {
  if (!(k > 0)) return w;
  const b0 = w.markers[0]!.beat;
  const bpm = clampBpm(w.bpm * k);
  if (bpm !== Math.round(w.bpm * k * 100) / 100) return w;
  return { ...w, bpm, markers: w.markers.map((m) => ({ at: m.at, beat: b0 + (m.beat - b0) * k })) };
}

/** Marker `i` moved to beat `beat` (kept between its neighbors). */
export function moveWarpMarker(w: ClipWarp, i: number, beat: number): ClipWarp {
  const m = w.markers;
  if (i < 0 || i >= m.length || !Number.isFinite(beat)) return w;
  const lo = i > 0 ? m[i - 1]!.beat + MARKER_BEAT_GAP : -Infinity;
  const hi = i < m.length - 1 ? m[i + 1]!.beat - MARKER_BEAT_GAP : Infinity;
  if (hi < lo) return w;
  const markers = m.slice();
  markers[i] = { at: m[i]!.at, beat: Math.max(lo, Math.min(hi, beat)) };
  return { ...w, markers };
}

/** A marker added at second `at` of the audio, on the beat it falls on now (nothing moves until it is dragged). Null where one is too close. */
export function addWarpMarker(w: ClipWarp, at: number): ClipWarp | null {
  if (!Number.isFinite(at) || at < 0 || w.markers.length >= MAX_MARKERS) return null;
  if (w.markers.some((m) => Math.abs(m.at - at) < MARKER_GAP)) return null;
  const beat = audioBeat(w, at);
  const markers = [...w.markers, { at, beat }].sort((a, b) => a.at - b.at);
  return { ...w, markers };
}

/** Marker `i` taken away (the last one stays: it pins the grid). */
export function removeWarpMarker(w: ClipWarp, i: number): ClipWarp {
  if (w.markers.length <= 1 || i < 0 || i >= w.markers.length) return w;
  return { ...w, markers: w.markers.filter((_, k) => k !== i) };
}

/** Markers kept in order, both times rising, at most MAX_MARKERS. */
function tidyWarp(w: ClipWarp): ClipWarp {
  const out: WarpMarker[] = [];
  for (const m of [...w.markers].sort((a, b) => a.at - b.at)) {
    const last = out[out.length - 1];
    if (last && (m.at - last.at < MARKER_GAP || m.beat - last.beat < MARKER_BEAT_GAP)) continue;
    out.push(m);
    if (out.length >= MAX_MARKERS) break;
  }
  if (!out.length) out.push({ at: 0, beat: 0 });
  return { ...w, markers: out };
}

/** Transpose kept to whole cents within ±MAX_PITCH. */
export function clampPitch(semitones: number): number {
  if (!Number.isFinite(semitones)) return 0;
  return Math.max(-MAX_PITCH, Math.min(MAX_PITCH, Math.round(semitones * 100) / 100));
}

/** Transpose as words: "+3 st", "−1 st 25 ct", "+15 ct". */
export function pitchLabel(semitones: number): string {
  const p = clampPitch(semitones);
  if (!p) return '0 st';
  const sign = p < 0 ? '−' : '+';
  const cents = Math.round(Math.abs(p) * 100);
  const st = Math.floor(cents / 100);
  const ct = cents % 100;
  if (!st) return `${sign}${ct} ct`;
  return ct ? `${sign}${st} st ${ct} ct` : `${sign}${st} st`;
}

/** Semitones and cents (cents with the semitones' sign; −1 st 25 ct is −1.25). */
export function splitPitch(semitones: number): { st: number; ct: number } {
  const p = clampPitch(semitones);
  const cents = Math.round(p * 100);
  const st = Math.trunc(cents / 100);
  return { st, ct: cents - st * 100 };
}

// ---- Reading a stored clip ---------------------------------------------------------------

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** A clip's warp from anything stored (undefined when broken). */
export function repairWarp(x: unknown): ClipWarp | undefined {
  if (!isObject(x)) return undefined;
  const bpm = typeof x.bpm === 'number' && Number.isFinite(x.bpm) ? clampBpm(x.bpm) : NaN;
  if (!Number.isFinite(bpm)) return undefined;
  const markers: WarpMarker[] = [];
  for (const m of Array.isArray(x.markers) ? x.markers.slice(0, MAX_MARKERS * 2) : []) {
    if (!isObject(m)) continue;
    const at = m.at;
    const beat = m.beat;
    if (typeof at !== 'number' || typeof beat !== 'number' || !Number.isFinite(at) || !Number.isFinite(beat) || at < 0 || at > 6 * 3600) continue;
    markers.push({ at, beat: Math.max(-1e6, Math.min(1e6, beat)) });
  }
  if (!markers.length) return undefined;
  return tidyWarp({ on: x.on === true, bpm, markers });
}

export function repairMode(x: unknown): WarpMode | undefined {
  return typeof x === 'string' && (WARP_MODES as readonly string[]).includes(x) ? (x as WarpMode) : undefined;
}
