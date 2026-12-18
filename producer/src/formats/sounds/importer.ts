// Reading everything the person chose (files, a folder, zips) into
// instruments and styles, and a list of what was left out and why.
//
// Sounds in one folder make instruments together:
//   - files whose "inst" chunk sets their key and velocity range (Lumora's
//     own keyboard packs, Expansion Manager exports) keep those ranges;
//   - files with a root key (a "smpl" chunk, or a note in the name:
//     "piano_C3_v80.wav", "060-C3-v080.wav") are a multisample: each key
//     range runs to halfway to the next sample, each velocity range to
//     halfway to the next layer;
//   - in a drum folder, files named for drums ("Kick.wav") go on their
//     General MIDI keys;
//   - anything else is an instrument of its own, played from C3.
// SFZ files take the audio files they name; a SoundFont is one instrument a preset.

import { readAiff } from './aiff';
import { categoryFromName, DEFAULT_PROGRAM, DEFAULT_RELEASE } from './categories';
import { drumKeyFor, keyOf, midpointRanges, pickNaming, readName, baseName, type NameHints, type Naming } from './noteNames';
import { embeddedWavs, extOf, fileKind, LOCKED_MESSAGE, PROJECT_MESSAGE, REGISTRATION_MESSAGE, UNKNOWN_MESSAGE, VOICE_MESSAGE } from './route';
import { readSf2 } from './sf2';
import { readRgt, registrationName } from '../rgt';
import { readSfz } from './sfz';
import {
  MAX_AUDIO_FILE,
  MAX_FILES,
  MAX_REGIONS,
  MAX_SFZ_TEXT,
  MAX_SOUNDFONT,
  MAX_TOTAL,
  SoundFileError,
  type InputFile,
  type Instrument,
  type PsrCategory,
  type Region,
  type SampleData,
  type Skipped,
} from './types';
import { readWav, type WavInfo } from './wavRead';
import { readZip } from './zip';

/** A style file found among the chosen files (opened with the app's own style reader). */
export interface FoundStyle {
  path: string;
  name: string;
  /** "style" for .sty/.prs/.sst/.fps/.bcs/.pst/.pcs; "pad" for a Multi Pad bank (a MIDI file). */
  kind: 'style' | 'pad';
  bytes: Uint8Array;
}

export interface Analysis {
  instruments: Instrument[];
  styles: FoundStyle[];
  skipped: Skipped[];
  /** Things worth knowing ("3 round-robin takes left out"). */
  notes: string[];
}

export interface AnalyzeOptions {
  /** Called as files are read: done and total. */
  progress?: (done: number, total: number) => void;
  /** Read note names in file names this way instead of guessing. */
  naming?: Naming;
}

/** One audio file, read. */
interface Item {
  path: string;
  hints: NameHints;
  data: SampleData;
  info?: Omit<WavInfo, 'pcm'>;
}

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const lastPart = (p: string) => p.split('/').filter(Boolean).pop() ?? '';

/** A file name made into an instrument name: separators to spaces, words kept as written. */
export function niceName(s: string): string {
  const t = s
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-.]+|[\s\-.]+$/g, '')
    .trim();
  return t.slice(0, 60) || 'Imported sound';
}

