// Lumora Synth, played by the browser: builds the Web Audio nodes of one note
// of a patch (patch.ts) inside the engine's voice, so the engine releases,
// steals and cleans it up like any other note. Everything is the browser's own
// native nodes (band-limited oscillators, biquad filters, gains), so 16 notes
// of a thick stack stay light on the processor, and it all works the same in
// an OfflineAudioContext (rendering a WAV file) as live.
//
// The Sound Designer's additions (patch version 2) are made only when a patch
// uses them, so the library's presets build exactly the nodes they did before:
// wavetable oscillators (a position that moves crossfades the table's frames),
// warps, unison blend and per-oscillator pan, notch, comb and formant filters,
// the modulation matrix (mod.ts: each moving source is one node per note, each
// route one gain into the target's AudioParam), a voice limit and legato.

import type { Adsr } from '../voice';
import { mtof } from '../voice';
import {
  adsr,
  baseCutoff,
  driveAmount,
  envAmount,
  filterQ,
  lfoRate,
  unisonShape,
  unisonVoice,
  unisonVoiceLevel,
  type Filter,
  type Lfo,
  type ModRoute,
  type ModSource,
  type Osc,
  type Patch,
  type Wave,
} from './patch';
import { fixedDelta, isNativeShape, lfoCycle, lfoCyclesPerSecond, movingRoutes, noteRandom, routesTo, targetInfo, RANDOM_STEPS, type NoteValues } from './mod';
import { NOISE_SECONDS, noiseSamples, series, unisonPhase } from './waves';
import { frameWeight, movingFrames, quantPos, tableSeries } from './wavetables';
import { makeGrainNote, type GrainNote } from './grainNode';
import { grainSource } from './grainSources';
import type { GrainParamName } from './grainWorklet';

/**
 * What the synth needs of the engine's voice (audio/voice.ts): the nodes it
 * makes are kept by the voice, its sources are stopped with it, and its
 * envelopes are released with it.
 */
export interface SynthHost {
  readonly ctx: BaseAudioContext;
  /** Where the note's sound goes. Swapped for a moment while a recorded layer is added. */
  out: AudioNode;
  /** When the note starts. */
  readonly t: number;
  naturalEnd: number | undefined;
  /** When the voice's sources stop (Infinity while held). */
  readonly stopTime: number;
  gain(value: number): GainNode;
  filter(type: BiquadFilterType, freq: number, q?: number): BiquadFilterNode;
  panner(pan: number): StereoPannerNode | null;
  /** Keep a node made here, to disconnect with the voice. */
  node<T extends AudioNode>(n: T): T;
  /** Keep a source made here that has been started, to stop with the voice. */
  track<T extends AudioScheduledSourceNode>(s: T): T;
  /** An envelope on `param`, released with the voice. */
  envelope(param: AudioParam, base: number, peak: number, sustain: number, env: Adsr): unknown;
  release(t: number): number;
}

/** Adds a recorded sound's note to a host (the sampler's playSample); false when it isn't loaded. */
export type LayerPlayer = (host: SynthHost, sound: string, pitch: number, vel: number) => boolean;

// ---- Things made once per audio context --------------------------------------------

interface Shared {
  waves: Map<string, PeriodicWave>;
  noise?: AudioBuffer;
  curves: Map<number | string, Float32Array>;
  lfoBuffers: Map<string, AudioBuffer>;
}

const shared = new WeakMap<BaseAudioContext, Shared>();

function sharedFor(ctx: BaseAudioContext): Shared {
  let s = shared.get(ctx);
  if (!s) shared.set(ctx, (s = { waves: new Map(), curves: new Map(), lfoBuffers: new Map() }));
  return s;
}

function periodicWave(ctx: BaseAudioContext, wave: Exclude<Wave, 'noise'>, phase: number): PeriodicWave {
  const s = sharedFor(ctx);
  const key = `${wave}@${phase}`;
  let w = s.waves.get(key);
  if (!w) {
    const { real, imag } = series(wave, phase);
    w = ctx.createPeriodicWave(real, imag, { disableNormalization: true });
    s.waves.set(key, w);
  }
  return w;
}

/** A wavetable oscillator's wave at `pos` (bent by its warp, turned by `phase`). */
function tableWave(ctx: BaseAudioContext, o: Osc, pos: number, phase: number): PeriodicWave | undefined {
  const s = sharedFor(ctx);
  const warp = o.warp ?? 'none';
  const amt = o.warpAmt ?? 0;
  const key = `t:${o.table}@${quantPos(pos)}|${warp}:${amt.toFixed(2)}|${phase}`;
  let w = s.waves.get(key);
  if (!w) {
    const sr = tableSeries(o.table!, pos, warp, amt, phase);
    if (!sr) return undefined;
    w = ctx.createPeriodicWave(sr.real, sr.imag, { disableNormalization: true });
    if (s.waves.size > 3000) s.waves.clear();
    s.waves.set(key, w);
  }
  return w;
}

function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const s = sharedFor(ctx);
  if (!s.noise) {
    const data = noiseSamples(ctx.sampleRate);
    const b = ctx.createBuffer(1, data.length, ctx.sampleRate);
    b.getChannelData(0).set(data);
    s.noise = b;
  }
  return s.noise;
}

/** Points of the drive curve. */
export const CURVE_POINTS = 2049;

