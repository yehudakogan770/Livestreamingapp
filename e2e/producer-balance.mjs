// Lumora Producer's "Balance my mix" in a real browser, on the dev server
// (so the check can also reach the app's own modules):
//
// 1. Measured: beats made from the app's templates, each part's volume moved
//    at random (±12 dB) and panned at random, are balanced; then every part
//    is drawn again to check it landed within ±2 dB of its target against
//    the drums, the kick–bass overlap (40–120 Hz) went down, and the mix
//    peaks at −6 dBFS or under before mastering. The time to analyze is
//    reported for an 8-bar window and a 16-bar one.
// 2. The panel: opened from command search, run, a change unchecked, Listen
//    Before/After, Apply (one undo step); the layout checked for overlap and
//    overflow at a desktop (1440 × 900) and an iPad (1024 × 768) size.
//    Screenshots go to SHOTS (default: a temporary folder).
//
//   node e2e/producer-balance.mjs            (BEATS=n: how many test beats, default 10)
// Needs Playwright with Chromium (PLAYWRIGHT_MODULE and CHROMIUM_PATH can
// point at them).

import { mkdirSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const { createServer } = await import('vite');
const shots = process.env.SHOTS ?? mkdtempSync(join(tmpdir(), 'producer-shots-'));
mkdirSync(shots, { recursive: true });
const BEATS = Number(process.env.BEATS ?? 10);

process.chdir(repo);
const server = await createServer({
  configFile: join(repo, 'producer/vite.config.ts'),
  server: { port: 0, strictPort: false, host: '127.0.0.1' },
  logLevel: 'error',
});
await server.listen();
const url = server.resolvedUrls.local[0];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--autoplay-policy=no-user-gesture-required'] });
const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};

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

async function overflow(page, sel) {
  return page.evaluate((sel) => {
    const d = document.documentElement;
    const el = document.querySelector(sel);
    const r = el ? el.getBoundingClientRect() : null;
    const cut = el
      ? [...el.querySelectorAll('*')].filter(
          (x) =>
            x.scrollWidth > x.clientWidth + 1 &&
            getComputedStyle(x).overflowX === 'hidden' &&
            x.clientWidth > 0 &&
            getComputedStyle(x).textOverflow !== 'ellipsis',
        ).length
      : 0;
    return {
      page: d.scrollWidth > d.clientWidth || d.scrollHeight > d.clientHeight,
      panel: !r || r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5,
      sideways: !!el && el.scrollWidth > el.clientWidth + 1,
      cut,
    };
  }, sel);
}
const fits = (o) => !o.page && !o.panel && !o.sideways && !o.cut;

async function command(page, text) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+K');
  await page.keyboard.type(text);
  await page.waitForTimeout(250);
  await page.keyboard.press('Enter');
}

const src = (p) => `/@fs${join(repo, 'producer/src', p)}`;

