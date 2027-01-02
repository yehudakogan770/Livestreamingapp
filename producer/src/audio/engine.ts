// Lumora Producer's sound engine: plays the bank's recorded sounds through a
// channel strip per track (built-in effect, the mixer's inserts and sidechain
// duck, volume, pan, reverb and delay sends) into one shared reverb, one
// shared tempo delay, the master EQ and glue compressor, and a soft-knee
// master limiter. Works the same in an
// AudioContext (playing live) and an OfflineAudioContext (rendering a WAV file).
//
// A sound's samples load on first use; until they are in, its notes are
// silent. Call preload() when a style opens and await ready() before playing
// or rendering.

import { FALLBACK_SOUND, SOUNDS, soundDef, type SoundDef, type SoundInsert } from './bank';
import { EXCLUSIVE } from './drums';
import { isRecipeKit, recipeKitAltGroup, recipeKitComplete } from './kits/recipeKits';
import { shapeHit, type KeyTone } from './drumTone';
import { keyboardVoiceInfo } from './keyboardVoice';
import type { SoundFx } from './sampled';
import { requestSound, sampleState } from './sampler';
import { synthFxInput } from './synth/fx';
import type { SynthFx } from './synth/patch';
import type { NoteBend, NoteExtra, NoteHandle, SoundEngine, SoundInfo, TrackMix } from './types';
import { Voice, clamp, impulseBuffer } from './voice';
import { createAutoNodes, pitchCents, type AutoNodes } from './automation';
import { DelayBus, FxChain, Meter } from './channelFx';
import { loadDynamics } from './dynamics/node';
import { closeMic, openMic, sidechainBus } from './vocoder/bus';
import { VOCODER_SLOTS } from './vocoder/node';
import { delayBusOf, duckShape, KICK_KEYS, KICK_SOURCE } from './mixFx';
import { onSynthTempo, synthTempo } from './synth/patch';
import { shaperWrap } from './shaper/settings';
import type { DelayBusFx, MixerFx, TrackFx } from '../model';

/** Most notes sounding at once; the oldest is faded out to make room. */
export const MAX_VOICES = 96;
/** Seconds to fade a stolen or choked note. */
const STEAL_FADE = 0.015;
/** Seconds to fade everything on silence(). */
const SILENCE_FADE = 0.03;
/** Sound used for an id the bank doesn't have. */
const FALLBACK = FALLBACK_SOUND;

/** The sound id that replaces a sound of an earlier version (call when a style opens). */
export { migrateVoice } from './bank';

/**
 * The master limiter: a soft knee, so normal levels pass untouched (a fixed
 * gain, no compression, below about −8 dBFS in), easing into a ceiling near
 * −1 dBFS: measured in Chromium, a full-scale sine comes out at −1.7 dBFS, one
 * 6 dB over at −1.2, and a drum hit 3 dB over at −0.8. (A browser's
 * compressor adds a fixed "makeup gain" worked out from its settings: +2.31 dB
 * for these; the trim after it brings the ceiling to about −1.5 dBFS.)
 */
export const MASTER_LIMITER = { threshold: -6, knee: 6, ratio: 20, attack: 0.001, release: 0.12 } as const;

/**
 * After the limiter, a fixed trim, so even drum hits the limiter cannot catch
 * in time stay under −1 dBFS. The master volume starts at full to make up for
 * it: the starter styles' Mains sit near −16 dB RMS with peaks under −1 dBFS.
 */
export const MASTER_TRIM = 10 ** (-1.5 / 20);

const DEFAULT_MIX: TrackMix = { volume: 0.8, pan: 0, reverb: 0.15, mute: false };

/** The engine, with a couple of extras for the app and the tests. */
export interface LumoraEngine extends SoundEngine {
  /** Notes sounding (or scheduled) at time `at` (default: now). */
  voiceCount(at?: number): number;
  /** Notes the engine still keeps track of (sounding, scheduled, or not yet cleaned up). */
  heldCount(): number;
  /** A track's automation nodes (audio/automation.ts), made on first use unless `create` is false. */
  automation(track: string, create?: boolean): AutoNodes | undefined;
}

