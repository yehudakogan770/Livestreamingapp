// Imported sounds (bought sound packs) kept on this device only: in the
// browser's own database (IndexedDB, also in the desktop app's WebView), in a
// database of their own, apart from the style library. They are never sent
// anywhere: account sync carries styles, and a style only names a sound by
// its id. A style that uses an imported sound plays a built-in sound of the
// same kind on a device that doesn't have it (audio/userBank.ts).
//
// Two stores: "sounds", one small record an instrument (name, kind, the
// keyboard voice it exports as, its regions), and "samples", the audio
// (16-bit samples, or a compressed file kept as it came). Instruments made
// from one SoundFont share its samples; a sample is deleted with the last
// instrument that uses it.

import { rmsOf } from '../formats/sounds/pcm';
import { APP_CATEGORY, DEFAULT_RELEASE } from '../formats/sounds/categories';
import { repairPlay, type SamplerDoc, type SamplerPlay } from '../formats/sounds/samplerDoc';
import {
  instrumentBytes,
  keyRange,
  layerCount,
  PSR_CATEGORIES,
  type Instrument,
  type PsrCategory,
  type Region,
  type SampleData,
} from '../formats/sounds/types';

/** An imported instrument, as kept. */
export interface UserSoundMeta {
  /** "u-<uuid>-gm<program>" (or "-kit<program>" for a drum kit): the end names the built-in kind to play where the sound isn't there. */
  id: string;
  name: string;
  category: PsrCategory;
  drums: boolean;
  /** The keyboard voice it is saved as in a style or MIDI file. */
  program: number;
  msb: number;
  lsb: number;
  favorite: boolean;
  created: number;
  /** Size of its audio on the device. */
  bytes: number;
  keyLo: number;
  keyHi: number;
  layers: number;
  /** Seconds a note fades after the key is let go (when its regions don't say). */
  release: number;
  /** Loudness against the built-in sounds (the engine's gain at full velocity). */
  level: number;
  /** Where it came from ("Strings.sf2"). */
  source: string;
  regions: Region[];
  /** Region.sample indexes into this list of sample keys. */
  sampleKeys: string[];
  /** Made in the Sampler: how its notes are shaped. */
  play?: SamplerPlay;
  /** A kit made in the Sampler: the names of its keys. */
  keyNames?: Record<number, string>;
  /** Made in the Sampler: its edit (the last sample key is the original recording). */
  sampler?: SamplerDoc;
}

export interface StoredSample {
  key: string;
  data: SampleData;
}

/** Where imported sounds are kept (IndexedDB in the app, in memory in tests). */
export interface SoundStore {
  list(): Promise<UserSoundMeta[]>;
  get(id: string): Promise<UserSoundMeta | undefined>;
  samples(keys: readonly string[]): Promise<SampleData[]>;
  /** Keep instruments and their samples in one go (all or nothing). */
  put(sounds: UserSoundMeta[], samples: StoredSample[]): Promise<void>;
  update(meta: UserSoundMeta): Promise<void>;
  /** Put a sound in place of the one with its id (all or nothing): its old samples no sound uses any more go. */
  replace(meta: UserSoundMeta, samples: StoredSample[]): Promise<void>;
  /** Delete an instrument, and the samples no other instrument uses. */
  remove(id: string): Promise<void>;
}

/** The device's storage is full. */
export class StorageFullError extends Error {
  constructor() {
    super('There isn’t enough space on this device for these sounds. Delete sounds you don’t use (here or in other apps) and try again.');
    this.name = 'StorageFullError';
  }
}

function isQuota(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name ?? '';
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || /quota/i.test(String((e as Error | null)?.message ?? ''));
}

// ---- Ids ------------------------------------------------------------------------

export const USER_PREFIX = 'u-';

export function isUserSoundId(id: string): boolean {
  return id.startsWith(USER_PREFIX);
}

function uuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function newSoundId(program: number, drums: boolean): string {
  return `${USER_PREFIX}${uuid()}-${drums ? 'kit' : 'gm'}${Math.max(0, Math.min(127, Math.round(program)))}`;
}