function normalizePath(p: string): string {
  const out: string[] = [];
  for (const part of p.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

async function readItem(f: InputFile, bytes: Uint8Array): Promise<Item> {
  const kind = fileKind(f.path, bytes.subarray(0, 12));
  const hints = readName(f.path);
  if (kind === 'wav' || kind === 'aiff') {
    const info = kind === 'wav' ? readWav(bytes) : readAiff(bytes);
    const { pcm, ...rest } = info;
    return { path: f.path, hints, data: pcm, info: rest };
  }
  if (bytes.length < 16) throw new SoundFileError('This sound file is empty.');
  return { path: f.path, hints, data: { kind: 'encoded', ext: extOf(f.path) || 'mp3', bytes: bytes.slice() } };
}

/** Read everything chosen. Never throws for one bad file: it goes in `skipped`. */
export async function analyzeFiles(input: InputFile[], options: AnalyzeOptions = {}): Promise<Analysis> {
  const out: Analysis = { instruments: [], styles: [], skipped: [], notes: [] };
  if (input.length > MAX_FILES) throw new SoundFileError(`That's ${input.length} files; choose up to ${MAX_FILES} at a time.`);
  const total = input.reduce((n, f) => n + f.size, 0);
  if (total > MAX_TOTAL) throw new SoundFileError('That is more than can be imported at once. Choose fewer files or one folder at a time.');

  // Unpack zips (and zips inside zips, one level) and Expansion Manager projects that hold plain WAV files.
  const files: InputFile[] = [];
  const queue: { f: InputFile; depth: number }[] = input.map((f) => ({ f, depth: 0 }));
  const lockedShown = { v: false };
  while (queue.length) {
    const { f, depth } = queue.shift()!;
    const kind = fileKind(f.path);
    if (kind === 'zip' && depth < 2) {
      try {
        if (f.size > MAX_TOTAL) throw new SoundFileError('This zip file is too big to open here. Unzip it first, then choose its folder.');
        const entries = readZip(await f.bytes(), `${f.path.replace(/\.zip$/i, '')}/`);
        for (const e of entries) {
          if (e.encrypted)
            out.skipped.push({ path: e.path, reason: 'Password-protected in the zip. Unzip it with the password first, then choose its folder.' });
          else queue.push({ f: e, depth: depth + 1 });
        }
      } catch (err) {
        out.skipped.push({ path: f.path, reason: message(err) });
      }
      continue;
    }
    if (kind === 'project') {
      try {
        const bytes = await f.bytes();
        const head = bytes.subarray(0, 4);
        if (fileKind('x', head) === 'zip') {
          for (const e of readZip(bytes, `${f.path}/`)) if (!e.encrypted) queue.push({ f: e, depth: depth + 1 });
          continue;
        }
        const wavs = embeddedWavs(bytes);
        if (!wavs.length) {
          out.skipped.push({ path: f.path, reason: extOf(f.path) === 'cpf' ? LOCKED_MESSAGE : PROJECT_MESSAGE });
          continue;
        }
        const folder = f.path.replace(/\.[^.]+$/, '');
        wavs.forEach((w, i) => files.push({ path: `${folder}/${String(i + 1).padStart(3, '0')}.wav`, size: w.length, bytes: async () => w }));
      } catch (err) {
        out.skipped.push({ path: f.path, reason: message(err) });
      }
      continue;
    }
    if (kind === 'locked') {
      // One message for a whole pack of locked files.
      out.skipped.push({ path: f.path, reason: lockedShown.v ? 'Locked Yamaha pack file (see above).' : LOCKED_MESSAGE });
      lockedShown.v = true;
      continue;
    }
    files.push(f);
  }

  const audio: InputFile[] = [];
  const sfzFiles: InputFile[] = [];
  let done = 0;
  const step = () => options.progress?.(++done, files.length);
  for (const f of files) {
    const kind = fileKind(f.path);
    switch (kind) {
      case 'wav':
      case 'aiff':
      case 'encoded':
      case 'unknown':
        if (kind === 'unknown') {
          // A sound file with a name that doesn't say so (GUID names in packs): look at its first bytes.
          const head = f.size >= 12 ? (await f.bytes().catch(() => new Uint8Array())).subarray(0, 12) : new Uint8Array();
          const k = fileKind('', head);
          if (k !== 'wav' && k !== 'aiff' && k !== 'sf2') {
            out.skipped.push({ path: f.path, reason: UNKNOWN_MESSAGE });
            step();
            break;
          }
          if (k === 'sf2') {
            await readFont(f, out);
            step();
            break;
          }
        }
        audio.push(f);
        break;
      case 'sfz':
        sfzFiles.push(f);
        break;
      case 'sf2':
        await readFont(f, out);
        step();
        break;
      case 'style':
      case 'pad':
        try {
          const bytes = await f.bytes();
          const isMidi = bytes.length >= 4 && bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64;
          if (!isMidi)
            out.skipped.push({
              path: f.path,
              reason: kind === 'pad' ? 'This Multi Pad file isn’t one Lumora Producer can read.' : 'This style file is damaged or isn’t a Yamaha style.',
            });
          else out.styles.push({ path: f.path, name: niceName(baseName(f.path)), kind, bytes });
        } catch (err) {
          out.skipped.push({ path: f.path, reason: message(err) });
        }
        step();
        break;
      case 'registration':
        out.skipped.push({ path: f.path, reason: await registrationReason(f) });
        step();
        break;
      case 'voice':
        out.skipped.push({ path: f.path, reason: VOICE_MESSAGE });
        step();
        break;
      case 'locked':
        out.skipped.push({ path: f.path, reason: LOCKED_MESSAGE });
        step();
        break;
      default:
        step();
    }
  }

  // Read every audio file once (an SFZ and a folder may share them).
  const items = new Map<string, Item>();
  for (const f of audio) {
    try {
      if (f.size > MAX_AUDIO_FILE) throw new SoundFileError('This sound file is too big to import.');
      items.set(f.path, await readItem(f, await f.bytes()));
    } catch (err) {
      out.skipped.push({ path: f.path, reason: message(err) });
    }
    step();
  }

  // SFZ instruments, and the audio files they use (taken out of their folders' instruments).
  const usedBySfz = new Set<string>();
  for (const f of sfzFiles) {
    try {
      if (f.size > MAX_SFZ_TEXT) throw new SoundFileError('This SFZ file is too big.');
      const res = sfzInstrument(f.path, new TextDecoder().decode(await f.bytes()), items);
      res.used.forEach((p) => usedBySfz.add(p));
      out.instruments.push(res.instrument);
      out.notes.push(...res.notes.map((n) => `${baseName(f.path)}: ${n}`));
    } catch (err) {
      out.skipped.push({ path: f.path, reason: message(err) });
    }
    step();
  }

  // The rest, folder by folder.
  const folders = new Map<string, Item[]>();
  for (const it of items.values()) {
    if (usedBySfz.has(it.path)) continue;
    const d = dirOf(it.path);
    folders.set(d, [...(folders.get(d) ?? []), it]);
  }
  for (const [dir, list] of folders) {
    const res = folderInstruments(dir, list, options.naming);
    out.instruments.push(...res.instruments);
    out.notes.push(...res.notes);
  }
  return out;
}

async function readFont(f: InputFile, out: Analysis) {
  try {
    if (f.size > MAX_SOUNDFONT) throw new SoundFileError('This SoundFont is too big to import.');
    const font = readSf2(await f.bytes(), lastPart(f.path));
    out.instruments.push(...font.instruments);
    out.notes.push(...font.skipped.map((s) => `${lastPart(f.path)}: ${s}`));
  } catch (err) {
    out.skipped.push({ path: f.path, reason: message(err) });
  }
}

export function message(err: unknown): string {
  if (err instanceof SoundFileError) return err.message;
  if (err instanceof Error && /quota|memory|allocation/i.test(err.message)) return 'Not enough memory to read this file here.';
  return 'This file could not be read. It may be damaged.';
}

// ---- Instruments from a folder of samples ------------------------------------------

/** Velocity layers on one key range: each layer's range runs halfway to the next. */
function layer(list: Item[], keyLo: number, keyHi: number, root: (it: Item) => number, sampleIndex: (it: Item) => number, notes: { dupes: number }): Region[] {
  const byVel = new Map<number, Item>();
  const noVel: Item[] = [];
  for (const it of [...list].sort((a, b) => (a.hints.take ?? 1) - (b.hints.take ?? 1))) {
    const v = it.hints.velocity;
    if (v === undefined) noVel.push(it);
    else if (byVel.has(v)) notes.dupes++;
    else byVel.set(v, it);
  }
  // Files with no velocity in the name: the only layer when no file has one; extra takes otherwise.
  if (noVel.length) {
    if (byVel.size === 0) byVel.set(127, noVel[0]!);
    notes.dupes += byVel.get(127) === noVel[0] ? noVel.length - 1 : noVel.length;
  }
  const vels = [...byVel.keys()].sort((a, b) => a - b);
  return midpointRanges(vels, 1, 127).map(([vlo, vhi], i) => {
    const it = byVel.get(vels[i]!)!;
    return regionFor(it, keyLo, keyHi, vlo, vhi, root(it), sampleIndex(it));
  });
}

function regionFor(it: Item, lo: number, hi: number, vlo: number, vhi: number, root: number, sample: number): Region {
  const r: Region = { sample, lo, hi, vlo, vhi, root, gain: 1, pan: 0 };
  if (it.info?.loop) r.loop = it.info.loop;
  if (it.info?.inst?.gainDb) r.gain = Math.pow(10, it.info.inst.gainDb / 20);
  return r;
}

function finish(name: string, drums: boolean, regions: Region[], samples: SampleData[], source: string, naming?: Naming): Instrument {
  const category: PsrCategory = drums ? 'Perc & Drum' : (categoryFromName(name) ?? categoryFromName(source) ?? 'Piano');
  const release = DEFAULT_RELEASE[category];
  return {
    name: niceName(name),
    drums,
    category,
    regions: regions.slice(0, MAX_REGIONS).map((r) => ({ ...r, release: r.release ?? release })),
    samples,
    program: DEFAULT_PROGRAM[category],
    source,
    ...(naming ? { naming } : {}),
  };
}

const DRUM_FOLDER = /\b(kit|drums?|perc(ussion)?|beats?|one ?shots?|hits?)\b/i;

/** Build the instruments of one folder's samples. Exported for tests. */
export function folderInstruments(dir: string, list: Item[], forced?: Naming): { instruments: Instrument[]; notes: string[] } {
  const folderName = lastPart(dir);
  const source = dir ? `${folderName}/` : list.length === 1 ? lastPart(list[0]!.path) : 'Chosen files';
  const notes: string[] = [];
  const instruments: Instrument[] = [];

  const ranged = list.filter((it) => it.info?.inst);
  const rest = list.filter((it) => !it.info?.inst);

  // 1. Files that carry their own ranges.
  if (ranged.length) {
    const samples: SampleData[] = [];
    const regions: Region[] = ranged.map((it) => {
      const inst = it.info!.inst!;
      const root = (it.info!.root ?? inst.root) - inst.fineTune / 100;
      samples.push(it.data);
      return regionFor(it, inst.lo, inst.hi, inst.vlo, inst.vhi, root, samples.length - 1);
    });
    const singleKeys = ranged.every((it) => it.info!.inst!.lo === it.info!.inst!.hi);
    const keys = new Set(ranged.map((it) => it.info!.inst!.lo));
    // One key a sample on many keys is a drum kit (Lumora's kits, Expansion Manager drum exports), unless the folder names a melodic sound.
    const melodicName = (categoryFromName(folderName) ?? 'Perc & Drum') !== 'Perc & Drum';
    const drums = DRUM_FOLDER.test(folderName) || (singleKeys && keys.size >= 4 && !melodicName);
    instruments.push(finish(folderName || commonStem(ranged) || 'Imported sound', drums, regions, samples, source));
  }

  // 2. A drum folder: files named for drums, on their keys.
  const drumNamed = rest.filter((it) => it.hints.drum !== undefined && !it.hints.note);
  const isKit = rest.length >= 2 && (drumNamed.length >= Math.ceil(rest.length / 2) || (DRUM_FOLDER.test(folderName) && !rest.some((it) => it.hints.note)));
  if (isKit) {
    const naming = forced ?? pickNaming(rest.map((it) => ({ hints: it.hints, ...(it.info?.root !== undefined ? { root: it.info.root } : {}) })));
    const byKey = new Map<number, Item[]>();
    const taken = new Set<number>();
    const place = (want: number | undefined): number => {
      if (want !== undefined) {
        if (!taken.has(want)) return want;
        for (const d of [-1, 1, -2, 2, -3, 3]) if (want + d >= 0 && want + d <= 127 && !taken.has(want + d)) return want + d;
      }
      for (let k = 60; k < 128; k++) if (!taken.has(k)) return k;
      for (let k = 59; k >= 0; k--) if (!taken.has(k)) return k;
      return 60;
    };
    // Same drum and velocity markings (Kick_v40, Kick_v100) share a key: group by stem first.
    const stems = new Map<string, Item[]>();
    for (const it of rest) {
      const k = it.hints.stem.toLowerCase();
      stems.set(k, [...(stems.get(k) ?? []), it]);
    }
    for (const group of stems.values()) {
      const first = group[0]!;
      const key = place(keyOf(first.hints, naming) ?? first.hints.drum ?? drumKeyFor(first.hints.stem));
      taken.add(key);
      byKey.set(key, group);
    }
    const samples: SampleData[] = [];
    const index = new Map<Item, number>();
    const sampleIndex = (it: Item) => {
      let i = index.get(it);
      if (i === undefined) {
        samples.push(it.data);
        index.set(it, (i = samples.length - 1));
      }
      return i;
    };
    const dupes = { dupes: 0 };
    const regions: Region[] = [];
    for (const [key, group] of [...byKey].sort((a, b) => a[0] - b[0])) regions.push(...layer(group, key, key, () => key, sampleIndex, dupes));
    if (dupes.dupes) notes.push(`${folderName || 'Drums'}: ${dupes.dupes} extra take${dupes.dupes === 1 ? '' : 's'} left out.`);
    instruments.push(finish(folderName || 'Drum kit', true, regions, samples, source));
    return { instruments, notes };
  }

  // 3. Multisamples: files with a root key, grouped by what's left of their names.
  const naming = forced ?? pickNaming(rest.map((it) => ({ hints: it.hints, ...(it.info?.root !== undefined ? { root: it.info.root } : {}) })));
  const rootOf = (it: Item, n: Naming): number | undefined => it.info?.root ?? keyOf(it.hints, n);
  const pitched = rest.filter((it) => rootOf(it, naming) !== undefined);
  const singles = rest.filter((it) => rootOf(it, naming) === undefined);
  const byStem = new Map<string, Item[]>();
  for (const it of pitched) {
    const k = it.hints.stem.toLowerCase().replace(/\d+$/, '').trim();
    byStem.set(k, [...(byStem.get(k) ?? []), it]);
  }
  const build = (group: Item[], n: Naming, name: string): Instrument => {
    const samples: SampleData[] = [];
    const index = new Map<Item, number>();
    const sampleIndex = (it: Item) => {
      let i = index.get(it);
      if (i === undefined) {
        samples.push(it.data);
        index.set(it, (i = samples.length - 1));
      }
      return i;
    };
    const byRoot = new Map<number, Item[]>();
    for (const it of group) {
      const r = rootOf(it, n)!;
      const k = Math.round(r);
      byRoot.set(k, [...(byRoot.get(k) ?? []), it]);
    }
    const roots = [...byRoot.keys()].sort((a, b) => a - b);
    const dupes = { dupes: 0 };
    const regions: Region[] = [];
    midpointRanges(roots, 0, 127).forEach(([lo, hi], i) => {
      regions.push(...layer(byRoot.get(roots[i]!)!, lo, hi, (it) => rootOf(it, n)!, sampleIndex, dupes));
    });
    if (dupes.dupes) notes.push(`${name}: ${dupes.dupes} extra take${dupes.dupes === 1 ? '' : 's'} left out.`);
    const usesNames = group.some((it) => it.info?.root === undefined && it.hints.note);
    const inst = finish(name, false, regions, samples, source, usesNames ? n : undefined);
    if (usesNames) {
      const other: Naming = n === 'yamaha' ? 'scientific' : 'yamaha';
      // Flipping only makes sense when every note still fits on the keyboard the other way.
      if (group.every((it) => it.info?.root !== undefined || keyOf(it.hints, other) !== undefined)) inst.flipped = () => build(group, other, name);
    }
    return inst;
  };
  const stemsList = [...byStem];
  for (const [stem, group] of stemsList) {
    const name = stemsList.length === 1 && folderName ? folderName : group[0]!.hints.stem || stem || folderName || 'Imported sound';
    instruments.push(build(group, naming, niceName(name)));
  }

  // 4. Anything else: an instrument each, played from C3 (or, named for a drum, on its drum key).
  for (const it of singles) {
    const name = niceName(baseName(it.path));
    if (it.hints.drum !== undefined) {
      instruments.push(finish(name, true, [regionFor(it, it.hints.drum, it.hints.drum, 1, 127, it.hints.drum, 0)], [it.data], lastPart(it.path)));
    } else {
      instruments.push(finish(name, false, [regionFor(it, 0, 127, 1, 127, 60, 0)], [it.data], lastPart(it.path)));
    }
  }
  return { instruments, notes };
}

function commonStem(list: Item[]): string {
  const s = list[0]?.hints.stem ?? '';
  return list.every((it) => it.hints.stem === s) ? s : '';
}

// ---- SFZ ---------------------------------------------------------------------------

function sfzInstrument(path: string, text: string, items: Map<string, Item>): { instrument: Instrument; used: string[]; notes: string[] } {
  const sfz = readSfz(text);
  const dir = dirOf(path);
  const lower = new Map<string, Item>();
  const byBase = new Map<string, Item[]>();
  for (const [p, it] of items) {
    lower.set(normalizePath(p).toLowerCase(), it);
    const b = lastPart(p).toLowerCase();
    byBase.set(b, [...(byBase.get(b) ?? []), it]);
  }
  const find = (sample: string): Item | undefined => {
    const full = normalizePath(dir ? `${dir}/${sample}` : sample).toLowerCase();
    const hit = lower.get(full);
    if (hit) return hit;
    const same = byBase.get(lastPart(sample).toLowerCase());
    return same?.length === 1 ? same[0] : undefined;
  };
  const samples: SampleData[] = [];
  const index = new Map<Item, number>();
  const regions: Region[] = [];
  const used: string[] = [];
  let missing = 0;
  const notes = [...sfz.warnings];
  for (const r of sfz.regions) {
    const it = find(r.sample);
    if (!it) {
      missing++;
      continue;
    }
    let i = index.get(it);
    if (i === undefined) {
      samples.push(it.data);
      index.set(it, (i = samples.length - 1));
      used.push(it.path);
    }
    const base: Region = {
      sample: i,
      lo: r.lo,
      hi: r.hi,
      vlo: r.vlo,
      vhi: r.vhi,
      root: r.root - r.tune / 100,
      gain: Math.pow(10, r.volumeDb / 20),
      pan: r.pan / 100,
    };
    if (r.release !== undefined) base.release = r.release;
    if (r.offset !== undefined) base.start = r.offset;
    if (r.end !== undefined) base.end = r.end;
    const fileLoop = it.info?.loop;
    const loops = r.loopMode === 'loop_continuous' || r.loopMode === 'loop_sustain' || (r.loopMode === undefined && fileLoop);
    if (loops) {
      if (r.loopStart !== undefined && r.loopEnd !== undefined) base.loop = [r.loopStart, r.loopEnd];
      else if (fileLoop) base.loop = fileLoop;
    }
    if (r.keytrack === 0 && r.hi > r.lo) {
      for (let k = r.lo; k <= r.hi; k++) regions.push({ ...base, lo: k, hi: k, root: k - r.tune / 100 });
    } else regions.push(base);
  }
  if (!regions.length)
    throw new SoundFileError('The sounds this SFZ file plays weren’t chosen with it. Choose its whole folder (or all its files) and import again.');
  if (missing) notes.push(`${missing} region${missing === 1 ? '' : 's'} left out: their sound files weren’t chosen.`);
  const name = baseName(path);
  const drumsByName = /\b(kit|drums?)\b/i.test(name);
  const allSingle = regions.every((r) => r.lo === r.hi) && new Set(regions.map((r) => r.lo)).size >= 4;
  return {
    instrument: finish(name, drumsByName || (allSingle && regions.every((r) => Math.round(r.root) === r.lo)), regions, samples, lastPart(path)),
    used,
    notes,
  };
}

/** Why a registration bank isn't imported, with the names of its registrations when the file can be read. */
async function registrationReason(f: { bytes(): Promise<Uint8Array> }): Promise<string> {
  try {
    const names = readRgt(await f.bytes())
      .registrations.map(registrationName)
      .filter((n): n is string => !!n);
    if (names.length) return `Registrations: ${names.join(', ')}. ${REGISTRATION_MESSAGE}`;
  } catch {
    // Not a bank Lumora can read: the plain message.
  }
  return REGISTRATION_MESSAGE;
}
