// Your templates, kept on this device (IndexedDB, never uploaded).

import { repairStyle } from '../formats/project';
import type { UserTemplate } from '../app/templates';
import { idbKept, type Kept } from './kept';

let store: Kept<UserTemplate> = idbKept<UserTemplate>('lumora-producer-templates');

/** Tests: keep templates somewhere else. */
export function setTemplateStore(s: Kept<UserTemplate>) {
  store = s;
}

const listeners = new Set<() => void>();
export function onTemplatesChange(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
const changed = () => {
  for (const l of listeners) l();
};

/** Your templates, newest first (any that can't be read are left out). */
export async function listTemplates(): Promise<UserTemplate[]> {
  const all = await store.all();
  return all
    .map((t) => {
      const style = repairStyle(t.style);
      return style ? { ...t, style } : null;
    })
    .filter((t): t is UserTemplate => t !== null)
    .sort((a, b) => b.created - a.created);
}

export async function saveTemplate(t: UserTemplate): Promise<void> {
  await store.put(t);
  changed();
}

export async function deleteTemplate(key: string): Promise<void> {
  await store.delete([key]);
  changed();
}

export async function renameTemplate(key: string, name: string): Promise<void> {
  const t = await store.get(key);
  const clean = name.trim();
  if (!t || !clean) return;
  await store.put({ ...t, name: clean });
  changed();
}
