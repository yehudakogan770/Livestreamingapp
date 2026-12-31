// Scores "Make a beat from a song"'s drum and bass reading on the groove
// test songs (make_groove_songs.py), read as they are and with the drum and
// bass stems split off.
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/stems/groove-eval.ts <dir> [count]

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/brain') + '/';
const { loadStemModel } = await import(SRC + 'stems/stemModel.ts');
const { splitStems } = await import(SRC + 'stems/splitStems.ts');
const { analyzeSong } = await import(SRC + 'sounds/songAnalysis.ts');
const { resample } = await import(SRC + 'sounds/fft.ts');
const DIR = process.argv[2]!;
const n = Number(process.argv[3] ?? 24);
const truth = JSON.parse(readFileSync(DIR + '/truth.json', 'utf8'));
const m = loadStemModel(new Uint8Array(readFileSync(process.env.STEM_BIN ?? SRC + 'weights/stems.bin')));
const groups = { kick: ['kick'], backbeat: ['snare', 'clap'], hats: ['hat', 'openHat'] };
type Tally = Record<string, { tp: number; fp: number; fn: number }>;
const tallies: Record<string, Tally> = {};
const tempoOk: Record<string, number> = {};
const add = (name: string, key: string, t: number[], r: number[]) => {
  const tl = ((tallies[name] ??= {})[key] ??= { tp: 0, fp: 0, fn: 0 });
  for (let s = 0; s < 16; s++) {
    if (t[s] && r[s]) tl.tp++;
    else if (r[s]) tl.fp++;
    else if (t[s]) tl.fn++;
  }
};
const mono22 = (l: Float32Array, r: Float32Array) =>
  resample(
    l.map((v, i) => (v + r[i]!) / 2),
    44100,
    22050,
  );
for (let i = 0; i < n; i++) {
  const raw = new Float32Array(readFileSync(`${DIR}/${i}.f32`).buffer.slice(0));
  const L = new Float32Array(raw.length / 2);
  const R = new Float32Array(raw.length / 2);
  for (let k = 0; k < L.length; k++) {
    L[k] = raw[k * 2]!;
    R[k] = raw[k * 2 + 1]!;
  }
  const t = truth[i];
  const [d, b] = await splitStems(m, L, R, [
    { name: 'd', parts: ['drums'] },
    { name: 'b', parts: ['bass'] },
  ]);
  const toF = (pcm: Int16Array) => {
    const l = new Float32Array(pcm.length / 2);
    const r = new Float32Array(pcm.length / 2);
    for (let k = 0; k < l.length; k++) {
      l[k] = pcm[k * 2]! / 32767;
      r[k] = pcm[k * 2 + 1]! / 32767;
    }
    return mono22(l, r);
  };
  const mix = mono22(L, R);
  const drums = toF(d!.pcm);
  const runs = {
    plain: await analyzeSong(mix),
    drums: await analyzeSong(mix, () => {}, { drums }),
    'drums+bass': await analyzeSong(mix, () => {}, { drums, bass: toF(b!.pcm) }),
  };
  for (const [name, a] of Object.entries(runs)) {
    if (Math.abs(a.bpm - t.bpm) < 2) tempoOk[name] = (tempoOk[name] ?? 0) + 1;
    // The bar's first beat may be read a beat or two off: score at the best turn.
    let best = -1;
    let bestRot = 0;
    for (const rot of [0, 4, 8, 12]) {
      let ok = 0;
      for (const [, roles] of Object.entries(groups))
        for (let s = 0; s < 16; s++) {
          const tv = roles.some((r) => t.drums[r][s]);
          const rv = roles.some((r) => a.drums.steps[r][(s + rot) % 16]);
          if (tv === !!rv) ok++;
        }
      if (ok > best) [best, bestRot] = [ok, rot];
    }
    for (const [g, roles] of Object.entries(groups)) {
      const tv = Array.from({ length: 16 }, (_, s) => (roles.some((r) => t.drums[r][s]) ? 1 : 0));
      const rv = Array.from({ length: 16 }, (_, s) => (roles.some((r) => a.drums.steps[r][(s + bestRot) % 16]) ? 1 : 0));
      add(name, g, tv, rv);
    }
    add(
      name,
      'bass',
      t.bass,
      Array.from({ length: 16 }, (_, s) => (a.bass.steps[(s + bestRot) % 16] === 1 ? 1 : 0)),
    );
  }
  process.stdout.write('.');
}
console.log();
for (const [name, tl] of Object.entries(tallies)) {
  const parts = Object.entries(tl).map(([k, v]) => `${k} F1 ${((2 * v.tp) / (2 * v.tp + v.fp + v.fn)).toFixed(3)}`);
  console.log(name.padEnd(10), parts.join('  '), ' tempo ok', tempoOk[name] ?? 0, '/', n);
}