interface Strip {
  /** The track's id. */
  id: string;
  input: GainNode;
  fader: GainNode;
  pan: StereoPannerNode | null;
  /** After the fader and pan: what the sends take from. */
  post: AudioNode;
  send: GainNode;
  /** Automation's filters, gain, pan and send (made for a track that has automation). */
  auto?: AutoNodes;
  /** The built-in effects used on this track so far (made on first use). */
  fx: Map<SoundFx | SynthFx | string, AudioNode>;
  /** The mixer's inserts, between the input and the fader. */
  chain: FxChain;
  /** The mixer's effects as last set. */
  settings: TrackFx | undefined;
  muted: boolean;
  /** The send to the shared delay (made on first use). */
  delaySend: GainNode | null;
  /** The mix as last set (its fader is set again when the part starts or stops being a hidden modulator). */
  mix: TrackMix;
  /** The vocoder's built-in carrier: which note holds each slot, and until when. */
  slots: { owner: number; until: number }[];
}

interface Live {
  voice: Voice;
  /** The engine's gain for this note (velocity, and fades for stealing). */
  gain: GainNode;
  level: number;
  track: string;
  start: number;
  /** When it is silent (Infinity while a key is held). */
  end: number;
  oneShot: boolean;
  /** The ducks this note started on the tracks ducking from it. */
  ducks: AudioBufferSourceNode[];
  exclusive: number | undefined;
  /** When the engine has faded it out (stolen, choked, silenced). */
  fadedAt: number;
  released: number;
}

const SILENT: NoteHandle = { stop() {} };

/** Loudness from velocity (0–1): a curve, so soft playing is clearly softer. */
function velocityGain(v: number): number {
  return Math.pow(v, 1.5);
}

/** Fader position (0–1) to gain: squared, as a mixing desk fader feels. */
function faderGain(v: number): number {
  const x = clamp(v, 0, 1);
  return x * x;
}

export interface EngineOptions {
  /**
   * Where this context's time 0 falls in the piece being played (seconds).
   * A long song is drawn as several pieces at once (app/files.ts), each in its
   * own context: with this, a moving effect (the chorus) is at the same point
   * of its cycle in every piece as in one long drawing.
   */
  origin?: number;
  /**
   * False: the master limiter and its trim are left out, for mastering after
   * the engine (the sound may go over full scale; the mastering limiter
   * catches it). Default true.
   */
  limiter?: boolean;
}

/** True when every sample set `d` plays is loaded (a synth preset without recorded layers always is). */
function soundReady(d: SoundDef): boolean {
  return d.samples.every((id) => sampleState(id) === 'ready');
}

/**
 * How long a note of `soundId` on key `pitch` rings by itself, from its
 * start (seconds): a drum hit, or a sound that dies away even with the key
 * held. Undefined for a sound that lasts while the key is held, or one not
 * loaded yet. `ctx` is any context: nothing made here is played.
 */
export function noteRing(ctx: BaseAudioContext, soundId: string, pitch: number, velocity: number): number | undefined {
  const d = soundDef(soundId) ?? soundDef(FALLBACK);
  if (!d || !soundReady(d)) return undefined;
  const voice = new Voice(ctx, ctx.createGain(), 0);
  try {
    if (!d.build(voice, Math.round(clamp(pitch, 0, 127)), clamp(velocity / 127, 0, 1))) return 0;
    return voice.oneShotEnd ?? voice.naturalEnd;
  } finally {
    voice.dispose();
  }
}

/**
 * Slide a note's pitch (808 glide): every source that carries the pitch
 * (the samples, a synth's oscillators; not its slow LFOs) moves in cents
 * from where it is to each bend's pitch, a straight line in cents (an even
 * slide to the ear). A sound that ends by itself lasts as long as its
 * lowest pitch lets it.
 */
export function bend(voice: Voice, t: number, bends: readonly NoteBend[]) {
  const list = bends.filter((b) => Number.isFinite(b.at) && Number.isFinite(b.semis) && b.at >= t).sort((a, b) => a.at - b.at);
  if (!list.length) return;
  for (const src of voice.sources) {
    const osc = 'frequency' in src ? (src as OscillatorNode) : null;
    if (osc && osc.frequency.value < 20) continue;
    const det = (src as Partial<AudioBufferSourceNode>).detune;
    if (!det) continue;
    const base = det.value;
    let now = base;
    det.setValueAtTime(base, t);
    for (const b of list) {
      const to = base + b.semis * 100;
      det.setValueAtTime(now, b.at);
      det.linearRampToValueAtTime(to, b.at + Math.max(0.001, b.time));
      now = to;
    }
  }
  const low = Math.min(0, ...list.map((b) => b.semis));
  if (low < 0) {
    // Lower is slower: a sample played down rings on longer.
    const stretch = 2 ** (-low / 12);
    if (voice.oneShotEnd !== undefined) voice.oneShotEnd = t + (voice.oneShotEnd - t) * stretch;
    if (voice.naturalEnd !== undefined) voice.naturalEnd = t + (voice.naturalEnd - t) * stretch;
  }
}

