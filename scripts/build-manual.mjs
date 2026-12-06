// Builds the online manual from the one inside the app (app/src/help/manual.ts),
// so the website and the app never disagree:
//   docs/manual.html  the page people read (lumoraproduction.com/manual.html)
//   docs/manual.md    the same in plain text, for search engines and AI helpers
//   docs/llms.txt     tells AI helpers where the manual is
// Run: npm run manual:build  (CI checks the files match).

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MANUAL } from '../app/src/help/manual.ts';

const SITE = 'https://lumoraproduction.com';
const docs = (name) => fileURLToPath(new URL(`../docs/${name}`, import.meta.url));
// The Jewish event tools are off unless turned on in Settings: not in the public manual.
const topics = MANUAL.filter((t) => !t.jewish);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One topic's paragraphs as HTML: runs of steps and points become lists. */
function bodyHtml(body) {
  const out = [];
  let list = null;
  const close = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const p of body) {
    const step = /^\d+\.\s/.test(p);
    const point = p.startsWith('• ');
    const want = step ? 'ol' : point ? 'ul' : null;
    if (want !== list) {
      close();
      if (want) out.push(`<${want}>`);
      list = want;
    }
    if (step) out.push(`<li>${esc(p.replace(/^\d+\.\s/, ''))}</li>`);
    else if (point) out.push(`<li>${esc(p.slice(2))}</li>`);
    else if (p.startsWith('Tip: ')) out.push(`<p class="manual__tip"><strong>Tip:</strong> ${esc(p.slice(5))}</p>`);
    else out.push(`<p>${esc(p)}</p>`);
  }
  close();
  return out.map((l) => `              ${l}`).join('\n');
}

const toc = topics.map((t) => `              <li><a href="#${t.id}">${esc(t.title)}</a></li>`).join('\n');
const sections = topics
  .map(
    (t) => `            <section class="manual__topic" id="${t.id}" data-words="${esc(`${t.title} ${t.keywords} ${t.body.join(' ')}`.toLowerCase())}">
              <h2>${esc(t.title)}</h2>
${bodyHtml(t.body)}
            </section>`,
  )
  .join('\n');

const html = `<!doctype html>
<!-- Built by scripts/build-manual.mjs from app/src/help/manual.ts. Don't edit by hand: run npm run manual:build. -->
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>How to use Lumora · Lumora</title>
    <meta name="description" content="The Lumora manual: step-by-step help for every part of the live production app, from the first input to going live." />
    <meta name="theme-color" content="#0b0c0f" />
    <link rel="canonical" href="${SITE}/manual.html" />
    <link rel="alternate" type="text/markdown" href="manual.md" title="The manual as plain text" />
    <link rel="icon" href="img/favicon-32.png" type="image/png" sizes="32x32" />
    <link rel="icon" href="img/lumora-mark.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="img/apple-touch-icon.png" />
    <link rel="preload" href="fonts/archivo-latin.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="stylesheet" href="site.css" />
    <style>
      .manual__find { width: 100%; margin: 0 0 20px; padding: 10px 12px; font: inherit; border: 1px solid #c9ccd2; border-radius: 6px; background: #fff; color: inherit; }
      .manual__topic { padding: 0; scroll-margin-top: 90px; }
      .manual__topic:first-of-type h2 { margin-top: 0; }
      .manual__topic[hidden] { display: none; }
      .manual__tip { padding: 10px 12px; border-left: 3px solid #c9ccd2; background: rgba(0, 0, 0, 0.03); }
      .manual__none { color: #6b7079; }
    </style>
  </head>
  <body>
    <header class="top is-solid">
      <div class="wrap top__in">
        <a class="brand" href="./" aria-label="Lumora home"><img src="img/lumora-mark.svg" alt="" width="28" height="28" />Lumora</a>
        <nav class="nav" aria-label="Site">
          <a href="./#features">Features</a>
          <a href="./#feedback">Contact us</a>
          <a href="planner/">Planner</a>
          <a href="manual.html" aria-current="page">Manual</a>
        </nav>
        <a class="btn btn--red" href="./#download">Download free</a>
      </div>
    </header>

    <main>
      <section class="legal-hero">
        <div class="wrap">
          <p class="eyebrow">Help</p>
          <h1>How to use Lumora</h1>
          <p>Step by step, in plain words. The same manual is inside the app under Help, and works without the internet.</p>
        </div>
      </section>

      <section class="light legal">
        <div class="wrap legal__in">
          <nav class="legal__toc" aria-label="Topics">
            <p>Topics</p>
            <ol>
${toc}
            </ol>
          </nav>
          <article class="legal__body">
            <input class="manual__find" type="search" placeholder="Find in the manual (for example: stream, captions, timer)" aria-label="Find in the manual" />
            <p class="manual__none" hidden>Nothing matches. Try other words, or <a href="./#feedback">ask us</a>.</p>
${sections}
          </article>
        </div>
      </section>
    </main>

    <footer class="foot">
      <div class="wrap foot__in">
        <span class="brand"><img src="img/lumora-mark.svg" alt="" width="20" height="20" />Lumora</span>
        <nav aria-label="Footer">
          <a href="./#features">Features</a>
          <a href="./#feedback">Feedback</a>
          <a href="planner/">Planner</a>
          <a href="manual.html" aria-current="page">Manual</a>
          <a href="terms.html">Terms of Use</a>
          <a href="privacy.html">Privacy Policy</a>
        </nav>
        <span>© 2026 Lumora</span>
      </div>
    </footer>
    <script>
      (function () {
        var find = document.querySelector('.manual__find');
        var none = document.querySelector('.manual__none');
        var topics = Array.prototype.slice.call(document.querySelectorAll('.manual__topic'));
        find.addEventListener('input', function () {
          var words = find.value.toLowerCase().split(/\\s+/).filter(Boolean);
          var shown = 0;
          topics.forEach(function (t) {
            var hit = words.every(function (w) { return t.dataset.words.indexOf(w) >= 0; });
            t.hidden = !hit;
            if (hit) shown++;
          });
          none.hidden = shown > 0;
        });
      })();
    </script>
  </body>
</html>
`;

const md = `# How to use Lumora

The Lumora manual: step-by-step help for Lumora, the free live production app
for Windows (switching, streaming, recording, titles, timers and screens).
The same manual is inside the app under Help. Web page: ${SITE}/manual.html

${topics
  .map((t) => `## ${t.title}\n\n${t.body.map((p) => (p.startsWith('• ') ? `- ${p.slice(2)}` : p)).join('\n\n')}\n`)
  .join('\n')}`;

const llms = `# Lumora

> Lumora is a free family of production apps: Lumora (live switching and
> streaming for Windows), Lumora Studio (video editor), Lumora Titler
> (broadcast graphics), Lumora Photo (image editor) and Lumora Planner
> (run-of-show planning).

## Docs

- [How to use Lumora](${SITE}/manual.md): the full manual for the live app, step by step
- [Manual web page](${SITE}/manual.html): the same, as a web page
- [Website](${SITE}/): features and downloads
`;

writeFileSync(docs('manual.html'), html);
writeFileSync(docs('manual.md'), md);
writeFileSync(docs('llms.txt'), llms);
console.log(`Manual built: ${topics.length} topics.`);
