// Lumora Producer with a keyboard over MIDI, in a real browser: a fake Web
// MIDI device ("PSR-SX720") is put in the page, then Smart Chord (one key in
// the left hand plays a chord of the key), MIDI learn (right-click a section
// button, move a control; the Mappings panel; Learn mode's outlines) and
// following the keyboard's MIDI clock (the tempo, Start and Stop) are
// checked, with the layout checked for overlap and overflow at a desktop
// (1440 × 900) and an iPad (1024 × 768) size. Screenshots go to SHOTS
// (default: a temporary folder).
//
//   npm run producer:build && node e2e/producer-midi.mjs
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

/** A fake Web MIDI: one input and one output named PSR-SX720; window.__midi(bytes, msAgo) sends a message from it. */
const FAKE_MIDI = () => {
  const input = { name: 'PSR-SX720', id: 'in-1', onmidimessage: null, addEventListener() {}, removeEventListener() {} };
  const output = { name: 'PSR-SX720', id: 'out-1', send() {} };
  const map = (x) => {
    const m = new Map([[x.id, x]]);
    return m;
  };
  const access = { inputs: map(input), outputs: map(output), onstatechange: null, sysexEnabled: false };
  navigator.requestMIDIAccess = () => Promise.resolve(access);
  const q = navigator.permissions?.query?.bind(navigator.permissions);
  if (navigator.permissions) navigator.permissions.query = (d) => (d && d.name === 'midi' ? Promise.resolve({ state: 'granted' }) : q(d));
  window.__midi = (bytes, at) => input.onmidimessage?.({ data: new Uint8Array(bytes), timeStamp: at ?? performance.now() });
};

/** `n` MIDI clocks at `bpm`, time-stamped as if they had arrived over the last moments. */
async function clocks(page, bpm, n) {
  await page.evaluate(
    ([bpm, n]) => {
      const gap = 60000 / (bpm * 24);
      const now = performance.now();
      for (let i = 0; i < n; i++) window.__midi([0xf8], now - (n - 1 - i) * gap);
    },
    [bpm, n],
  );
}

async function noOverflow(page, name, what, sel) {
  const over = await page.evaluate((sel) => {
    const d = document.documentElement;
    const out = { page: d.scrollWidth > d.clientWidth || d.scrollHeight > d.clientHeight, boxes: [] };
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || el.scrollWidth > el.clientWidth + 1) out.boxes.push(el.className);
    }
    return out;
  }, sel);
  check(!over.page && over.boxes.length === 0, `${name}: ${what}: no overflow (${JSON.stringify(over)})`);
}

async function command(page, words) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+K');
  await page.keyboard.type(words);
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
}

