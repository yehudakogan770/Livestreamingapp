// Recorded sounds: loads a sound's samples on first use (the manifests and the
// MP3 files of docs/producer-samples, made by producer/tools/make-samples.py),
// keeps them on the device (Cache Storage, so a sound once used plays with no
// internet), and plays a note from the nearest sample: the zone for the key,
// the layer for the velocity, pitched by playback rate, looped over the
// sustained part, faded on release.
//
// Decoded samples are AudioBuffers, which any context can play, so the same
// ones serve playing live and rendering a WAV (OfflineAudioContext).

import { clamp, type Voice } from './voice';
import { isDesktop, pageAddress, samplesFolder } from '../app/platform';
import { isUserSoundId, loadUserSound, onUserSoundsChange, userKitKeys } from './userBank';
import { shapeSamplerNote } from './sampling/shape';
import type { SamplerPlay } from '../formats/sounds/samplerDoc';
import { RECIPE_KITS_VERSION, isRecipeKit, loadRecipeKit, onRecipeKitDropped, playRecipeKit, recipeKitFiles, recipeKitKeys } from './kits/recipeKits';

// ---- The manifest (format 1, see producer/tools/make-samples.py) --------------

export interface ManifestLayer {
  vel: number;
  vlo: number;
  vhi: number;
  /** Relative to the samples folder. */
  file: string;
  master?: string;
  frames: number;
  ch: number;
  /** Loop start and end (exclusive) in frames. */
  loop?: [number, number];
}

export interface ManifestZone {
  root: number;
  lo: number;
  hi: number;
  layers: ManifestLayer[];
}

export interface ManifestSound {
  id: string;
  kind: 'decay' | 'sustain' | 'drums';
  zones: ManifestZone[];
  /** The version of the pack it came from (set when packs are merged). */
  pack?: string;
}

export interface Manifest {
  format: number;
  version: string;
  sampleRate: number;
  sounds: ManifestSound[];
}

/** Where samples come from (replaced in tests). */
export interface SampleSource {
  manifest(): Promise<Manifest>;
  /** A file of the samples folder. */
  file(path: string, version: string): Promise<ArrayBuffer>;
  decode(bytes: ArrayBuffer, ctx?: BaseAudioContext): Promise<AudioBuffer>;
}

// ---- Loaded sounds ---------------------------------------------------------------

interface Layer {
  vlo: number;
  vhi: number;
  buffer: AudioBuffer;
  /** Seconds of decoder delay before the sound (some MP3 decoders leave it in). */
  offset: number;
  /** Loop start and end in seconds of the buffer. */
  loop?: [number, number];
  /** The layer's own root key (imported sounds, whose layers can differ); else the zone's. */
  root?: number;
}

interface Zone {
  root: number;
  lo: number;
  hi: number;
  layers: Layer[];
}

interface Loaded {
  drums: boolean;
  zones: Zone[];
}

export type SampleState = 'none' | 'loading' | 'ready' | 'failed';

interface Entry {
  state: SampleState;
  promise: Promise<void>;
  sound?: Loaded;
}

const entries = new Map<string, Entry>();
// An imported sound that is deleted or changed to drums (or back) loads again next time.
onUserSoundsChange(({ removed }) => {
  for (const id of removed) entries.delete(id);
});
// The recipe kits that play their rendered keys (the others play their own pack's samples, see loadSound).
const recipePlayed = new Set<string>();
// A recipe kit dropped from memory (only the last few used are kept) renders again on its next use.
onRecipeKitDropped((id) => {
  entries.delete(id);
  recipePlayed.delete(id);
});
const buffers = new Map<string, Promise<{ buffer: AudioBuffer; offset: number }>>();
let manifestPromise: Promise<Manifest> | null = null;
let source: SampleSource | null = null;

/** Fetches at once: enough to keep the connection busy, few enough for a phone. */
const PARALLEL = 6;
let active = 0;
const waiting: (() => void)[] = [];

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= PARALLEL) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

// ---- Where the files are -----------------------------------------------------------

/**
 * The samples folder: next to the app on the website (lumoraproduction.com/producer-samples/,
 * so the samples are not a second time inside the app's build), inside the desktop app.
 */
function samplesBase(): string {
  return samplesFolder(isDesktop, pageAddress());
}

