// SoundFont 2 (.sf2): every preset as an instrument (drum presets, bank 128,
// as kits). A SoundFont is a RIFF file "sfbk" of three lists:
//
//   INFO   the font's name ("INAM") and other text
//   sdta   "smpl": every sample, 16-bit mono, one after the other
//          ("sm24", the low 8 bits of 24-bit samples, is ignored: imported
//          sounds are kept in 16 bits)
//   pdta   the "hydra": presets (phdr) → preset zones (pbag) → generators
//          (pgen; modulators pmod are skipped) → instruments (inst) →
//          instrument zones (ibag) → generators (igen) → samples (shdr)
//
// A zone's generators set its key and velocity range, root key, tuning, loop
// mode, attenuation, pan and envelope; a preset zone's values are added to
// (or, for ranges, intersected with) its instrument's. A zone without a
// sample (or, in a preset, without an instrument) first in its list is the
// global zone: its values are the others' defaults.

import { categoryForProgram, DEFAULT_RELEASE } from './categories';
import { MAX_REGIONS, MAX_SOUNDFONT, SoundFileError, type Instrument, type PcmSample, type Region } from './types';

const id4 = (b: Uint8Array, p: number) => String.fromCharCode(b[p] ?? 0, b[p + 1] ?? 0, b[p + 2] ?? 0, b[p + 3] ?? 0);

export function isSf2(b: Uint8Array): boolean {
  return b.length >= 12 && id4(b, 0) === 'RIFF' && id4(b, 8) === 'sfbk';
}

/** Generator numbers used here (SoundFont 2.04, section 8.1.2). */
const G = {
  startOffset: 0,
  endOffset: 1,
  loopStartOffset: 2,
  loopEndOffset: 3,
  startCoarse: 4,
  pan: 17,
  releaseVolEnv: 38,
  instrument: 41,
  keyRange: 43,
  velRange: 44,
  loopStartCoarse: 45,
  attenuation: 48,
  endCoarse: 12,
  loopEndCoarse: 50,
  coarseTune: 51,
  fineTune: 52,
  sampleID: 53,
  sampleModes: 54,
  scaleTuning: 56,
  overridingRootKey: 58,
} as const;

/** Generators added from the preset level to the instrument level. */
const ADDITIVE = [G.pan, G.releaseVolEnv, G.attenuation, G.coarseTune, G.fineTune];

type Gens = Map<number, number>;

interface Header {
  name: string;
  start: number;
  end: number;
  loopStart: number;
  loopEnd: number;
  rate: number;
  pitch: number;
  correction: number;
  link: number;
  type: number;
}

export interface Sf2Font {
  name: string;
  instruments: Instrument[];
  /** Presets left out, and why. */
  skipped: string[];
}

function chunkList(bytes: Uint8Array, from: number, to: number): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = from;
  while (p + 8 <= to) {
    const id = id4(bytes, p);
    const size = v.getUint32(p + 4, true);
    const s = p + 8;
    if (s + size > to) throw new SoundFileError(`This SoundFont is cut off (its "${id.trim()}" part is incomplete).`);
    out.set(id === 'LIST' ? `LIST:${id4(bytes, s)}` : id, bytes.subarray(s, s + size));
    p = s + size + (size & 1);
  }
  return out;
}

function text(b: Uint8Array, p: number, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) {
    const c = b[p + i] ?? 0;
    if (!c) break;
    s += String.fromCharCode(c);
  }
  return s.replace(/[^\x20-\x7e]/g, '').trim();
}

/** Records of `size` bytes, with a check that the chunk is a whole number of them. */
function records(b: Uint8Array | undefined, size: number, what: string): DataView {
  if (!b || b.length % size !== 0 || b.length < size) throw new SoundFileError(`This SoundFont's ${what} list is damaged.`);
  return new DataView(b.buffer, b.byteOffset, b.byteLength);
}

