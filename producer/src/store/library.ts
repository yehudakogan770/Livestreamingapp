// The beat library on this device: every style, kept in the browser's own
// database (IndexedDB), saved a moment after each change. The browser is
// asked to keep it for good (not cleared when the disk is low), and each
// save also keeps the previous version, so a bad change can be undone even
// after reopening. Styles can also be saved as files (.lumbeat) as a backup.

import type { Style } from '../model';
import { repairStyle } from '../formats/project';

const DB = 'lumora-producer';
const STYLES = 'styles';
const BACKUPS = 'backups';
/** Earlier versions kept for each style. */
const KEEP_BACKUPS = 20;

export interface StyleSummary {
  id: string;
  name: string;
  tempo: number;
  updated: number;
  sections: number;
}

export interface Backup {
  /** `${styleId}:${time}` */
  key: string;
  styleId: string;
  time: number;
  style: Style;
}

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser cannot keep files.'));
      return;
    }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STYLES)) db.createObjectStore(STYLES, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(BACKUPS)) {
        const b = db.createObjectStore(BACKUPS, { keyPath: 'key' });
        b.createIndex('styleId', 'styleId');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('The library could not be opened.'));
  });
  opening.catch(() => {
    opening = null;
  });
  return opening;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('The library could not be saved.'));
    tx.onabort = () => reject(tx.error ?? new Error('The library could not be saved.'));
  });
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('The library could not be read.'));
  });
}

/** Ask the browser to keep the library even when the disk is low. */
export async function keepForGood(): Promise<boolean> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

/** Every style, newest first (summaries only). */
export async function listStyles(): Promise<StyleSummary[]> {
  const db = await open();
  const all = await result(db.transaction(STYLES).objectStore(STYLES).getAll());
  return all
    .map((raw) => repairStyle(raw))
    .filter((s): s is Style => s !== null)
    .map((s) => ({
      id: s.id,
      name: s.name,
      tempo: s.tempo,
      updated: s.updated,
      sections: Object.keys(s.sections).length,
    }))
    .sort((a, b) => b.updated - a.updated);
}

export async function loadStyle(id: string): Promise<Style | null> {
  const db = await open();
  const raw = await result(db.transaction(STYLES).objectStore(STYLES).get(id));
  return raw ? repairStyle(raw) : null;
}

/**
 * Save `style`. The version it replaces is kept as a backup (at most one a
 * minute, the last KEEP_BACKUPS of them).
 */
export async function saveStyle(style: Style): Promise<void> {
  await put(style);
  forgetDeleted([style.id]);
  changed({ kind: 'saved', id: style.id });
}

async function put(style: Style): Promise<void> {
  const db = await open();
  const tx = db.transaction([STYLES, BACKUPS], 'readwrite');
  const styles = tx.objectStore(STYLES);
  const backups = tx.objectStore(BACKUPS);
  const before = (await result(styles.get(style.id))) as Style | undefined;
  styles.put(style);
  if (before) {
    const keys = (await result(backups.index('styleId').getAllKeys(style.id))) as string[];
    const times = keys.map((k) => Number(k.split(':').pop())).sort((a, b) => a - b);
    const last = times[times.length - 1] ?? 0;
    if (before.updated - last >= 60_000) {
      backups.put({ key: `${style.id}:${before.updated}`, styleId: style.id, time: before.updated, style: before });
      times.push(before.updated);
    }
    for (const t of times.slice(0, Math.max(0, times.length - KEEP_BACKUPS))) backups.delete(`${style.id}:${t}`);
  }
  await done(tx);
}

/** What a delete took away: enough to bring the style back (restoreStyle). */
export interface DeletedStyle {
  style: Style;
  backups: Backup[];
}

