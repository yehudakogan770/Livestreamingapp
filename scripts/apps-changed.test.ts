// @vitest-environment node
import { describe, expect, test } from 'vitest';
// @ts-expect-error a plain script (no types)
import { touched } from './apps-changed.mjs';

describe('which apps a change builds', () => {
  test('a Lumora-only change builds none of the others', () => {
    expect(touched(['src-tauri/src/lib.rs', 'app/src/components/textSize.ts', 'docs/index.html'])).toEqual({
      edit: false,
      titler: false,
      photo: false,
      producer: false,
    });
  });
  test('shared code builds the apps that use it', () => {
    // Lumora Studio uses the luma wipes; Titler and Photo do not.
    expect(touched(['app/src/engine/luma.ts'])).toEqual({ edit: true, titler: false, photo: false, producer: false });
    // Every app reports crashes with the same crate.
    expect(touched(['crates/crash/src/lib.rs'])).toEqual({ edit: true, titler: true, photo: true, producer: true });
    expect(touched(['photo/src/core/x.ts'])).toEqual({ edit: false, titler: false, photo: true, producer: false });
  });
  test('Lumora Producer builds for its own files, its desktop crate and its sounds', () => {
    const only = { edit: false, titler: false, photo: false, producer: true };
    expect(touched(['producer/src/ui/Live.tsx'])).toEqual(only);
    expect(touched(['producer/src-tauri/tauri.conf.json'])).toEqual(only);
    // The sounds are built into the desktop app.
    expect(touched(['docs/producer-samples/pro-manifest.json'])).toEqual(only);
    // The web build alone (docs/producer) is the website's, not the installer's.
    expect(touched(['docs/producer/index.html'])).toEqual({ edit: false, titler: false, photo: false, producer: false });
  });
  test('the files every build reads build everything', () => {
    expect(touched(['Cargo.lock'])).toEqual({ edit: true, titler: true, photo: true, producer: true });
    expect(touched(['.github/workflows/ci.yml'])).toEqual({ edit: true, titler: true, photo: true, producer: true });
  });
});
