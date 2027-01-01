// Lumora Synth's parameters, for the preset editor: one table (SYNTH_PARAMS)
// with every parameter's type, range, unit and default; versioned JSON for
// preset files; and renderPreview for a quick look at a sound without a
// running AudioContext.
//
// A preset is a plain object (Patch, patch.ts): JSON.stringify(serializePatch(p))
// is a preset file, parsePatch(JSON.parse(text)) reads one back (checked and
// clamped to the table's ranges, missing values filled from the defaults).

import { DEFAULT_FILTER, FX_KINDS, GRAIN_MODES, GRAIN_SHAPES, GRAIN_SNAPS, MOD_SOURCES, WAVES, adsr, osc, type FxUnit, type FxUnitKind, type Grain, type ModRoute, type Patch, type SynthFx, SYNTH_FX } from './patch';
import { FX_PARAMS, fxValue } from './fxchain';
import { targetInfo } from './mod';
import { WARPS, WAVETABLE_IDS } from './wavetables';
import { renderNote, type Rendered, type SampleProvider } from './render';

/** The version of the Patch format. Raise it when a change needs old files converted (see parsePatch). */
export const PATCH_VERSION = 2;

export type ParamType = 'number' | 'int' | 'enum' | 'bool';

export interface ParamSpec {
  /** Path in the Patch; `osc[]` and `lfo[]` are per oscillator and per LFO. */
  path: string;
  type: ParamType;
  min?: number;
  max?: number;
  /** Values of an enum. */
  values?: readonly (string | number)[];
  default: number | string | boolean;
  unit: '' | 'Hz' | 's' | 'ms' | 'semitones' | 'cents' | 'octaves' | 'dB' | 'x' | 'beats' | '%';
  /** Shown as a logarithmic knob (frequencies, times). */
  log?: boolean;
  /** Changed on notes that are already sounding (applyLive in play.ts); otherwise from the next note. */
  live?: boolean;
  /** Plain-English label for the editor. */
  label: string;
}

const n = (path: string, label: string, min: number, max: number, def: number, unit: ParamSpec['unit'] = '', extra: Partial<ParamSpec> = {}): ParamSpec => ({
  path,
  type: 'number',
  min,
  max,
  default: def,
  unit,
  label,
  ...extra,
});
const e = (path: string, label: string, values: readonly (string | number)[], def: string | number): ParamSpec => ({ path, type: 'enum', values, default: def, unit: '', label });

