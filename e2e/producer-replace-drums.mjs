// Lumora Producer's "Replace drums" in a real browser: the built web app
// (docs/producer) is served, a template opened, a made-up drum loop (a WAV of
// known hits) opened onto the song as an audio clip, Replace drums opened from
// the clip's bar, the hits read, a threshold moved, the drums replaced on new
// rows over the song with the clip muted (one undo step takes it back), Layer
// and Write notes shown, a melody clip warned about, and the dialog checked
// for overlap and overflow at a desktop (1440 × 900) and an iPad (1024 × 768)
// size. Screenshots go to SHOTS (default: a temporary folder).
//
//   npm run producer:build && node e2e/producer-replace-drums.mjs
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

/** A WAV (16-bit mono, 44.1 kHz) of a lead playing MIDI notes [start s, seconds, pitch]. */
function melodyWav(notes) {
  const rate = 44100;
  const len = Math.ceil((Math.max(...notes.map(([s, d]) => s + d)) + 0.5) * rate);
  const x = new Float32Array(len);
  for (const [s, d, p] of notes) {
    const f = 440 * 2 ** ((p - 69) / 12);
    const a = Math.round(s * rate);
    const n = Math.round(d * rate);
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      let v = 0;
      for (let h = 1; h <= 4; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
      x[a + i] += 0.25 * v * Math.min(1, t / 0.01, (n - i) / rate / 0.02);
    }
  }
  return wavOf(x, rate);
}

/** A WAV of a drum loop: a kick on every beat, a snare on 2 and 4, hi-hats between, `bars` bars. */
function drumWav(beat, bars) {
  const rate = 44100;
  const len = Math.ceil((bars * 4 * beat + 0.5) * rate);
  const x = new Float32Array(len);
  let seed = 7;
  const noise = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 1073741824 - 1;
  const add = (at, seconds, fn) => {
    const a = Math.round(at * rate);
    for (let i = 0; i < seconds * rate && a + i < len; i++) x[a + i] += fn(i / rate);
  };
  for (let b = 0; b < bars * 4; b++) {
    const t = b * beat;
    let phase = 0;
    add(t, 0.3, (u) => ((phase += (2 * Math.PI * (50 + 100 * Math.exp(-u * 30))) / rate), 0.8 * Math.sin(phase) * Math.exp(-u * 12)));
    if (b % 2 === 1) add(t, 0.2, (u) => (0.5 * noise() + 0.2 * Math.sin(2 * Math.PI * 200 * u)) * Math.exp(-u * 20));
    let last = 0;
    add(t + beat / 2, 0.06, (u) => {
      const n = noise();
      const v = n - last;
      last = n;
      return 0.25 * v * Math.exp(-u * 60);
    });
  }
  return wavOf(x, rate);
}

function wavOf(x, rate) {
  const len = x.length;
  const out = Buffer.alloc(44 + len * 2);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + len * 2, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(len * 2, 40);
  for (let i = 0; i < len; i++) out.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
  return out;
}

