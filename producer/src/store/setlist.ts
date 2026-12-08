// The set list for Play live: styles of the library in the order of the show,
// with Previous and Next to go from one to the next on stage. Kept on this
// device (it is a list of the library's style ids).

import { useSyncExternalStore } from 'react';

const KEY = 'lumora.producer.setList';
const listeners = new Set<() => void>();
let list: string[] | null = null;

function read(): string[] {
  if (list) return list;
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    list = Array.isArray(raw) ? cleanSetList(raw) : [];
  } catch {
    list = [];
  }
  return list;
}

/** The ids of a set list as read from anywhere: strings only, each once, at most 200. */
export function cleanSetList(x: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const v of x) if (typeof v === 'string' && v && v.length <= 100 && !out.includes(v)) out.push(v);
  return out.slice(0, 200);
}

export function getSetList(): string[] {
  return read();
}

export function setSetList(ids: readonly string[]) {
  list = cleanSetList(ids);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Not kept: the list lasts until the page closes.
  }
  for (const l of listeners) l();
}

export function useSetList(): string[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    () => [],
  );
}

/** The id `step` places from `current` in `ids` (−1: previous, 1: next), or null at either end. */
export function stepSetList(ids: readonly string[], current: string | null, step: number): string | null {
  const i = current ? ids.indexOf(current) : -1;
  if (i < 0) return step > 0 ? (ids[0] ?? null) : null;
  return ids[i + step] ?? null;
}

/** `ids` with the entry at `from` moved to `to`. */
export function moveInSetList(ids: readonly string[], from: number, to: number): string[] {
  const out = [...ids];
  if (from < 0 || from >= out.length || to < 0 || to >= out.length) return out;
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x!);
  return out;
}