/** Every parameter of a Patch. Ranges are what the engine plays well; the generator stays inside them. */
export const SYNTH_PARAMS: readonly ParamSpec[] = [
  // Oscillators (1-16 in all, counting the unison voices; see MAX_OSCILLATORS).
  e('osc[].wave', 'Wave', WAVES, 'saw'),
  n('osc[].semi', 'Transpose', -24, 24, 0, 'semitones', { type: 'int' }),
  n('osc[].cents', 'Fine', -100, 100, 0, 'cents'),
  n('osc[].level', 'Level', 0, 1, 1),
  n('osc[].unison', 'Unison', 1, 16, 1, '', { type: 'int' }),
  n('osc[].detune', 'Detune', 0, 200, 0, 'cents'),
  n('osc[].spread', 'Stereo spread', 0, 1, 0),
  n('osc[].drift', 'Analog drift', 0, 12, 0, 'cents'),
  n('osc[].fm.ratio', 'FM ratio', 0.25, 16, 1, 'x'),
  n('osc[].fm.index', 'FM amount', 0, 12, 0),
  n('osc[].fm.sustain', 'FM sustain', 0, 1, 1),
  n('osc[].fm.decay', 'FM decay', 0.005, 10, 0.5, 's', { log: true }),
  n('osc[].pwm.width', 'Pulse width', 0.05, 0.5, 0.5),
  n('osc[].pwm.depth', 'PWM depth', 0, 0.45, 0),
  n('osc[].pwm.rate', 'PWM rate', 0.05, 20, 0.5, 'Hz', { log: true }),
  e('osc[].table', 'Wavetable', ['', ...WAVETABLE_IDS], ''),
  n('osc[].pos', 'Position', 0, 1, 0, '%'),
  e('osc[].warp', 'Warp', WARPS, 'none'),
  n('osc[].warpAmt', 'Warp amount', 0, 1, 0, '%'),
  n('osc[].blend', 'Unison blend', 0, 1, 0.5, '%'),
  n('osc[].pan', 'Pan', -1, 1, 0),
  e('sub.wave', 'Sub wave', ['sine', 'triangle', 'square'], 'sine'),
  n('sub.level', 'Sub level', 0, 1, 0),
  e('sub.octave', 'Sub octave', [1, 2], 1),
  n('noise.level', 'Noise', 0, 1, 0),
  n('noise.decay', 'Noise decay (0: held)', 0, 10, 0, 's'),
  // Filter
  e('filter.type', 'Filter', ['lp', 'hp', 'bp', 'notch', 'comb', 'formant', 'off'], 'lp'),
  e('filter.slope', 'Slope', [12, 24], 12),
  n('filter.cutoff', 'Cutoff', 20, 20000, 20000, 'Hz', { log: true, live: true }),
  n('filter.res', 'Resonance', 0, 1, 0, '', { live: true }),
  n('filter.drive', 'Drive', 0, 1, 0),
  n('filter.keytrack', 'Key tracking', 0, 1, 0, '', { live: true }),
  n('filter.env', 'Envelope amount', -6, 8, 0, 'octaves'),
  n('filter.vel', 'Velocity to cutoff', 0, 4, 0, 'octaves', { live: true }),
  n('filter.vowel', 'Vowel', 0, 1, 0),
  // Envelopes
  n('fenv.a', 'Filter attack', 0, 20, 0.005, 's', { log: true }),
  n('fenv.d', 'Filter decay', 0.001, 20, 0.4, 's', { log: true }),
  n('fenv.s', 'Filter sustain', 0, 1, 0.4),
  n('fenv.r', 'Filter release', 0.001, 20, 0.3, 's', { log: true }),
  n('amp.a', 'Attack', 0, 20, 0.005, 's', { log: true }),
  n('amp.d', 'Decay', 0.001, 20, 0.2, 's', { log: true }),
  n('amp.s', 'Sustain', 0, 1, 1),
  n('amp.r', 'Release', 0.001, 20, 0.3, 's', { log: true }),
  n('menv.a', 'Env 3 attack', 0, 20, 0.005, 's', { log: true }),
  n('menv.d', 'Env 3 decay', 0.001, 20, 0.5, 's', { log: true }),
  n('menv.s', 'Env 3 sustain', 0, 1, 0),
  n('menv.r', 'Env 3 release', 0.001, 20, 0.3, 's', { log: true }),
  n('pitch.semis', 'Pitch envelope', -48, 48, 0, 'semitones'),
  n('pitch.time', 'Pitch envelope time', 0, 30, 0, 's', { log: true }),
  { path: 'pitch.rise', type: 'bool', default: false, unit: '', label: 'Riser (climb instead of fall)' },
  // LFOs (up to 4)
  e('lfo[].target', 'LFO target', ['pitch', 'filter', 'amp', 'pan'], 'filter'),
  e('lfo[].shape', 'LFO shape', ['sine', 'triangle', 'square', 'saw', 'ramp', 'custom', 'random'], 'sine'),
  { path: 'lfo[].steps', type: 'bool', default: false, unit: '', label: 'Steps (hold each point)' },
  { path: 'lfo[].free', type: 'bool', default: false, unit: '', label: 'Free running' },
  n('lfo[].rate', 'LFO rate', 0.01, 40, 1, 'Hz', { log: true, live: true }),
  n('lfo[].beats', 'LFO sync (beats per cycle, 0: free)', 0, 64, 0, 'beats'),
  n('lfo[].depth', 'LFO depth (cents, octaves or share by target)', 0, 1200, 0),
  n('lfo[].delay', 'LFO delay', 0, 10, 0, 's'),
  // Voice
  n('glide', 'Glide', 0, 2, 0, 's'),
  { path: 'mono', type: 'bool', default: false, unit: '', label: 'Mono' },
  e('fx', 'Effect', ['', ...SYNTH_FX], ''),
  n('gain', 'Output gain', 0, 64, 1, 'x', { live: true }),
  n('volume', 'Volume', 0, 1, 1, '', { live: true }),
  n('pan', 'Pan', -1, 1, 0, '', { live: true }),
  n('voices', 'Voices (0: no limit)', 0, 32, 0, '', { type: 'int' }),
  { path: 'legato', type: 'bool', default: false, unit: '', label: 'Legato' },
  // The granular engine (grainDsp.ts)
  n('grain.position', 'Position', 0, 1, 0.3, '%', { live: true }),
  n('grain.scan', 'Scan speed', -2, 2, 0, 'x', { live: true }),
  n('grain.spray', 'Spray', 0, 1, 0.05, '%', { live: true }),
  n('grain.size', 'Grain size', 5, 500, 80, 'ms', { log: true, live: true }),
  n('grain.density', 'Density', 1, 100, 20, '', { log: true, live: true }),
  e('grain.shape', 'Grain shape', GRAIN_SHAPES, 'smooth'),
  e('grain.mode', 'Pitch', GRAIN_MODES, 'key'),
  n('grain.semi', 'Transpose', -24, 24, 0, 'semitones', { type: 'int', live: true }),
  n('grain.pitchSpray', 'Pitch spray', 0, 2400, 0, 'cents', { live: true }),
  e('grain.snap', 'Snap', GRAIN_SNAPS, 'off'),
  n('grain.spread', 'Stereo spread', 0, 1, 0.5, '%', { live: true }),
  n('grain.reverse', 'Reverse', 0, 1, 0, '%', { live: true }),
  { path: 'grain.freeze', type: 'bool', default: false, unit: '', label: 'Freeze', live: true },
  n('grain.level', 'Level', 0, 1, 0.8, '%', { live: true }),
];