const SEL = '.repdrums, .repdrums__modes, .repdrums__act, .repdrums__head, .repdrums__info';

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
    const bpm = await page.evaluate(() => Number(document.querySelector('[aria-label^="Tempo, beats a minute"]')?.value) || 0);
    const beat = 60 / (bpm || 124);
    await page.getByRole('tab', { name: 'Song', exact: true }).first().click();
    await page.waitForTimeout(400);
    await page.locator('.alanes__add input[type="file"]').setInputFiles({ name: 'Drum loop.wav', mimeType: 'audio/wav', buffer: drumWav(beat, 4) });
    const clip = page.locator('.aclip', { hasText: 'Drum loop' }).first();
    await clip.waitFor({ timeout: 10000 });
    await clip.click({ position: { x: 30, y: 20 } });
    const open = page.getByRole('button', { name: 'Replace drums…' });
    await open.waitFor({ timeout: 5000 });
    check(true, `${name}: the drum loop opens as a clip and its bar offers Replace drums`);
    await page.screenshot({ path: join(shots, `replace-drums-bar-${name}.png`) });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Replace drums' });
    await dialog.waitFor({ timeout: 5000 });
    await page.waitForFunction(() => /\d+ hits? found/.test(document.querySelector('.repdrums__info span')?.textContent ?? ''), null, { timeout: 30000 });
    const info = await dialog.locator('.repdrums__info span').first().innerText();
    const counts = await dialog.locator('.repdrums__count').allInnerTexts();
    // 4 bars: 16 kicks, 8 snares, 16 hats (this made-up snare is white noise, bright enough to read as a hat too: up to 8 more).
    const [k, s, h] = counts.map((c) => Number(c.split('/')[1]));
    check(
      Math.abs(k - 16) <= 1 && Math.abs(s - 8) <= 1 && h >= 15 && h <= 24,
      `${name}: the hits are read per row (${info}; kick, snare, hats ${counts.join(' ')})`,
    );
    check((await dialog.locator('.repdrums__advice').count()) === 0, `${name}: no warning on a drum loop`);
    await page.screenshot({ path: join(shots, `replace-drums-${name}.png`) });
    const layout = async (what) => {
      const bad = await overlaps(page, SEL);
      check(bad.length === 0, `${name}: ${what}: nothing overlaps (${bad})`);
      // The rows are a grid: no control may overlap another.
      const rowBad = await page.evaluate(() => {
        const kids = [...document.querySelectorAll('.repdrums__rows > .repdrums__row > *')].filter((k) => k.getClientRects().length);
        const r = kids.map((k) => k.getBoundingClientRect());
        const out = [];
        for (let i = 0; i < r.length; i++)
          for (let j = i + 1; j < r.length; j++)
            if (r[i].left < r[j].right - 1 && r[j].left < r[i].right - 1 && r[i].top < r[j].bottom - 1 && r[j].top < r[i].bottom - 1)
              out.push(`${kids[i].className} / ${kids[j].className}`);
        return out;
      });
      check(rowBad.length === 0, `${name}: ${what}: the row controls don't overlap (${rowBad})`);
      const over = await page.evaluate(() => {
        const d = document.querySelector('.repdrums').getBoundingClientRect();
        const kids = [...document.querySelectorAll('.repdrums *')].filter((k) => k.getClientRects().length && k.tagName !== 'OPTION');
        const out = kids.filter((k) => {
          const r = k.getBoundingClientRect();
          return r.right > d.right + 1 || r.left < d.left - 1 || r.bottom > d.bottom + 1;
        });
        const scroll = document.querySelector('.repdrums');
        return {
          dialog: d.right > innerWidth || d.bottom > innerHeight || d.top < 0,
          scrolls: scroll.scrollHeight > scroll.clientHeight + 1,
          inside: out.map((k) => k.className || k.tagName).slice(0, 4),
        };
      });
      check(!over.dialog && !over.scrolls && over.inside.length === 0, `${name}: ${what}: no overflow (${JSON.stringify(over)})`);
    };
    await layout('replace');

    // The kick threshold up to 0 dB: fewer kicks play, and the button says so.
    const button = dialog.locator('.repdrums__act .btn--primary');
    const before = await button.innerText();
    await dialog.getByRole('slider', { name: 'Kick threshold' }).fill('0');
    const fewer = (await dialog.locator('.repdrums__count').first().innerText()).split('/').map(Number);
    check(fewer[0] < fewer[1], `${name}: a higher threshold leaves quiet kicks out (${fewer.join('/')})`);
    await dialog.getByRole('slider', { name: 'Kick threshold' }).fill('-48');
    check((await button.innerText()) === before, `${name}: and back (${before})`);

    // Layer and Write notes.
    await dialog.getByRole('button', { name: 'Layer', exact: true }).click();
    check((await dialog.getByRole('slider', { name: 'Kick mix' }).count()) === 1, `${name}: Layer has a mix slider per row`);
    await page.screenshot({ path: join(shots, `replace-drums-layer-${name}.png`) });
    await layout('layer');
    await dialog.getByRole('button', { name: 'Write notes', exact: true }).first().click();
    await page.screenshot({ path: join(shots, `replace-drums-notes-${name}.png`) });
    await layout('write notes');
    await dialog.getByRole('button', { name: 'Replace', exact: true }).click();

    // Replace: three rows over the song, the clip muted; one undo takes both back.
    const rows = () => page.evaluate(() => document.querySelectorAll('.clips__head--played').length);
    await button.click();
    await dialog.waitFor({ state: 'detached', timeout: 5000 });
    const toast = await page
      .locator('.toast')
      .first()
      .innerText()
      .catch(() => '');
    check(/new rows over the song; the clip is muted/.test(toast), `${name}: replacing says what it did (${toast})`);
    await page.waitForTimeout(200);
    const shown = await rows();
    check(shown >= 3, `${name}: the new rows show in the Clips view (${shown})`);
    await page.screenshot({ path: join(shots, `replace-drums-done-${name}.png`) });
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+Z');
    await page.waitForTimeout(200);
    check((await rows()) === shown - 3, `${name}: one undo takes the rows away (${shown} → ${await rows()})`);

    // A melody clip: the dialog warns that it isn't drums.
    await page
      .getByRole('tab', { name: 'Song', exact: true })
      .first()
      .click()
      .catch(() => {});
    await page.waitForTimeout(300);
    const song = page.locator('[role="radio"], button', { hasText: /^Audio$/ }).first();
    if (await song.count()) await song.click().catch(() => {});
    await page.locator('.alanes__add input[type="file"]').setInputFiles({
      name: 'Lead line.wav',
      mimeType: 'audio/wav',
      buffer: melodyWav([60, 62, 64, 65, 67, 65, 64, 62].map((p, i) => [i * beat, beat * 0.9, p])),
    });
    const lead = page.locator('.aclip', { hasText: 'Lead line' }).first();
    await lead.waitFor({ timeout: 10000 });
    await lead.click({ button: 'right', position: { x: 30, y: 20 } });
    await page.locator('.aclip__menu [role="menuitem"]', { hasText: 'Replace drums' }).click();
    await dialog.waitFor({ timeout: 5000 });
    const said = await dialog
      .locator('.repdrums__advice')
      .waitFor({ timeout: 30000 })
      .then(() => dialog.locator('.repdrums__advice').innerText())
      .catch(() => '');
    check(/sounds like notes, not drums/.test(said), `${name}: a melody clip is warned about (${said})`);
    await page.screenshot({ path: join(shots, `replace-drums-warn-${name}.png`) });
    await layout('warning');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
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
