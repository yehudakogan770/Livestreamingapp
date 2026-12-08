// Lumora Producer inside the desktop app (loaded only there, from main.tsx):
// saving out with the system's Save dialog, opening the file it was started
// with (a double-clicked .lumbeat or .sty, or one given to it later), and
// its updates. The commands are in producer/src-tauri/src/lib.rs.

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { openFile } from '../app/files';
import { setUpdateInstaller } from '../app/platform';
import { saveStyle } from '../store/library';
import { openStyle, toast } from '../store/state';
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

/** A new version, looked for a little after the app opens (quietly nothing when offline). */
async function lookForUpdate() {
  const [{ check }, { relaunch }] = await Promise.all([import('@tauri-apps/plugin-updater'), import('@tauri-apps/plugin-process')]);
  const update = await check().catch(() => null);
  if (!update) return;
  setUpdateInstaller(async (progress) => {
    let done = 0;
    let total: number | null = null;
    await update.downloadAndInstall((e) => {
      if (e.event === 'Started') total = e.data.contentLength ?? null;
      if (e.event === 'Progress') done += e.data.chunkLength;
      progress(total ? Math.min(100, Math.round((done / total) * 100)) : null);
    });
    await relaunch();
  });
  window.dispatchEvent(new Event('producer-update'));
}

export async function startDesktop(): Promise<void> {
  saveDownloads();
  void listen<string>('producer-open-file', (e) => void openPath(e.payload)).catch(() => undefined);
  setTimeout(() => void lookForUpdate().catch(() => undefined), 8000);
  const first = await invoke<string | null>('initial_file').catch(() => null);
  if (first) await openPath(first);
}
