// Lumora's recipe drum kits: 200 kits in the Yamaha format (yamahaMap.ts), each a recipe per key over a
// compact pool of one-shots (docs/producer-samples/kit-pool, recipes in recipe-kits.json; made by
// producer/tools/make-recipe-kits.py). A kit is rendered the first time it is used (recipeDsp.ts) into five
// velocity zones with two round robins on the kick, snare, clap and hi-hat keys and three zones elsewhere:
// the keys a groove needs first, then the others in the background (a key played before its turn renders at
// once). A note crossfades the two zones around its velocity, so a soft hit is a different sound from a hard
// one with no step between them. The last few kits used stay in memory; the pool's files stay on the device
// (Cache Storage) like the other samples.

import { isDesktop, pageAddress, samplesFolder } from '../../app/platform';
import type { SampledSound } from '../sampled';
import { clamp, type Voice } from '../voice';
import { recipeFiles, renderRecipe, trimStart, type PoolSource, type Recipe } from './recipeDsp';
import { RECIPE_KIT_CATEGORIES, RECIPE_KIT_LIST, RECIPE_KITS_VERSION } from './recipeKits.gen';
import { YAMAHA_ALT_GROUPS, YAMAHA_KEYS, YAMAHA_KEY_OFF } from './yamahaMap';

/** [id, name, category, keyboard program (bank MSB 127, LSB 0), tags]. */
export type RecipeKitInfo = [string, string, string, number, string[]];

/** The kit file (docs/producer-samples/recipe-kits.json). */
export interface RecipeKitFile {
  format: number;
  version: string;
  sampleRate: number;
  sources: PoolSource[];
  recipes: Recipe[];
  /** Kit id: key → recipe index. */
  kits: Record<string, Record<string, number>>;
}

// ---- The list ---------------------------------------------------------------------------------------

const BY_ID = new Map(RECIPE_KIT_LIST.map((k) => [k[0], k]));

/** The recipe kits as sounds of the bank (Perc & Drum; the EDM ones also under EDM by their tag). */
export const RECIPE_KIT_SOUNDS: SampledSound[] = RECIPE_KIT_LIST.map(([id, name, , program, tags]) => ({
  id,
  name,
  category: 'Drum kits',
  drums: true,
  match: { program, msb: 127, lsb: 0 },
  tags,
  release: 0,
  level: 1.3,
  fx: 'room',
}));

/** The kit categories in order, and whether each is an EDM one. */
export const RECIPE_KIT_GROUPS: readonly (readonly [string, boolean])[] = RECIPE_KIT_CATEGORIES;

export function isRecipeKit(id: string): boolean {
  return BY_ID.has(id);
}

/** The category of a recipe kit ("House", "Jazz"...), undefined for any other sound. */
export function recipeKitCategory(id: string): string | undefined {
  return BY_ID.get(id)?.[2];
}

/** The keys every recipe kit has a sound on. */
export function recipeKitKeys(): number[] {
  return [...YAMAHA_KEYS];
}

// ---- Where the files come from ------------------------------------------------------------------------

export interface RecipeKitSource {
  kits(): Promise<RecipeKitFile>;
  /** A file of the samples folder as mono samples at 44.1 kHz. */
  file(path: string, version: string): Promise<Float32Array>;
}

const CACHE_PREFIX = 'producer-samples-';
const JSON_CACHE = 'producer-samples-manifest';
const FILE = 'recipe-kits.json';

function cacheStorage(): CacheStorage | null {
  if (isDesktop) return null;
  try {
    return typeof caches !== 'undefined' ? caches : null;
  } catch {
    return null;
  }
}

let decoder: BaseAudioContext | null = null;
function decodeContext(): BaseAudioContext {
  if (!decoder) {
    const Offline = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
    if (!Offline) throw new Error('No way to decode sounds here.');
    decoder = new Offline(1, 1, 44100);
  }
  return decoder;
}

/** The app's own files: the website's samples folder (kept on the device), or inside the desktop app. */
const webSource: RecipeKitSource = {
  async kits() {
    const url = samplesFolder(isDesktop, pageAddress()) + FILE;
    const store = cacheStorage();
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      if (store) await (await store.open(JSON_CACHE).catch(() => null))?.put(url, res.clone()).catch(() => undefined);
      return (await res.json()) as RecipeKitFile;
    } catch (e) {
      const kept = store ? await store.match(url).catch(() => undefined) : undefined;
      if (kept) return (await kept.json()) as RecipeKitFile;
      throw e;
    }
  },
  async file(path, version) {
    const url = samplesFolder(isDesktop, pageAddress()) + path;
    const store = cacheStorage();
    // Any pack's copy will do (the kits share files with the other kits of the bank).
    let res = store ? await store.match(url).catch(() => undefined) : undefined;
    if (!res) {
      res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      if (store) await (await store.open(CACHE_PREFIX + version).catch(() => null))?.put(url, res.clone()).catch(() => undefined);
    }
    const buf = await decodeContext().decodeAudioData(await res.arrayBuffer());
    const out = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i++) out[i]! += d[i]! / buf.numberOfChannels;
    }
    return out;
  },
};

