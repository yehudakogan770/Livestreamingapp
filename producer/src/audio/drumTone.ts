// What a drum key's Drum Setup does to each of its hits in the sound engine
// (audio/engine.ts calls shapeHit for a note that comes with a KeyTone): the
// pitch (detune on the hit's samples), a low-pass or brightening filter, the
// attack and decay envelope, the level, the key's own pan, its share of the
// part's reverb, sends to a shared chorus and a shared DSP echo, the
// alternate group (a new hit in the group cuts the ringing one with a short
// fade) and note-off. Each hit gets only the nodes its key needs, and they
// are let go with the hit. Works the same in an OfflineAudioContext.

import type { KeyTone } from './drumParams';
import { clamp, rng, type Voice } from './voice';

export type { KeyTone } from './drumParams';

/** Where a hit's sound goes: the engine's channel strip of the part, and the shared buses. */
export interface HitRoute {
  /** The part's channel input (or its built-in effect's input). */
  into: AudioNode;
  /** The part's fader and pan (read when the hit starts, for the share of the sound kept out of the reverb). */
  fader: GainNode;
  pan: StereoPannerNode | null;
  /** The engine's master bus and reverb input. */
  master: AudioNode;
  reverbIn: AudioNode;
  /** The whole hit goes into `into` (the part has mixer effects every sound must go through). */
  whole?: boolean;
  /** The part (track id): alternate groups work within one part. */
  track: string;
  /** Where this context's time 0 falls in the piece (seconds), so the chorus moves the same in every piece of a render. */
  origin?: number;
}

/** A shaped hit: let go at note-off (when the key hears note-off). */
export interface ShapedHit {
  keyOff(at: number): void;
}

/** Seconds of the fade when a hit is cut by its alternate group or let go at note-off. */
export const CHOKE_FADE = 0.012;
const KEY_OFF_FADE = 0.03;

interface GroupHit {
  key: number;
  start: number;
  end: number;
  env: GainNode;
  voice: Voice;
  cut: number;
}

interface Buses {
  chorus: AudioNode | null;
  variation: AudioNode | null;
  groups: Map<string, GroupHit[]>;
}

/** The shared chorus and DSP buses and the alternate groups, one set per engine (its master bus). */
const busesOf = new WeakMap<AudioNode, Buses>();

function buses(master: AudioNode): Buses {
  let b = busesOf.get(master);
  if (!b) {
    b = { chorus: null, variation: null, groups: new Map() };
    busesOf.set(master, b);
  }
  return b;
}

/** A slow sine started now, at the point of its cycle it would be at had it started at the piece's time 0. */
function lfo(ctx: BaseAudioContext, freq: number, origin: number): OscillatorNode {
  const osc = ctx.createOscillator();
  osc.frequency.value = freq;
  const at = ctx.currentTime;
  const phase = (2 * Math.PI * freq * (origin + at)) % (2 * Math.PI);
  if (phase !== 0 && typeof ctx.createPeriodicWave === 'function') {
    const real = new Float32Array([0, Math.sin(phase)]);
    const imag = new Float32Array([0, Math.cos(phase)]);
    osc.setPeriodicWave(ctx.createPeriodicWave(real, imag, { disableNormalization: true }));
  }
  osc.start(at);
  return osc;
}

function stereo(ctx: BaseAudioContext, side: number): StereoPannerNode | null {
  if (typeof ctx.createStereoPanner !== 'function') return null;
  const p = ctx.createStereoPanner();
  p.pan.value = side;
  return p;
}

/** The shared chorus (wet only): two slowly moving short delays, one each side. */
function chorusBus(ctx: BaseAudioContext, r: HitRoute): AudioNode {
  const b = buses(r.master);
  if (b.chorus) return b.chorus;
  const input = ctx.createGain();
  [-1, 1].forEach((side, i) => {
    const delay = ctx.createDelay(0.05);
    delay.delayTime.value = 0.012 + i * 0.005;
    const depth = ctx.createGain();
    depth.gain.value = 0.0025;
    lfo(ctx, 0.5 + i * 0.19, r.origin ?? 0).connect(depth);
    depth.connect(delay.delayTime);
    const wet = ctx.createGain();
    wet.gain.value = 0.7;
    input.connect(delay);
    delay.connect(wet);
    const pan = stereo(ctx, side * 0.85);
    if (pan) {
      wet.connect(pan);
      pan.connect(r.master);
    } else wet.connect(r.master);
  });
  b.chorus = input;
  return input;
}

/** The shared DSP (wet only): a darkened stereo echo, a little longer on the right. */
function variationBus(ctx: BaseAudioContext, r: HitRoute): AudioNode {
  const b = buses(r.master);
  if (b.variation) return b.variation;
  const input = ctx.createGain();
  [-1, 1].forEach((side, i) => {
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.25 + i * 0.09;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 4500;
    const back = ctx.createGain();
    back.gain.value = 0.32;
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    input.connect(delay);
    delay.connect(tone);
    tone.connect(back);
    back.connect(delay);
    tone.connect(wet);
    const pan = stereo(ctx, side * 0.7);
    if (pan) {
      wet.connect(pan);
      pan.connect(r.master);
    } else wet.connect(r.master);
  });
  b.variation = input;
  return input;
}