/** What an imported sound's id says about it, on a device that doesn't have it: the kind of built-in sound to play instead. */
export function idHint(id: string): { program: number; drums: boolean } | undefined {
  const m = /-(gm|kit)(\d{1,3})$/.exec(id);
  if (!isUserSoundId(id) || !m) return undefined;
  return { program: Math.min(127, Number(m[2])), drums: m[1] === 'kit' };
}

// ---- From an imported instrument to what is kept -------------------------------------

/**
 * Loudness: the app's sounds are evened out, so an imported one is set to
 * come out about as loud (measured on its loudest sample near middle C).
 */
export function levelFor(inst: Pick<Instrument, 'regions' | 'samples'>): number {
  let best: Region | undefined;
  for (const r of inst.regions) {
    const s = inst.samples[r.sample];
    if (s?.kind !== 'pcm') continue;
    if (!best || Math.abs(r.root - 60) < Math.abs(best.root - 60) || (Math.abs(r.root - 60) === Math.abs(best.root - 60) && r.vhi > best.vhi)) best = r;
  }
  const s = best && inst.samples[best.sample];
  if (!best || s?.kind !== 'pcm') return 1.4;
  const rms = rmsOf(s, 1) * best.gain;
  if (rms <= 1e-5) return 1.4;
  // The built-in samples sit near −17 dBFS RMS at their loudest; level 1.4 plays them.
  return Math.max(0.3, Math.min(6, (1.4 * 0.14) / rms));
}

/** The fade after key release: the middle of its regions' own (SoundFont and SFZ files set them), else its category's. */
function releaseOf(inst: Instrument): number {
  const r = inst.regions
    .map((x) => x.release)
    .filter((x): x is number => typeof x === 'number' && Number.isFinite(x))
    .sort((a, b) => a - b);
  const mid = r[Math.floor(r.length / 2)] ?? DEFAULT_RELEASE[inst.category];
  return Math.max(0.02, Math.min(5, mid));
}

/** An imported instrument made ready to keep: its record and its samples (shared samples once). */
export function toStored(list: Instrument[], ids?: string[]): { sounds: UserSoundMeta[]; samples: StoredSample[] } {
  const batch = uuid().slice(0, 8);
  const keys = new Map<SampleData, string>();
  const samples: StoredSample[] = [];
  const sounds = list.map((inst, n) => {
    const sampleKeys = inst.samples.map((s) => {
      let k = keys.get(s);
      if (!k) {
        k = `${batch}:${keys.size}`;
        keys.set(s, k);
        samples.push({ key: k, data: compact(s) });
      }
      return k;
    });
    const [keyLo, keyHi] = keyRange(inst);
    const meta: UserSoundMeta = {
      id: ids?.[n] ?? newSoundId(inst.program, inst.drums),
      name: inst.name.trim().slice(0, 60) || 'Imported sound',
      category: inst.category,
      drums: inst.drums,
      program: inst.program,
      msb: inst.drums ? 127 : 0,
      lsb: 0,
      favorite: false,
      created: Date.now(),
      bytes: instrumentBytes(inst),
      keyLo,
      keyHi,
      layers: layerCount(inst),
      release: releaseOf(inst),
      level: levelFor(inst),
      source: inst.source,
      regions: inst.regions,
      sampleKeys,
      ...(inst.play ? { play: repairPlay(inst.play) } : {}),
      ...(inst.keyNames ? { keyNames: { ...inst.keyNames } } : {}),
      ...(inst.sampler ? { sampler: inst.sampler } : {}),
    };
    return meta;
  });
  return { sounds, samples };
}

/** A typed array that is its whole buffer (IndexedDB would otherwise keep the whole buffer it is part of). */
function compact(s: SampleData): SampleData {
  if (s.kind === 'pcm') return s.data.byteOffset === 0 && s.data.byteLength === s.data.buffer.byteLength ? s : { ...s, data: s.data.slice() };
  return s.bytes.byteOffset === 0 && s.bytes.byteLength === s.bytes.buffer.byteLength ? s : { ...s, bytes: s.bytes.slice() };
}

