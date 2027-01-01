// Warped, transposed, pitch-edited and tuned clips' stretched audio: made on
// a thread of its own (the note edits first, then audio/tune when Tune is
// on, then audio/stretch) from the clip's whole audio, kept in memory by
// what it was made from (ClipRender.key), so moving a clip or playing it
// again reuses it.
// The least recently used ones are let go when they take too much memory.

import { useSyncExternalStore } from 'react';
import { renderTimeline, type ClipPlay, type ClipRender } from '../app/audioTracks';
import { stretchInWorker } from '../audio/stretch/jobs';
import { tuneInWorker } from '../audio/tune/jobs';
import { pitchEditInWorker } from '../audio/tune/editJobs';
import { loadAudio, loadedAudio } from './audioBuffers';

/** Bytes of stretched audio kept (about 25 minutes of stereo at 48 kHz). */
const LIMIT = 600 * 1024 * 1024;

export type RenderState = 'rendering' | 'ready' | 'error';

interface Entry {
  state: RenderState;
  buffer?: AudioBuffer;
  /** 0–1 while rendering. */
  progress: number;
  promise: Promise<AudioBuffer | null>;
  abort: AbortController;
  used: number;
}

const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
let version = 0;
let clock = 0;
/** Keys the song's clips use now (never let go, never stopped). */
let wanted = new Set<string>();
/** Keys an open editor plays (Edit pitch), kept as the song's are. */
const pinned = new Map<string, number>();
const kept = (k: string) => wanted.has(k) || pinned.has(k);

function emit() {
  version++;
  for (const l of listeners) l();
}

function bytes(b: AudioBuffer): number {
  return b.length * b.numberOfChannels * 4;
}

/** Let go of the least recently used stretched audio the song no longer uses, while over the limit. */
function trim() {
  let total = 0;
  for (const e of cache.values()) if (e.buffer) total += bytes(e.buffer);
  if (total <= LIMIT) return;
  const old = [...cache.entries()].filter(([k, e]) => e.buffer && !kept(k)).sort((a, b) => a[1].used - b[1].used);
  for (const [k, e] of old) {
    if (total <= LIMIT) break;
    total -= bytes(e.buffer!);
    cache.delete(k);
  }
}

/** The stretched audio for `r` if it is made. */
export function renderedAudio(key: string): AudioBuffer | undefined {
  const e = cache.get(key);
  if (e?.buffer) e.used = ++clock;
  return e?.buffer;
}

export function renderState(key: string): { state: RenderState; progress: number } | undefined {
  const e = cache.get(key);
  return e && { state: e.state, progress: e.progress };
}

/** Make the stretched audio for `r` (once; null when its audio isn't on this device or can't be stretched). */
export function loadRendered(r: ClipRender): Promise<AudioBuffer | null> {
  const have = cache.get(r.key);
  if (have && have.state !== 'error') {
    have.used = ++clock;
    return have.promise;
  }
  const abort = new AbortController();
  const entry: Entry = { state: 'rendering', progress: 0, abort, used: ++clock, promise: Promise.resolve(null) };
  entry.promise = (async () => {
    try {
      const src = await loadAudio(r.audio);
      if (!src) throw new Error('missing');
      const b = src.buffer;
      const { points, length } = renderTimeline(r, b.duration);
      let channels: Float32Array[] = Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, c) => b.getChannelData(c));
      let shown = 0;
      // Its notes moved first, then tuned (each its own share of the progress), then stretched when warped or transposed.
      const stretching = !!r.warp || Math.abs(r.pitch) > 1e-4;
      const steps = (r.edit ? 1 : 0) + (r.tune ? 1 : 0) + (stretching ? 1.5 : 0);
      const editShare = r.edit ? 1 / steps : 0;
      const tuneShare = editShare + (r.tune ? 1 / steps : 0);
      const progress = (d: number) => {
        entry.progress = d;
        if (d - shown > 0.04 || d === 1) {
          shown = d;
          emit();
        }
      };
      if (r.edit)
        channels = await pitchEditInWorker({ ...r.edit, channels, rate: b.sampleRate }, { signal: abort.signal, onProgress: (d) => progress(d * editShare) });
      if (r.tune)
        channels = await tuneInWorker(
          { ...r.tune, channels, rate: b.sampleRate },
          { signal: abort.signal, onProgress: (d) => progress(editShare + d * (tuneShare - editShare)) },
        );
      const out = !stretching
        ? channels
        : await stretchInWorker(
            { channels, rate: b.sampleRate, points, length: Math.max(1 / b.sampleRate, length), pitch: r.pitch, mode: r.mode },
            { signal: abort.signal, onProgress: (d) => progress(tuneShare + d * (1 - tuneShare)) },
          );
      const buffer = new AudioBuffer({ numberOfChannels: out.length, length: Math.max(1, out[0]!.length), sampleRate: b.sampleRate });
      out.forEach((c, i) => buffer.getChannelData(i).set(c.subarray(0, buffer.length)));
      entry.buffer = buffer;
      entry.state = 'ready';
      entry.progress = 1;
      trim();
      return buffer;
    } catch {
      entry.state = 'error';
      if (cache.get(r.key) === entry && abort.signal.aborted) cache.delete(r.key);
      return null;
    } finally {
      emit();
    }
  })();
  cache.set(r.key, entry);
  emit();
  return entry.promise;
}

/**
 * The stretched audio the song's clips use now: any other still being made
 * is stopped (a marker dragged again before the last one was done).
 */
export function keepRenders(keys: Iterable<string>) {
  wanted = new Set(keys);
  for (const [k, e] of cache) {
    if (e.state === 'rendering' && !kept(k)) {
      e.abort.abort();
      cache.delete(k);
    }
  }
}

/** Keep `key`'s audio (made or being made) while an editor plays it; the returned function lets it go. */
export function pinRender(key: string): () => void {
  pinned.set(key, (pinned.get(key) ?? 0) + 1);
  return () => {
    const n = (pinned.get(key) ?? 1) - 1;
    if (n > 0) pinned.set(key, n);
    else pinned.delete(key);
  };
}

/** The audio a clip plays from, if it is ready now (its own, or its stretched audio). */
export function clipBuffer(p: Pick<ClipPlay, 'audio' | 'render'>): AudioBuffer | undefined {
  return p.render ? renderedAudio(p.render.key) : loadedAudio(p.audio)?.buffer;
}

/** The audio a clip plays from, loaded or made first. */
export async function loadClipBuffer(p: Pick<ClipPlay, 'audio' | 'render'>): Promise<AudioBuffer | null> {
  if (p.render) return loadRendered(p.render);
  return (await loadAudio(p.audio))?.buffer ?? null;
}

/** Forget every stretched audio (tests). */
export function forgetRenders() {
  for (const e of cache.values()) e.abort.abort();
  cache.clear();
  wanted = new Set();
  pinned.clear();
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Re-render when stretched audio is made (or its progress moves). */
export function useRenderVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
}
