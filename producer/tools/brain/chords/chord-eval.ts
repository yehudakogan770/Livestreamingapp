// Scores the key and chords "Make a beat from a song" reads, on test songs
// with known chords (make_chord_songs.py): the chords as the made Song plays
// them (fromSong.ts's names, bar by bar, with the changes inside bars), on
// every true beat. Read as the app does (the stems split off); the stems
// are kept next to each song (<i>.drums22, <i>.bass22).
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/chords/chord-eval.ts <dir> [count]
//
// VERBOSE=1 prints each song; NOSTEMS=1 reads the whole song alone (as the
// app does when a song is too long to split).

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src') + '/';
const { loadStemModel } = await import(SRC + 'brain/stems/stemModel.ts');
const { splitStems } = await import(SRC + 'brain/stems/splitStems.ts');
const { analyzeSong } = await import(SRC + 'brain/sounds/songAnalysis.ts');
const { resample } = await import(SRC + 'brain/sounds/fft.ts');
const { songChords } = await import(SRC + 'brain/fromSong.ts');
const { parseBar } = await import(SRC + 'theory/chordSpec.ts');
const { slotBeats } = await import(SRC + 'app/song.ts');

const DIR = process.argv[2]!;
const n = Number(process.argv[3] ?? 48);
const truth = JSON.parse(readFileSync(DIR + '/truth.json', 'utf8'));
const binPath = SRC + 'brain/weights/stems.bin';
let model: ReturnType<typeof loadStemModel> | undefined;
const f32 = (p: string) => new Float32Array(readFileSync(p).buffer.slice(0));
const mono22 = (l: Float32Array, r: Float32Array) =>
  resample(
    l.map((v, i) => (v + r[i]!) / 2),
    44100,
    22050,
  );