const CACHE_PREFIX = 'producer-samples-';
const MANIFEST_CACHE = 'producer-samples-manifest';

function cacheStorage(): CacheStorage | null {
  // The desktop app has every file inside it: no second copy in the WebView's storage.
  if (isDesktop) return null;
  try {
    return typeof caches !== 'undefined' ? caches : null;
  } catch {
    return null;
  }
}

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res;
}

/**
 * The sound packs: the General MIDI bank, and others made in the same format
 * (the EDM pack, the Pro pack, the Variations pack) when they are there. Their sounds are merged into one manifest.
 */
const PACKS = ['manifest.json', 'edm-manifest.json', 'pro-manifest.json', 'var-manifest.json', 'edm-kits-manifest.json'];

/** A pack's manifest: from the network when there is one (a newer pack), else the copy kept last time. */
async function loadPack(base: string, name: string, store: CacheStorage | null): Promise<{ m: Manifest; fresh: boolean } | null> {
  const url = base + name;
  try {
    const res = await fetchOk(url);
    if (store) {
      const c = await store.open(MANIFEST_CACHE).catch(() => null);
      await c?.put(url, res.clone()).catch(() => undefined);
    }
    return { m: (await res.json()) as Manifest, fresh: true };
  } catch {
    const kept = store ? await (await store.open(MANIFEST_CACHE).catch(() => null))?.match(url) : undefined;
    return kept ? { m: (await kept.json()) as Manifest, fresh: false } : null;
  }
}

async function loadManifest(base: string): Promise<Manifest> {
  const store = cacheStorage();
  const packs = (await Promise.all(PACKS.map((n) => loadPack(base, n, store)))).filter((p) => p !== null);
  const main = packs[0]?.m;
  if (!main) throw new Error('The sounds could not be loaded.');
  // A later pack's version of a sound replaces an earlier one (the EDM kits pack has new drums for the
  // EDM, Trap and Standard kits); the list keeps the first one's place.
  const byId = new Map<string, ManifestSound>();
  for (const { m } of packs) for (const snd of m.sounds) byId.set(snd.id, { ...snd, pack: m.version });
  const sounds = [...byId.values()];
  if (store && packs.every((p) => p.fresh)) void dropOldCaches(store, new Set([...packs.map((p) => p.m.version), RECIPE_KITS_VERSION]));
  return { ...main, sounds };
}

async function dropOldCaches(store: CacheStorage, versions: Set<string>) {
  try {
    for (const k of await store.keys()) if (k.startsWith(CACHE_PREFIX) && k !== MANIFEST_CACHE && !versions.has(k.slice(CACHE_PREFIX.length))) await store.delete(k);
  } catch {
    // Not allowed here (private browsing): nothing kept anyway.
  }
}

/** A sample file: kept on the device after the first time (cache first). */
async function loadFile(base: string, path: string, version: string): Promise<ArrayBuffer> {
  const url = base + path;
  const store = cacheStorage();
  const c = store ? await store.open(CACHE_PREFIX + version).catch(() => null) : null;
  const hit = await c?.match(url).catch(() => undefined);
  if (hit) return hit.arrayBuffer();
  const res = await fetchOk(url);
  if (c) await c.put(url, res.clone()).catch(() => undefined);
  return res.arrayBuffer();
}

let decoder: BaseAudioContext | null = null;

/** Decode at the files' own rate (44.1 kHz) when possible: no resampling now, less memory than 48 kHz. */
function decodeContext(ctx?: BaseAudioContext): BaseAudioContext {
  if (decoder) return decoder;
  try {
    const Offline = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
    if (Offline) decoder = new Offline(1, 1, 44100);
  } catch {
    decoder = null;
  }
  const d = decoder ?? ctx;
  if (d) return d;
  throw new Error('No way to decode sounds here.');
}

const webSource: SampleSource = {
  manifest: () => loadManifest(samplesBase()),
  file: (path, version) => loadFile(samplesBase(), path, version),
  decode: (bytes, ctx) => decodeContext(ctx).decodeAudioData(bytes),
};

/** Use another source of samples (tests); null for the website's. Forgets everything loaded. */
export function setSampleSource(s: SampleSource | null) {
  source = s;
  manifestPromise = null;
  entries.clear();
  recipePlayed.clear();
  buffers.clear();
}

