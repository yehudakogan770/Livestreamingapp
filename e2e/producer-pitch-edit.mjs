// Lumora Producer's Edit pitch (note-by-note pitch editing) in a real
// browser: the built web app (docs/producer) is served, a template opened,
// a made-up sung line (a WAV of known notes with vibrato) opened onto the
// song as an audio clip, Edit pitch opened from the clip's panel, the notes
// read, one dragged up two semitones with the mouse and another moved with
// the arrow keys, Snap to scale, Bypass and undo tried, and the editor
// checked for overlap and overflow at a desktop (1440 × 900) and an iPad
// (1024 × 768) size. Screenshots go to SHOTS (default: a temporary folder).
//
//   npm run producer:build && node e2e/producer-pitch-edit.mjs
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

/** A WAV (16-bit mono, 44.1 kHz) of a sung-like line: notes [start s, seconds, pitch] with vibrato, through two formants. */
function sungWav(notes) {
  const rate = 44100;
  const len = Math.ceil((Math.max(...notes.map(([s, d]) => s + d)) + 0.5) * rate);
  const x = new Float32Array(len);
  for (const [s, d, p] of notes) {
    const a = Math.round(s * rate);
    const n = Math.round(d * rate);
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      const f = 440 * 2 ** ((p + 0.15 * Math.sin(2 * Math.PI * 5.5 * t) - 69) / 12);
      phase += f / rate;
      let v = 0;
      for (let h = 1; h * f < 5000; h++) {
        const fh = f * h;
        const env = Math.exp(-(((fh - 700) / 400) ** 2)) + 0.6 * Math.exp(-(((fh - 1800) / 500) ** 2)) + 0.05;
        v += (env * Math.sin(2 * Math.PI * h * phase)) / h;
      }
      x[a + i] += 0.3 * v * Math.min(1, t / 0.02, (n - i) / rate / 0.04);
    }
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

const NOTES = [57, 60, 62, 64, 62, 60, 59, 57];

/** The box (CSS pixels in the canvas) of the chosen note's blob: the brighter accent. */
async function chosenBlob(page) {
  return page.evaluate(() => {
    const c = document.querySelector('.pedit__roll canvas');
    const probe = document.createElement('canvas').getContext('2d');
    probe.fillStyle = getComputedStyle(c.parentElement).getPropertyValue('--accent-2').trim();
    probe.fillRect(0, 0, 1, 1);
    const [ar, ag, ab] = probe.getImageData(0, 0, 1, 1).data;
    // Drawn at 85% over the rows (#1b1b1f to #242429).
    const want = [ar, ag, ab].map((v) => 0.85 * v + 0.15 * 0x20);
    const g = c.getContext('2d');
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let x0 = Infinity;
    let x1 = -1;
    let y0 = Infinity;
    let y1 = -1;
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        if (Math.abs(d[i] - want[0]) < 8 && Math.abs(d[i + 1] - want[1]) < 8 && Math.abs(d[i + 2] - want[2]) < 8) {
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
      }
    const s = c.width / c.getBoundingClientRect().width;
    return x1 < 0 ? null : { x: x0 / s, y: y0 / s, w: (x1 - x0) / s, h: (y1 - y0) / s };
  });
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
    const bpm = await page.evaluate(() => Number(document.querySelector('[aria-label^="Tempo, beats a minute"]')?.value) || 0);
    const beat = 60 / (bpm || 124);
    const wav = sungWav(NOTES.map((p, i) => [0.2 + i * beat, beat * 0.92, p]));
    await page.getByRole('tab', { name: 'Song', exact: true }).first().click();
    await page.waitForTimeout(400);
    await page.locator('.alanes__add input[type="file"]').setInputFiles({ name: 'Lead vocal.wav', mimeType: 'audio/wav', buffer: wav });
    const clip = page.locator('.aclip').first();
    await clip.waitFor({ timeout: 10000 });
    await clip.click({ position: { x: 30, y: 20 } });
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(shots, `pitch-edit-panel-${name}.png`) });
    const panel = await overlaps(page, '.apanel__clip');
    check(panel.length === 0, `${name}: the clip's panel with Edit pitch: nothing overlaps (${panel})`);
    const cut = await page.evaluate(() => {
      const b = document.querySelector('.apanel__clip button[title^="Edit the pitch"]').getBoundingClientRect();
      return b.right > innerWidth || b.bottom > innerHeight;
    });
    check(!cut, `${name}: Edit pitch is on the screen`);
    await page.getByRole('button', { name: 'Edit pitch…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit pitch' });
    await dialog.waitFor({ timeout: 5000 });
    await page.waitForFunction(
      () =>
        !/Reading/.test(document.querySelector('.pedit__over')?.textContent ?? '') &&
        /^\d+ notes$/.test(document.querySelector('.pedit__sel')?.textContent ?? ''),
      null,
      { timeout: 30000 },
    );
    const count = Number((await dialog.locator('.pedit__sel').innerText()).match(/\d+/)[0]);
    check(count === NOTES.length, `${name}: the line reads as ${NOTES.length} notes (${count})`);
    await page.screenshot({ path: join(shots, `pitch-edit-read-${name}.png`) });

    const layout = async (what) => {
      const bad = await overlaps(page, '.pedit, .pedit__head, .pedit__transport, .pedit__tools, .pedit__view, .pedit__main');
      check(bad.length === 0, `${name}: ${what}: nothing overlaps (${bad})`);
      const over = await page.evaluate(() => {
        const d = document.querySelector('.pedit').getBoundingClientRect();
        const kids = [...document.querySelectorAll('.pedit *')].filter((k) => k.getClientRects().length && k.tagName !== 'OPTION');
        const out = kids.filter((k) => {
          const r = k.getBoundingClientRect();
          return r.right > d.right + 1 || r.left < d.left - 1 || r.bottom > d.bottom + 1;
        });
        const roll = document.querySelector('.pedit__roll').getBoundingClientRect();
        const el = document.querySelector('.pedit');
        return {
          dialog: d.right > innerWidth || d.bottom > innerHeight || d.top < 0,
          scrolls: el.scrollHeight > el.clientHeight + 1,
          roll: Math.round(roll.height),
          inside: out.map((k) => k.className || k.tagName).slice(0, 4),
        };
      });
      check(
        !over.dialog && !over.scrolls && over.inside.length === 0 && over.roll >= 300,
        `${name}: ${what}: no overflow, the grid ${over.roll}px tall (${JSON.stringify(over)})`,
      );
    };
    await layout('notes read');

    // The keyboard: the first note chosen, then the fourth; a mouse drag moves it up two rows.
    const canvas = dialog.locator('.pedit__roll canvas');
    await canvas.focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    const before = await dialog.locator('.pedit__sel').innerText();
    check(/^E4 [+-]\d+ cents$/.test(before), `${name}: the fourth note is chosen and named (${before})`);
    const blob = await chosenBlob(page);
    check(!!blob, `${name}: the chosen note shows (${JSON.stringify(blob)})`);
    const box = await canvas.boundingBox();
    const rowH = blob.h / 0.84;
    const cx = box.x + blob.x + blob.w / 2;
    const cy = box.y + blob.y + blob.h / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy - rowH, { steps: 4 });
    await page.mouse.move(cx, cy - rowH * 2, { steps: 4 });
    await page.mouse.up();
    const after = await dialog.locator('.pedit__sel').innerText();
    check(after.startsWith('F#4 '), `${name}: dragged up two semitones: ${before} → ${after}`);
    const tag = await page.locator('.aclip').first().getAttribute('title');
    check(/pitch edited/.test(tag), `${name}: the clip says it is pitch edited (${tag})`);
    await page.waitForFunction(() => !/Making/.test(document.querySelector('.pedit__state')?.textContent ?? ''), null, { timeout: 30000 });
    await page.screenshot({ path: join(shots, `pitch-edit-moved-${name}.png`) });
    await layout('a note moved');

    // The arrow keys move the chosen note; Alt by cents.
    await canvas.focus();
    await page.keyboard.press('ArrowDown');
    check((await dialog.locator('.pedit__sel').innerText()).startsWith('F4 '), `${name}: Down moves it a semitone`);
    const c0 = Number((await dialog.locator('.pedit__sel').innerText()).match(/([+-]\d+) cents/)[1]);
    await page.keyboard.press('Alt+ArrowUp');
    const c1 = Number((await dialog.locator('.pedit__sel').innerText()).match(/([+-]\d+) cents/)[1]);
    check(Math.abs(c1 - c0 - 5) <= 1, `${name}: Alt+Up moves it 5 cents (${c0} → ${c1})`);

    // Split at the playhead (set on the ruler above the note): one note more.
    await page.mouse.click(cx, box.y + 9);
    await dialog.getByRole('button', { name: 'Split', exact: true }).click();
    await page.mouse.click(box.x + 60, box.y + 30);
    const split = await dialog.locator('.pedit__sel').innerText();
    check(split === `${NOTES.length + 1} notes`, `${name}: Split at the playhead cuts the note in two (${split})`);

    // Bypass: the recording as it was, the edits kept; then on again.
    const bypass = dialog.getByRole('button', { name: 'Bypass' });
    await bypass.click();
    check((await bypass.getAttribute('aria-pressed')) === 'true', `${name}: Bypass on`);
    check(!/pitch edited/.test(await page.locator('.aclip').first().getAttribute('title')), `${name}: bypassed, the song hears the recording`);
    await bypass.click();
    check(/pitch edited/.test(await page.locator('.aclip').first().getAttribute('title')), `${name}: Bypass off, the edits are heard again`);

    // Snap to scale on every note (none chosen: all), with a slider set for one.
    // Drawn around every note: all chosen.
    const cb = await canvas.boundingBox();
    await page.mouse.move(cb.x + 44, cb.y + 22);
    await page.mouse.down();
    await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2, { steps: 5 });
    await page.mouse.move(cb.x + cb.width - 2, cb.y + cb.height - 2, { steps: 5 });
    await page.screenshot({ path: join(shots, `pitch-edit-box-${name}.png`) });
    await page.mouse.up();
    const all = await dialog.locator('.pedit__sel').innerText();
    check(all === `${NOTES.length + 1} notes chosen`, `${name}: a box drawn around the notes chooses them all (${all})`);
    await dialog.getByRole('button', { name: 'Snap to scale' }).click();
    await dialog.getByRole('button', { name: 'Straighten drift' }).click();
    await page.screenshot({ path: join(shots, `pitch-edit-snapped-${name}.png`) });
    await layout('snapped');

    // Play for a moment (no errors), then undo back to nothing edited.
    await dialog.getByRole('button', { name: 'Play' }).click();
    await page.waitForTimeout(600);
    await dialog.getByRole('button', { name: 'Stop' }).click();
    await dialog.getByRole('button', { name: 'Done' }).click();
    await dialog.waitFor({ state: 'detached', timeout: 5000 });
    await page.evaluate(() => document.activeElement?.blur());
    for (let i = 0; i < 8; i++) await page.keyboard.press('Control+Z');
    await page.waitForTimeout(200);
    check(!/pitch edited/.test((await page.locator('.aclip').first().getAttribute('title')) ?? ''), `${name}: undo takes the edits away`);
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
