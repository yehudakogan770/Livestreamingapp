// The Mix page's mastering and reference tools, beyond the sound itself:
// "Master" (the mix drawn, heard out and mastered to its target, with the
// trim and drive it needs kept in the style), the measured mix's loudness
// and tonal balance, and the reference song (a file of the user's own,
// kept only on this device: never uploaded, never in a project or sync).

import { useSyncExternalStore } from 'react';
import type { MasteringFx, Style } from '../model';
import { change } from '../store/state';
import { audioStore, audioType } from '../store/audioStore';
import { decodeAudio } from '../play/audioBuffers';
import { masterBus } from '../play/masterBus';
import { drawScope, masteringOn, soundJob } from './files';
import { analyzeInWorker, fitInWorker } from '../audio/mastering/jobs';
import { masteringKey, type TonalBalance } from '../audio/mastering/mastering';
import type { LoudnessReading } from '../audio/mastering/dsp';

// ---- The measured mix ----------------------------------------------------------------------------

/** What measuring the mix found (as it is heard: mastered when mastering is on). */
export interface MixAnalysis {
  styleId: string;
  /** masteringKey (mastering on) or a fingerprint of the mix: is it still about this mix? */
  key: string;
  mastered: boolean;
  loudness: LoudnessReading;
  /** Before mastering (mastering on), else the same as `loudness`. */
  before: LoudnessReading;
  tonal: TonalBalance;
}

let mix: MixAnalysis | null = null;
const listeners = new Set<() => void>();
function emit() {
  for (const l of listeners) l();
}
function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function mixAnalysis(): MixAnalysis | null {
  return mix;
}
export function useMixAnalysis(): MixAnalysis | null {
  return useSyncExternalStore(subscribe, mixAnalysis, () => null);
}

/** The key of what is heard now: with mastering on, its settings too. */
export function mixKey(style: Style): string {
  const m = masteringOn(style);
  return (m ? 'm' : 'r') + masteringKey(style, m);
}

function setMix(a: MixAnalysis | null) {
  mix = a;
  masterBus.setMixLoudness(a ? a.loudness.integrated : null);
  emit();
}

/** Keep the measurement only while it is about the open style (a measurement of another style is let go). */
export function forgetMixOf(style: Style | null) {
  if (mix && (!style || mix.styleId !== style.id)) setMix(null);
}

/**
 * Hear the whole song out (with its audio tracks) and measure it: with
 * mastering on, master it to its target and keep the trim and drive it
 * needs in the style (what playing it uses). Shown as a sound job with
 * progress and Cancel. Resolves to what it found.
 */
export async function measureMix(style: Style): Promise<MixAnalysis> {
  const m = masteringOn(style);
  const key = mixKey(style);
  const fitKey = m ? masteringKey(style, m) : '';
  const result = await soundJob('Mix', 'Listening to the mix', {}, async (report, signal) => {
    // Drawn without the master limiter when mastering takes its place.
    const raw = await drawScope(style, { kind: 'song' }, report, signal, !m);
    const channels = [raw.getChannelData(0), raw.getChannelData(1)];
    if (!m) {
      report({ phase: 'rendering', done: 1 });
      const a = await analyzeInWorker(channels, raw.sampleRate, { signal });
      return { mastered: false, loudness: a.loudness, before: a.loudness, tonal: a.tonal, fit: null };
    }
    report({ phase: 'mastering', done: 0 });
    const fit = await fitInWorker(channels, raw.sampleRate, m, m.fit ? { drive: m.fit.drive } : undefined, {
      signal,
      onProgress: (done) => report({ phase: 'mastering', done: done * 0.95 }),
    });
    const a = await analyzeInWorker(fit.out, raw.sampleRate, { signal });
    report({ phase: 'mastering', done: 1 });
    return { mastered: true, loudness: fit.after, before: fit.before, tonal: a.tonal, fit };
  });
  if (m && result.fit) {
    const f = result.fit;
    const saved: NonNullable<MasteringFx['fit']> = {
      trim: round2(f.trim),
      drive: round2(f.drive),
      before: round2(f.before.integrated),
      after: round2(f.after.integrated),
      peak: round2(f.after.truePeak),
      range: round2(f.after.range),
      key: fitKey,
    };
    change((s) => {
      const cur = s.mixer?.master?.mastering;
      if (!cur) return s;
      return { ...s, mixer: { ...s.mixer, master: { ...s.mixer!.master, mastering: { ...cur, fit: saved } } } };
    });
  }
  const a: MixAnalysis = { styleId: style.id, key, mastered: result.mastered, loudness: result.loudness, before: result.before, tonal: result.tonal };
  setMix(a);
  return a;
}

