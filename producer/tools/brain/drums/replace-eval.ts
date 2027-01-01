// Measures Replace drums' hit reading (producer/src/brain/notes/drumReplace.ts)
// on the loops of make_replace_loops.py: for each row, how far each hit found
// is from where it was played (median and 95th percentile, in ms), the share
// of hits missed and of hits found that were never played, and the time the
// reading takes per 10 s of audio.
//
//   node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs \
//     producer/tools/brain/drums/replace-eval.ts <loops-dir> [plain|master|both]

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPLACE_ROWS, readDrumHits, type ReplaceRow } from '../../../src/brain/notes/drumReplace';

const dir = process.argv[2]!;
const which = process.argv[3] ?? 'both';
/** A hit found this near a played one (and no nearer one) is the same hit. */
const MATCH = 0.03;

function readWav(path: string): { x: Float32Array; rate: number } {
  const b = readFileSync(path);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let pos = 12;
  let rate = 44100;
  while (pos + 8 <= b.length) {
    const id = b.toString('latin1', pos, pos + 4);
    const size = v.getUint32(pos + 4, true);
    if (id === 'fmt ') rate = v.getUint32(pos + 12, true);
    if (id === 'data') {
      const n = size / 2;
      const x = new Float32Array(n);
      for (let i = 0; i < n; i++) x[i] = v.getInt16(pos + 8 + i * 2, true) / 32768;
      return { x, rate };
    }
    pos += 8 + size + (size % 2);
  }
  throw new Error('no data');
}

function pct(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
}

async function run(kind: 'plain' | 'master') {
  const tally = Object.fromEntries(REPLACE_ROWS.map((r) => [r, { played: 0, missed: 0, extra: 0, err: [] as number[] }])) as Record<
    ReplaceRow,
    { played: number; missed: number; extra: number; err: number[] }
  >;
  const ghost = { played: 0, found: 0 };
  let ms = 0;
  let sec = 0;
  const ids = readdirSync(dir)
    .filter((f) => /^\d+\.json$/.test(f))
    .map((f) => Number(f.slice(0, -5)))
    .sort((a, b) => a - b);
  for (const id of ids) {
    const meta = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8')) as { hits: { at: number; row: ReplaceRow; velocity: number }[] };
    const { x, rate } = readWav(join(dir, kind === 'plain' ? `${id}.wav` : `${id}-master.wav`));
    const t0 = performance.now();
    const read = await readDrumHits(x, rate);
    ms += performance.now() - t0;
    sec += x.length / rate;
    for (const row of REPLACE_ROWS) {
      // The same moment played twice on a row (a snare and a clap can't be) counts once.
      const want = [...new Set(meta.hits.filter((h) => h.row === row).map((h) => Math.round(h.at * 1e4) / 1e4))].sort((a, b) => a - b);
      const got = read.hits.filter((h) => h.row === row).map((h) => h.at);
      const used = new Set<number>();
      const t = tally[row];
      t.played += want.length;
      for (const w of want) {
        let best = -1;
        for (let i = 0; i < got.length; i++)
          if (!used.has(i) && Math.abs(got[i]! - w) <= MATCH && (best < 0 || Math.abs(got[i]! - w) < Math.abs(got[best]! - w))) best = i;
        if (best < 0) t.missed++;
        else {
          used.add(best);
          t.err.push(Math.abs(got[best]! - w) * 1000);
        }
      }
      t.extra += got.length - used.size;
      if (row === 'snare') {
        // Ghost notes (played under velocity 80, about 20 dB down) apart: how many of them were found.
        const ghosts = meta.hits.filter((h) => h.row === 'snare' && h.velocity < 80);
        ghost.played += ghosts.length;
        ghost.found += ghosts.filter((h) => got.some((g) => Math.abs(g - h.at) <= MATCH)).length;
      }
    }
  }
  console.log(`\n${kind === 'plain' ? 'Loops as played' : 'Mastered (+12 dB into a limiter)'}: ${ids.length} loops, ${sec.toFixed(0)} s`);
  console.log('row    played  timing median  p95    missed   extra');
  for (const row of REPLACE_ROWS) {
    const t = tally[row];
    console.log(
      `${row.padEnd(6)} ${String(t.played).padStart(6)}  ${pct(t.err, 0.5).toFixed(2).padStart(8)} ms ${pct(t.err, 0.95).toFixed(2).padStart(6)} ms ${((100 * t.missed) / t.played).toFixed(1).padStart(6)}% ${((100 * t.extra) / t.played).toFixed(1).padStart(6)}%`,
    );
  }
  const backbeat = tally.snare.played - ghost.played;
  const backMissed = tally.snare.missed - (ghost.played - ghost.found);
  console.log(`snare: backbeats missed ${((100 * backMissed) / backbeat).toFixed(1)}% of ${backbeat}; ghost notes found ${ghost.found} of ${ghost.played}`);
  console.log(`time: ${((ms / sec) * 10).toFixed(0)} ms per 10 s of audio`);
}

if (which !== 'master') await run('plain');
if (which !== 'plain') await run('master');
