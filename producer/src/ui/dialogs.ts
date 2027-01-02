// The app-wide dialogs, opened from anywhere (the top bar, the More sheet,
// the library, the command search, a shortcut) and shown by DialogHost.
// One at a time: opening one closes the one before.

import { useSyncExternalStore } from 'react';
import type { SectionId } from '../model';

export type AppDialog =
  | { kind: 'commands'; ask?: boolean }
  | { kind: 'fx-words'; target?: string }
  | { kind: 'shortcuts' }
  | { kind: 'history'; styleId?: string; name?: string }
  | { kind: 'templates' }
  | { kind: 'save-template' }
  | { kind: 'sampler' }
  | { kind: 'loops'; tab?: 'loops' | 'audio' | 'fx' }
  | { kind: 'designer'; start?: string }
  | { kind: 'import' }
  | { kind: 'my-sounds' }
  | { kind: 'offline' }
  | { kind: 'voices' }
  | { kind: 'from-song' }
  | { kind: 'stems'; from?: 'tracks' | 'sampler' }
  | { kind: 'to-notes'; clip: string; mode?: 'melody' | 'chords' | 'drums' }
  | { kind: 'pitch-edit'; clip: string }
  | { kind: 'replace-drums'; clip: string }
  | { kind: 'describe' }
  | { kind: 'resample'; track: string | null; section?: SectionId | 'song' }
  | { kind: 'capture' }
  | { kind: 'capture-audio' }
  | { kind: 'reroll' }
  | { kind: 'pads' }
  | { kind: 'practice' }
  | { kind: 'players'; section?: SectionId; track?: string }
  | { kind: 'midi-song' }
  | { kind: 'midi-mappings' }
  | { kind: 'sheet'; section?: SectionId };

let current: AppDialog | null = null;
const listeners = new Set<() => void>();

export function openDialog(d: AppDialog): void {
  current = d;
  for (const l of listeners) l();
}

/**
 * Close the dialog shown. With `which`: only if that one is still the one
 * shown (a dialog that finishes something in the background and then closes
 * itself must not close another opened since).
 */
export function closeDialog(which?: AppDialog): void {
  if (!current || (which && current !== which)) return;
  current = null;
  for (const l of listeners) l();
}

export function shownDialog(): AppDialog | null {
  return current;
}

export function useAppDialog(): AppDialog | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}
