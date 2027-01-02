// A whole-app quality sweep of Lumora Producer, on the built app (docs/ is
// served, as on the website). Run `npm run producer:build` first.
//
// At each screen size (1440 × 900 desktop with a mouse; with touch: 1024 × 768 iPad, 768 × 1024 iPad
// upright, 844 × 390 phone sideways, and a quick 390 × 844 phone upright pass
// of the main pages) it opens the library, a beat from a template, every
// page and tab (Make and its editor tabs, Keyboard, Song, Play live) and
// every command in the command search that needs no file picker, mic, MIDI
// device or internet. After each it looks for:
//   - page errors and console errors,
//   - controls off the screen (and the page itself wider than the screen),
//   - controls covered by other controls,
//   - text cut off by its box,
//   - buttons and fields with no accessible name,
//   - dialogs that don't close with Escape or with their Close button,
// and (desktop) undoes each command that changed the beat and checks the
// beat is back as it was, opens every template from the library, and clicks
// every button of the main pages to find ones that do nothing.
//
//   npm run producer:build && node e2e/producer-sweep.mjs
//   SIZES=desktop,ipad  only those sizes      SHOTS=dir  screenshots of problems
//   VERBOSE=1           every finding, not only the first of each kind
//   ONLY=regex          only the commands whose names match
//   PRESS=all           press the main pages' buttons at every size (not only desktop)
// Needs Playwright with Chromium (PLAYWRIGHT_MODULE and CHROMIUM_PATH can
// point at them). Exits 1 when anything was found.

import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', 'docs');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const shots = process.env.SHOTS ?? mkdtempSync(join(tmpdir(), 'producer-sweep-'));
mkdirSync(shots, { recursive: true });
const VERBOSE = !!process.env.VERBOSE;
/** ONLY=regex: only the commands whose names match (to look into one). */
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null;
const started = Date.now();

if (!existsSync(join(root, 'producer', 'index.html'))) {
  console.error('Build the app first: npm run producer:build');
  process.exit(2);
}

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.wasm': 'application/wasm',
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
const APP = `http://127.0.0.1:${port}/producer/`;

const SIZES = {
  desktop: { width: 1440, height: 900 },
  ipad: { width: 1024, height: 768 },
  'ipad-upright': { width: 768, height: 1024 },
  'phone-sideways': { width: 844, height: 390 },
  'phone-upright': { width: 390, height: 844 },
};
const wanted = (process.env.SIZES ?? Object.keys(SIZES).join(',')).split(',');

/**
 * Commands not run: they need a file picker, the mic, a MIDI device or the
 * internet, print, download a file, or would leave the page.
 */
const SKIP = [
  /^Open a file/,
  /^Open a Ketron/,
  /^MIDI song to style/,
  /^Import purchased/,
  /^Make a beat from a song/,
  /^Split stems/,
  /^Keep all sounds for offline/,
  /^MIDI learn/,
  /^MIDI mappings/,
  /keyboard's tempo/,
  /^Print/,
  /^Save sheet music as MusicXML/,
  /^Export/,
  /^Save as…/,
  /^Save as/, // a file to download (a save dialog in the desktop app)
  /^Save a backup/,
  /^Sign in/,
  /^Record into/,
  /^Start a Jam/,
  /^End the Jam/,
  /^Vocoder|^Talk box/, // asks for the mic
  /^Capture audio/, // needs something heard first; tested by its own e2e
  /^Compare with a reference/, // asks for a file
  /^Search commands$/,
];
/** Commands that do nothing you can see when nothing plays, or when what they choose is chosen already. */
const IDLE = /^(Empty: stop|Stop |Stop every sound|Stop all clips|Turn every FX pad off|Stop the Multi Pads|Edit the .* part|Go to |Chord Looper: clear)/;
/** Commands that start sound: stopped right after. */
const PLAYS = /^Play|^Song: play|Play the song|^Play Multi Pad|Section Reset/;

const findings = []; // { size, where, kind, what }
const counts = { states: 0, commands: 0, skipped: 0, undoChecked: 0, dialogs: 0, buttons: 0, templates: 0 };
function report(size, where, kind, what) {
  // Layout findings are the same wherever they show; what a command does is its own.
  const key = ['no-effect', 'no-close', 'no-escape', 'undo', 'dead', 'error'].includes(kind) ? `${kind}|${where}|${what}` : `${kind}|${what}`;
  const dup = findings.find((f) => f.key === key);
  findings.push({ size, where, kind, what, key, dup: !!dup });
  if (!dup || VERBOSE) console.log(`  ${kind.padEnd(12)} [${size}] ${where}: ${what}`);
}

