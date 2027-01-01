// The Sound Designer's working parts, apart from the screen: reading and
// changing a patch by a parameter's path ("osc.0.level", "filter.cutoff",
// "mod.2.amount"), knob positions and value text in proper units, a fresh
// patch, randomizing by an amount, undo and redo, and turning a sound of the
// library into one to edit (a copy: the library's presets never change).

import { GROUPS, type Group } from '../audio/synth/archetypes';
import { chainFromFx } from '../audio/synth/fxchain';
import { DEFAULT_POINTS } from '../audio/synth/mod';
import { defaultPatch, paramSpec, parsePatch, type ParamSpec } from '../audio/synth/params';
import { adsr, clonePatch, type Grain, type Lfo, type Patch } from '../audio/synth/patch';
import { synthPreset } from '../audio/synth/presets';
import { grainPreset } from '../audio/synth/grainPresets';
import { newPatchId, userPatch, type UserPatch } from '../audio/synth/userPatches';

// ---- Paths ---------------------------------------------------------------------------

/** The SYNTH_PARAMS path of a concrete path: "osc.1.fm.index" → "osc[].fm.index". */
export function specPath(path: string): string {
  return path.replace(/^(osc|lfo)\.\d+\./, '$1[].');
}

export function specOf(path: string): ParamSpec | undefined {
  return paramSpec(specPath(path));
}

type Obj = Record<string, unknown>;

/** The value at `path` in `p` (undefined when missing). */
export function getAt(p: unknown, path: string): unknown {
  let x: unknown = p;
  for (const k of path.split('.')) {
    if (x === null || typeof x !== 'object') return undefined;
    x = (x as Obj)[k];
  }
  return x;
}

/** A copy of `p` with `value` at `path` (objects on the way made as needed). */
export function setAt<T>(p: T, path: string, value: unknown): T {
  const keys = path.split('.');
  const root = clonePatch(p as unknown as Patch) as unknown as Obj;
  let x: Obj = root;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i]!;
    const next = x[k];
    if (next === null || typeof next !== 'object') x[k] = /^\d+$/.test(keys[i + 1]!) ? [] : {};
    x = x[k] as Obj;
  }
  x[keys[keys.length - 1]!] = value;
  return root as unknown as T;
}

/** The value a knob shows at `path` (its default when the patch has none). */
export function valueAt(p: Patch, path: string): number {
  const v = getAt(p, path);
  if (typeof v === 'number') return v;
  const s = specOf(path);
  return typeof s?.default === 'number' ? s.default : 0;
}

// ---- Knob positions and value text -----------------------------------------------------

/** Where `v` sits on a knob of `s` (0-1): log knobs by octaves (or a cube from 0), the rest straight. */
export function toKnob(s: Pick<ParamSpec, 'min' | 'max' | 'log'>, v: number): number {
  const lo = s.min ?? 0;
  const hi = s.max ?? 1;
  if (hi === lo) return 0;
  if (s.log) {
    if (lo > 0) return Math.max(0, Math.min(1, Math.log(Math.max(v, lo) / lo) / Math.log(hi / lo)));
    return Math.max(0, Math.min(1, Math.cbrt(Math.max(0, v - lo) / (hi - lo))));
  }
  return Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
}

/** The value at knob position `k` (0-1). */
export function fromKnob(s: Pick<ParamSpec, 'min' | 'max' | 'log' | 'type'>, k: number): number {
  const lo = s.min ?? 0;
  const hi = s.max ?? 1;
  const x = Math.max(0, Math.min(1, k));
  let v: number;
  if (s.log) v = lo > 0 ? lo * Math.pow(hi / lo, x) : lo + (hi - lo) * x * x * x;
  else v = lo + (hi - lo) * x;
  return s.type === 'int' ? Math.round(v) : v;
}

const trim = (x: number, digits: number) => Number(x.toFixed(digits)).toString();

