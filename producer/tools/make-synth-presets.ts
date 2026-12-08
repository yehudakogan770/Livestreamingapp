// Makes Lumora Synth's preset library (producer/src/audio/synth/catalog.gen.ts)
// from the hand-designed archetypes (archetypes.ts) and their variations
// (variations.ts):
//
//   1. For each archetype, the archetype itself and variations that change one
//      to three things (darker, wider, an octave layer, movement…).
//   2. Every candidate is rendered (plain TypeScript, render.ts) and measured:
//      out go the silent, broken (NaN), DC-offset, harsh (fizz above 12 kHz),
//      too spiky and out-of-tune ones.
//   3. Its level is set the way the sample tools level the bank (ear-weighted
//      RMS of -20 dBFS at full velocity), so a synth preset sits with the
//      recorded sounds.
//   4. Per kind of sound, the archetypes are kept and then, one by one, the
//      candidate that sounds least like anything kept so far (fingerprint
//      distance), until there are TARGET or what is left sounds too alike.
//   5. Names: the archetype's own, or its variation's words and a noun
//      ("Velvet Wide Supersaw"), unique across the bank.
//
// The Brass, Strings and Bass families play recorded sounds: their masters
// (producer/tools/out/hq, made by make-samples.py, make-edm.py, make-pro.py)
// must be there.
//
//   node --experimental-transform-types --no-warnings --import ./producer/tools/ts-hooks.mjs producer/tools/make-synth-presets.ts

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { ARCHETYPES, GROUPS, LAYER_ARCHETYPES, SYNTH_ARCHETYPES, type Archetype, type Group } from '../src/audio/synth/archetypes.ts';
import { centsOff, distance, faults, fingerprint, hitLoudness, mono, noteLoudness, peak, pitchOf, db } from '../src/audio/synth/meter.ts';
import { mtof } from '../src/audio/voice.ts';
import { releaseTime, renderNote, type SampleNote, type SampleProvider } from '../src/audio/synth/render.ts';
import { AXES, applyVariation, variationWords } from '../src/audio/synth/variations.ts';
import { SAMPLED } from '../src/audio/sampled.ts';
import type { Patch } from '../src/audio/synth/patch.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HQ = join(ROOT, 'producer/tools/out/hq');
const OUT = join(ROOT, 'producer/src/audio/synth/catalog.gen.ts');
const REPORT = process.env.SYNTH_REPORT ?? '';
const SR = 32000;
/** Presets kept per kind of sound. */
const TARGET = 224;
const FEATURED = 20;
/** Level of every preset: ear-weighted RMS at full velocity (as the sample tools). */
const TARGET_DB = -20;
/** Highest peak a leveled preset may have (dBFS); spikier ones are turned down, up to MAX_TRIM. */
const PEAK_DB = -1;
const MAX_TRIM = 8;

// ---- Candidates ---------------------------------------------------------------------------