let source: RecipeKitSource | null = null;
let filePromise: Promise<RecipeKitFile> | null = null;
const samples = new Map<string, Promise<Float32Array>>();
/** The files already in (to render a key at once when it is played before its turn). */
const got = new Map<string, Float32Array>();

/** Use another source (tests); null for the app's own. Forgets every kit rendered. */
export function setRecipeKitSource(s: RecipeKitSource | null) {
  source = s;
  filePromise = null;
  fileNow = null;
  samples.clear();
  got.clear();
  rendered.clear();
  kits.clear();
}

function src(): RecipeKitSource {
  return source ?? webSource;
}

/** The kit file once it is read. */
let fileNow: RecipeKitFile | null = null;

function kitFile(): Promise<RecipeKitFile> {
  if (!filePromise) {
    filePromise = src().kits().then((f) => (fileNow = f));
    filePromise.catch(() => {
      filePromise = null;
    });
  }
  return filePromise;
}

/** Fetches at once. */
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

function sample(path: string, version: string): Promise<Float32Array> {
  let p = samples.get(path);
  if (!p) {
    p = slot(() => src().file(path, version)).then((x) => {
      const t = trimStart(x);
      got.set(path, t);
      return t;
    });
    samples.set(path, p);
    p.catch(() => samples.delete(path));
  }
  return p;
}

// ---- Rendering ----------------------------------------------------------------------------------------

/** Keys with five velocity zones and two round robins (kicks, snares, clap, hi-hats). */
const CORE = new Set([24, 35, 36, 17, 18, 37, 38, 40, 39, 42, 44, 46]);
const ZONES5 = [0.16, 0.44, 0.65, 0.83, 0.96];
const ZONES3 = [0.35, 0.65, 0.9];
/** Effects, the bell tree and the roll: one zone (velocity only sets their level). */
const ONE_ZONE = new Set([25, 84, 85, 86, 87, 88, 89, 90, 91, 93, 94, 95, 96, 97, 98, 99, 100]);

/** Where each key sits (the drummer's view, as Yamaha's kits): hi-hat left, toms high to low left to right, ride right. */
const PAN: Record<number, number> = {
  42: -0.25, 44: -0.25, 46: -0.25, 50: -0.3, 48: -0.15, 47: -0.05, 45: 0.05, 43: 0.2, 41: 0.3,
  49: -0.3, 57: 0.3, 51: 0.3, 59: 0.35, 53: 0.25, 52: 0.4, 55: -0.35,
  60: 0.2, 61: 0.3, 62: -0.2, 63: -0.25, 64: -0.35, 65: 0.15, 66: 0.25, 67: -0.3, 68: -0.2, 69: 0.3, 70: -0.3, 75: 0.25,
  76: 0.2, 77: 0.1, 80: -0.35, 81: -0.35, 82: 0.25, 83: -0.15, 54: 0.2, 56: 0.25,
};

interface Zone {
  v: number;
  /** The round robins. */
  rr: AudioBuffer[];
}

interface Key {
  zones: Zone[];
  next: number;
}

interface Kit {
  keys: Map<number, Key>;
  used: number;
  recipes: Set<number>;
  /** Resolves when every key is rendered. */
  complete: Promise<void>;
  dropped: boolean;
}

/** Rendered recipes (shared by kits that use the same recipe on a key). */
const rendered = new Map<number, Promise<Zone[]>>();
const kits = new Map<string, Kit>();
/** Kits kept rendered at once (about 30 MB each). */
const KEEP = 6;
const dropped: ((id: string) => void)[] = [];

/** Called with a kit's id when it is dropped from memory (it renders again on its next use). */
export function onRecipeKitDropped(fn: (id: string) => void) {
  dropped.push(fn);
}

function zonesFor(key: number): { vs: number[]; rr: number } {
  if (ONE_ZONE.has(key)) return { vs: [0.9], rr: 1 };
  if (CORE.has(key)) return { vs: ZONES5, rr: 2 };
  return { vs: ZONES3, rr: 1 };
}

function toBuffer(x: Float32Array, ctx?: BaseAudioContext): AudioBuffer {
  const c = ctx ?? decodeContext();
  const b = c.createBuffer(1, Math.max(1, x.length), 44100);
  b.getChannelData(0).set(x);
  return b;
}

const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));

