// The mouse pointer on the output screens (Live Screen, Back Screen,
// Monitor). It is hidden; moving the mouse shows it for a moment so the
// operator can find it, unless "Always hide the mouse on the screens" is on
// in Settings. Remembered on this computer and applied to open screens at once.

import { useEffect, useState } from 'react';

const KEY = 'lumora.hideMouse';
/** How long the pointer stays after the mouse stops. */
export const MOUSE_SHOW_MS = 1500;

/** Whether the pointer is never shown on the screens (off at first). */
export function loadAlwaysHide(): boolean {
  try {
    return localStorage.getItem(KEY) === 'always';
  } catch {
    return false;
  }
}

export function saveAlwaysHide(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? 'always' : 'moving');
  } catch {
    // Not remembered, but still applied until Lumora closes.
  }
}

/** Whether to show the pointer on an output screen now. */
export function useOutputMouse(): boolean {
  const [always, setAlways] = useState(loadAlwaysHide);
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    // The setting changed in the control window.
    const onStorage = (e: StorageEvent) => e.key === KEY && setAlways(loadAlwaysHide());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (always) {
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
  }, [always]);
  return moving && !always;
}