interface Candidate {
  arch: string;
  code: string;
  group: Group;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The archetype and up to `n` of its variations (one to three axes changed). */
function candidatesOf(a: Archetype, n: number): Candidate[] {
  const out = new Set<string>([a.axes.map(() => '0').join('')]);
  const r = rng(hash(a.key));
  for (let tries = 0; out.size < n + 1 && tries < n * 20; tries++) {
    const code = a.axes.map(() => 0);
    const changes = 1 + Math.floor(r() * 3);
    for (let c = 0; c < changes; c++) {
      const i = Math.floor(r() * a.axes.length);
      const options = AXES[a.axes[i]!].length;
      code[i] = 1 + Math.floor(r() * (options - 1));
    }
    out.add(code.join(''));
  }
  return [...out].map((code) => ({ arch: a.key, code, group: a.group }));
}

// ---- Recorded layers (masters of the bank) -------------------------------------------------

interface MLayer {
  vel: number;
  vlo: number;
  vhi: number;
  master?: string;
  loop?: [number, number];
}
interface MSound {
  id: string;
  kind: string;
  zones: { root: number; lo: number; hi: number; layers: MLayer[] }[];
}

function readWav(path: string): { channels: Float32Array[]; rate: number } {
  const b = readFileSync(path);
  let off = 12;
  let ch = 1;
  let rate = 44100;
  let data: Buffer | null = null;
  while (off + 8 <= b.length) {
    const id = b.toString('latin1', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      ch = b.readUInt16LE(off + 10);
      rate = b.readUInt32LE(off + 12);
    } else if (id === 'data') data = b.subarray(off + 8, off + 8 + size);
    off += 8 + size + (size % 2);
  }
  if (!data) throw new Error(`no data in ${path}`);
  const frames = Math.floor(data.length / (2 * ch));
  const channels = Array.from({ length: ch }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < ch; c++) channels[c]![i] = data.readInt16LE((i * ch + c) * 2) / 32768;
  return { channels, rate };
}

function sampleProvider(): SampleProvider | undefined {
  const sounds = new Map<string, MSound>();
  for (const name of ['manifest.json', 'edm-manifest.json', 'pro-manifest.json']) {
    const p = join(HQ, name);
    if (!existsSync(p)) continue;
    for (const s of (JSON.parse(readFileSync(p, 'utf8')) as { sounds: MSound[] }).sounds) sounds.set(s.id, s);
  }
  if (sounds.size === 0) return undefined;
  const release = new Map(SAMPLED.map((s) => [s.id, s.release]));
  const wavs = new Map<string, { channels: Float32Array[]; rate: number }>();
  return (id, pitch, vel) => {
    const s = sounds.get(id);
    if (!s) return undefined;
    const z = s.zones.find((x) => pitch >= x.lo && pitch <= x.hi) ?? s.zones.reduce((a, b) => (Math.abs(b.root - pitch) < Math.abs(a.root - pitch) ? b : a));
    const v = Math.max(1, Math.min(127, Math.round(vel * 127)));
    const l = z.layers.find((x) => v >= x.vlo && v <= x.vhi) ?? z.layers[z.layers.length - 1]!;
    if (!l.master) return undefined;
    let w = wavs.get(l.master);
    if (!w) {
      const p = join(HQ, l.master);
      if (!existsSync(p)) return undefined;
      wavs.set(l.master, (w = readWav(p)));
    }
    const note: SampleNote = { channels: w.channels, rate: w.rate, speed: Math.pow(2, (pitch - z.root) / 12), release: release.get(id) ?? 0.2, oneLayer: z.layers.length === 1 };
    if (l.loop) note.loop = l.loop;
    return note;
  };
}

// ---- Measuring one candidate ----------------------------------------------------------------

interface Measured {
  arch: string;
  code: string;
  ok: boolean;
  why?: string;
  gainDb: number;
  fp: number[];
}

/** Archetypes whose pitch is not a plain note (chords, effects, bells with inharmonic overtones, sirens). */
function pitchless(a: Archetype, p: Patch): boolean {
  if (a.group === 'FX & Risers' || a.group === 'Chords & Stabs' || (p.chord && p.chord.length > 1)) return true;
  if (p.lfo.some((l) => l.target === 'pitch' && l.depth > 60)) return true;
  if (p.osc.some((o) => o.fm && Math.abs(o.fm.ratio * 2 - Math.round(o.fm.ratio * 2)) > 0.01)) return true;
  if (p.osc.some((o) => o.wave === 'noise' && o.level > 0.3)) return true;
  return false;
}

function holdOf(p: Patch): number {
  return Math.min(8.5, Math.max(1.4, p.amp.a + p.amp.d * (p.amp.s > 0.05 ? 0.5 : 0) + 0.8));
}

function measure(c: Candidate, layers: SampleProvider | undefined): Measured {
  const a = ARCHETYPES.get(c.arch)!;
  const p = applyVariation(a.patch, a.axes, c.code);
  const key = Math.round((a.range[0] + a.range[1]) / 2);
  const hold = holdOf(p);
  const seconds = hold + Math.min(1.5, releaseTime(p) + 0.1);
  const r = renderNote(p, key, 1, { sampleRate: SR, seconds, hold, layers });
  const f = faults(r);
  const fail = (why: string): Measured => ({ arch: c.arch, code: c.code, ok: false, why, gainDb: 0, fp: [] });
  if (f.nan) return fail('NaN');
  if (f.silent) return fail('silent');
  if (f.dc > 0.2) return fail(`DC ${f.dc.toFixed(2)}`);
  if (f.harsh > 0.3) return fail(`harsh ${f.harsh.toFixed(2)}`);
  const sustained = p.amp.s > 0.05;
  let loud: number;
  if (sustained) {
    const from = Math.max(0, Math.round((hold - 1) * SR));
    loud = noteLoudness({ ...r, left: r.left.subarray(from), right: r.right.subarray(from) }, false);
  } else loud = hitLoudness(r);
  if (loud < 1e-5) return fail('silent');
  let gainDb = TARGET_DB - db(loud);
  const pk = db(peak(r)) + gainDb;
  if (pk > PEAK_DB) {
    if (pk - PEAK_DB > MAX_TRIM) return fail(`spiky ${(pk - PEAK_DB).toFixed(1)} dB`);
    gainDb -= pk - PEAK_DB;
  }
  if (!pitchless(a, p)) {
    const from = Math.round(Math.min(hold * 0.6, 0.35) * SR);
    const f0 = pitchOf(mono(r, from, from + 8192), SR);
    if (f0 > 0) {
      const off = Math.abs(centsOff(f0, mtof(key)));
      // A fifth layer puts the common fundamental a fifth under: in tune too.
      const offFifth = Math.abs(centsOff(f0, mtof(key - 7)));
      if (Math.min(off, offFifth) > 25) return fail(`out of tune ${off.toFixed(0)} cents`);
    }
  }
  return { arch: c.arch, code: c.code, ok: true, gainDb, fp: fingerprint(r, hold) };
}

// ---- Workers ----------------------------------------------------------------------------------

if (!isMainThread) {
  const layers = sampleProvider();
  const jobs = workerData as Candidate[];
  const out: Measured[] = [];
  for (const c of jobs) {
    try {
      out.push(measure(c, layers));
    } catch (e) {
      out.push({ arch: c.arch, code: c.code, ok: false, why: String(e), gainDb: 0, fp: [] });
    }
    if (out.length % 50 === 0) parentPort!.postMessage({ progress: 50 });
  }
  parentPort!.postMessage({ done: out });
}

async function measureAll(cands: Candidate[]): Promise<Measured[]> {
  const n = Math.max(1, Math.min(Number(process.env.SYNTH_WORKERS ?? 3), cpus().length));
  const parts: Candidate[][] = Array.from({ length: n }, () => []);
  cands.forEach((c, i) => parts[i % n]!.push(c));
  let done = 0;
  const results = await Promise.all(
    parts.map(
      (part) =>
        new Promise<Measured[]>((res, rej) => {
          const w = new Worker(fileURLToPath(import.meta.url), { workerData: part, execArgv: process.execArgv });
          w.on('message', (m: { progress?: number; done?: Measured[] }) => {
            if (m.progress) {
              done += m.progress;
              if (done % 500 === 0) console.log(`  ${done}/${cands.length} measured`);
            }
            if (m.done) res(m.done);
          });
          w.on('error', rej);
        }),
    ),
  );
  return results.flat();
}

// ---- Choosing and naming ------------------------------------------------------------------------

/** Keep the archetypes, then add the most distinct candidates until `target` (or they get too alike). */
function choose(ms: Measured[], target: number): { kept: Measured[]; minDistance: number } {
  const bases = ms.filter((m) => /^0+$/.test(m.code));
  const rest = ms.filter((m) => !/^0+$/.test(m.code));
  const kept = [...bases];
  const near = rest.map((m) => Math.min(...kept.map((k) => distance(m.fp, k.fp)), Infinity));
  let last = Infinity;
  while (kept.length < target && rest.length > 0) {
    let bi = 0;
    for (let i = 1; i < rest.length; i++) if (near[i]! > near[bi]!) bi = i;
    if (near[bi]! < 0.12) break;
    const pick = rest.splice(bi, 1)[0]!;
    last = near.splice(bi, 1)[0]!;
    kept.push(pick);
    for (let i = 0; i < rest.length; i++) near[i] = Math.min(near[i]!, distance(rest[i]!.fp, pick.fp));
  }
  return { kept, minDistance: last };
}

const SAMPLED_NAMES = new Set(SAMPLED.map((s) => s.name.toLowerCase()));

/** Longest name the sound browser shows in full. */
const NAME_MAX = 26;

function nameOf(m: Measured, used: Set<string>): string {
  const a = ARCHETYPES.get(m.arch)!;
  const taken = (n: string) => used.has(n.toLowerCase()) || SAMPLED_NAMES.has(n.toLowerCase());
  const candidates: string[] = [];
  // No word twice in a row ("Warm Warm Synth Bass", "Orchestra Pad Pad").
  const once = (n: string) => n.replace(/\b(\w+)( \1\b)+/gi, '$1');
  if (/^0+$/.test(m.code)) candidates.push(once(a.name));
  else {
    // A few tries with other word choices before a number is added.
    for (let attempt = 0; attempt < 6; attempt++) {
      const seed = hash(m.arch + m.code + (attempt ? String(attempt) : ''));
      const noun = a.nouns[seed % a.nouns.length]!;
      const nounWords = new Set(noun.toLowerCase().split(/\s+/));
      // No word twice ("Warm Warm Synth Bass").
      const words = variationWords(a.axes, m.code, seed).filter((w) => !nounWords.has(w.toLowerCase()));
      // Two words at most, and short enough for the sound browser.
      let w = words.slice(0, 2);
      let name = [...w, noun].join(' ');
      while (name.length > NAME_MAX && w.length > 0) {
        w = w.slice(0, -1);
        name = [...w, noun].join(' ');
      }
      candidates.push(once(name));
    }
  }
  let unique = candidates.find((c) => !taken(c)) ?? candidates[0]!;
  for (let i = 2; taken(unique); i++) unique = `${candidates[0]} ${i}`;
  used.add(unique.toLowerCase());
  return unique;
}

/** SYNTH_RENAME=1: name the catalog's presets again (after a change to nameOf) without measuring. */
function renameOnly() {
  const text = readFileSync(OUT, 'utf8');
  const used = new Set<string>();
  const out = text.replace(/\[("[^"]+"), ("[^"]+"), "[^"]+", (-?[0-9.]+), ([01])\]/g, (_all, arch: string, code: string, gain: string, f: string) => {
    const m = { arch: JSON.parse(arch), code: JSON.parse(code), ok: true, gainDb: Number(gain), fp: [] } as Measured;
    return `[${arch}, ${code}, ${JSON.stringify(nameOf(m, used))}, ${gain}, ${f}]`;
  });
  writeFileSync(OUT, out);
  console.log(`renamed ${used.size} presets`);
}

