// Lumora Producer's help assistant, Describe an effect and One Knob effects
// in a real browser: the built web app (docs/producer) is served, a template
// opened, questions asked in command search (the answer, its steps and "Do
// it"), the One Knob panel turned, and an effect described in words for a
// part and the master, listened to and applied; the layout is checked for
// overlap and overflow at a desktop (1440 × 900) and an iPad (1024 × 768)
// size. Screenshots go to SHOTS (default: a temporary folder).
//
//   npm run producer:build && node e2e/producer-fx-help.mjs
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

/** Whether the element `sel` sits inside the window, its text is not cut off, and the page does not scroll. */
async function overflow(page, sel) {
  return page.evaluate((sel) => {
    const d = document.documentElement;
    const el = document.querySelector(sel);
    const r = el ? el.getBoundingClientRect() : null;
    const cut = el
      ? [...el.querySelectorAll('*')].filter((x) => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).overflowX === 'hidden' && x.clientWidth > 0).length
      : 0;
    return {
      page: d.scrollWidth > d.clientWidth || d.scrollHeight > d.clientHeight,
      panel: !r || r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5,
      sideways: !!el && el.scrollWidth > el.clientWidth + 1,
      cut,
    };
  }, sel);
}
const fits = (o) => !o.page && !o.panel && !o.sideways;