const round2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : -120);

// ---- The reference song ---------------------------------------------------------------------------

/** Where the reference is kept on this device (the audio store; no clip names it, so it is never in a project). */
export const REFERENCE_ID = 'ref-current';

export interface Reference {
  name: string;
  duration: number;
  loudness: LoudnessReading;
  tonal: TonalBalance;
}

type RefState = { state: 'none' } | { state: 'loading'; name: string } | { state: 'ready'; ref: Reference } | { state: 'error'; message: string };

let ref: RefState = { state: 'none' };
let restored = false;
const refListeners = new Set<() => void>();
function setRef(r: RefState) {
  ref = r;
  for (const l of refListeners) l();
}
export function referenceState(): RefState {
  return ref;
}
export function useReference(): RefState {
  return useSyncExternalStore(
    (l) => {
      refListeners.add(l);
      return () => refListeners.delete(l);
    },
    referenceState,
    () => ref,
  );
}

/** The longest reference kept (bytes): a long WAV is fine, a whole album is not. */
const MAX_REFERENCE = 300 * 1024 * 1024;

async function takeBytes(name: string, bytes: Uint8Array) {
  setRef({ state: 'loading', name });
  let buffer: AudioBuffer;
  try {
    buffer = await decodeAudio(bytes);
  } catch {
    setRef({ state: 'error', message: `“${name}” could not be read as audio (WAV, MP3, OGG and FLAC files open).` });
    return false;
  }
  const channels = [buffer.getChannelData(0), buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : buffer.getChannelData(0)];
  const a = await analyzeInWorker(channels, buffer.sampleRate);
  if (!Number.isFinite(a.loudness.integrated)) {
    setRef({ state: 'error', message: `“${name}” is silent.` });
    return false;
  }
  masterBus.setReference({ buffer, loudness: a.loudness.integrated, loudest: Math.max(0, a.loudness.shortTermMaxAt - 3) });
  setRef({ state: 'ready', ref: { name, duration: buffer.duration, loudness: a.loudness, tonal: a.tonal } });
  return true;
}

/** Open a song file as the reference: read, measured and kept on this device (never uploaded). */
export async function loadReference(file: File): Promise<boolean> {
  if (file.size > MAX_REFERENCE) {
    setRef({ state: 'error', message: `“${file.name}” is too large to open here.` });
    return false;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = file.name.replace(/\.[^.]+$/, '').slice(0, 120);
  const ok = await takeBytes(name, bytes);
  if (ok) {
    try {
      await audioStore().put({ id: REFERENCE_ID, name, type: audioType(file.name, file.type), bytes, created: Date.now() });
    } catch {
      // Not kept for next time (the device is full): it still works now.
    }
  }
  return ok;
}

/** The reference kept on this device from last time, if there is one (once per session). */
export async function restoreReference(): Promise<void> {
  if (restored || ref.state !== 'none') return;
  restored = true;
  const kept = await audioStore()
    .get(REFERENCE_ID)
    .catch(() => undefined);
  if (kept && ref.state === 'none') await takeBytes(kept.name, kept.bytes);
}

/** Let the reference go (from this device too). */
export async function removeReference(): Promise<void> {
  masterBus.setReference(null);
  setRef({ state: 'none' });
  await audioStore()
    .remove(REFERENCE_ID)
    .catch(() => undefined);
}

// ---- Comparing ---------------------------------------------------------------------------------------

/** A comparison of the mix with the reference, in words: "1.2 dB more lows than the reference". */
export function tonalDifference(mixBand: number, refBand: number): { db: number; words: string } {
  const db = Math.round((mixBand - refBand) * 10) / 10;
  if (!Number.isFinite(db)) return { db: 0, words: 'Not measured' };
  if (Math.abs(db) < 0.5) return { db, words: 'About the same' };
  return { db, words: `${Math.abs(db).toFixed(1)} dB ${db > 0 ? 'more' : 'less'} than the reference` };
}
