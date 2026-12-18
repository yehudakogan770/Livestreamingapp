// Imported sounds in the sound bank: the instruments kept on this device
// (store/userSounds.ts) listed and played like the built-in ones, with ids
// "u-<uuid>-gm<program>" ("-kit<program>" for a drum kit).
//
// This module gives the bank (bank.ts) and the sampler (sampler.ts) what they
// need, without importing either (they import it):
//   - userSoundInfos(): the sounds, with the fields of a built-in sound
//     (SoundInfo plus release and level), for the lists and the engine;
//   - loadUserSound(id): the sound's samples as AudioBuffers, in zones and
//     velocity layers like the sampler's own (a layer may have its own root);
//   - userSoundFallback(id, sounds): on a device that doesn't have the sound
//     (a style synced from another device), the closest built-in sound of the
//     same kind, which the id names;
//   - onUserSoundsChange(): told when sounds are added, changed or removed.
//
// It also plays notes on its own (playLoadedNote) for trying out sounds
// before they are imported.

import {
  appCategory,
  idHint,
  indexedDbStore,
  isUserSoundId,
  spaceInfo,
  toStored,
  type SoundStore,
  type SpaceInfo,
  type UserSoundMeta,
} from '../store/userSounds';
import { categoryForProgram, DEFAULT_PROGRAM } from '../formats/sounds/categories';
import { pcmChannels } from '../formats/sounds/pcm';
import type { Instrument, PsrCategory, Region, SampleData } from '../formats/sounds/types';
import type { SamplerPlay } from '../formats/sounds/samplerDoc';
import type { SoundInfo } from './types';

export { isUserSoundId };

/** An imported sound as the bank lists it (a SampledSound's fields). */
export interface UserSoundInfo extends SoundInfo {
  release: number;
  level: number;
  /** Its PSR category, favorite mark, size: for "My sounds". */
  psr: PsrCategory;
  favorite: boolean;
  bytes: number;
  /** Made in the Sampler: how its notes are shaped (envelope, filter). */
  play?: SamplerPlay;
}

// ---- The list --------------------------------------------------------------------

let store: SoundStore | null = null;
let metas: UserSoundMeta[] = [];
let infos: UserSoundInfo[] = [];
let loadedOnce = false;
let loading: Promise<void> | null = null;
const listeners = new Set<(change: { removed: string[]; changed: string[] }) => void>();

/** Use another store (tests); null for the browser's. Forgets the list. */
export function setUserSoundStore(s: SoundStore | null) {
  store = s;
  metas = [];
  infos = [];
  loadedOnce = false;
  loading = null;
  decoded.clear();
}

function db(): SoundStore {
  return (store ??= indexedDbStore());
}

/** An imported sound's regions and samples, as kept (for listening to it: brain/sounds). */
export async function userSoundAudio(id: string): Promise<Pick<Instrument, 'regions' | 'samples'> | undefined> {
  const m = await db().get(id);
  return m && { regions: m.regions, samples: await db().samples(m.sampleKeys) };
}

function info(m: UserSoundMeta): UserSoundInfo {
  return {
    id: m.id,
    name: m.name,
    category: appCategory(m),
    drums: m.drums,
    match: { program: m.program, msb: m.msb, lsb: m.lsb },
    tags: ['imported', 'my sounds', m.category.toLowerCase(), m.source.toLowerCase()],
    release: m.release,
    level: m.level,
    psr: m.category,
    favorite: m.favorite,
    bytes: m.bytes,
    ...(m.play && !m.drums ? { play: m.play } : {}),
  };
}

function publish(change: { removed: string[]; changed: string[] }) {
  metas.sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name));
  infos = metas.map(info);
  for (const fn of [...listeners]) fn(change);
}

/** Space the imported sounds take, and what is free. */
export function userSoundSpace(): Promise<SpaceInfo> {
  return spaceInfo(db());
}

/** Read the imported sounds of this device (once; call at start). Never rejects. */
export function loadUserSounds(): Promise<void> {
  if (!loading) {
    loading = db()
      .list()
      .then((list) => {
        metas = list;
        loadedOnce = true;
        publish({ removed: [], changed: list.map((m) => m.id) });
      })
      .catch(() => {
        loadedOnce = true;
        loading = null;
      });
  }
  return loading;
}

