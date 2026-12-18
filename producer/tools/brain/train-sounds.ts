// Trains Lumora Producer's own sound model on the app's recorded sounds
// (docs/producer-samples) and writes producer/src/brain/weights/sounds.bin,
// with the "Sounds like this" index of the built-in sampled sounds.
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/train-sounds.ts
//
// Needs ffmpeg (to decode the MP3s). The features of each file are kept in a
// cache in the system's temp folder, so a second run trains straight away.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOUNDS } from '../../src/audio/bank';
import { packModel } from '../../src/brain/pack';
import { SOUND_FEATURES, SOUND_RATE, soundFeatures } from '../../src/brain/sounds/soundFeatures';
import { CATEGORY_CLASS, classOfDrumKey, EMBED, loadSoundModel, runSound, SOUND_CLASSES, unit, type SoundClass } from '../../src/brain/sounds/soundModel';

const here = dirname(fileURLToPath(import.meta.url));
const SAMPLES = resolve(here, '../../../docs/producer-samples');
const OUT = resolve(here, '../../src/brain/weights/sounds.bin');
const CACHE = join(tmpdir(), 'lumora-sound-features-3.json');

interface Item {
  file: string;
  kind: SoundClass;
  /** Files of one sound or one hit go together (all learned from, or all tested). */
  group: string;
  /** The built-in sound it belongs to (melodic sounds: for the index). */
  sound?: string;
}

interface Manifest {
  sounds: { id: string; kind: string; zones: { root: number; layers: { vel: number; file: string }[] }[] }[];
}

function collect(): Item[] {
  const items = new Map<string, Item>();
  const category = new Map(SOUNDS.map((s) => [s.id, s.category]));
  for (const name of ['manifest', 'pro-manifest', 'var-manifest', 'edm-manifest', 'edm-kits-manifest']) {
    const m = JSON.parse(readFileSync(join(SAMPLES, `${name}.json`), 'utf8')) as Manifest;
    for (const s of m.sounds) {
      if (s.kind === 'drums') {
        for (const z of s.zones) {
          const l = z.layers[z.layers.length - 1]!;
          if (!items.has(l.file)) items.set(l.file, { file: l.file, kind: classOfDrumKey(z.root), group: dirname(l.file) + ':' + z.root });
        }
        continue;
      }
      const cat = category.get(s.id);
      const kind = cat && CATEGORY_CLASS[cat];
      if (!kind) continue;
      // Up to ten notes across the middle of its range, the two loudest layers.
      const zones = s.zones.filter((z) => z.root >= 33 && z.root <= 88);
      const pickN = Math.min(10, zones.length);
      for (let i = 0; i < pickN; i++) {
        const z = zones[Math.floor(((i + 0.5) * zones.length) / pickN)]!;
        for (const l of z.layers.slice(-2)) items.set(l.file, { file: l.file, kind, group: s.id, sound: s.id });
      }
    }
  }
  // The one-shot pool (rec-/syn- names say what each is).
  for (const f of readdirSync(join(SAMPLES, 'kit-pool'))) {
    if (!f.endsWith('.mp3')) continue;
    const base = f.replace(/^(rec|syn)-/, '').replace(/(-\d+)+\.mp3$/, '');
    const kind: SoundClass = /^kick/.test(base)
      ? 'kick'
      : /^snare|^rim|side-stick/.test(base)
        ? base.startsWith('snare')
          ? 'snare'
          : 'perc'
        : /clap|^snap/.test(base)
          ? 'clap'
          : /^hat.*(closed|pedal)$|^hat-pedal|^hat-closed/.test(base)
            ? 'hat'
            : /^hat|^crash|^cym|^ride|^clash/.test(base)
              ? 'cymbal'
              : /^tom/.test(base)
                ? 'tom'
                : 'perc';
    items.set(`kit-pool/${f}`, { file: `kit-pool/${f}`, kind, group: `pool:${f.slice(0, 3)}:${base}` });
  }
  return [...items.values()];
}