async function main() {
  if (process.env.SYNTH_RENAME) return renameOnly();
  const layers = sampleProvider();
  if (!layers) console.warn('No masters in producer/tools/out/hq: the Brass, Strings and Bass families cannot be leveled.');
  const cands: Candidate[] = [];
  for (const a of SYNTH_ARCHETYPES) cands.push(...candidatesOf(a, Number(process.env.SYNTH_VARIANTS ?? 44)));
  for (const a of LAYER_ARCHETYPES) cands.push(...candidatesOf(a, 3));
  console.log(`${cands.length} candidates from ${ARCHETYPES.size} archetypes`);
  const t0 = Date.now();
  const measured = await measureAll(cands);
  console.log(`measured in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  const why = new Map<string, number>();
  for (const m of measured) if (!m.ok) why.set(m.why!.split(' ')[0]!, (why.get(m.why!.split(' ')[0]!) ?? 0) + 1);
  console.log('dropped:', Object.fromEntries(why));

  const used = new Set<string>();
  const rows: string[] = [];
  const report: Record<string, unknown> = {};
  for (const g of GROUPS) {
    const ok = measured.filter((m) => m.ok && ARCHETYPES.get(m.arch)!.group === g);
    const { kept, minDistance } = choose(ok, TARGET);
    // Featured: the archetypes (the most distinct first when there are more than 20).
    const bases = kept.filter((m) => /^0+$/.test(m.code));
    const featured = new Set<Measured>();
    if (bases.length <= FEATURED) {
      bases.forEach((b) => featured.add(b));
      for (const m of kept) if (featured.size < FEATURED) featured.add(m);
    } else {
      // Spread over sources and recipes: pick bases far apart.
      const pick = choose(bases.map((b) => ({ ...b, code: b.code.replace(/0/g, '1') })), FEATURED).kept;
      for (const p of pick) featured.add(bases.find((b) => b.arch === p.arch)!);
    }
    for (const m of kept) rows.push(`  [${JSON.stringify(m.arch)}, ${JSON.stringify(m.code)}, ${JSON.stringify(nameOf(m, used))}, ${m.gainDb.toFixed(1)}, ${featured.has(m) ? 1 : 0}],`);
    report[g] = { candidates: measured.filter((m) => ARCHETYPES.get(m.arch)!.group === g).length, ok: ok.length, kept: kept.length, featured: featured.size, minDistance: Number(minDistance.toFixed(3)) };
    console.log(`${g.padEnd(16)} ${String(ok.length).padStart(4)} usable, ${kept.length} kept (closest pair ${minDistance.toFixed(3)}), ${featured.size} featured`);
  }
  const src = `// Made by producer/tools/make-synth-presets.ts: do not edit by hand (run the tool).
// Lumora Synth's presets: [archetype, variation code, name, gain in dB, featured].
// The ids are made from the names (presets.ts): keep a preset's name once it has shipped.

export const CATALOG: [string, string, string, number, 0 | 1][] = [
${rows.join('\n')}
];
`;
  writeFileSync(OUT, src);
  console.log(`${rows.length} presets written to ${OUT}`);
  if (REPORT) writeFileSync(REPORT, JSON.stringify({ groups: report, dropped: Object.fromEntries(why), drops: measured.filter((m) => !m.ok).map((m) => `${m.arch}/${m.code}: ${m.why}`) }, null, 1));
}

if (isMainThread) await main();
