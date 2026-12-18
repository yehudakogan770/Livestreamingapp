// Layered drum keys: up to two more sounds on one drum key (two kicks for
// weight, a clap on the snare), each with its own level, tuning and delay.
// The key's own sound (its kit's, or its KeySound) stays the main layer, with
// its Drum Setup (level, pan, pitch, filter...); the extra layers play
// through the same Drum Setup, then their own level, tuning and delay.
//
// Only Lumora plays the layers (playing, recording, WAV, MP3 and stems). A
// style saved for the keyboard plays each key's main sound.

import type { KeyLayer, Style, Track } from '../model';
import { soundAt } from '../model';
import type { NoteExtra, NoteHandle, SoundEngine } from '../audio/types';
import { keyTone } from '../audio/drumParams';

/** Most layers added to one key (three sounds with the main one). */
export const MAX_LAYERS = 2;
/** The tuning range (semitones each way) and the longest delay (ms). */
export const LAYER_TUNE = 24;
export const LAYER_DELAY = 100;

const clamp = (x: number, lo: number, hi: number, d: number) => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);

/** A layer with its values in range (tuning in tenths of a semitone, delay in whole ms). */
export function cleanLayer(l: KeyLayer): KeyLayer {
  return {
    voice: l.voice,
    pitch: Math.round(clamp(l.pitch, 0, 127, 36)),
    level: Math.round(clamp(l.level, 0, 1, 1) * 100) / 100,
    tune: Math.round(clamp(l.tune, -LAYER_TUNE, LAYER_TUNE, 0) * 10) / 10,
    delay: Math.round(clamp(l.delay, 0, LAYER_DELAY, 0)),
  };
}

/** The layers added to key `pitch` of `track` (none on a part that isn't drums). */
export function layersOf(track: Pick<Track, 'follow' | 'keyLayers'>, pitch: number): KeyLayer[] {
  if (track.follow !== 'fixed') return [];
  return (track.keyLayers?.[pitch] ?? []).slice(0, MAX_LAYERS);
}

/** True when `track` has a layered key. */
export function hasLayers(track: Pick<Track, 'follow' | 'keyLayers'>): boolean {
  return track.follow === 'fixed' && Object.values(track.keyLayers ?? {}).some((l) => l.length > 0);
}

/** The keyLayers of `track` with key `pitch`'s layers set to `layers` (none: the key plain again). */
export function withLayers(track: Pick<Track, 'keyLayers'>, pitch: number, layers: readonly KeyLayer[]): Record<number, KeyLayer[]> | undefined {
  const map: Record<number, KeyLayer[]> = { ...(track.keyLayers ?? {}) };
  const list = layers.slice(0, MAX_LAYERS).map(cleanLayer);
  if (list.length) map[pitch] = list;
  else delete map[pitch];
  return Object.keys(map).length ? map : undefined;
}

/** One sound a key plays: which, how loud (times the hit's), how far tuned (cents) and how late (s). */
export interface KeyHit {
  voice: string;
  pitch: number;
  gain: number;
  cents: number;
  delay: number;
  layer: boolean;
}

/** Every sound key `pitch` of `track` plays: its main sound first, then its layers. */
export function keyHits(track: Pick<Track, 'voice' | 'keySounds' | 'follow' | 'keyLayers'>, pitch: number): KeyHit[] {
  const main = soundAt(track, pitch);
  const out: KeyHit[] = [{ voice: main.voice, pitch: main.pitch, gain: 1, cents: 0, delay: 0, layer: false }];
  for (const l of layersOf(track, pitch)) {
    const c = cleanLayer(l);
    if (c.level <= 0) continue;
    out.push({ voice: c.voice, pitch: c.pitch, gain: c.level, cents: c.tune * 100, delay: c.delay / 1000, layer: true });
  }
  return out;
}

/**
 * Play key `pitch` of `track` on `engine` at `when`: its sound and its
 * layers, each through the key's Drum Setup. With `duration` the notes stop
 * by themselves; the handle stops them all (each layer as late as it began).
 */
export function playKey(engine: SoundEngine, track: Track, pitch: number, velocity: number, when: number, duration?: number, extra?: NoteExtra): NoteHandle {
  const tone = keyTone(track, pitch);
  const hits = keyHits(track, pitch);
  if (hits.length === 1 && !extra) {
    const h = hits[0]!;
    if (duration === undefined) return engine.noteOn(track.id, h.voice, h.pitch, velocity, when, tone);
    engine.play(track.id, h.voice, h.pitch, velocity, when, duration, tone);
    return { stop() {} };
  }
  const handles = hits.map((h) => {
    const x: NoteExtra = { ...extra, ...(h.layer ? { gain: h.gain * (extra?.gain ?? 1), cents: h.cents + (extra?.cents ?? 0), layer: true } : {}) };
    const at = when + h.delay;
    const handle = engine.noteOn(track.id, h.voice, h.pitch, velocity, at, tone, x);
    if (duration !== undefined) handle.stop(at + Math.max(0.005, duration));
    return { handle, delay: h.delay };
  });
  return {
    stop(at: number) {
      for (const { handle, delay } of handles) handle.stop(at + delay);
    },
  };
}

/** True when some drum key of `style` is layered (a style saved for the keyboard plays only the main sounds). */
export function styleHasLayers(style: Pick<Style, 'tracks'>): boolean {
  return style.tracks.some(hasLayers);
}
