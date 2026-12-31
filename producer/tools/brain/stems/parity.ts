// Checks that the app's stem splitter (splitStems.ts) gives the same stems as
// the Python training tools, on mixes written by parity_stems.py.
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/stems/parity.ts <dir> [count]

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/brain') + '/';
const { loadStemModel, STEMS } = await import(SRC + 'stems/stemModel.ts');
const { splitStems } = await import(SRC + 'stems/splitStems.ts');
const DIR = process.argv[2]!;
const count = Number(process.argv[3] ?? 3);
const m = loadStemModel(new Uint8Array(readFileSync(process.env.STEM_BIN ?? SRC + 'weights/stems.bin')));
const f32 = (p: string) => {
  const b = readFileSync(p);
  return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
};
let worst = Infinity;
for (let c = 0; c < count; c++) {
  const mix = f32(`${DIR}/mix${c}.f32`);
  const n = mix.length / 2;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = mix[i * 2]!;
    R[i] = mix[i * 2 + 1]!;
  }
  const t0 = performance.now();
  const out = await splitStems(
    m,
    L,
    R,
    STEMS.map((s: string) => ({ name: s, parts: [s] })),
  );
  const ms = performance.now() - t0;
  const line: string[] = [];
  for (const [i, s] of STEMS.entries()) {
    const ref = f32(`${DIR}/mix${c}-${s}.f32`);
    const pcm = out[i]!.pcm;
    let sig = 0;
    let err = 0;
    for (let j = 0; j < ref.length; j++) {
      sig += ref[j]! ** 2;
      err += (ref[j]! - pcm[j]! / 32767) ** 2;
    }
    // How close the app's stem is to the Python one (dB; 16-bit output limits it to about 90).
    const db = 10 * Math.log10((sig + 1e-12) / (err + 1e-12));
    // A near-silent stem (below -50 dB) is only as close as 16-bit allows, so it is left out of the worst.
    if (sig / ref.length > 1e-5) worst = Math.min(worst, db);
    line.push(`${s} ${db.toFixed(1)}`);
  }
  console.log(`mix ${c} (${(n / 44100).toFixed(1)} s, ${ms.toFixed(0)} ms): ${line.join('  ')}`);
}
console.log(`worst agreement ${worst.toFixed(1)} dB`);
process.exit(worst > 40 ? 0 : 1);
