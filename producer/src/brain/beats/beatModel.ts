// Lumora's own beat model: how likely a drum hit is on each sixteenth, given
// where it is in the bar, the hits just before it and whether the kick plays
// there. It counts what it has heard (an n-gram model with back-off). It
// starts from the app's own kinds of beat (the starter styles and the
// Describe a beat profiles) and learns the person's own beats from their
// saved styles, all on the device.

import { PPQ, type Note, type Section, type Style, type Track } from '../../model';

export const ROLES = ['kick', 'snare', 'clap', 'hat', 'open', 'cym', 'tom', 'perc'] as const;
export type Role = (typeof ROLES)[number];

/** A drum's role from its General MIDI key. */
export function roleOf(pitch: number): Role {
  if (pitch === 35 || pitch === 36) return 'kick';
  if (pitch === 38 || pitch === 40) return 'snare';
  if (pitch === 39) return 'clap';
  if (pitch === 42 || pitch === 44) return 'hat';
  if (pitch === 46) return 'open';
  if ([49, 51, 52, 53, 55, 57, 59].includes(pitch)) return 'cym';
  if ([41, 43, 45, 47, 48, 50].includes(pitch)) return 'tom';
  return 'perc';
}

/** How hard: 0 none, 1 soft, 2 medium, 3 hard. */
export type Hit = 0 | 1 | 2 | 3;
export const hitOf = (velocity: number): Hit => (velocity < 64 ? 1 : velocity < 100 ? 2 : 3);

export const isDrumTrack = (t: Track) => t.part === 'rhythm1' || t.part === 'rhythm2';

/** Sixteenths in a bar of the style's time. */
export const stepsPerBar = (s: Pick<Style, 'beatsPerBar' | 'beatUnit'>) => Math.round((s.beatsPerBar * 16) / s.beatUnit);
export const STEP = PPQ / 4;

/** A drum part's hits on the grid: [role][bar * steps + step]; notes off the grid (triplets, swing) are left in `off`. */
export interface DrumGrid {
  steps: number;
  bars: number;
  hits: Record<Role, Hit[]>;
  /** The key each role plays (its most used), and its usual length. */
  pitch: Partial<Record<Role, number>>;
  length: Partial<Record<Role, number>>;
  /** Velocity used for each strength of each role (its middle). */
  vel: Partial<Record<Role, [number, number, number]>>;
  /** Notes on the grid by role and position (the first of each), to keep what isn't changed. */
  notes: Map<string, Note>;
  off: Note[];
}

export function gridOf(notes: readonly Note[], bars: number, steps: number): DrumGrid {
  const total = bars * steps;
  const hits = Object.fromEntries(ROLES.map((r) => [r, new Array<Hit>(total).fill(0)])) as Record<Role, Hit[]>;
  const g: DrumGrid = { steps, bars, hits, pitch: {}, length: {}, vel: {}, notes: new Map(), off: [] };
  const pitches = new Map<Role, Map<number, number>>();
  const vels = new Map<Role, number[][]>();
  const lens = new Map<Role, number[]>();
  for (const n of notes) {
    const at = Math.round(n.start / STEP);
    if (Math.abs(n.start - at * STEP) > STEP / 4 || at >= total || at < 0) {
      g.off.push(n);
      continue;
    }
    const r = roleOf(n.pitch);
    const key = `${r}:${at}`;
    if (g.notes.has(key)) {
      // Two drums of one role on one step (a layered clap): the second stays as it is.
      g.off.push(n);
      continue;
    }
    g.notes.set(key, n);
    const h = hitOf(n.velocity);
    hits[r][at] = Math.max(hits[r][at]!, h) as Hit;
    const pm = pitches.get(r) ?? new Map<number, number>();
    pm.set(n.pitch, (pm.get(n.pitch) ?? 0) + 1);
    pitches.set(r, pm);
    const v = vels.get(r) ?? [[], [], []];
    v[h - 1]!.push(n.velocity);
    vels.set(r, v);
    lens.set(r, [...(lens.get(r) ?? []), n.length]);
  }
  const mid = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  for (const [r, pm] of pitches) g.pitch[r] = [...pm].sort((a, b) => b[1] - a[1])[0]![0];
  for (const [r, v] of vels) g.vel[r] = [mid(v[0]!) ?? 52, mid(v[1]!) ?? 84, mid(v[2]!) ?? 112];
  for (const [r, l] of lens) g.length[r] = mid(l) ?? STEP;
  return g;
}

// ---- Counting -------------------------------------------------------------------------

/** Counts of hit strengths (0–3) seen in each context. */
type Table = Map<string, Float64Array>;

export interface BeatModel {
  tables: Table[];
}

const ctxKeys = (role: Role, steps: number, step: number, p1: Hit, p2: Hit, kick: boolean): string[] => [
  `${role}`,
  `${role}|${steps}|${step}`,
  `${role}|${steps}|${step}|${p1}|${kick ? 1 : 0}`,
  `${role}|${steps}|${step}|${p1}|${p2}|${kick ? 1 : 0}`,
];

export function emptyModel(): BeatModel {
  return { tables: [new Map(), new Map(), new Map(), new Map()] };
}

/** The context of position `i` of a role's hits (within its bar). */
function contextOf(g: DrumGrid, role: Role, hits: Hit[], i: number): string[] {
  const step = i % g.steps;
  const p1 = (step > 0 ? hits[i - 1] : 0) ?? 0;
  const p2 = (step > 1 ? hits[i - 2] : 0) ?? 0;
  const kick = role !== 'kick' && (g.hits.kick[i] ?? 0) > 0;
  return ctxKeys(role, g.steps, step, p1, p2, kick);
}

/** Learn the drum parts of a section. */
export function learnSection(m: BeatModel, sec: Section, tracks: readonly Track[], steps: number, weight = 1): void {
  for (const t of tracks) {
    if (!isDrumTrack(t)) continue;
    const notes = sec.notes[t.id];
    if (!notes?.length) continue;
    const g = gridOf(notes, sec.bars, steps);
    for (const role of ROLES) {
      const hits = g.hits[role];
      if (!hits.some(Boolean)) continue;
      for (let i = 0; i < hits.length; i++) {
        const keys = contextOf(g, role, hits, i);
        keys.forEach((k, level) => {
          const tab = m.tables[level]!;
          const c = tab.get(k) ?? new Float64Array(4);
          c[hits[i]!]! += weight;
          tab.set(k, c);
        });
      }
    }
  }
}

export function learnStyle(m: BeatModel, s: Style, weight = 1): void {
  const steps = stepsPerBar(s);
  for (const sec of Object.values(s.sections)) if (sec) learnSection(m, sec, s.tracks, steps, weight);
}

/** How likely each strength is (0–3) in a context: each more exact context counted over the one before it. */
export function chances(models: readonly { m: BeatModel; w: number }[], keys: string[]): Float64Array {
  let p = new Float64Array([0.85, 0.05, 0.05, 0.05]);
  keys.forEach((k, level) => {
    const c = new Float64Array(4);
    let n = 0;
    for (const { m, w } of models) {
      const got = m.tables[level]!.get(k);
      if (!got) continue;
      for (let i = 0; i < 4; i++) c[i]! += got[i]! * w;
    }
    for (let i = 0; i < 4; i++) n += c[i]!;
    if (!n) return;
    const k2 = 2;
    p = p.map((v, i) => (c[i]! + k2 * v) / (n + k2));
  });
  return p;
}

export const chancesAt = (models: readonly { m: BeatModel; w: number }[], g: DrumGrid, role: Role, hits: Hit[], i: number) =>
  chances(models, contextOf(g, role, hits, i));
