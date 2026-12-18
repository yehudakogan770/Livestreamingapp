// Song mode's audio (recorded takes and imported sound files) kept on this
// device: in the browser's own database (IndexedDB, also in the desktop
// app's WebView), in a database of its own. A style's audio tracks name
// each piece by id; account sync carries only those ids. A project file
// (.lumbeat) carries the audio itself, so a song moves to another device
// whole (app/files.ts).
//
// Each piece is kept as a file: a recording as a WAV file (24-bit), an
// imported file as it came (MP3, OGG, FLAC, WAV …), decoded when played.

export interface StoredAudio {
  /** "au-<uuid>". */
  id: string;
  /** Where it came from ("Lead vocal take 2", "guitar.wav"). */
  name: string;
  /** Its media type ("audio/wav", "audio/mpeg" …). */
  type: string;
  bytes: Uint8Array;
  created: number;
}

/** Where the audio is kept (IndexedDB in the app, in memory in tests). */
export interface AudioStore {
  get(id: string): Promise<StoredAudio | undefined>;
  put(a: StoredAudio): Promise<void>;
  remove(id: string): Promise<void>;
}

const DB = 'lumora-producer-audio';
const STORE = 'audio';

export const AUDIO_PREFIX = 'au-';

export function newAudioId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  const u = c?.randomUUID ? c.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${AUDIO_PREFIX}${u}`;
}

/** The device's storage is full. */
export class AudioStorageFullError extends Error {
  constructor() {
    super('There isn’t enough space on this device to keep this audio. Free some space (here or in other apps) and try again.');
    this.name = 'AudioStorageFullError';
  }
}

function isQuota(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name ?? '';
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || /quota/i.test(String((e as Error | null)?.message ?? ''));
}

function valid(x: unknown): x is StoredAudio {
  const r = x as StoredAudio | null;
  return !!r && typeof r.id === 'string' && r.bytes instanceof Uint8Array;
}

export function indexedDbAudioStore(factory: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): AudioStore {
  let opening: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => {
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      if (!factory) return reject(new Error('This browser cannot keep audio.'));
      const r = factory.open(DB, 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error('The audio could not be opened.'));
    });
    opening.catch(() => {
      opening = null;
    });
    return opening;
  };
  const write = async (fn: (s: IDBObjectStore) => void) => {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(STORE, 'readwrite');
        fn(tx.objectStore(STORE));
      } catch (e) {
        return reject(isQuota(e) ? new AudioStorageFullError() : e);
      }
      tx.oncomplete = () => resolve();
      const fail = () => reject(isQuota(tx.error) ? new AudioStorageFullError() : (tx.error ?? new Error('The audio could not be saved.')));
      tx.onerror = fail;
      tx.onabort = fail;
    });
  };
  return {
    async get(id) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const r = db.transaction(STORE).objectStore(STORE).get(id);
        r.onsuccess = () => resolve(valid(r.result) ? r.result : undefined);
        r.onerror = () => reject(r.error ?? new Error('The audio could not be read.'));
      });
    },
    put: (a) => write((s) => void s.put(a)),
    remove: (id) => write((s) => void s.delete(id)),
  };
}

/** A store in memory (tests, and browsers without a database). */
export function memoryAudioStore(): AudioStore {
  const m = new Map<string, StoredAudio>();
  return {
    get: async (id) => {
      const a = m.get(id);
      return a && { ...a, bytes: a.bytes.slice() };
    },
    put: async (a) => void m.set(a.id, { ...a, bytes: a.bytes.slice() }),
    remove: async (id) => void m.delete(id),
  };
}

let store: AudioStore | null = null;

export function audioStore(): AudioStore {
  return (store ??= typeof indexedDB === 'undefined' ? memoryAudioStore() : indexedDbAudioStore());
}

/** Use another store (tests). */
export function setAudioStore(s: AudioStore | null) {
  store = s;
}

/** The media type of a sound file from its name (for files whose type the browser doesn't say). */
export function audioType(name: string, given = ''): string {
  if (given.startsWith('audio/')) return given;
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const types: Record<string, string> = {
    wav: 'audio/wav',
    wave: 'audio/wav',
    mp3: 'audio/mpeg',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    opus: 'audio/ogg',
    flac: 'audio/flac',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    aif: 'audio/aiff',
    aiff: 'audio/aiff',
    webm: 'audio/webm',
  };
  return types[ext] ?? 'application/octet-stream';
}

/** File types the audio tracks open (for a file picker's accept). */
export const AUDIO_ACCEPT = '.wav,.wave,.mp3,.ogg,.oga,.opus,.flac,.m4a,.aac,.aif,.aiff,.webm,audio/*';

// ---- In a project file -------------------------------------------------------------------

/** A piece of audio as a project file carries it (the bytes as base64). */
export interface ProjectAudio {
  id: string;
  name: string;
  type: string;
  data: string;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** The audio `ids` from the store, for a project file (pieces not on this device are left out). */
export async function packAudio(ids: readonly string[], s: AudioStore = audioStore()): Promise<ProjectAudio[]> {
  const out: ProjectAudio[] = [];
  for (const id of ids) {
    const a = await s.get(id).catch(() => undefined);
    if (a) out.push({ id: a.id, name: a.name, type: a.type, data: toBase64(a.bytes) });
  }
  return out;
}

/** A project file's audio, checked (anything not a piece of audio is left out). */
export function readProjectAudio(x: unknown): ProjectAudio[] {
  if (!Array.isArray(x)) return [];
  return x.filter(
    (a): a is ProjectAudio =>
      typeof a === 'object' && a !== null && typeof a.id === 'string' && /^[\w-]{1,100}$/.test(a.id) && typeof a.data === 'string' && typeof a.name === 'string' && typeof a.type === 'string',
  );
}

/** Keep a project file's audio on this device (a piece already here is left as it is). Returns how many were added. */
export async function adoptAudio(list: readonly ProjectAudio[], s: AudioStore = audioStore()): Promise<number> {
  let added = 0;
  for (const a of list) {
    if (await s.get(a.id).catch(() => undefined)) continue;
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(a.data);
    } catch {
      continue;
    }
    await s.put({ id: a.id, name: a.name.slice(0, 120), type: a.type.slice(0, 60), bytes, created: Date.now() });
    added++;
  }
  return added;
}
