// The audio tracks' audio, decoded and ready to play: each piece is read
// from the device's audio store (store/audioStore.ts) and decoded once, then
// kept in memory, with its waveform's peaks for drawing the clips.

import { useSyncExternalStore } from 'react';
import { audioStore } from '../store/audioStore';

/** Peaks a second kept for drawing a waveform. */
export const PEAKS_PER_SECOND = 200;
/** The rate audio is decoded at (the exports' rate; playing resamples it). */
const DECODE_RATE = 48000;

export type AudioState = 'loading' | 'ready' | 'missing' | 'error';

export interface LoadedAudio {
  buffer: AudioBuffer;
  /** The loudest sample of each 1/PEAKS_PER_SECOND of a second (0–1). */
  peaks: Float32Array;
}

const loaded = new Map<string, LoadedAudio>();
const states = new Map<string, AudioState>();
const pending = new Map<string, Promise<LoadedAudio | null>>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version++;
  for (const l of listeners) l();
}

/** The loudest sample of each stretch of `buffer`, all channels together. */
export function peaksOf(buffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>, perSecond = PEAKS_PER_SECOND): Float32Array {
  const step = Math.max(1, Math.round(buffer.sampleRate / perSecond));
  const out = new Float32Array(Math.ceil(buffer.length / step));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0, p = 0; i < d.length; i += step, p++) {
      let m = out[p]!;
      const end = Math.min(d.length, i + step);
      for (let j = i; j < end; j++) {
        const v = d[j]! < 0 ? -d[j]! : d[j]!;
        if (v > m) m = v;
      }
      out[p] = Math.min(1, m);
    }
  }
  return out;
}

let decoder: BaseAudioContext | null = null;
function decodeContext(): BaseAudioContext {
  return (decoder ??= new OfflineAudioContext(1, 1, DECODE_RATE));
}

/** Decode the bytes of a sound file (WAV, MP3, OGG, FLAC … whatever the browser reads). */
export async function decodeAudio(bytes: Uint8Array): Promise<AudioBuffer> {
  const copy = bytes.slice().buffer;
  return decodeContext().decodeAudioData(copy);
}

/**
 * Makes audio that is not on this device when it can (the audio library renders its loops and
 * one-shots again: library/audio/audioRender.ts). Returns the file's bytes, already kept in the
 * audio store, or null for audio it does not know.
 */
export type AudioMaker = (id: string) => Promise<Uint8Array | null>;
let maker: AudioMaker | null = null;

export function setAudioMaker(m: AudioMaker | null) {
  maker = m;
}

/** Keep audio decoded elsewhere (a take just recorded, a file just imported): no need to read it back. */
export function keepLoaded(id: string, buffer: AudioBuffer) {
  loaded.set(id, { buffer, peaks: peaksOf(buffer) });
  states.set(id, 'ready');
  emit();
}

/** The audio with `id`, decoded (null when it isn't on this device or can't be read). Loads it the first time. */
export function loadAudio(id: string): Promise<LoadedAudio | null> {
  const have = loaded.get(id);
  if (have) return Promise.resolve(have);
  let p = pending.get(id);
  if (p) return p;
  states.set(id, 'loading');
  p = (async () => {
    try {
      const stored = await audioStore().get(id);
      const bytes = stored?.bytes ?? (maker ? await maker(id) : null);
      if (!bytes) {
        states.set(id, 'missing');
        return null;
      }
      const buffer = await decodeAudio(bytes);
      const a = { buffer, peaks: peaksOf(buffer) };
      loaded.set(id, a);
      states.set(id, 'ready');
      return a;
    } catch {
      states.set(id, 'error');
      return null;
    } finally {
      pending.delete(id);
      emit();
    }
  })();
  pending.set(id, p);
  emit();
  return p;
}

/** The audio with `id` if it is loaded now. */
export function loadedAudio(id: string): LoadedAudio | undefined {
  return loaded.get(id);
}

export function audioState(id: string): AudioState | undefined {
  return states.get(id);
}

/** Let a piece go again (after its file failed, to try once more). */
export function forgetAudio(id: string) {
  loaded.delete(id);
  states.delete(id);
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Re-render when any audio has loaded (or failed to). */
export function useAudioVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}