export function createEngine(ctx: BaseAudioContext, destination?: AudioNode, opts: EngineOptions = {}): LumoraEngine {
  const dest = destination ?? ctx.destination;
  const origin = opts.origin ?? 0;

  // Master bus: gain → soft-knee limiter → trim → output (live and every export).
  const masterGain = ctx.createGain();
  masterGain.gain.value = faderGain(1);
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = MASTER_LIMITER.threshold;
  limiter.knee.value = MASTER_LIMITER.knee;
  limiter.ratio.value = MASTER_LIMITER.ratio;
  limiter.attack.value = MASTER_LIMITER.attack;
  limiter.release.value = MASTER_LIMITER.release;
  const trim = ctx.createGain();
  trim.gain.value = MASTER_TRIM;
  // The master EQ and glue compressor sit between the volume and the limiter (a plain wire while off).
  let limiterOn = opts.limiter !== false;
  const masterChain = new FxChain(ctx, masterGain, limiterOn ? limiter : dest, setParam);
  limiter.connect(trim);
  trim.connect(dest);
  let meter: Meter | null = null;
  // The multiband compressor's and transient shaper's audio thread, ready before anyone turns them on (a file's context loads it before drawing).
  if ('baseLatency' in ctx) void loadDynamics(ctx);

  // The shared tempo delay (made when a track first sends to it).
  let delayBus: DelayBus | null = null;
  let delaySettings: DelayBusFx = delayBusOf(undefined);
  function delayInput(): AudioNode {
    if (!delayBus) {
      delayBus = new DelayBus(ctx, masterGain, setParam);
      delayBus.set(delaySettings, synthTempo(), true);
      // Only a live context follows tempo changes (a file is drawn at one tempo).
      if ('baseLatency' in ctx) onSynthTempo((bpm) => delayBus?.retime(bpm));
    }
    return delayBus.input;
  }
  /** True while a track has a compressor: the others are delayed to line up with it. */
  let aligned = false;
  /** Ducks scheduled, for silence() (kept a couple of seconds). */
  let ducksAhead: { at: number; src: AudioBufferSourceNode }[] = [];

  // One reverb shared by every track: the lows are kept out so it stays clear.
  const reverbIn = ctx.createGain();
  const reverbLowCut = ctx.createBiquadFilter();
  reverbLowCut.type = 'highpass';
  reverbLowCut.frequency.value = 200;
  const convolver = ctx.createConvolver();
  convolver.buffer = impulseBuffer(ctx);
  const reverbOut = ctx.createGain();
  reverbOut.gain.value = 0.6;
  reverbIn.connect(reverbLowCut);
  reverbLowCut.connect(convolver);
  convolver.connect(reverbOut);
  reverbOut.connect(masterGain);

  const strips = new Map<string, Strip>();
  let live: Live[] = [];
  const soundById = new Map(SOUNDS.map((s) => [s.id, s]));

  /** Set a param now: at once before anything has played, smoothly while playing. */
  function setParam(p: AudioParam, value: number, fresh: boolean) {
    if (fresh || ctx.currentTime === 0) {
      p.cancelScheduledValues(0);
      p.value = value;
    } else {
      p.cancelScheduledValues(ctx.currentTime);
      p.setTargetAtTime(value, ctx.currentTime, 0.015);
    }
  }

  /** Parts heard only through a vocoder (their own sound left out of the mix), and the parts already feeding a vocoder's bus. */
  let hidden = new Set<string>();
  const tapped = new Set<string>();

  function applyMix(s: Strip, m: TrackMix, fresh: boolean) {
    s.mix = m;
    setParam(s.fader.gain, m.mute || hidden.has(s.id) ? 0 : faderGain(m.volume), fresh);
    if (s.pan) setParam(s.pan.pan, clamp(m.pan, -1, 1), fresh);
    setParam(s.send.gain, clamp(m.reverb, 0, 1), fresh);
    applyFx(s, m.fx, m.mute, fresh);
  }

  /** A track's mixer effects: its inserts, and its send to the shared delay. */
  function applyFx(s: Strip, fx: TrackFx | undefined, mute: boolean, fresh: boolean) {
    s.settings = fx;
    s.muted = mute;
    const align = [...strips.values()].some((x) => x.settings?.comp?.on) || !!fx?.comp?.on;
    if (align !== aligned) {
      // A compressor came or went: every channel lines up again.
      aligned = align;
      for (const x of strips.values()) if (x !== s) x.chain.set(x.settings, align, false);
    }
    s.chain.set(fx, align, fresh);
    vocoderLinks(fx, fresh);
    const delay = clamp(fx?.delay ?? 0, 0, 1);
    if (delay > 0 && !s.delaySend) {
      s.delaySend = ctx.createGain();
      s.delaySend.gain.value = 0;
      s.post.connect(s.delaySend);
      s.delaySend.connect(delayInput());
    }
    if (s.delaySend) setParam(s.delaySend.gain, delay, fresh);
  }

  /**
   * A vocoder's modulator: a part feeds its bus (its sound before its effects
   * and fader), the live mic is opened. Then the parts heard only through a
   * vocoder have their faders closed (and opened again when no longer).
   */
  function vocoderLinks(fx: TrackFx | undefined, fresh: boolean) {
    const src = fx?.vocoder?.on ? fx.vocoder.source : '';
    if (src.startsWith('part:') && !tapped.has(src)) {
      tapped.add(src);
      strip(src.slice(5)).input.connect(sidechainBus(ctx, src));
    } else if (src === 'mic') void openMic(ctx);
    const next = new Set<string>();
    let mic = false;
    for (const x of strips.values()) {
      const v = x.settings?.vocoder;
      if (v?.on && !v.heard && v.source.startsWith('part:')) next.add(v.source.slice(5));
      if (v?.on && v.source === 'mic') mic = true;
    }
    // No vocoder listens to the mic any more: let it go (the browser's recording light goes off).
    if (!mic && 'baseLatency' in ctx) closeMic();
    const was = hidden;
    hidden = next;
    for (const x of strips.values())
      if (was.has(x.id) !== next.has(x.id)) setParam(x.fader.gain, x.mix.mute || next.has(x.id) ? 0 : faderGain(x.mix.volume), fresh);
  }

  /** A note of `s` starts at `t`: the vocoder's built-in carrier plays it too (a slot of its own); returns its slot, or -1. */
  function vocoderNoteOn(s: Strip, key: number, t: number): { slot: number; owner: number } | null {
    const v = s.chain.vocoder;
    const c = s.settings?.vocoder?.carrier ?? 0;
    if (!v || (c !== 1 && c !== 3)) return null;
    let i = s.slots.findIndex((x) => x.until <= t);
    if (i < 0) {
      // All eight busy: the one that started first gives way.
      i = s.slots.reduce((best, x, k) => (x.owner < s.slots[best]!.owner ? k : best), 0);
      v.slot(i).cancelScheduledValues(t);
    }
    const owner = ++noteCount;
    s.slots[i] = { owner, until: Infinity };
    v.slot(i).setValueAtTime(440 * 2 ** ((key - 69) / 12), t);
    return { slot: i, owner };
  }

  function vocoderNoteOff(s: Strip, held: { slot: number; owner: number } | null, at: number) {
    const v = s.chain.vocoder;
    const x = held ? s.slots[held.slot] : undefined;
    if (!v || !held || !x || x.owner !== held.owner || x.until !== Infinity) return;
    const t = Math.max(at, ctx.currentTime);
    x.until = t;
    v.slot(held.slot).setValueAtTime(0, t);
  }
  let noteCount = 0;

  /**
   * Start the ducks of the tracks that duck from a note of `track` at `t`
   * (`kick`: the note is a drum kit's kick). Each ducking track's envelope
   * starts when the note reaches it (after any compressor's look-ahead).
   */
  function duckFrom(track: string, kick: boolean, t: number): AudioBufferSourceNode[] {
    const out: AudioBufferSourceNode[] = [];
    for (const s of strips.values()) {
      const d = s.chain.duck;
      if (!d || s.muted) continue;
      if (d.source === KICK_SOURCE ? !kick : d.source !== track) continue;
      const at = t + s.chain.latency;
      const src = s.chain.trigger(at, duckShape(d, synthTempo()));
      if (!src) continue;
      out.push(src);
      ducksAhead.push({ at, src });
    }
    if (out.length && ducksAhead.length > 256) ducksAhead = ducksAhead.filter((x) => x.at > ctx.currentTime - 2);
    return out;
  }

  /** Start again the Shapers that retrigger on a note of `track` at `t` (`kick`: a drum kit's kick). */
  function shaperFrom(track: string, kick: boolean, t: number) {
    for (const s of strips.values()) {
      const sh = s.chain.shaper;
      if (!sh || sh.retrigger !== 'note' || s.muted || !s.chain.shaperNode) continue;
      if (sh.source === KICK_SOURCE ? !kick : sh.source !== track) continue;
      s.chain.shaperNode.trigger(t + s.chain.latency);
    }
  }
  /** The bar length the Shapers last heard of (a strip made later starts with it). */
  let shaperBar = 4;

  /** Take back ducks that have not started by `at`. */
  function cancelDucks(ducks: readonly AudioBufferSourceNode[], from: number, at: number) {
    if (at >= from) return;
    for (const src of ducks) src.stop(Math.max(at, ctx.currentTime));
  }

  function isKick(d: SoundDef | undefined, key: number): boolean {
    return !!d?.drums && KICK_KEYS.has(key);
  }

  function strip(track: string, m?: TrackMix): Strip {
    let s = strips.get(track);
    if (s) {
      if (m) applyMix(s, m, false);
      return s;
    }
    const input = ctx.createGain();
    const fader = ctx.createGain();
    const pan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    const send = ctx.createGain();
    const chain = new FxChain(ctx, input, fader, setParam);
    chain.setBar(shaperBar);
    const post: AudioNode = pan ?? fader;
    if (pan) fader.connect(pan);
    post.connect(masterGain);
    post.connect(send);
    send.connect(reverbIn);
    s = {
      id: track,
      input,
      fader,
      pan,
      post,
      send,
      fx: new Map(),
      chain,
      settings: undefined,
      muted: false,
      delaySend: null,
      mix: m ?? DEFAULT_MIX,
      slots: Array.from({ length: VOCODER_SLOTS }, () => ({ owner: 0, until: 0 })),
    };
    strips.set(track, s);
    applyMix(s, m ?? DEFAULT_MIX, true);
    return s;
  }

  /**
   * A slow sine for a moving effect, started now, at the point of its cycle
   * it would be at had it started at time 0 of the piece (the same in every
   * piece a song is drawn in, however the drawing is split up).
   */
  function lfo(freq: number): OscillatorNode {
    const osc = ctx.createOscillator();
    osc.frequency.value = freq;
    const at = ctx.currentTime;
    const phase = (2 * Math.PI * freq * (origin + at)) % (2 * Math.PI);
    if (phase !== 0 && typeof ctx.createPeriodicWave === 'function') {
      // sin(ωt + φ) = sin φ · cos ωt + cos φ · sin ωt.
      const real = new Float32Array([0, Math.sin(phase)]);
      const imag = new Float32Array([0, Math.cos(phase)]);
      osc.setPeriodicWave(ctx.createPeriodicWave(real, imag, { disableNormalization: true }));
    }
    osc.start(at);
    return osc;
  }

  /**
   * A built-in effect in front of a track's channel: a stereo chorus (electric
   * pianos) or a short room (drum kits), mixed with the dry sound.
   */
  function fxInput(s: Strip, fx: SoundFx | SynthFx): AudioNode {
    const made = s.fx.get(fx);
    if (made) return made;
    // A synth preset's tempo delay, hall, chorus with hall or delay with hall (synth/fx.ts).
    const synth = synthFxInput(ctx, fx, s.input, lfo);
    if (synth) {
      s.fx.set(fx, synth);
      return synth;
    }
    const input = ctx.createGain();
    input.connect(s.input);
    if (fx === 'chorus') {
      // Two slowly moving short delays, one each side.
      [-1, 1].forEach((side, i) => {
        const delay = ctx.createDelay(0.05);
        delay.delayTime.value = 0.011 + i * 0.004;
        const depth = ctx.createGain();
        depth.gain.value = 0.0022;
        lfo(0.6 + i * 0.17).connect(depth);
        depth.connect(delay.delayTime);
        const wet = ctx.createGain();
        wet.gain.value = 0.4;
        const pan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
        input.connect(delay);
        delay.connect(wet);
        if (pan) {
          pan.pan.value = side * 0.8;
          wet.connect(pan);
          pan.connect(s.input);
        } else wet.connect(s.input);
      });
    } else {
      const room = ctx.createConvolver();
      room.buffer = impulseBuffer(ctx, 0.45);
      const wet = ctx.createGain();
      wet.gain.value = 0.2;
      input.connect(room);
      room.connect(wet);
      wet.connect(s.input);
    }
    s.fx.set(fx, input);
    return input;
  }

  /** A Sound Designer sound's effects chain in front of a track's channel (made once per track and key). */
  function insertInput(s: Strip, ins: SoundInsert): AudioNode {
    let made = s.fx.get(ins.key);
    if (!made) s.fx.set(ins.key, (made = ins.make(ctx, s.input, lfo)));
    return made;
  }

  /** Fade a note out quickly from `t` (stealing, choking, silence). */
  function fade(l: Live, t: number, time: number) {
    if (l.fadedAt <= t || l.end <= t) return;
    l.fadedAt = t;
    const g = l.gain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(l.level, t);
    g.linearRampToValueAtTime(0, t + time);
    stopAt(l, t + time + 0.005);
  }

  function stopAt(l: Live, t: number) {
    if (t >= l.end && l.end !== Infinity) return;
    l.end = t;
    l.voice.stopAt(t);
  }

  /**
   * Forget notes that have ended. A note is normally dropped when its sound
   * ends (onDone); this also drops notes whose stop time is behind the
   * clock, so the list stays short while a long song is scheduled ahead
   * (rendering a file, where the clock moves on in pieces). Nothing can be
   * started before the clock, so a note that ended before it can never be
   * stolen or choked again, and the voice limit counts only notes sounding.
   * (A second of them is kept, for voiceCount() just behind the clock.)
   */
  function prune(now: number) {
    if (live.length < 64) return;
    live = live.filter((l) => l.end > now - 1);
  }

  function start(
    track: string,
    soundId: string,
    pitch: number,
    velocity: number,
    when: number,
    duration?: number,
    tone?: KeyTone,
    extra?: NoteExtra,
  ): NoteHandle {
    const d = soundDef(soundId) ?? soundDef(FALLBACK);
    if (!d) return SILENT;
    if (!soundReady(d)) {
      // First use: load it (the note is lost; preload() and ready() avoid that).
      for (const id of d.samples) void requestSound(id, ctx);
      return SILENT;
    }
    const t = Math.max(Number.isFinite(when) ? when : 0, ctx.currentTime);
    const key = Math.round(clamp(Number.isFinite(pitch) ? pitch : 60, 0, 127));
    const vel = clamp((Number.isFinite(velocity) ? velocity : 100) / 127, 0, 1);
    if (vel <= 0) return SILENT;
    const s = strip(track);
    prune(ctx.currentTime);

    const gain = ctx.createGain();
    const level = d.level * velocityGain(vel) * clamp(extra?.gain ?? 1, 0, 2);
    if (level <= 0) return SILENT;
    gain.gain.value = level;
    const voice = new Voice(ctx, gain, t, duration);
    let made = false;
    try {
      made = d.build(voice, key, vel);
    } catch (e) {
      voice.dispose();
      throw e;
    }
    if (!made || voice.sources.length === 0) {
      voice.dispose();
      return SILENT;
    }
    // The track's Pitch lane (automation): the hit plays at the pitch the lane has where it starts; a layer's tuning adds to it.
    const cents = pitchCents(s.auto, t) + (Number.isFinite(extra?.cents) ? extra!.cents! : 0);
    if (cents) {
      for (const src of voice.sources) {
        const det = 'buffer' in src ? (src as AudioBufferSourceNode).detune : undefined;
        if (det) det.value += cents;
      }
      const rate = 2 ** (cents / 1200);
      if (voice.oneShotEnd !== undefined) voice.oneShotEnd = t + (voice.oneShotEnd - t) / rate;
      if (voice.naturalEnd !== undefined) voice.naturalEnd = t + (voice.naturalEnd - t) / rate;
    }
    if (extra?.bends?.length) bend(voice, t, extra.bends);
    const ins = d.insert?.();
    const into = ins ? insertInput(s, ins) : d.fx ? fxInput(s, d.fx) : s.input;
    // A drum key's Drum Setup (pitch, filter, envelope, pan, sends, alternate group) shapes the hit.
    // With the mixer's effects on the track, the whole hit goes through them (and its share past the reverb is not split off).
    const shaped = tone
      ? shapeHit(voice, gain, tone, { into, fader: s.fader, pan: s.pan, master: masterGain, reverbIn, track, origin, whole: s.chain.active })
      : null;
    if (!shaped) gain.connect(into);

    // Alternate groups: the Yamaha layout's for the recipe kits (surdo too), the drum map's for the others.
    const exclusive = d.drums && !extra?.layer ? (isRecipeKit(d.id) ? recipeKitAltGroup(key) : EXCLUSIVE[key]) : undefined;
    const l: Live = {
      voice,
      gain,
      level,
      track,
      start: t,
      end: Infinity,
      oneShot: voice.oneShotEnd !== undefined,
      ducks: extra?.layer ? [] : (shaperFrom(track, isKick(d, key), t), duckFrom(track, isKick(d, key), t)),
      exclusive,
      fadedAt: Infinity,
      released: Infinity,
    };

    // Choke: a closed hat cuts a ringing open hat on the same track (and so on).
    if (exclusive !== undefined) {
      for (const o of live) if (o.track === track && o.exclusive === exclusive && o.start <= t && o.end > t) fade(o, t, STEAL_FADE);
    }

    // Voice limit: count the notes sounding at `t`; fade the oldest to make room.
    const sounding = live.filter((o) => o.start <= t && o.end > t && o.fadedAt > t);
    if (sounding.length >= MAX_VOICES) {
      sounding.sort((a, b) => a.start - b.start);
      for (let i = 0; i <= sounding.length - MAX_VOICES; i++) {
        const o = sounding[i];
        if (o) fade(o, t, STEAL_FADE);
      }
    }

    const natural = voice.oneShotEnd ?? voice.naturalEnd;
    if (natural !== undefined) stopAt(l, natural + 0.01);
    live.push(l);
    voice.onDone(() => {
      try {
        gain.disconnect();
      } catch {
        // Already disconnected.
      }
      const i = live.indexOf(l);
      if (i >= 0) live.splice(i, 1);
    });

    const carried = extra?.layer ? null : vocoderNoteOn(s, key, t);
    return {
      stop(at: number) {
        vocoderNoteOff(s, carried, Number.isFinite(at) ? Math.max(at, t) : ctx.currentTime);
        if (l.oneShot) {
          shaped?.keyOff(Math.max(Number.isFinite(at) ? at : 0, ctx.currentTime));
          return;
        }
        // Stopped before it starts (the transport jumping): its ducks are taken back too.
        cancelDucks(l.ducks, t, Math.max(Number.isFinite(at) ? at : 0, ctx.currentTime));
        const rt = Math.max(Number.isFinite(at) ? at : 0, ctx.currentTime, voice.minRelease);
        if (rt >= l.released || rt >= l.end) return;
        l.released = rt;
        const silentAt = voice.release(rt);
        stopAt(l, Math.min(silentAt + 0.01, l.end));
      },
    };
  }

  return {
    ctx,
    sounds(): SoundInfo[] {
      return SOUNDS;
    },
    sound(id: string): SoundInfo | undefined {
      // A voice of the keyboard itself (played there over MIDI; here, Lumora's nearest sound).
      // Imported sounds come and go while the engine runs: look them up in the live list too.
      return soundById.get(id) ?? SOUNDS.find((s) => s.id === id) ?? keyboardVoiceInfo(id);
    },
    noteOn(track, sound, pitch, velocity, when, tone, extra) {
      return start(track, sound, pitch, velocity, when, undefined, tone, extra);
    },
    play(track, sound, pitch, velocity, when, duration, tone, extra) {
      const len = Math.max(Number.isFinite(duration) ? duration : 0, 0.005);
      start(track, sound, pitch, velocity, when, len, tone, extra).stop(when + len);
    },
    mix(track, m) {
      strip(track, m);
    },
    master(volume) {
      setParam(masterGain.gain, faderGain(volume), false);
    },
    bus(mixer: MixerFx | undefined) {
      masterChain.set({ eq: mixer?.master?.eq, comp: mixer?.master?.glue, multiband: mixer?.master?.multiband }, false, false);
      delaySettings = delayBusOf(mixer);
      delayBus?.set(delaySettings, synthTempo(), false);
    },
    cue(track, sound, pitch, when) {
      const d = soundDef(sound) ?? soundDef(FALLBACK);
      const key = Math.round(clamp(Number.isFinite(pitch) ? pitch : 60, 0, 127));
      const t = Math.max(Number.isFinite(when) ? when : 0, ctx.currentTime);
      const ducks = duckFrom(track, isKick(d, key), t);
      shaperFrom(track, isKick(d, key), t);
      return {
        stop(at: number) {
          cancelDucks(ducks, t, Math.max(Number.isFinite(at) ? at : 0, ctx.currentTime));
        },
      };
    },
    limiter(on: boolean) {
      if (on === limiterOn) return;
      limiterOn = on;
      masterChain.reroute(on ? limiter : dest);
    },
    meter() {
      if (typeof ctx.createAnalyser !== 'function') return null;
      meter ??= new Meter(ctx, trim);
      return meter.read();
    },
    silence() {
      const now = ctx.currentTime;
      for (const l of live) fade(l, now, SILENCE_FADE);
      // Ducks not started yet are taken back (those under way finish by themselves).
      for (const d of ducksAhead) if (d.at > now) d.src.stop(now);
      ducksAhead = [];
      // The vocoder's built-in carriers stop with the notes.
      for (const x of strips.values()) {
        const v = x.chain.vocoder;
        if (!v) continue;
        x.slots.forEach((sl, i) => {
          if (sl.until <= now) return;
          v.slot(i).cancelScheduledValues(now);
          v.slot(i).setValueAtTime(0, now);
          sl.until = now;
        });
      }
      for (const x of strips.values()) x.chain.shaperNode?.cancel(now);
    },
    preload(ids) {
      for (const id of ids) {
        const d = soundDef(id);
        for (const s of d?.samples ?? []) void requestSound(s, ctx);
        void d?.prepare?.();
      }
    },
    async ready(ids) {
      const sets = ids.flatMap((id) => soundDef(id)?.samples ?? []);
      await Promise.all([...sets.map((s) => requestSound(s, ctx)), ...ids.map((id) => soundDef(id)?.prepare?.())]);
      // A recipe kit plays once its main keys are rendered and renders the others meanwhile; a file waits for all.
      const Offline = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
      if (Offline && ctx instanceof Offline) await Promise.all(sets.filter(isRecipeKit).map(recipeKitComplete));
    },
    beat(when, qn, tempo, barQn) {
      shaperBar = barQn;
      for (const x of strips.values()) {
        x.chain.setBar(barQn);
        if (x.chain.shaper) x.chain.shaperNode?.mark(when + x.chain.latency, qn, tempo, shaperWrap(barQn));
      }
    },
    shaperPhase(track) {
      const x = strips.get(track);
      return x?.chain.shaper ? (x.chain.shaperNode?.phase() ?? null) : null;
    },
    voiceCount(at?: number) {
      const t = at ?? ctx.currentTime;
      return live.filter((l) => l.start <= t && l.end > t && l.fadedAt > t).length;
    },
    heldCount() {
      return live.length;
    },
    automation(track: string, create = true) {
      const s = create ? strip(track) : strips.get(track);
      if (s && !s.auto && create) {
        // input → inserts (EQ, drive, compressor, alignment, duck) → automation → fader.
        const chain = s.chain;
        const pre = ctx.createGain();
        chain.reroute(pre);
        pre.connect(s.fader);
        // After the inserts: the alignment delay (6 ms with a compressor on) moves the events with the sound.
        s.auto = {
          ...createAutoNodes(ctx, pre, s.fader, s.post, reverbIn),
          latency: () => chain.latency,
          // The effects' lanes go to the inserts' own nodes (fxAutomation.ts).
          fx: (param, events, from) => chain.automate(param, events, from),
        };
      }
      return s?.auto;
    },
  };
}
