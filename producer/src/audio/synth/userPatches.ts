// The sounds made in the Sound Designer ("My sounds"): synth patches kept on
// this device (the browser's database), with ids "p-<uuid>", listed in Voice
// Selection beside the built-in presets and played by the same engine, so they
// work in styles, songs, Live and every export. A style that uses one carries
// a copy of it when it syncs with the account (store/stylePatches.ts), so it
// plays the same on another device.
//
// The Sound Designer's sound being edited is a "draft" (setDraft): played
// under its own id while the knobs turn, never kept or listed.

import type { SoundCategory } from '../types';
import type { Group } from './archetypes';
import { parsePatch, serializePatch } from './params';
import type { Patch } from './patch';
import { makeSoundStores, SOUNDS_DB, SOUNDS_DB_VERSION } from '../../store/userSounds';

export interface UserPatch {
  id: string;
  name: string;
  /** The Voice Selection group it is listed under. */
  group: Group;
  patch: Patch;
  /** The preset (y-…) or sound it started from, if any. */
  basedOn?: string;
  created: number;
  updated: number;
}

/** Where kept sounds live (the browser's database; a plain map in tests). */
export interface PatchStore {
  all(): Promise<UserPatch[]>;
  put(p: UserPatch): Promise<void>;
  delete(id: string): Promise<void>;
}

export const isUserPatchId = (id: string) => /^p-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);