function src(): SampleSource {
  return source ?? webSource;
}

function manifest(): Promise<Manifest> {
  if (!manifestPromise) {
    manifestPromise = src().manifest();
    // Try again next time when it could not be read (no internet on the first visit).
    manifestPromise.catch(() => {
      manifestPromise = null;
    });
  }
  return manifestPromise;
}

/** Where the sound starts in a decoded file: some decoders keep the MP3's encoder delay. */
function soundStart(b: AudioBuffer): number {
  const n = Math.min(b.length, Math.floor(b.sampleRate * 0.2));
  let peak = 0;
  for (let ch = 0; ch < b.numberOfChannels; ch++) {
    const d = b.getChannelData(ch);
    for (let i = 0; i < b.length; i++) {
      const a = Math.abs(d[i] ?? 0);
      if (a > peak) peak = a;
    }
  }
  if (peak <= 0) return 0;
  const th = peak * 0.003;
  for (let i = 0; i < n; i++) {
    for (let ch = 0; ch < b.numberOfChannels; ch++) {
      if (Math.abs(b.getChannelData(ch)[i] ?? 0) > th) return Math.max(0, i - Math.round(b.sampleRate * 0.001)) / b.sampleRate;
    }
  }
  return 0;
}

async function loadLayer(l: ManifestLayer, m: Manifest, version: string, ctx?: BaseAudioContext): Promise<Layer> {
  let p = buffers.get(l.file);
  if (!p) {
    p = slot(async () => {
      const buffer = await src().decode(await src().file(l.file, version), ctx);
      return { buffer, offset: soundStart(buffer) };
    });
    buffers.set(l.file, p);
    p.catch(() => buffers.delete(l.file));
  }
  const { buffer, offset } = await p;
  const layer: Layer = { vlo: l.vlo, vhi: l.vhi, buffer, offset };
  if (l.loop) layer.loop = [offset + l.loop[0] / m.sampleRate, offset + l.loop[1] / m.sampleRate];
  return layer;
}

/** The keys drum kit `id` has a sound on (from the list of samples; undefined when it can't be read or `id` isn't a kit). */
export async function kitKeys(id: string): Promise<number[] | undefined> {
  if (isUserSoundId(id)) return userKitKeys(id);
  if (isRecipeKit(id)) return recipeKitKeys();
  try {
    const s = (await manifest()).sounds.find((x) => x.id === id);
    if (!s || s.kind !== 'drums') return undefined;
    const keys = new Set<number>();
    for (const z of s.zones) for (let p = z.lo; p <= z.hi; p++) keys.add(p);
    return [...keys].sort((a, b) => a - b);
  } catch {
    return undefined;
  }
}

async function loadSound(id: string, ctx?: BaseAudioContext): Promise<Loaded> {
  // Imported sounds: from this device's own store (audio/userBank.ts), never the network.
  if (isUserSoundId(id)) return loadUserSound(id, ctx);
  // The recipe kits (kits/recipeKits.ts) render their keys from the kit pool and play them themselves. When
  // the kit file can't be read (offline before the first visit), a kit of a pack plays its own samples, and so
  // does a kit another sample source (tests) carries itself.
  const own = source !== null && (await manifest()).sounds.some((x) => x.id === id);
  if (isRecipeKit(id) && !own) {
    try {
      await loadRecipeKit(id, ctx);
      recipePlayed.add(id);
      return { drums: true, zones: [] };
    } catch (e) {
      if (!(await manifest()).sounds.some((x) => x.id === id)) throw e;
    }
  }
  const m = await manifest();
  const s = m.sounds.find((x) => x.id === id);
  if (!s) throw new Error(`no samples for ${id}`);
  const zones = await Promise.all(
    s.zones.map(async (z) => ({
      root: z.root,
      lo: z.lo,
      hi: z.hi,
      layers: await Promise.all(z.layers.map((l) => loadLayer(l, m, s.pack ?? m.version, ctx))),
    })),
  );
  return { drums: s.kind === 'drums', zones };
}

/**
 * Start loading sound `id` (once); the promise never rejects. `ctx` is only
 * needed where the browser has no OfflineAudioContext to decode with.
 */