/** A record read back that isn't what it should be (another version, damaged): left out. */
export function validMeta(x: unknown): x is UserSoundMeta {
  const m = x as UserSoundMeta | null;
  return (
    !!m &&
    typeof m.id === 'string' &&
    isUserSoundId(m.id) &&
    typeof m.name === 'string' &&
    (PSR_CATEGORIES as readonly string[]).includes(m.category) &&
    Array.isArray(m.regions) &&
    Array.isArray(m.sampleKeys) &&
    m.regions.every((r) => Number.isInteger(r.sample) && r.sample >= 0 && r.sample < m.sampleKeys.length)
  );
}

// ---- In memory (tests) ------------------------------------------------------------

export function memoryStore(): SoundStore & { sampleCount(): number } {
  const sounds = new Map<string, UserSoundMeta>();
  const samples = new Map<string, SampleData>();
  const clone = <T>(x: T): T => structuredClone(x);
  return {
    async list() {
      return [...sounds.values()].map(clone);
    },
    async get(id) {
      const m = sounds.get(id);
      return m && clone(m);
    },
    async samples(keys) {
      return keys.map((k) => {
        const s = samples.get(k);
        if (!s) throw new Error(`Missing sample ${k}`);
        return s;
      });
    },
    async put(list, ss) {
      for (const s of ss) samples.set(s.key, s.data);
      for (const m of list) sounds.set(m.id, clone(m));
    },
    async update(meta) {
      if (!sounds.has(meta.id)) throw new Error('That sound is not on this device any more.');
      sounds.set(meta.id, clone(meta));
    },
    async replace(meta, ss) {
      const old = sounds.get(meta.id);
      for (const s of ss) samples.set(s.key, s.data);
      sounds.set(meta.id, clone(meta));
      if (!old) return;
      const still = new Set([...sounds.values()].flatMap((x) => x.sampleKeys));
      for (const k of old.sampleKeys) if (!still.has(k)) samples.delete(k);
    },
    async remove(id) {
      const m = sounds.get(id);
      sounds.delete(id);
      if (!m) return;
      const still = new Set([...sounds.values()].flatMap((x) => x.sampleKeys));
      for (const k of m.sampleKeys) if (!still.has(k)) samples.delete(k);
    },
    sampleCount: () => samples.size,
  };
}

// ---- IndexedDB ---------------------------------------------------------------------

const DB = 'lumora-producer-sounds';
const SOUNDS = 'sounds';
const SAMPLES = 'samples';

/**
 * The database of this device's sounds is shared with the Sound Designer's
 * patches (audio/synth/userPatches.ts). Version 2 makes every store whichever
 * of the two opens it first (version 1 made only its own, so the other's
 * store could be missing).
 */
export const SOUNDS_DB = DB;
export const SOUNDS_DB_VERSION = 2;
export function makeSoundStores(db: IDBDatabase) {
  if (!db.objectStoreNames.contains(SOUNDS)) db.createObjectStore(SOUNDS, { keyPath: 'id' });
  if (!db.objectStoreNames.contains(SAMPLES)) db.createObjectStore(SAMPLES, { keyPath: 'key' });
  if (!db.objectStoreNames.contains('patches')) db.createObjectStore('patches', { keyPath: 'id' });
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('Your sounds could not be read.'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    const fail = () => reject(isQuota(tx.error) ? new StorageFullError() : (tx.error ?? new Error('Your sounds could not be saved.')));
    tx.onerror = fail;
    tx.onabort = fail;
  });
}

