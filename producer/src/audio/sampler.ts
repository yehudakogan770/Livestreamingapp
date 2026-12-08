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
  decode(bytes: ArrayBuffer, ctx: BaseAudioContext): Promise<AudioBuffer>;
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
  const desktop = !!import.meta.env?.VITE_PRODUCER_DESKTOP;
  const here = typeof document !== 'undefined' ? document.baseURI : typeof location !== 'undefined' ? location.href : 'http://localhost/';
  return new URL(desktop ? './producer-samples/' : '../producer-samples/', here).href;
}

const CACHE_PREFIX = 'producer-samples-';
const MANIFEST_CACHE = 'producer-samples-manifest';

function cacheStorage(): CacheStorage | null {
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
 * (the EDM pack) when they are there. Their sounds are merged into one manifest.
 */
const PACKS = ['manifest.json', 'edm-manifest.json'];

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
  const sounds = packs.flatMap(({ m }) => m.sounds.map((snd) => ({ ...snd, pack: m.version })));
  if (store && packs.every((p) => p.fresh)) void dropOldCaches(store, new Set(packs.map((p) => p.m.version)));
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
function decodeContext(ctx: BaseAudioContext): BaseAudioContext {
  if (decoder) return decoder;
  try {
    const Offline = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
    if (Offline) decoder = new Offline(1, 1, 44100);
  } catch {
    decoder = null;
  }
  return decoder ?? ctx;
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

async function loadLayer(l: ManifestLayer, m: Manifest, version: string, ctx: BaseAudioContext): Promise<Layer> {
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

async function loadSound(id: string, ctx: BaseAudioContext): Promise<Loaded> {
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

/** Start loading sound `id` (once); the promise never rejects. */
export function requestSound(id: string, ctx: BaseAudioContext): Promise<void> {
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
export function playSample(v: Voice, id: string, pitch: number, vel: number, release: number): boolean {
  const s = loaded(id);
  if (!s) return false;
  const z = zoneFor(s, pitch);
  if (!z) return false;
  const l = layerFor(z, clamp(Math.round(vel * 127), 1, 127));
  if (!l) return false;
  const rate = Math.pow(2, (pitch - z.root) / 12);
  const src = v.buffer(l.buffer, rate, v.t, l.offset);
  if (l.loop) {
    src.loop = true;
    src.loopStart = l.loop[0];
    src.loopEnd = l.loop[1];
  }
  // A sound recorded at one strength only: soft notes are darker as well as quieter.
  let head: AudioNode = src;
  if (z.layers.length === 1 && vel < 0.8) {
    const f = v.filter('lowpass', 20000 * Math.pow(2, -(0.8 - vel) * 5), 0.5);
    src.connect(f);
    head = f;
  }
  const length = (l.buffer.duration - l.offset) / rate;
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
