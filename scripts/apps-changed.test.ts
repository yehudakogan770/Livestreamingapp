// @vitest-environment node
import { describe, expect, test } from 'vitest';
// @ts-expect-error a plain script (no types)
import { touched } from './apps-changed.mjs';

describe('which apps a change builds', () => {
  test('a Lumora-only change builds none of the others', () => {
    expect(touched(['src-tauri/src/lib.rs', 'app/src/components/textSize.ts', 'docs/index.html'])).toEqual({ edit: false, titler: false, photo: false });
  });
  test('shared code builds the apps that use it', () => {
    // Lumora Studio uses the luma wipes; Titler and Photo do not.
    expect(touched(['app/src/engine/luma.ts'])).toEqual({ edit: true, titler: false, photo: false });
    // Every app reports crashes with the same crate.
    expect(touched(['crates/crash/src/lib.rs'])).toEqual({ edit: true, titler: true, photo: true });
    expect(touched(['photo/src/core/x.ts'])).toEqual({ edit: false, titler: false, photo: true });
  });
  test('the files every build reads build everything', () => {
    expect(touched(['Cargo.lock'])).toEqual({ edit: true, titler: true, photo: true });
    expect(touched(['.github/workflows/ci.yml'])).toEqual({ edit: true, titler: true, photo: true });
  });
});