/** The checks run in the page: what is wrong with the screen as it is now. */
function auditInPage() {
  const out = { offscreen: [], covered: [], clipped: [], unnamed: [], pageWide: false };
  const vw = innerWidth;
  const vh = innerHeight;
  const d = document.documentElement;
  out.pageWide = d.scrollWidth > d.clientWidth + 1;
  const docScrolls = d.scrollHeight > d.clientHeight + 1 && getComputedStyle(document.body).overflowY !== 'hidden';
  const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter((x) => x.getClientRects().length);
  const top = dialogs[dialogs.length - 1] ?? null;
  const scope = top && (top.getAttribute('aria-modal') === 'true' || top.closest('.scrim, .sc__scrim')) ? top : document.body;
  const cls = (el) => (el.getAttribute?.('class') || el.tagName).split(' ')[0];
  const name = (el) => {
    const t = (el.getAttribute('aria-label') || el.innerText || el.value || el.title || el.className || el.tagName).toString();
    return t.replace(/\s+/g, ' ').trim().slice(0, 50);
  };
  const shown = (el) => {
    if (!el.getClientRects().length) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.opacity !== '0';
  };
  /** The part of el's box not hidden by ancestors that clip. */
  const visibleRect = (el) => {
    const r = el.getBoundingClientRect();
    let l = r.left;
    let t = r.top;
    let rt = r.right;
    let b = r.bottom;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
        const q = p.getBoundingClientRect();
        if (s.overflowX !== 'visible') {
          l = Math.max(l, q.left);
          rt = Math.min(rt, q.right);
        }
        if (s.overflowY !== 'visible') {
          t = Math.max(t, q.top);
          b = Math.min(b, q.bottom);
        }
      }
      if (s.position === 'fixed') break;
    }
    return { left: l, top: t, right: rt, bottom: b, w: rt - l, h: b - t };
  };
  const controls = [
    ...scope.querySelectorAll(
      'button, input:not([type=hidden]), select, textarea, a[href], [role=button], [role=tab], [role=slider], [role=checkbox], [role=switch], [role=option]',
    ),
  ].filter(shown);
  // Cut: a control partly hidden by a box that can't be scrolled (overflow: hidden). Inside a
  // box that scrolls it can be scrolled to, so the search stops there.
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) continue;
    let stopX = false;
    let stopY = false;
    for (let p = el.parentElement; p && p !== document.body && !(stopX && stopY); p = p.parentElement) {
      const st = getComputedStyle(p);
      const q = p.getBoundingClientRect();
      const hiddenX = st.overflowX === 'hidden' || st.overflowX === 'clip';
      const hiddenY = st.overflowY === 'hidden' || st.overflowY === 'clip';
      const cutX = !stopX && hiddenX && (r.left < q.left - 2 || r.right > q.right + 2) && r.right > q.left && r.left < q.right;
      const cutY = !stopY && hiddenY && (r.top < q.top - 2 || r.bottom > q.bottom + 2) && r.bottom > q.top && r.top < q.bottom;
      if (cutX || cutY) {
        out.offscreen.push(`${name(el)} cut by ${cls(p)}`);
        break;
      }
      if (st.overflowX === 'auto' || st.overflowX === 'scroll') stopX = true;
      if (st.overflowY === 'auto' || st.overflowY === 'scroll') stopY = true;
      if (st.position === 'fixed') break;
    }
  }
  // Off the screen: a control whose visible part runs past the edge of the window.
  for (const el of controls) {
    const v = visibleRect(el);
    if (v.w <= 1 || v.h <= 1) continue;
    const outX = v.right > vw + 1 || v.left < -1;
    const outY = !docScrolls && (v.bottom > vh + 1 || v.top < -1);
    if (outX || outY) out.offscreen.push(`${name(el)} (${Math.round(v.left)},${Math.round(v.top)}–${Math.round(v.right)},${Math.round(v.bottom)})`);
  }
  // Covered: the middle of a control belongs to another element that is not inside it or around it.
  for (const el of controls) {
    const v = visibleRect(el);
    if (v.w < 6 || v.h < 6) continue;
    const x = (v.left + v.right) / 2;
    const y = (v.top + v.bottom) / 2;
    if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
    const at = document.elementFromPoint(x, y);
    if (!at || el.contains(at) || at.contains(el)) continue;
    // A label around its own field, or a control in the same labeled group.
    if (at.closest('label')?.contains(el)) continue;
    // The scrim of a non-modal sheet, toasts and the live MIDI-learn marks are meant to sit on top.
    if (at.closest('.toast, .update, .mlearn, .renderjob, [data-sweep-ignore]')) continue;
    // Content scrolls under a sticky bar (the Sound Designer's keys on a phone) on purpose.
    let sticky = false;
    for (let p = at; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).position === 'sticky' && !p.contains(el)) sticky = true;
    if (sticky) continue;
    // A panel (a popover) over the page covers the page on purpose.
    const panel = at.closest('[role="dialog"], [role="menu"], [role="listbox"]');
    if (panel && !panel.contains(el)) continue;
    const ctl = at.closest('button, input, select, textarea, a[href], [role=button], [role=tab], [role=slider], [role=option]');
    out.covered.push(`${name(el)} under ${at.closest('[class]')?.className?.toString().split(' ')[0] || at.tagName}${ctl ? ` (${name(ctl)})` : ''}`);
  }
  // Text cut off: a box with its own text that is wider or taller than it shows, with no ellipsis.
  for (const el of scope.querySelectorAll('button, label, span, p, h1, h2, h3, h4, div, td, th, li, option, a, strong, em')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || !shown(el)) continue;
    const s = getComputedStyle(el);
    if (s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none') continue;
    const cutX = s.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0;
    const cutY = s.overflowY === 'hidden' && el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 0;
    if ((cutX && s.overflowX === 'hidden') || cutY) {
      // Cut by its box, or by the window while it can't be scrolled to.
      out.clipped.push(`"${el.innerText.replace(/\s+/g, ' ').trim().slice(0, 40)}" (${el.className?.toString().split(' ')[0] || el.tagName})`);
    }
  }
  // No accessible name.
  for (const el of controls) {
    if (el.tagName === 'INPUT' && ['hidden', 'submit', 'button'].includes(el.type)) continue;
    const label =
      el.getAttribute('aria-label') ||
      el.getAttribute('aria-labelledby') ||
      el.getAttribute('title') ||
      (el.labels && [...el.labels].some((l) => l.innerText.trim())) ||
      (['BUTTON', 'A'].includes(el.tagName) || el.getAttribute('role') ? el.innerText.trim() || el.querySelector('img[alt]')?.alt : '') ||
      (el.tagName === 'SELECT' && el.closest('label')?.innerText.trim()) ||
      (el.tagName === 'INPUT' && el.closest('label')?.innerText.trim()) ||
      el.getAttribute('placeholder');
    if (!label)
      out.unnamed.push(
        `${el.tagName.toLowerCase()}.${el.className?.toString().split(' ')[0] ?? ''} in ${el.parentElement?.className?.toString().split(' ')[0] || '?'}`,
      );
  }
  for (const k of ['offscreen', 'covered', 'clipped', 'unnamed']) out[k] = [...new Set(out[k])];
  return out;
}

