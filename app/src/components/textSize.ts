import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isInsideLumora } from '../engine/client';

/** How big the control window's text and controls are. Remembered on this computer. */
export type TextSize = 'auto' | 'normal' | 'large' | 'xlarge';

export const TEXT_SIZES: { id: TextSize; name: string; scale: number | null }[] = [
  { id: 'auto', name: 'Fit the window', scale: null },
  { id: 'normal', name: 'Normal', scale: 1 },
  { id: 'large', name: 'Large', scale: 1.15 },
  { id: 'xlarge', name: 'Extra large', scale: 1.3 },
];

// A new name: the old default (Large) was saved for everyone, and on a
// laptop it left the console too little room. Everyone starts on Fit.
const KEY = 'lumora.textSize2';
/** As big as the window allows, everything always in view. */
export const DEFAULT_TEXT_SIZE: TextSize = 'auto';

/** The room the console is laid out for at its best (CSS pixels), and the least it may ever have. */
export const COMFORT = { w: 1440, h: 760 };
export const LEAST = { w: 1280, h: 700 };
const SMALLEST = 0.6;
const BIGGEST = 1.15;

export function loadTextSize(): TextSize {
  try {
    const v = localStorage.getItem(KEY);
    return TEXT_SIZES.some((t) => t.id === v) ? (v as TextSize) : DEFAULT_TEXT_SIZE;
  } catch {
    return DEFAULT_TEXT_SIZE;
  }
}

const step = (x: number) => Math.round(x * 20) / 20;

/**
 * The zoom for a window `w` × `h` (CSS pixels at 100%): Fit uses the room
 * there is (up to Large); a size chosen by hand is never so big that the
 * console no longer fits. Everything always fits.
 */
export function scaleFor(size: TextSize, w: number, h: number): number {
  const fits = Math.min(w / LEAST.w, h / LEAST.h);
  const chosen = TEXT_SIZES.find((t) => t.id === size)?.scale ?? null;
  const want = chosen ?? Math.min(BIGGEST, w / COMFORT.w, h / COMFORT.h);
  return Math.max(SMALLEST, Math.floor(Math.min(want, fits) * 20) / 20 || step(SMALLEST));
}

let applied = 0;

/** The window's size at 100% zoom (CSS pixels). */
async function windowSize(): Promise<{ w: number; h: number }> {
  if (isInsideLumora()) {
    try {
      const win = getCurrentWindow();
      const [size, factor] = await Promise.all([win.innerSize(), win.scaleFactor()]);
      return { w: size.width / factor, h: size.height / factor };
    } catch {
      // Worked out below instead.
    }
  }
  // CSS zoom (outside Lumora) leaves innerWidth as it is.
  return { w: window.innerWidth, h: window.innerHeight };
}

/** Make everything in this window that size (text, buttons and layout together). */
export async function applyTextSize(size: TextSize): Promise<void> {
  try {
    localStorage.setItem(KEY, size);
  } catch {
    // Not remembered, but still applied.
  }
  const { w, h } = await windowSize();
  if (!w || !h) return;
  const scale = scaleFor(size, w, h);
  if (scale === applied) return;
  applied = scale;
  if (isInsideLumora()) {
    // The window's own zoom: everything reflows as if the screen were smaller.
    await getCurrentWebview()
      .setZoom(scale)
      .catch(() => {
        document.documentElement.style.setProperty('zoom', String(scale));
      });
  } else {
    document.documentElement.style.setProperty('zoom', String(scale));
  }
}

/** One step bigger or smaller (Ctrl + / Ctrl −). From Fit: Large or Normal. */
export function stepTextSize(size: TextSize, dir: 1 | -1): TextSize {
  if (size === 'auto') return dir > 0 ? 'large' : 'normal';
  const fixed = TEXT_SIZES.filter((t) => t.id !== 'auto');
  const i = fixed.findIndex((t) => t.id === size);
  return fixed[Math.max(0, Math.min(fixed.length - 1, i + dir))]!.id;
}