export function readSf2(bytes: Uint8Array, source = 'SoundFont'): Sf2Font {
  if (bytes.length > MAX_SOUNDFONT) throw new SoundFileError('This SoundFont is too big to import.');
  if (!isSf2(bytes)) throw new SoundFileError("This isn't a SoundFont 2 file.");
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffEnd = Math.min(bytes.length, 8 + v.getUint32(4, true));
  const top = chunkList(bytes, 12, riffEnd);
  const info = top.get('LIST:INFO');
  const sdta = top.get('LIST:sdta');
  const pdta = top.get('LIST:pdta');
  if (!sdta || !pdta) throw new SoundFileError('This SoundFont has no samples or no presets.');
  const infoChunks = info ? chunkList(info, 4, info.length) : new Map<string, Uint8Array>();
  const inam = infoChunks.get('INAM');
  const fontName = inam ? text(inam, 0, inam.length) : '';
  const sd = chunkList(sdta, 4, sdta.length);
  const smpl = sd.get('smpl');
  if (!smpl || smpl.length < 2) throw new SoundFileError('This SoundFont has no samples.');
  const smplView = new DataView(smpl.buffer, smpl.byteOffset, smpl.byteLength);
  const sampleCount = Math.floor(smpl.length / 2);
  const pd = chunkList(pdta, 4, pdta.length);
  const phdr = records(pd.get('phdr'), 38, 'preset');
  const pbag = records(pd.get('pbag'), 4, 'preset zone');
  const pgen = records(pd.get('pgen'), 4, 'preset generator');
  const inst = records(pd.get('inst'), 22, 'instrument');
  const ibag = records(pd.get('ibag'), 4, 'instrument zone');
  const igen = records(pd.get('igen'), 4, 'instrument generator');
  const shdr = records(pd.get('shdr'), 46, 'sample');
  const nPresets = phdr.byteLength / 38 - 1;
  const nInst = inst.byteLength / 22 - 1;
  const nPbag = pbag.byteLength / 4;
  const nIbag = ibag.byteLength / 4;
  const nPgen = pgen.byteLength / 4;
  const nIgen = igen.byteLength / 4;
  const nSamples = shdr.byteLength / 46 - 1;
  const phdrBytes = pd.get('phdr')!;
  const instBytes = pd.get('inst')!;
  const shdrBytes = pd.get('shdr')!;

  const headers: Header[] = [];
  for (let i = 0; i < nSamples; i++) {
    const p = i * 46;
    headers.push({
      name: text(shdrBytes, p, 20),
      start: shdr.getUint32(p + 20, true),
      end: shdr.getUint32(p + 24, true),
      loopStart: shdr.getUint32(p + 28, true),
      loopEnd: shdr.getUint32(p + 32, true),
      rate: shdr.getUint32(p + 36, true),
      pitch: shdr.getUint8(p + 40),
      correction: shdr.getInt8(p + 41),
      link: shdr.getUint16(p + 42, true),
      type: shdr.getUint16(p + 44, true),
    });
  }

  /** The generators of zones `from`…`to` (bag indices), one map each. */
  function zones(bag: DataView, nBag: number, gen: DataView, nGen: number, from: number, to: number): Gens[] {
    const out: Gens[] = [];
    if (from < 0 || to > nBag - 1 || from > to) throw new SoundFileError('This SoundFont’s zone list is damaged.');
    for (let z = from; z < to; z++) {
      const g0 = bag.getUint16(z * 4, true);
      const g1 = bag.getUint16(z * 4 + 4, true);
      if (g0 > g1 || g1 > nGen) throw new SoundFileError('This SoundFont’s generator list is damaged.');
      const m: Gens = new Map();
      for (let g = g0; g < g1; g++) {
        const op = gen.getUint16(g * 4, true);
        // Ranges are two bytes (low, high); everything else a signed 16-bit amount (sample and instrument ids unsigned).
        const amount =
          op === G.keyRange || op === G.velRange
            ? gen.getUint8(g * 4 + 2) | (gen.getUint8(g * 4 + 3) << 8)
            : op === G.sampleID || op === G.instrument
              ? gen.getUint16(g * 4 + 2, true)
              : gen.getInt16(g * 4 + 2, true);
        m.set(op, amount);
      }
      out.push(m);
    }
    return out;
  }

  const range = (m: Gens, op: number): [number, number] => {
    const r = m.get(op);
    return r === undefined ? [0, 127] : [r & 0xff, (r >> 8) & 0xff];
  };

  // Samples cut out of "smpl", made once and shared by every preset that uses them.
  const cut = new Map<string, PcmSample>();
  function slice(a: number, b: number, rate: number): PcmSample {
    const key = `${a}:${b}:${rate}`;
    let s = cut.get(key);
    if (!s) {
      const data = new Int16Array(b - a);
      for (let i = 0; i < data.length; i++) data[i] = smplView.getInt16((a + i) * 2, true);
      s = { kind: 'pcm', rate, channels: 1, frames: data.length, data };
      cut.set(key, s);
    }
    return s;
  }
  function stereo(l: PcmSample, r: PcmSample): PcmSample {
    const frames = Math.min(l.frames, r.frames);
    const data = new Int16Array(frames * 2);
    for (let i = 0; i < frames; i++) {
      data[i * 2] = l.data[i]!;
      data[i * 2 + 1] = r.data[i]!;
    }
    return { kind: 'pcm', rate: l.rate, channels: 2, frames, data };
  }

  interface Built {
    region: Omit<Region, 'sample'>;
    pcm: PcmSample;
    header: number;
    link: number;
    type: number;
  }

  const instrumentZones = new Map<number, { global: Gens; local: Gens[] }>();
  function instrumentOf(i: number) {
    let z = instrumentZones.get(i);
    if (!z) {
      if (i < 0 || i >= nInst) throw new SoundFileError('A preset uses an instrument that is not in this SoundFont.');
      const all = zones(ibag, nIbag, igen, nIgen, inst.getUint16(i * 22 + 20, true), inst.getUint16(i * 22 + 42, true));
      const first = all[0];
      const global = first && !first.has(G.sampleID) ? first : new Map<number, number>();
      z = { global, local: all.filter((m) => m.has(G.sampleID)) };
      instrumentZones.set(i, z);
    }
    return z;
  }

  const instruments: Instrument[] = [];
  const skipped: string[] = [];
  let compressed = false;
  for (let p = 0; p < nPresets; p++) {
    const name = text(phdrBytes, p * 38, 20) || `Preset ${p + 1}`;
    const program = phdr.getUint16(p * 38 + 20, true);
    const bank = phdr.getUint16(p * 38 + 22, true);
    const drums = bank === 128;
    const pz = zones(pbag, nPbag, pgen, nPgen, phdr.getUint16(p * 38 + 24, true), phdr.getUint16(p * 38 + 38 + 24, true));
    const firstP = pz[0];
    const pGlobal = firstP && !firstP.has(G.instrument) ? firstP : new Map<number, number>();
    const built: Built[] = [];
    for (const pzone of pz) {
      const instId = pzone.get(G.instrument);
      if (instId === undefined) continue;
      const pg: Gens = new Map([...pGlobal, ...pzone]);
      const { global, local } = instrumentOf(instId);
      for (const izone of local) {
        const g: Gens = new Map([...global, ...izone]);
        const [pk0, pk1] = range(pg, G.keyRange);
        const [ik0, ik1] = range(g, G.keyRange);
        const [pv0, pv1] = range(pg, G.velRange);
        const [iv0, iv1] = range(g, G.velRange);
        const lo = Math.max(pk0, ik0);
        const hi = Math.min(pk1, ik1, 127);
        const vlo = Math.max(pv0, iv0, 1);
        const vhi = Math.min(pv1, iv1, 127);
        if (lo > hi || vlo > vhi) continue;
        const add = (op: number, def = 0) => (g.get(op) ?? def) + (pg.get(op) ?? 0);
        const sid = g.get(G.sampleID)!;
        const h = headers[sid];
        if (!h) continue;
        if (h.type & 0x8000) continue; // A sample in the synthesizer's ROM: not in the file.
        if (h.type & 0x10) {
          compressed = true;
          continue;
        }
        const start = clampSample(h.start + (g.get(G.startOffset) ?? 0) + 32768 * (g.get(G.startCoarse) ?? 0), sampleCount);
        const end = clampSample(h.end + (g.get(G.endOffset) ?? 0) + 32768 * (g.get(G.endCoarse) ?? 0), sampleCount);
        if (end - start < 2 || !(h.rate >= 1000 && h.rate <= 384000)) continue;
        const pcm = slice(start, end, h.rate);
        const mode = g.get(G.sampleModes) ?? 0;
        const ls = h.loopStart + (g.get(G.loopStartOffset) ?? 0) + 32768 * (g.get(G.loopStartCoarse) ?? 0) - start;
        const le = h.loopEnd + (g.get(G.loopEndOffset) ?? 0) + 32768 * (g.get(G.loopEndCoarse) ?? 0) - start;
        const root =
          g.has(G.overridingRootKey) && g.get(G.overridingRootKey)! >= 0 && g.get(G.overridingRootKey)! <= 127
            ? g.get(G.overridingRootKey)!
            : h.pitch <= 127
              ? h.pitch
              : 60;
        const cents = add(G.coarseTune) * 100 + add(G.fineTune) + h.correction;
        const attenuation = Math.max(0, add(G.attenuation));
        const release = Math.pow(2, Math.max(-12000, Math.min(8000, add(G.releaseVolEnv, -12000))) / 1200);
        const region: Omit<Region, 'sample'> = {
          lo,
          hi,
          vlo,
          vhi,
          root: root - cents / 100,
          // Attenuation is in centibels; like most players, 0.4 of it (the original hardware's scale).
          gain: Math.pow(10, (-attenuation * 0.4) / 200),
          pan: Math.max(-1, Math.min(1, add(G.pan) / 500)),
          release: Math.max(0.005, Math.min(10, release)),
        };
        if ((mode & 1) === 1 && ls >= 0 && le > ls + 8 && le <= pcm.frames) region.loop = [ls, le];
        const scale = g.get(G.scaleTuning) ?? 100;
        if (scale === 0 && hi > lo) {
          // The same pitch on every key: one region a key, each at its own root.
          for (let k = lo; k <= hi; k++)
            built.push({ region: { ...region, lo: k, hi: k, root: k - cents / 100 }, pcm, header: sid, link: h.link, type: h.type });
        } else built.push({ region, pcm, header: sid, link: h.link, type: h.type });
      }
    }
    if (!built.length) {
      skipped.push(compressed ? `${name}: compressed samples (SF3); save the SoundFont as SF2 and import it again.` : `${name}: no samples.`);
      continue;
    }
    if (built.length > MAX_REGIONS) {
      skipped.push(`${name}: too many zones.`);
      continue;
    }
    // Stereo: a left sample and its linked right sample on the same keys become one stereo sample.
    const used = new Set<number>();
    const regions: Region[] = [];
    const samples: PcmSample[] = [];
    const index = new Map<PcmSample, number>();
    const sampleIndex = (s: PcmSample) => {
      let i = index.get(s);
      if (i === undefined) {
        i = samples.length;
        samples.push(s);
        index.set(s, i);
      }
      return i;
    };
    built.forEach((b, i) => {
      if (used.has(i)) return;
      used.add(i);
      const side = b.type & 6; // 2 right, 4 left
      if (side === 2 || side === 4) {
        const j = built.findIndex(
          (o, k) =>
            !used.has(k) &&
            o.header === b.link &&
            o.link === b.header &&
            o.region.lo === b.region.lo &&
            o.region.hi === b.region.hi &&
            o.region.vlo === b.region.vlo &&
            o.region.vhi === b.region.vhi,
        );
        const partner = built[j];
        if (partner) {
          used.add(j);
          const [l, r] = side === 4 ? [b, partner] : [partner, b];
          const key = `${l.header}+${r.header}:${l.pcm.frames}:${r.pcm.frames}`;
          let st = cut.get(key);
          if (!st) cut.set(key, (st = stereo(l.pcm, r.pcm)));
          regions.push({ ...l.region, pan: 0, sample: sampleIndex(st) });
          return;
        }
      }
      regions.push({ ...b.region, sample: sampleIndex(b.pcm) });
    });
    const releases = regions.map((r) => r.release ?? 0).sort((a, b) => a - b);
    const median = releases[Math.floor(releases.length / 2)] ?? DEFAULT_RELEASE.Piano;
    instruments.push({
      name,
      drums,
      category: categoryForProgram(program, drums),
      regions: regions.map((r) => ({ ...r, release: r.release ?? median })),
      samples,
      program: Math.min(127, program),
      source,
    });
  }
  if (!instruments.length)
    throw new SoundFileError(
      compressed
        ? 'This SoundFont has compressed samples (SF3). Save it as SF2 in a SoundFont editor and import it again.'
        : 'This SoundFont has no presets with samples.',
    );
  return { name: fontName, instruments, skipped };
}