/** Everything the open beat holds (the library in the browser's storage), without save times. */
function projectInPage() {
  return new Promise((resolve) => {
    const req = indexedDB.open('lumora-producer');
    req.onerror = () => resolve('');
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('styles')) return resolve('');
      const all = db.transaction('styles').objectStore('styles').getAll();
      all.onsuccess = () => {
        const list = all.result.map(({ updated, ...s }) => s).sort((a, b) => (a.id < b.id ? -1 : 1));
        db.close();
        resolve(JSON.stringify(list));
      };
      all.onerror = () => resolve('');
    };
  });
}

class Sweep {
  constructor(size, page) {
    this.size = size;
    this.page = page;
    this.errors = [];
    page.on('pageerror', (e) => this.errors.push(`page error: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const t = m.text();
      // Sounds the test server doesn't have, and the account server (no internet here).
      if (/Failed to load resource|net::ERR|supabase/i.test(t)) return;
      this.errors.push(`console: ${t.slice(0, 160)}`);
    });
    page.on('dialog', (d) => void d.dismiss());
    page.on('filechooser', () => {});
  }

  async audit(where, { shot = true } = {}) {
    counts.states++;
    const { page, size } = this;
    for (const e of this.errors.splice(0)) report(size, where, 'error', e);
    const a = await page.evaluate(auditInPage);
    let bad = false;
    if (a.pageWide) (report(size, where, 'page-wide', 'the page is wider than the window'), (bad = true));
    for (const x of a.offscreen) (report(size, where, 'off-screen', x), (bad = true));
    for (const x of a.covered) (report(size, where, 'overlap', x), (bad = true));
    for (const x of a.clipped) (report(size, where, 'clipped', x), (bad = true));
    for (const x of a.unnamed) (report(size, where, 'no-name', x), (bad = true));
    if (bad && shot) await page.screenshot({ path: join(shots, `${size}-${where.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}.png`) }).catch(() => {});
  }

  /** A dialog, a window or a panel is open. */
  async dialogOpen() {
    return this.page.evaluate(() => [...document.querySelectorAll('.scrim, .sc__scrim, [role="dialog"]')].some((d) => d.getClientRects().length));
  }

  async closeAll() {
    for (let i = 0; i < 4 && (await this.dialogOpen()); i++) {
      await this.page.keyboard.press('Escape');
      await this.page.waitForTimeout(80);
    }
  }

  /**
   * Save what is waiting to be saved now: the app saves 0.6 s after a change, and at once
   * when the page is hidden, so the page is told it was hidden (nothing else listens for it).
   */
  async settled() {
    await this.page.evaluate(async () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.visibilityState;
      await new Promise((r) => setTimeout(r, 40));
    });
  }

  async project() {
    return this.page.evaluate(projectInPage);
  }

  async ensureBeat() {
    const { page } = this;
    if (await page.locator('.bar').count()) return;
    await this.closeAll();
    const first = page
      .locator('button')
      .filter({ hasText: / · \d+\/\d+/ })
      .first();
    if (await first.count()) await first.click();
    await page.waitForSelector('.bar', { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(300);
  }

  /** The commands listed in the search now: { title, enabled }. */
  async listCommands() {
    const { page } = this;
    await this.closeAll();
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+K');
    await page.waitForSelector('.cmdk__item', { timeout: 3000 });
    const list = await page.evaluate(() =>
      [...document.querySelectorAll('.cmdk__item')].map((e) => ({
        title: e.querySelector('.cmdk__title')?.textContent ?? '',
        enabled: e.getAttribute('aria-disabled') !== 'true',
        group: e.closest('[role=presentation]')?.querySelector('.cmdk__group')?.textContent ?? '',
      })),
    );
    await this.closeAll();
    const seen = new Set();
    return list.filter((c) => c.group !== 'Recent' && !seen.has(c.title) && seen.add(c.title));
  }

  /** Run a command by its exact title from the search. False when it wasn't found or can't run. */
  async run(title) {
    const { page } = this;
    await this.closeAll();
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+K');
    const input = page.locator('.cmdk__input');
    await input.waitFor({ timeout: 3000 });
    await input.fill(title, { timeout: 3000 }).catch(async (e) => {
      if (process.env.DEBUG)
        console.log(
          await page.evaluate(() =>
            [...document.querySelectorAll('.cmdk__input, [role=dialog]')].map(
              (x) => `${x.className} ${x.getAttribute('aria-label')} ${JSON.stringify(x.getBoundingClientRect())} ${getComputedStyle(x).visibility}`,
            ),
          ),
        );
      throw e;
    });
    const hit = await page.evaluate((title) => {
      const it = [...document.querySelectorAll('.cmdk__item')].find(
        (e) => e.querySelector('.cmdk__title')?.textContent === title && e.getAttribute('aria-disabled') !== 'true',
      );
      if (!it) return false;
      it.click();
      return true;
    }, title);
    if (!hit) {
      await this.closeAll();
      return false;
    }
    await page.waitForTimeout(150);
    return true;
  }

  async stopSound() {
    await this.run('Stop every sound');
  }
}

/** The dialog on top: its name. */
async function topDialog(page) {
  return page.evaluate(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].filter((x) => x.getClientRects().length);
    return d.length ? d[d.length - 1].getAttribute('aria-label') || d[d.length - 1].className : null;
  });
}

/** What the screen shows (text, pressed and chosen states, the focus), to tell whether something happened. */
async function screenKey(page) {
  return page.evaluate(() => {
    const states = [...document.querySelectorAll('[aria-pressed], [aria-selected], [aria-checked], input, select, button')]
      .map(
        (e) =>
          `${e.disabled ?? ''}${e.getAttribute('aria-pressed')}${e.getAttribute('aria-selected')}${e.getAttribute('aria-checked')}${e.checked ?? ''}${e.value ?? ''}`,
      )
      .join(',');
    const data = [...document.querySelectorAll('button')].map((b) => Object.values(b.dataset).join('')).join(',');
    const f = document.activeElement;
    return `${document.body.innerText}|${states}|${data}|${f?.tagName}${f?.className}|${document.querySelectorAll('*').length}`;
  });
}

const spent = {};
if (process.env.TIMING)
  for (const k of ['audit', 'run', 'settled', 'project', 'closeAll', 'dialogOpen']) {
    const f = Sweep.prototype[k];
    Sweep.prototype[k] = async function (...a) {
      const t = Date.now();
      try {
        return await f.apply(this, a);
      } finally {
        spent[k] = (spent[k] ?? 0) + Date.now() - t;
      }
    };
  }

let phaseAt = Date.now();
function phase(what) {
  console.log(`  · ${what} (${((Date.now() - phaseAt) / 1000).toFixed(0)} s)`);
  phaseAt = Date.now();
}

async function sweepSize(size, browser) {
  phaseAt = Date.now();
  const viewport = SIZES[size];
  const quick = size === 'phone-upright';
  const desktop = size === 'desktop';
  console.log(`\n== ${size} (${viewport.width} × ${viewport.height}) ==`);
  const fresh = async () => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: size !== 'desktop', acceptDownloads: true });
    const page = await context.newPage();
    const s = new Sweep(size, page);
    await page.goto(APP);
    return { context, page, s };
  };
  let { context, page, s } = await fresh();
  await page.waitForSelector('button', { timeout: 10000 });
  await page.waitForTimeout(600);
  await s.audit('Library');

  // ---- Templates (desktop: every one; others: the first) ----
  const templateButtons = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('button')]
        .filter((b) => / \d+ · \d+\/\d+$/.test(b.innerText.replace(/\s+/g, ' ').trim()))
        .map(
          (b, i) => (
            b.setAttribute('data-sweep-tpl', String(i)),
            b.innerText
              .replace(/\s+/g, ' ')
              .trim()
              .replace(/ \d+ · \d+\/\d+$/, '')
          ),
        ),
    );
  const names = await templateButtons();
  if (!names.length) report(size, 'Library', 'missing', 'no templates listed');
  for (const name of desktop ? names : names.slice(0, 1)) {
    const i = (await templateButtons()).indexOf(name);
    const btn = page.locator(`[data-sweep-tpl="${i}"]`);
    if (i < 0 || !(await btn.count())) {
      report(size, 'Library', 'missing', `template ${name} not found`);
      continue;
    }
    await btn.click();
    const opened = await page.waitForSelector('.bar', { timeout: 5000 }).then(
      () => true,
      () => false,
    );
    if (!opened) {
      report(size, `Template ${name}`, 'dead', 'opening it showed no beat');
      continue;
    }
    await page.waitForTimeout(250);
    counts.templates++;
    await s.audit(`Template ${name}`, { shot: name === names[0] });
    if (desktop && name !== names.at(-1)) {
      await s.run('Library (your styles)');
      await page.waitForSelector('[data-sweep-tpl], button >> text=/ · /', { timeout: 3000 }).catch(() => {});
    }
  }
  phase('templates');
  // The rest on the first template, in a fresh library (so reading the beat back stays quick).
  if (desktop) {
    await context.close();
    ({ context, page, s } = await fresh());
    await page.waitForSelector('button', { timeout: 10000 });
    await page.waitForTimeout(400);
  }
  await s.ensureBeat();

  // ---- Pages and the Make tabs ----
  const views = await page.evaluate(() => [...document.querySelectorAll('.bar__views [role=tab]')].map((b) => b.textContent.trim()));
  for (const v of views.length ? views : ['Make', 'Keyboard', 'Song', 'Play live']) {
    const b = page.locator('.bar__views [role=tab]').filter({ hasText: v }).first();
    if (!(await b.count())) continue;
    await b.click();
    await page.waitForTimeout(300);
    await s.audit(`Page ${v}`);
    if (v === 'Make' && !quick) {
      const tabs = await page.evaluate(() => [...document.querySelectorAll('.lower .tabs [role=tab]')].map((b) => b.textContent.trim()));
      for (const t of tabs) {
        const tb = page.locator('.lower .tabs [role=tab]').filter({ hasText: t }).first();
        if (!(await tb.isVisible())) continue;
        await tb.click();
        await page.waitForTimeout(250);
        await s.audit(`Make tab ${t}`);
      }
    }
  }
  const make = page.locator('.bar__views [role=tab]').first();
  if (await make.count()) await make.click();

  if (quick) {
    for (const t of ['Search commands', 'Mixer', 'Sound Designer', 'Sampler', 'More settings', 'Keyboard shortcuts', 'Ask how to do something…']) {
      if (t === 'Search commands') {
        await s.closeAll();
        await page.keyboard.press('Control+K');
        await page.waitForTimeout(250);
        await s.audit('Command search');
        continue;
      }
      if (await s.run(t)) await s.audit(`Command ${t}`);
    }
    await s.closeAll();
    await context.close();
    return;
  }

  phase('pages');
  // ---- The command search ----
  await s.closeAll();
  await page.keyboard.press('Control+K');
  await page.waitForTimeout(250);
  await s.audit('Command search');
  await s.closeAll();

  const commands = await s.listCommands();
  // The beat as it is now (kept from one command to the next: reading it takes time).
  let current = desktop ? (await s.settled(), await s.project()) : '';
  for (const c of commands) {
    if (!c.enabled || !c.title) continue;
    if (ONLY && !ONLY.test(c.title)) continue;
    if (SKIP.some((r) => r.test(c.title))) {
      if (desktop) counts.skipped++;
      continue;
    }
    // Only the first of a long family (Shaper presets, Multi Pads 1–8, masters…) at the smaller sizes.
    if (!desktop && /^(Shaper|Multiband|Transient shaper|Master|Play Multi Pad|Go to|Edit the): /.test(c.title)) continue;
    if (!desktop && /^(Play Multi Pad [2-9]|Go to |Edit the )/.test(c.title)) continue;
    if (!(await page.locator('.bar').count())) {
      await s.ensureBeat();
      if (desktop) current = (await s.settled(), await s.project());
    }
    if (desktop) current = (await s.settled(), await s.project());
    const before = current;
    const t0 = Date.now();
    try {
      const screenBefore = await screenKey(page);
      const ran = await s.run(c.title);
      if (!ran) continue; // Not available here now (a screen's own commands).
      counts.commands++;
      const where = `Command “${c.title}”`;
      await page.waitForTimeout(150);
      await s.audit(where);
      const dlg = await topDialog(page);
      if (dlg && (await s.dialogOpen())) {
        counts.dialogs++;
        // Escape closes it.
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);
        if (await s.dialogOpen()) {
          const still = await topDialog(page);
          if (still === dlg) report(size, where, 'no-escape', `Escape doesn't close “${dlg}”`);
          await s.closeAll();
        }
        // Every button in it does something (desktop).
        if (desktop)
          await pressInDialog(s, c.title, where).catch(async (e) => {
            report(size, where, 'crash', `pressing the buttons in its dialog: ${String(e).split('\n')[0]}`);
            await page.screenshot({ path: join(shots, `${size}-crash-${c.title.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}.png`) }).catch(() => {});
            for (let i = 0; i < 4; i++) await page.keyboard.press('Escape');
          });
        // Its Close button closes it (desktop). The command search closes with Escape or a tap outside.
        if (desktop && !/^(Search commands|Ask how)/.test(c.title) && (await s.run(c.title)) && (await s.dialogOpen())) {
          const close = page
            .locator('[role="dialog"]')
            .last()
            .locator('button')
            .filter({ hasText: /^(Close|Done|Cancel)$/ })
            .or(
              page
                .locator('[role="dialog"]')
                .last()
                .getByRole('button', { name: /^Close/ }),
            );
          if (await close.count()) {
            const pressed = await close
              .first()
              .click({ timeout: 3000 })
              .then(
                () => true,
                () => false,
              );
            await page.waitForTimeout(150);
            if (!pressed) report(size, where, 'no-close', `the Close button of “${dlg}” can't be pressed (covered or off)`);
            else if ((await topDialog(page)) === dlg) report(size, where, 'no-close', `its Close button doesn't close “${dlg}”`);
          } else report(size, where, 'no-close', `“${dlg}” has no Close button`);
          await s.closeAll();
        }
      } else if (desktop && !PLAYS.test(c.title) && !IDLE.test(c.title) && c.group !== 'Screens') {
        let after = await screenKey(page);
        if (after === screenBefore) after = (await page.waitForTimeout(400), await screenKey(page));
        if (after === screenBefore) {
          await s.settled();
          if ((await s.project()) === before) {
            // Maybe a toast or a panel changed; the element count is in the key, so nothing visible happened.
            report(size, where, 'no-effect', 'nothing changed on the screen or in the beat');
          }
        }
      }
      if (PLAYS.test(c.title)) await s.stopSound();
      await s.closeAll();
      // Undo brings the beat back.
      if (desktop) {
        await s.settled();
        const after = await s.project();
        current = after;
        if (after !== before && !/^(Undo|Redo)$/.test(c.title) && (await page.locator('.bar').count())) {
          const beforeIds = JSON.parse(before || '[]').map((x) => x.id);
          const afterIds = JSON.parse(after || '[]').map((x) => x.id);
          // A new beat (a copy, a new style) is not undone; an edit is.
          if (afterIds.length === beforeIds.length) {
            counts.undoChecked++;
            await page.evaluate(() => document.activeElement?.blur());
            await page.keyboard.press('Control+z');
            await s.settled();
            await page.waitForTimeout(300);
            await s.settled();
            const undone = await s.project();
            current = undone;
            if (undone !== before) {
              const a = JSON.parse(before);
              const b = JSON.parse(undone);
              const diff = [];
              for (let i = 0; i < Math.max(a.length, b.length); i++)
                for (const k of new Set([...Object.keys(a[i] ?? {}), ...Object.keys(b[i] ?? {})]))
                  if (JSON.stringify(a[i]?.[k]) !== JSON.stringify(b[i]?.[k])) diff.push(k);
              report(size, where, 'undo', `Undo didn't bring the beat back (differs in: ${[...new Set(diff)].join(', ')})`);
            }
          }
        }
      }
    } catch (e) {
      report(size, `Command “${c.title}”`, 'crash', `the sweep got stuck: ${String(e).split('\n')[0]}`);
      await page.screenshot({ path: join(shots, `${size}-stuck-${c.title.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}.png`) }).catch(() => {});
      for (let i = 0; i < 4; i++) await page.keyboard.press('Escape');
    }
    if (process.env.TIMING) console.log(`    ${Date.now() - t0} ms  ${c.title}`);
  }

  phase(desktop ? 'commands (and the buttons in their dialogs)' : 'commands');
  // ---- Every button of the main pages does something (desktop) ----
  if (desktop || process.env.PRESS === 'all') {
    await pressButtons(s);
    phase('buttons of the main pages');
  }
  await context.close();
}

