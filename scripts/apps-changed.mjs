#!/usr/bin/env node
// Which of the other apps (Lumora Studio, Titler, Photo, Producer) a change touches,
// so CI builds only those; the others are carried over from the last
// release unchanged (.github/workflows/ci.yml).
//
//   git diff --name-only <last release> HEAD | node scripts/apps-changed.mjs
//   node scripts/apps-changed.mjs <changed file> ...   (paths from the repo root)
//
// Prints `edit=true|false`, `titler=…`, `photo=…`, `producer=…` (for $GITHUB_OUTPUT).
// An app is touched by a change to any file its build reads: its own folder,
// every source file its screens import (followed from its entry, across the
// shared Lumora code too), every Rust crate it uses (followed through the
// Cargo.toml path dependencies), other folders its build copies in (`also`),
// and the files every build reads.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const APPS = {
  edit: { folder: 'editor', entry: 'editor/app/src/main.tsx', crate: 'editor/src-tauri' },
  titler: { folder: 'titler', entry: 'titler/app/main.tsx', crate: 'titler/src-tauri' },
  photo: { folder: 'photo', entry: 'photo/app/main.tsx', crate: 'photo/src-tauri' },
  // Every recorded sound is built into the desktop app (producer/vite.config.ts).
  producer: { folder: 'producer', entry: 'producer/app/main.tsx', crate: 'producer/src-tauri', also: ['docs/producer-samples'] },
};

/** Read by every build: a change here builds everything. */
export const EVERY_BUILD = [
  'package.json',
  'package-lock.json',
  'Cargo.toml',
  'Cargo.lock',
  'tsconfig.json',
  'rust-toolchain.toml',
  '.github/workflows/ci.yml',
  'scripts/ci-windows.sh',
  'scripts/installer-hooks.nsh',
  'scripts/vision-files.mjs',
  'scripts/apps-changed.mjs',
];

const rel = (p) => relative(ROOT, p).split('\\').join('/');
const EXT = ['', '.ts', '.tsx', '.js', '.mjs', '.jsx', '.json', '/index.ts', '/index.tsx', '/index.js'];

function resolveImport(from, spec) {
  const clean = spec.split('?')[0];
  if (!clean.startsWith('.') && !clean.startsWith('/')) return null; // a package
  const base = resolve(dirname(from), clean);
  for (const e of EXT) {
    const p = base + e;
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}

const IMPORT =
  /(?:import|export)\s[^'"`]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]|new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/g;

/** Every local file the screens of an app import, from its entry. */
export function sourceFiles(entry) {
  const seen = new Set();
  const todo = [resolve(ROOT, entry)];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    if (!/\.(m?[jt]sx?)$/.test(f)) continue;
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(IMPORT)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? m[4];
      const p = spec && resolveImport(f, spec);
      if (p && !seen.has(p)) todo.push(p);
    }
  }
  return [...seen].map(rel);
}

/** Every crate folder an app's Rust side uses (its own and the path dependencies under it). */
export function crateFolders(crate) {
  const seen = new Set();
  const todo = [resolve(ROOT, crate)];
  while (todo.length) {
    const dir = todo.pop();
    if (seen.has(dir)) continue;
    seen.add(dir);
    const toml = join(dir, 'Cargo.toml');
    if (!existsSync(toml)) continue;
    for (const m of readFileSync(toml, 'utf8').matchAll(/path\s*=\s*"([^"]+)"/g)) todo.push(normalize(join(dir, m[1])));
  }
  return [...seen].map(rel);
}

/** Which apps the changed files touch. */
export function touched(changed) {
  const files = changed.map((f) => f.trim()).filter(Boolean);
  const out = {};
  const all = files.some((f) => EVERY_BUILD.includes(f));
  for (const [id, app] of Object.entries(APPS)) {
    if (all) {
      out[id] = true;
      continue;
    }
    const sources = new Set(sourceFiles(app.entry));
    const crates = crateFolders(app.crate);
    const also = app.also ?? [];
    out[id] = files.some(
      (f) =>
        f.startsWith(`${app.folder}/`) ||
        sources.has(f) ||
        crates.some((c) => f.startsWith(`${c}/`)) ||
        also.some((d) => f.startsWith(`${d}/`)) ||
        (f.startsWith(`${app.folder}`) && !f.includes('/')),
    );
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const changed = process.argv.length > 2 ? process.argv.slice(2) : readFileSync(0, 'utf8').split('\n');
  for (const [id, yes] of Object.entries(touched(changed))) console.log(`${id}=${yes}`);
}
