// SFZ instruments: a text file of headers and opcodes that points at audio
// files beside it. Headers <control>, <global>, <master>, <group> set values
// every <region> under them inherits; a region plays one sample. Read here:
//
//   sample, default_path (in <control>), lokey/hikey/key, lovel/hivel,
//   pitch_keycenter, pitch_keytrack (0 = the same pitch on every key),
//   transpose, tune (cents), volume (dB), pan (−100…100), offset/end,
//   loop_mode (no_loop, one_shot, loop_continuous, loop_sustain),
//   loop_start/loop_end (also loopstart/loopend), ampeg_release,
//   note_offset/octave_offset (in <control>), #define $NAME value.
//
// Regions that play on key release (trigger=release), later round-robin
// takes (seq_position > 1) and other key-switched articulations than the
// default are left out: a sampler that plays one sample a note can't use them.
// Key names are SFZ's own: middle C (60) is c4.

import { noteNumber } from './noteNames';
import { MAX_REGIONS, MAX_SFZ_TEXT, SoundFileError } from './types';

export interface SfzRegion {
  /** The sample's path, relative to the .sfz file's folder, with "/" separators. */
  sample: string;
  lo: number;
  hi: number;
  vlo: number;
  vhi: number;
  root: number;
  /** Cents, with transpose included. */
  tune: number;
  keytrack: number;
  volumeDb: number;
  pan: number;
  offset?: number;
  end?: number;
  loopMode?: 'no_loop' | 'one_shot' | 'loop_continuous' | 'loop_sustain';
  loopStart?: number;
  loopEnd?: number;
  release?: number;
}

export interface SfzFile {
  regions: SfzRegion[];
  warnings: string[];
}

type Opcodes = Map<string, string>;

/** A key: a MIDI number or a name like c4, c#4, db4 (SFZ: c4 = 60). */
export function sfzKey(v: string | undefined, noteOffset = 0): number | undefined {
  if (v === undefined) return undefined;
  const t = v.trim();
  if (/^-?\d+$/.test(t)) {
    const n = Number(t) + noteOffset;
    return n >= -1 && n <= 127 ? n : undefined;
  }
  const m = /^([a-g])(#|b|♯|♭)?(-?\d)$/i.exec(t);
  if (!m) return undefined;
  const n = noteNumber(m[1]!, m[2] ?? '', Number(m[3]), 'scientific');
  return n === null ? undefined : n + noteOffset;
}

function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '');
}

