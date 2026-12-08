// Lets Node run the app's TypeScript sources directly in the tools (with
// --experimental-transform-types): the sources import each other without the
// ".ts" ending, as Vite allows; this finds the file.
//   node --experimental-transform-types --no-warnings --import ./producer/tools/ts-hooks.mjs producer/tools/<tool>.ts

import { existsSync } from 'node:fs';
import { register } from 'node:module';
import { fileURLToPath } from 'node:url';

if (!globalThis.__lumoraTsHooks) {
  globalThis.__lumoraTsHooks = true;
  register(import.meta.url);
}

export async function resolve(specifier, context, next) {
  if ((specifier.startsWith('.') || specifier.startsWith('/')) && !/\.[cm]?[jt]sx?$|\.json$/.test(specifier) && context.parentURL) {
    for (const ext of ['.ts', '.tsx', '/index.ts']) {
      const url = new URL(specifier + ext, context.parentURL);
      if (existsSync(fileURLToPath(url))) return next(url.href, context);
    }
  }
  return next(specifier, context);
}