function decode(file: string): Promise<Float32Array> {
  return new Promise((ok, fail) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-i', join(SAMPLES, file), '-t', '1.7', '-ac', '1', '-ar', String(SOUND_RATE), '-f', 'f32le', '-']);
    const chunks: Buffer[] = [];
    p.stdout.on('data', (c: Buffer) => chunks.push(c));
    p.on('error', fail);
    p.on('close', (code) => {
      if (code) return fail(new Error(`ffmpeg failed on ${file}`));
      const b = Buffer.concat(chunks);
      ok(new Float32Array(b.buffer, b.byteOffset, Math.floor(b.length / 4)).slice());
    });
  });
}

async function featuresOf(items: Item[]): Promise<Map<string, Float32Array>> {
  const cache: Record<string, number[]> = existsSync(CACHE) ? (JSON.parse(readFileSync(CACHE, 'utf8')) as Record<string, number[]>) : {};
  const out = new Map<string, Float32Array>();
  const todo = items.filter((it) => {
    const c = cache[it.file];
    if (c && c.length === SOUND_FEATURES) out.set(it.file, Float32Array.from(c));
    return !out.has(it.file);
  });
  let done = 0;
  const work = async () => {
    for (let it = todo.pop(); it; it = todo.pop()) {
      const f = soundFeatures(await decode(it.file), SOUND_RATE);
      out.set(it.file, f);
      cache[it.file] = [...f];
      if (++done % 500 === 0) console.log(`  ${done} decoded`);
    }
  };
  await Promise.all(Array.from({ length: 8 }, work));
  writeFileSync(CACHE, JSON.stringify(cache));
  return out;
}

const hashOf = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

const items = collect();
console.log(`${items.length} sounds:`, Object.fromEntries(SOUND_CLASSES.map((c) => [c, items.filter((i) => i.kind === c).length])));
const feats = await featuresOf(items);
const isTest = (it: Item) => hashOf(it.group) % 5 === 0;
const train = items.filter((i) => !isTest(i));
const test = items.filter(isTest);

// Standardize.
const D = SOUND_FEATURES;
const mean = new Float32Array(D),
  std = new Float32Array(D);
for (const it of train) feats.get(it.file)!.forEach((v, i) => (mean[i]! += v / train.length));
for (const it of train) feats.get(it.file)!.forEach((v, i) => (std[i]! += (v - mean[i]!) ** 2 / train.length));
for (let i = 0; i < D; i++) std[i] = Math.sqrt(std[i]!) || 1;

// The network: D → 64 → 32 → 17.
let seed = 3;
const rnd = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
};
const init = (n: number, fanIn: number) => Float32Array.from({ length: n }, () => (rnd() * 2 - 1) * Math.sqrt(6 / fanIn));
const H = 64,
  C = SOUND_CLASSES.length;
const P = {
  w1: init(H * D, D),
  b1: new Float32Array(H),
  w2: init(EMBED * H, H),
  b2: new Float32Array(EMBED),
  w3: init(C * EMBED, EMBED),
  b3: new Float32Array(C),
};
const G = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, new Float32Array(v.length)])) as typeof P;
const M1 = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, new Float32Array(v.length)])) as typeof P;
const M2 = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, new Float32Array(v.length)])) as typeof P;
// Fewer examples of a kind count for more.
const counts = SOUND_CLASSES.map((c) => train.filter((i) => i.kind === c).length);
const weightOf = SOUND_CLASSES.map((_, i) => Math.min(4, train.length / C / Math.max(1, counts[i]!)));
const X = train.map((it) => feats.get(it.file)!.map((v, i) => (v - mean[i]!) / std[i]!));
const Y = train.map((it) => SOUND_CLASSES.indexOf(it.kind));
let step = 0;
const EPOCHS = 80,
  BATCH = 32;
