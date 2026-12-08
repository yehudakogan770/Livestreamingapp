import { createHash } from 'node:crypto';
import { cpSync, createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const PUBLIC = resolve(__dirname, 'app/public');
/** The recorded sounds (producer/tools/make-samples.py): beside the app on the website, not inside its build. */
const SAMPLES = resolve(__dirname, '../docs/producer-samples');

function publicFiles(dir = PUBLIC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? publicFiles(full) : [relative(PUBLIC, full).split('\\').join('/')];
  });
}

/**
 * sw.js, the service worker (see sw-template.js): every file of the build kept
 * on the device, and a version that changes whenever any of them does (the
 * same source always builds the same sw.js).
 */
function serviceWorker(): Plugin {
  return {
    name: 'producer-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const hash = createHash('sha256');
      const files: string[] = [];
      for (const [name, out] of Object.entries(bundle).sort(([a], [b]) => a.localeCompare(b))) {
        files.push(name);
        hash.update(name);
        hash.update(out.type === 'chunk' ? out.code : typeof out.source === 'string' ? out.source : Buffer.from(out.source));
      }
      for (const name of publicFiles().sort()) {
        files.push(name);
        hash.update(name);
        hash.update(readFileSync(join(PUBLIC, name)));
      }
      const template = readFileSync(resolve(__dirname, 'sw-template.js'), 'utf8');
      const list = JSON.stringify(files.map((f) => `./${f}`));
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__FILES__', list),
      });
    },
  };
}

/**
 * The recorded sounds. The website serves them from docs/producer-samples at
 * /producer-samples/ (the app loads ../producer-samples/), so they are in the
 * repository once, not again in the app's build. The dev server serves the
 * same folder at that address; the desktop build copies it in (it loads
 * ./producer-samples/).
 */
function samples(desktop: boolean): Plugin {
  const types: Record<string, string> = { '.mp3': 'audio/mpeg', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8' };
  let outDir = '';
  return {
    name: 'producer-samples',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/producer-samples/', (req, res, next) => {
        const path = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
        const file = resolve(SAMPLES, `.${path}`);
        if (!file.startsWith(SAMPLES + '/') || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader('Content-Type', types[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      if (desktop && existsSync(SAMPLES)) cpSync(SAMPLES, join(outDir, 'producer-samples'), { recursive: true });
    },
  };
}

// Lumora Producer on the web: a static app (source in ./producer/app and
// ./producer/src), built into the website at docs/producer and served by GitHub
// Pages with the rest of docs/. Build it with `npm run producer:build` and commit
// docs/producer.
//
// (Mode "desktop": no service worker, built into dist-producer.)
export default defineConfig(({ mode }) => {
  const desktop = mode === 'desktop';
  return {
    root: 'producer/app',
    base: './',
    plugins: [react(), samples(desktop), ...(desktop ? [] : [serviceWorker()])],
    clearScreen: false,
    server: { port: desktop ? 1437 : 1436, strictPort: true },
    define: { 'import.meta.env.VITE_PRODUCER_DESKTOP': JSON.stringify(desktop ? '1' : '') },
    worker: { format: 'es' },
    build: {
      outDir: desktop ? '../../dist-producer' : '../../docs/producer',
      emptyOutDir: true,
      target: 'es2022',
      sourcemap: !!process.env.PRODUCER_SOURCEMAP,
      chunkSizeWarningLimit: 2000,
    },
  };
});