try {
  for (const [name, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['ipad', { width: 1024, height: 768 }],
  ]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    await context.addInitScript(FAKE_MIDI);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${port}/producer/`);
    await page
      .getByRole('button', { name: /^House/ })
      .first()
      .click();
    await page.waitForTimeout(800);
    await page.keyboard.press('Alt+4');
    await page.waitForSelector('.lc', { timeout: 5000 });

    // ---- Smart Chord ----
    await page.getByRole('tab', { name: 'Setup' }).click();
    await page.locator('.lc__field select').nth(1).selectOption('smart-chord');
    await page.getByLabel('Smart Chord key').selectOption('9');
    await page.getByLabel('Smart Chord scale').selectOption('minor');
    await page.getByLabel('Smart Chord kind of music').selectOption('jazz');
    check(await page.locator('.lc__smart').isVisible(), `${name}: Smart Chord's key and music show with the Smart Chord fingering`);
    await page.waitForTimeout(300);
    await page.evaluate(() => window.__midi([0x90, 48, 100]));
    await page.waitForTimeout(150);
    const chord1 = (await page.locator('.chord-now').first().innerText()).trim();
    await page.evaluate(() => window.__midi([0x80, 48, 0]));
    await page.evaluate(() => window.__midi([0x90, 43, 100]));
    await page.waitForTimeout(150);
    const chord2 = (await page.locator('.chord-now').first().innerText()).trim();
    await page.evaluate(() => window.__midi([0x80, 43, 0]));
    check(chord1 === 'Cmaj7' && chord2 === 'G7', `${name}: one finger plays the key's chords in A minor, Jazz (C3: ${chord1}, G2: ${chord2})`);
    await page.screenshot({ path: join(shots, `smart-chord-${name}.png`) });
    check(
      (await overlaps(page, '.lc__smart, .lc__setup')).length === 0,
      `${name}: nothing overlaps in Setup (${await overlaps(page, '.lc__smart, .lc__setup')})`,
    );
    await noOverflow(page, name, 'Setup with Smart Chord', '.lc__smart, .lc__setup');

    // ---- MIDI learn: right-click Main B, move a control ----
    const mainB = page.locator('.sec[data-learn="section.mainB"]');
    await mainB.click({ button: 'right' });
    await page.waitForSelector('.mlearn', { timeout: 3000 });
    check((await page.locator('.mlearn').innerText()).includes('Main B'), `${name}: right-click waits for a control for Main B`);
    await page.screenshot({ path: join(shots, `learn-wait-${name}.png`) });
    await page.evaluate(() => window.__midi([0xb0, 20, 127]));
    await page.evaluate(() => window.__midi([0xb0, 20, 0]));
    await page.waitForTimeout(150);
    check((await page.locator('.mlearn').count()) === 0, `${name}: learned, the bar goes`);
    const mapped = await page.evaluate(() => JSON.parse(localStorage.getItem('lumora.producer.midiMap') ?? '{}'));
    check(
      mapped.mappings?.length === 1 &&
        mapped.mappings[0].target === 'section.mainB' &&
        mapped.mappings[0].number === 20 &&
        mapped.mappings[0].device === 'PSR-SX720',
      `${name}: the mapping is kept on this device, for the PSR-SX720`,
    );

    // Learn mode: every learnable control outlined; a knob (the Right 1 volume) learned by clicking it.
    await command(page, 'midi learn');
    check(await page.locator('.mlearn').isVisible(), `${name}: the MIDI learn command turns Learn on`);
    await page.getByRole('tab', { name: 'Voices' }).click();
    await page.waitForTimeout(500);
    const outlined = await page.evaluate(() => getComputedStyle(document.querySelector('[data-learn="section.mainA"]')).outlineStyle);
    check(outlined === 'dashed', `${name}: learnable controls are outlined (${outlined})`);
    const mappedOutline = await page.evaluate(() => getComputedStyle(document.querySelector('[data-learn="section.mainB"]')).outlineStyle);
    check(mappedOutline === 'solid', `${name}: a mapped control is outlined solid (${mappedOutline})`);
    const vol = page.locator('[data-learn="live.right1.volume"]');
    const before = await vol.inputValue();
    await vol.click();
    await page.waitForTimeout(100);
    check((await vol.inputValue()) === before, `${name}: in Learn, clicking a slider chooses it and leaves it where it was`);
    check((await page.locator('.mlearn').innerText()).includes('Right 1 volume'), `${name}: the bar says what is waiting`);
    await page.evaluate(() => window.__midi([0xb1, 7, 30]));
    await page.waitForTimeout(100);
    await page.screenshot({ path: join(shots, `learn-mode-${name}.png`) });
    check((await overlaps(page, '.mlearn')).length === 0, `${name}: nothing overlaps in the Learn bar (${await overlaps(page, '.mlearn')})`);
    await noOverflow(page, name, 'Learn bar', '.mlearn');
    await page.getByRole('button', { name: 'Done' }).first().click();
    // Soft takeover: the knob far from the slider does nothing until it reaches it.
    const v0 = Number(await vol.inputValue());
    await page.evaluate(() => window.__midi([0xb1, 7, 5]));
    await page.waitForTimeout(100);
    const v1 = Number(await vol.inputValue());
    await page.evaluate(() => {
      for (let v = 5; v <= 127; v += 4) window.__midi([0xb1, 7, v]);
    });
    await page.waitForTimeout(150);
    const v2 = Number(await vol.inputValue());
    check(v1 === v0 && v2 > 0.95, `${name}: soft takeover, then the knob drives the Right 1 volume (${v0} → ${v1} → ${v2})`);
    // The learned section button plays Main B (starts the style).
    await page.evaluate(() => window.__midi([0xb0, 20, 127]));
    const started = await page
      .locator('.sec[data-learn="section.mainB"][aria-current="true"]')
      .waitFor({ timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    check(started, `${name}: the learned control presses Main B`);
    await page.evaluate(() => window.__midi([0xb0, 20, 0]));

    // The Mappings panel.
    await command(page, 'midi mappings');
    await page.waitForSelector('.mmap', { timeout: 3000 });
    check((await page.locator('.mmap__table tr').count()) === 2, `${name}: the Mappings panel lists both`);
    await page.screenshot({ path: join(shots, `mappings-${name}.png`) });
    await noOverflow(page, name, 'Mappings panel', '.mmap, .mmap__table');
    await page.getByRole('button', { name: /^Remove CC 7/ }).click();
    check((await page.locator('.mmap__table tr').count()) === 1, `${name}: Remove takes one away`);
    await page.getByRole('button', { name: 'Undo remove' }).click();
    check((await page.locator('.mmap__table tr').count()) === 2, `${name}: Undo remove brings it back`);
    await page.locator('.mmap .dialog__foot').getByRole('button', { name: 'Done' }).click();

    // ---- Follow the keyboard: MIDI clock in ----
    await page.locator('.live__stop, button[aria-label="Stop now"]').first().click();
    await command(page, 'follow the keyboard');
    await clocks(page, 128, 60);
    await page.waitForTimeout(200);
    const tag = (await page.locator('.bar__follow').first().innerText()).trim();
    const tempo = (await page.locator('.bar__tempo-out').first().innerText()).trim();
    check(tag === 'Keyboard' && tempo === '128', `${name}: the tempo follows the keyboard's clock (${tempo}, "${tag}")`);
    check(
      await page
        .locator('.bar__tap')
        .first()
        .isDisabled()
        .catch(() => true),
      `${name}: Tap tempo is off while following`,
    );
    await page.evaluate(() => window.__midi([0xfa]));
    await clocks(page, 128, 2);
    const playing = await page
      .locator('.sec[aria-current="true"]')
      .first()
      .waitFor({ timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    check(playing, `${name}: the keyboard's Start starts the style`);
    await page.screenshot({ path: join(shots, `follow-${name}.png`) });
    await noOverflow(page, name, 'top bar while following', '.bar');
    await page.evaluate(() => window.__midi([0xfc]));
    await page.waitForTimeout(300);
    check((await page.locator('.sec[aria-current="true"]').count()) === 0, `${name}: the keyboard's Stop stops it`);
    check(errors.length === 0, `${name}: no page errors ${errors.join('; ')}`);
    await context.close();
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
