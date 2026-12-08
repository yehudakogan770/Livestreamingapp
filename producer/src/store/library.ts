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

export async function deleteStyle(id: string): Promise<void> {
  const db = await open();
  const tx = db.transaction([STYLES, BACKUPS], 'readwrite');
  tx.objectStore(STYLES).delete(id);
  const keys = (await result(tx.objectStore(BACKUPS).index('styleId').getAllKeys(id))) as string[];
  for (const k of keys) tx.objectStore(BACKUPS).delete(k);
  await done(tx);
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