for (let epoch = 0; epoch < EPOCHS; epoch++) {
  const order = X.map((_, i) => i).sort(() => rnd() - 0.5);
  let loss = 0;
  for (let at = 0; at < order.length; at += BATCH) {
    for (const g of Object.values(G)) g.fill(0);
    const batch = order.slice(at, at + BATCH);
    for (const n of batch) {
      // A little noise on the numbers: learn the sound, not the exact file.
      const x = X[n]!.map((v) => v + (rnd() - 0.5) * 0.3);
      const h1 = new Float32Array(H),
        h2 = new Float32Array(EMBED),
        z = new Float32Array(C);
      for (let o = 0; o < H; o++) {
        let s = P.b1[o]!;
        for (let i = 0; i < D; i++) s += P.w1[o * D + i]! * x[i]!;
        // Dropout: a fifth of the units left out each time.
        h1[o] = rnd() < 0.2 ? 0 : Math.max(0, s) / 0.8;
      }
      for (let o = 0; o < EMBED; o++) {
        let s = P.b2[o]!;
        for (let i = 0; i < H; i++) s += P.w2[o * H + i]! * h1[i]!;
        h2[o] = Math.max(0, s);
      }
      for (let o = 0; o < C; o++) {
        let s = P.b3[o]!;
        for (let i = 0; i < EMBED; i++) s += P.w3[o * EMBED + i]! * h2[i]!;
        z[o] = s;
      }
      const max = Math.max(...z);
      const e = z.map((v) => Math.exp(v - max));
      const sum = e.reduce((a, b) => a + b, 0);
      const y = Y[n]!;
      const wy = weightOf[y]!;
      loss -= wy * Math.log(e[y]! / sum);
      const dz = e.map((v, i) => wy * (v / sum - (i === y ? 1 : 0)));
      const dh2 = new Float32Array(EMBED);
      for (let o = 0; o < C; o++) {
        G.b3[o]! += dz[o]!;
        for (let i = 0; i < EMBED; i++) {
          G.w3[o * EMBED + i]! += dz[o]! * h2[i]!;
          dh2[i]! += dz[o]! * P.w3[o * EMBED + i]!;
        }
      }
      const dh1 = new Float32Array(H);
      for (let o = 0; o < EMBED; o++) {
        if (h2[o]! <= 0) continue;
        G.b2[o]! += dh2[o]!;
        for (let i = 0; i < H; i++) {
          G.w2[o * H + i]! += dh2[o]! * h1[i]!;
          dh1[i]! += dh2[o]! * P.w2[o * H + i]!;
        }
      }
      for (let o = 0; o < H; o++) {
        if (h1[o]! <= 0) continue;
        G.b1[o]! += dh1[o]!;
        for (let i = 0; i < D; i++) G.w1[o * D + i]! += (dh1[o]! / 0.8) * x[i]!;
      }
    }
    step++;
    const lr = epoch < EPOCHS * 0.7 ? 0.002 : 0.0005;
    for (const k of Object.keys(P) as (keyof typeof P)[]) {
      const p = P[k],
        g = G[k],
        m1 = M1[k],
        m2 = M2[k];
      for (let i = 0; i < p.length; i++) {
        const gi = g[i]! / batch.length + 1e-3 * p[i]!;
        m1[i] = 0.9 * m1[i]! + 0.1 * gi;
        m2[i] = 0.999 * m2[i]! + 0.001 * gi * gi;
        p[i]! -= (lr * (m1[i]! / (1 - 0.9 ** step))) / (Math.sqrt(m2[i]! / (1 - 0.999 ** step)) + 1e-8);
      }
    }
  }
  if (epoch % 10 === 9) console.log(`epoch ${epoch + 1}/${EPOCHS}  loss ${(loss / X.length).toFixed(4)}`);
}