/** Delete a style and its earlier versions; gives back what restoreStyle needs to undo it (null: there was no such style). */
export async function deleteStyle(id: string): Promise<DeletedStyle | null> {
  const db = await open();
  const tx = db.transaction([STYLES, BACKUPS]);
  const style = (await result(tx.objectStore(STYLES).get(id))) as Style | undefined;
  const backups = ((await result(tx.objectStore(BACKUPS).index('styleId').getAll(id))) ?? []) as Backup[];
  await remove(id);
  // Remembered so the delete reaches the account (and the person's other devices).
  markDeleted(id);
  changed({ kind: 'deleted', id });
  return style ? { style, backups } : null;
}

/** Undo a delete: the style comes back as it was, with its earlier versions. */
export async function restoreStyle(d: DeletedStyle): Promise<void> {
  const db = await open();
  const tx = db.transaction([STYLES, BACKUPS], 'readwrite');
  tx.objectStore(STYLES).put(d.style);
  for (const b of d.backups) tx.objectStore(BACKUPS).put(b);
  await done(tx);
  forgetDeleted([d.style.id]);
  // Counts as a change made here, so the account has it again too.
  changed({ kind: 'saved', id: d.style.id });
}

async function remove(id: string): Promise<void> {
  const db = await open();
  const tx = db.transaction([STYLES, BACKUPS], 'readwrite');
  tx.objectStore(STYLES).delete(id);
  const keys = (await result(tx.objectStore(BACKUPS).index('styleId').getAllKeys(id))) as string[];
  for (const k of keys) tx.objectStore(BACKUPS).delete(k);
  await done(tx);
}

// ---- For syncing with the account (store/cloud.ts) ----------------------------

export interface LocalChange {
  kind: 'saved' | 'deleted';
  id: string;
}

const changeListeners = new Set<(c: LocalChange) => void>();

/** Called after each save or delete made on this device (not the ones a sync makes). */
export function onLocalChange(f: (c: LocalChange) => void): () => void {
  changeListeners.add(f);
  return () => changeListeners.delete(f);
}

function changed(c: LocalChange) {
  for (const f of changeListeners) {
    try {
      f(c);
    } catch {
      // A listener's trouble never stops a save.
    }
  }
}

/** A version that came from the account: saved like any other (the one it replaces is kept as a backup), without counting as a change made here. */
export async function saveSyncedStyle(style: Style): Promise<void> {
  await put(style);
  forgetDeleted([style.id]);
}

/** Deleted on another device: deleted here too, without counting as a delete made here. */
export async function deleteSyncedStyle(id: string): Promise<void> {
  await remove(id);
}

const DELETED_KEY = 'lumora.producer.deleted';
/** Delete markers kept at most (the oldest are let go). */
const KEEP_DELETED = 5000;

/** Styles deleted on this device that the account has not heard about yet (id → when). */
export function deletedStyles(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(DELETED_KEY) ?? '{}') as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'number') out[k] = v;
    return out;
  } catch {
    return {};
  }
}

function writeDeleted(d: Record<string, number>) {
  try {
    const entries = Object.entries(d);
    if (entries.length === 0) localStorage.removeItem(DELETED_KEY);
    else localStorage.setItem(DELETED_KEY, JSON.stringify(Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, KEEP_DELETED))));
  } catch {
    // Not remembered: at worst the style comes back from the account.
  }
}

function markDeleted(id: string) {
  writeDeleted({ ...deletedStyles(), [id]: Date.now() });
}

/** The account has heard about these deletes (or the styles are back). */
export function forgetDeleted(ids: string[]): void {
  const d = deletedStyles();
  if (!ids.some((id) => id in d)) return;
  for (const id of ids) delete d[id];
  writeDeleted(d);
}

/** The earlier versions of a style, newest first. */
export async function listBackups(id: string): Promise<Backup[]> {
  const db = await open();
  const all = (await result(db.transaction(BACKUPS).objectStore(BACKUPS).index('styleId').getAll(id))) as Backup[];
  return all
    .map((b) => ({ ...b, style: repairStyle(b.style) }))
    .filter((b): b is Backup => b.style !== null)
    .sort((a, b) => b.time - a.time);
}
