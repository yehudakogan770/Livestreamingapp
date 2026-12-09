// @vitest-environment node
import { describe, expect, test } from 'vitest';
// @ts-expect-error a plain script (no types)
import { touched } from './apps-changed.mjs';

const none = { lumora: false, edit: false, titler: false, photo: false, producer: false };
const all = { lumora: true, edit: true, titler: true, photo: true, producer: true };

describe('which apps a change builds', () => {
  test('a Lumora-only change builds Lumora and none of the others', () => {
    expect(touched(['src-tauri/src/lib.rs', 'app/src/components/textSize.ts', 'docs/index.html'])).toEqual({ ...none, lumora: true });
  });
  test('Lumora builds for its page, its build settings and its Stream Deck plugin', () => {
    const only = { ...none, lumora: true };
    expect(touched(['app/index.html'])).toEqual(only);
    expect(touched(['app/public/splash.html'])).toEqual(only);
    expect(touched(['vite.config.ts'])).toEqual(only);
    expect(touched(['streamdeck/src/plugin.ts'])).toEqual(only);
    expect(touched(['streamdeck/com.lumora.streamdeck.sdPlugin/manifest.json'])).toEqual(only);
    // A crate Lumora uses, found through src-tauri's path dependencies.
    expect(touched(['crates/engine/src/lib.rs'])).toEqual(only);
  });
  test('the website, the tests run elsewhere and the docs build nothing', () => {
    expect(touched(['docs/index.html', 'e2e/run.mjs', 'HANDOFF.md'])).toEqual(none);
  });
  test('shared code builds the apps that use it', () => {
    // Lumora and Lumora Studio use the luma wipes; Titler and Photo do not.
    expect(touched(['app/src/engine/luma.ts'])).toEqual({ ...none, lumora: true, edit: true });
    // Every app reports crashes with the same crate.
    expect(touched(['crates/crash/src/lib.rs'])).toEqual(all);
    expect(touched(['photo/src/core/x.ts'])).toEqual({ ...none, photo: true });
    // The Titler player is built into Lumora and Studio by their vite.config.ts.
    expect(touched(['titler/src/player/runtime.ts'])).toEqual({ ...none, lumora: true, edit: true, titler: true });
    // A file Lumora's Rust side builds in (include_str!).
    expect(touched(['app/src/visuals/banks.json']).lumora).toBe(true);
  });
  test('Lumora Producer builds for its own files, its desktop crate and its sounds, and nothing else does', () => {
    const only = { ...none, producer: true };
    expect(touched(['producer/src/ui/Live.tsx'])).toEqual(only);
    expect(touched(['producer/src-tauri/tauri.conf.json'])).toEqual(only);
    // The sounds are built into the desktop app.
    expect(touched(['docs/producer-samples/pro-manifest.json'])).toEqual(only);
    // The web build alone (docs/producer) is the website's, not the installer's.
    expect(touched(['docs/producer/index.html'])).toEqual(none);
  });
  test('the files every build reads build everything', () => {
    expect(touched(['Cargo.lock'])).toEqual(all);
    expect(touched(['.github/workflows/ci.yml'])).toEqual(all);
    expect(touched(['scripts/ci-windows.sh'])).toEqual(all);
    expect(touched(['producer/src/ui/Live.tsx', 'package-lock.json'])).toEqual(all);
  });
});
