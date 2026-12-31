// Scores "Make a beat from a song" on test songs with known grooves
// (make_groove_songs.py, make_real_groove_songs.py, or drums/make_step_songs.py's
// <i>.json): the drum and bass steps (F1 per 16th, at the best turn of the
// bar by whole beats), the tempo, the bar's first beat and the swing, read
// as the app does (the drums and bass stems split off). The stems are kept
// next to each song (<i>.drums22, <i>.bass22), so a second run is quick.
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/stems/groove-eval.ts <dir> [count]
//
// ALL=1 also reads the whole song alone and with the drums stem alone;
// VERBOSE=1 prints each song; STEM_BIN scores another stem model file.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/brain') + '/';
const { loadStemModel } = await import(SRC + 'stems/stemModel.ts');
const { splitStems } = await import(SRC + 'stems/splitStems.ts');
const { analyzeSong } = await import(SRC + 'sounds/songAnalysis.ts');
const { resample } = await import(SRC + 'sounds/fft.ts');
const DIR = process.argv[2]!;
const n = Number(process.argv[3] ?? 24);
const truth = existsSync(DIR + '/truth.json')
  ? JSON.parse(readFileSync(DIR + '/truth.json', 'utf8'))
  : Array.from({ length: n }, (_, i) => JSON.parse(readFileSync(`${DIR}/${i}.json`, 'utf8')));
const binPath = process.env.STEM_BIN ?? SRC + 'weights/stems.bin';
const tag = process.env.STEM_BIN ? '.' + binPath.replace(/\W+/g, '_').slice(-24) : '';
let model: ReturnType<typeof loadStemModel> | undefined;
const groups = { kick: ['kick'], backbeat: ['snare', 'clap'], hats: ['hat', 'openHat'] };
type Tally = Record<string, { tp: number; fp: number; fn: number }>;
const tallies: Record<string, Tally> = {};
const count: Record<string, Record<string, number>> = {};
const bump = (name: string, key: string, by = 1) => ((count[name] ??= {})[key] = (count[name][key] ?? 0) + by);
const add = (name: string, key: string, t: number[], r: number[]) => {
  const tl = ((tallies[name] ??= {})[key] ??= { tp: 0, fp: 0, fn: 0 });
  for (let s = 0; s < 16; s++) {
    if (t[s] && r[s]) tl.tp++;
    else if (r[s]) tl.fp++;
    else if (t[s]) tl.fn++;
  }
};
const f32 = (p: string) => new Float32Array(readFileSync(p).buffer.slice(0));
const mono22 = (l: Float32Array, r: Float32Array) =>
  resample(
    l.map((v, i) => (v + r[i]!) / 2),
    44100,
    22050,
  );

