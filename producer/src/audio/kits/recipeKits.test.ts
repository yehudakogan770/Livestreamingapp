// The recipe kit library: 200 kits in the Yamaha format, the kit file, the renderer (against the Python
// reference), velocity and the checks made on the real sources (producer/tools/make-recipe-kits.py).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeContext, asContext } from '../fakeAudio';
import { renderRecipe, trimStart, type PoolSource, type Recipe } from './recipeDsp';
import { RECIPE_KIT_CATEGORIES, RECIPE_KIT_LIST, RECIPE_KITS_VERSION } from './recipeKits.gen';
import { RECIPE_KIT_SOUNDS, isRecipeKit, loadRecipeKit, recipeKitAltGroup, recipeKitComplete, recipeKitCategory, recipeKitZones, setRecipeKitSource, type RecipeKitFile } from './recipeKits';
import { YAMAHA_ALT_GROUPS, YAMAHA_KEYS, YAMAHA_KEY_OFF, yamahaKeyCategory, yamahaKeyName } from './yamahaMap';

const DIR = join(__dirname, '../../../../docs/producer-samples');
const HQ = join(__dirname, '../../../tools/out/hq');
const file = JSON.parse(readFileSync(join(DIR, 'recipe-kits.json'), 'utf8')) as RecipeKitFile;
const parity = JSON.parse(readFileSync(join(__dirname, 'recipeParity.gen.json'), 'utf8')) as {
  sources: PoolSource[];
  files: Record<string, [number, number]>;
  cases: { recipe: Recipe; v: number; rr: number; length: number; every: number; samples: number[] }[];
};
const checks = JSON.parse(readFileSync(join(__dirname, 'recipeChecks.gen.json'), 'utf8')) as Record<string, number | string | string[]>;

/** The preset kits of a Yamaha keyboard (bank MSB 127, LSB 0), 0-based programs. */
const PRESETS = new Set([0, 8, 16, 24, 25, 27, 32, 40, 48]);

/** The deterministic test sources of recipeParity.gen.json (make-recipe-kits.py makes the same). */
function testSource(i: number, n: number): Float32Array {
  const x = new Float32Array(n);
  let state = ((i + 1) * 2654435761) % 4294967296;
  for (let k = 0; k < n; k++) {
    state = (1664525 * state + 1013904223) % 4294967296;
    const noise = (state / 4294967296) * 2 - 1;
    const t = k / 44100;
    x[k] = 0.8 * (Math.sin(2 * Math.PI * (60 + 40 * i) * t) * Math.exp(-t / (0.05 + 0.03 * i)) + 0.4 * noise * Math.exp(-t / 0.02));
  }
  return trimStart(x);
}

function corr(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += a[i]! * b[i]!;
    aa += a[i]! * a[i]!;
    bb += b[i]! * b[i]!;
  }
  return ab / Math.sqrt(aa * bb + 1e-30);
}

function peak(x: Float32Array): number {
  let p = 0;
  for (const s of x) p = Math.max(p, Math.abs(s));
  return p;
}

/** A WAV file (PCM 16/24 bit or float 32, any channels) as mono samples. */
function readWav(path: string): Float32Array {
  const b = readFileSync(path);
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let pos = 12;
  let ch = 1;
  let bits = 16;
  let fmt = 1;
  while (pos + 8 <= b.length) {
    const id = b.toString('latin1', pos, pos + 4);
    const size = view.getUint32(pos + 4, true);
    if (id === 'fmt ') {
      fmt = view.getUint16(pos + 8, true);
      ch = view.getUint16(pos + 10, true);
      bits = view.getUint16(pos + 22, true);
    } else if (id === 'data') {
      const bytes = bits / 8;
      const n = Math.floor(size / (bytes * ch));
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let c = 0; c < ch; c++) {
          const o = pos + 8 + (i * ch + c) * bytes;
          if (fmt === 3) s += view.getFloat32(o, true);
          else if (bits === 16) s += view.getInt16(o, true) / 32768;
          else s += ((view.getUint8(o) | (view.getUint8(o + 1) << 8) | (view.getInt8(o + 2) << 16)) as number) / 8388608;
        }
        out[i] = s / ch;
      }
      return out;
    }
    pos += 8 + size + (size % 2);
  }
  throw new Error(`no data in ${path}`);
}