try {
  // ---- 1. Measured on test beats (BEATS=0: the panel only) -----------------------------------
  if (BEATS > 0) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForTimeout(1500);
    const results = await page.evaluate(
      async ({ mods, beats }) => {
        const T = await import(mods.templates);
        const B = await import(mods.balance);
        const J = await import(mods.job);
        const F = await import(mods.files);
        const M = await import(mods.model);
        let seed = 12345;
        const rnd = () => {
          seed = (seed * 48271) % 2147483647;
          return seed / 2147483647;
        };
        const draw = async (style, w) =>
          F.drawScope(style, { kind: 'sections', sections: [w.section], times: w.times }, () => {}, new AbortController().signal, false);
        const peakOf = (buf) => {
          let p = 0;
          for (let c = 0; c < 2; c++) for (const v of buf.getChannelData(c)) p = Math.max(p, Math.abs(v));
          return 20 * Math.log10(Math.max(p, 1e-9));
        };
        const out = [];
        for (let n = 0; n < beats; n++) {
          const tpl = T.BUILT_IN_TEMPLATES[n % T.BUILT_IN_TEMPLATES.length];
          const base = T.styleFromBuiltIn(tpl);
          const style = {
            ...base,
            tracks: base.tracks.map((t) => ({
              ...t,
              volume: Math.min(1, t.volume * 10 ** ((rnd() * 24 - 12) / 40)),
              pan: Math.round((rnd() * 2 - 1) * 100) / 100,
            })),
          };
          const mix = ['club', 'radio', 'chill'][n % 3];
          const started = performance.now();
          const run = await J.runBalance(style, { mix, focus: null });
          const ms = performance.now() - started;
          const after = B.applyProposals(style, run.plan.proposals);
          const w = { section: run.section, times: run.times };
          // Every part drawn again as balanced.
          const levels = new Map();
          const measures = new Map();
          for (const t of after.tracks) {
            if (t.mute || !run.measures.some((m) => m.track === t.id)) continue;
            const buf = await draw(F.stemStyle(after, t.id), w);
            const m = B.measurePart(t.id, [buf.getChannelData(0), buf.getChannelData(1)], buf.sampleRate);
            levels.set(t.id, m.lufs);
            measures.set(t.id, m);
          }
          const anchor = run.plan.anchor;
          const errs = run.plan.parts
            .filter((p) => p.now !== null)
            .map((p) => ({
              part: M.PART_NAMES[after.tracks.find((t) => t.id === p.track).part],
              err: levels.get(p.track) - levels.get(anchor) - p.target,
              before: p.now - p.target,
            }));
          const mixed = await draw(after, w);
          const drums = after.tracks.find((t) => t.part === 'rhythm1');
          const bass = after.tracks.find((t) => t.part === 'bass');
          const maskBefore = B.masking(
            run.measures.find((m) => m.track === drums.id),
            run.measures.find((m) => m.track === bass.id),
          );
          const maskAfter = B.masking(measures.get(drums.id), measures.get(bass.id));
          out.push({
            name: tpl.name,
            mix,
            ms: Math.round(ms),
            bars: run.bars,
            proposals: run.plan.proposals.length,
            maxErr: Math.max(...errs.map((e) => Math.abs(e.err))),
            maxBefore: Math.max(...errs.map((e) => Math.abs(e.before))),
            errs,
            peak: peakOf(mixed),
            maskBefore,
            maskAfter,
            notes: run.plan.notes,
          });
        }
        // The time for a 16-bar window.
        const big = T.styleFromBuiltIn(T.BUILT_IN_TEMPLATES[0]);
        const t0 = performance.now();
        const r16 = await J.runBalance(big, { mix: 'club', focus: null }, 16);
        const ms16 = performance.now() - t0;
        return { out, ms16: Math.round(ms16), bars16: r16.bars };
      },
      {
        mods: {
          templates: src('app/templates.ts'),
          balance: src('app/balance.ts'),
          job: src('app/balanceJob.ts'),
          files: src('app/files.ts'),
          model: src('model.ts'),
        },
        beats: BEATS,
      },
    );
    for (const r of results.out) {
      console.log(
        `${r.name.padEnd(12)} ${r.mix.padEnd(6)} ${String(r.bars).padStart(2)} bars ${String(r.ms).padStart(6)} ms  ${String(r.proposals).padStart(2)} changes  ` +
          `worst level error ${r.maxBefore.toFixed(1)} → ${r.maxErr.toFixed(1)} dB  peak ${r.peak.toFixed(1)} dBFS  kick–bass overlap ${(r.maskBefore * 100).toFixed(0)}% → ${(r.maskAfter * 100).toFixed(0)}%`,
      );
      if (r.maxErr >= 2) console.log('   ', r.errs.map((e) => `${e.part} ${e.err.toFixed(1)}`).join(', '), r.notes.join(' '));
      check(r.maxErr < 2, `${r.name} (${r.mix}): every part within ±2 dB of its target`);
      check(r.peak <= -6, `${r.name} (${r.mix}): peaks at ${r.peak.toFixed(1)} dBFS (−6 or under)`);
      check(r.maskAfter < r.maskBefore, `${r.name} (${r.mix}): the kick–bass overlap went down`);
    }
    const avg = results.out.reduce((s, r) => s + r.ms, 0) / results.out.length;
    console.log(`Average time to analyze (8 bars): ${Math.round(avg)} ms; a 16-bar window: ${results.ms16} ms (${results.bars16} bars)`);
    check(errors.length === 0, `no page errors ${errors.join('; ')}`);
    await page.close();
  }

  // ---- 2. The panel ---------------------------------------------------------------------------
  for (const [name, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['ipad', { width: 1024, height: 768 }],
  ]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);
    await page
      .getByRole('button', { name: /^House/ })
      .first()
      .click();
    await page.waitForTimeout(800);
    await command(page, 'balance my mix');
    const go = page.getByRole('button', { name: 'Balance my mix' });
    await go.waitFor({ timeout: 8000 });
    await page.screenshot({ path: join(shots, `balance-empty-${name}.png`) });
    let o = await overflow(page, '.mxr__edit');
    check(!o.page && !o.panel, `${name}: the Balance panel fits the window before running (${JSON.stringify(o)})`);
    await page.getByRole('radio', { name: 'Radio' }).click();
    await go.click();
    const list = page.getByRole('list', { name: 'Proposed changes' });
    await list.waitFor({ timeout: 120000 });
    const items = await list.locator('.bal-item').count();
    check(items >= 4, `${name}: changes are proposed (${items})`);
    await page.screenshot({ path: join(shots, `balance-${name}.png`) });
    let ov = await overlaps(page, '.bal, .bal-side, .bal-main, .bal-head, .bal-part__head, .bal-item, .bal-foot, .mxr-ed__head');
    check(ov.length === 0, `${name}: nothing overlaps in the Balance panel (${ov})`);
    o = await overflow(page, '.mxr__edit');
    check(!o.page && !o.panel && !o.sideways, `${name}: the Balance panel fits the window (${JSON.stringify(o)})`);
    o = await overflow(page, '.bal-list');
    check(!o.sideways && !o.cut, `${name}: the list isn't cut off sideways (${JSON.stringify(o)})`);
    ov = await overlaps(page, '.mxr-strip__tools');
    check(ov.length === 0, `${name}: the master strip's buttons don't overlap (${ov})`);

    // Uncheck one, listen before and after, then apply.
    const first = list.locator('.bal-item input').first();
    await first.uncheck();
    const applyBtn = page.getByRole('button', { name: /^Apply/ });
    const label = await applyBtn.innerText();
    check(label.includes(`(${items - 1})`), `${name}: unchecking leaves ${items - 1} to apply (${label})`);
    await page.getByRole('button', { name: 'Listen' }).click();
    await page.waitForTimeout(600);
    check((await page.getByRole('radio', { name: 'After' }).getAttribute('aria-checked')) === 'true', `${name}: Listen starts on After`);
    await page.getByRole('radio', { name: 'Before' }).click();
    await page.waitForTimeout(300);
    check((await page.getByRole('radio', { name: 'Before' }).getAttribute('aria-checked')) === 'true', `${name}: Before can be heard`);
    await page.screenshot({ path: join(shots, `balance-listen-${name}.png`) });
    const vol = async () => page.evaluate(() => [...document.querySelectorAll('input[aria-label$=" volume"]')].map((x) => x.value).join(','));
    const volumesBefore = await vol();
    await applyBtn.click();
    await page.waitForTimeout(400);
    const volumesAfter = await vol();
    check(volumesAfter !== volumesBefore, `${name}: Apply changed the volumes`);
    await page
      .getByRole('button', { name: 'Stop', exact: true })
      .first()
      .click()
      .catch(() => {});
    await page.keyboard.press('Control+Z');
    await page.waitForTimeout(300);
    check((await vol()) === volumesBefore, `${name}: one Undo takes it all back`);
    check(errors.length === 0, `${name}: no page errors ${errors.join('; ')}`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(`Screenshots: ${shots}`);
if (failures.length) {
  console.log(`${failures.length} failed`);
  process.exit(1);
}