const SPEC = new Map(SYNTH_PARAMS.map((p) => [p.path, p]));

/** The spec of a parameter path (`osc[].level`), for the editor's knobs. */
export function paramSpec(path: string): ParamSpec | undefined {
  return SPEC.get(path);
}

/** A preset file. */
export interface PresetFile {
  format: 'lumora-synth';
  version: number;
  name?: string;
  patch: Patch;
}

/** The Patch as a preset file (a deep copy, with nothing undefined in it). */
export function serializePatch(p: Patch, name?: string): PresetFile {
  return { format: 'lumora-synth', version: PATCH_VERSION, ...(name ? { name } : {}), patch: JSON.parse(JSON.stringify(p)) };
}

/** A Patch with every value at its default (one saw oscillator, filter open). */
export function defaultPatch(): Patch {
  return { osc: [osc('saw')], filter: { ...DEFAULT_FILTER }, fenv: adsr(0.005, 0.4, 0.4, 0.3), amp: adsr(0.005, 0.2, 1, 0.3), lfo: [], glide: 0, mono: false, gain: 1 };
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);

function num(o: Obj, key: string, path: string): number {
  const s = SPEC.get(path)!;
  const v = o[key];
  const d = s.default as number;
  if (typeof v !== 'number' || !Number.isFinite(v)) return d;
  let x = Math.min(s.max ?? Infinity, Math.max(s.min ?? -Infinity, v));
  if (s.type === 'int') x = Math.round(x);
  return x;
}

function pick<T>(o: Obj, key: string, path: string): T {
  const s = SPEC.get(path)!;
  return (s.values!.includes(o[key] as string) ? o[key] : s.default) as T;
}

function section(o: Obj, key: string, prefix: string, fields: string[]): Obj {
  const src = isObj(o[key]) ? (o[key] as Obj) : {};
  const out: Obj = {};
  for (const f of fields) {
    const s = SPEC.get(`${prefix}.${f}`)!;
    out[f] = s.type === 'enum' ? pick(src, f, s.path) : s.type === 'bool' ? !!src[f] : num(src, f, s.path);
  }
  return out;
}

/**
 * Read a preset file (or a bare Patch): unknown values are dropped, numbers
 * clamped to SYNTH_PARAMS' ranges, missing ones set to their defaults. Throws
 * on a file from a newer version of the app.
 */
