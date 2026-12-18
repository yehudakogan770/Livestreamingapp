// How well the word model reads requests it never learned from.

import { predict, type WordModel } from '../../src/brain/words/model';
import { readLabels, type Labels } from '../../src/brain/words/labels';
import type { Example } from './words-corpus';

const setOf = (l: Labels, k: 'moods' | 'want' | 'not' | 'flags') => new Set<string>((l[k] as string[] | undefined) ?? []);

/** Accuracy (0–1) of each question, and F1 for the "any of" ones. */
export function evaluate(m: WordModel, data: Example[]): Record<string, number> {
  let genreRight = 0,
    genreSaid = 0,
    genreSaidRight = 0,
    exact = 0;
  const acc = { energy: 0, tempo: 0, scale: 0 };
  const f1 = { moods: [0, 0, 0], want: [0, 0, 0], not: [0, 0, 0], flags: [0, 0, 0] } as Record<'moods' | 'want' | 'not' | 'flags', number[]>;
  for (const ex of data) {
    const got = readLabels(m.heads, predict(m, ex.text)).labels;
    const want = ex.labels;
    if ((got.genre ?? '') === (want.genre ?? '')) genreRight++;
    if (want.genre) {
      genreSaid++;
      if (got.genre === want.genre) genreSaidRight++;
    }
    if ((got.energy ?? 0) === (want.energy ?? 0)) acc.energy++;
    if ((got.tempo ?? '') === (want.tempo ?? '')) acc.tempo++;
    if ((got.scale ?? '') === (want.scale ?? '')) acc.scale++;
    let all =
      (got.genre ?? '') === (want.genre ?? '') &&
      (got.energy ?? 0) === (want.energy ?? 0) &&
      (got.tempo ?? '') === (want.tempo ?? '') &&
      (got.scale ?? '') === (want.scale ?? '');
    for (const k of ['moods', 'want', 'not', 'flags'] as const) {
      const a = setOf(got, k),
        b = setOf(want, k);
      for (const x of a)
        if (b.has(x)) f1[k][0]!++;
        else f1[k][1]!++;
      for (const x of b) if (!a.has(x)) f1[k][2]!++;
      if (a.size !== b.size || [...a].some((x) => !b.has(x))) all = false;
    }
    if (all) exact++;
  }
  const n = data.length;
  const F = ([tp, fp, fn]: number[]) => (2 * tp! === 0 ? (fp! + fn! ? 0 : 1) : (2 * tp!) / (2 * tp! + fp! + fn!));
  return {
    genre: genreRight / n,
    genreNamed: genreSaid ? genreSaidRight / genreSaid : 1,
    energy: acc.energy / n,
    tempo: acc.tempo / n,
    scale: acc.scale / n,
    moodsF1: F(f1.moods),
    wantF1: F(f1.want),
    notF1: F(f1.not),
    flagsF1: F(f1.flags),
    exact: exact / n,
    count: n,
  };
}

export function report(e: Record<string, number>): string {
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  return [
    `  kind of beat (top 1, incl. "none"): ${pct(e.genre!)}`,
    `  kind of beat, where one was named: ${pct(e.genreNamed!)}`,
    `  energy ${pct(e.energy!)}  tempo word ${pct(e.tempo!)}  scale ${pct(e.scale!)}`,
    `  moods F1 ${pct(e.moodsF1!)}  sounds wanted F1 ${pct(e.wantF1!)}  sounds not wanted F1 ${pct(e.notF1!)}  song shape F1 ${pct(e.flagsF1!)}`,
    `  every label right: ${pct(e.exact!)}  (${e.count} requests)`,
  ].join('\n');
}
