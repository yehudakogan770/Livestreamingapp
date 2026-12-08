// Lumora Producer on the web (docs/producer, works offline once opened).

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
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

if (import.meta.env.PROD) registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