function clampSample(x: number, n: number): number {
  return Math.max(0, Math.min(n, Math.round(x)));
}

// ---- Writing a small SoundFont (for tests) --------------------------------------

export interface TestPreset {
  name: string;
  program: number;
  bank: number;
  /** Instrument zones: sample index, key range, root override, loop. */
  zones: {
    sample: number;
    lo: number;
    hi: number;
    vlo?: number;
    vhi?: number;
    root?: number;
    loop?: boolean;
    attenuation?: number;
    pan?: number;
    release?: number;
  }[];
}

export interface TestSample {
  name: string;
  data: Int16Array;
  rate: number;
  pitch: number;
  loop?: [number, number];
  type?: number;
  link?: number;
}

/** A minimal, valid SoundFont 2 with one instrument a preset. */
export function writeSf2(presets: TestPreset[], samples: TestSample[], name = 'Test Font'): Uint8Array {
  const enc = (s: string, n: number) => {
    const b = new Uint8Array(n);
    for (let i = 0; i < Math.min(n - 1, s.length); i++) b[i] = s.charCodeAt(i);
    return b;
  };
  const chunk = (id: string, body: Uint8Array) => {
    const c = new Uint8Array(8 + body.length + (body.length & 1));
    c.set(enc(id, 5).subarray(0, 4));
    new DataView(c.buffer).setUint32(4, body.length, true);
    c.set(body, 8);
    return c;
  };
  const cat = (parts: Uint8Array[]) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let p = 0;
    for (const x of parts) {
      out.set(x, p);
      p += x.length;
    }
    return out;
  };
  const list = (type: string, parts: Uint8Array[]) => chunk('LIST', cat([enc(type, 5).subarray(0, 4), ...parts]));

  // Sample data: each sample followed by 46 zeros, as the format asks.
  const starts: number[] = [];
  let total = 0;
  for (const s of samples) {
    starts.push(total);
    total += s.data.length + 46;
  }
  const smpl = new Int16Array(total);
  samples.forEach((s, i) => smpl.set(s.data, starts[i]));

  const phdr: Uint8Array[] = [];
  const pbag: number[][] = [];
  const pgen: [number, number][] = [];
  const inst: Uint8Array[] = [];
  const ibag: number[][] = [];
  const igen: [number, number][] = [];
  const rng = (lo: number, hi: number) => (lo & 0xff) | ((hi & 0xff) << 8);
  presets.forEach((pr, i) => {
    const h = new Uint8Array(38);
    h.set(enc(pr.name, 20));
    const v = new DataView(h.buffer);
    v.setUint16(20, pr.program, true);
    v.setUint16(22, pr.bank, true);
    v.setUint16(24, pbag.length, true);
    phdr.push(h);
    pbag.push([pgen.length, 0]);
    pgen.push([G.instrument, i]);
    const ih = new Uint8Array(22);
    ih.set(enc(pr.name, 20));
    new DataView(ih.buffer).setUint16(20, ibag.length, true);
    inst.push(ih);
    for (const z of pr.zones) {
      ibag.push([igen.length, 0]);
      igen.push([G.keyRange, rng(z.lo, z.hi)]);
      if (z.vlo !== undefined) igen.push([G.velRange, rng(z.vlo, z.vhi ?? 127)]);
      if (z.root !== undefined) igen.push([G.overridingRootKey, z.root]);
      if (z.attenuation !== undefined) igen.push([G.attenuation, z.attenuation]);
      if (z.pan !== undefined) igen.push([G.pan, z.pan]);
      if (z.release !== undefined) igen.push([G.releaseVolEnv, Math.round(1200 * Math.log2(z.release))]);
      if (z.loop) igen.push([G.sampleModes, 1]);
      igen.push([G.sampleID, z.sample]);
    }
  });
  // Terminal records.
  const eop = new Uint8Array(38);
  eop.set(enc('EOP', 20));
  new DataView(eop.buffer).setUint16(24, pbag.length, true);
  phdr.push(eop);
  pbag.push([pgen.length, 0]);
  pgen.push([0, 0]);
  const eoi = new Uint8Array(22);
  eoi.set(enc('EOI', 20));
  new DataView(eoi.buffer).setUint16(20, ibag.length, true);
  inst.push(eoi);
  ibag.push([igen.length, 0]);
  igen.push([0, 0]);
  const shdr: Uint8Array[] = samples.map((s, i) => {
    const h = new Uint8Array(46);
    h.set(enc(s.name, 20));
    const v = new DataView(h.buffer);
    const st = starts[i]!;
    v.setUint32(20, st, true);
    v.setUint32(24, st + s.data.length, true);
    v.setUint32(28, st + (s.loop?.[0] ?? 0), true);
    v.setUint32(32, st + (s.loop?.[1] ?? 0), true);
    v.setUint32(36, s.rate, true);
    v.setUint8(40, s.pitch);
    v.setUint16(42, s.link ?? 0, true);
    v.setUint16(44, s.type ?? 1, true);
    return h;
  });
  shdr.push(enc('EOS', 46));
  const u16pairs = (rows: number[][]) => {
    const b = new Uint8Array(rows.length * 4);
    const v = new DataView(b.buffer);
    rows.forEach(([a, c], i) => {
      v.setUint16(i * 4, a!, true);
      v.setUint16(i * 4 + 2, c!, true);
    });
    return b;
  };
  const gens = (rows: [number, number][]) => {
    const b = new Uint8Array(rows.length * 4);
    const v = new DataView(b.buffer);
    rows.forEach(([op, amt], i) => {
      v.setUint16(i * 4, op, true);
      v.setUint16(i * 4 + 2, amt & 0xffff, true);
    });
    return b;
  };
  const body = cat([
    enc('sfbk', 5).subarray(0, 4),
    list('INFO', [chunk('ifil', new Uint8Array([2, 0, 4, 0])), chunk('INAM', enc(name, name.length + 2))]),
    list('sdta', [chunk('smpl', new Uint8Array(smpl.buffer))]),
    list('pdta', [
      chunk('phdr', cat(phdr)),
      chunk('pbag', u16pairs(pbag)),
      chunk('pmod', new Uint8Array(10)),
      chunk('pgen', gens(pgen)),
      chunk('inst', cat(inst)),
      chunk('ibag', u16pairs(ibag)),
      chunk('imod', new Uint8Array(10)),
      chunk('igen', gens(igen)),
      chunk('shdr', cat(shdr)),
    ]),
  ]);
  const out = new Uint8Array(8 + body.length);
  out.set(enc('RIFF', 5).subarray(0, 4));
  new DataView(out.buffer).setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}
