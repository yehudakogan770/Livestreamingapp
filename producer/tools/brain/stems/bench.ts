// Times the app's stem splitter on a made-up song (tones and noise bursts; 3 minutes unless said), as the Worker runs it.
// STEM_BIN times another model file.
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/stems/bench.ts [seconds]

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/brain') + '/';
const { loadStemModel } = await import(SRC + 'stems/stemModel.ts');
const { splitStems } = await import(SRC + 'stems/splitStems.ts');
// The app's three stems (stems.ts STEM_GROUPS; that file loads the model by URL, so it isn't imported here).
// STEM_VOCALS=1: vocals apart from everything else (runs a model file's vocal network, when it has one).
const STEM_GROUPS = process.env.STEM_VOCALS
  ? [
      { name: 'Drums', parts: ['drums'] },
      { name: 'Bass', parts: ['bass'] },
      { name: 'Vocals', parts: ['vocals'] },
      { name: 'Everything else', parts: ['other'] },
    ]
  : [
      { name: 'Drums', parts: ['drums'] },
      { name: 'Bass', parts: ['bass'] },
      { name: 'Everything else', parts: ['vocals', 'other'] },
    ];
const secs = Number(process.argv[2] ?? 180);
const m = loadStemModel(new Uint8Array(readFileSync(process.env.STEM_BIN ?? SRC + 'weights/stems.bin')));
const n = secs * 44100;
const L = new Float32Array(n);
const R = new Float32Array(n);
let seed = 1;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
for (let i = 0; i < n; i++) {
  const t = i / 44100;
  const beat = t % 0.5;
  const v = 0.3 * Math.sin(2 * Math.PI * 55 * t) + (beat < 0.05 ? rnd() * 0.5 : 0) + 0.1 * Math.sin(2 * Math.PI * 440 * t);
  L[i] = v;
  R[i] = v * 0.9;
}
const t0 = performance.now();
let mark = t0;
const steps: Record<string, number> = {};
let cur = '';
await splitStems(m, L, R, STEM_GROUPS, (_f: number, step: string) => {
  const now = performance.now();
  if (step !== cur) {
    if (cur) steps[cur] = (steps[cur] ?? 0) + now - mark;
    cur = step;
    mark = now;
  }
});
steps[cur] = (steps[cur] ?? 0) + performance.now() - mark;
console.log(
  `${secs} s song split in ${((performance.now() - t0) / 1000).toFixed(1)} s`,
  Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, (v / 1000).toFixed(1)])),
);