/** The drive's curve: tanh, normalized so full scale in is full scale out. */
export function driveCurve(k: number): Float32Array {
  const c = new Float32Array(CURVE_POINTS);
  const norm = Math.tanh(k);
  for (let i = 0; i < CURVE_POINTS; i++) {
    const x = (i / (CURVE_POINTS - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) / norm;
  }
  return c;
}

function curveFor(ctx: BaseAudioContext, k: number): Float32Array {
  const s = sharedFor(ctx);
  let c = s.curves.get(k);
  if (!c) s.curves.set(k, (c = driveCurve(k)));
  return c;
}

/** The weight curve of frame `j` (a WaveShaper from the position signal, 0..1 across the table). */
function weightCurve(ctx: BaseAudioContext, positions: readonly number[], j: number): Float32Array {
  const s = sharedFor(ctx);
  const key = `w:${positions.join(',')}:${j}`;
  let c = s.curves.get(key);
  if (!c) {
    const n = 1025;
    c = new Float32Array(n);
    // The shaper reads -1..1; positions live on 0..1 (below 0 is the first frame).
    for (let i = 0; i < n; i++) c[i] = frameWeight(positions, j, (i / (n - 1)) * 2 - 1);
    s.curves.set(key, c);
  }
  return c;
}

// ---- Glide, one note at a time, and the voice limit ------------------------------------

interface Held {
  host: SynthHost;
  pitch: number;
  t: number;
}

/** The last note of each mono or gliding preset, per audio context. */
const lastNote = new WeakMap<BaseAudioContext, Map<string, Held>>();
/** The notes of each preset with a voice limit, per audio context. */
const sounding = new WeakMap<BaseAudioContext, Map<string, Held[]>>();

// ---- The player's controls (mod wheel, aftertouch, pitch bend) and the macros -------------

export type Controller = 'modwheel' | 'aftertouch' | 'bend';
const controllerValues: Record<Controller, number> = { modwheel: 0, aftertouch: 0, bend: 0 };
const controllers = new Map<BaseAudioContext, Partial<Record<Controller, ConstantSourceNode>>>();
const isLive = (ctx: BaseAudioContext) => 'baseLatency' in ctx;

/** One signal per context for a control of the player's (a file render plays them at rest). */
function controllerSource(ctx: BaseAudioContext, c: Controller): ConstantSourceNode {
  let m = controllers.get(ctx);
  if (!m) {
    m = {};
    if (isLive(ctx)) controllers.set(ctx, m);
  }
  let s = m[c];
  if (!s) {
    s = ctx.createConstantSource();
    s.offset.value = isLive(ctx) ? controllerValues[c] : 0;
    s.start(ctx.currentTime);
    m[c] = s;
  }
  return s;
}

/** Move a control of the player's: mod wheel and aftertouch 0-1, pitch bend -1..1 (every sounding note follows). */
export function setController(c: Controller, value: number) {
  const v = Math.max(c === 'bend' ? -1 : 0, Math.min(1, value));
  controllerValues[c] = v;
  for (const [ctx, m] of controllers) {
    if ((ctx as AudioContext).state === 'closed') {
      controllers.delete(ctx);
      continue;
    }
    m[c]?.offset.setTargetAtTime(v, ctx.currentTime, 0.01);
  }
}

export function controllerValue(c: Controller): number {
  return controllerValues[c];
}

const macroSources = new WeakMap<BaseAudioContext, Map<string, ConstantSourceNode[]>>();

/** Macro `i` of preset `id` on `ctx`: one signal per preset, so turning the knob moves every note. */
function macroSource(ctx: BaseAudioContext, id: string, i: number, value: number): ConstantSourceNode {
  let m = macroSources.get(ctx);
  if (!m) macroSources.set(ctx, (m = new Map()));
  let list = m.get(id);
  if (!list) m.set(id, (list = []));
  let s = list[i];
  if (!s) {
    s = ctx.createConstantSource();
    s.offset.value = value;
    s.start(ctx.currentTime);
    list[i] = s;
  }
  return s;
}

/**
 * Macro `i` of preset `id` on `ctx` as a value to move over time (automation):
 * the signal every note of the preset follows. Undefined when it isn't made
 * yet and `create` is false.
 */
export function macroParam(ctx: BaseAudioContext, id: string, i: number, value: number, create = true): AudioParam | undefined {
  const made = macroSources.get(ctx)?.get(id)?.[i];
  if (made || create) return (made ?? macroSource(ctx, id, i, value)).offset;
  return undefined;
}

const grainOffsets = new WeakMap<BaseAudioContext, Map<string, Map<string, ConstantSourceNode>>>();

/**
 * A granular sound's knob `key` (a GrainParamName) on `ctx` as a value to
 * move over time (automation): a signal every note of preset `id` adds to
 * its own value (0: the knob as it is). Undefined when it isn't made yet and
 * `create` is false.
 */
export function grainParam(ctx: BaseAudioContext, id: string, key: string, create = true): AudioParam | undefined {
  let m = grainOffsets.get(ctx);
  let s = m?.get(id)?.get(key);
  if (s || !create) return s?.offset;
  if (!m) grainOffsets.set(ctx, (m = new Map()));
  let byKey = m.get(id);
  if (!byKey) m.set(id, (byKey = new Map()));
  s = ctx.createConstantSource();
  s.offset.value = 0;
  s.start(ctx.currentTime);
  byKey.set(key, s);
  return s.offset;
}

// ---- One note ------------------------------------------------------------------------

const OSC_TYPE: Record<string, OscillatorType> = { sine: 'sine' };

/** An LFO's signal (-1..1), started with the note: the browser's oscillator for the plain shapes, a looped buffer for the rest. */
function lfoSignal(h: SynthHost, l: Lfo, live?: LiveNote, seed = 1): AudioScheduledSourceNode {
  if (isNativeShape(l)) {
    const o = h.ctx.createOscillator();
    o.type = l.shape === 'saw' ? 'sawtooth' : (l.shape as OscillatorType);
    o.frequency.value = lfoRate(l);
    o.start(h.t);
    live?.lfos.push({ lfo: l, osc: o });
    return h.track(o);
  }
  const ctx = h.ctx;
  const s = sharedFor(ctx);
  const n = l.shape === 'random' ? RANDOM_STEPS * 64 : 2048;
  const key = `${l.shape}:${l.steps ? 1 : 0}:${(l.points ?? []).map((x) => x.toFixed(3)).join(',')}:${l.shape === 'random' ? seed : 0}`;
  let b = s.lfoBuffers.get(key);
  if (!b) {
    b = ctx.createBuffer(1, n, ctx.sampleRate);
    b.getChannelData(0).set(lfoCycle(l, n, seed));
    if (s.lfoBuffers.size > 200) s.lfoBuffers.clear();
    s.lfoBuffers.set(key, b);
  }
  const src = ctx.createBufferSource();
  src.buffer = b;
  src.loop = true;
  const cps = lfoCyclesPerSecond(l, lfoRate(l));
  src.playbackRate.value = cps * b.duration;
  // A free-running LFO is where it would be had it run since the context started.
  const offset = l.free ? ((h.t * cps) % 1) * b.duration : 0;
  src.start(h.t, offset);
  live?.lfos.push({ lfo: l, buf: src });
  return h.track(src);
}

// ---- Live changes on sounding notes (for the editor) ----------------------------------------------
// The cheap ones are made on notes that are already sounding: the filter, levels, pan, the LFO rates,
// the matrix's amounts and the macros. Everything else applies from the next note.

interface LiveNote {
  host: SynthHost;
  pitch: number;
  vel: number;
  filter: Filter;
  filters: { node: BiquadFilterNode; stages: number }[];
  /** The Sound Designer's filter types: set cutoff and resonance (key tracking and velocity included). */
  retune?: (f: Filter, now: number) => void;
  lfos: { lfo: IndexedLfo; osc?: OscillatorNode; buf?: AudioBufferSourceNode }[];
  level?: GainNode;
  /** Each oscillator's level gains, with the share of the oscillator's level each carries. */
  oscs: { node: AudioParam; k: number }[][];
  sub?: GainNode;
  noise?: GainNode;
  volume?: GainNode;
  pan?: StereoPannerNode;
  /** The matrix's gains, by route index: how far amount 1 moves the target there. */
  routes: { index: number; gain: GainNode; scale: number }[];
  /** The granular engine's node, and the part of each of its values fixed for the note (velocity, key, random). */
  grain?: { note: GrainNote; fixed: Partial<Record<GrainParamName, number>> };
}

const liveNotes = new WeakMap<BaseAudioContext, Map<string, Set<LiveNote>>>();

/** A change to a sounding note: a parameter path of SYNTH_PARAMS (params.ts) and its new value. */
export type LiveChange =
  | { path: 'filter.cutoff' | 'filter.res' | 'filter.keytrack' | 'filter.vel'; value: number }
  | { path: 'gain' | 'sub.level' | 'noise.level' | 'volume' | 'pan'; value: number }
  | { path: 'lfo.rate'; index: number; value: number }
  | { path: 'osc.level'; index: number; value: number }
  | { path: 'mod.amount'; index: number; value: number }
  | { path: 'macro'; index: number; value: number }
  | { path: 'grain'; key: GrainParamName; value: number };

/** The paths applyLive changes on sounding notes (the rest apply from the next note). */
export const LIVE_PATHS: readonly string[] = [
  'filter.cutoff',
  'filter.res',
  'filter.keytrack',
  'filter.vel',
  'gain',
  'lfo.rate',
  'osc.level',
  'sub.level',
  'noise.level',
  'volume',
  'pan',
  'mod.amount',
  'macro',
  'grain',
];

/**
 * Change the sounding notes of preset `id` on `ctx` (smoothly, 15 ms): `gain`
 * is the new output gain (Patch.gain). Returns the number of notes changed.
 */
export function applyLive(ctx: BaseAudioContext, id: string, change: LiveChange): number {
  const now = ctx.currentTime;
  if (change.path === 'macro') {
    const s = macroSources.get(ctx)?.get(id)?.[change.index];
    s?.offset.setTargetAtTime(change.value, now, 0.015);
  }
  const set = liveNotes.get(ctx)?.get(id);
  if (!set) return 0;
  let n = 0;
  for (const note of [...set]) {
    if (note.host.stopTime + 0.05 < now) {
      set.delete(note);
      continue;
    }
    n++;
    const to = (p: AudioParam | undefined, v: number) => p?.setTargetAtTime(v, now, 0.015);
    switch (change.path) {
      case 'gain':
        to(note.level?.gain, change.value);
        break;
      case 'sub.level':
        to(note.sub?.gain, change.value);
        break;
      case 'noise.level':
        to(note.noise?.gain, change.value);
        break;
      case 'volume':
        to(note.volume?.gain, change.value);
        break;
      case 'pan':
        to(note.pan?.pan, change.value);
        break;
      case 'osc.level':
        for (const g of note.oscs[change.index] ?? []) to(g.node, change.value * g.k);
        break;
      case 'mod.amount':
        for (const r of note.routes) if (r.index === change.index) to(r.gain.gain, change.value * r.scale);
        break;
      case 'macro':
        break;
      case 'grain':
        if (note.grain) to(note.grain.note.param(change.key), change.value + (note.grain.fixed[change.key] ?? 0));
        break;
      case 'lfo.rate':
        note.lfos.forEach((l) => {
          if (l.lfo.index !== change.index) return;
          const rate = lfoRate({ ...l.lfo, rate: change.value, beats: undefined });
          if (l.osc) to(l.osc.frequency, rate);
          if (l.buf?.buffer) to(l.buf.playbackRate, lfoCyclesPerSecond(l.lfo, rate) * l.buf.buffer.duration);
        });
        break;
      default: {
        const key = change.path.slice('filter.'.length) as 'cutoff' | 'res' | 'keytrack' | 'vel';
        note.filter = { ...note.filter, [key]: change.value };
        if (note.retune) {
          note.retune(note.filter, now);
          break;
        }
        const cutoff = baseCutoff(note.filter, note.pitch, note.vel);
        const q = filterQ(note.filter);
        for (const { node, stages } of note.filters) {
          node.frequency.setTargetAtTime(cutoff, now, 0.015);
          node.Q.setTargetAtTime(note.filter.type === 'bp' ? q : stages === 2 ? q / 2 : q, now, 0.015);
        }
      }
    }
  }
  return n;
}

function registerLive(ctx: BaseAudioContext, id: string, note: LiveNote) {
  let byId = liveNotes.get(ctx);
  if (!byId) liveNotes.set(ctx, (byId = new Map()));
  let set = byId.get(id);
  if (!set) byId.set(id, (set = new Set()));
  // Forget notes that have ended (kept small without timers).
  const now = ctx.currentTime;
  for (const old of set) if (old.host.stopTime + 0.05 < now) set.delete(old);
  set.add(note);
}

/** The LFO's depth through a gain, faded in after its delay. */
function lfoDepth(h: SynthHost, l: Lfo, depth: number): GainNode {
  const g = h.gain(l.delay > 0 ? 0 : depth);
  if (l.delay > 0) {
    g.gain.setValueAtTime(0, h.t);
    g.gain.setValueAtTime(0, h.t + l.delay);
    g.gain.linearRampToValueAtTime(depth, h.t + l.delay + 0.4);
  }
  return g;
}

// ---- The modulation matrix of one note -------------------------------------------------------

/** An LFO with its place in the patch (so a live rate change finds it). */
type IndexedLfo = Lfo & { index?: number };

class Matrix {
  private readonly signals = new Map<ModSource, AudioNode | null>();
  readonly note: NoteValues;
  constructor(
    private readonly h: SynthHost,
    private readonly id: string,
    private readonly patch: Patch,
    private readonly live: LiveNote,
    vel: number,
    pitch: number,
    private readonly env1: Adsr,
    private readonly env2: Adsr,
  ) {
    const random = (patch.mod ?? []).some((r) => r.source === 'random' && !r.off) ? noteRandom() : 0;
    this.note = { velocity: vel, pitch, random };
  }

  /** The note-long part of `target`'s modulation (cents or knob units). */
  fixed(target: string): number {
    return this.patch.mod ? fixedDelta(this.patch, target, this.note) : 0;
  }

  moves(target: string): boolean {
    return !!this.patch.mod && movingRoutes(this.patch, target).length > 0;
  }

  /** The moving source's signal (made once per note). */
  private signal(s: ModSource): AudioNode | null {
    if (this.signals.has(s)) return this.signals.get(s)!;
    const h = this.h;
    let node: AudioNode | null = null;
    const env = (e: Adsr) => {
      const c = h.track(h.ctx.createConstantSource());
      c.offset.value = 0;
      h.envelope(c.offset, 0, 1, e.s, e);
      c.start(h.t);
      return c;
    };
    if (s === 'env1') node = env(this.env1);
    else if (s === 'env2') node = env(this.env2);
    else if (s === 'env3') node = env(this.patch.menv ?? adsr(0.005, 0.5, 0, 0.3));
    else if (s === 'lfo1' || s === 'lfo2' || s === 'lfo3') {
      const i = Number(s.slice(3)) - 1;
      const l = this.patch.lfo[i];
      if (l) {
        const src = lfoSignal(h, { ...l, index: i } as IndexedLfo, this.live, Math.floor((this.note.random + 1) * 1000) + 1);
        const g = lfoDepth(h, l, 1);
        src.connect(g);
        node = g;
        this.lfoNodes[i] = src;
      }
    } else if (s === 'modwheel' || s === 'aftertouch' || s === 'bend') node = controllerSource(h.ctx, s);
    else if (s.startsWith('macro')) {
      const i = Number(s.slice(5)) - 1;
      node = macroSource(h.ctx, this.id, i, this.patch.macros?.[i]?.value ?? 0);
    }
    this.signals.set(s, node);
    return node;
  }

  /** The matrix's LFO sources made for this note (their rate can be a target too). */
  readonly lfoNodes: (AudioScheduledSourceNode | undefined)[] = [];

  /**
   * Connect the moving routes to `target` into `params`: amount × the
   * target's range × `scale` (scale turns knob units into the param's).
   */
  connect(target: string, params: AudioParam | AudioParam[], scale = 1) {
    if (!this.patch.mod) return;
    const info = targetInfo(target);
    if (!info) return;
    const list = Array.isArray(params) ? params : [params];
    this.patch.mod.forEach((r: ModRoute, index) => {
      if (r.off || r.target !== target || r.amount === 0) return;
      const src = this.signal(r.source);
      if (!src) return;
      const k = info.range * scale;
      const g = this.h.gain(r.amount * k);
      src.connect(g);
      for (const p of list) g.connect(p);
      this.live.routes.push({ index, gain: g, scale: k });
    });
  }
}

/**
 * Add one note of `patch` to `h` (`vel` 0-1). `id` keys glide and mono
 * notes. Returns false when nothing could be made (a recorded layer that
 * isn't loaded yet, and nothing else).
 */
export function playSynth(h: SynthHost, id: string, patch: Patch, pitch: number, vel: number, layer?: LayerPlayer): boolean {
  const ctx = h.ctx;
  const t = h.t;
  let made = 0;
  const live: LiveNote = { host: h, pitch, vel, filter: patch.filter, filters: [], lfos: [], oscs: [], routes: [] };

  // Glide from the note before, and cut it when the preset plays one note at a time.
  let from: number | undefined;
  let legato = false;
  if (patch.mono || patch.glide > 0) {
    let notes = lastNote.get(ctx);
    if (!notes) lastNote.set(ctx, (notes = new Map()));
    const before = notes.get(id);
    if (before && before.t < t && t < before.host.stopTime + 0.03) {
      if (patch.glide > 0 && before.pitch !== pitch) from = before.pitch;
      if (patch.mono && t < before.host.stopTime) {
        // Legato: the key before is still down, so this note carries on from it (no new attack).
        if (patch.legato && before.host.stopTime === Infinity) legato = true;
        before.host.release(t);
      }
    }
    notes.set(id, { host: h, pitch, t });
  }
  // A voice limit: the oldest note of this preset makes room.
  if (patch.voices && patch.voices > 0 && !patch.mono) {
    let byId = sounding.get(ctx);
    if (!byId) sounding.set(ctx, (byId = new Map()));
    const list = (byId.get(id) ?? []).filter((n) => n.host.stopTime > t);
    while (list.length >= patch.voices) list.shift()!.host.release(t);
    list.push({ host: h, pitch, t });
    byId.set(id, list);
  }
  const ampEnv: Adsr = legato ? { ...patch.amp, a: 0.003, d: 0.003 } : patch.amp;
  const filterEnv: Adsr = legato ? { ...patch.fenv, a: 0.003, d: 0.003 } : patch.fenv;
  const mx = new Matrix(h, id, patch, live, vel, pitch, ampEnv, filterEnv);

  // Everything before the filter is summed here (stereo when the stack is spread).
  const sum = h.gain(1);

  // Pitch modulation shared by every oscillator: the pitch envelope and pitch LFOs (cents, into detune).
  const detuneInputs: AudioNode[] = [];
  if (patch.pitch && patch.pitch.semis !== 0 && patch.pitch.time > 0) {
    const c = h.track(ctx.createConstantSource());
    const cents = patch.pitch.semis * 100;
    if (patch.pitch.rise) {
      c.offset.setValueAtTime(0, t);
      c.offset.linearRampToValueAtTime(cents, t + patch.pitch.time);
    } else {
      c.offset.setValueAtTime(cents, t);
      c.offset.setTargetAtTime(0, t, patch.pitch.time / 4);
    }
    c.start(t);
    detuneInputs.push(c);
  }
  // Pitch bend: two semitones either way on every oscillator (live only; a render plays it at rest).
  if (patch.mod && isLive(ctx)) {
    const bend = h.gain(200);
    controllerSource(ctx, 'bend').connect(bend);
    detuneInputs.push(bend);
  }
  patch.lfo.forEach((l, i) => {
    if (l.target !== 'pitch' || l.depth === 0 || l.route === 'none') return;
    const g = lfoDepth(h, l, l.depth);
    lfoSignal(h, { ...l, index: i } as IndexedLfo, live).connect(g);
    detuneInputs.push(g);
  });

  const glideTime = legato && patch.glide <= 0 ? 0.02 : patch.glide;

  /** A band-limited oscillator at `semis` over the note (gliding from the note before). */
  const oscillator = (wave: Exclude<Wave, 'noise'> | PeriodicWave, semis: number, cents: number, phase: number): OscillatorNode => {
    const o = ctx.createOscillator();
    if (typeof wave !== 'string') o.setPeriodicWave(wave);
    else if (OSC_TYPE[wave] && phase === 0) o.type = OSC_TYPE[wave]!;
    else o.setPeriodicWave(periodicWave(ctx, wave as Exclude<Wave, 'noise'>, phase));
    const f = mtof(pitch + semis);
    if (from !== undefined && glideTime > 0) {
      o.frequency.setValueAtTime(mtof(from + semis), t);
      o.frequency.exponentialRampToValueAtTime(f, t + glideTime);
    } else o.frequency.value = f;
    o.detune.value = cents;
    for (const d of detuneInputs) d.connect(o.detune);
    o.start(t);
    return h.track(o);
  };

  // Paths to the sum by pan position (unison voices on the same side share one).
  const sides = new Map<string, AudioNode>();
  const toSide = (pan: number, level: number, key: string, into: AudioNode = sum, oi = -1, k = 0): AudioNode => {
    const p = Math.round(pan * 10) / 10;
    const kk = `${key}|${p}|${level.toFixed(4)}`;
    let g = sides.get(kk);
    if (!g) {
      const gain = h.gain(level);
      const pn = p !== 0 ? h.panner(p) : null;
      if (pn) {
        gain.connect(pn);
        pn.connect(into);
      } else gain.connect(into);
      sides.set(kk, (g = gain));
      if (oi >= 0) (live.oscs[oi] ??= []).push({ node: gain.gain, k });
    }
    return g;
  };

  const notes = patch.chord && patch.chord.length > 0 ? patch.chord : [0];
  const chordLevel = 1 / Math.sqrt(notes.length);
  // Oscillator FM from the next oscillator (the "FM" warp): its wave at its pitch, made once per note.
  const fmFrom = (oi: number): AudioNode | null => {
    const src = patch.osc[(oi + 1) % patch.osc.length];
    if (!src || patch.osc.length < 2 || src.wave === 'noise') return null;
    const w = src.table ? tableWave(ctx, src, src.pos ?? 0, 0) : undefined;
    return oscillator(w ?? (src.wave as Exclude<Wave, 'noise'>), src.semi, src.cents, 0);
  };
  patch.osc.forEach((o, oi) => {
    const levelKey = `osc.${oi}.level`;
    const routed = mx.moves(levelKey) || mx.fixed(levelKey) !== 0;
    if (o.level <= 0 && !routed) return;
    if (o.wave === 'noise' && !o.table) return;
    // The oscillator's own bus when its level is modulated or it has a place of its own in the stereo field.
    let bus: AudioNode = sum;
    const panKey = `osc.${oi}.pan`;
    if (routed || o.pan || mx.moves(panKey) || mx.fixed(panKey)) {
      const lv = h.gain(o.level + mx.fixed(levelKey));
      mx.connect(levelKey, lv.gain);
      let head: AudioNode = lv;
      const pn = o.pan || mx.moves(panKey) || mx.fixed(panKey) ? h.panner(Math.max(-1, Math.min(1, (o.pan ?? 0) + mx.fixed(panKey)))) : null;
      if (pn) {
        mx.connect(panKey, pn.pan);
        lv.connect(pn);
        head = pn;
      }
      head.connect(sum);
      bus = lv;
      (live.oscs[oi] ??= []).push({ node: lv.gain, k: 1 });
    }
    const ownLevel = bus !== sum;
    // Pitch, fine tune and unison detune from the matrix (cents).
    const pitchKey = `osc.${oi}.semi`;
    const centsKey = `osc.${oi}.cents`;
    const fixedCents = mx.fixed(pitchKey) + mx.fixed(centsKey);
    // Every oscillator of this one (all its voices), for the routes to its pitch.
    const oscDetunes: AudioParam[] = [];
    const detuneKey = `osc.${oi}.detune`;
    const detuneFixed = mx.fixed(detuneKey);
    const detuneMoves = mx.moves(detuneKey);
    // Wavetable position: fixed for the note, or frames crossfaded by a moving position.
    const posKey = `osc.${oi}.pos`;
    const pos = (o.pos ?? 0) + mx.fixed(posKey);
    const posMoves = !!o.table && mx.moves(posKey);
    let frames: number[] = [];
    let weights: AudioNode[] = [];
    if (posMoves) {
      frames = movingFrames(o.table!, Math.max(2, Math.min(8, Math.floor(32 / Math.max(1, o.unison)))));
      const p = h.track(ctx.createConstantSource());
      p.offset.value = Math.max(0, Math.min(1, pos));
      p.start(t);
      mx.connect(posKey, p.offset);
      weights = frames.map((_x, j) => {
        const ws = h.node(ctx.createWaveShaper());
        ws.curve = weightCurve(ctx, frames, j) as Float32Array<ArrayBuffer>;
        p.connect(ws);
        return ws;
      });
    }
    const fmWarp = o.warp === 'fm' && ((o.warpAmt ?? 0) > 0 || mx.moves(`osc.${oi}.warpAmt`)) ? fmFrom(oi) : null;
    for (const n of notes) {
      for (let u = 0; u < o.unison; u++) {
        const uv = unisonVoice(o, u);
        const voiceOscs: OscillatorNode[] = [];
        const cents = o.cents + uv.cents + fixedCents + (unisonShape(o, u) / 2) * detuneFixed;
        const phase = unisonPhase(o.table ? 'saw' : o.wave, u);
        const lvl = (ownLevel ? unisonVoiceLevel(o, u) / Math.max(1e-6, o.level) : unisonVoiceLevel(o, u)) * chordLevel;
        const dest = toSide(uv.pan, lvl, `${oi}`, bus, ownLevel ? -1 : oi, lvl / Math.max(1e-6, o.level));
        // What sounds (the oscillator, or each frame's oscillator through its weight) and the oscillators to modulate.
        const srcs: AudioNode[] = [];
        const carriers: OscillatorNode[] = [];
        if (o.table && posMoves) {
          frames.forEach((fp, j) => {
            const w = tableWave(ctx, o, fp, phase);
            if (!w) return;
            const osc = oscillator(w, o.semi + n, cents, phase);
            const g = h.gain(0);
            weights[j]!.connect(g.gain);
            osc.connect(g);
            srcs.push(g);
            carriers.push(osc);
          });
        } else {
          const w = o.table ? tableWave(ctx, o, pos, phase) : undefined;
          const osc = oscillator(w ?? (o.wave as Exclude<Wave, 'noise'>), o.semi + n, cents, phase);
          srcs.push(osc);
          carriers.push(osc);
        }
        if (carriers.length === 0) continue;
        const carrier = carriers[0]!;
        voiceOscs.push(...carriers);
        if (o.fm && (o.fm.index > 0 || mx.moves(`osc.${oi}.fm.index`))) {
          // Two-operator FM: a sine modulator swinging the carrier's frequency by index × its own frequency.
          const ratio = o.fm.ratio;
          const mod = oscillator('sine', o.semi + n + 12 * Math.log2(ratio), cents, 0);
          voiceOscs.push(mod);
          const dev = mtof(pitch + o.semi + n) * ratio;
          const depth = h.gain(0);
          const idx = Math.max(0, o.fm.index + mx.fixed(`osc.${oi}.fm.index`));
          depth.gain.setValueAtTime(idx * dev, t);
          depth.gain.setTargetAtTime(idx * o.fm.sustain * dev, t, Math.max(o.fm.decay, 0.005) / 4);
          mx.connect(`osc.${oi}.fm.index`, depth.gain, dev);
          mod.connect(depth);
          for (const c of carriers) depth.connect(c.frequency);
        }
        if (fmWarp) {
          const f = mtof(pitch + o.semi + n);
          const depth = h.gain(((o.warpAmt ?? 0) + mx.fixed(`osc.${oi}.warpAmt`)) * 8 * f);
          mx.connect(`osc.${oi}.warpAmt`, depth.gain, 8 * f);
          fmWarp.connect(depth);
          for (const c of carriers) depth.connect(c.frequency);
        }
        if (o.pwm && (o.wave === 'saw' || o.wave === 'softsaw') && !o.table) {
          // A pulse from a saw minus the same saw a little later; moving the delay moves the width.
          const f = mtof(pitch + o.semi + n);
          const delay = h.node(ctx.createDelay(0.1));
          delay.delayTime.value = o.pwm.width / f;
          if (o.pwm.depth > 0) {
            const lfo = lfoSignal(h, { target: 'amp', shape: 'triangle', rate: o.pwm.rate, depth: 0, delay: 0 });
            const amt = h.gain(Math.min(o.pwm.depth, o.pwm.width - 0.03) / f);
            lfo.connect(amt);
            amt.connect(delay.delayTime);
          }
          const inv = h.gain(-1);
          carrier.connect(dest);
          carrier.connect(delay);
          delay.connect(inv);
          inv.connect(dest);
        } else for (const s of srcs) s.connect(dest);
        // Unison detune from the matrix: each voice by its place in the spread.
        if (detuneMoves && unisonShape(o, u) !== 0) mx.connect(detuneKey, voiceOscs.map((x) => x.detune), unisonShape(o, u) / 2);
        oscDetunes.push(...voiceOscs.map((x) => x.detune));
        made++;
      }
    }
    mx.connect(pitchKey, oscDetunes);
    mx.connect(centsKey, oscDetunes);
  });

  if (patch.sub && (patch.sub.level > 0 || mx.moves('sub.level'))) {
    const s = oscillator(patch.sub.wave, -12 * patch.sub.octave, 0, 0);
    const g = toSide(0, Math.max(0, patch.sub.level + mx.fixed('sub.level')), 'sub') as GainNode;
    mx.connect('sub.level', g.gain);
    s.connect(g);
    live.sub = g;
    made++;
  }

  const noiseLevel = (patch.noise?.level ?? 0) + patch.osc.filter((o) => o.wave === 'noise' && !o.table).reduce((a, o) => a + o.level, 0);
  if (noiseLevel > 0 || (patch.noise && mx.moves('noise.level'))) {
    const n = ctx.createBufferSource();
    n.buffer = noiseBuffer(ctx);
    n.loop = true;
    n.loopEnd = NOISE_SECONDS;
    n.start(t);
    h.track(n);
    const lv = Math.max(0, noiseLevel + mx.fixed('noise.level'));
    const g = h.gain(lv);
    const decay = patch.noise?.decay ?? 0;
    if (decay > 0) {
      g.gain.setValueAtTime(lv, t);
      g.gain.setTargetAtTime(0, t, decay / 4);
    }
    mx.connect('noise.level', g.gain);
    n.connect(g);
    g.connect(sum);
    live.noise = g;
    made++;
  }

  // The granular engine: grains of a recorded sound, into the same filter and amp.
  const g = patch.grain;
  if (g && (g.level > 0 || mx.moves('grain.level'))) {
    const root = grainSource(g.source)?.root ?? 60;
    const keyCents = (k: number) => (g.mode === 'fixed' ? 0 : (k - root) * 100);
    const fixed: Partial<Record<GrainParamName, number>> = {};
    for (const k of ['position', 'scan', 'spray', 'size', 'density', 'pitchSpray', 'spread', 'reverse', 'level'] as const) fixed[k] = mx.fixed(`grain.${k}`);
    fixed.detune = keyCents(pitch) + mx.fixed('grain.semi');
    const values: Record<GrainParamName, number> = {
      position: g.position + fixed.position!,
      scan: g.scan + fixed.scan!,
      spray: g.spray + fixed.spray!,
      size: g.size + fixed.size!,
      density: g.density + fixed.density!,
      pitchSpray: g.pitchSpray + fixed.pitchSpray!,
      spread: g.spread + fixed.spread!,
      reverse: g.reverse + fixed.reverse!,
      level: g.level + fixed.level!,
      detune: g.semi * 100 + fixed.detune,
      freeze: g.freeze ? 1 : 0,
    };
    const seed = (Math.floor((noteRandom() + 1) * 1e6) * 131 + pitch * 7919) >>> 0;
    const note = makeGrainNote(ctx, g.source, { shape: g.shape, mode: g.mode, snap: g.snap, seed, rootHz: mtof(root) }, values);
    if (note) {
      h.node(note.node);
      const gate = h.track(ctx.createConstantSource());
      gate.offset.value = 1;
      gate.connect(note.node);
      gate.start(t);
      const det = note.param('detune');
      if (from !== undefined && glideTime > 0 && g.mode !== 'fixed') {
        det.setValueAtTime(g.semi * 100 + keyCents(from) + mx.fixed('grain.semi'), t);
        det.linearRampToValueAtTime(values.detune, t + glideTime);
      }
      for (const d of detuneInputs) d.connect(det);
      const lanes = grainOffsets.get(ctx)?.get(id);
      for (const k of ['position', 'scan', 'spray', 'size', 'density', 'pitchSpray', 'spread', 'reverse', 'level'] as const) {
        mx.connect(`grain.${k}`, note.param(k));
        // The sound's automation lanes (grainParam), for every note of it.
        const lane = lanes?.get(k);
        if (lane) {
          // Through a gain of the note's own, let go of with the note.
          const link = h.node(ctx.createGain());
          lane.connect(link);
          link.connect(note.param(k));
        }
      }
      mx.connect('grain.semi', det);
      note.node.connect(sum);
      live.grain = { note, fixed: { ...fixed, detune: fixed.detune } };
      made++;
    }
  }

  // Recorded layers (the bank's samples), into the same filter and amp.
  if (patch.layers && layer) {
    for (const l of patch.layers) {
      const g = h.gain(l.level);
      g.connect(sum);
      const out = h.out;
      h.out = g;
      try {
        if (layer(h, l.sound, pitch + l.semi, vel)) made++;
      } finally {
        h.out = out;
      }
    }
  }
  if (made === 0) return false;

  // Drive and filter. FM at simple ratios puts a partial at 0 Hz (DC): a gentle high pass takes it out.
  let head: AudioNode = sum;
  if (hasFm(patch)) {
    const dc = h.filter('highpass', DC_CUT, DC_Q);
    head.connect(dc);
    head = dc;
  }
  const f = patch.filter;
  if (f.drive > 0) {
    const ws = h.node(ctx.createWaveShaper());
    ws.curve = curveFor(ctx, driveAmount(f)) as Float32Array<ArrayBuffer>;
    ws.oversample = '2x';
    // Into the shaper a little hotter, back out at about the same level.
    const pre = h.gain(0.5 + f.drive);
    const post = h.gain(1 / (0.5 + f.drive * 0.6));
    head.connect(pre);
    pre.connect(ws);
    ws.connect(post);
    head = post;
  }
  const cutoffFixed = mx.fixed('filter.cutoff');
  const resFixed = mx.fixed('filter.res');
  if (f.type === 'lp' || f.type === 'hp' || f.type === 'bp') {
    const type: BiquadFilterType = f.type === 'lp' ? 'lowpass' : f.type === 'hp' ? 'highpass' : 'bandpass';
    const cutoff = baseCutoff(f, pitch, vel) * Math.pow(2, cutoffFixed / 1200);
    const stages = f.slope === 24 ? 2 : 1;
    const rf = resFixed ? { ...f, res: Math.max(0, Math.min(1, f.res + resFixed)) } : f;
    const q = filterQ(rf);
    const filters: BiquadFilterNode[] = [];
    for (let i = 0; i < stages; i++) {
      const bq = h.filter(type, cutoff, f.type === 'bp' ? q : stages === 2 ? q / 2 : q);
      head.connect(bq);
      head = bq;
      filters.push(bq);
      live.filters.push({ node: bq, stages });
    }
    const qScale = f.type === 'bp' ? 11 : stages === 2 ? 9 : 18;
    mx.connect('filter.res', filters.map((b) => b.Q), qScale);
    mx.connect('filter.cutoff', filters.map((b) => b.detune));
    filterMods(h, patch, vel, live, filters.map((b) => b.detune), filterEnv);
  } else if (f.type === 'notch') {
    const cutoff = baseCutoff(f, pitch, vel) * Math.pow(2, cutoffFixed / 1200);
    const stages = f.slope === 24 ? 2 : 1;
    const q = (r: number) => 0.4 + Math.max(0, Math.min(1, r)) * 8;
    const filters: BiquadFilterNode[] = [];
    for (let i = 0; i < stages; i++) {
      const bq = h.filter('notch', cutoff, q(f.res + resFixed));
      head.connect(bq);
      head = bq;
      filters.push(bq);
    }
    live.retune = (nf, now) => {
      for (const b of filters) {
        b.frequency.setTargetAtTime(baseCutoff(nf, pitch, vel) * Math.pow(2, cutoffFixed / 1200), now, 0.015);
        b.Q.setTargetAtTime(q(nf.res + resFixed), now, 0.015);
      }
    };
    mx.connect('filter.res', filters.map((b) => b.Q), 8);
    mx.connect('filter.cutoff', filters.map((b) => b.detune));
    filterMods(h, patch, vel, live, filters.map((b) => b.detune), filterEnv);
  } else if (f.type === 'formant') {
    // Three resonances of a vowel (A to U), shifted by the cutoff (1 kHz: as sung).
    const v = formantFreqs(f.vowel ?? 0);
    const shift = (nf: Filter) => (baseCutoff(nf, pitch, vel) * Math.pow(2, cutoffFixed / 1200)) / 1000;
    const out = h.gain(1);
    const bands = v.map(([freq, amp]) => {
      const bq = h.filter('bandpass', freq * shift(f), 5 + (f.res + resFixed) * 14);
      const g = h.gain(amp * 2.2);
      head.connect(bq);
      bq.connect(g);
      g.connect(out);
      return { bq, freq };
    });
    head = out;
    live.retune = (nf, now) => {
      for (const b of bands) {
        b.bq.frequency.setTargetAtTime(Math.min(ctx.sampleRate * 0.45, b.freq * shift(nf)), now, 0.015);
        b.bq.Q.setTargetAtTime(5 + Math.max(0, Math.min(1, nf.res + resFixed)) * 14, now, 0.015);
      }
    };
    mx.connect('filter.cutoff', bands.map((b) => b.bq.detune));
    filterMods(h, patch, vel, live, bands.map((b) => b.bq.detune), filterEnv);
  } else if (f.type === 'comb') {
    // A comb: the sound plus itself one cycle of the cutoff later (peaks at the cutoff and its harmonics).
    const d = h.node(ctx.createDelay(0.1));
    const fb = h.gain(0);
    const out = h.gain(1);
    const set = (nf: Filter, now: number) => {
      const fc = Math.max(20, Math.min(10000, baseCutoff(nf, pitch, vel) * Math.pow(2, cutoffFixed / 1200)));
      const g = 0.3 + Math.max(0, Math.min(1, nf.res + resFixed)) * 0.68;
      if (now <= 0) {
        d.delayTime.value = 1 / fc;
        fb.gain.value = g;
      } else {
        d.delayTime.setTargetAtTime(1 / fc, now, 0.015);
        fb.gain.setTargetAtTime(g, now, 0.015);
      }
    };
    set(f, 0);
    head.connect(out);
    head.connect(d);
    d.connect(fb);
    fb.connect(out);
    head = out;
    live.retune = set;
  }

  // The amp.
  const amp = h.gain(0);
  h.envelope(amp.gain, 0, 1, ampEnv.s, ampEnv);
  head.connect(amp);
  head = amp;
  if (ampEnv.s === 0) h.naturalEnd = Math.max(h.naturalEnd ?? 0, t + Math.max(ampEnv.a, 0.001) + (Math.max(ampEnv.d, 0.001) / 3) * 7);

  patch.lfo.forEach((l, i) => {
    if (l.depth === 0 || l.route === 'none') return;
    const il = { ...l, index: i } as IndexedLfo;
    if (l.target === 'amp') {
      // Tremolo or a gate: the level swings between 1 and 1 - depth.
      const d = Math.min(1, l.depth);
      const g = h.gain(1 - d / 2);
      const dep = lfoDepth(h, l, d / 2);
      lfoSignal(h, il, live).connect(dep);
      dep.connect(g.gain);
      head.connect(g);
      head = g;
    } else if (l.target === 'pan') {
      const p = h.panner(0);
      if (!p) return;
      const dep = lfoDepth(h, l, Math.min(1, l.depth));
      lfoSignal(h, il, live).connect(dep);
      dep.connect(p.pan);
      head.connect(p);
      head = p;
    }
  });
  // Volume and pan of the Sound Designer (made only when used).
  if (patch.volume !== undefined || mx.moves('volume') || mx.fixed('volume')) {
    const v = h.gain(Math.max(0, (patch.volume ?? 1) + mx.fixed('volume')));
    mx.connect('volume', v.gain);
    head.connect(v);
    head = v;
    live.volume = v;
  }
  if (patch.pan || mx.moves('pan') || mx.fixed('pan')) {
    const p = h.panner(Math.max(-1, Math.min(1, (patch.pan ?? 0) + mx.fixed('pan'))));
    if (p) {
      mx.connect('pan', p.pan);
      head.connect(p);
      head = p;
      live.pan = p;
    }
  }
  // LFO rates moved by the matrix (the matrix's own LFO nodes).
  mx.lfoNodes.forEach((n, i) => {
    if (!n) return;
    const det = (n as OscillatorNode | AudioBufferSourceNode).detune;
    if (det) mx.connect(`lfo.${i}.rate`, det);
  });
  // The preset's output gain (its level in the bank; changed live by the editor).
  const level = h.gain(patch.gain);
  head.connect(level);
  level.connect(h.out);
  live.level = level;
  registerLive(ctx, id, live);
  return true;
}

/** The filter envelope and the filter LFOs of the built-in routes, into the filters' detune (cents). */
function filterMods(h: SynthHost, patch: Patch, vel: number, live: LiveNote, detunes: AudioParam[], fenv: Adsr) {
  const f = patch.filter;
  const amount = envAmount(f, vel) * 1200;
  if (amount !== 0) {
    const c = h.track(h.ctx.createConstantSource());
    c.offset.value = 0;
    h.envelope(c.offset, 0, amount, amount * fenv.s, fenv);
    c.start(h.t);
    for (const d of detunes) c.connect(d);
  }
  patch.lfo.forEach((l, i) => {
    if (l.target !== 'filter' || l.depth === 0 || l.route === 'none') return;
    const g = lfoDepth(h, l, l.depth * 1200);
    lfoSignal(h, { ...l, index: i } as IndexedLfo, live).connect(g);
    for (const d of detunes) g.connect(d);
  });
}

/** The vowels' first three formants (Hz, level), A E I O U; `x` 0-1 slides through them. */
const VOWEL_FORMANTS: [number, number][][] = [
  [
    [800, 1],
    [1150, 0.6],
    [2900, 0.3],
  ],
  [
    [400, 1],
    [1700, 0.5],
    [2600, 0.3],
  ],
  [
    [280, 1],
    [2250, 0.4],
    [2900, 0.3],
  ],
  [
    [450, 1],
    [800, 0.7],
    [2830, 0.15],
  ],
  [
    [325, 1],
    [700, 0.4],
    [2530, 0.1],
  ],
];

export function formantFreqs(x: number): [number, number][] {
  const f = Math.max(0, Math.min(1, x)) * (VOWEL_FORMANTS.length - 1);
  const i = Math.min(VOWEL_FORMANTS.length - 2, Math.floor(f));
  const k = f - i;
  return VOWEL_FORMANTS[i]!.map(([a, la], j) => {
    const [b, lb] = VOWEL_FORMANTS[i + 1]![j]!;
    return [a * Math.pow(b / a, k), la + (lb - la) * k] as [number, number];
  });
}

/** Cutoff and Q (dB) of the high pass that keeps DC out of FM voices. */
export const DC_CUT = 18;
export const DC_Q = -3;

export function hasFm(p: Patch): boolean {
  return p.osc.some((o) => ((!!o.fm && o.fm.index > 0) || (o.warp === 'fm' && (o.warpAmt ?? 0) > 0)) && o.level > 0);
}

/** Forget glide and mono state (tests, and a context that is closed). */
export function resetSynthState(ctx: BaseAudioContext) {
  lastNote.delete(ctx);
  sounding.delete(ctx);
}

export { routesTo };
