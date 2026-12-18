// Words taught on this device ("Teach a word"): kept in the browser's
// database, never sent anywhere. A plain list in memory where there is no
// database (tests, private windows).

import type { TaughtWord } from './understand';

export interface WordStore {
  all(): Promise<TaughtWord[]>;
  put(t: TaughtWord): Promise<void>;
  delete(word: string): Promise<void>;
}

const DB = 'lumora-producer-words';
const STORE = 'words';

function idbStore(): WordStore {
  let db: Promise<IDBDatabase> | null = null;
  const open = () =>
    (db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'word' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Your words could not be opened.'));
    }));
  const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const d = await open();
    return new Promise<T>((resolve, reject) => {
      const t = d.transaction(STORE, mode);
      const r = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(r.result);
      t.onerror = () => reject(t.error ?? new Error('Your words could not be saved.'));
      t.onabort = () => reject(t.error ?? new Error('Your words could not be saved.'));
    });
  };
  return {
    all: () => tx('readonly', (s) => s.getAll() as IDBRequest<TaughtWord[]>),
    put: async (t) => void (await tx('readwrite', (s) => s.put(t))),
    delete: async (w) => void (await tx('readwrite', (s) => s.delete(w))),
  };
}

export function memoryWordStore(): WordStore {
  const m = new Map<string, TaughtWord>();
  return {
    all: async () => [...m.values()],
    put: async (t) => void m.set(t.word, t),
    delete: async (w) => void m.delete(w),
  };
}

let store: WordStore | null = null;
let list: TaughtWord[] = [];
let loading: Promise<TaughtWord[]> | null = null;
const listeners = new Set<() => void>();

function theStore(): WordStore {
  return (store ??= typeof indexedDB === 'undefined' ? memoryWordStore() : idbStore());
}

/** Use another store (tests). */
export function setWordStore(s: WordStore | null) {
  store = s;
  list = [];
  loading = null;
}

const emit = () => listeners.forEach((f) => f());

/** The taught words (loads them the first time). */
export function loadTaughtWords(): Promise<TaughtWord[]> {
  return (loading ??= theStore()
    .all()
    .catch(() => [] as TaughtWord[])
    .then((all) => {
      list = all.filter((t) => t && typeof t.word === 'string').sort((a, b) => a.word.localeCompare(b.word));
      emit();
      return list;
    }));
}

export const taughtWords = (): readonly TaughtWord[] => list;

export function onTaughtWords(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** The form a word is kept under. */
export const wordKey = (w: string) => w.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 40);

export async function teachWord(t: Omit<TaughtWord, 'taught' | 'word'> & { word: string }): Promise<void> {
  await loadTaughtWords();
  const word = wordKey(t.word);
  if (!word) return;
  const entry: TaughtWord = { ...t, word, taught: Date.now() };
  list = [...list.filter((x) => x.word !== word), entry].sort((a, b) => a.word.localeCompare(b.word));
  emit();
  await theStore().put(entry);
}

export async function forgetWord(word: string): Promise<void> {
  await loadTaughtWords();
  list = list.filter((x) => x.word !== word);
  emit();
  await theStore().delete(word);
}