export function readSfz(input: string): SfzFile {
  if (input.length > MAX_SFZ_TEXT) throw new SoundFileError('This SFZ file is too big.');
  const warnings: string[] = [];
  const defines = new Map<string, string>();
  const lines: string[] = [];
  for (const raw of stripComments(input.replace(/\r\n?/g, '\n')).split('\n')) {
    const def = /^\s*#define\s+(\$\w+)\s+(.+?)\s*$/.exec(raw);
    if (def) {
      defines.set(def[1]!, def[2]!);
      continue;
    }
    if (/^\s*#include\b/.test(raw)) {
      warnings.push('This SFZ file includes other files; only what is in it is read.');
      continue;
    }
    lines.push(raw);
  }
  let text = lines.join('\n');
  // Longest names first, so $VEL10 isn't taken for $VEL followed by 10.
  for (const [k, v] of [...defines].sort((a, b) => b[0].length - a[0].length)) text = text.split(k).join(v);

  const control: Opcodes = new Map();
  let global: Opcodes = new Map();
  let master: Opcodes = new Map();
  let group: Opcodes = new Map();
  const raw: Opcodes[] = [];
  let header = '';
  let current: Opcodes | null = null;

  // Tokens: <header> or name=value, where a value runs up to the next name= or header
  // (sample paths can have spaces in them).
  const re = /<(\w+)>|([A-Za-z0-9_]+)=/g;
  const marks: { at: number; end: number; header?: string; name?: string }[] = [];
  for (let m = re.exec(text); m; m = re.exec(text))
    marks.push({ at: m.index, end: m.index + m[0].length, ...(m[1] ? { header: m[1].toLowerCase() } : { name: m[2]!.toLowerCase() }) });
  if (!marks.some((x) => x.header === 'region')) throw new SoundFileError('This SFZ file has no regions.');
  marks.forEach((mk, i) => {
    if (mk.header) {
      header = mk.header;
      if (header === 'region') {
        current = new Map([...global, ...master, ...group]);
        raw.push(current);
      } else if (header === 'group') current = group = new Map();
      else if (header === 'master') {
        current = master = new Map();
        group = new Map();
      } else if (header === 'global') {
        current = global = new Map();
        master = new Map();
        group = new Map();
      } else if (header === 'control') current = control;
      else current = null; // <curve>, <effect>, <midi>, <sample>: not used here
      return;
    }
    const next = marks[i + 1]?.at ?? text.length;
    let value = text.slice(mk.end, next);
    // A value ends at a line break unless it is a sample path; a path is trimmed.
    value = mk.name === 'sample' || mk.name === 'default_path' ? value.split('\n')[0]!.trim() : (value.trim().split(/\s+/)[0] ?? '');
    current?.set(mk.name!, value);
  });
  if (raw.length > MAX_REGIONS) throw new SoundFileError('This SFZ file has too many regions.');

  const defaultPath = (control.get('default_path') ?? '').replace(/\\/g, '/');
  const noteOffset = Number(control.get('note_offset') ?? 0) + 12 * Number(control.get('octave_offset') ?? 0) || 0;
  const num = (m: Opcodes, k: string, d: number) => {
    const v = m.get(k);
    const n = v === undefined ? NaN : Number(v);
    return Number.isFinite(n) ? n : d;
  };
  const regions: SfzRegion[] = [];
  let dropped = 0;
  for (const m of raw) {
    const sample = m.get('sample');
    if (!sample) continue;
    if ((m.get('trigger') ?? 'attack') !== 'attack' && m.get('trigger') !== 'first' && m.get('trigger') !== 'legato') {
      dropped++;
      continue;
    }
    if (num(m, 'seq_position', 1) > 1) {
      dropped++;
      continue;
    }
    const swLast = sfzKey(m.get('sw_last'), noteOffset);
    const swDefault = sfzKey(m.get('sw_default'), noteOffset);
    if (swLast !== undefined && swDefault !== undefined && swLast !== swDefault) {
      dropped++;
      continue;
    }
    if (sample.startsWith('*')) {
      // A built-in waveform (*sine, *saw): no file to play.
      dropped++;
      continue;
    }
    const key = sfzKey(m.get('key'), noteOffset);
    const lo = sfzKey(m.get('lokey'), noteOffset) ?? key ?? 0;
    const hi = sfzKey(m.get('hikey'), noteOffset) ?? key ?? 127;
    if (lo < 0 || hi > 127 || lo > hi) continue;
    const root = sfzKey(m.get('pitch_keycenter'), noteOffset) ?? key ?? 60;
    const vlo = Math.max(1, Math.min(127, num(m, 'lovel', 1)));
    const vhi = Math.max(1, Math.min(127, num(m, 'hivel', 127)));
    if (vlo > vhi) continue;
    const loopMode = (m.get('loop_mode') ?? m.get('loopmode')) as SfzRegion['loopMode'] | undefined;
    const r: SfzRegion = {
      sample: (defaultPath + sample).replace(/\\/g, '/').replace(/^\.\//, ''),
      lo,
      hi,
      vlo,
      vhi,
      root: Math.max(0, Math.min(127, root)),
      tune: num(m, 'tune', 0) + 100 * num(m, 'transpose', 0),
      keytrack: num(m, 'pitch_keytrack', 100),
      volumeDb: Math.max(-144, Math.min(24, num(m, 'volume', 0))),
      pan: Math.max(-100, Math.min(100, num(m, 'pan', 0))),
    };
    const offset = num(m, 'offset', NaN);
    if (offset > 0) r.offset = Math.floor(offset);
    const end = num(m, 'end', NaN);
    if (end > 0) r.end = Math.floor(end) + 1;
    if (loopMode && ['no_loop', 'one_shot', 'loop_continuous', 'loop_sustain'].includes(loopMode)) r.loopMode = loopMode;
    const ls = num(m, 'loop_start', num(m, 'loopstart', NaN));
    const le = num(m, 'loop_end', num(m, 'loopend', NaN));
    if (ls >= 0 && le > ls) {
      r.loopStart = Math.floor(ls);
      r.loopEnd = Math.floor(le) + 1;
    }
    const rel = num(m, 'ampeg_release', NaN);
    if (rel >= 0) r.release = Math.min(10, rel);
    regions.push(r);
  }
  if (dropped) warnings.push(`${dropped} release, round-robin or key-switch region${dropped === 1 ? '' : 's'} left out.`);
  if (!regions.length) throw new SoundFileError('This SFZ file has no regions that play a sample.');
  return { regions, warnings };
}
