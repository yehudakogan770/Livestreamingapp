// Lumora Producer's generators in a real browser: the built web app
// (docs/producer) is served, a template opened, the Euclidean rhythm
// generator, step order and chord shapes opened from command search and
// used, and the chord of the chosen notes read from the note editor's bar;
// the layout is checked for overlap and overflow at a desktop (1440 × 900)
// and an iPad (1024 × 768) size. Screenshots go to SHOTS (default: a
// temporary folder).
//
//   npm run producer:build && node e2e/producer-generators.mjs
// Needs Playwright with Chromium (PLAYWRIGHT_MODULE and CHROMIUM_PATH can
// point at them).

import { createServer } from 'node:http';
import { mkdirSync, readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// docs/ is served, as on the website: the app loads its sounds from ../producer-samples/.
const root = resolve(here, '..', 'docs');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const shots = process.env.SHOTS ?? mkdtempSync(join(tmpdir(), 'producer-shots-'));
mkdirSync(shots, { recursive: true });

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain',
  '.webmanifest': 'application/manifest+json',
};
const server = createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const file = join(root, url.endsWith('/') ? `${url}index.html` : url);
  if (!file.startsWith(root) || !existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--autoplay-policy=no-user-gesture-required'] });
const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};

/** Boxes of the visible children of `sel` that overlap one another (names of the pairs). */
async function overlaps(page, sel) {
  return page.evaluate((sel) => {
    const out = [];
    for (const box of document.querySelectorAll(sel)) {
      const kids = [...box.children].filter((k) => k.getClientRects().length);
      const r = kids.map((k) => k.getBoundingClientRect());
      for (let i = 0; i < r.length; i++)
        for (let j = i + 1; j < r.length; j++) {
          const a = r[i];
          const b = r[j];
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
            out.push(`${kids[i].className || kids[i].tagName} / ${kids[j].className || kids[j].tagName}`);
        }
    }
    return out;
  }, sel);
}

/** Whether the element `sel` sits inside the window and the page does not scroll sideways or down. */
async function overflow(page, sel) {
  return page.evaluate((sel) => {
    const d = document.documentElement;
    const el = document.querySelector(sel);
    const r = el ? el.getBoundingClientRect() : null;
    return {
      page: d.scrollWidth > d.clientWidth || d.scrollHeight > d.clientHeight,
      panel: !r || r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5,
    };
  }, sel);
}

/** Opens the command search and runs the first command matching `text`. */
async function command(page, text) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+K');
  await page.keyboard.type(text);
  await page.waitForTimeout(250);
  await page.keyboard.press('Enter');
}

