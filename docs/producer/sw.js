// Lumora Producer's service worker. The build (producer/vite.config.ts) writes it
// to sw.js with the list of files below filled in; its scope is the folder it
// is served from. It keeps the app itself on the device so it opens at once and
// with no internet (every part of the app, including the parts loaded only when
// first used, like rendering). Anything from elsewhere (a data source's
// address) goes straight to the network, as if there were no service worker.
// The recorded sounds (../producer-samples/) are outside this folder too: the
// page keeps each one in Cache Storage itself the first time it is used
// (producer/src/audio/sampler.ts), so none are downloaded with the app.

const VERSION = 'b92d82738041';
const FILES = ["./assets/audioRender-DcJev-yM.js","./assets/drumReplace-BghuIcdC.js","./assets/edit.worker-BULdH_OA.js","./assets/index-CT2gNtIm.css","./assets/index-D43tJ66_.js","./assets/inter-cyrillic-ext-wght-normal-BOeWTOD4.woff2","./assets/inter-cyrillic-wght-normal-DqGufNeO.woff2","./assets/inter-greek-ext-wght-normal-DlzME5K_.woff2","./assets/inter-greek-wght-normal-CkhJZR-_.woff2","./assets/inter-latin-ext-wght-normal-DO1Apj_S.woff2","./assets/inter-latin-wght-normal-Dx4kXJAl.woff2","./assets/inter-vietnamese-wght-normal-CBcvBZtf.woff2","./assets/jsx-runtime-BWcenNZ_.js","./assets/LoopLibrary-C5HTmFJL.css","./assets/LoopLibrary-CRdQiGsU.js","./assets/mastering.worker-kqZuj4BO.js","./assets/melody-DACYy-7B.js","./assets/mp3.worker-CUAAXJmj.js","./assets/pitchEdit-ngtkS4bD.js","./assets/react-Dlbx1jMz.js","./assets/read-CFouCeN7.js","./assets/Sampler-BZGYjTMl.js","./assets/Sampler-DTTCMLJi.css","./assets/songWorker-CpHqCXsP.js","./assets/soundDesigner-8qLh2nE9.css","./assets/soundDesigner-B08wkeBq.js","./assets/SoundDesigner-Bdttucyl.js","./assets/sounds-DLO4uxCx.bin","./assets/stems-DlPBqamc.bin","./assets/stemWorker-DWObglmS.js","./assets/stretch.worker-b2LrWFLA.js","./assets/tune.worker-QTOXeU6u.js","./assets/TwoStep-C9nMbXkX.js","./assets/words-Dj0Xaxsr.bin","./assets/worker-CqL6ZrzO.js","./index.html","./favicon-32.png","./icon-180.png","./icon-192.png","./icon-512.png","./icon.svg","./manifest.webmanifest"];
const SHELL = `producer-shell-${VERSION}`;
/** The fonts' other alphabets, kept once first used (their file names never change). */
const FONTS = 'producer-fonts-1';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => {
        // The very first install has nothing to replace: take over now.
        if (!self.registration.active) return self.skipWaiting();
      }),
  );
});

self.addEventListener('activate', (event) => {
  const old = (k) => (k.startsWith('producer-shell-') && k !== SHELL) || (k.startsWith('producer-fonts-') && k !== FONTS);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter(old).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// A new version waits until the person chooses Reload (never in the middle of an edit).
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Anything not from Producer's own folder (data sources): the network only.
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;

  // Opening the app: its page, from this version's files.
  if (req.mode === 'navigate') {
    event.respondWith(
      caches
        .open(SHELL)
        .then((c) => c.match('./index.html'))
        .then((hit) => hit || fetch(req)),
    );
    return;
  }

  // The app's own files: from this version's cache, else (a font's other alphabets) the fonts
  // kept on first use, else the network.
  const font = url.pathname.startsWith(`${scope.pathname}fonts/`);
  event.respondWith(
    caches
      .open(SHELL)
      .then((c) => c.match(req, { ignoreSearch: true }))
      .then(
        (hit) =>
          hit ||
          (font
            ? caches.open(FONTS).then((c) =>
                c.match(req).then(
                  (kept) =>
                    kept ||
                    fetch(req).then((res) => {
                      if (res.ok) c.put(req, res.clone());
                      return res;
                    }),
                ),
              )
            : fetch(req)),
      ),
  );
});
