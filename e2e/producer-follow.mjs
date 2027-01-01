// Lumora Producer's clip grid follow actions in a real browser: the built
// web app (docs/producer) is served, a template opened, follow actions set
// on a clip and a scene from command search, the grid played (the countdown
// shows), and the layout checked for overlap and overflow at a desktop
// (1440 × 900) and an iPad (1024 × 768) size. Screenshots go to SHOTS
// (default: a temporary folder).
//
//   npm run producer:build && node e2e/producer-follow.mjs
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
    // Command search: "Follow actions" opens the grid with follow actions being set.
    await page.keyboard.press('Control+K');
    await page.keyboard.type('follow actions');
    await page.waitForTimeout(200);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.cg__fbar', { timeout: 5000 });
    check(await page.locator('.cg__follow[aria-pressed="true"]').isVisible(), `${name}: command search turns follow actions on`);

    // A clip: Next, 70% / Play again 30%.
    const clip = page.locator('.cg__clip').first();
    await clip.click();
    check((await clip.getAttribute('data-pick')) === 'true', `${name}: a tap picks the clip`);
    check((await page.locator('.cg__clip[aria-pressed="true"]').count()) === 0, `${name}: picking does not launch`);
    await page.getByLabel('Follow action A').selectOption('next');
    await page.getByLabel('Chance of A').fill('70');
    await page.getByLabel('Follow action B').selectOption('again');
    check((await clip.locator('.cg__fol').count()) === 1, `${name}: the clip shows its follow action`);
    check((await page.locator('.cg__fpct').innerText()).includes('70% / 30%'), `${name}: the chance reads 70% / 30%`);
    // Undo takes it back, redo brings it back.
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+Z');
    await page.waitForTimeout(100);
    const undone = await page.locator('.cg__fpct').innerText();
    await page.keyboard.press('Control+Shift+Z');
    await page.waitForTimeout(100);
    const redone = await page.locator('.cg__fpct').innerText();
    check(undone.includes('100% / 0%') && redone.includes('70% / 30%'), `${name}: undo takes the chance back, redo brings it back (${undone}, ${redone})`);

    // The first scene: after 1 bar, Next.
    const scene = page.locator('.cg__scene').first();
    await scene.click();
    await page.getByLabel('Follow action A').selectOption('next');
    await page.getByLabel('Bars before the follow action').selectOption('1');
    check((await scene.locator('.cg__fol').count()) === 1, `${name}: the scene shows its follow action`);

    await page.screenshot({ path: join(shots, `follow-edit-${name}.png`) });
    check(
      (await overlaps(page, '.cg__fbar, .cg__foot')).length === 0,
      `${name}: nothing overlaps in the follow bar and the grid's bar (${await overlaps(page, '.cg__fbar, .cg__foot')})`,
    );
    const over = await page.evaluate(() => {
      const d = document.documentElement;
      const bar = document.querySelector('.cg__fbar').getBoundingClientRect();
      return { page: d.scrollWidth > d.clientWidth || d.scrollHeight > d.clientHeight, bar: bar.right > innerWidth || bar.bottom > innerHeight };
    });
    check(!over.page && !over.bar, `${name}: no overflow (${JSON.stringify(over)})`);

    // Done, then launch the scene: the countdown shows on it.
    await page.locator('.cg__fdone').click();
    check((await page.locator('.cg__fbar').count()) === 0, `${name}: Done closes the follow bar`);
    await scene.click();
    const counted = await page
      .locator('.cg__scene .cg__left')
      .first()
      .waitFor({ timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    check(counted, `${name}: the playing scene counts down its bars`);
    await page.screenshot({ path: join(shots, `follow-play-${name}.png`) });
    // The scene's Next comes after one bar: the second scene takes over.
    const moved = await page
      .locator('.cg__scene')
      .nth(1)
      .and(page.locator('[aria-current="true"]'))
      .waitFor({ timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    check(moved, `${name}: the scene's follow action launches the next scene`);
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
