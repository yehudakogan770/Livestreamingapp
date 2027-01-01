// The sounds the granular engine plays grains of, by id:
//
//   y-<preset>               a synth preset of the library, one note (middle C) held 3 seconds
//   y-<preset>@60.64.67      the preset playing a chord (keys), held
//   y-<preset>~60.63.67.70   the preset playing a phrase (keys one after another)
//   s-<sound>                a recorded sound of the bank (its middle C sample)
//   au-<uuid>                audio of this device: a song's clip, a recording, a stem or a file
//                            (store/audioStore.ts; a project file carries it along)
//
// Synth presets are drawn here by the plain TypeScript renderer (render.ts),
// so they are there at once, offline, in the tests too. Recorded sounds and
// audio load once (asynchronously) and are kept in memory as plain samples,
// which any audio context, the tests and the renderer can read.

import { renderNote } from './render';
import { synthPreset } from './presets';
import type { GrainSourceData } from './grainDsp';

export interface GrainSource extends GrainSourceData {
  /** The key the sound plays at when it is not pitched (its recorded or played key). */
  root: number;
  /** Seconds. */
  seconds: number;
  /** The loudest sample of each of PEAKS stretches (for drawing). */
  peaks: Float32Array;
}

/** Longest part of a sound kept for grains (seconds). */
export const MAX_SOURCE_SECONDS = 20;
const PEAKS = 240;
const RATE = 44100;

const sources = new Map<string, GrainSource>();
const pending = new Map<string, Promise<GrainSource | null>>();
const failed = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  for (const f of listeners) f();
}

/** Told when a source has loaded (or failed to). */
export function onGrainSources(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function peaksOfChannels(ch: Float32Array[], n = PEAKS): Float32Array {
  const out = new Float32Array(n);
  const len = ch[0]?.length ?? 0;
  if (!len) return out;
  for (let p = 0; p < n; p++) {
    const a = Math.floor((p * len) / n);
    const b = Math.max(a + 1, Math.floor(((p + 1) * len) / n));
    let m = 0;
    for (const c of ch)
      for (let i = a; i < b; i += 4) {
        const v = Math.abs(c[i] ?? 0);
        if (v > m) m = v;
      }
    out[p] = Math.min(1, m);
  }
  return out;
}

/** Keep a source made from samples (cut to MAX_SOURCE_SECONDS; quiet ends trimmed). */
export function makeSource(ch: Float32Array[], rate: number, root: number): GrainSource {
  let end = ch[0]!.length;
  // Trim the silent tail (a grain landing there would play nothing).
  const floor = 0.0005;
  while (end > 1 && ch.every((c) => Math.abs(c[end - 1]!) < floor)) end--;
  end = Math.min(end, Math.round(MAX_SOURCE_SECONDS * rate));
  const kept = ch.slice(0, 2).map((c) => c.slice(0, Math.max(16, end)));
  // Two identical channels are kept as one.
  if (kept.length === 2 && kept[0]!.every((v, i) => v === kept[1]![i])) kept.pop();
  return { ch: kept, rate, root, seconds: kept[0]!.length / rate, peaks: peaksOfChannels(kept) };
}

/** What a y- source id asks for: the preset, the keys, and whether they are a chord or a phrase. */
export function parseSynthSource(id: string): { preset: string; keys: number[]; phrase: boolean } | null {
  const m = /^(y-[a-z0-9-]+)(?:([@~])(\d{2,3}(?:\.\d{2,3}){0,7}))?$/.exec(id);
  if (!m) return null;
  const keys = m[3] ? m[3].split('.').map(Number) : [60];
  if (keys.some((k) => k < 12 || k > 120)) return null;
  return { preset: m[1]!, keys, phrase: m[2] === '~' };
}

/** Seconds each note of a phrase lasts. */
const STEP = 0.45;

function renderSynthSource(id: string): GrainSource | null {
  const s = parseSynthSource(id);
  const preset = s && synthPreset(s.preset);
  if (!s || !preset) return null;
  const patch = preset.patch;
  const tail = Math.min(1.5, Math.max(0.1, patch.amp.r * 1.5));
  const hold = s.phrase ? STEP * 0.92 : 3;
  const total = s.phrase ? STEP * s.keys.length + tail : hold + tail;
  const n = Math.round(total * RATE);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  s.keys.forEach((k, i) => {
    const r = renderNote(patch, k, 0.85, { sampleRate: RATE, seconds: hold + tail, hold });
    const at = s.phrase ? Math.round(i * STEP * RATE) : 0;
    const g = s.phrase ? 1 : 1 / Math.sqrt(s.keys.length);
    for (let j = 0; j < r.left.length && at + j < n; j++) {
      L[at + j] = L[at + j]! + r.left[j]! * g;
      R[at + j] = R[at + j]! + r.right[j]! * g;
    }
  });
  // Brought to a steady level (peak at 0.7): the engine's own level then sets the note's loudness.
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]!), Math.abs(R[i]!));
  if (peak > 0) {
    const g = 0.7 / peak;
    for (let i = 0; i < n; i++) {
      L[i] = L[i]! * g;
      R[i] = R[i]! * g;
    }
  }
  return makeSource([L, R], RATE, s.keys[0]!);
}