/** Lossless masters of the kit files (producer/tools/out, made by the pack scripts; not in the repository). */
const masters = new Map<string, string>();
for (const name of ['manifest.json', 'pro-manifest.json', 'edm-kits-manifest.json', 'var-manifest.json']) {
  const p = join(DIR, name);
  if (!existsSync(p)) continue;
  const m = JSON.parse(readFileSync(p, 'utf8')) as { sounds: { zones: { layers: { file: string; master?: string }[] }[] }[] };
  for (const s of m.sounds) for (const z of s.zones) for (const l of z.layers) if (l.master) masters.set(l.file, join(HQ, l.master));
}
function masterOf(f: string): string {
  return f.startsWith('kit-pool/') ? join(HQ, 'kit-pool', f.slice('kit-pool/'.length).replace(/\.mp3$/, '.wav')) : (masters.get(f) ?? '');
}
const HAVE_MASTERS = existsSync(join(HQ, 'kit-pool'));
const loadedMasters = new Map<string, Float32Array>();
function loadMaster(f: string): Float32Array {
  let x = loadedMasters.get(f);
  if (!x) {
    x = trimStart(readWav(masterOf(f)));
    loadedMasters.set(f, x);
  }
  return x;
}

/** Brightness: the RMS frequency of the first 200 ms (Hz; the change between samples against the samples). */
function brightness(y: Float32Array): number {
  const m = Math.min(y.length, Math.round(0.2 * 44100));
  let d = 0;
  let e = 0;
  for (let i = 1; i < m; i++) {
    d += (y[i]! - y[i - 1]!) ** 2;
    e += y[i]! ** 2;
  }
  return (Math.sqrt(d / (e + 1e-30)) * 44100) / (2 * Math.PI);
}

