// Where Lumora Producer runs: the web version (lumoraproduction.com/producer,
// a PWA that keeps sounds as they are played) or the desktop app
// (producer/src-tauri), which has every sound inside it and needs the
// internet only to sign in and sync.

/** The desktop app (built with `npm run producer:ui:build`, Vite mode "desktop"). */
export const isDesktop: boolean = import.meta.env.VITE_PRODUCER_DESKTOP === '1';

/**
 * The folder of recorded sounds (docs/producer-samples), relative to the page
 * at `here`: beside the app on the website (/producer-samples/, so the
 * samples are not a second time inside the app's build), inside the app's
 * own files on the desktop (dist-producer/producer-samples, built in).
 */
export function samplesFolder(desktop: boolean, here: string): string {
  return new URL(desktop ? './producer-samples/' : '../producer-samples/', here).href;
}

/** The address of the page (the samples folder is found from it). */
export function pageAddress(): string {
  if (typeof document !== 'undefined') return document.baseURI;
  if (typeof location !== 'undefined') return location.href;
  return 'http://localhost/';
}

// ---- Updates -----------------------------------------------------------------

/**
 * What "Update now" does: on the desktop, download and install the new
 * version and open it again (set by src/desktop/desktop.ts); on the web,
 * nothing here (the service worker's new version takes over).
 */
let install: ((progress: (pct: number | null) => void) => Promise<void>) | null = null;

export function setUpdateInstaller(fn: typeof install) {
  install = fn;
}

export function updateInstaller(): typeof install {
  return install;
}

/** "Check for updates" on the desktop (set by src/desktop/desktop.ts): what it found, in words. */
let checker: (() => Promise<string>) | null = null;

export function setUpdateChecker(fn: typeof checker) {
  checker = fn;
}

export function updateChecker(): typeof checker {
  return checker;
}
