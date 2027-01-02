// Lumora Producer's effect automation in a real browser: the built web app
// (docs/producer) is served, a template opened, a Shaper put on the pad from
// its strip, then the pad's automation lane opened in the note editor: the
// Shaper's lanes are offered under their own heading, and a Shaper depth
// line is drawn from nothing up to full. Played, nothing goes wrong; (desktop)
// the parts exported as WAV files with the lane and without it: the pad's
// file changes only where the lane is, pumping less where it is low, with no
// clicks (the same audio-thread code, drawn in an OfflineAudioContext). The layout is checked
// for overlap and overflow at a desktop (1440 × 900) and an iPad (1024 × 768)
// size. Screenshots go to SHOTS (default: a temporary folder).
//
//   npm run producer:build && node e2e/producer-automation-fx.mjs
// Needs Playwright with Chromium (PLAYWRIGHT_MODULE and CHROMIUM_PATH can
// point at them).

import { createServer } from 'node:http';
import { mkdirSync, readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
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
      const kids = [...box.children].filter((k) => k.getClientRects().length && getComputedStyle(k).position !== 'absolute');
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

/** Whether `sel` sits inside the window, and `inner` doesn't stick out of `sel` sideways or below. */
async function overflow(page, sel, inner) {
  return page.evaluate(
    ([sel, inner]) => {
      const d = document.documentElement;
      const el = document.querySelector(sel);
      const r = el ? el.getBoundingClientRect() : null;
      const out = [];
      if (el && inner)
        for (const x of el.querySelectorAll(inner)) {
          const b = x.getBoundingClientRect();
          const p = x.parentElement.getBoundingClientRect();
          if (b.width && (b.right > p.right + 1 || b.left < p.left - 1)) out.push(x.className || x.tagName);
        }
      return {
        page: d.scrollWidth > d.clientWidth || d.scrollHeight > d.clientHeight,
        panel: !r || r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5,
        sideways: !!el && el.scrollWidth > el.clientWidth + 1,
        out,
      };
    },
    [sel, inner],
  );
}

/** The stored (uncompressed) zip's files: name and bytes. */
function zipFiles(bytes) {
  const b = Buffer.from(bytes);
  const out = [];
  let at = 0;
  while (at + 30 <= b.length && b.readUInt32LE(at) === 0x04034b50) {
    const size = b.readUInt32LE(at + 18);
    const nameLen = b.readUInt16LE(at + 26);
    const extra = b.readUInt16LE(at + 28);
    const name = b.subarray(at + 30, at + 30 + nameLen).toString('utf8');
    const start = at + 30 + nameLen + extra;
    out.push({ name, data: b.subarray(start, start + size) });
    at = start + size;
  }
  return out;
}

/** A WAV file's left channel as numbers -1..1 (16-, 24- or 32-bit PCM, or 32-bit float), and its rate. */
function wavLeft(b) {
  const fmt = b.indexOf('fmt ');
  const format = b.readUInt16LE(fmt + 8);
  const ch = b.readUInt16LE(fmt + 10);
  const rate = b.readUInt32LE(fmt + 12);
  const bits = b.readUInt16LE(fmt + 22);
  const data = b.indexOf('data', fmt);
  const bytes = bits / 8;
  const n = Math.floor(b.readUInt32LE(data + 4) / (bytes * ch));
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = data + 8 + i * bytes * ch;
    x[i] = format === 3 ? b.readFloatLE(o) : bits === 16 ? b.readInt16LE(o) / 32768 : bits === 24 ? b.readIntLE(o, 3) / 8388608 : b.readInt32LE(o) / 2147483648;
  }
  return { x, rate };
}

