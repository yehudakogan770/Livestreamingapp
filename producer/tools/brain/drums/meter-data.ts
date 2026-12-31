// The meter's training data (brain/sounds/meter.ts): for each song of
// stems/make_real_groove_songs.py (split by stems/groove-eval.ts first, which
// keeps the stems next to it), the inputs of each tempo reading (the tempo,
// its half, double, two thirds and three halves) and of each of the 16 ways
// its bars can start, with which are right.
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/drums/meter-data.ts <dir> <count> <out.json>

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/brain') + '/';
const { analyzeSong } = await import(SRC + 'sounds/songAnalysis.ts');
const { resample } = await import(SRC + 'sounds/fft.ts');
const DIR = process.argv[2]!;
const n = Number(process.argv[3]);
const truth = JSON.parse(readFileSync(DIR + '/truth.json', 'utf8'));
const f32 = (p: string) => new Float32Array(readFileSync(p).buffer.slice(0));
const songs: unknown[] = [];
for (let i = 0; i < n; i++) {
  const t = truth[i];
  const raw = f32(`${DIR}/${i}.f32`);
  const m = new Float32Array(raw.length / 2);
  for (let k = 0; k < m.length; k++) m[k] = (raw[k * 2]! + raw[k * 2 + 1]!) / 2;
  const mix = resample(m, 44100, 22050);
  let reads: { bpm: number; x: number[]; grid: number[]; phase: number[][] }[] = [];
  await analyzeSong(mix, () => {}, { drums: f32(`${DIR}/${i}.drums22`), bass: f32(`${DIR}/${i}.bass22`), look: (r) => (reads = r) });
  const bar = 240 / t.bpm;
  songs.push({
    style: t.style,
    reads: reads.map((r) => {
      const right = Math.abs(r.bpm / t.bpm - 1) < 0.04;
      // The 16th of the grid nearest a true bar line (when one is near enough).
      let phase = -1;
      if (right) {
        let best = Infinity;
        r.grid.forEach((g, j) => {
          if (j >= 16) return;
          const off = (((g - (t.downbeat ?? 0)) % bar) + bar) % bar;
          const miss = Math.min(off, bar - off);
          if (miss < best) [best, phase] = [miss, j];
        });
        if (best > bar / 48) phase = -1;
      }
      return { bpm: r.bpm, right, x: r.x, phase, phases: r.phase };
    }),
  });
  if (i % 20 === 19) process.stdout.write('.');
}
writeFileSync(process.argv[4]!, JSON.stringify(songs));
console.log('\nwrote', songs.length);
