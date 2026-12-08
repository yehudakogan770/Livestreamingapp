// The player's list of keyboard voices ("On my keyboard" in the sound
// browser): the numbers of a voice of the keyboard (Expansion voices too)
// under a name of their choosing. Kept on this device. A style keeps only
// the sound id, which carries the numbers (audio/keyboardVoice.ts), so it
// plays and saves the same on any device; the names are for this list.

import { useSyncExternalStore } from 'react';
import { keyboardVoiceId, keyboardVoiceInfo, parseKeyboardVoice, type KeyboardVoiceRef } from '../audio/keyboardVoice';
import type { SoundInfo } from '../audio/types';

export interface SavedKeyboardVoice {
  id: string;
  name: string;
}

const KEY = 'lumora.producer.keyboardVoices';
const listeners = new Set<() => void>();
let list: SavedKeyboardVoice[] | null = null;

/** Only well-formed entries, each id once. */
export function cleanKeyboardVoices(raw: unknown): SavedKeyboardVoice[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SavedKeyboardVoice[] = [];
  for (const e of raw) {
    if (!e || typeof e !== 'object') continue;
    const { id, name } = e as Record<string, unknown>;
    if (typeof id !== 'string' || !parseKeyboardVoice(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: typeof name === 'string' ? name.slice(0, 60) : '' });
  }
  return out;
}

function read(): SavedKeyboardVoice[] {
  if (list) return list;
  try {
    list = cleanKeyboardVoices(JSON.parse(localStorage.getItem(KEY) ?? '[]'));
  } catch {
    list = [];
  }
  return list;
}

function write(next: SavedKeyboardVoice[]) {
  list = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Not kept (private browsing, storage full): the list still works until the page closes.
  }
  for (const l of listeners) l();
}

export function keyboardVoices(): SavedKeyboardVoice[] {
  return read();
}

export function onKeyboardVoices(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The list, kept up to date in a component. */
export function useKeyboardVoices(): SavedKeyboardVoice[] {
  return useSyncExternalStore(onKeyboardVoices, read, read);
}

/** Add a voice (or rename it, when its numbers are in the list already). Returns its sound id. */
export function saveKeyboardVoice(v: KeyboardVoiceRef, name: string): string {
  const id = keyboardVoiceId(v);
  const clean = name.trim().slice(0, 60);
  const cur = read();
  const at = cur.findIndex((e) => e.id === id);
  write(at >= 0 ? cur.map((e, i) => (i === at ? { id, name: clean } : e)) : [...cur, { id, name: clean }]);
  return id;
}

export function removeKeyboardVoice(id: string) {
  write(read().filter((e) => e.id !== id));
}

/** The name given to keyboard voice `id` here, or one made from its numbers. */
export function keyboardVoiceName(id: string): string {
  const saved = read().find((e) => e.id === id);
  return keyboardVoiceInfo(id, saved?.name)?.name ?? id;
}

/**
 * The keyboard voices as sounds, for the sound browser's "On my keyboard"
 * group: the saved ones, plus `also` (the sounds the open style uses that are
 * not in the list, e.g. a style made on another device).
 */
export function keyboardVoiceSounds(also: readonly string[] = []): SoundInfo[] {
  const saved = read();
  const out = saved.map((e) => keyboardVoiceInfo(e.id, e.name)!);
  for (const id of also) if (!saved.some((e) => e.id === id)) {
    const info = keyboardVoiceInfo(id);
    if (info && !out.some((o) => o.id === id)) out.push(info);
  }
  return out;
}
