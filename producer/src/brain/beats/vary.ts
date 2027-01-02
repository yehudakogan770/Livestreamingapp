// Changing a section's drums with the beat model (beatModel.ts): another
// take on the same beat, fewer or more hits, hitting harder, or written the
// way the person's own saved beats are. Notes off the grid (triplets, swing)
// and drums that aren't changed stay exactly as they were.

import { newId, type Note, type SectionId, type Style } from '../../model';
import {
  chancesAt,
  emptyModel,
  gridOf,
  isDrumTrack,
  learnStyle,
  ROLES,
  STEP,
  stepsPerBar,
  type BeatModel,
  type DrumGrid,
  type Hit,
  type Role,
} from './beatModel';

export type Vary = 'more' | 'less' | 'busier' | 'harder' | 'mine';

export const VARY: readonly { id: Vary; name: string; about: string }[] = [
  { id: 'more', name: 'More like this', about: 'Another take on the same beat' },
  { id: 'less', name: 'Less busy', about: 'Takes out the hits that matter least' },
  { id: 'busier', name: 'Busier', about: 'Adds hits where this kind of beat has them' },
  { id: 'harder', name: 'Hit harder', about: 'Plays every hit harder, the beats hardest' },
  { id: 'mine', name: 'Sound like my beats', about: 'Writes the drums the way your saved beats are' },
];

export interface Models {
  base: BeatModel;
  /** Learned from the person's saved styles (null: none yet). */
  mine: BeatModel | null;
}

/** How much a role's hits matter to the groove (less busy keeps these longest). */
const WEIGHT: Record<Role, number> = { kick: 2.2, snare: 2.6, clap: 2.4, hat: 0.7, open: 1, cym: 1.4, tom: 0.9, perc: 0.6 };
/** Where hits are added first (busier). */
const ADD: Record<Role, number> = { kick: 0.9, snare: 0.5, clap: 0.5, hat: 1.4, open: 0.7, cym: 0.2, tom: 0.4, perc: 1.2 };

type Rnd = () => number;
function rng(seed: number): Rnd {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}
function draw(r: Rnd, p: Float64Array): Hit {
  let x = r() * p.reduce((a, b) => a + b, 0);
  for (let i = 0; i < 4; i++) if ((x -= p[i]!) <= 0) return i as Hit;
  return 0;
}

