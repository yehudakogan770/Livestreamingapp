// A small keyed store on this device: IndexedDB in the app, a Map in tests.
// Version history and templates each keep their records in one of these,
// in a database of their own (the library's database is left as it is).

export interface Kept<T extends { key: string }> {
  all(): Promise<T[]>;
  /** The items whose key starts with `prefix`. */
  list(prefix: string): Promise<T[]>;
  get(key: string): Promise<T | undefined>;
  put(item: T): Promise<void>;
  delete(keys: readonly string[]): Promise<void>;
}

export function idbKept<T extends { key: string }>(dbName: string): Kept<T> {
  const STORE = 'items';
  let opening: Promise<IDBDatabase> | null = null;
  const open = () => {
    if (opening) return opening;
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('This browser cannot keep files.'));
        return;
      }
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Could not open the store on this device.'));
    });
    opening.catch(() => {
      opening = null;
    });
    return opening;
  };
  const result = <R>(req: IDBRequest<R>) =>
    new Promise<R>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Could not read from this device.'));
    });
  const done = (tx: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Could not save on this device.'));
      tx.onabort = () => reject(tx.error ?? new Error('Could not save on this device.'));
    });
  return {
    async all() {
      const db = await open();
      return (await result(db.transaction(STORE).objectStore(STORE).getAll())) as T[];
    },
    async list(prefix) {
      const db = await open();
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      return (await result(db.transaction(STORE).objectStore(STORE).getAll(range))) as T[];
    },
    async get(key) {
      const db = await open();
      return (await result(db.transaction(STORE).objectStore(STORE).get(key))) as T | undefined;
    },
    async put(item) {
      const db = await open();
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(item);
      await done(tx);
    },
    async delete(keys) {
      if (!keys.length) return;
      const db = await open();
      const tx = db.transaction(STORE, 'readwrite');
      for (const k of keys) tx.objectStore(STORE).delete(k);
      await done(tx);
    },
  };
}

export function memoryKept<T extends { key: string }>(): Kept<T> {
  const items = new Map<string, T>();
  const clone = <X>(x: X): X => structuredClone(x);
  return {
    async all() {
      return [...items.values()].map(clone);
    },
    async list(prefix) {
      return [...items.values()].filter((v) => v.key.startsWith(prefix)).map(clone);
    },
    async get(key) {
      const v = items.get(key);
      return v && clone(v);
    },
    async put(item) {
      items.set(item.key, clone(item));
    },
    async delete(keys) {
      for (const k of keys) items.delete(k);
    },
  };
}