// The index: each built-in sampled sound, as the mean of its notes.
const bySound = new Map<string, Float32Array[]>();
const tensors = (index: Float32Array, names: string[]) => ({
  meta: { classes: [...SOUND_CLASSES], features: D, index: names },
  t: {
    mean: { shape: [D], data: mean },
    std: { shape: [D], data: std },
    w1: { shape: [H, D], data: P.w1 },
    b1: { shape: [H], data: P.b1 },
    w2: { shape: [EMBED, H], data: P.w2 },
    b2: { shape: [EMBED], data: P.b2 },
    w3: { shape: [C, EMBED], data: P.w3 },
    b3: { shape: [C], data: P.b3 },
    index: { shape: [names.length, EMBED], data: index },
  },
});
const draft = tensors(new Float32Array(0), []);
const shippedFirst = loadSoundModel(packModel(draft.meta, { ...draft.t, index: { shape: [1, EMBED], data: new Float32Array(EMBED) } }, ['w1', 'index']));
for (const it of items) if (it.sound) bySound.set(it.sound, [...(bySound.get(it.sound) ?? []), runSound(shippedFirst, feats.get(it.file)!).vec]);
const names = [...bySound.keys()].sort();
const index = new Float32Array(names.length * EMBED);
names.forEach((id, n) => {
  const vs = bySound.get(id)!;
  const m = new Float32Array(EMBED);
  for (const v of vs) v.forEach((x, i) => (m[i]! += x / vs.length));
  index.set(unit(m), n * EMBED);
});

// Held out: sounds and hits never learned from, through the model as shipped.
const final = tensors(index, names);
const shipped = loadSoundModel(packModel(final.meta, final.t, ['w1', 'index']));
const confusion = SOUND_CLASSES.map(() => new Array<number>(C).fill(0));
let right = 0,
  drumRight = 0;
for (const it of test) {
  const { p } = runSound(shipped, feats.get(it.file)!);
  let best = 0;
  for (let i = 1; i < C; i++) if (p[i]! > p[best]!) best = i;
  const y = SOUND_CLASSES.indexOf(it.kind);
  confusion[y]![best]!++;
  if (best === y) right++;
  if (best < 7 === y < 7) drumRight++;
}
// A whole instrument: its notes' answers together (how an import is tagged).
const votes = new Map<string, { kind: SoundClass; p: Float32Array }>();
for (const it of test) {
  if (!it.sound) continue;
  const v = votes.get(it.sound) ?? { kind: it.kind, p: new Float32Array(C) };
  runSound(shipped, feats.get(it.file)!).p.forEach((x, i) => (v.p[i]! += x));
  votes.set(it.sound, v);
}
let soundRight = 0;
for (const v of votes.values()) if (v.p.indexOf(Math.max(...v.p)) === SOUND_CLASSES.indexOf(v.kind)) soundRight++;
const melodic = test.filter((it) => !!it.sound);
const melodicRight = melodic.filter((it) => {
  const { p } = runSound(shipped, feats.get(it.file)!);
  return p.indexOf(Math.max(...p)) === SOUND_CLASSES.indexOf(it.kind);
}).length;
const drums = test.filter((it) => !it.sound);
console.log(
  `drum hits ${(((right - melodicRight) / drums.length) * 100).toFixed(1)}% (${drums.length}); single notes ${((melodicRight / melodic.length) * 100).toFixed(1)}% (${melodic.length}); whole instruments ${((soundRight / votes.size) * 100).toFixed(1)}% (${votes.size})`,
);
const perClass = Object.fromEntries(
  SOUND_CLASSES.map((c, i) => [
    c,
    confusion[i]![i]! /
      Math.max(
        1,
        confusion[i]!.reduce((a, b) => a + b, 0),
      ),
  ]),
);
const evalNums = {
  drumHits: (right - melodicRight) / drums.length,
  notes: melodicRight / melodic.length,
  instruments: soundRight / votes.size,
  accuracy: right / test.length,
  drumOrNot: drumRight / test.length,
  test: test.length,
  train: train.length,
  ...perClass,
};
console.log(
  `\nheld out ${test.length} (learned from ${train.length}): ${((right / test.length) * 100).toFixed(1)}% right; drum or not ${((drumRight / test.length) * 100).toFixed(1)}%`,
);
for (const [c, v] of Object.entries(perClass))
  console.log(`  ${c.padEnd(9)} ${(v * 100).toFixed(1)}%  (${confusion[SOUND_CLASSES.indexOf(c as SoundClass)]!.reduce((a, b) => a + b, 0)})`);
const bytes = packModel({ ...final.meta, eval: evalNums }, final.t, ['w1', 'index']);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, bytes);
console.log(`\nwrote ${OUT} (${(bytes.length / 1024).toFixed(0)} KB, ${names.length} sounds in the index)`);