/** A value as the knob shows it, in its unit (1.2 kHz, 35 ms, +7 st, 45%). */
export function formatValue(unit: string, v: number, path = ''): string {
  if (!Number.isFinite(v)) return '-';
  // Counts: voices (0: as many as needed), unison voices, phaser stages.
  if (path === 'voices') return v === 0 ? 'Any' : `${Math.round(v)}`;
  if (/(unison|stages)$/.test(path)) return `${Math.round(v)}`;
  if (path.endsWith('pan') || path === 'pan') {
    if (Math.abs(v) < 0.005) return 'C';
    return `${Math.round(Math.abs(v) * 100)}${v < 0 ? 'L' : 'R'}`;
  }
  switch (unit) {
    case 'Hz':
      return v >= 1000 ? `${trim(v / 1000, v >= 10000 ? 1 : 2)} kHz` : v >= 10 ? `${Math.round(v)} Hz` : `${trim(v, 2)} Hz`;
    case 's':
      return v < 1 ? `${trim(v * 1000, v < 0.01 ? 1 : 0)} ms` : `${trim(v, 2)} s`;
    case 'ms':
      return v >= 1000 ? `${trim(v / 1000, 2)} s` : `${trim(v, v < 10 ? 1 : 0)} ms`;
    case 'semitones':
      return `${v > 0 ? '+' : ''}${Math.round(v)} st`;
    case 'cents':
      return `${v > 0 ? '+' : ''}${Math.round(v)} ct`;
    case 'octaves':
      return `${v > 0 ? '+' : ''}${trim(v, 1)} oct`;
    case 'dB':
      return `${v > 0 ? '+' : ''}${trim(v, 1)} dB`;
    case 'x':
      return `${trim(v, 2)}x`;
    case 'beats':
      return v === 0 ? 'Free' : `${trim(v, 2)} beats`;
    case '%':
      return `${Math.round(v * 100)}%`;
    default:
      return Math.abs(v) <= 1 ? `${Math.round(v * 100)}%` : trim(v, 2);
  }
}

/** A typed value read in its unit ("2k", "350 ms", "45%", "-12"); undefined when it can't be read. */
export function parseValue(unit: string, text: string): number | undefined {
  const t = text.trim().toLowerCase().replace(',', '.');
  const m = /^([+-]?\d*\.?\d+)\s*(k|khz|hz|ms|s|%|st|ct|db|x|oct)?$/.exec(t);
  if (!m) return undefined;
  let v = Number(m[1]);
  const u = m[2] ?? '';
  if (u === 'k' || u === 'khz') v *= 1000;
  else if (u === 'ms' && unit === 's') v /= 1000;
  else if (u === 's' && unit === 'ms') v *= 1000;
  else if (u === '%' || (u === '' && unit === '%')) v /= 100;
  else if (u === '' && unit === '' && Math.abs(v) > 1 && t.length <= 4 && !t.includes('.')) v /= 100;
  return Number.isFinite(v) ? v : undefined;
}

// ---- A sound to edit -------------------------------------------------------------------

/** What the Sound Designer edits: the sound's name, group and patch, and where it is kept (null: not yet). */
export interface DesignDoc {
  id: string | null;
  name: string;
  group: Group;
  basedOn?: string;
  patch: Patch;
}

export const LFO_COUNT = 3;

/** A patch made ready for editing: three LFOs, envelope 3 and four macros in place (none of which changes the sound). */
export function forEditing(p: Patch): Patch {
  const q = clonePatch(p);
  while (q.lfo.length < LFO_COUNT) q.lfo.push(newLfo());
  q.menv ??= adsr(0.005, 0.5, 0, 0.3);
  const names = ['Macro 1', 'Macro 2', 'Macro 3', 'Macro 4'];
  q.macros = names.map((n, i) => q.macros?.[i] ?? { name: n, value: 0 });
  q.mod ??= [];
  return q;
}

export function newLfo(): Lfo {
  return { target: 'filter', shape: 'sine', rate: 2, depth: 0, delay: 0, route: 'none' };
}

/** The granular engine's settings when it is first turned on: a pad of the library as its sound. */
export function newGrain(source = 'y-cloud-nine-pad@60.64.67'): Grain {
  return {
    source,
    position: 0.3,
    scan: 0.1,
    spray: 0.1,
    size: 120,
    density: 25,
    shape: 'smooth',
    mode: 'key',
    semi: 0,
    pitchSpray: 0,
    snap: 'off',
    spread: 0.6,
    reverse: 0,
    level: 0.8,
  };
}

/** The empty start: one saw, the filter open, a plain envelope. */
export function initPatch(): Patch {
  return forEditing(defaultPatch());
}

/** A copy of library preset or kept sound `id` to edit (undefined for a sound that isn't a synth). */
export function docFrom(id: string): DesignDoc | undefined {
  const u = userPatch(id);
  if (u) return { id: u.id, name: u.name, group: u.group, basedOn: u.basedOn, patch: forEditing(u.patch) };
  const p = synthPreset(id);
  if (p) return { id: null, name: `${p.name} Copy`.slice(0, 40), group: p.group, basedOn: p.id, patch: forEditing(p.patch) };
  const g = grainPreset(id);
  if (g) return { id: null, name: `${g.name} Copy`.slice(0, 40), group: g.group, basedOn: g.id, patch: forEditing(g.patch) };
  return undefined;
}

export function newDoc(): DesignDoc {
  return { id: null, name: 'New Sound', group: 'Synth Lead', patch: initPatch() };
}

