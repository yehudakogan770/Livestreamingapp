// Lumora Producer inside the desktop app (loaded only there, from main.tsx):
// saving out with the system's Save dialog, opening the file it was started
// with (a double-clicked .lumbeat or .sty, or one given to it later), and
// its updates. The commands are in producer/src-tauri/src/lib.rs.

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { openFile } from '../app/files';
import { setUpdateChecker, setUpdateInstaller, updateInstaller } from '../app/platform';
import { transport } from '../play/transport';
import { saveStyle } from '../store/library';
import { flush, openStyle, toast } from '../store/state';
import { openError } from '../ui/Library';

const baseName = (p: string) => p.replace(/^.*[\\/]/, '');

/** The Save dialog's file types, by extension. */
const KINDS: Record<string, { name: string; extensions: string[] }> = {
  sty: { name: 'Yamaha style', extensions: ['sty'] },
  mid: { name: 'MIDI file', extensions: ['mid'] },
  wav: { name: 'Sound file', extensions: ['wav'] },
  lumbeat: { name: 'Lumora Producer project', extensions: ['lumbeat'] },
  zip: { name: 'Zip file', extensions: ['zip'] },
};

/** The file types to offer when saving `name`. */
export function saveFilters(name: string): { name: string; extensions: string[] }[] {
  const ext = /\.([^.\\/]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  const kind = KINDS[ext];
  return kind ? [kind] : [];
}

async function writePath(path: string, bytes: Uint8Array): Promise<void> {
  await invoke('producer_write', bytes, { headers: { 'x-path': encodeURIComponent(path) } });
}

/** Save `bytes` as `name` where the person chooses (nothing when they cancel). */
async function saveAs(name: string, bytes: Uint8Array): Promise<void> {
  const dialog = await import('@tauri-apps/plugin-dialog');
  const path = await dialog.save({ defaultPath: name, filters: saveFilters(name) });
  if (!path) return;
  await writePath(path, bytes);
  toast(`Saved ${baseName(path)}.`);
}

/** The website's pages the app links to (Terms of Use, Privacy Policy): opened in the computer's browser. */
const SITE_PAGES = ['terms.html', 'privacy.html'];

/**
 * Every "save" in the app ends in a download link (files.ts `download`): in
 * the desktop app it opens the Save dialog instead, so the file goes where
 * the person chooses, not straight into Downloads. And a link to the
 * website's Terms or Privacy Policy opens in the browser (the app has no
 * copy of the website).
 */
function saveDownloads() {
  document.addEventListener(
    'click',
    (e) => {
      const link = e.target instanceof Element ? e.target.closest('a[href]') : null;
      const page = link instanceof HTMLAnchorElement && !link.download ? baseName(new URL(link.href).pathname) : '';
      if (SITE_PAGES.includes(page)) {
        e.preventDefault();
        void invoke('open_site_page', { page }).catch(() => toast(`Couldn't open the browser. The page is at lumoraproduction.com/${page}`));
        return;
      }
      const a = e.target instanceof Element ? e.target.closest('a[download]') : null;
      if (!(a instanceof HTMLAnchorElement) || !a.href.startsWith('blob:')) return;
      e.preventDefault();
      const name = a.download || 'Lumora Producer file';
      // Read it now: the link is let go of a few seconds after the click.
      void fetch(a.href)
        .then((r) => r.arrayBuffer())
        .then((buf) => saveAs(name, new Uint8Array(buf)))
        .catch((err: unknown) => toast(`Couldn't save ${name}: ${err instanceof Error ? err.message : String(err)}`));
    },
    true,
  );
}

/** Open a style, project or MIDI file from its path into the library and the editor. */
async function openPath(path: string) {
  try {
    const bytes = new Uint8Array(await invoke<ArrayBuffer>('producer_read', { path }));
    const res = await openFile(new File([bytes], baseName(path)));
    await saveStyle(res.style);
    openStyle(res.style);
    if (res.notes.length) toast(res.notes[0]!);
  } catch (err) {
    toast(openError(err));
  }
}

// ---- Updates: fully automatic ------------------------------------------------
//
// Looked for a little after the app opens, the moment the computer gets
// back on the internet, every 15 minutes and when the window
// comes back to the front. A new version downloads quietly in the
// background; then a bar offers "Restart now", and if the person carries on
// instead, it installs by itself when Lumora Producer is closed (the next
// start is the new version). Offline: nothing happens, and it tries again later.

type Pending = import('@tauri-apps/plugin-updater').Update;
let pending: Pending | null = null;
let downloaded = false;
let busy = false;
let lastLook = 0;

export type UpdateCheck = { state: 'newest'; version: string } | { state: 'ready'; version: string } | { state: 'error'; message: string };

async function lookForUpdate(asked = false): Promise<UpdateCheck | null> {
  if (busy) return null;
  if (downloaded && pending) return { state: 'ready', version: pending.version };
  busy = true;
  lastLook = Date.now();
  try {
    const [{ check }, { relaunch }, { getVersion }] = await Promise.all([
      import('@tauri-apps/plugin-updater'),
      import('@tauri-apps/plugin-process'),
      import('@tauri-apps/api/app'),
    ]);
    const update = await check();
    if (!update) return { state: 'newest', version: await getVersion() };
    if (pending && pending.version !== update.version) await pending.close().catch(() => undefined);
    pending = update;
    await update.download();
    downloaded = true;
    setUpdateInstaller(async (progress) => {
      progress(null);
      await update.install();
      await relaunch();
    });
    window.dispatchEvent(new Event('producer-update'));
    return { state: 'ready', version: update.version };
  } catch (e) {
    if (asked) return { state: 'error', message: e instanceof Error ? e.message : String(e) };
    return null;
  } finally {
    busy = false;
  }
}

/** "Check for updates" (More): the answer, for the person to see. */
export function checkForUpdatesNow(): Promise<UpdateCheck | null> {
  return lookForUpdate(true);
}

// A downloaded update installs by itself once the app has been left alone for
// a while (nothing playing, no key or mouse for 3 minutes): the work is saved
// first and the app opens again on the new version. Any key or click resets
// the wait, so it never happens in the middle of playing or editing.
const IDLE_MS = 3 * 60 * 1000;
let lastActivity = Date.now();
function idleInstall() {
  if (!downloaded || !pending) return;
  if (Date.now() - lastActivity < IDLE_MS || transport.isPlaying()) return;
  const install = updateInstaller();
  if (!install) return;
  downloaded = false;
  void flush()
    .then(() => install(() => undefined))
    .catch(() => {
      downloaded = true;
    });
}

function watchForUpdates() {
  setUpdateChecker(async () => {
    const r = await checkForUpdatesNow();
    if (!r) return 'Already looking for a new version. Try again in a moment.';
    if (r.state === 'newest') return `You have the newest Lumora Producer (${r.version}).`;
    if (r.state === 'ready') return `Version ${r.version} is downloaded. It installs when you take a break or close the app.`;
    return `Couldn't check for updates: ${r.message}`;
  });
  setTimeout(() => void lookForUpdate(), 8000);
  // The moment the computer is back on the internet: look right away.
  window.addEventListener('online', () => void lookForUpdate());
  for (const ev of ['pointerdown', 'keydown', 'wheel'] as const) window.addEventListener(ev, () => (lastActivity = Date.now()), { capture: true, passive: true });
  setInterval(idleInstall, 30 * 1000);
  setInterval(() => void lookForUpdate(), 15 * 60 * 1000);
  // Back to the front after a while: look again (at most every 10 minutes).
  window.addEventListener('focus', () => {
    if (Date.now() - lastLook > 10 * 60 * 1000) void lookForUpdate();
  });
  // Closing with a downloaded update: install it on the way out.
  void import('@tauri-apps/api/window')
    .then(({ getCurrentWindow }) => {
      const win = getCurrentWindow();
      return win.onCloseRequested(async (e) => {
        if (!downloaded || !pending) return;
        e.preventDefault();
        try {
          await flush();
          await pending.install();
        } finally {
          await win.destroy();
        }
      });
    })
    .catch(() => undefined);
}

export async function startDesktop(): Promise<void> {
  saveDownloads();
  void listen<string>('producer-open-file', (e) => void openPath(e.payload)).catch(() => undefined);
  watchForUpdates();
  const first = await invoke<string | null>('initial_file').catch(() => null);
  if (first) await openPath(first);
}