export function indexedDbStore(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): SoundStore {
  let opening: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      if (!factory) {
        reject(new Error('This browser cannot keep sounds.'));
        return;
      }
      const r = factory.open(DB, SOUNDS_DB_VERSION);
      r.onupgradeneeded = () => makeSoundStores(r.result);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error('Your sounds could not be opened.'));
    });
    opening.catch(() => {
      opening = null;
    });
    return opening;
  };
  return {
    async list() {
      const db = await open();
      const all = await req(db.transaction(SOUNDS).objectStore(SOUNDS).getAll());
      return (all as unknown[]).filter(validMeta);
    },
    async get(id) {
      const db = await open();
      const m = await req(db.transaction(SOUNDS).objectStore(SOUNDS).get(id));
      return validMeta(m) ? m : undefined;
    },
    async samples(keys) {
      const db = await open();
      const store = db.transaction(SAMPLES).objectStore(SAMPLES);
      const rows = await Promise.all(keys.map((k) => req(store.get(k)) as Promise<StoredSample | undefined>));
      return rows.map((r, i) => {
        if (!r) throw new Error(`A sample of this sound is missing (${keys[i]}).`);
        return r.data;
      });
    },
    async put(list, ss) {
      const db = await open();
      const tx = db.transaction([SOUNDS, SAMPLES], 'readwrite');
      const finished = done(tx);
      try {
        for (const s of ss) tx.objectStore(SAMPLES).put(s);
        for (const m of list) tx.objectStore(SOUNDS).put(m);
      } catch (e) {
        tx.abort();
        await finished.catch(() => undefined);
        throw isQuota(e) ? new StorageFullError() : e;
      }
      await finished;
    },
    async update(meta) {
      const db = await open();
      const tx = db.transaction(SOUNDS, 'readwrite');
      tx.objectStore(SOUNDS).put(meta);
      await done(tx);
    },
    async replace(meta, ss) {
      const db = await open();
      const tx = db.transaction([SOUNDS, SAMPLES], 'readwrite');
      const finished = done(tx);
      try {
        const sounds = tx.objectStore(SOUNDS);
        const all = ((await req(sounds.getAll())) as unknown[]).filter(validMeta);
        const old = all.find((m) => m.id === meta.id);
        for (const s of ss) tx.objectStore(SAMPLES).put(s);
        sounds.put(meta);
        if (old) {
          const still = new Set([...all.filter((m) => m.id !== meta.id), meta].flatMap((m) => m.sampleKeys));
          for (const k of old.sampleKeys) if (!still.has(k)) tx.objectStore(SAMPLES).delete(k);
        }
      } catch (e) {
        try {
          tx.abort();
        } catch {
          // Ended already.
        }
        await finished.catch(() => undefined);
        throw isQuota(e) ? new StorageFullError() : e;
      }
      await finished;
    },
    async remove(id) {
      const db = await open();
      const tx = db.transaction([SOUNDS, SAMPLES], 'readwrite');
      const finished = done(tx);
      const sounds = tx.objectStore(SOUNDS);
      const all = ((await req(sounds.getAll())) as unknown[]).filter(validMeta);
      const me = all.find((m) => m.id === id);
      if (me) {
        const still = new Set(all.filter((m) => m.id !== id).flatMap((m) => m.sampleKeys));
        sounds.delete(id);
        for (const k of me.sampleKeys) if (!still.has(k)) tx.objectStore(SAMPLES).delete(k);
      }
      await finished;
    },
  };
}

// ---- Space on the device ------------------------------------------------------------

export interface SpaceInfo {
  /** Bytes the imported sounds take. */
  used: number;
  /** Bytes the browser says are still free for this app (undefined when it doesn't say). */
  free?: number;
}

export async function spaceInfo(store: SoundStore): Promise<SpaceInfo> {
  const used = (await store.list()).reduce((n, m) => n + (m.bytes || 0), 0);
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.quota !== undefined && est.usage !== undefined) return { used, free: Math.max(0, est.quota - est.usage) };
  } catch {
    // Not available here.
  }
  return { used, free: undefined };
}

/** Bytes as people read them ("12.4 MB"). */
export function formatBytes(n: number): string {
  if (n < 1000) return `${n} bytes`;
  if (n < 1e6) return `${Math.round(n / 1e3)} KB`;
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
  return `${(n / 1e9).toFixed(1)} GB`;
}

/** The app's own category for an imported sound (where the sound lists put it). */
export function appCategory(m: Pick<UserSoundMeta, 'category' | 'drums'>) {
  return m.drums ? ('Drum kits' as const) : APP_CATEGORY[m.category];
}
