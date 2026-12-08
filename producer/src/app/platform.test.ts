// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isDesktop, samplesFolder } from './platform';
import { saveFilters } from '../desktop/desktop';

const MANIFEST = {
  format: 1,
  version: 'test-1',
  sampleRate: 44100,
  sounds: [
    {
      id: 's-test',
      kind: 'decay',
      zones: [{ root: 60, lo: 0, hi: 127, layers: [{ vel: 100, vlo: 0, vhi: 127, file: 's-test/60.mp3', frames: 1000, ch: 1 }] }],
    },
  ],
};

/** The sampler as the desktop app or the website loads it, at `page`: the addresses it asks for, and whether it used Cache Storage. */
async function samplerAt(desktop: boolean, page: string) {
  vi.resetModules();
  vi.stubEnv('VITE_PRODUCER_DESKTOP', desktop ? '1' : '');
  vi.stubGlobal('location', { href: page });
  const asked: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      asked.push(String(url));
      return String(url).endsWith('/manifest.json') ? new Response(JSON.stringify(MANIFEST)) : new Response('', { status: 404 });
    }),
  );
  let cacheUsed = false;
  vi.stubGlobal('caches', {
    open: async () => {
      cacheUsed = true;
      return { match: async () => undefined, put: async () => undefined, keys: async () => [] };
    },
    keys: async () => [],
    delete: async () => true,
  });
  const platform = await import('./platform');
  const sampler = await import('../audio/sampler');
  const files = await sampler.offlineFiles();
  return { desktop: platform.isDesktop, asked, cacheUsed, files };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('where Lumora Producer runs', () => {
  it('is the web version unless built for the desktop', () => {
    expect(isDesktop).toBe(false);
  });

  it('finds the sounds beside the app on the website and inside the app on the desktop', () => {
    expect(samplesFolder(false, 'https://lumoraproduction.com/producer/')).toBe('https://lumoraproduction.com/producer-samples/');
    expect(samplesFolder(false, 'https://lumoraproduction.com/producer/index.html')).toBe('https://lumoraproduction.com/producer-samples/');
    expect(samplesFolder(true, 'http://tauri.localhost/')).toBe('http://tauri.localhost/producer-samples/');
    expect(samplesFolder(true, 'http://tauri.localhost/index.html')).toBe('http://tauri.localhost/producer-samples/');
    // The desktop build served from a folder (as in the offline test): still its own copy.
    expect(samplesFolder(true, 'http://127.0.0.1:4173/dist-producer/index.html')).toBe('http://127.0.0.1:4173/dist-producer/producer-samples/');
  });

  it('the desktop app loads every sound from inside itself, and keeps no second copy', async () => {
    const r = await samplerAt(true, 'http://tauri.localhost/index.html');
    expect(r.desktop).toBe(true);
    expect(r.asked.length).toBeGreaterThan(0);
    for (const url of r.asked) expect(url.startsWith('http://tauri.localhost/producer-samples/')).toBe(true);
    expect(r.asked).toContain('http://tauri.localhost/producer-samples/manifest.json');
    expect(r.asked).toContain('http://tauri.localhost/producer-samples/edm-manifest.json');
    expect(r.asked).toContain('http://tauri.localhost/producer-samples/pro-manifest.json');
    expect(r.cacheUsed).toBe(false);
    expect(r.files.total).toBe(1);
  });

  it('the website loads the sounds from beside the app and keeps them on the device', async () => {
    const r = await samplerAt(false, 'https://lumoraproduction.com/producer/');
    expect(r.desktop).toBe(false);
    for (const url of r.asked) expect(url.startsWith('https://lumoraproduction.com/producer-samples/')).toBe(true);
    expect(r.asked).toContain('https://lumoraproduction.com/producer-samples/manifest.json');
    expect(r.cacheUsed).toBe(true);
  });
});

describe('saving in the desktop app', () => {
  it("offers the file's own type in the Save dialog", () => {
    expect(saveFilters('Pop 8 beat.sty')).toEqual([{ name: 'Yamaha style', extensions: ['sty'] }]);
    expect(saveFilters('Pop (song).mid')).toEqual([{ name: 'MIDI file', extensions: ['mid'] }]);
    expect(saveFilters('Pop (song).WAV')).toEqual([{ name: 'Sound file', extensions: ['wav'] }]);
    expect(saveFilters('Pop.lumbeat')).toEqual([{ name: 'Lumora Producer project', extensions: ['lumbeat'] }]);
    expect(saveFilters('Keyboard pack.zip')).toEqual([{ name: 'Zip file', extensions: ['zip'] }]);
    expect(saveFilters('no extension')).toEqual([]);
  });
});