try {
  for (const [name, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['ipad', { width: 1024, height: 768 }],
  ]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1, acceptDownloads: true });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${port}/producer/`);
    await page
      .getByRole('button', { name: /^House/ })
      .first()
      .click();
    await page.waitForTimeout(800);

    // 1. A Shaper on the pad, from its strip on the Mix page.
    await page.getByRole('tab', { name: 'Mix', exact: true }).first().click();
    await page.locator('.mxr-strip').filter({ hasText: 'EDM Warm Pad' }).getByRole('button', { name: 'Shaper', exact: true }).click();
    const panel = page.locator('.shp');
    await panel.waitFor({ timeout: 10000 });
    await panel.getByRole('combobox', { name: 'Shaper preset' }).selectOption('classic-pump');
    check((await panel.getByRole('button', { name: 'On', exact: true }).count()) === 1, `${name}: the pad's Shaper is on`);
    // The template's Pump on the pad bypassed, so the file shows the Shaper's pumping alone.
    const strip = page.locator('.mxr-strip').filter({ hasText: 'EDM Warm Pad' });
    if (await strip.getByRole('button', { name: 'Pump', exact: true }).count()) {
      await strip.getByRole('button', { name: 'Pump', exact: true }).click();
      const power = page.locator('.mxr-fx--duck .mxr-power');
      if ((await power.getAttribute('aria-pressed')) === 'true') await power.click();
    }

    // 2. The pad's automation lane in the note editor: the Shaper's lanes under their own heading.
    await page.getByRole('tab', { name: 'Make', exact: true }).first().click();
    await page.waitForTimeout(300);
    const pick = page.getByRole('combobox', { name: 'Part', exact: true });
    if (await pick.count()) {
      const pad = await pick.locator('option').filter({ hasText: /^Pad/ }).first().getAttribute('value');
      await pick.selectOption(pad);
    } else
      await page
        .locator('.trk__head')
        .filter({ hasText: /^Pad/ })
        .first()
        .click({ position: { x: 12, y: 8 } });
    await page.waitForTimeout(300);
    // The note editor (the Mix page was open below the parts).
    await page
      .getByRole('tab', { name: /editor$/ })
      .first()
      .click();
    await page.waitForTimeout(300);
    const toggle = page.getByRole('button', { name: 'Automation lane', exact: true });
    if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
    const lanes = page.getByRole('combobox', { name: 'Automation lane' });
    await lanes.waitFor({ timeout: 10000 });
    const groups = await lanes.locator('optgroup').evaluateAll((g) => g.map((x) => x.getAttribute('label')));
    check(groups.includes('Shaper'), `${name}: the Shaper's lanes have their own heading (${groups.join(', ')})`);
    const shaperLanes = await lanes.locator('optgroup[label="Shaper"] option').allTextContents();
    check(shaperLanes.length === 6 && shaperLanes[0] === 'Shaper depth', `${name}: six Shaper lanes (${shaperLanes.join(', ')})`);
    await lanes.selectOption('shaperDepth');

    // 3. A line from no pumping up to full, across the section.
    await page.locator('.auto__bar').getByRole('button', { name: 'Line', exact: true }).click();
    const lane = page.locator('canvas[aria-label="Shaper depth automation"]');
    await lane.scrollIntoViewIfNeeded();
    const lb = await lane.boundingBox();
    check(!!lb && lb.width > 300 && lb.height > 40, `${name}: the lane is a good size (${lb && Math.round(lb.width)} × ${lb && Math.round(lb.height)})`);
    // From just right of the lane's name column to its right end (the points land on the grid).
    const x0 = lb.x + Math.max(90, (lb.width * 0.08) | 0);
    await page.mouse.move(x0, lb.y + lb.height - 3);
    await page.mouse.down();
    await page.mouse.move(lb.x + lb.width - 2, lb.y + 3, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    const label = await lanes.locator('option:checked').textContent();
    check(/^Shaper depth \(\d+ points\)$/.test(label ?? ''), `${name}: the line is written (${label})`);
    await page.screenshot({ path: join(shots, `automation-fx-${name}.png`) });
    const ov = await overlaps(page, '.auto__bar, .roll__auto');
    check(ov.length === 0, `${name}: nothing overlaps in the automation lane (${ov})`);
    const o = await overflow(page, '.roll__auto', '.auto__bar > *');
    check(!o.page && !o.panel && !o.sideways && o.out.length === 0, `${name}: the automation lane fits the window (${JSON.stringify(o)})`);

    // 4. Played for a moment: no errors.
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Space');
    await page.waitForTimeout(2000);
    await page.keyboard.press('Space');
    await page.waitForTimeout(300);

    // 5. (Desktop) the parts as WAV files, with the lane and without it: the
    // pad's file changes only in Main A (played twice), pumping less where the
    // lane starts low, and never clicks.
    if (name === 'desktop') {
      const padFile = async () => {
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.press('Control+K');
        await page.keyboard.type('save each part');
        await page.waitForTimeout(250);
        const dl = page.waitForEvent('download', { timeout: 300000 });
        await page.keyboard.press('Enter');
        const file = await dl;
        const files = zipFiles(readFileSync(await file.path()));
        const stem = files.find((f) => f.name.toLowerCase().includes('pad') && f.name.endsWith('.wav'));
        check(!!stem, `${name}: the parts file has the pad's WAV (${files.map((f) => f.name).join(', ')})`);
        return stem ? wavLeft(stem.data) : null;
      };
      const withLane = await padFile();
      await page.locator('.auto__bar').getByRole('button', { name: 'Clear', exact: true }).click();
      const without = await padFile();
      if (withLane && without) {
        const { rate } = withLane;
        // Level (dB) of each quarter second.
        const levels = (x) => {
          const per = Math.round(rate / 4);
          const out = [];
          for (let i = 0; i + per <= x.length; i += per) {
            let s = 0;
            for (let j = i; j < i + per; j++) s += x[j] * x[j];
            out.push(10 * Math.log10(s / per + 1e-12));
          }
          return out;
        };
        const a = levels(withLane.x);
        const b = levels(without.x);
        const moved = [];
        for (let i = 0; i < Math.min(a.length, b.length); i++) if (Math.abs(a[i] - b[i]) > 0.5) moved.push(i);
        const span = moved.length ? (moved[moved.length - 1] - moved[0] + 1) / 4 : 0;
        check(
          moved.length >= 8 && span <= 17,
          `${name}: the lane changes the pad's file only in Main A (${moved.length} quarter seconds over ${span} s of ${(a.length / 4).toFixed(0)} s)`,
        );
        // Where the lane starts (depth near 0) the pad pumps less: louder than with the knob's 85%.
        const first = moved.slice(0, 4);
        const louder = first.filter((i) => a[i] > b[i]).length;
        check(
          first.length > 0 && louder === first.length,
          `${name}: where the lane is low the pad pumps less (${first.map((i) => (a[i] - b[i]).toFixed(1)).join(', ')} dB)`,
        );
        let jump = 0;
        const x = withLane.x;
        for (let i = 64; i < x.length - 64; i++) {
          const d = Math.abs(x[i] - x[i - 1]);
          if (d < 0.15) continue;
          let s2 = 0;
          for (let j = i - 64; j < i + 64; j++) if (j !== i) s2 += (x[j] - x[j - 1]) ** 2;
          if (d > 8 * Math.sqrt(s2 / 127)) jump++;
        }
        check(jump === 0, `${name}: no clicks in the pad's file (${jump})`);
      }
    }

    check(errors.length === 0, `${name}: no page errors (${errors.join(' | ')})`);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`\nScreenshots: ${shots}`);
if (failures.length) {
  console.log(`${failures.length} failed`);
  process.exit(1);
}