/** Buttons that are not pressed: they leave the beat, open files, record, or delete. */
const DONT_PRESS =
  /^(undo|redo)$|delete|remove|sign in|save as|import|open a file|record|export|download|choose a file|open sound file|^back|library|print|keep for offline|clear|reset|new empty|learn|^rec$/i;

/** Buttons that only make sound, start playing, or close: not pressed in dialogs. */
const SOUND_OR_CLOSE = /play|start|preview|listen|hear|audition|stop|^(close|done|cancel|ok|later|not now)$|^close /i;

/** Press the buttons of the dialog a command opens (a few of each kind); then undo what they changed. */
async function pressInDialog(s, title, where) {
  const { page } = s;
  await s.closeAll();
  if (!(await s.run(title)) || !(await s.dialogOpen())) return;
  await s.settled();
  const before = await s.project();
  let last = before;
  const pressed = new Set();
  let presses = 0;
  for (let n = 0; n < 20 && presses < 8; n++) {
    if (!(await s.dialogOpen()) && (!(await s.run(title)) || !(await s.dialogOpen()))) break;
    const next = await page.evaluate(
      ({ dont, skip, pressed }) => {
        const d = [...document.querySelectorAll('[role="dialog"]')].filter((x) => x.getClientRects().length).pop();
        if (!d) return null;
        for (const b of document.querySelectorAll('[data-sweep]')) b.removeAttribute('data-sweep');
        const re = new RegExp(dont, 'i');
        const sk = new RegExp(skip, 'i');
        const seen = new Map();
        for (const b of d.querySelectorAll('button, [role=button]')) {
          if (!b.getClientRects().length || b.disabled || b.getAttribute('aria-disabled') === 'true') continue;
          const name = (b.getAttribute('aria-label') || b.innerText || b.title || '').replace(/\s+/g, ' ').trim();
          if (!name || re.test(name) || sk.test(name) || /\(hold\)/.test(b.title)) continue;
          // The tab or choice already chosen.
          if (b.getAttribute('aria-selected') === 'true' || (b.getAttribute('role') === 'radio' && b.getAttribute('aria-checked') === 'true')) continue;
          const k = seen.get(name) ?? 0;
          seen.set(name, k + 1);
          const id = `${name}#${k}`;
          if (pressed.includes(id)) continue;
          b.setAttribute('data-sweep', '1');
          return { id, name, k, dialog: d.getAttribute('aria-label') || '' };
        }
        return null;
      },
      { dont: DONT_PRESS.source, skip: SOUND_OR_CLOSE.source, pressed: [...pressed] },
    );
    if (!next) break;
    pressed.add(next.id);
    if (next.k > 1) continue;
    counts.buttons++;
    presses++;
    const screenBefore = await screenKey(page);
    const pages = page.context().pages().length;
    await page
      .locator('[data-sweep="1"]')
      .first()
      .click({ timeout: 1500 })
      .catch(() => {});
    await page.waitForTimeout(200);
    let did = (await screenKey(page)) !== screenBefore || page.context().pages().length !== pages;
    if (!did) did = (await page.waitForTimeout(400), await screenKey(page)) !== screenBefore;
    // A change drawn only on a canvas (notes) shows in the beat itself.
    if (!did) {
      await s.settled();
      const now = await s.project();
      did = now !== last;
      last = now;
    }
    if (!did) report(s.size, where, 'no-effect', `button “${next.name}” in “${next.dialog}” does nothing`);
    for (const e of s.errors.splice(0)) report(s.size, `${where}, button “${next.name}”`, 'error', e);
  }
  await s.run('Stop every sound');
  await s.closeAll();
  // Undo what the presses changed.
  for (let i = 0; i < 16; i++) {
    await s.settled();
    const now = await s.project();
    if (now === before) return;
    // A new beat was made (a template, a described beat): that is not undone.
    if (!(await page.locator('.bar').count()) || JSON.parse(now || '[]').length !== JSON.parse(before || '[]').length) return;
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+z');
  }
  report(s.size, where, 'undo', 'Undo didn’t bring the beat back after pressing the buttons in its dialog');
}