async function stemsOf(i: number, L: Float32Array, R: Float32Array): Promise<{ drums: Float32Array; bass: Float32Array }> {
  const [dp, bp] = [`${DIR}/${i}${tag}.drums22`, `${DIR}/${i}${tag}.bass22`];
  if (!existsSync(bp)) {
    model ??= loadStemModel(new Uint8Array(readFileSync(binPath)));
    const [d, b] = await splitStems(model, L, R, [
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
    writeFileSync(dp, Buffer.from(toF(d!.pcm).buffer));
    writeFileSync(bp, Buffer.from(toF(b!.pcm).buffer));
  }
  return { drums: f32(dp), bass: f32(bp) };
}

const swingErr: Record<string, number[]> = {};
for (let i = Number(process.env.FROM ?? 0); i < n; i++) {
  const raw = f32(`${DIR}/${i}.f32`);
  const L = new Float32Array(raw.length / 2);
  const R = new Float32Array(raw.length / 2);
  for (let k = 0; k < L.length; k++) {
    L[k] = raw[k * 2]!;
    R[k] = raw[k * 2 + 1]!;
  }
  const t = truth[i];
  const { drums, bass } = await stemsOf(i, L, R);
  const mix = mono22(L, R);
  const runs: Record<string, Awaited<ReturnType<typeof analyzeSong>>> = {};
  if (process.env.ALL) {
    runs.plain = await analyzeSong(mix);
    runs.drums = await analyzeSong(mix, () => {}, { drums });
  }
  runs.app = await analyzeSong(mix, () => {}, { drums, bass });
  for (const [name, a] of Object.entries(runs)) {
    const tempoOk = Math.abs(a.bpm - t.bpm) < 2;
    if (tempoOk) bump(name, 'tempo');
    else if (Math.abs(a.bpm - t.bpm * 2) < 4) bump(name, 'double');
    else if (Math.abs(a.bpm - t.bpm / 2) < 1) bump(name, 'half');
    // The bar's first beat may be read a beat or two off: score at the best turn.
    let best = -1;
    let bestRot = 0;
    for (const rot of [0, 4, 8, 12]) {
      let ok = 0;
      for (const [, roles] of Object.entries(groups))
        for (let s = 0; s < 16; s++) {
          const tv = roles.some((r) => t.drums[r][s]);
          const rv = roles.some((r) => a.drums.steps[r as keyof typeof a.drums.steps][(s + rot) % 16]);
          if (tv === !!rv) ok++;
        }
      if (ok > best) [best, bestRot] = [ok, rot];
    }
    const wrong: string[] = [];
    for (const [g, roles] of Object.entries(groups)) {
      const tv = Array.from({ length: 16 }, (_, s) => (roles.some((r) => t.drums[r][s]) ? 1 : 0));
      const rv = Array.from({ length: 16 }, (_, s) => (roles.some((r) => a.drums.steps[r as keyof typeof a.drums.steps][(s + bestRot) % 16]) ? 1 : 0));
      add(name, g, tv, rv);
      const w = tv.filter((v, s) => v !== rv[s]).length;
      if (w) wrong.push(`${g} ${w}`);
    }
    add(
      name,
      'bass',
      t.bass,
      Array.from({ length: 16 }, (_, s) => (a.bass.steps[(s + bestRot) % 16] === 1 ? 1 : 0)),
    );
    // The bar's first beat: a bar line read within a third of a 16th of a true one.
    const bar = 240 / t.bpm;
    const g0 = a.beats[a.barStarts[0] ?? 0] ?? 0;
    const off = (((g0 - (t.downbeat ?? 0)) % bar) + bar) % bar;
    const miss = Math.min(off, bar - off);
    const downOk = tempoOk && miss < bar / 48;
    if (downOk) bump(name, 'downbeat');
    const sw = t.swing ?? 0.5;
    (swingErr[name] ??= []).push(Math.abs(a.drums.swing - sw));
    if (Math.abs(a.drums.swing - sw) <= 0.03) bump(name, 'swing');
    if (process.env.VERBOSE && name === 'app')
      console.log(
        `${i}`.padStart(3),
        `${t.style}`.padEnd(8),
        `${Math.round(t.bpm)} -> ${a.bpm}`.padEnd(12),
        `bar ${downOk ? 'ok' : `off ${(miss / (bar / 16)).toFixed(2)} steps`}`.padEnd(20),
        `swing ${sw.toFixed(2)} -> ${a.drums.swing.toFixed(2)}`.padEnd(20),
        wrong.length ? `wrong steps: ${wrong.join(', ')}` : '',
      );
  }
  if (!process.env.VERBOSE) process.stdout.write('.');
}
console.log();
for (const [name, tl] of Object.entries(tallies)) {
  const parts = Object.entries(tl).map(([k, v]) => `${k} ${((2 * v.tp) / (2 * v.tp + v.fp + v.fn)).toFixed(3)}`);
  const c = count[name] ?? {};
  const se = swingErr[name] ?? [];
  console.log(
    name.padEnd(6),
    parts.join('  '),
    ` tempo ${c.tempo ?? 0}/${n} (double ${c.double ?? 0}, half ${c.half ?? 0})`,
    ` downbeat ${c.downbeat ?? 0}/${n}`,
    ` swing within 0.03 ${c.swing ?? 0}/${n} (mean error ${(se.reduce((x, y) => x + y, 0) / Math.max(1, se.length)).toFixed(3)})`,
  );
}
