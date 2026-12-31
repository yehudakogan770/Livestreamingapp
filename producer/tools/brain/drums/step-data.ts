// The drum-step and bass-step models' training data: splits each song of
// make_step_songs.py with the app's own stem splitter (the drums and bass
// stems are kept next to it, so a second run is quick), reads the steps on
// the song's true 16th grid (moved and stretched a little, as a found grid
// is) and writes the models' inputs and the right answers.
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/drums/step-data.ts <dir> <count> <out> [grids a song]
//
// Writes <out>.x / <out>.y (drum steps: DRUM_STEP_FEATURES float32 numbers
// and 4 answers a step) and <out>.bx / <out>.by (bass steps). The bass
// model reads the drum model's kick chance, so train the drum model first
// and run this again before training the bass model.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/brain') + '/';
const { loadStemModel } = await import(SRC + 'stems/stemModel.ts');
const { splitStems } = await import(SRC + 'stems/splitStems.ts');
const { resample } = await import(SRC + 'sounds/fft.ts');
const { internals, ANALYSIS_RATE } = await import(SRC + 'sounds/songAnalysis.ts');
const { bandLevels, stepFeatures, stepChances, DRUM_STEP_FEATURES } = await import(SRC + 'sounds/drumSteps.ts');
const { bassStepFeatures, BASS_STEP_FEATURES } = await import(SRC + 'sounds/bassSteps.ts');
const { DRUM_STEP_WEIGHTS } = await import(SRC + 'sounds/drumStepsWeights.ts');

const DIR = process.argv[2]!;
const n = Number(process.argv[3]);
const out = process.argv[4]!;
const reps = Number(process.argv[5] ?? 3);
const model = loadStemModel(new Uint8Array(readFileSync(SRC + 'weights/stems.bin')));
const f32 = (p: string) => new Float32Array(readFileSync(p).buffer.slice(0));
const mono = (l: Float32Array, r: Float32Array) =>
  resample(
    l.map((v, i) => (v + r[i]!) / 2),
    44100,
    ANALYSIS_RATE,
  );

/** The song's drums and bass stems, mono at ANALYSIS_RATE (split once, then kept). */
async function stemsOf(i: number): Promise<{ drums: Float32Array; bass: Float32Array }> {
  const [dp, bp] = [`${DIR}/${i}.drums22`, `${DIR}/${i}.bass22`];
  if (!existsSync(bp)) {
    const raw = f32(`${DIR}/${i}.f32`);
    const L = new Float32Array(raw.length / 2);
    const R = new Float32Array(raw.length / 2);
    for (let k = 0; k < L.length; k++) {
      L[k] = raw[k * 2]!;
      R[k] = raw[k * 2 + 1]!;
    }
    const split = await splitStems(model, L, R, [
      { name: 'd', parts: ['drums'] },
      { name: 'b', parts: ['bass'] },
    ]);
    const [d, b] = split.map(({ pcm }: { pcm: Int16Array }) => {
      const l = new Float32Array(pcm.length / 2);
      const r = new Float32Array(pcm.length / 2);
      for (let k = 0; k < l.length; k++) {
        l[k] = pcm[k * 2]! / 32767;
        r[k] = pcm[k * 2 + 1]! / 32767;
      }
      return mono(l, r);
    });
    writeFileSync(dp, Buffer.from(d!.buffer));
    writeFileSync(bp, Buffer.from(b!.buffer));
  }
  return { drums: f32(dp), bass: f32(bp) };
}

const X: Float32Array[] = [];
const Y: number[] = [];
const BX: Float32Array[] = [];
const BY: number[] = [];
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
for (let i = 0; i < n; i++) {
  const t = JSON.parse(readFileSync(`${DIR}/${i}.json`, 'utf8'));
  const { drums, bass } = await stemsOf(i);
  const fd = await internals.frameFeatures(drums, () => {}, 0, 0);
  const fb = await internals.frameFeatures(bass, () => {}, 0, 0);
  const levels = bandLevels(fd.eBands, fd.count);
  const step = 60 / t.bpm / 4;
  for (let r = 0; r < reps; r++) {
    // A found grid can be a little early or late, and a little off in tempo.
    const shift = (rnd() - 0.5) * 0.03;
    const stretch = 1 + (rnd() - 0.5) * 0.004;
    const grid: number[] = [];
    for (let k = 0; k * step * stretch + shift < drums.length / ANALYSIS_RATE - 0.2; k++) grid.push(Math.max(0, k * step * stretch + shift));
    const x = stepFeatures(levels, fd.flatMid, fd.count, fd.rate, grid);
    X.push(x);
    const d = t.drums;
    for (let k = 0; k < grid.length; k++) {
      const s = k % 16;
      Y.push(d.kick[s], d.snare[s] || d.clap[s] ? 1 : 0, d.hat[s], d.openHat[s]);
      BY.push(t.bass[s]);
    }
    BX.push(bassStepFeatures(fb.lowBins, fb.count, fb.rate, grid, DRUM_STEP_WEIGHTS.layers.length ? stepChances(x, grid.length) : undefined));
  }
  if (i % 20 === 19) process.stdout.write('.');
}
const join = (parts: Float32Array[]) => {
  const all = new Float32Array(parts.reduce((a, x) => a + x.length, 0));
  let o = 0;
  for (const x of parts) {
    all.set(x, o);
    o += x.length;
  }
  return Buffer.from(all.buffer);
};
writeFileSync(out + '.x', join(X));
writeFileSync(out + '.y', Buffer.from(Uint8Array.from(Y).buffer));
writeFileSync(out + '.bx', join(BX));
writeFileSync(out + '.by', Buffer.from(Uint8Array.from(BY).buffer));
console.log(`\n${Y.length / 4} steps (${DRUM_STEP_FEATURES} drum and ${BASS_STEP_FEATURES} bass numbers each)`);