/** The kept sound a document saves as (a new id for "Save as" or a sound never kept). */
export function toUserPatch(d: DesignDoc, asNew: boolean, now = Date.now()): UserPatch {
  const id = !asNew && d.id ? d.id : newPatchId();
  const before = d.id ? userPatch(d.id) : undefined;
  const patch = parsePatch(clonePatch(d.patch));
  return {
    id,
    name: d.name.trim().slice(0, 40) || 'My Sound',
    group: GROUPS.includes(d.group) ? d.group : 'Synth Lead',
    patch,
    ...(d.basedOn ? { basedOn: d.basedOn } : {}),
    created: !asNew && before ? before.created : now,
    updated: now,
  };
}

/** The effects the FX rack shows: the chain, or the preset's one-word effect as units (made editable on the first change). */
export function rackUnits(p: Patch) {
  return p.chain ?? chainFromFx(p.fx);
}

// ---- Randomize -------------------------------------------------------------------------

/** Paths randomize moves (the sound's shape, not its level). */
function randomPaths(p: Patch): string[] {
  const out: string[] = [];
  p.osc.forEach((o, i) => {
    out.push(`osc.${i}.cents`, `osc.${i}.detune`, `osc.${i}.level`);
    if (o.table) out.push(`osc.${i}.pos`);
    if (o.warp && o.warp !== 'none') out.push(`osc.${i}.warpAmt`);
    if (o.unison > 1) out.push(`osc.${i}.spread`, `osc.${i}.blend`);
  });
  out.push('filter.cutoff', 'filter.res', 'filter.drive', 'filter.env', 'fenv.a', 'fenv.d', 'fenv.s', 'fenv.r', 'amp.a', 'amp.d', 'amp.s', 'amp.r');
  p.lfo.forEach((_l, i) => out.push(`lfo.${i}.rate`));
  if (p.grain) out.push('grain.position', 'grain.spray', 'grain.size', 'grain.density', 'grain.spread', 'grain.reverse');
  return out;
}

/**
 * `p` with every shaping knob moved a random step toward a random place
 * (`amount` 0-1: 0.1 nudges, 1 anywhere). `random` gives 0..1.
 */
export function randomize(p: Patch, amount: number, random: () => number = Math.random): Patch {
  let q = clonePatch(p);
  const a = Math.max(0, Math.min(1, amount));
  if (a === 0) return q;
  for (const path of randomPaths(p)) {
    const s = specOf(path);
    if (!s || s.type !== 'number') continue;
    const k = toKnob(s, valueAt(q, path));
    const target = random();
    const nk = k + (target - k) * a;
    q = setAt(q, path, fromKnob(s, nk));
  }
  // Now and then a different wave or table (more often with a bigger amount).
  q.osc.forEach((o, i) => {
    if (random() < a * 0.3) {
      const s = specOf(o.table ? `osc.${i}.table` : `osc.${i}.wave`);
      const values = (s?.values ?? []).filter((v) => v !== '' && v !== 'noise');
      if (values.length) q = setAt(q, o.table ? `osc.${i}.table` : `osc.${i}.wave`, values[Math.floor(random() * values.length)]);
    }
  });
  // Keep the sound audible: the filter never closes all the way, the amp always has some sustain or decay.
  if (q.filter.type === 'lp') q.filter.cutoff = Math.max(q.filter.cutoff, 300);
  if (q.amp.s < 0.05 && q.amp.d < 0.08) q.amp.d = 0.2;
  return q;
}

// ---- Undo and redo -----------------------------------------------------------------------

export interface History {
  past: Patch[];
  future: Patch[];
  /** Changes with the same key in a row are one step (a knob being dragged). */
  lastKey: string | null;
}

export const emptyHistory = (): History => ({ past: [], future: [], lastKey: null });

/** Record `before` as a step back, unless it continues the change before it (same key). */
export function record(h: History, before: Patch, key: string | null): History {
  if (key && key === h.lastKey) return { ...h, future: [] };
  return { past: [...h.past.slice(-99), before], future: [], lastKey: key };
}

export function undoStep(h: History, now: Patch): { h: History; patch: Patch } | null {
  const prev = h.past[h.past.length - 1];
  if (!prev) return null;
  return { h: { past: h.past.slice(0, -1), future: [now, ...h.future], lastKey: null }, patch: prev };
}

export function redoStep(h: History, now: Patch): { h: History; patch: Patch } | null {
  const next = h.future[0];
  if (!next) return null;
  return { h: { past: [...h.past, now], future: h.future.slice(1), lastKey: null }, patch: next };
}

export { DEFAULT_POINTS };