async function pressButtons(s) {
  const { page } = s;
  for (const view of ['Make', 'Keyboard', 'Song', 'Play live']) {
    await s.ensureBeat();
    await s.closeAll();
    const tab = () => page.locator('.bar__views [role=tab]').filter({ hasText: view }).first();
    if (!(await tab().count())) continue;
    await tab().click();
    await page.waitForTimeout(300);
    const pressed = new Set();
    await s.settled();
    let current = await s.project();
    for (let n = 0; n < 80; n++) {
      if (!(await page.locator('.bar').count())) await s.ensureBeat();
      if ((await tab().getAttribute('aria-selected')) === 'false') await tab().click();
      // The next button not pressed yet (found again each time: the page changes as buttons are pressed).
      const next = await page.evaluate(
        ({ dont, pressed }) => {
          const re = new RegExp(dont, 'i');
          for (const b of document.querySelectorAll('[data-sweep]')) b.removeAttribute('data-sweep');
          const seen = new Map();
          for (const b of document.querySelectorAll('.pr__main button, .bar button')) {
            if (!b.getClientRects().length || b.disabled || b.getAttribute('aria-disabled') === 'true' || b.closest('[role="dialog"]')) continue;
            // The tab already showing, and pads that only sound while held.
            if (
              b.getAttribute('aria-selected') === 'true' ||
              (b.getAttribute('role') === 'radio' && b.getAttribute('aria-checked') === 'true') ||
              /\(hold\)/.test(b.title)
            )
              continue;
            const name = (b.getAttribute('aria-label') || b.innerText || b.title || '').replace(/\s+/g, ' ').trim();
            if (re.test(name) || re.test(b.title || '')) continue;
            // Buttons with the same name (a row of M and S buttons) are told apart by their place.
            const k = seen.get(name) ?? 0;
            seen.set(name, k + 1);
            const id = `${name}#${k}`;
            if (pressed.includes(id)) continue;
            b.setAttribute('data-sweep', '1');
            return { id, name };
          }
          return null;
        },
        { dont: DONT_PRESS.source, pressed: [...pressed] },
      );
      if (!next) break;
      pressed.add(next.id);
      // Only the first few of a row of like buttons (M, S, sections…).
      if (Number(next.id.split('#').pop()) > 2) continue;
      // The clip grid: one row of clips is enough (launching is the same in every row).
      if (/, (Intro [23]|Main|Fill|Break|Ending)/.test(next.name)) continue;
      counts.buttons++;
      const before = current;
      const screenBefore = await screenKey(page);
      const pages = page.context().pages().length;
      await page
        .locator('[data-sweep="1"]')
        .first()
        .click({ timeout: 1500 })
        .catch(() => {});
      await page.waitForTimeout(200);
      const did = (await screenKey(page)) !== screenBefore || page.context().pages().length !== pages;
      for (const e of s.errors.splice(0)) report(s.size, `Page ${view}, button “${next.name}”`, 'error', e);
      if (await s.dialogOpen()) await s.audit(`Page ${view}, button “${next.name}”`);
      if (/play|start/i.test(next.name)) await s.stopSound();
      await s.closeAll();
      await s.settled();
      const after = await s.project();
      current = after;
      if (!did && after === before && !IDLE.test(next.name)) report(s.size, `Page ${view}`, 'no-effect', `button “${next.name}” does nothing`);
      if (after !== before && (await page.locator('.bar').count())) {
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.press('Control+z');
        await s.settled();
        current = await s.project();
      }
    }
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--autoplay-policy=no-user-gesture-required'] });
try {
  for (const size of wanted) {
    if (!SIZES[size]) continue;
    const t = Date.now();
    try {
      await sweepSize(size, browser);
    } catch (e) {
      report(size, 'sweep', 'crash', String(e).split('\n')[0]);
    }
    console.log(`  (${size}: ${Math.round((Date.now() - t) / 1000)} s)`);
  }
} finally {
  await browser.close();
  server.close();
}

// ---- Summary ----
if (process.env.TIMING) console.log('time spent (ms):', spent);
const kinds = {};
for (const f of findings) {
  kinds[f.kind] ??= { total: 0, distinct: 0 };
  kinds[f.kind].total++;
  if (!f.dup) kinds[f.kind].distinct++;
}
console.log('\n==== Summary ====');
console.log(
  `${wanted.filter((x) => SIZES[x]).length} sizes, ${counts.templates} templates opened, ${counts.states} screens checked, ${counts.commands} commands run (${counts.skipped} skipped: file, mic, MIDI, internet), ${counts.dialogs} dialogs, ${counts.undoChecked} undo checks, ${counts.buttons} buttons pressed, in ${Math.round((Date.now() - started) / 1000)} s`,
);
if (!findings.length) console.log('Nothing found.');
else {
  for (const [k, v] of Object.entries(kinds)) console.log(`  ${k.padEnd(12)} ${String(v.distinct).padStart(3)} distinct (${v.total} in all)`);
  console.log(`Screenshots of problems: ${shots}`);
}
process.exit(findings.length ? 1 : 0);