/** The imported sounds, favorites first. */
export function userSoundInfos(): readonly UserSoundInfo[] {
  return infos;
}

export function userSoundMetas(): readonly UserSoundMeta[] {
  return metas;
}

export function userSoundInfo(id: string): UserSoundInfo | undefined {
  return infos.find((s) => s.id === id);
}

/** True once the list has been read (before that, a sound that isn't listed may still be on the device). */
export function userSoundsLoaded(): boolean {
  return loadedOnce;
}

/** An imported sound a style uses that isn't on this device (show "Imported sound not on this device"). */
export function isMissingUserSound(id: string): boolean {
  return isUserSoundId(id) && loadedOnce && !infos.some((s) => s.id === id);
}

export const MISSING_NOTE = 'Imported sound not on this device';

/** Told after every change: ids removed, and ids added or changed. Returns the way to stop. */
export function onUserSoundsChange(fn: (change: { removed: string[]; changed: string[] }) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * The built-in sound to play for imported sound `id` on a device that doesn't
 * have it: same kind (kit or not), the same General MIDI program if there is
 * one, else one of its family of eight, else the first of its kind.
 */
export function userSoundFallback(id: string, sounds: readonly SoundInfo[]): string | undefined {
  const hint = idHint(id) ?? { program: 0, drums: false };
  const same = sounds.filter((s) => s.drums === hint.drums && !isUserSoundId(s.id));
  const exact = same.find((s) => s.match.program === hint.program);
  if (exact) return exact.id;
  const family = same.find((s) => Math.floor(s.match.program / 8) === Math.floor(hint.program / 8));
  return (family ?? same[0])?.id;
}

// ---- Changes ------------------------------------------------------------------------

export interface ImportProgress {
  done: number;
  total: number;
}

/** Keep imported instruments on this device and list them. Throws StorageFullError when there is no room. */
export async function addUserSounds(list: Instrument[], progress?: (p: ImportProgress) => void): Promise<UserSoundMeta[]> {
  await loadUserSounds();
  // Ask the browser to keep them even when the disk is low (as the style library does).
  void navigator.storage?.persist?.().catch(() => false);
  const out: UserSoundMeta[] = [];
  // One instrument at a time: a big import shows progress and never needs all of it in one transaction.
  for (let i = 0; i < list.length; i++) {
    progress?.({ done: i, total: list.length });
    const { sounds, samples } = toStored([list[i]!]);
    await db().put(sounds, samples);
    out.push(...sounds);
    metas = [...metas.filter((m) => !sounds.some((s) => s.id === m.id)), ...sounds];
    publish({ removed: [], changed: sounds.map((s) => s.id) });
  }
  progress?.({ done: list.length, total: list.length });
  return out;
}

/** SoundFont presets share samples: keep them together (one transaction), so each sample is kept once. */
export async function addUserSoundsShared(list: Instrument[]): Promise<UserSoundMeta[]> {
  await loadUserSounds();
  void navigator.storage?.persist?.().catch(() => false);
  const { sounds, samples } = toStored(list);
  await db().put(sounds, samples);
  metas = [...metas, ...sounds];
  publish({ removed: [], changed: sounds.map((s) => s.id) });
  return sounds;
}

/** Change a sound's name, category, favorite mark or the keyboard voice it is saved as. */
export async function updateUserSound(
  id: string,
  patch: Partial<Pick<UserSoundMeta, 'name' | 'category' | 'favorite' | 'program' | 'msb' | 'lsb' | 'drums'>>,
): Promise<void> {
  const m = metas.find((x) => x.id === id) ?? (await db().get(id));
  if (!m) throw new Error('That sound is not on this device any more.');
  const next: UserSoundMeta = { ...m, ...patch };
  next.name = (next.name ?? '').trim().slice(0, 60) || m.name;
  next.program = Math.max(0, Math.min(127, Math.round(next.program)));
  next.msb = Math.max(0, Math.min(127, Math.round(next.msb)));
  next.lsb = Math.max(0, Math.min(127, Math.round(next.lsb)));
  // A new category with the voice still on the old category's default moves the voice along.
  if (patch.category && patch.program === undefined && m.program === DEFAULT_PROGRAM[m.category]) next.program = DEFAULT_PROGRAM[patch.category];
  if (patch.drums !== undefined && patch.msb === undefined) next.msb = patch.drums ? 127 : 0;
  await db().update(next);
  metas = metas.map((x) => (x.id === id ? next : x));
  // Playing changes with drums or not: load it again next time.
  if (patch.drums !== undefined && patch.drums !== m.drums) decoded.delete(id);
  publish({ removed: patch.drums !== undefined && patch.drums !== m.drums ? [id] : [], changed: [id] });
}

/**
 * Put a changed sound in place of sound `id` (the Sampler saving a sound it
 * opened again): the same id, so every style and part using it plays the new
 * one; its name mark, favorite and keyboard voice stay unless the kind (kit or
 * not) changed. Throws StorageFullError when there is no room.
 */
export async function replaceUserSound(id: string, inst: Instrument): Promise<UserSoundMeta> {
  await loadUserSounds();
  const old = metas.find((m) => m.id === id) ?? (await db().get(id));
  if (!old) throw new Error('That sound is not on this device any more.');
  if (old.drums !== inst.drums) throw new Error('A kit cannot take the place of an instrument (or the other way).');
  const { sounds, samples } = toStored([inst], [id]);
  const meta: UserSoundMeta = { ...sounds[0]!, favorite: old.favorite, created: old.created };
  if (old.category === meta.category) {
    meta.program = old.program;
    meta.msb = old.msb;
    meta.lsb = old.lsb;
  }
  await db().replace(meta, samples);
  metas = [...metas.filter((m) => m.id !== id), meta];
  decoded.delete(id);
  publish({ removed: [id], changed: [id] });
  return meta;
}

/** A sound's record and all its samples (the Sampler opening a sound it made). */
export async function userSoundData(id: string): Promise<{ meta: UserSoundMeta; samples: SampleData[] }> {
  await loadUserSounds();
  const meta = metas.find((m) => m.id === id) ?? (await db().get(id));
  if (!meta) throw new Error('That sound is not on this device any more.');
  return { meta, samples: await db().samples(meta.sampleKeys) };
}

/** The name of key `pitch` of a kit made in the Sampler (its slice's name), else undefined. */
export function userKeyName(id: string, pitch: number): string | undefined {
  if (!isUserSoundId(id)) return undefined;
  return metas.find((m) => m.id === id)?.keyNames?.[pitch];
}

export async function deleteUserSound(id: string): Promise<void> {
  await db().remove(id);
  metas = metas.filter((m) => m.id !== id);
  decoded.delete(id);
  publish({ removed: [id], changed: [] });
}

// ---- Playing: from regions to zones and AudioBuffers ---------------------------------------

/** A velocity layer, as the sampler plays it (plus its own root key). */
export interface UserLayer {
  vlo: number;
  vhi: number;
  buffer: AudioBuffer;
  offset: number;
  loop?: [number, number];
  root: number;
}

export interface UserZone {
  root: number;
  lo: number;
  hi: number;
  layers: UserLayer[];
}

export interface UserLoaded {
  drums: boolean;
  zones: UserZone[];
}

/**
 * Regions (any key and velocity rectangles) as zones of keys that don't
 * overlap, each with its velocity layers: the keys are cut wherever a
 * region starts or ends, and neighbors with the same regions are joined.
 */
export function regionsToZones<R extends Pick<Region, 'lo' | 'hi' | 'vlo' | 'vhi' | 'root'>>(
  regions: readonly R[],
): { lo: number; hi: number; root: number; layers: R[] }[] {
  const cuts = new Set<number>();
  for (const r of regions) {
    cuts.add(Math.max(0, r.lo));
    cuts.add(Math.min(128, r.hi + 1));
  }
  const points = [...cuts].sort((a, b) => a - b);
  const out: { lo: number; hi: number; root: number; layers: R[] }[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const lo = points[i]!;
    const hi = points[i + 1]! - 1;
    const covering = regions.filter((r) => r.lo <= lo && r.hi >= hi);
    if (!covering.length) continue;
    // One layer a velocity range (layered sounds on the same range: the first one).
    const layers: R[] = [];
    for (const r of [...covering].sort((a, b) => a.vlo - b.vlo || a.vhi - b.vhi)) if (!layers.some((l) => l.vlo === r.vlo && l.vhi === r.vhi)) layers.push(r);
    const prev = out[out.length - 1];
    if (prev && prev.hi + 1 === lo && prev.layers.length === layers.length && prev.layers.every((l, k) => l === layers[k])) prev.hi = hi;
    else out.push({ lo, hi, root: layers[0]!.root, layers });
  }
  return out;
}

/** Makes AudioBuffers and decodes compressed files (replaced in tests). */
export interface BufferMaker {
  make(channels: Float32Array[], rate: number): AudioBuffer;
  decode(bytes: Uint8Array): Promise<AudioBuffer>;
}

let decoder: BaseAudioContext | null = null;
function decodeContext(ctx?: BaseAudioContext): BaseAudioContext {
  if (ctx) return ctx;
  if (!decoder) {
    const Offline = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
    if (!Offline) throw new Error('No way to decode sounds here.');
    decoder = new Offline(1, 1, 44100);
  }
  return decoder;
}

export function browserBuffers(ctx?: BaseAudioContext): BufferMaker {
  return {
    make(channels, rate) {
      const length = Math.max(1, channels[0]?.length ?? 1);
      let b: AudioBuffer;
      try {
        b = new AudioBuffer({ length, numberOfChannels: channels.length, sampleRate: rate });
      } catch {
        b = decodeContext(ctx).createBuffer(channels.length, length, rate);
      }
      channels.forEach((c, i) => {
        if (typeof b.copyToChannel === 'function') b.copyToChannel(c as Float32Array<ArrayBuffer>, i);
        else b.getChannelData(i).set(c);
      });
      return b;
    },
    decode: (bytes) => decodeContext(ctx).decodeAudioData(bytes.slice().buffer),
  };
}

/** A region's buffer: its part of the sample, its gain and pan applied. */
async function regionBuffer(
  r: Region,
  s: SampleData,
  maker: BufferMaker,
  cache: Map<string, Promise<AudioBuffer>>,
  sampleKey: string,
  decodedFiles: Map<string, Promise<AudioBuffer>>,
): Promise<AudioBuffer> {
  const key = `${sampleKey}|${r.start ?? 0}|${r.end ?? ''}|${r.gain}|${r.pan}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      if (s.kind === 'pcm') return maker.make(pcmChannels(s, r.start ?? 0, r.end ?? s.frames, r.gain, r.pan), s.rate);
      let whole = decodedFiles.get(sampleKey);
      if (!whole) decodedFiles.set(sampleKey, (whole = maker.decode(s.bytes)));
      const b = await whole;
      if (!r.start && !r.end && r.gain === 1 && r.pan === 0) return b;
      const from = Math.min(b.length, r.start ?? 0);
      const to = Math.max(from + 1, Math.min(b.length, r.end ?? b.length));
      const chans: Float32Array[] = [];
      for (let c = 0; c < b.numberOfChannels; c++) chans.push(b.getChannelData(c).slice(from, to));
      const p2 = Math.max(-1, Math.min(1, r.pan));
      const gl = r.gain * (p2 > 0 ? 1 - p2 : 1);
      const gr = r.gain * (p2 < 0 ? 1 + p2 : 1);
      if (chans.length === 1 && p2 !== 0) chans.push(chans[0]!.slice());
      chans.forEach((c, i) => {
        const g = chans.length === 1 ? r.gain : i === 0 ? gl : gr;
        if (g !== 1) for (let k = 0; k < c.length; k++) c[k]! *= g;
      });
      return maker.make(chans, b.sampleRate);
    })();
    cache.set(key, p);
  }
  return p;
}

/** Build what the sampler plays from regions and their samples. */
export async function buildLoaded(
  drums: boolean,
  regions: readonly Region[],
  samples: readonly SampleData[],
  sampleKeys: readonly string[],
  maker: BufferMaker,
): Promise<UserLoaded> {
  const cache = new Map<string, Promise<AudioBuffer>>();
  const files = new Map<string, Promise<AudioBuffer>>();
  const zones = regionsToZones(regions);
  const out: UserZone[] = [];
  for (const z of zones) {
    const layers = await Promise.all(
      z.layers.map(async (r) => {
        const s = samples[r.sample];
        if (!s) throw new Error('A sample of this sound is missing.');
        const buffer = await regionBuffer(r, s, maker, cache, sampleKeys[r.sample] ?? String(r.sample), files);
        const layer: UserLayer = { vlo: r.vlo, vhi: r.vhi, buffer, offset: 0, root: r.root };
        if (r.loop) {
          const start = r.start ?? 0;
          const a = (r.loop[0] - start) / buffer.sampleRate;
          const b = (r.loop[1] - start) / buffer.sampleRate;
          if (a >= 0 && b > a && b <= buffer.duration + 1e-6) layer.loop = [a, b];
        }
        return layer;
      }),
    );
    out.push({ root: z.root, lo: z.lo, hi: z.hi, layers });
  }
  return { drums, zones: out };
}

const decoded = new Map<string, Promise<UserLoaded>>();

/**
 * An imported sound's samples, ready to play (for sampler.ts's loadSound).
 * Rejects when the sound isn't on this device.
 */
export function loadUserSound(id: string, ctx?: BaseAudioContext, maker: BufferMaker = browserBuffers(ctx)): Promise<UserLoaded> {
  let p = decoded.get(id);
  if (!p) {
    p = (async () => {
      await loadUserSounds();
      const m = metas.find((x) => x.id === id) ?? (await db().get(id));
      if (!m) throw new Error('This imported sound is not on this device.');
      const samples = await db().samples(m.sampleKeys);
      return buildLoaded(m.drums, m.regions, samples, m.sampleKeys, maker);
    })();
    decoded.set(id, p);
    p.catch(() => decoded.delete(id));
  }
  return p;
}

/** The keys an imported drum kit has a sound on (for sampler.ts's kitKeys). */
export function userKitKeys(id: string): number[] | undefined {
  const m = metas.find((x) => x.id === id);
  if (!m || !m.drums) return undefined;
  const keys = new Set<number>();
  for (const r of m.regions) for (let k = r.lo; k <= r.hi; k++) keys.add(k);
  return [...keys].sort((a, b) => a - b);
}

// ---- Trying a sound out (before it is imported) ----------------------------------------------

/** An instrument read from files, ready to play in `ctx` (nothing is kept). */
export function previewInstrument(inst: Instrument, ctx: BaseAudioContext): Promise<UserLoaded> {
  return buildLoaded(
    inst.drums,
    inst.regions,
    inst.samples,
    inst.samples.map((_, i) => String(i)),
    browserBuffers(ctx),
  );
}

/**
 * One note of a loaded sound into `dest` at `when` for `duration` seconds
 * (the sampler's way: nearest zone, the velocity's layer, pitched by playback
 * rate, looped, faded on release). Returns false when the key has no sound.
 */
export function playLoadedNote(
  ctx: BaseAudioContext,
  dest: AudioNode,
  s: UserLoaded,
  pitch: number,
  vel127: number,
  when: number,
  duration: number,
  release = 0.3,
): boolean {
  let z = s.zones.find((x) => pitch >= x.lo && pitch <= x.hi);
  if (!z && !s.drums) for (const x of s.zones) if (!z || Math.abs(x.root - pitch) < Math.abs(z.root - pitch)) z = x;
  if (!z) return false;
  const l = z.layers.find((x) => vel127 >= x.vlo && vel127 <= x.vhi) ?? z.layers[z.layers.length - 1];
  if (!l) return false;
  const src = ctx.createBufferSource();
  src.buffer = l.buffer;
  src.playbackRate.value = Math.pow(2, (pitch - l.root) / 12);
  if (l.loop) {
    src.loop = true;
    src.loopStart = l.loop[0];
    src.loopEnd = l.loop[1];
  }
  const g = ctx.createGain();
  const peak = Math.max(0.05, vel127 / 127);
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(peak, when + 0.003);
  src.connect(g);
  g.connect(dest);
  src.start(when, l.offset);
  if (!s.drums) {
    const off = when + Math.max(0.01, duration);
    g.gain.setValueAtTime(peak, off);
    g.gain.setTargetAtTime(0, off, Math.max(0.01, release) / 5);
    src.stop(off + Math.max(0.05, release * 1.5));
  }
  return true;
}

/** The export voice an imported sound gets when nothing better is known. */
export function defaultProgramFor(category: PsrCategory, drums: boolean): number {
  return drums ? 0 : DEFAULT_PROGRAM[category];
}

export { categoryForProgram };
