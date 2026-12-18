// Which way the Song page shows the song: as the timeline (Song.tsx) or as
// clips (Clips.tsx). Remembered on this device.

import { useSyncExternalStore } from 'react';

export type SongMode = 'timeline' | 'clips';

const KEY = 'producer-song-mode';
const listeners = new Set<() => void>();

function read(): SongMode {
  try {
    return localStorage.getItem(KEY) === 'clips' ? 'clips' : 'timeline';
  } catch {
    return 'timeline';
  }
}

let mode: SongMode = typeof window === 'undefined' ? 'timeline' : read();

export function setSongMode(m: SongMode) {
  mode = m;
  try {
    localStorage.setItem(KEY, m);
  } catch {
    // Not kept: the timeline shows next time.
  }
  for (const l of listeners) l();
}

export function useSongMode(): SongMode {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => mode,
    () => mode,
  );
}

/** The way the Song page shows the song now (for the command search). */
export function songMode(): SongMode {
  return mode;
}
