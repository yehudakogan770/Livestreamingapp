// What the word model answers: one block of outputs per question. "Pick one"
// blocks (the kind of beat, energy, tempo, scale) have a "none" choice for
// "the words didn't say"; "any of" blocks (moods, sounds wanted, sounds not
// wanted, song shape) answer yes/no for each.

import { BEAT_PROFILES } from '../../app/beatProfiles';
import { INSTRUMENTS, MOODS, type Mood } from '../../app/describe';

export const FLAGS = ['halfTime', 'bigDrop', 'buildUp', 'noIntro', 'noEnding'] as const;
export type Flag = (typeof FLAGS)[number];
export const TEMPO_WORDS = ['none', 'slow', 'fast'] as const;
export const SCALE_WORDS = ['none', 'minor', 'major'] as const;
/** Energy: none, then 1–5. */
export const ENERGIES = ['none', '1', '2', '3', '4', '5'] as const;

export interface Head {
  name: 'genre' | 'energy' | 'tempo' | 'scale' | 'mood' | 'want' | 'not' | 'flag';
  kind: 'one' | 'any';
  labels: readonly string[];
  /** Where its outputs start. */
  at: number;
}

/** The questions in a fixed order (the trained file keeps the label lists, and the app checks they match). */
export function makeHeads(genres = ['none', ...BEAT_PROFILES.map((p) => p.def.id)], instruments = INSTRUMENTS.map((i) => i.id)): Head[] {
  const list: Omit<Head, 'at'>[] = [
    { name: 'genre', kind: 'one', labels: genres },
    { name: 'energy', kind: 'one', labels: ENERGIES },
    { name: 'tempo', kind: 'one', labels: TEMPO_WORDS },
    { name: 'scale', kind: 'one', labels: SCALE_WORDS },
    { name: 'mood', kind: 'any', labels: MOODS },
    { name: 'want', kind: 'any', labels: instruments },
    { name: 'not', kind: 'any', labels: instruments },
    { name: 'flag', kind: 'any', labels: FLAGS },
  ];
  let at = 0;
  return list.map((h) => {
    const out = { ...h, at };
    at += h.labels.length;
    return out;
  });
}

export const outputsOf = (heads: Head[]) => heads.reduce((n, h) => n + h.labels.length, 0);

/** What a request means, as labels (training targets, and the model's answer). */
export interface Labels {
  genre?: string;
  energy?: number;
  tempo?: 'slow' | 'fast';
  scale?: 'minor' | 'major';
  moods?: Mood[];
  want?: string[];
  not?: string[];
  flags?: Flag[];
}

/** The training target for `l`: an index per "pick one" block and 0/1 per "any of" output. */
export function target(heads: Head[], l: Labels): { one: number[]; any: Float32Array } {
  const any = new Float32Array(outputsOf(heads));
  const one: number[] = [];
  for (const h of heads) {
    if (h.kind === 'one') {
      const v = h.name === 'genre' ? l.genre : h.name === 'energy' ? (l.energy ? String(l.energy) : undefined) : h.name === 'tempo' ? l.tempo : l.scale;
      const i = v === undefined ? 0 : h.labels.indexOf(v);
      if (i < 0) throw new Error(`unknown ${h.name} label ${v}`);
      one.push(h.at + i);
    } else {
      const on = h.name === 'mood' ? l.moods : h.name === 'want' ? l.want : h.name === 'not' ? l.not : l.flags;
      for (const v of on ?? []) {
        const i = h.labels.indexOf(v);
        if (i < 0) throw new Error(`unknown ${h.name} label ${v}`);
        any[h.at + i] = 1;
      }
    }
  }
  return { one, any };
}

/** The probabilities of each label, for one request. */
export interface Reading {
  labels: Labels;
  /** How sure, 0–1, of each label read (keys like "genre", "mood:dark", "want:808"). */
  sure: Record<string, number>;
}

/** The labels the model is sure enough of (`at` for "any of" blocks; "pick one" blocks take their likeliest). */
export function readLabels(heads: Head[], p: Float32Array, at = 0.5): Reading {
  const labels: Labels = {};
  const sure: Record<string, number> = {};
  for (const h of heads) {
    const n = h.labels.length;
    if (h.kind === 'one') {
      let best = 0;
      for (let i = 1; i < n; i++) if (p[h.at + i]! > p[h.at + best]!) best = i;
      if (best === 0) continue;
      const v = h.labels[best]!;
      sure[h.name] = p[h.at + best]!;
      if (h.name === 'genre') labels.genre = v;
      else if (h.name === 'energy') labels.energy = Number(v);
      else if (h.name === 'tempo') labels.tempo = v as 'slow' | 'fast';
      else labels.scale = v as 'minor' | 'major';
    } else {
      const on: string[] = [];
      for (let i = 0; i < n; i++)
        if (p[h.at + i]! >= at) {
          on.push(h.labels[i]!);
          sure[`${h.name}:${h.labels[i]}`] = p[h.at + i]!;
        }
      if (!on.length) continue;
      if (h.name === 'mood') labels.moods = on as Mood[];
      else if (h.name === 'want') labels.want = on;
      else if (h.name === 'not') labels.not = on;
      else labels.flags = on as Flag[];
    }
  }
  return { labels, sure };
}