export function requestSound(id: string, ctx?: BaseAudioContext): Promise<void> {
  const known = entries.get(id);
  if (known && known.state !== 'failed') return known.promise;
  const e: Entry = { state: 'loading', promise: Promise.resolve() };
  e.promise = loadSound(id, ctx).then(
    (sound) => {
      e.sound = sound;
      e.state = 'ready';
    },
    () => {
      e.state = 'failed';
    },
  );
  entries.set(id, e);
  return e.promise;
}

export function sampleState(id: string): SampleState {
  return entries.get(id)?.state ?? 'none';
}

function loaded(id: string): Loaded | undefined {
  return entries.get(id)?.sound;
}

// ---- Keeping every sound on the device (for playing with no internet) -------------

/** Bytes per frame and channel of the MP3 files, on average (for a size before downloading). */
const BYTES_PER_FRAME = 0.2;

export interface OfflineFiles {
  /** Files kept on this device already, and in all. */
  kept: number;
  total: number;
  /** Size of all the files and of those still to download, in bytes (estimated). */
  totalBytes: number;
  missingBytes: number;
}

interface FileRef {
  url: string;
  version: string;
  bytes: number;
}

async function allFiles(): Promise<FileRef[]> {
  const m = await manifest();
  const base = samplesBase();
  const seen = new Map<string, FileRef>();
  // The kit pool of the recipe kits (files they share with the packs are listed once).
  for (const f of await recipeKitFiles().catch(() => [])) {
    const url = base + f.path;
    if (!seen.has(url)) seen.set(url, { url, version: f.version, bytes: Math.round(f.frames * BYTES_PER_FRAME) });
  }
  for (const s of m.sounds)
    for (const z of s.zones)
      for (const l of z.layers) {
        const url = base + l.file;
        if (!seen.has(url)) seen.set(url, { url, version: s.pack ?? m.version, bytes: Math.round(l.frames * Math.max(1, l.ch) * BYTES_PER_FRAME) });
      }
  return [...seen.values()];
}

/** The files kept already, by version. */
async function keptUrls(store: CacheStorage, versions: Set<string>): Promise<Set<string>> {
  const out = new Set<string>();
  for (const v of versions) {
    const c = await store.open(CACHE_PREFIX + v).catch(() => null);
    const keys = (await c?.keys().catch(() => [])) ?? [];
    for (const r of keys) out.add(r.url);
  }
  return out;
}

async function offlinePlan(): Promise<{ files: FileRef[]; kept: Set<string>; store: CacheStorage | null }> {
  const files = await allFiles();
  const store = cacheStorage();
  const kept = store ? await keptUrls(store, new Set(files.map((f) => f.version))) : new Set<string>();
  return { files, kept, store };
}

function summary(files: FileRef[], kept: Set<string>): OfflineFiles {
  let totalBytes = 0;
  let missingBytes = 0;
  let n = 0;
  for (const f of files) {
    totalBytes += f.bytes;
    if (kept.has(f.url)) n++;
    else missingBytes += f.bytes;
  }
  return { kept: n, total: files.length, totalBytes, missingBytes };
}

/** How many of the sound files are kept on this device (throws when the list of sounds can't be read). */
export async function offlineFiles(): Promise<OfflineFiles> {
  const { files, kept } = await offlinePlan();
  return summary(files, kept);
}

/**
 * Download every sound file of every pack into the device's storage, so all
 * sounds play with no internet. `onProgress` after each file; stops early
 * when `signal` is aborted. Returns where it stands at the end (some files
 * may be missing when the connection dropped).
 */
