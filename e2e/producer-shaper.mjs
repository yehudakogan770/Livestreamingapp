// Lumora Producer's Shaper in a real browser: the built web app
// (docs/producer) is served, a template opened, the Shaper opened on a part
// from command search with a preset, its panel checked (16 presets, the
// curve, the knobs marked for MIDI learn), a point added on the curve, the
// style played (the line on the curve must move), and (desktop) the parts
// exported as WAV files: the shaped part's file must be gated in time, with
// no clicks (the same audio-thread code, drawn in an OfflineAudioContext).
// The layout is checked for overlap and overflow at a desktop (1440 × 900),
// an iPad (1024 × 768) and a phone (390 × 844) size. Screenshots go to
// SHOTS (default: a temporary folder), at deviceScaleFactor 1.
//
//   npm run producer:build && node e2e/producer-shaper.mjs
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
    // A phone held upright: it must work, the knobs wrapping rather than running off the screen.
    ['phone', { width: 390, height: 844 }],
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

    // 1. Command search: a preset on the chosen part opens the Mix page on its Shaper.
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+K');
    await page.keyboard.type('shaper trance gate');
    await page.waitForTimeout(250);
    await page.keyboard.press('Enter');
    const panel = page.locator('.shp');
    await panel.waitFor({ timeout: 10000 });
    check((await page.getByRole('tab', { name: 'Shaper' }).getAttribute('aria-selected')) === 'true', `${name}: the Shaper tab is open`);
    check((await panel.getByRole('button', { name: 'On', exact: true }).count()) === 1, `${name}: the Shaper is on`);
    const presets = await panel.getByRole('combobox', { name: 'Shaper preset' }).locator('option').count();
    check(presets === 17, `${name}: 16 presets in the list (${presets - 1})`);
    check((await panel.locator('[data-learn^="shaper."]').count()) === 6, `${name}: its six knobs can be MIDI-learned`);
    for (const k of ['Depth', 'Smooth', 'Filter', 'Cutoff', 'Left–right', 'Split'])
      check((await panel.getByRole('slider', { name: k, exact: true }).count()) === 1, `${name}: the ${k} knob is there`);
    // The track's slot on its strip is lit.
    check((await page.locator('.mxr-slot[data-on="true"]').filter({ hasText: 'Shaper' }).count()) >= 1, `${name}: the strip's Shaper slot is lit`);

    // 2. Draw: a preset, then a point added on the curve (Points mode).
    await panel.getByRole('combobox', { name: 'Shaper preset' }).selectOption('classic-pump');
    const canvas = panel.locator('.shp__canvas');
    await canvas.scrollIntoViewIfNeeded();
    const cb = await canvas.boundingBox();
    check(!!cb && cb.width > 250 && cb.height >= 110, `${name}: the curve is a good size (${cb && Math.round(cb.width)} × ${cb && Math.round(cb.height)})`);
    const depth = panel.getByRole('slider', { name: 'Depth', exact: true });
    const d0 = Number(await depth.getAttribute('aria-valuenow'));
    await depth.focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    check(Number(await depth.getAttribute('aria-valuenow')) < d0, `${name}: the Depth knob turns`);
    const before = await canvas.screenshot();
    await page.mouse.click(cb.x + cb.width * 0.8, cb.y + cb.height * 0.7);
    await page.waitForTimeout(100);
    const after = await canvas.screenshot();
    check(!before.equals(after), `${name}: clicking the curve adds a point (the picture changes)`);
    await panel.getByRole('radio', { name: 'Steps' }).click();
    await page.mouse.click(cb.x + cb.width * 0.3, cb.y + cb.height * 0.9);
    await panel.getByRole('radio', { name: 'Points' }).click();

    // 3. Play: the line on the curve moves with the song.
    await canvas.scrollIntoViewIfNeeded();
    await page.keyboard.press('Space');
    await page.waitForTimeout(3500);
    const p1 = await canvas.getAttribute('data-phase');
    await page.waitForTimeout(170);
    const p2 = await canvas.getAttribute('data-phase');
    check(!!p1 && !!p2 && p1 !== p2, `${name}: the line on the curve moves while playing (${p1} → ${p2})`);
    await page.screenshot({ path: join(shots, `shaper-${name}.png`) });
    let ov = await overlaps(page, '.shp, .shp__bar, .shp__tools, .shp__main, .shp__knobs, .mxr-ed__head');
    check(ov.length === 0, `${name}: nothing overlaps in the Shaper (${ov})`);
    const o = await overflow(page, '.mxr__edit', '.shp__bar > *, .shp__tools > *, .shp__main > *, .shp__knobs > *, .shp__curve > *');
    check(!o.page && !o.panel && !o.sideways && o.out.length === 0, `${name}: the Shaper fits the window (${JSON.stringify(o)})`);
    const fits = await page.evaluate(() => {
      const body = document.querySelector('.mxr-ed__body');
      return body ? body.scrollHeight <= body.clientHeight + 1 : false;
    });
    // On the desktop all of it shows at once; an iPad's shorter Make panel scrolls it (as the other effects).
    if (name === 'desktop') check(fits, `${name}: the whole Shaper shows without scrolling`);
    await page.keyboard.press('Space');
    await page.waitForTimeout(300);

    // 4. (Desktop) the parts as WAV files: the shaped part gated in time, with no clicks.
    if (name === 'desktop') {
      // The pad (held chords: easy to hear the gate in), from its strip's Shaper slot.
      await page.locator('.mxr-strip').filter({ hasText: 'EDM Warm Pad' }).getByRole('button', { name: 'Shaper', exact: true }).click();
      await panel.getByRole('combobox', { name: 'Shaper preset' }).selectOption('trance-gate');
      const part = (await page.locator('.mxr__edit .mxr-ed__title').textContent())?.trim() ?? '';
      check(part === 'Pad', `${name}: the pad's Shaper is open (${part})`);
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Control+K');
      await page.keyboard.type('save each part');
      await page.waitForTimeout(250);
      const dl = page.waitForEvent('download', { timeout: 300000 });
      await page.keyboard.press('Enter');
      const file = await dl;
      const files = zipFiles(readFileSync(await file.path()));
      const stem = files.find((f) => f.name.toLowerCase().includes(part.toLowerCase()) && f.name.endsWith('.wav'));
      check(!!stem, `${name}: the parts file has ${part}'s WAV (${files.map((f) => f.name).join(', ')})`);
      if (stem) {
        const { x, rate } = wavLeft(stem.data);
        // Level in 2 ms steps; in each quarter second the part plays, the quietest step against the loudest.
        const win = Math.round(rate * 0.002);
        const lv = [];
        for (let i = 0; i + win <= x.length; i += win) {
          let s = 0;
          for (let j = i; j < i + win; j++) s += x[j] * x[j];
          lv.push(Math.sqrt(s / win));
        }
        const per = 125;
        const ratios = [];
        for (let b = 0; b + per <= lv.length; b += per) {
          const seg = lv.slice(b, b + per);
          const hi = Math.max(...seg);
          if (hi < 0.01) continue;
          ratios.push(20 * Math.log10(Math.max(1e-6, Math.min(...seg)) / hi));
        }
        ratios.sort((a, b) => a - b);
        const median = ratios[Math.floor(ratios.length / 2)] ?? 0;
        check(
          ratios.length > 10 && median < -20,
          `${name}: ${part}'s file is gated in time (median gap ${median.toFixed(1)} dB over ${ratios.length} quarter seconds)`,
        );
        let jump = 0;
        for (let i = 64; i < x.length - 64; i++) {
          const d = Math.abs(x[i] - x[i - 1]);
          if (d < 0.15) continue;
          let s2 = 0;
          for (let j = i - 64; j < i + 64; j++) if (j !== i) s2 += (x[j] - x[j - 1]) ** 2;
          if (d > 8 * Math.sqrt(s2 / 127)) jump++;
        }
        check(jump === 0, `${name}: no clicks in ${part}'s file (${jump})`);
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