describe('recipe kit library', () => {
  it('has 200 kits with their own ids and names, in categories, over 100 of them EDM', () => {
    expect(RECIPE_KIT_LIST.length).toBe(200);
    expect(new Set(RECIPE_KIT_LIST.map((k) => k[0])).size).toBe(200);
    expect(new Set(RECIPE_KIT_LIST.map((k) => k[1].toLowerCase())).size).toBe(200);
    const cats = new Set(RECIPE_KIT_CATEGORIES.map(([c]) => c));
    for (const [id, name, cat, , tags] of RECIPE_KIT_LIST) {
      expect(id).toMatch(/^s-[a-z0-9-]+$/);
      expect(name).not.toMatch(/\b(Roland|Yamaha|Linn|Ableton|Native|Akai)\b/);
      expect(cats.has(cat), cat).toBe(true);
      expect(recipeKitCategory(id)).toBe(cat);
      expect(isRecipeKit(id)).toBe(true);
      expect(tags.length).toBeGreaterThan(0);
    }
    const edm = RECIPE_KIT_LIST.filter((k) => k[4].includes('edm')).length;
    expect(edm).toBeGreaterThanOrEqual(100);
    for (const [cat] of RECIPE_KIT_CATEGORIES) expect(RECIPE_KIT_LIST.some((k) => k[2] === cat), cat).toBe(true);
  });

  it('keeps the ids of the kits styles were saved with', () => {
    for (const id of ['s-kit-standard', 's-kit-room', 's-kit-power', 's-kit-electronic', 's-kit-edm', 's-kit-trap', 's-kit-808', 's-kit-jazz', 's-kit-brush', 's-kit-orchestra', 's-pro-kit', 's-pro-kit-brush', 's-pro-kit-darbuka', 's-var-kit-pop', 's-var-kit-ballad', 's-var-kit-latin', 's-var-kit-party', 's-kit-bigroom', 's-kit-techno', 's-kit-analog-909'])
      expect(isRecipeKit(id), id).toBe(true);
  });

  it('selects the nearest preset kit on the keyboard (bank MSB 127, LSB 0)', () => {
    expect(RECIPE_KIT_SOUNDS.length).toBe(200);
    for (const s of RECIPE_KIT_SOUNDS) {
      expect(s.drums).toBe(true);
      expect(s.match.msb).toBe(127);
      expect(s.match.lsb).toBe(0);
      expect(PRESETS.has(s.match.program), `${s.id} ${s.match.program}`).toBe(true);
    }
    const prog = (cat: string) => RECIPE_KIT_LIST.find((k) => k[2] === cat)![3];
    expect(prog('Standard')).toBe(0);
    expect(prog('Room')).toBe(8);
    expect(prog('Rock')).toBe(16);
    expect(prog('Jazz')).toBe(32);
    expect(prog('Brush')).toBe(40);
    expect(prog('Orchestral')).toBe(48);
    expect(prog('Analog 808')).toBe(25);
  });

  it('has the Yamaha key layout: names, alternate groups and Key Off', () => {
    expect(YAMAHA_KEYS.filter((k) => k >= 13 && k <= 91).length).toBe(79);
    for (const k of YAMAHA_KEYS) expect(yamahaKeyName(k)).not.toMatch(/^Key /);
    expect(yamahaKeyName(13)).toMatch(/surdo/i);
    expect(yamahaKeyName(84)).toMatch(/bell tree/i);
    expect(yamahaKeyCategory(24)).toBe('Kick');
    expect(yamahaKeyCategory(18)).toBe('Snare');
    // Hi-hats, whistles, guiros, cuicas, triangles, surdos: each group chokes itself
    const groups = (keys: number[]) => new Set(keys.map((k) => YAMAHA_ALT_GROUPS[k]));
    for (const g of [[42, 44, 46], [71, 72], [73, 74], [78, 79], [80, 81], [29, 30], [13, 14]]) {
      expect(groups(g).size, String(g)).toBe(1);
      expect(recipeKitAltGroup(g[0]!)).toBeDefined();
    }
    expect(groups([42, 71, 73, 78, 80, 29, 13]).size).toBe(7);
    expect(recipeKitAltGroup(36)).toBeUndefined();
    for (const k of [72, 74, 78, 79]) expect(YAMAHA_KEY_OFF.has(k)).toBe(true);
  });

  it('has a sound on every key of every kit, from sources and files that exist', () => {
    expect(file.format).toBe(1);
    expect(file.sampleRate).toBe(44100);
    expect(file.version).toBe(RECIPE_KITS_VERSION);
    expect(Object.keys(file.kits).sort()).toEqual(RECIPE_KIT_LIST.map((k) => k[0]).sort());
    for (const [id, keys] of Object.entries(file.kits))
      for (const k of YAMAHA_KEYS) {
        const r = file.recipes[keys[String(k)] ?? -1];
        expect(r, `${id} key ${k}`).toBeDefined();
        expect(r!.l.length).toBeGreaterThan(0);
        expect(r!.l.length).toBeLessThanOrEqual(3);
        for (const [s] of r!.l) expect(file.sources[s], `${id} ${k}`).toBeDefined();
      }
    const files = new Set(file.sources.flatMap((s) => s.layers.flatMap((l) => l.f)));
    for (const f of files) expect(existsSync(join(DIR, f)), f).toBe(true);
  });

  it('keeps the kit pool small', () => {
    const pool = new Set(file.sources.flatMap((s) => s.layers.flatMap((l) => l.f)).filter((f) => f.startsWith('kit-pool/')));
    let bytes = 0;
    for (const f of pool) bytes += readFileSync(join(DIR, f)).length;
    expect(bytes).toBeLessThan(40e6);
  });

  it('never gives two kits the same kick and snare', () => {
    const pairs = new Set(Object.values(file.kits).map((k) => `${JSON.stringify(file.recipes[k['36']!])}|${JSON.stringify(file.recipes[k['38']!])}`));
    expect(pairs.size).toBe(200);
  });

  it('renders as the Python reference does', () => {
    const load = (f: string) => {
      const [i, n] = parity.files[f]!;
      return testSource(i, n);
    };
    expect(parity.cases.length).toBeGreaterThanOrEqual(9);
    for (const c of parity.cases) {
      const y = renderRecipe(c.recipe, c.v, c.rr, parity.sources, load);
      expect(Math.abs(y.length - c.length)).toBeLessThanOrEqual(1);
      const mine = c.samples.map((_, i) => y[i * c.every] ?? 0);
      expect(corr(mine, c.samples)).toBeGreaterThan(0.999);
      let err = 0;
      for (let i = 0; i < mine.length; i++) err = Math.max(err, Math.abs(mine[i]! - c.samples[i]!));
      expect(err).toBeLessThan(2e-3);
    }
  });

  it('renders every recipe without NaN or silence (test sources)', () => {
    const sources = file.sources.map((s, i) => ({ layers: s.layers.map((l, j) => ({ ...l, f: l.f.map((_, r) => `test/${(i + j + r) % 3}-${j % 3}`) })) }));
    const load = (f: string) => {
      const [i, n] = parity.files[f]!;
      return testSource(i, n);
    };
    // Every recipe, at a soft or a hard velocity in turn (both on the real sources: make-recipe-kits.py)
    file.recipes.forEach((r, i) => {
      for (const v of [i % 2 ? 0.16 : 1]) {
        const y = renderRecipe({ ...r, n: Math.min(r.n, 0.25) }, v, i % 3, sources, load);
        let ok = true;
        for (const s of y) if (!Number.isFinite(s)) ok = false;
        expect(ok).toBe(true);
        expect(peak(y)).toBeGreaterThan(1e-4);
      }
    });
  }, 120_000);

  it('passed the checks on the real sources (make-recipe-kits.py)', () => {
    expect(checks.version).toBe(RECIPE_KITS_VERSION);
    expect(checks.kits).toBe(200);
    // No clipping (peak under -0.5 dBFS), DC, clicks, silence or NaN at any velocity zone or round robin
    expect(checks.problems).toBe(0);
    // Every two kits sound different: the RMS distance of their kick, snare, clap and hi-hat fingerprints (24 bands,
    // decay and attack of each, z-scored over the library) is over 0.25 for every pair (the same kit: 0; a typical
    // kit to its nearest neighbor: about 0.65)
    expect(checks.minDistance as number).toBeGreaterThan(0.25);
    expect(checks.uniqueKickSnarePairs).toBe(200);
    // Brightness rises with velocity (20, 50, 80, 110, 127) on every key. Attack (every key that has one: not the
    // metronome's tones, whistles, snare roll, effects or swells) rises on nearly every key, and on the rest stays
    // within 2% where a recording's soft hit is already sharp (a shaker, some claps)
    expect(checks.brightnessRises).toBe(checks.velocityKeys);
    expect(checks.attackRises as number).toBeGreaterThanOrEqual(0.985 * (checks.attackKeys as number));
    expect(checks.attackWithin2pct as number).toBeGreaterThanOrEqual(0.995 * (checks.attackKeys as number));
    // Two hits at the same velocity differ
    expect(checks.roundRobinDifferenceMin as number).toBeGreaterThan(0.02);
  });

  it('renders every key of a kit into velocity zones (test sources)', async () => {
    const sources = file.sources.map((s, i) => ({ layers: s.layers.map((l, j) => ({ ...l, f: l.f.map((_, r) => `test/${(i + j + r) % 3}-${j % 3}`) })) }));
    setRecipeKitSource({
      kits: async () => ({ ...file, sources, recipes: file.recipes.map((r) => ({ ...r, n: Math.min(r.n, 0.3) })) }),
      file: async (path) => {
        const [i, n] = parity.files[path]!;
        return testSource(i, n);
      },
    });
    const ctx = asContext(new FakeContext());
    await loadRecipeKit('s-kit-deep-house', ctx);
    await recipeKitComplete('s-kit-deep-house');
    for (const k of YAMAHA_KEYS) {
      const z = recipeKitZones('s-kit-deep-house', k);
      expect(z, `key ${k}`).toBeDefined();
      expect(z!.length).toBe([25, 84, 85, 86, 87, 88, 89, 90, 91, 93, 94, 95, 96, 97, 98, 99, 100].includes(k) ? 1 : [24, 35, 36, 17, 18, 37, 38, 40, 39, 42, 44, 46].includes(k) ? 5 : 3);
    }
    expect(recipeKitZones('s-kit-deep-house', 38)![0]!.rr.length).toBe(2);
    setRecipeKitSource(null);
  });
});