export async function keepAllSounds(onProgress: (p: OfflineFiles) => void, signal?: AbortSignal): Promise<OfflineFiles> {
  const { files, kept, store } = await offlinePlan();
  if (!store) throw new Error('This browser does not keep files (private browsing?).');
  // Ask the browser not to clear them when space runs low.
  void navigator.storage?.persist?.().catch(() => false);
  const todo = files.filter((f) => !kept.has(f.url));
  const caches = new Map<string, Promise<Cache>>();
  const cacheFor = (v: string) => {
    let c = caches.get(v);
    if (!c) caches.set(v, (c = store.open(CACHE_PREFIX + v)));
    return c;
  };
  let failed = 0;
  let got = 0;
  onProgress(summary(files, kept));
  let next = 0;
  const worker = async () => {
    while (next < todo.length && !signal?.aborted) {
      const f = todo[next++]!;
      try {
        const res = await fetch(f.url, { signal });
        if (!res.ok) throw new Error(String(res.status));
        await (await cacheFor(f.version)).put(f.url, res);
        kept.add(f.url);
        got++;
      } catch {
        if (signal?.aborted) return;
        failed++;
        // No connection: stop instead of failing every file in turn.
        if (failed >= 8 && got === 0) return;
      }
      onProgress(summary(files, kept));
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return summary(files, kept);
}

// ---- Playing a note ----------------------------------------------------------------

function zoneFor(s: Loaded, pitch: number): Zone | undefined {
  const inside = s.zones.find((z) => pitch >= z.lo && pitch <= z.hi);
  if (inside || s.drums) return inside;
  // Outside the instrument's range: the nearest zone, stretched.
  let best: Zone | undefined;
  for (const z of s.zones) if (!best || Math.abs(z.root - pitch) < Math.abs(best.root - pitch)) best = z;
  return best;
}

function layerFor(z: Zone, v127: number): Layer | undefined {
  const inside = z.layers.find((l) => v127 >= l.vlo && v127 <= l.vhi);
  if (inside) return inside;
  let best: Layer | undefined;
  for (const l of z.layers) if (!best || Math.abs((l.vlo + l.vhi) / 2 - v127) < Math.abs((best.vlo + best.vhi) / 2 - v127)) best = l;
  return best;
}

/**
 * Add one note of sampled sound `id` to `v` (`vel` 0–1, `release` seconds).
 * False when the sound isn't loaded yet or this key has no sample (a drum key the kit lacks).
 */
export function playSample(v: Voice, id: string, pitch: number, vel: number, release: number, play?: SamplerPlay): boolean {
  if (recipePlayed.has(id)) return sampleState(id) === 'ready' && playRecipeKit(v, id, pitch, vel);
  const s = loaded(id);
  if (!s) return false;
  const z = zoneFor(s, pitch);
  if (!z) return false;
  const l = layerFor(z, clamp(Math.round(vel * 127), 1, 127));
  if (!l) return false;
  const rate = Math.pow(2, (pitch - (l.root ?? z.root)) / 12);
  const src = v.buffer(l.buffer, rate, v.t, l.offset);
  if (l.loop) {
    src.loop = true;
    src.loopStart = l.loop[0];
    src.loopEnd = l.loop[1];
  }
  const length = (l.buffer.duration - l.offset) / rate;
  // A sound made in the Sampler: its own filter and envelope (`play`).
  if (play && !s.drums) {
    shapeSamplerNote(v, src, play, vel);
    if (!l.loop) v.naturalEnd = Math.min(v.naturalEnd ?? Infinity, v.t + length);
    return true;
  }
  // A sound recorded at one strength only: soft notes are darker as well as quieter.
  let head: AudioNode = src;
  if (z.layers.length === 1 && vel < 0.8) {
    const f = v.filter('lowpass', 20000 * Math.pow(2, -(0.8 - vel) * 5), 0.5);
    src.connect(f);
    head = f;
  }
  if (s.drums) {
    head.connect(v.out);
    v.oneShotEnd = v.t + length;
    return true;
  }
  const amp = v.amp({ a: 0.002, d: 0.01, s: 1, r: Math.max(release, 0.02) });
  head.connect(amp);
  amp.connect(v.out);
  if (!l.loop) v.naturalEnd = v.t + length;
  return true;
}

/**
 * The recording sampled sound `id` plays on key `pitch` at a strong velocity (for the
 * granular engine's sources), with the key it was recorded at. Undefined until loaded.
 */
export function sampleNote(id: string, pitch = 60): { buffer: AudioBuffer; offset: number; root: number } | undefined {
  const s = loaded(id);
  if (!s) return undefined;
  const z = zoneFor(s, pitch);
  if (!z) return undefined;
  const l = layerFor(z, 100);
  if (!l) return undefined;
  return { buffer: l.buffer, offset: l.offset, root: l.root ?? z.root };
}
