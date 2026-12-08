// Lumora Synth, played by the browser: builds the Web Audio nodes of one note
// of a patch (patch.ts) inside the engine's voice, so the engine releases,
// steals and cleans it up like any other note. Everything is the browser's own
// native nodes (band-limited oscillators, biquad filters, gains), so 16 notes
// of a thick stack stay light on the processor, and it all works the same in
// an OfflineAudioContext (rendering a WAV file) as live.

import type { Adsr } from '../voice';
import { mtof } from '../voice';
import {
  baseCutoff,
  driveAmount,
  envAmount,
  filterQ,
  lfoRate,
  unisonLevel,
  unisonVoice,
  type Filter,
  type Lfo,
  type Patch,
  type Wave,
} from './patch';
import { NOISE_SECONDS, noiseSamples, series, unisonPhase } from './waves';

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
  curves: Map<number, Float32Array>;
}

const shared = new WeakMap<BaseAudioContext, Shared>();

function sharedFor(ctx: BaseAudioContext): Shared {
  let s = shared.get(ctx);
  if (!s) shared.set(ctx, (s = { waves: new Map(), curves: new Map() }));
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

// ---- Glide and one note at a time ---------------------------------------------------

interface Held {
  host: SynthHost;
  pitch: number;
  t: number;
}

/** The last note of each mono or gliding preset, per audio context. */
const lastNote = new WeakMap<BaseAudioContext, Map<string, Held>>();

// ---- One note ------------------------------------------------------------------------

const OSC_TYPE: Record<string, OscillatorType> = { sine: 'sine' };

/** An LFO source (a plain oscillator; starts at the note so every note moves the same way). */
function lfoSource(h: SynthHost, l: Lfo, live?: LiveNote): OscillatorNode {
  const o = h.ctx.createOscillator();
  o.type = l.shape === 'saw' ? 'sawtooth' : l.shape;
  o.frequency.value = lfoRate(l);
  o.start(h.t);
  live?.lfos.push({ lfo: l, osc: o });
  return h.track(o);
}

// ---- Live changes on sounding notes (for the editor) ----------------------------------------------
// The cheap ones are made on notes that are already sounding: the filter's cutoff and resonance, the
// preset's output level and the LFO rates. Everything else applies from the next note.

interface LiveNote {
  host: SynthHost;
  pitch: number;
  vel: number;
  filter: Filter;
  filters: { node: BiquadFilterNode; stages: number }[];
  lfos: { lfo: Lfo; osc: OscillatorNode }[];
  level?: GainNode;
}

const liveNotes = new WeakMap<BaseAudioContext, Map<string, Set<LiveNote>>>();

/** A change to a sounding note: a parameter path of SYNTH_PARAMS (params.ts) and its new value. */
export type LiveChange =
  | { path: 'filter.cutoff' | 'filter.res' | 'filter.keytrack' | 'filter.vel'; value: number }
  | { path: 'gain'; value: number }
  | { path: 'lfo.rate'; index: number; value: number };

/** The paths applyLive changes on sounding notes (the rest apply from the next note). */
export const LIVE_PATHS: readonly string[] = ['filter.cutoff', 'filter.res', 'filter.keytrack', 'filter.vel', 'gain', 'lfo.rate'];

/**
 * Change the sounding notes of preset `id` on `ctx` (smoothly, 15 ms): `gain`
 * is the new output gain (Patch.gain). Returns the number of notes changed.
 */
export function applyLive(ctx: BaseAudioContext, id: string, change: LiveChange): number {
  const set = liveNotes.get(ctx)?.get(id);
  if (!set) return 0;
  const now = ctx.currentTime;
  let n = 0;
  for (const note of [...set]) {
    if (note.host.stopTime + 0.05 < now) {
      set.delete(note);
      continue;
    }
    n++;
    if (change.path === 'gain') note.level?.gain.setTargetAtTime(change.value, now, 0.015);
    else if (change.path === 'lfo.rate') {
      const l = note.lfos[change.index];
      if (l) l.osc.frequency.setTargetAtTime(lfoRate({ ...l.lfo, rate: change.value, beats: undefined }), now, 0.015);
    } else {
      const key = change.path.slice('filter.'.length) as 'cutoff' | 'res' | 'keytrack' | 'vel';
      note.filter = { ...note.filter, [key]: change.value };
      const cutoff = baseCutoff(note.filter, note.pitch, note.vel);
      const q = filterQ(note.filter);
      for (const { node, stages } of note.filters) {
        node.frequency.setTargetAtTime(cutoff, now, 0.015);
        node.Q.setTargetAtTime(note.filter.type === 'bp' ? q : stages === 2 ? q / 2 : q, now, 0.015);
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

/**
 * Add one note of `patch` to `h` (`vel` 0-1). `id` keys glide and mono
 * notes. Returns false when nothing could be made (a recorded layer that
 * isn't loaded yet, and nothing else).
 */
export function playSynth(h: SynthHost, id: string, patch: Patch, pitch: number, vel: number, layer?: LayerPlayer): boolean {
  const ctx = h.ctx;
  const t = h.t;
  let made = 0;
  const live: LiveNote = { host: h, pitch, vel, filter: patch.filter, filters: [], lfos: [] };

  // Glide from the note before, and cut it when the preset plays one note at a time.
  let from: number | undefined;
  if (patch.mono || patch.glide > 0) {
    let notes = lastNote.get(ctx);
    if (!notes) lastNote.set(ctx, (notes = new Map()));
    const before = notes.get(id);
    if (before && before.t < t && t < before.host.stopTime + 0.03) {
      if (patch.glide > 0 && before.pitch !== pitch) from = before.pitch;
      if (patch.mono && t < before.host.stopTime) before.host.release(t);
    }
    notes.set(id, { host: h, pitch, t });
  }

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
  for (const l of patch.lfo) {
    if (l.target !== 'pitch' || l.depth === 0) continue;
    const g = lfoDepth(h, l, l.depth);
    lfoSource(h, l, live).connect(g);
    detuneInputs.push(g);
  }

  /** A band-limited oscillator at `semis` over the note (gliding from the note before). */
  const oscillator = (wave: Exclude<Wave, 'noise'>, semis: number, cents: number, phase: number): OscillatorNode => {
    const o = ctx.createOscillator();
    if (OSC_TYPE[wave] && phase === 0) o.type = OSC_TYPE[wave]!;
    else o.setPeriodicWave(periodicWave(ctx, wave, phase));
    const f = mtof(pitch + semis);
    if (from !== undefined) {
      o.frequency.setValueAtTime(mtof(from + semis), t);
      o.frequency.exponentialRampToValueAtTime(f, t + patch.glide);
    } else o.frequency.value = f;
    o.detune.value = cents;
    for (const d of detuneInputs) d.connect(o.detune);
    o.start(t);
    return h.track(o);
  };

  // Paths to the sum by pan position (unison voices on the same side share one).
  const sides = new Map<string, AudioNode>();
  const toSide = (pan: number, level: number, key: string): AudioNode => {
    const p = Math.round(pan * 10) / 10;
    const k = `${key}|${p}`;
    let g = sides.get(k);
    if (!g) {
      const gain = h.gain(level);
      const pn = p !== 0 ? h.panner(p) : null;
      if (pn) {
        gain.connect(pn);
        pn.connect(sum);
      } else gain.connect(sum);
      sides.set(k, (g = gain));
    }
    return g;
  };

  const notes = patch.chord && patch.chord.length > 0 ? patch.chord : [0];
  const chordLevel = 1 / Math.sqrt(notes.length);
  patch.osc.forEach((o, oi) => {
    if (o.level <= 0) return;
    if (o.wave === 'noise') return;
    for (const n of notes) {
      for (let u = 0; u < o.unison; u++) {
        const uv = unisonVoice(o, u);
        const src = oscillator(o.wave, o.semi + n, o.cents + uv.cents, unisonPhase(o.wave, u));
        const dest = toSide(uv.pan, unisonLevel(o) * chordLevel, `${oi}`);
        if (o.fm && o.fm.index > 0) {
          // Two-operator FM: a sine modulator swinging the carrier's frequency by index × its own frequency.
          const ratio = o.fm.ratio;
          const mod = oscillator('sine', o.semi + n + 12 * Math.log2(ratio), o.cents + uv.cents, 0);
          const dev = mtof(pitch + o.semi + n) * ratio;
          const depth = h.gain(0);
          depth.gain.setValueAtTime(o.fm.index * dev, t);
          depth.gain.setTargetAtTime(o.fm.index * o.fm.sustain * dev, t, Math.max(o.fm.decay, 0.005) / 4);
          mod.connect(depth);
          depth.connect(src.frequency);
        }
        if (o.pwm && (o.wave === 'saw' || o.wave === 'softsaw')) {
          // A pulse from a saw minus the same saw a little later; moving the delay moves the width.
          const f = mtof(pitch + o.semi + n);
          const delay = h.node(ctx.createDelay(0.1));
          delay.delayTime.value = o.pwm.width / f;
          if (o.pwm.depth > 0) {
            const lfo = lfoSource(h, { target: 'amp', shape: 'triangle', rate: o.pwm.rate, depth: 0, delay: 0 });
            const amt = h.gain(Math.min(o.pwm.depth, o.pwm.width - 0.03) / f);
            lfo.connect(amt);
            amt.connect(delay.delayTime);
          }
          const inv = h.gain(-1);
          src.connect(dest);
          src.connect(delay);
          delay.connect(inv);
          inv.connect(dest);
        } else src.connect(dest);
        made++;
      }
    }
  });

  if (patch.sub && patch.sub.level > 0) {
    const s = oscillator(patch.sub.wave, -12 * patch.sub.octave, 0, 0);
    s.connect(toSide(0, patch.sub.level, 'sub'));
    made++;
  }

  const noiseLevel = (patch.noise?.level ?? 0) + patch.osc.filter((o) => o.wave === 'noise').reduce((a, o) => a + o.level, 0);
  if (noiseLevel > 0) {
    const n = ctx.createBufferSource();
    n.buffer = noiseBuffer(ctx);
    n.loop = true;
    n.loopEnd = NOISE_SECONDS;
    n.start(t);
    h.track(n);
    const g = h.gain(noiseLevel);
    const decay = patch.noise?.decay ?? 0;
    if (decay > 0) {
      g.gain.setValueAtTime(noiseLevel, t);
      g.gain.setTargetAtTime(0, t, decay / 4);
    }
    n.connect(g);
    g.connect(sum);
    made++;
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
  if (f.type !== 'off') {
    const type: BiquadFilterType = f.type === 'lp' ? 'lowpass' : f.type === 'hp' ? 'highpass' : 'bandpass';
    const cutoff = baseCutoff(f, pitch, vel);
    const stages = f.slope === 24 ? 2 : 1;
    const q = filterQ(f);
    const filters: BiquadFilterNode[] = [];
    for (let i = 0; i < stages; i++) {
      const bq = h.filter(type, cutoff, f.type === 'bp' ? q : stages === 2 ? q / 2 : q);
      head.connect(bq);
      head = bq;
      filters.push(bq);
      live.filters.push({ node: bq, stages });
    }
    const amount = envAmount(f, vel) * 1200;
    if (amount !== 0) {
      const c = h.track(ctx.createConstantSource());
      c.offset.value = 0;
      h.envelope(c.offset, 0, amount, amount * patch.fenv.s, patch.fenv);
      c.start(t);
      for (const bq of filters) c.connect(bq.detune);
    }
    for (const l of patch.lfo) {
      if (l.target !== 'filter' || l.depth === 0) continue;
      const g = lfoDepth(h, l, l.depth * 1200);
      lfoSource(h, l, live).connect(g);
      for (const bq of filters) g.connect(bq.detune);
    }
  }

  // The amp.
  const amp = h.gain(0);
  h.envelope(amp.gain, 0, 1, patch.amp.s, patch.amp);
  head.connect(amp);
  head = amp;
  if (patch.amp.s === 0) h.naturalEnd = Math.max(h.naturalEnd ?? 0, t + Math.max(patch.amp.a, 0.001) + (Math.max(patch.amp.d, 0.001) / 3) * 7);

  for (const l of patch.lfo) {
    if (l.depth === 0) continue;
    if (l.target === 'amp') {
      // Tremolo or a gate: the level swings between 1 and 1 - depth.
      const d = Math.min(1, l.depth);
      const g = h.gain(1 - d / 2);
      const dep = lfoDepth(h, l, d / 2);
      lfoSource(h, l, live).connect(dep);
      dep.connect(g.gain);
      head.connect(g);
      head = g;
    } else if (l.target === 'pan') {
      const p = h.panner(0);
      if (!p) continue;
      const dep = lfoDepth(h, l, Math.min(1, l.depth));
      lfoSource(h, l, live).connect(dep);
      dep.connect(p.pan);
      head.connect(p);
      head = p;
    }
  }
  // The preset's output gain (its level in the bank; changed live by the editor).
  const level = h.gain(patch.gain);
  head.connect(level);
  level.connect(h.out);
  live.level = level;
  registerLive(ctx, id, live);
  return true;
}

/** Cutoff and Q (dB) of the high pass that keeps DC out of FM voices. */
export const DC_CUT = 18;
export const DC_Q = -3;

export function hasFm(p: Patch): boolean {
  return p.osc.some((o) => !!o.fm && o.fm.index > 0 && o.level > 0);
}

/** Forget glide and mono state (tests, and a context that is closed). */
export function resetSynthState(ctx: BaseAudioContext) {
  lastNote.delete(ctx);
}