/** The zones of a key, with up to `rrs` round robins (the others can follow, moreRoundRobins). */
function renderNow(f: RecipeKitFile, index: number, key: number, loaded: (p: string) => Float32Array | undefined, ctx?: BaseAudioContext, rrs = 2): Zone[] {
  const r = f.recipes[index];
  if (!r) throw new Error(`no recipe ${index}`);
  const { vs, rr } = zonesFor(key);
  const zones: Zone[] = [];
  for (const v of vs) {
    const bufs: AudioBuffer[] = [];
    for (let i = 0; i < Math.min(rr, rrs); i++) bufs.push(toBuffer(renderRecipe(r, v, i, f.sources, loaded), ctx));
    zones.push({ v, rr: bufs });
  }
  return zones;
}

function filesOf(f: RecipeKitFile, index: number, key: number): string[] {
  const r = f.recipes[index];
  if (!r) return [];
  const { vs, rr } = zonesFor(key);
  const need = new Set<string>();
  for (const v of vs) for (let i = 0; i < rr; i++) for (const p of recipeFiles(r, f.sources, v, i)) need.add(p);
  return [...need];
}

async function renderKey(f: RecipeKitFile, index: number, key: number, ctx?: BaseAudioContext, rrs = 2): Promise<Zone[]> {
  const loaded = new Map<string, Float32Array>();
  await Promise.all(filesOf(f, index, key).map(async (p) => loaded.set(p, await sample(p, f.version))));
  return renderNow(f, index, key, (p) => loaded.get(p), ctx, rrs);
}

/** The round robins keys `keys` of kit `kit` were rendered without (their files are in). */
async function moreRoundRobins(f: RecipeKitFile, map: Record<string, number>, kit: Kit, keys: number[], ctx?: BaseAudioContext) {
  for (const key of keys) {
    if (kit.dropped) return;
    const index = map[String(key)];
    const r = index === undefined ? undefined : f.recipes[index];
    const zones = kit.keys.get(key)?.zones;
    if (!r || !zones) continue;
    const want = zonesFor(key).rr;
    if (zones.every((z) => z.rr.length >= want)) continue;
    for (const z of zones)
      for (let i = z.rr.length; i < want; i++) z.rr.push(toBuffer(renderRecipe(r, z.v, i, f.sources, (p) => got.get(p)), ctx));
    await yieldNow();
  }
}

/** The keys rendered before a kit plays (a groove's kick, snares, hi-hats, clap, crash); the others follow. */
const FIRST = [36, 38, 42, 46, 39, 44, 49, 35, 40, 37];

function forget(id: string) {
  const k = kits.get(id);
  if (!k) return;
  k.dropped = true;
  kits.delete(id);
  const still = new Set<number>();
  for (const o of kits.values()) for (const r of o.recipes) still.add(r);
  for (const r of k.recipes) if (!still.has(r)) rendered.delete(r);
  for (const fn of dropped) fn(id);
}

/** True for a context that renders a file (it needs every key before it starts). */
function offline(ctx?: BaseAudioContext): boolean {
  const Offline = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
  return !!ctx && !!Offline && ctx instanceof Offline;
}

/** Render keys `keys` of kit `kit` (their files fetched in parallel first). */
async function renderKeys(f: RecipeKitFile, map: Record<string, number>, kit: Kit, keys: number[], ctx?: BaseAudioContext, rrs = 2) {
  const files = new Set<string>();
  for (const key of keys) {
    const index = map[String(key)];
    if (index !== undefined && !rendered.has(index)) for (const p of filesOf(f, index, key)) files.add(p);
  }
  await Promise.all([...files].map((p) => sample(p, f.version)));
  for (const key of keys) {
    if (kit.dropped) return;
    const index = map[String(key)];
    if (index === undefined || kit.keys.has(key)) continue;
    kit.recipes.add(index);
    let p = rendered.get(index);
    if (!p) {
      p = renderKey(f, index, key, ctx, rrs);
      rendered.set(index, p);
      p.catch(() => rendered.delete(index));
      await yieldNow();
    }
    kit.keys.set(key, { zones: await p, next: 0 });
  }
}

/**
 * Render recipe kit `id`: resolves when the keys a groove needs first (kick, snare, hi-hats, clap...) can be
 * played, and the other keys follow in the background (all of them first when `ctx` renders a file); rejects
 * when its files can't be read.
 */