async function search(page, text) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+K');
  await page.keyboard.type(text);
  await page.waitForTimeout(250);
}
async function command(page, text) {
  await search(page, text);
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

    // 1. A question in command search: the answer with numbered steps, and Enter does it.
    await search(page, 'how do I sidechain the bass');
    const answer = page.getByRole('region', { name: 'Answer' });
    await answer.waitFor({ timeout: 5000 });
    const title = await answer.locator('strong').innerText();
    check(title === 'Sidechain a part to the kick (pump)', `${name}: the answer is about sidechaining (${title})`);
    check((await answer.locator('li').count()) >= 3, `${name}: the answer has numbered steps`);
    check((await answer.getByRole('button', { name: 'Pump on this part' }).isEnabled()) === true, `${name}: "Pump on this part" can run`);
    await page.screenshot({ path: join(shots, `help-sidechain-${name}.png`) });
    let ov = await overlaps(page, '.cmdk, .cmdk__help, .cmdk__help-head');
    check(ov.length === 0, `${name}: nothing overlaps in the answer (${ov})`);
    let o = await overflow(page, '.cmdk');
    check(fits(o), `${name}: command search with an answer fits the window (${JSON.stringify(o)})`);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    const tab = await page
      .locator('.mxr-ed__tab[aria-selected="true"]')
      .innerText()
      .catch(() => '');
    check(tab.trim() === 'Pump', `${name}: Enter opened the part's Pump in the Mixer (${tab.trim()})`);

    await search(page, 'make the kick punchier');
    await answer.waitFor({ timeout: 5000 });
    check((await answer.locator('strong').innerText()).includes('punchier'), `${name}: "make the kick punchier" is answered`);
    await page.screenshot({ path: join(shots, `help-punch-${name}.png`) });
    await page.keyboard.press('Escape');

    // Ask mode: questions to try.
    await command(page, 'ask how to do something');
    await page.getByRole('group', { name: 'Try asking' }).waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: 'Export to my keyboard' }).click();
    check((await answer.locator('strong').innerText()).includes('.sty'), `${name}: asking about the keyboard answers with the .sty`);
    await page.screenshot({ path: join(shots, `help-ask-${name}.png`) });
    o = await overflow(page, '.cmdk');
    check(fits(o), `${name}: Ask mode fits the window (${JSON.stringify(o)})`);
    await page.keyboard.press('Escape');

    // 2. One Knob effects on the chosen part.
    await command(page, 'one knob effects');
    const punch = page.getByRole('slider', { name: 'Punch' });
    await punch.waitFor({ timeout: 5000 });
    await punch.focus();
    for (let i = 0; i < 24; i++) await page.keyboard.press('ArrowUp');
    const v = Number(await punch.getAttribute('aria-valuenow'));
    check(v > 0.5, `${name}: the Punch knob turns (${v})`);
    check((await page.locator('[data-learn$=".punch"]').count()) >= 1, `${name}: the Punch knob can be MIDI-learned`);
    check((await page.locator('.mxr-slot[data-on="true"] .mxr-slot__name', { hasText: 'One Knob' }).count()) >= 1, `${name}: the strip shows One Knob is on`);
    await page.screenshot({ path: join(shots, `oneknob-${name}.png`) });
    ov = await overlaps(page, '.mxr-oneknob, .mxr-oneknob .mxr-knobs__group, .mxr-ed__head');
    check(ov.length === 0, `${name}: nothing overlaps in the One Knob panel (${ov})`);
    o = await overflow(page, '.mxr__edit');
    check(!o.page && !o.panel, `${name}: the One Knob panel fits the window (${JSON.stringify(o)})`);
    ov = await overlaps(page, '.mxr-slots');
    check(ov.length === 0, `${name}: the strips' effect slots don't overlap (${ov})`);

    // 3. Describe an effect on a part: listen, then apply.
    await command(page, 'describe an effect');
    const dfx = page.getByRole('dialog', { name: 'Describe an effect' });
    await dfx.waitFor({ timeout: 5000 });
    await dfx.getByRole('textbox', { name: 'The sound you want' }).fill('wide shimmering reverb on the pad');
    const chain = dfx.getByRole('list', { name: 'Effect chain' });
    await chain.waitFor({ timeout: 5000 });
    const lines = await chain.locator('li').allInnerTexts();
    check(
      lines.some((l) => l.startsWith('Reverb send')),
      `${name}: the chain has a reverb send (${lines.join(' | ')})`,
    );
    check((await dfx.getByRole('combobox', { name: 'Put it on' }).inputValue()) !== 'master', `${name}: the words put it on a part`);
    await dfx.getByRole('button', { name: 'Listen' }).click();
    await page.waitForTimeout(300);
    check((await dfx.getByRole('button', { name: 'Stop listening' }).count()) === 1, `${name}: Listen is on`);
    await page.screenshot({ path: join(shots, `describe-fx-${name}.png`) });
    ov = await overlaps(page, '.dfx, .dfx__row, .dfx__examples, .dfx .dialog__foot, .dfx__chain li');
    check(ov.length === 0, `${name}: nothing overlaps in Describe an effect (${ov})`);
    o = await overflow(page, '.dfx');
    check(fits(o), `${name}: Describe an effect fits the window (${JSON.stringify(o)})`);
    await dfx.getByRole('button', { name: 'Apply' }).click();
    check((await dfx.count()) === 0, `${name}: Apply closes it`);
    await page
      .getByRole('button', { name: 'Stop', exact: true })
      .first()
      .click()
      .catch(() => {});

    // 4. On the master.
    await command(page, 'describe an effect');
    await dfx.waitFor({ timeout: 5000 });
    await dfx.getByRole('combobox', { name: 'Put it on' }).selectOption('master');
    await dfx.getByRole('textbox', { name: 'The sound you want' }).fill('bright punchy glue with reverb');
    await dfx.getByText(/The master has no reverb/).waitFor({ timeout: 5000 });
    await page.screenshot({ path: join(shots, `describe-fx-master-${name}.png`) });
    o = await overflow(page, '.dfx');
    check(fits(o), `${name}: Describe an effect on the master fits the window (${JSON.stringify(o)})`);
    await dfx.getByRole('button', { name: 'Apply' }).click();
    await page.waitForTimeout(300);
    check((await page.locator('.mxr-strip--master .mxr-slot[data-on="true"]').count()) >= 2, `${name}: the master's EQ and glue are on`);
    await page.screenshot({ path: join(shots, `mixer-after-${name}.png`) });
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