try {
  for (const [name, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['ipad', { width: 1024, height: 768 }],
  ]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${port}/producer/`);
    await page
      .getByRole('button', { name: /^House/ })
      .first()
      .click();
    await page.waitForTimeout(800);

    // 1. The rhythm generator on the drums: E(3,8), outlined before it is written.
    await command(page, 'rhythm generator');
    const gen = page.getByRole('dialog', { name: 'Generate' });
    await gen.waitFor({ timeout: 5000 });
    await gen.getByLabel('Steps', { exact: true }).fill('8');
    await gen.getByLabel('Hits', { exact: true }).fill('3');
    await gen.getByLabel('Rotation').fill('0');
    const on = await gen.locator('.gen__step[data-on="true"]').count();
    const all = await gen.locator('.gen__step').count();
    check(on === 3 && all === 8, `${name}: the pattern shows 3 hits over 8 steps (${on}/${all})`);
    await page.screenshot({ path: join(shots, `gen-rhythm-${name}.png`) });
    check(
      (await overlaps(page, '.gen .ntools__row, .gen .ntools__pair, .gen .rbar__actions, .rbar')).length === 0,
      `${name}: nothing overlaps in the rhythm generator (${await overlaps(page, '.gen .ntools__row, .gen .ntools__pair, .gen .rbar__actions, .rbar')})`,
    );
    let o = await overflow(page, '.gen');
    check(!o.page && !o.panel, `${name}: the rhythm generator fits the window (${JSON.stringify(o)})`);
    // Four bars of 1/16: eight turns of the pattern, three hits each.
    const count = await gen.locator('.rbar__actions .hint').innerText();
    check(count.startsWith('24 hits'), `${name}: 24 hits over the section (${count})`);
    await gen.getByRole('button', { name: 'Write' }).click();
    check((await gen.count()) === 0, `${name}: Write closes the generator`);

    // 2. Step order on the drums: Shuffle, with a take.
    await command(page, 'step order');
    const ord = page.getByRole('dialog', { name: 'Step order' });
    await ord.waitFor({ timeout: 5000 });
    await ord.getByRole('radio', { name: 'Shuffle' }).click();
    check((await ord.getByRole('button', { name: 'New take' }).count()) === 1, `${name}: Shuffle offers a new take`);
    check(
      (await page.locator('.rbar__btn[aria-label="Step order"][aria-pressed="true"]').count()) === 1,
      `${name}: the Step order button shows the order is on`,
    );
    await page.screenshot({ path: join(shots, `gen-order-${name}.png`) });
    check(
      (await overlaps(page, '.gen__modes, .rbar')).length === 0,
      `${name}: nothing overlaps in the step order panel (${await overlaps(page, '.gen__modes, .rbar')})`,
    );
    o = await overflow(page, '[aria-label="Step order"][role="dialog"]');
    check(!o.page && !o.panel, `${name}: the step order panel fits the window (${JSON.stringify(o)})`);
    await ord.getByRole('radio', { name: 'Forward' }).click();
    await ord.getByRole('button', { name: 'Close' }).click();

    // 3. Chord shapes on a chord part: a progression as supersaw stacks; then the chosen notes' chord in the header.
    await page.locator('canvas[aria-label="Chord 1 notes"]').click();
    await page.waitForTimeout(200);
    await command(page, 'chord shapes');
    const shapes = page.getByRole('dialog', { name: 'Generate' });
    await shapes.waitFor({ timeout: 5000 });
    await shapes.getByRole('radio', { name: 'Progression' }).click();
    await shapes.getByLabel('Progression').selectOption('festival');
    await shapes.getByLabel('Key', { exact: true }).selectOption('0-major');
    await shapes.getByLabel('Shape').selectOption('triad');
    await shapes.getByLabel('Rhythm').selectOption('hold');
    await page.screenshot({ path: join(shots, `gen-shapes-${name}.png`) });
    check(
      (await overlaps(page, '.gen .ntools__row, .gen .ntools__pair, .gen .rbar__actions, .rbar')).length === 0,
      `${name}: nothing overlaps in chord shapes (${await overlaps(page, '.gen .ntools__row, .gen .ntools__pair, .gen .rbar__actions, .rbar')})`,
    );
    o = await overflow(page, '.gen');
    check(!o.page && !o.panel, `${name}: chord shapes fits the window (${JSON.stringify(o)})`);
    await shapes.getByRole('button', { name: 'Write' }).click();
    check((await shapes.count()) === 0, `${name}: Write closes chord shapes`);
    // The first bar's chord (C E G, the C of C major) chosen with a box: the rows scrolled to G4 at the top.
    await page.keyboard.press('Escape');
    const roll = page.locator('canvas[aria-label="Note editor"]');
    const box = await roll.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -100000);
    await page.waitForTimeout(100);
    // Rows are 12 px from B7 (108) down: G4 (67) is row 41.
    await page.mouse.wheel(0, 41 * 12 - 4);
    await page.waitForTimeout(100);
    const keysW = 64;
    await page.keyboard.down('Shift');
    await page.mouse.move(box.x + keysW + 4, box.y + 2);
    await page.mouse.down();
    await page.mouse.move(box.x + keysW + (box.width - keysW) / 4 - 4, box.y + box.height - 2, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await page.waitForTimeout(100);
    const chord = await page
      .locator('.rbar__chord')
      .first()
      .innerText()
      .catch(() => '');
    check(chord === 'C', `${name}: the header names the chosen notes' chord: C (${chord})`);
    await page.screenshot({ path: join(shots, `gen-chord-name-${name}.png`) });
    check((await overlaps(page, '.rbar')).length === 0, `${name}: nothing overlaps in the note editor's bar (${await overlaps(page, '.rbar')})`);
    o = await overflow(page, '.rbar');
    check(!o.page && !o.panel, `${name}: the note editor's bar fits the window (${JSON.stringify(o)})`);
    // Playing, nothing chosen: the chord under the playhead (the progression's C, G, Am or F).
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Play', exact: true }).first().click();
    const playing = await page
      .locator('.rbar__chord')
      .first()
      .waitFor({ timeout: 20000 })
      .then(() => page.locator('.rbar__chord').first().innerText())
      .catch(() => '');
    check(['C', 'G', 'Am', 'F'].includes(playing), `${name}: playing, the header names the chord under the playhead (${playing})`);
    await page.screenshot({ path: join(shots, `gen-chord-playing-${name}.png`) });
    await page.getByRole('button', { name: 'Stop', exact: true }).first().click();
    check(errors.length === 0, `${name}: no page errors ${errors.join('; ')}`);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`Screenshots: ${shots}`);
if (failures.length) {
  console.log(`${failures.length} failed`);
  process.exit(1);
}