/** A new sound's id. */
export function newPatchId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return `p-${c.randomUUID()}`;
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `p-${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}

/** The keyboard voice (General MIDI program) and the app's category for each group: what a style exports. */
export const GROUP_VOICE: Record<Group, { program: number; category: SoundCategory }> = {
  'Synth Lead': { program: 81, category: 'Synth lead' },
  'Synth Pad': { program: 88, category: 'Pad' },
  Pluck: { program: 81, category: 'Synth lead' },
  'Synth Bass': { program: 38, category: 'Bass' },
  'Synth Brass': { program: 62, category: 'Synth brass' },
  'Synth Strings': { program: 50, category: 'Strings' },
  'Keys & Bells': { program: 14, category: 'Bells' },
  'Arp & Sequence': { program: 81, category: 'Synth lead' },
  'FX & Risers': { program: 102, category: 'FX' },
  'Chords & Stabs': { program: 81, category: 'Synth lead' },
  Brass: { program: 61, category: 'Brass' },
  Strings: { program: 48, category: 'Strings' },
  Bass: { program: 38, category: 'Bass' },
};

// ---- The store ---------------------------------------------------------------------

const DB = SOUNDS_DB;
const STORE = 'patches';

function idbStore(): PatchStore {
  let opening: Promise<IDBDatabase> | null = null;
  const open = () =>
    (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('This browser cannot keep sounds.'));
      // Shared with the imported sounds (store/userSounds.ts), which make every store of it.
      const req = indexedDB.open(DB, SOUNDS_DB_VERSION);
      req.onupgradeneeded = () => makeSoundStores(req.result);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Your sounds could not be opened.'));
    }));
  const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const r = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(r.result);
      t.onerror = () => reject(t.error ?? new Error('Your sounds could not be saved.'));
      t.onabort = () => reject(t.error ?? new Error('Your sounds could not be saved.'));
    });
  };
  return {
    all: () => tx('readonly', (s) => s.getAll() as IDBRequest<UserPatch[]>),
    put: async (p) => void (await tx('readwrite', (s) => s.put(p))),
    delete: async (id) => void (await tx('readwrite', (s) => s.delete(id))),
  };
}

/** A store in memory (tests, and browsers without a database). */
export function memoryPatchStore(): PatchStore {
  const m = new Map<string, UserPatch>();
  return {
    all: async () => [...m.values()].map((p) => JSON.parse(JSON.stringify(p)) as UserPatch),
    put: async (p) => void m.set(p.id, JSON.parse(JSON.stringify(p)) as UserPatch),
    delete: async (id) => void m.delete(id),
  };
}

let store: PatchStore | null = null;
const list = new Map<string, UserPatch>();
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function db(): PatchStore {
  if (!store) {
    store = typeof indexedDB === 'undefined' ? memoryPatchStore() : idbStore();
  }
  return store;
}

function emit() {
  for (const f of listeners) f();
}

/** Use another store (tests). Forgets the list. */
export function setPatchStore(s: PatchStore | null) {
  store = s;
  list.clear();
  drafts.clear();
  loading = null;
}

/** A kept sound checked and repaired (null: not a sound). */
export function repairUserPatch(x: unknown): UserPatch | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== 'string' || !isUserPatchId(o.id)) return null;
  let patch: Patch;
  try {
    patch = parsePatch(o.patch);
  } catch {
    return null;
  }
  const group = typeof o.group === 'string' && o.group in GROUP_VOICE ? (o.group as Group) : 'Synth Lead';
  const now = Date.now();
  const created = typeof o.created === 'number' && Number.isFinite(o.created) ? o.created : now;
  return {
    id: o.id,
    name: (typeof o.name === 'string' ? o.name.trim().slice(0, 40) : '') || 'My Sound',
    group,
    patch,
    ...(typeof o.basedOn === 'string' && /^[a-z]-[a-z0-9-]+$/.test(o.basedOn) ? { basedOn: o.basedOn } : {}),
    created,
    updated: typeof o.updated === 'number' && Number.isFinite(o.updated) ? o.updated : created,
  };
}

/** Read the kept sounds (once; later calls wait for the same reading). */
export function loadUserPatches(): Promise<void> {
  loading ??= db()
    .all()
    .then((all) => {
      for (const x of all) {
        const p = repairUserPatch(x);
        if (p) list.set(p.id, p);
      }
      emit();
    })
    .catch(() => {
      // Nothing kept, or no database: the list starts empty.
    });
  return loading;
}

export function userPatches(): UserPatch[] {
  return [...list.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function userPatch(id: string): UserPatch | undefined {
  return list.get(id);
}

export function onUserPatchesChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Keep `p` (a new sound or a change to one); its patch is checked on the way in. */
export async function saveUserPatch(p: UserPatch): Promise<UserPatch> {
  const clean = repairUserPatch({ ...p, patch: serializePatch(p.patch) });
  if (!clean) throw new Error('This sound could not be saved.');
  await loadUserPatches();
  list.set(clean.id, clean);
  emit();
  await db().put(clean);
  return clean;
}

export async function deleteUserPatch(id: string): Promise<void> {
  await loadUserPatches();
  list.delete(id);
  emit();
  await db().delete(id);
}

/**
 * Sounds that came with a style (from the account or a file): each one this
 * device doesn't have, or has an older version of, is kept. Returns how many changed.
 */
export async function adoptUserPatches(items: unknown[]): Promise<number> {
  await loadUserPatches();
  let n = 0;
  for (const x of items) {
    const p = repairUserPatch(x);
    if (!p) continue;
    const mine = list.get(p.id);
    if (mine && mine.updated >= p.updated) continue;
    list.set(p.id, p);
    await db().put(p);
    n++;
  }
  if (n) emit();
  return n;
}

// ---- The sound being edited ----------------------------------------------------------

/** The Sound Designer's sound while it is edited, by id (played, never kept or listed). */
const drafts = new Map<string, UserPatch>();

/** The id the Sound Designer plays its sound under while it is edited. */
export const DRAFT_ID = 'p-draft';

export function setDraft(p: UserPatch | null, id = DRAFT_ID) {
  if (p) drafts.set(id, { ...p, id });
  else drafts.delete(id);
}

export function draftPatch(id = DRAFT_ID): UserPatch | undefined {
  return drafts.get(id);
}

/** A kept sound or the draft under `id`. */
export function playablePatch(id: string): UserPatch | undefined {
  return drafts.get(id) ?? list.get(id);
}
