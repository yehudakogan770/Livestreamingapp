// Lumora Producer's granular engine in a real browser: the built web app
// (docs/producer) is served, a template opened, the Sound Designer opened on a
// granular preset from command search, the Grains tab checked (waveform,
// knobs, MIDI learn marks, the sound picker), a knob turned, notes played
// live, and a keyboard sample pack made (the same audio-thread code drawn in
// an OfflineAudioContext): its WAV files must hold sound with no clicks. The
// layout is checked for overlap and overflow at a desktop (1440 × 900) and
// an iPad (1024 × 768) size. Screenshots go to SHOTS (default: a temporary folder).
//
//   npm run producer:build && node e2e/producer-granular.mjs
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

/** The WAV files in a stored (uncompressed) zip: each file's samples, as numbers -1..1 (left channel). */
function wavsOf(bytes) {
  const out = [];
  const b = Buffer.from(bytes);
  let at = 0;
  while ((at = b.indexOf('RIFF', at)) >= 0) {
    const data = b.indexOf('data', at);
    const n = b.readUInt32LE(data + 4) / 4;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = b.readInt16LE(data + 8 + i * 4) / 32768;
    out.push(x);
    at = data + 8 + n * 4;
  }
  return out;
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

    // 1. Command search opens the Sound Designer on a granular preset, on the Grains tab.
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+K');
    await page.keyboard.type('granular');
    await page.waitForTimeout(250);
    await page.keyboard.press('Enter');
    const sd = page.getByRole('dialog', { name: 'Sound Designer' });
    await sd.waitFor({ timeout: 10000 });
    check((await sd.getByRole('textbox', { name: 'Sound name' }).inputValue()) === 'Glass Cloud Copy', `${name}: it opens on Glass Cloud`);
    const view = sd.getByRole('slider', { name: /play position/ });
    await view.waitFor({ timeout: 5000 });
    check((await sd.getByRole('tab', { name: 'Grains', exact: true }).getAttribute('aria-selected')) === 'true', `${name}: the Grains tab is open`);
    await page.waitForFunction(() => !document.querySelector('.sd-view--grain .sd-view__note'), null, { timeout: 10000 }).catch(() => undefined);
    check((await sd.locator('.sd-view--grain .sd-view__note').count()) === 0, `${name}: the grain sound is loaded (waveform drawn)`);
    for (const k of ['Position', 'Scan', 'Spray', 'Size', 'Density', 'Transpose', 'Pitch rnd', 'Spread', 'Reverse', 'Level'])
      check((await sd.locator('.sd-osc').getByRole('slider', { name: k, exact: true }).count()) === 1, `${name}: the ${k} knob is there`);
    check((await sd.locator('[data-learn^="grain."]').count()) >= 11, `${name}: the grain knobs and Freeze can be MIDI-learned`);
    check((await sd.locator('[data-mod-target="grain.size"]').count()) === 1, `${name}: Size takes modulation (drop a source on it)`);
    const options = await sd.getByRole('combobox', { name: 'Grain sound' }).locator('option').count();
    check(options >= 20, `${name}: the sound picker lists the app's sounds (${options})`);

    // 2. Turn Size with the keys, move the position on the waveform.
    const size = sd.locator('.sd-osc').getByRole('slider', { name: 'Size', exact: true });
    const before = Number(await size.getAttribute('aria-valuenow'));
    await size.focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');
    check(Number(await size.getAttribute('aria-valuenow')) > before, `${name}: the Size knob turns`);
    const vb = await view.boundingBox();
    await page.mouse.click(vb.x + vb.width * 0.75, vb.y + vb.height / 2);
    const pos = Number(await view.getAttribute('aria-valuenow'));
    check(Math.abs(pos - 0.75) < 0.03, `${name}: clicking the waveform moves the position (${pos})`);

    // 3. Play notes live (two keys at once): no errors on the page.
    const k1 = sd.locator('[data-note="60"]');
    const k2 = sd.locator('[data-note="64"]');
    await sd.getByRole('button', { name: 'Hold' }).click();
    await k1.click();
    await k2.click();
    await page.waitForTimeout(1200);
    await page.screenshot({ path: join(shots, `granular-${name}.png`) });
    let ov = await overlaps(page, '.sd-osc .sd-osc__body, .sd-osc .sd-row, .sd-osc .sd-knobs, .sd-grid');
    check(ov.length === 0, `${name}: nothing overlaps in the Sound Designer (${ov})`);
    const o = await overflow(page, '.sd', '.sd-osc .sd-row > *, .sd-osc .sd-knobs > *');
    check(!o.page && !o.panel && !o.sideways && o.out.length === 0, `${name}: the Sound Designer fits the window (${JSON.stringify(o)})`);
    await sd.getByRole('button', { name: 'Hold' }).click();

    // 4. The preset browser lists the granular presets.
    await sd.getByRole('button', { name: 'Presets', exact: true }).click();
    await page.getByRole('tab', { name: 'Granular' }).click();
    const listed = await page.getByRole('listbox', { name: 'Presets' }).getByRole('option').count();
    check(listed >= 12, `${name}: the Granular tab lists the presets (${listed})`);
    await page.screenshot({ path: join(shots, `granular-presets-${name}.png`) });
    await page.getByRole('option', { name: /Vocal Stutter/ }).click();
    check((await sd.getByRole('textbox', { name: 'Sound name' }).inputValue()) === 'Vocal Stutter Copy', `${name}: a granular preset opens`);

    // 5. A keyboard sample pack of it (desktop only: it takes a while): the WAV files hold sound, with no clicks.
    if (name === 'desktop') {
      const dl = page.waitForEvent('download', { timeout: 120000 });
      await sd.getByRole('button', { name: 'Keyboard sample pack' }).click();
      const file = await dl;
      const bytes = readFileSync(await file.path());
      const wavs = wavsOf(bytes);
      check(wavs.length >= 8, `${name}: the sample pack has its WAV files (${wavs.length})`);
      let quiet = 0;
      let jump = 0;
      for (const x of wavs) {
        let s = 0;
        for (let i = 0; i < x.length; i++) s += x[i] * x[i];
        if (Math.sqrt(s / Math.max(1, x.length)) < 0.005) quiet++;
        // Clicks: a step much larger than the sound's own steps around it (their RMS over 2 ms either way).
        for (let i = 64; i < x.length - 64; i++) {
          const d = Math.abs(x[i] - x[i - 1]);
          if (d < 0.15) continue;
          let s2 = 0;
          for (let j = i - 64; j < i + 64; j++) if (j !== i) s2 += (x[j] - x[j - 1]) ** 2;
          if (d > 8 * Math.sqrt(s2 / 127)) jump++;
        }
      }
      check(quiet === 0, `${name}: every WAV file of the pack sounds (${quiet} silent)`);
      check(jump === 0, `${name}: no clicks in the pack's files (${jump})`);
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