/** Notes from a grid: hits kept where nothing changed, new notes where it did. */
function notesOf(g: DrumGrid, before: DrumGrid): Note[] {
  const out: Note[] = [...g.off];
  for (const role of ROLES) {
    const pitch = g.pitch[role];
    g.hits[role].forEach((h, i) => {
      if (!h) return;
      const old = before.notes.get(`${role}:${i}`);
      if (old && before.hits[role][i] === h) return void out.push(old);
      const vel = g.vel[role]?.[h - 1] ?? [52, 84, 112][h - 1]!;
      if (old) return void out.push({ ...old, velocity: vel });
      if (pitch === undefined) return;
      out.push({ id: newId('n'), pitch, start: i * STEP, length: g.length[role] ?? STEP, velocity: vel });
    });
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

const copyGrid = (g: DrumGrid): DrumGrid => ({ ...g, hits: Object.fromEntries(ROLES.map((r) => [r, [...g.hits[r]]])) as Record<Role, Hit[]> });
const count = (g: DrumGrid) => ROLES.reduce((n, r) => n + g.hits[r].filter(Boolean).length, 0);
const played = (g: DrumGrid) => ROLES.filter((r) => g.hits[r].some(Boolean) && g.pitch[r] !== undefined);

/** Another take: about a quarter of the steps drawn again from the model, the ones it is sure of kept. */
function more(g: DrumGrid, models: { m: BeatModel; w: number }[], r: Rnd): DrumGrid {
  for (let tries = 0; tries < 6; tries++) {
    const out = copyGrid(g);
    const rate = 0.2 + tries * 0.08;
    // The kick first: the others look at it.
    for (const role of played(g)) {
      const hits = out.hits[role];
      for (let i = 0; i < hits.length; i++) {
        if (r() > rate) continue;
        const p = chancesAt(models, out, role, hits, i);
        if (hits[i] && p[0]! < 0.1) continue;
        hits[i] = draw(r, p);
      }
    }
    if (ROLES.some((role) => out.hits[role].some((h, i) => h !== g.hits[role][i]))) return out;
  }
  return g;
}

function less(g: DrumGrid, models: { m: BeatModel; w: number }[]): DrumGrid {
  const out = copyGrid(g);
  const cands: { role: Role; i: number; score: number }[] = [];
  for (const role of played(g)) {
    const hits = g.hits[role];
    hits.forEach((h, i) => {
      if (!h) return;
      const p = chancesAt(models, g, role, hits, i);
      const on = 1 - p[0]!;
      if (on > 0.85 && (role === 'kick' || role === 'snare' || role === 'clap')) return;
      cands.push({ role, i, score: on * WEIGHT[role] * (0.6 + h * 0.2) });
    });
  }
  cands.sort((a, b) => a.score - b.score);
  const remove = Math.max(1, Math.round(count(g) * 0.3));
  let removed = 0;
  for (const c of cands) {
    if (removed >= remove) break;
    const left = out.hits[c.role].filter(Boolean).length;
    if (left <= g.bars) continue;
    out.hits[c.role][c.i] = 0;
    removed++;
  }
  return out;
}

function busier(g: DrumGrid, models: { m: BeatModel; w: number }[], r: Rnd): DrumGrid {
  const out = copyGrid(g);
  const cands: { role: Role; i: number; score: number; p: Float64Array }[] = [];
  for (const role of played(g)) {
    const hits = g.hits[role];
    hits.forEach((h, i) => {
      if (h) return;
      const p = chancesAt(models, g, role, hits, i);
      cands.push({ role, i, score: (1 - p[0]!) * ADD[role] * (0.75 + r() * 0.5), p });
    });
  }
  cands.sort((a, b) => b.score - a.score);
  const add = Math.max(2, Math.round(count(g) * 0.3));
  for (const c of cands.slice(0, add)) {
    const on = new Float64Array([0, c.p[1]! + 0.05, c.p[2]!, c.p[3]! * 0.6]);
    out.hits[c.role][c.i] = draw(r, on);
  }
  return out;
}

/** The way the saved beats are: each bar of each drum written again, about as busy as it was. */
function mine(g: DrumGrid, models: { m: BeatModel; w: number }[], r: Rnd): DrumGrid {
  const out = copyGrid(g);
  for (const role of played(g)) {
    const hits = out.hits[role];
    for (let bar = 0; bar < g.bars; bar++) {
      const from = bar * g.steps;
      const want = g.hits[role].slice(from, from + g.steps).filter(Boolean).length;
      let best: Hit[] | null = null;
      let bestScore = Infinity;
      for (let t = 0; t < 12; t++) {
        let unlikely = 0;
        for (let s = 0; s < g.steps; s++) {
          const p = chancesAt(models, out, role, hits, from + s);
          hits[from + s] = draw(r, p);
          unlikely -= Math.log(p[hits[from + s]!]! + 1e-9);
        }
        const got = hits.slice(from, from + g.steps);
        // The likeliest of a dozen tries, nudged toward as many hits as the bar had.
        const score = unlikely + 0.3 * Math.abs(got.filter(Boolean).length - want);
        if (score < bestScore) {
          bestScore = score;
          best = got;
        }
      }
      best!.forEach((h, s) => (hits[from + s] = h));
    }
  }
  return out;
}

function harder(g: DrumGrid): Note[] {
  const out: Note[] = [...g.off.map((n) => ({ ...n, velocity: Math.min(127, n.velocity + 10) }))];
  for (const [key, n] of g.notes) {
    const [role, at] = key.split(':') as [Role, string];
    const step = Number(at) % g.steps;
    const main = role === 'kick' || role === 'snare' || role === 'clap';
    const onBeat = step % 4 === 0;
    out.push({ ...n, velocity: Math.min(127, n.velocity + (main ? 14 : 8) + (onBeat ? 6 : 0)) });
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** Whether the section has drums to change. */
export function hasDrums(style: Style, section: SectionId): boolean {
  const sec = style.sections[section];
  return !!sec && style.tracks.some((t) => isDrumTrack(t) && (sec.notes[t.id]?.length ?? 0) > 0);
}

/** The style with `section`'s drums changed. */
export function varyDrums(style: Style, section: SectionId, how: Vary, models: Models, seed = Math.floor(Math.random() * 1e9)): Style {
  const sec = style.sections[section];
  if (!sec) return style;
  const r = rng(seed);
  const steps = stepsPerBar(style);
  // This style's own beats count too: another take sounds like this song.
  const here = emptyModel();
  learnStyle(here, style, 1);
  const use =
    how === 'mine' && models.mine
      ? [
          { m: models.mine, w: 1 },
          { m: models.base, w: 0.02 },
        ]
      : [{ m: models.base, w: 1 }, { m: here, w: 4 }, ...(models.mine ? [{ m: models.mine, w: 2 }] : [])];
  const notes = { ...sec.notes };
  for (const t of style.tracks) {
    if (!isDrumTrack(t) || !sec.notes[t.id]?.length) continue;
    const g = gridOf(sec.notes[t.id]!, sec.bars, steps);
    notes[t.id] =
      how === 'harder'
        ? harder(g)
        : notesOf(how === 'more' ? more(g, use, r) : how === 'less' ? less(g, use) : how === 'busier' ? busier(g, use, r) : mine(g, use, r), g);
  }
  return { ...style, sections: { ...style.sections, [section]: { ...sec, notes } } };
}

/** Whether two versions of a style have the same drums in a section (the notes' ids aside). */
export function sameDrums(a: Style, b: Style, section: SectionId): boolean {
  const key = (s: Style) =>
    s.tracks
      .filter(isDrumTrack)
      .map((t) =>
        (s.sections[section]?.notes[t.id] ?? [])
          .map((n) => `${n.pitch}:${n.start}:${n.length}:${n.velocity}`)
          .sort()
          .join(','),
      )
      .join('|');
  return key(a) === key(b);
}
