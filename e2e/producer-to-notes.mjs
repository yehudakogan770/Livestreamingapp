// Lumora Producer's "Convert to notes" (Audio to MIDI) in a real browser:
// the built web app (docs/producer) is served, a template opened, a made-up
// melody (a WAV of known notes) opened onto the song as an audio clip, the
// clip's right-click menu used to convert it (Melody, then Chords and Drums
// from the mode buttons), the notes written to a new row in one undo step,
// and the dialog checked for overlap and overflow at a desktop (1440 × 900)
// and an iPad (1024 × 768) size. Screenshots go to SHOTS (default: a
// temporary folder).
//
//   npm run producer:build && node e2e/producer-to-notes.mjs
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

// Eight notes, an 8th apart at 120 BPM… the template's tempo is read from the app below.
const NOTES = [60, 62, 64, 65, 67, 65, 64, 62, 60, 67, 72, 71];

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
    const wav = melodyWav(NOTES.map((p, i) => [i * beat, beat * 0.9, p]));
    await page.getByRole('tab', { name: 'Song', exact: true }).first().click();
    await page.waitForTimeout(400);
    await page.locator('.alanes__add input[type="file"]').setInputFiles({ name: 'Lead line.wav', mimeType: 'audio/wav', buffer: wav });
    const clip = page.locator('.aclip').first();
    await clip.waitFor({ timeout: 10000 });
    check(true, `${name}: the WAV opens as an audio clip`);

    // Right-click: the menu offers the three modes.
    await clip.click({ button: 'right', position: { x: 30, y: 20 } });
    const items = page.locator('.aclip__menu [role="menuitem"]');
    check((await items.count()) === 4, `${name}: the clip's menu offers melody, chords and drums (and Replace drums)`);
    await page.screenshot({ path: join(shots, `to-notes-menu-${name}.png`) });
    await items.first().click();
    const dialog = page.getByRole('dialog', { name: 'Convert to notes' });
    await dialog.waitFor({ timeout: 5000 });
    const info = dialog.locator('.tonotes__info span').first();
    await page.waitForFunction(() => /\d+ notes?,/.test(document.querySelector('.tonotes__info span')?.textContent ?? ''), null, { timeout: 30000 });
    const text = await info.innerText();
    const count = Number(text.match(/(\d+) note/)?.[1] ?? 0);
    check(count === NOTES.length, `${name}: melody reads ${NOTES.length} notes (${text})`);
    await dialog.getByRole('checkbox', { name: /Snap to/ }).check();
    await page.screenshot({ path: join(shots, `to-notes-melody-${name}.png`) });
    const layout = async (what) => {
      const bad = await overlaps(page, '.tonotes, .tonotes__modes, .tonotes__opts, .tonotes__write, .tonotes__head');
      check(bad.length === 0, `${name}: ${what}: nothing overlaps (${bad})`);
      const over = await page.evaluate(() => {
        const d = document.querySelector('.tonotes').getBoundingClientRect();
        const kids = [...document.querySelectorAll('.tonotes *')].filter((k) => k.getClientRects().length && k.tagName !== 'OPTION');
        const out = kids.filter((k) => {
          const r = k.getBoundingClientRect();
          return r.right > d.right + 1 || r.left < d.left - 1 || r.bottom > d.bottom + 1;
        });
        return { dialog: d.right > innerWidth || d.bottom > innerHeight || d.top < 0, inside: out.map((k) => k.className || k.tagName).slice(0, 4) };
      });
      check(!over.dialog && over.inside.length === 0, `${name}: ${what}: no overflow (${JSON.stringify(over)})`);
    };
    await layout('melody');

    // Chords and drums read too (a melody has no drums: the dialog says so, or finds a few).
    const modeButton = (mode) => dialog.locator('.tonotes__modes').getByRole('button', { name: mode, exact: true });
    const advice = dialog.locator('.tonotes__advice');
    const write = dialog.getByRole('button', { name: 'Write notes' });
    check((await advice.count()) === 0, `${name}: no advice when the mode suits the clip`);
    for (const mode of ['Chords', 'Drums']) {
      await modeButton(mode).click();
      await page.waitForFunction(() => !document.querySelector('.tonotes__over[role="status"]')?.textContent?.includes('Reading'), null, { timeout: 30000 });
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(shots, `to-notes-${mode.toLowerCase()}-${name}.png`) });
      await layout(mode.toLowerCase());
    }
    // A melody read as drums: the dialog says so, and Write is not the main button.
    const said = await advice.innerText().catch(() => '');
    check(
      said.includes('This clip sounds like a melody, not drums. Try Melody or Chords.'),
      `${name}: drums on a melody says to try Melody or Chords (${said})`,
    );
    check(!(await write.getAttribute('class')).includes('btn--primary'), `${name}: Write is not the main button then`);
    check((await dialog.locator('option', { hasText: 'A new row over the song' }).count()) === 0, `${name}: drums are written to a part, not a new row`);

    // Back to the melody (from the advice): written to a new row, one undo step.
    await advice.getByRole('button', { name: 'Melody', exact: true }).click();
    await page.waitForFunction(() => /\d+ notes?,/.test(document.querySelector('.tonotes__info span')?.textContent ?? ''), null, { timeout: 30000 });
    const rows = () => page.evaluate(() => document.querySelectorAll('.clips__head--played').length);
    const before = await rows();
    check(
      (await advice.count()) === 0 && (await write.getAttribute('class')).includes('btn--primary'),
      `${name}: the advice goes and Write is the main button again`,
    );
    await write.click();
    await dialog.waitFor({ state: 'detached', timeout: 5000 });
    const toast = await page
      .locator('.toast')
      .first()
      .innerText()
      .catch(() => '');
    check(/written to a new row/.test(toast), `${name}: writing says where the notes went (${toast})`);
    await page.screenshot({ path: join(shots, `to-notes-written-${name}.png`) });
    const shown = await rows();
    check(shown === before + 1, `${name}: the new row shows in the Clips view (${before} → ${shown})`);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+Z');
    await page.waitForTimeout(200);
    const after = await rows();
    check(after === before, `${name}: one undo takes the notes away (${shown} → ${after})`);

    // A drum loop read as a melody: the dialog suggests Drums, one click switches.
    await page.locator('.alanes__add input[type="file"]').setInputFiles({ name: 'Drum loop.wav', mimeType: 'audio/wav', buffer: drumWav(beat, 4) });
    const drumClip = page.locator('.aclip', { hasText: 'Drum loop' }).first();
    await drumClip.waitFor({ timeout: 10000 });
    await drumClip.click({ button: 'right', position: { x: 30, y: 20 } });
    await page.locator('.aclip__menu [role="menuitem"]').first().click();
    await dialog.waitFor({ timeout: 5000 });
    const drumSaid = await advice
      .waitFor({ timeout: 30000 })
      .then(() => advice.innerText())
      .catch(() => '');
    check(drumSaid.includes('This clip sounds like drums, not a melody. Try Drums.'), `${name}: a melody on a drum loop says to try Drums (${drumSaid})`);
    check(!(await write.getAttribute('class')).includes('btn--primary'), `${name}: Write is not the main button then`);
    await page.screenshot({ path: join(shots, `to-notes-advice-${name}.png`) });
    await layout('advice');
    await advice.getByRole('button', { name: 'Drums', exact: true }).click();
    await page.waitForFunction(() => /\d+ hits?,/.test(document.querySelector('.tonotes__info span')?.textContent ?? ''), null, { timeout: 30000 });
    check(
      (await modeButton('Drums').getAttribute('aria-pressed')) === 'true' && (await advice.count()) === 0,
      `${name}: one click switches to Drums and the advice goes (${await dialog.locator('.tonotes__info span').first().innerText()})`,
    );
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
