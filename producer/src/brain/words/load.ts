// The word model file, shipped with the app (kept for offline use like the
// rest of the app) and read once, the first time it is needed.

import url from '../weights/words.bin?url';
import { loadWordModel, type WordModel } from './model';

let model: Promise<WordModel | null> | null = null;

/** The word model, or null if it could not be read (the rules then read alone). */
export function loadWords(): Promise<WordModel | null> {
  return (model ??= fetch(url)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((b) => loadWordModel(new Uint8Array(b)))
    .catch(() => null));
}
