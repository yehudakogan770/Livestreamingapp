// Lumora Producer as an app of its own: the web version (docs/producer, works
// offline once opened) and the desktop app (producer/src-tauri) share this.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadUserSounds } from '../src/audio/userBank';
import '@fontsource-variable/inter/wght.css';
import { App } from '../src/ui/App';

/** The service worker keeps the app on the device (production builds). */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const next = reg.installing;
        next?.addEventListener('statechange', () => {
          // A new version waits until the person chooses to update (never in the middle of making something).
          if (next.state === 'installed' && navigator.serviceWorker.controller) {
            document.documentElement.dataset.update = '1';
            window.dispatchEvent(new Event('producer-update'));
          }
        });
      });
    });
  });
}

const desktop = import.meta.env.VITE_PRODUCER_DESKTOP === '1';

if (import.meta.env.PROD && !desktop) registerServiceWorker();

if (desktop) {
  // Marks the page for the styles (nothing about keeping sounds: they are all inside the app).
  document.documentElement.dataset.desktop = '1';
  // The Save dialog, the file it was opened with, and updates (loaded only there).
  void import('../src/desktop/desktop').then((m) => m.startDesktop());
}

// Sounds imported on this device (bought sound packs) join the sound lists.
void loadUserSounds();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