async function stemsOf(i: number, L: Float32Array, R: Float32Array) {
  const [dp, bp] = [`${DIR}/${i}.drums22`, `${DIR}/${i}.bass22`];
  if (!existsSync(bp)) {
    model ??= loadStemModel(new Uint8Array(readFileSync(binPath)));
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
  return { drums: f32(dp), bass: f32(bp) };
}

const THIRD: Record<string, string> = {
  maj: 'maj',
  '7': 'maj',
  maj7: 'maj',
  min: 'min',
  min7: 'min',
  dim: 'min',
  m7b5: 'min',
  min7b5: 'min',
  sus4: 'sus',
  sus2: 'sus',
  '7sus4': 'sus',
};
const QUAL: Record<string, string> = {
  maj: 'maj',
  min: 'min',
  '7': '7',
  maj7: 'maj7',
  min7: 'min7',
  dim: 'dim',
  min7b5: 'm7b5',
  m7b5: 'm7b5',
  sus4: 'sus4',
  '7sus4': 'sus4',
  sus2: 'sus2',
};

/** The chord the made Song plays on each of the analysis's beats ({root, q} or null). */
function playedBeats(a: Awaited<ReturnType<typeof analyzeSong>>): ({ root: number; q: string } | null)[] {
  const names = songChords(a);
  const out: ({ root: number; q: string } | null)[] = Array(a.beats.length).fill(null);
  let cur: { root: number; q: string } | null = null;
  a.barStarts.forEach((first, b) => {
    const slots = names[b] ? parseBar(names[b]!) : null;
    const at: (typeof cur)[] = [null, null, null, null];
    if (slots && slots.length)
      slotBeats(slots.length, 4).forEach((beat, k) => {
        const c = slots[k];
        if (c) at[beat] = { root: c.root, q: QUAL[c.type] ?? c.type };
      });
    for (let k = 0; k < 4; k++) {
      if (at[k]) cur = at[k];
      if (first + k < out.length) out[first + k] = cur;
    }
  });
  return out;
}

const tot = { songs: 0, key: 0, keyRel: 0, beats: 0, root: 0, majmin: 0, exact: 0, tc: 0, tp: 0, fp: 0, fn: 0, tempo: 0, bar: 0 };
const byKind: Record<string, { beats: number; root: number; exact: number }> = {};
// Where the root is right but the chord's kind is not: "true->read" beats.
const confusion: Record<string, number> = {};
const t0 = Date.now();
for (let i = Number(process.env.FROM ?? 0); i < n; i++) {
  const raw = f32(`${DIR}/${i}.f32`);
  const L = new Float32Array(raw.length / 2);
  const R = new Float32Array(raw.length / 2);
  for (let k = 0; k < L.length; k++) {
    L[k] = raw[k * 2]!;
    R[k] = raw[k * 2 + 1]!;
  }
  const t = truth[i];
  const stems = await stemsOf(i, L, R);
  const mix = mono22(L, R);
  const a = await analyzeSong(mix, () => {}, process.env.NOSTEMS ? {} : stems);
  tot.songs++;
  const keyOk = a.key.root === t.key.root && a.key.scale === t.key.scale;
  const rel = (k: { root: number; scale: string }) => (k.scale === 'major' ? k.root : (k.root + 3) % 12);
  if (keyOk) tot.key++;
  if (rel(a.key) === rel(t.key)) tot.keyRel++;
  const beatLen = 60 / t.bpm;
  const played = playedBeats(a);
  // The analysis's beat that holds time `x` (-1 before the first).
  const beatAt = (x: number) => {
    let lo = -1;
    for (let k = 0; k < a.beats.length; k++) if (a.beats[k]! <= x) lo = k;
    return lo;
  };
  let sb = 0;
  let sr = 0;
  let se = 0;
  let prevTrue: string | null = null;
  let prevRead: string | null = null;
  const trueChanges: number[] = [];
  const readChanges: number[] = [];
  for (let k = 0; k < t.beats.length; k++) {
    const mid = t.beat0 + (k + 0.5) * beatLen;
    if (mid < 0.5 || mid > a.duration - 0.5) continue;
    const [root, q] = t.beats[k] as [number, string];
    const j = beatAt(mid);
    const r = j >= 0 ? played[j] : null;
    sb++;
    if (r && r.root === root) {
      sr++;
      const kq = `${q}->${r.q}`;
      if (r.q !== q) confusion[kq] = (confusion[kq] ?? 0) + 1;
      if (THIRD[r.q] === THIRD[q]) tot.majmin++;
      if (r.q === q) se++;
    }
    const tk = `${root}${q}`;
    if (prevTrue !== null && tk !== prevTrue) trueChanges.push(t.beat0 + k * beatLen);
    prevTrue = tk;
  }
  for (let j = 1; j < a.beats.length; j++) {
    const x = played[j];
    const p = played[j - 1];
    const rk = x ? `${x.root}${x.q}` : null;
    prevRead = p ? `${p.root}${p.q}` : null;
    if (rk && prevRead && rk !== prevRead && a.beats[j]! > 0.5 && a.beats[j]! < a.duration - 0.5) readChanges.push(a.beats[j]!);
  }
  // Chord changes: a read change within half a beat of a true one.
  const used = new Set<number>();
  let tp = 0;
  for (const c of trueChanges) {
    const m = readChanges.findIndex((x, idx) => !used.has(idx) && Math.abs(x - c) <= beatLen * 0.55);
    if (m >= 0) {
      used.add(m);
      tp++;
    }
  }
  tot.tp += tp;
  tot.fn += trueChanges.length - tp;
  tot.fp += readChanges.length - tp;
  tot.beats += sb;
  tot.root += sr;
  tot.exact += se;
  const kinds = [t.harmony.rhythm, t.harmony.sevenths ? 'sevenths' : 'triads', t.harmony.sus ? 'sus' : '', t.loud ? 'loud' : '', t.key.scale].filter(Boolean);
  for (const kd of kinds) {
    const g = (byKind[kd] ??= { beats: 0, root: 0, exact: 0 });
    g.beats += sb;
    g.root += sr;
    g.exact += se;
  }
  if (Math.abs(a.bpm - t.bpm) < 2) tot.tempo++;
  {
    const bar = 240 / t.bpm;
    const g0 = a.beats[a.barStarts[0] ?? 0] ?? 0;
    const off = (((g0 - t.downbeat) % bar) + bar) % bar;
    if (Math.abs(a.bpm - t.bpm) < 2 && Math.min(off, bar - off) < bar / 48) tot.bar++;
  }
  if (process.env.VERBOSE)
    console.log(
      `${i}`.padStart(3),
      `${t.style}`.padEnd(8),
      `${Math.round(t.bpm)}->${Math.round(a.bpm)}`.padEnd(9),
      `key ${t.key.root}${t.key.scale[1]} -> ${a.key.root}${a.key.scale[1]}`.padEnd(16),
      `root ${(sr / sb).toFixed(2)} exact ${(se / sb).toFixed(2)} changes ${tp}/${trueChanges.length} (+${readChanges.length - tp})`.padEnd(40),
      kinds.join(' '),
    );
  else process.stdout.write('.');
}
console.log();
const pct = (x: number, y: number) => `${((100 * x) / Math.max(1, y)).toFixed(1)}%`;
console.log(
  `key ${tot.key}/${tot.songs} (same notes ${tot.keyRel})  root ${pct(tot.root, tot.beats)}  root+third ${pct(tot.majmin, tot.beats)}  exact ${pct(tot.exact, tot.beats)}  quality where root right ${pct(tot.exact, tot.root)}  changes F1 ${((2 * tot.tp) / Math.max(1, 2 * tot.tp + tot.fp + tot.fn)).toFixed(3)} (P ${pct(tot.tp, tot.tp + tot.fp)}, R ${pct(tot.tp, tot.tp + tot.fn)})  tempo ${tot.tempo}  bar ${tot.bar}  (${((Date.now() - t0) / 1000).toFixed(0)} s)`,
);
console.log(
  Object.entries(byKind)
    .map(([k, g]) => `${k}: root ${pct(g.root, g.beats)} exact ${pct(g.exact, g.beats)}`)
    .join('  '),
);
if (process.env.VERBOSE)
  console.log(
    Object.entries(confusion)
      .sort((x, y) => y[1] - x[1])
      .map(([k, v]) => `${k} ${v}`)
      .join('  '),
  );