export async function loadRecipeKit(id: string, ctx?: BaseAudioContext): Promise<void> {
  const f = await kitFile();
  const map = f.kits[id];
  if (!map) throw new Error(`no recipe kit ${id}`);
  const old = kits.get(id);
  if (old && !old.dropped) return;
  let done!: () => void;
  const kit: Kit = { keys: new Map(), used: Date.now(), recipes: new Set(), complete: new Promise<void>((r) => (done = r)), dropped: false };
  const rest = YAMAHA_KEYS.filter((k) => !FIRST.includes(k));
  if (offline(ctx)) {
    await renderKeys(f, map, kit, [...FIRST, ...rest], ctx);
    done();
  } else {
    // The main keys with one round robin each, then their second ones, then the other keys
    await renderKeys(f, map, kit, FIRST, ctx, 1);
    void moreRoundRobins(f, map, kit, FIRST, ctx)
      .then(() => renderKeys(f, map, kit, rest, ctx))
      .then(done, done);
  }
  kits.set(id, kit);
  if (kits.size > KEEP) {
    const oldest = [...kits.entries()].filter(([k]) => k !== id).sort((a, b) => a[1].used - b[1].used)[0];
    if (oldest) forget(oldest[0]);
  }
}

/** Resolves when every key of recipe kit `id` is rendered (at once when it isn't loading). */
export function recipeKitComplete(id: string): Promise<void> {
  return kits.get(id)?.complete ?? Promise.resolve();
}

/** A key played before its turn: rendered at once when its files are in. */
function keyNow(id: string, kit: Kit, pitch: number): Key | undefined {
  const f = fileNow;
  const index = f?.kits[id]?.[String(pitch)];
  if (!f || index === undefined) return undefined;
  const files = filesOf(f, index, pitch);
  if (!files.every((p) => got.has(p))) return undefined;
  const zones = renderNow(f, index, pitch, (p) => got.get(p));
  const key = { zones, next: 0 };
  rendered.set(index, Promise.resolve(zones));
  kit.recipes.add(index);
  kit.keys.set(pitch, key);
  return key;
}

/** The rendered zones of a key of a loaded kit (tests, checks). */
export function recipeKitZones(id: string, key: number): { v: number; rr: AudioBuffer[] }[] | undefined {
  return kits.get(id)?.keys.get(key)?.zones;
}

/**
 * Add one hit of recipe kit `id` to `v` (`vel` 0–1): the two velocity zones around `vel`, crossfaded,
 * the next round robin, the key's place in the stereo image. False when the kit isn't loaded.
 */
export function playRecipeKit(v: Voice, id: string, pitch: number, vel: number): boolean {
  const kit = kits.get(id);
  const key = kit ? (kit.keys.get(pitch) ?? keyNow(id, kit, pitch)) : undefined;
  if (!kit || !key || key.zones.length === 0) return false;
  kit.used = Date.now();
  const x = clamp(vel, 0, 1);
  const z = key.zones;
  let pick: [Zone, number][];
  if (z.length === 1 || x <= z[0]!.v) pick = [[z[0]!, 1]];
  else if (x >= z[z.length - 1]!.v) pick = [[z[z.length - 1]!, 1]];
  else {
    const i = z.findIndex((q, j) => j < z.length - 1 && x >= q.v && x < z[j + 1]!.v);
    const w = (x - z[i]!.v) / (z[i + 1]!.v - z[i]!.v);
    pick = [
      [z[i]!, 1 - w],
      [z[i + 1]!, w],
    ];
  }
  const rr = key.next++;
  const pan = PAN[pitch];
  const out = pan !== undefined ? v.panner(pan) : null;
  const dest: AudioNode = out ?? v.out;
  if (out) out.connect(v.out);
  let length = 0;
  for (const [zone, w] of pick) {
    if (w < 0.02) continue;
    const buf = zone.rr[rr % zone.rr.length]!;
    const s = v.buffer(buf, 1, v.t, 0);
    const g = v.gain(w);
    s.connect(g);
    if (YAMAHA_KEY_OFF.has(pitch)) {
      const amp = v.amp({ a: 0.001, d: 0.01, s: 1, r: 0.08 });
      g.connect(amp);
      amp.connect(dest);
    } else g.connect(dest);
    length = Math.max(length, buf.duration);
  }
  if (YAMAHA_KEY_OFF.has(pitch)) v.naturalEnd = v.t + length;
  else v.oneShotEnd = v.t + length;
  return true;
}

/** The alternate group of key `pitch` of a recipe kit (undefined: none). */
export function recipeKitAltGroup(pitch: number): number | undefined {
  return YAMAHA_ALT_GROUPS[pitch];
}

/** Every file the kits use (to keep them all on the device), with the kit file's version. */
export async function recipeKitFiles(): Promise<{ path: string; version: string; frames: number }[]> {
  const f = await kitFile();
  const seen = new Set<string>();
  const out: { path: string; version: string; frames: number }[] = [];
  for (const s of f.sources) for (const l of s.layers) for (const p of l.f) if (!seen.has(p)) {
    seen.add(p);
    out.push({ path: p, version: f.version, frames: 30000 });
  }
  return out;
}

export { RECIPE_KITS_VERSION };