export function parsePatch(input: unknown): Patch {
  let raw: unknown = input;
  let version = PATCH_VERSION;
  if (isObj(input) && input.format === 'lumora-synth') {
    const v = typeof input.version === 'number' ? input.version : 1;
    if (v > PATCH_VERSION) throw new Error('This preset was made by a newer version of Lumora Producer.');
    raw = input.patch;
    version = v;
  }
  raw = migrate(raw, version);
  if (!isObj(raw)) throw new Error('Not a synth preset.');
  const o = raw;
  const oscs = (Array.isArray(o.osc) ? o.osc : []).filter(isObj).slice(0, 8).map((x) => {
    const r = section({ x }, 'x', 'osc[]', ['wave', 'semi', 'cents', 'level', 'unison', 'detune', 'spread', 'drift']) as unknown as Patch['osc'][number];
    if (isObj(x.fm)) r.fm = section(x, 'fm', 'osc[].fm', ['ratio', 'index', 'sustain', 'decay']) as unknown as NonNullable<typeof r.fm>;
    if (isObj(x.pwm)) r.pwm = section(x, 'pwm', 'osc[].pwm', ['width', 'depth', 'rate']) as unknown as NonNullable<typeof r.pwm>;
    if (!r.drift) delete r.drift;
    // The Sound Designer's oscillator settings (kept only when set).
    if (typeof x.table === 'string' && (WAVETABLE_IDS as readonly string[]).includes(x.table)) {
      r.table = x.table;
      r.pos = num(x, 'pos', 'osc[].pos');
    }
    if (typeof x.warp === 'string' && x.warp !== 'none' && (WARPS as readonly string[]).includes(x.warp)) {
      r.warp = x.warp as NonNullable<typeof r.warp>;
      r.warpAmt = num(x, 'warpAmt', 'osc[].warpAmt');
    }
    if (typeof x.blend === 'number') r.blend = num(x, 'blend', 'osc[].blend');
    if (typeof x.pan === 'number' && x.pan !== 0) r.pan = num(x, 'pan', 'osc[].pan');
    return r;
  });
  const p: Patch = {
    // A preset may be recorded layers alone (no oscillators).
    osc: Array.isArray(o.osc) ? oscs : defaultPatch().osc,
    filter: section(o, 'filter', 'filter', ['type', 'slope', 'cutoff', 'res', 'drive', 'keytrack', 'env', 'vel']) as unknown as Patch['filter'],
    fenv: section(o, 'fenv', 'fenv', ['a', 'd', 's', 'r']) as unknown as Patch['fenv'],
    amp: section(o, 'amp', 'amp', ['a', 'd', 's', 'r']) as unknown as Patch['amp'],
    lfo: (Array.isArray(o.lfo) ? o.lfo : []).filter(isObj).slice(0, 4).map((x) => {
      const l = section({ x }, 'x', 'lfo[]', ['target', 'shape', 'rate', 'beats', 'depth', 'delay']) as unknown as Patch['lfo'][number];
      if (!l.beats) delete l.beats;
      if (Array.isArray(x.points)) {
        const pts = x.points.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).slice(0, 64).map((v) => Math.max(-1, Math.min(1, v)));
        if (pts.length >= 2) l.points = pts;
      }
      if (x.steps === true) l.steps = true;
      if (x.free === true) l.free = true;
      if (x.route === 'none') l.route = 'none';
      return l;
    }),
    glide: num(o, 'glide', 'glide'),
    mono: !!o.mono,
    gain: num(o, 'gain', 'gain'),
  };
  if (isObj(o.sub)) p.sub = section(o, 'sub', 'sub', ['wave', 'level', 'octave']) as unknown as Patch['sub'];
  if (isObj(o.noise)) p.noise = section(o, 'noise', 'noise', ['level', 'decay']) as unknown as Patch['noise'];
  if (isObj(o.pitch)) {
    p.pitch = section(o, 'pitch', 'pitch', ['semis', 'time', 'rise']) as unknown as NonNullable<Patch['pitch']>;
    if (!p.pitch.rise) delete p.pitch.rise;
  }
  if (Array.isArray(o.chord)) p.chord = o.chord.filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).slice(0, 6).map((x) => Math.max(-24, Math.min(24, Math.round(x))));
  if (Array.isArray(o.layers))
    p.layers = o.layers
      .filter(isObj)
      .filter((l) => typeof l.sound === 'string' && /^s-[a-z0-9-]+$/.test(l.sound))
      .slice(0, 3)
      .map((l) => ({ sound: l.sound as string, level: typeof l.level === 'number' ? Math.max(0, Math.min(2, l.level)) : 1, semi: typeof l.semi === 'number' ? Math.round(Math.max(-24, Math.min(24, l.semi))) : 0 }));
  if (typeof o.fx === 'string' && (SYNTH_FX as readonly string[]).includes(o.fx)) p.fx = o.fx as SynthFx;
  if (p.filter.vowel === 0 && !(isObj(o.filter) && typeof o.filter.vowel === 'number')) delete p.filter.vowel;
  // Patch version 2: the Sound Designer's settings (each kept only when set).
  if (isObj(o.menv)) p.menv = section(o, 'menv', 'menv', ['a', 'd', 's', 'r']) as unknown as NonNullable<Patch['menv']>;
  if (Array.isArray(o.mod)) p.mod = parseRoutes(o.mod);
  if (Array.isArray(o.macros))
    p.macros = o.macros
      .filter(isObj)
      .slice(0, 4)
      .map((m, i) => ({ name: typeof m.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 24) : `Macro ${i + 1}`, value: typeof m.value === 'number' && Number.isFinite(m.value) ? Math.max(0, Math.min(1, m.value)) : 0 }));
  if (Array.isArray(o.chain)) p.chain = parseChain(o.chain);
  if (typeof o.voices === 'number' && o.voices > 0) p.voices = num(o, 'voices', 'voices');
  if (o.legato === true) p.legato = true;
  if (typeof o.volume === 'number') p.volume = num(o, 'volume', 'volume');
  if (typeof o.pan === 'number' && o.pan !== 0) p.pan = num(o, 'pan', 'pan');
  if (isObj(o.grain) && typeof o.grain.source === 'string' && /^(y-[a-z0-9-]+([@~][0-9.]+)?|s-[a-z0-9-]+|au-[A-Za-z0-9-]+)$/.test(o.grain.source)) {
    const g = section(o, 'grain', 'grain', ['position', 'scan', 'spray', 'size', 'density', 'shape', 'mode', 'semi', 'pitchSpray', 'snap', 'spread', 'reverse', 'level']) as unknown as Grain;
    g.source = o.grain.source.slice(0, 80);
    if (typeof o.grain.name === 'string' && o.grain.name.trim()) g.name = o.grain.name.trim().slice(0, 60);
    if (o.grain.freeze === true) g.freeze = true;
    p.grain = g;
  }
  return p;
}

