// The onset model's training data (brain/notes/melody.ts): every reading
// near a true note start, and one in eight of the others, of
// make_note_clips.py's melody clips, read as the app reads them.
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/notes/onset-data.ts <dir> <count per kind> <out>
//
// Writes <out>.x (float32, readings x ONSET_FEATURES) and <out>.y (uint8: a
// note starts within one reading of it).

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src') + '/';
const { pitchTrack, onsetFeatures, ONSET_FEATURES } = await import(SRC + 'brain/notes/melody.ts');
const { decodeWav } = await import(SRC + 'formats/wav.ts');

const [DIR, COUNT, OUT] = [process.argv[2]!, Number(process.argv[3]), process.argv[4]!];
const F = ONSET_FEATURES as number;
const xs: Float32Array[] = [];
const ys: number[] = [];
for (const kind of ['lead', 'solo', 'sung', 'hum', 'whistle']) {
  for (let i = 0; i < COUNT; i++) {
    const info = JSON.parse(readFileSync(`${DIR}/${kind}-${i}.json`, 'utf8'));
    const { sampleRate, channels } = decodeWav(new Uint8Array(readFileSync(`${DIR}/${kind}-${i}.wav`)));
    const t = pitchTrack(channels[0]!, sampleRate);
    const x = onsetFeatures(t);
    const n = t.pitch.length;
    const near = new Int32Array(n).fill(1e9);
    for (const note of info.notes as { start: number }[]) {
      const c = Math.round(note.start * t.rate);
      for (let k = -20; k <= 20; k++) if (c + k >= 0 && c + k < n) near[c + k] = Math.min(near[c + k]!, Math.abs(k));
    }
    for (let f = 0; f < n; f++) {
      if (near[f]! > 20 && f % 8) continue;
      xs.push(x.subarray(f * F, (f + 1) * F));
      ys.push(near[f]! <= 1 ? 1 : 0);
    }
  }
  console.log(kind, ys.length);
}
const X = new Float32Array(xs.length * F);
xs.forEach((r, i) => X.set(r, i * F));
writeFileSync(OUT + '.x', Buffer.from(X.buffer));
writeFileSync(OUT + '.y', Buffer.from(Uint8Array.from(ys)));
console.log('readings', ys.length, 'starts', ys.filter((v) => v).length);