describe.skipIf(!HAVE_MASTERS)('recipe kits on the real sources', () => {
  // Ten kits across the library (the lossless masters are on the machine that made the packs).
  const picks = RECIPE_KIT_LIST.filter((_, i) => i % 20 === 7).map((k) => k[0]);

  it('renders every key of ten kits under 0 dBFS, with sound, at soft and hard velocities', () => {
    for (const id of picks) {
      const keys = file.kits[id]!;
      for (const k of YAMAHA_KEYS) {
        const r = file.recipes[keys[String(k)]!]!;
        for (const v of [0.16, 0.65, 1]) {
          const y = renderRecipe(r, v, 0, file.sources, loadMaster);
          const p = peak(y);
          expect(p, `${id} ${k} ${v}`).toBeLessThan(1);
          expect(p, `${id} ${k} ${v}`).toBeGreaterThan(1e-3);
        }
      }
    }
  }, 180_000);

  it('makes a hard snare brighter than a soft one, and two hits differ', () => {
    for (const id of picks) {
      const r = file.recipes[file.kits[id]!['38']!]!;
      const c = [20, 50, 80, 110, 127].map((v) => brightness(renderRecipe(r, v / 127, 0, file.sources, loadMaster)));
      expect(c[4]!, `${id} ${c.map(Math.round).join(' ')}`).toBeGreaterThan(c[0]!);
      const a = renderRecipe(r, 0.8, 0, file.sources, loadMaster);
      const b = renderRecipe(r, 0.8, 1, file.sources, loadMaster);
      const n = Math.min(a.length, b.length, 13230);
      expect(corr(a.subarray(0, n), b.subarray(0, n))).toBeLessThan(0.9999);
    }
  }, 60_000);
});