/** Outside sources (recorded sounds and the device's audio), set by the app; none in the tests unless given. */
export interface SourceLoader {
  sampled?: (id: string) => Promise<{ buffer: AudioBuffer; offset: number; root: number } | null | undefined>;
  audio?: (id: string) => Promise<AudioBuffer | null>;
}
let loader: SourceLoader = {};
export function setSourceLoader(l: SourceLoader) {
  loader = l;
}

function fromBuffer(b: AudioBuffer, offset: number, root: number): GrainSource {
  const from = Math.max(0, Math.round(offset * b.sampleRate));
  const ch: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, b.numberOfChannels); c++) ch.push(b.getChannelData(c).slice(from));
  return makeSource(ch, b.sampleRate, root);
}

/** The source `id` when it is ready now (a synth preset is drawn now, the first time). */
export function grainSource(id: string): GrainSource | undefined {
  const have = sources.get(id);
  if (have) return have;
  if (id.startsWith('y-') && !failed.has(id)) {
    const s = renderSynthSource(id);
    if (s) sources.set(id, s);
    else failed.add(id);
    return s ?? undefined;
  }
  return undefined;
}

/** Load source `id` (once; null when it can't be had: unknown, or not on this device). */
export function loadGrainSource(id: string): Promise<GrainSource | null> {
  const now = grainSource(id);
  if (now) return Promise.resolve(now);
  if (id.startsWith('y-') || !id) return Promise.resolve(null);
  let p = pending.get(id);
  if (p) return p;
  p = (async () => {
    try {
      let s: GrainSource | null = null;
      if (id.startsWith('s-') && loader.sampled) {
        const n = await loader.sampled(id);
        if (n) s = fromBuffer(n.buffer, n.offset, n.root);
      } else if (id.startsWith('au-') && loader.audio) {
        const b = await loader.audio(id);
        if (b) s = fromBuffer(b, 0, 60);
      }
      if (s) sources.set(id, s);
      else failed.add(id);
      return s;
    } catch {
      failed.add(id);
      return null;
    } finally {
      pending.delete(id);
      emit();
    }
  })();
  pending.set(id, p);
  return p;
}

/** 'ready', 'loading', 'missing' (not on this device or unknown), or 'none' (not asked for yet). */
export function grainSourceState(id: string): 'ready' | 'loading' | 'missing' | 'none' {
  if (sources.has(id)) return 'ready';
  if (pending.has(id)) return 'loading';
  if (failed.has(id)) return 'missing';
  return 'none';
}

/** Keep a source decoded elsewhere (a file just loaded). */
export function keepGrainSource(id: string, b: AudioBuffer) {
  sources.set(id, fromBuffer(b, 0, 60));
  failed.delete(id);
  emit();
}

/** Keep a source from samples (a recording just made). */
export function keepGrainSamples(id: string, ch: Float32Array[], rate: number) {
  sources.set(id, makeSource(ch, rate, 60));
  failed.delete(id);
  emit();
}

/** Forget every source (tests). */
export function clearGrainSources() {
  sources.clear();
  pending.clear();
  failed.clear();
}
