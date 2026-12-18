// Trains Lumora Producer's own word model and writes it to
// producer/src/brain/weights/words.bin (shipped with the app).
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/train-words.ts
//
// Plain TypeScript, no libraries: the same features and forward pass as the
// app (producer/src/brain/words), with backpropagation and Adam added here.

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packModel } from '../../src/brain/pack';
import { features, FEATURES } from '../../src/brain/words/features';
import { target } from '../../src/brain/words/labels';
import { forward, freshModel, HIDDEN, probabilities, tensorsOf, type WordModel } from '../../src/brain/words/model';
import { fillerWords, handSplit, makeCorpus, vocabulary, type Example } from './words-corpus';
import { evaluate, report } from './words-eval';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '../../src/brain/weights/words.bin');

const EPOCHS = Number(process.env.EPOCHS ?? 8);
const BATCH = 32;
const LR = 0.004;

function train(m: WordModel, data: Example[], seed = 7) {
  const H = HIDDEN;
  const { w, heads } = m;
  const OUTN = w.b3.length;
  const prepared = data.map((e) => ({ f: features(e.text), t: target(heads, e.labels) }));
  // Adam moments.
  const mk = (n: number) => ({ m: new Float32Array(n), v: new Float32Array(n), g: new Float32Array(n) });
  const dense = { b1: mk(H), w2: mk(H * H), b2: mk(H), w3: mk(OUTN * H), b3: mk(OUTN) };
  const emb = mk(FEATURES * H);
  const touched = new Set<number>();
  const oneHeads = heads.filter((x) => x.kind === 'one');
  const b1 = 0.9,
    b2 = 0.999,
    eps = 1e-8;
  let step = 0;
  let s = seed;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const h1 = new Float32Array(H),
    h2 = new Float32Array(H),
    dh2 = new Float32Array(H),
    dh1 = new Float32Array(H);
  for (let epoch = 0; epoch < EPOCHS; epoch++) {
    const order = prepared.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    const lr = LR * (epoch < EPOCHS - 2 ? 1 : 0.3);
    let loss = 0;
    for (let at = 0; at < order.length; at += BATCH) {
      for (const k of Object.values(dense)) k.g.fill(0);
      const batch = order.slice(at, at + BATCH);
      for (const bi of batch) {
        const ex = prepared[bi]!;
        // Feature dropout: learn not to lean on any one word.
        const keep = ex.f.idx.length > 2 ? Array.from(ex.f.idx, () => rnd() > 0.1) : Array.from(ex.f.idx, () => true);
        const f = { idx: ex.f.idx.filter((_, i) => keep[i]), val: ex.f.val.filter((_, i) => keep[i]) };
        const z = forward(m, f, { h1, h2 });
        const p = probabilities(heads, z);
        const dz = new Float32Array(OUTN);
        for (const h of heads) {
          const n = h.labels.length;
          if (h.kind === 'one') {
            const y = ex.t.one[oneHeads.indexOf(h)]!;
            for (let o = 0; o < n; o++) dz[h.at + o] = p[h.at + o]! - (h.at + o === y ? 1 : 0);
            loss -= Math.log(Math.max(1e-7, p[y]!));
          } else
            for (let o = h.at; o < h.at + n; o++) {
              const y = ex.t.any[o]!;
              // Saying a sound is wanted when it isn't (or the other way) is the costly mistake.
              const wgt = y ? 2 : 1;
              dz[o] = (p[o]! - y) * wgt;
              loss -= wgt * Math.log(Math.max(1e-7, y ? p[o]! : 1 - p[o]!));
            }
        }
        dh2.fill(0);
        for (let o = 0; o < OUTN; o++) {
          const d = dz[o]!;
          if (!d) continue;
          dense.b3.g[o]! += d;
          for (let j = 0; j < H; j++) {
            dense.w3.g[o * H + j]! += d * h2[j]!;
            dh2[j]! += d * w.w3[o * H + j]!;
          }
        }
        dh1.fill(0);
        for (let i = 0; i < H; i++) {
          if (h2[i]! <= 0) continue;
          const d = dh2[i]!;
          dense.b2.g[i]! += d;
          for (let j = 0; j < H; j++) {
            dense.w2.g[i * H + j]! += d * h1[j]!;
            dh1[j]! += d * w.w2[i * H + j]!;
          }
        }
        for (let j = 0; j < H; j++) {
          if (h1[j]! <= 0) dh1[j] = 0;
          dense.b1.g[j]! += dh1[j]!;
        }
        for (let k = 0; k < f.idx.length; k++) {
          const row = f.idx[k]!;
          touched.add(row);
          const v = f.val[k]!;
          for (let j = 0; j < H; j++) emb.g[row * H + j]! += v * dh1[j]!;
        }
      }
      step++;
      const c1 = 1 - Math.pow(b1, step),
        c2 = 1 - Math.pow(b2, step);
      const upd = (param: Float32Array, st: { m: Float32Array; v: Float32Array; g: Float32Array }, i: number) => {
        const g = st.g[i]! / batch.length;
        st.m[i] = b1 * st.m[i]! + (1 - b1) * g;
        st.v[i] = b2 * st.v[i]! + (1 - b2) * g * g;
        param[i]! -= (lr * (st.m[i]! / c1)) / (Math.sqrt(st.v[i]! / c2) + eps);
      };
      for (const [k, st] of Object.entries(dense)) {
        const param = w[k as keyof typeof dense];
        for (let i = 0; i < param.length; i++) upd(param, st, i);
      }
      for (const row of touched) {
        for (let j = 0; j < H; j++) {
          upd(w.emb, emb, row * H + j);
          emb.g[row * H + j] = 0;
        }
      }
      touched.clear();
    }
    console.log(`epoch ${epoch + 1}/${EPOCHS}  loss ${(loss / prepared.length).toFixed(4)}`);
  }
}

const hand = handSplit();
const corpus = [...makeCorpus(Number(process.env.N ?? 60000), 12345), ...Array.from({ length: 12 }, () => hand.train).flat()];
const test = makeCorpus(5000, 98765);
console.log(
  `training on ${corpus.length} requests (${hand.train.length} hand-written ×12); testing on ${test.length} made-up + ${hand.test.length} hand-written`,
);
const model = freshModel();
const t0 = Date.now();
train(model, corpus);
console.log(`trained in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

model.meta.vocab = vocabulary();
model.meta.filler = fillerWords();
const bytes0 = packModel(model.meta, tensorsOf(model), ['emb', 'w3']);
// Measure the model as shipped (8-bit tables), not as trained.
const { loadWordModel } = await import('../../src/brain/words/model');
const shipped = loadWordModel(bytes0);
const evGen = evaluate(shipped, test);
const evHand = evaluate(shipped, hand.test);
console.log('\nHeld-out made-up requests:\n' + report(evGen));
console.log('\nHeld-out hand-written requests:\n' + report(evHand));
model.meta.eval = Object.fromEntries([...Object.entries(evGen).map(([k, v]) => [`gen.${k}`, v]), ...Object.entries(evHand).map(([k, v]) => [`hand.${k}`, v])]);
const bytes = packModel(model.meta, tensorsOf(model), ['emb', 'w3']);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, bytes);
console.log(`\nwrote ${OUT} (${(bytes.length / 1024).toFixed(0)} KB)`);
