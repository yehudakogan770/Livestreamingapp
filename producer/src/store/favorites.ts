// Favorites, starred on this device: sounds and kits, loops, FX, audio loops and one-shots, your styles,
// starting styles and templates. Kept in the browser's storage by kind; the
// pickers show a Favorites filter.

import { useSyncExternalStore } from 'react';

export type FavoriteKind = 'sound' | 'loop' | 'fx' | 'audio' | 'style' | 'genre' | 'template';

/** Sounds keep the key they always had (favorites starred before this stay). */
const KEYS: Record<FavoriteKind, string> = {
  sound: 'lumora.producer.favoriteVoices',
  loop: 'lumora.producer.favoriteLoops',
  fx: 'lumora.producer.favoriteFx',
  audio: 'lumora.producer.favoriteAudio',
  style: 'lumora.producer.favoriteStyles',
  genre: 'lumora.producer.favoriteGenres',
  template: 'lumora.producer.favoriteTemplates',
};

const cache = new Map<FavoriteKind, readonly string[]>();
const listeners = new Set<() => void>();

function read(kind: FavoriteKind): readonly string[] {
  const kept = cache.get(kind);
  if (kept) return kept;
  let list: string[] = [];
  try {
    const v = JSON.parse(localStorage.getItem(KEYS[kind]) ?? '[]') as unknown;
    if (Array.isArray(v)) list = [...new Set(v.filter((x): x is string => typeof x === 'string'))];
  } catch {
    // Nothing kept, or not readable: none yet.
  }
  cache.set(kind, list);
  return list;
}

/** The ids starred, in the order they were starred. */
export function favorites(kind: FavoriteKind): readonly string[] {
  return read(kind);
}

export function isFavorite(kind: FavoriteKind, id: string): boolean {
  return read(kind).includes(id);
}

export function setFavorites(kind: FavoriteKind, ids: readonly string[]): void {
  const list = [...new Set(ids)];
  cache.set(kind, list);
  try {
    localStorage.setItem(KEYS[kind], JSON.stringify(list));
  } catch {
    // Not kept (private window): they last while the app is open.
  }
  for (const l of listeners) l();
}

/** Star or unstar; returns whether it is a favorite now. */
export function toggleFavorite(kind: FavoriteKind, id: string): boolean {
  const list = read(kind);
  const on = !list.includes(id);
  setFavorites(kind, on ? [...list, id] : list.filter((x) => x !== id));
  return on;
}

/** Read again from storage (another window changed them). */
export function reloadFavorites(): void {
  cache.clear();
  for (const l of listeners) l();
}

if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key && Object.values(KEYS).includes(e.key)) reloadFavorites();
  });

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The favorites of a kind, re-rendering when they change. */
export function useFavorites(kind: FavoriteKind): readonly string[] {
  return useSyncExternalStore(
    subscribe,
    () => read(kind),
    () => read(kind),
  );
}
