// Lets plain Node run the app's TypeScript for the training scripts:
//   node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs <script.ts>
// Imports written without an extension ("../model") find their .ts file, and
// Vite's import.meta.env reads as empty (the scripts never run the desktop app).
import { register } from 'node:module';

register(
  'data:text/javascript,' +
    encodeURIComponent(`
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('.') || spec.startsWith('/')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const url = new URL(spec + ext, ctx.parentURL);
      if (existsSync(fileURLToPath(url))) return next(url.href, ctx);
    }
  }
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  const out = await next(url, ctx);
  if (url.endsWith('.ts') && out.source) {
    const text = typeof out.source === 'string' ? out.source : new TextDecoder().decode(out.source);
    if (text.includes('import.meta.env')) return { ...out, source: text.replaceAll('import.meta.env', '({} as Record<string, string>)') };
  }
  return out;
}`),
  import.meta.url,
);