/** Fade `h` out from `t` and stop its sound (a new hit in its group, or note-off). */
function cut(h: GroupHit, t: number, time: number) {
  if (h.cut <= t || h.end <= t) return;
  h.cut = t;
  const g = h.env.gain;
  g.cancelScheduledValues(t);
  g.setTargetAtTime(0, t, time / 3);
  h.end = Math.min(h.end, t + time * 3);
  h.voice.stopAt(t + time * 3 + 0.005);
}

/**
 * Shape one hit. `voice` holds the hit's sources (built, not yet connected);
 * `gain` is the engine's gain for the note, where its sound comes out. The
 * hit's sound is connected here (in place of `gain.connect(into)`), and the
 * voice's end is moved to where the shaped hit ends (pitched down rings
 * longer; a short decay ends sooner).
 */
export function shapeHit(voice: Voice, gain: GainNode, tone: KeyTone, r: HitRoute): ShapedHit {
  const ctx = voice.ctx;
  const t = voice.t;

  // Pitch: detune every source (the samples' own playback rate stays as built).
  if (tone.cents !== 0) {
    const cents = clamp(tone.cents, -7200, 7200);
    for (const s of voice.sources) {
      const d = (s as Partial<AudioBufferSourceNode>).detune;
      if (d) d.value += cents;
    }
    const rate = 2 ** (cents / 1200);
    if (voice.oneShotEnd !== undefined) voice.oneShotEnd = t + (voice.oneShotEnd - t) / rate;
    if (voice.naturalEnd !== undefined) voice.naturalEnd = t + (voice.naturalEnd - t) / rate;
  }

  // Filter: a low-pass (lowered cutoff or a resonance), a high shelf (raised cutoff).
  let last: AudioNode = gain;
  if (tone.cutoff !== undefined) {
    const f = voice.filter('lowpass', tone.cutoff, tone.q ?? Math.SQRT1_2);
    last.connect(f);
    last = f;
  }
  if (tone.bright !== undefined && tone.bright > 0) {
    const f = voice.filter('highshelf', 3000);
    f.gain.value = tone.bright;
    last.connect(f);
    last = f;
  }

  // Envelope and level: one gain, ramping in over the attack and fading over the decay.
  const env = voice.gain(tone.gain);
  if (tone.attack > 0) {
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(tone.gain, t + tone.attack);
  }
  if (tone.decay !== undefined) {
    const from = t + tone.attack;
    if (tone.attack <= 0) env.gain.setValueAtTime(tone.gain, t);
    env.gain.setTargetAtTime(0, from, tone.decay / 6.9);
    const end = from + tone.decay;
    voice.oneShotEnd = voice.oneShotEnd === undefined ? undefined : Math.min(voice.oneShotEnd, end);
    if (voice.naturalEnd !== undefined) voice.naturalEnd = Math.min(voice.naturalEnd, end);
  }
  last.connect(env);
  last = env;

  // The key's own pan (Random: a new place each hit, the same in every render).
  if (tone.pan !== undefined) {
    const pan = tone.pan === 'random' ? rng(Math.round(t * 1000) * 131 + tone.key)() * 2 - 1 : tone.pan;
    const p = voice.panner(pan);
    if (p) {
      last.connect(p);
      last = p;
    }
  }

  // Reverb depth: that share goes through the part as usual (with its reverb
  // send); the rest past it, with the part's fader and pan, to the master.
  const share = r.whole ? 1 : clamp(tone.reverb, 0, 1);
  if (share > 0) {
    const a = share < 1 ? voice.gain(share) : null;
    if (a) {
      last.connect(a);
      a.connect(r.into);
    } else last.connect(r.into);
  }
  const fader = r.fader.gain.value;
  if (share < 1 && fader > 0) {
    const b = voice.gain((1 - share) * fader);
    last.connect(b);
    const p = r.pan ? voice.panner(r.pan.pan.value) : null;
    if (p) {
      b.connect(p);
      p.connect(r.master);
    } else b.connect(r.master);
  }

  // Chorus and DSP: sends after the part's fader, to the shared buses.
  if (tone.chorus > 0 && fader > 0) {
    const s = voice.gain(tone.chorus * fader);
    last.connect(s);
    s.connect(chorusBus(ctx, r));
  }
  if (tone.variation > 0 && fader > 0) {
    const s = voice.gain(tone.variation * 0.6 * fader);
    last.connect(s);
    s.connect(variationBus(ctx, r));
  }

  // Alternate group: this hit cuts the others of its group still ringing in this part.
  const end = voice.oneShotEnd ?? voice.naturalEnd ?? Infinity;
  const self: GroupHit = { key: tone.key, start: t, end, env, voice, cut: Infinity };
  if (tone.group > 0) {
    const b = buses(r.master);
    const id = `${r.track}\u0000${tone.group}`;
    const list = (b.groups.get(id) ?? []).filter((h) => h.end > ctx.currentTime - 1);
    for (const h of list) if (h.key !== tone.key && h.start <= t && h.end > t) cut(h, t, CHOKE_FADE);
    list.push(self);
    b.groups.set(id, list);
  }

  return {
    keyOff(at: number) {
      if (!tone.keyOff) return;
      cut(self, Math.max(at, t + tone.attack + 0.002), KEY_OFF_FADE);
    },
  };
}
