// The mouse pointer on the output screens (Live Screen, Back Screen,
// Monitor). It is never seen there, even when dragged across the screen,
// unless "Show the mouse on the screens" is on in Settings (for example to
// press the buttons of a web page on the screen); then it shows while the
// mouse moves and hides after a moment still. Remembered on this computer
// and applied to open screens at once.

import { createContext, useEffect, useState } from 'react';

const KEY = 'lumora.showMouse';
/** How long the pointer stays after the mouse stops (with the setting on). */
export const MOUSE_SHOW_MS = 3000;

/** This is a screen with "Show the mouse on the screens" on: a web page's buttons can be pressed on it. */
export const ScreenMouse = createContext(false);

/** Whether the pointer may show on the screens (off at first). */
export function loadShowMouse(): boolean {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
}

export function saveShowMouse(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // Not remembered, but still applied until Lumora closes.
  }
}

/** Whether to show the pointer on an output screen now, and whether it may show at all. */
export function useOutputMouse(): { show: boolean; allowed: boolean } {
  const [allowed, setAllowed] = useState(loadShowMouse);
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    // The setting changed in the control window.
    const onStorage = (e: StorageEvent) => e.key === KEY && setAllowed(loadShowMouse());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (!allowed) {
      setMoving(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMove = () => {
      setMoving(true);
      clearTimeout(timer);
      timer = setTimeout(() => setMoving(false), MOUSE_SHOW_MS);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerdown', onMove);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onMove);
    };
  }, [allowed]);
  return { show: allowed && moving, allowed };
}
