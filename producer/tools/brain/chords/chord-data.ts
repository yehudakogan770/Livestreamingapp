// The chord model's training data: reads make_chord_songs.py's songs as the
// app does (the stems split off, kept next to each song as <i>.drums22 and
// <i>.bass22) and writes, for each song, each found beat's inputs
// (chords.ts), its place in the bar, the true chord there and the key.
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/chords/chord-data.ts <dir> <count> <out.json>

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src') + '/';
const { loadStemModel } = await import(SRC + 'brain/stems/stemModel.ts');
const { splitStems } = await import(SRC + 'brain/stems/splitStems.ts');
const { analyzeSong } = await import(SRC + 'brain/sounds/songAnalysis.ts');
const { resample } = await import(SRC + 'brain/sounds/fft.ts');
const { CHORD_KINDS } = await import(SRC + 'brain/sounds/chords.ts');
const { CHORD_WEIGHTS } = await import(SRC + 'brain/sounds/chordWeights.ts');
// Only the inputs are wanted: the model isn't run (its weights may be for other inputs).
CHORD_WEIGHTS.layers.length = 0;

const [DIR, COUNT, OUT] = [process.argv[2]!, Number(process.argv[3]), process.argv[4]!];
const truth = JSON.parse(readFileSync(DIR + '/truth.json', 'utf8'));
let model: ReturnType<typeof loadStemModel> | undefined;
const f32 = (p: string) => new Float32Array(readFileSync(p).buffer.slice(0));
const mono22 = (l: Float32Array, r: Float32Array) =>
  resample(
    l.map((v, i) => (v + r[i]!) / 2),
    44100,
    22050,
  );

const songs = [];
for (let i = Number(process.env.FROM ?? 0); i < COUNT; i++) {
  const raw = f32(`${DIR}/${i}.f32`);
  const L = new Float32Array(raw.length / 2);
  const R = new Float32Array(raw.length / 2);
  for (let k = 0; k < L.length; k++) {
    L[k] = raw[k * 2]!;
    R[k] = raw[k * 2 + 1]!;
  }
  const [dp, bp] = [`${DIR}/${i}.drums22`, `${DIR}/${i}.bass22`];
  if (!existsSync(bp)) {
    model ??= loadStemModel(new Uint8Array(readFileSync(SRC + 'brain/weights/stems.bin')));
    const outs = await splitStems(model, L, R, [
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
    [dp, bp].forEach((p, k) => writeFileSync(p, Buffer.from(toF(outs[k]!.pcm).buffer)));
  }
  const t = truth[i];
  let read: { x: Float32Array; beats: number[]; place: number[]; profile: number[] } | undefined;
  const a = await analyzeSong(mono22(L, R), () => {}, { drums: f32(dp), bass: f32(bp), lookChords: (r) => (read = r) });
  if (!read) continue;
  const beatLen = 60 / t.bpm;
  const label = read.beats.map((b, j) => {
    const e = read!.beats[j + 1] ?? b + beatLen;
    const k = Math.floor(((b + e) / 2 - t.beat0) / beatLen);
    const c = t.beats[k];
    return c ? c[0] * CHORD_KINDS.length + CHORD_KINDS.indexOf(c[1]) : -1;
  });
  songs.push({
    x: Array.from(read.x, (v) => Math.round(v * 1e4) / 1e4),
    place: read.place,
    label,
    profile: read.profile.map((v) => Math.round(v * 1e4) / 1e4),
    bars: a.barStarts,
    sections: a.sections.map((x) => x.start),
    key: t.key,
    tempoOk: Math.abs(a.bpm - t.bpm) < 2,
  });
  process.stdout.write('.');
}
writeFileSync(OUT, JSON.stringify(songs));
console.log('\nwrote', songs.length);