/** Routes of the matrix: a known source, a known target and an amount -1..1 (32 at most). */
export function parseRoutes(list: unknown[]): ModRoute[] {
  return list
    .filter(isObj)
    .filter((r) => typeof r.source === 'string' && (MOD_SOURCES as readonly string[]).includes(r.source) && typeof r.target === 'string' && !!targetInfo(r.target))
    .slice(0, 32)
    .map((r) => ({
      source: r.source as ModRoute['source'],
      target: r.target as string,
      amount: typeof r.amount === 'number' && Number.isFinite(r.amount) ? Math.max(-1, Math.min(1, r.amount)) : 0,
      ...(r.off === true ? { off: true } : {}),
    }));
}

/** Units of the effects chain: known kinds, settings clamped to their ranges (12 at most). */
export function parseChain(list: unknown[]): FxUnit[] {
  return list
    .filter(isObj)
    .filter((u) => typeof u.kind === 'string' && (FX_KINDS as readonly string[]).includes(u.kind))
    .slice(0, 12)
    .map((u) => {
      const kind = u.kind as FxUnitKind;
      const raw = isObj(u.params) ? (u.params as Record<string, number>) : {};
      const unit: FxUnit = { kind, on: u.on !== false, mix: typeof u.mix === 'number' && Number.isFinite(u.mix) ? Math.max(0, Math.min(1, u.mix)) : 1, params: {} };
      for (const s of FX_PARAMS[kind]) unit.params[s.key] = fxValue({ ...unit, params: raw }, s.key);
      return unit;
    });
}

/**
 * Bring a patch of an older version up to this one. Version 1 (the first
 * library) has nothing to convert: every setting version 2 added is optional
 * and a patch without it plays exactly as before. A later version adds its
 * step here.
 */
export function migrate(raw: unknown, from: number): unknown {
  let x = raw;
  if (from < 2 && isObj(x)) {
    // 1 -> 2: LFO shapes and filter types only grew; unison could go up to 7 and still can.
    x = { ...x };
  }
  return x;
}

/**
 * One note of `params` rendered without an AudioContext (the reference
 * renderer, render.ts): held for `ms` milliseconds, then its release. Recorded
 * layers sound only when `layers` provides them. Fast enough for a preview
 * button or a waveform thumbnail (about 30x real time for a typical preset).
 */
export function renderPreview(params: Patch, note = 60, ms = 1500, opts: { velocity?: number; sampleRate?: number; bpm?: number; layers?: SampleProvider } = {}): Rendered {
  const hold = Math.max(0.01, ms / 1000);
  const tail = Math.min(4, Math.max(0.05, params.amp.r * 2.5));
  return renderNote(params, note, opts.velocity ?? 0.8, { sampleRate: opts.sampleRate ?? 44100, seconds: hold + tail, hold, bpm: opts.bpm, layers: opts.layers });
}

// The modulation matrix and effects chain types live in patch.ts (played by play.ts, mod.ts and fxchain.ts).
export type { ModSource, ModRoute, FxUnitKind, FxUnit } from './patch';
