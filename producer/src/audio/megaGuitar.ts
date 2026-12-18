// Lumora's Mega guitar sounds: each plays the way of playing its velocity
// asks for (theory/megaVoice.ts), as the keyboard's Mega Voices do, from the
// recorded guitars of the bank: open notes soft to hard, dead notes (a
// short, dull thud), palm-muted notes, hammer-ons (no pick attack), slides
// (in from below), harmonics (an octave up, bell-like), and on the keys
// above the guitar its noises (a pick dragged over the strings, fret and
// slide squeaks, a knock on the body).
//
// The engine makes a note louder the harder it is played; here the velocity
// chooses the way of playing, so each zone is brought to its own level.

import type { SoundInfo } from './types';
import type { Voice } from './voice';
import { playSample } from './sampler';
import { SAMPLED } from './sampled';
import { MEGA_BANK_MSB, MEGA_GUITARS, megaNoise, megaZone, type MegaGuitar, type MegaZone } from '../theory/megaVoice';

/** The engine's gain for velocity `v` (0–1), undone here (audio/engine.ts velocityGain). */
const engineGain = (v: number) => Math.pow(Math.max(0.02, v), 1.5);

/** Each zone's loudness, and the strength its recorded note is played at (which layer, how bright). */
const ZONE_SOUND: Record<MegaZone, { gain: number; hit: number }> = {
  openSoft: { gain: 0.34, hit: 0.42 },
  openMedium: { gain: 0.58, hit: 0.7 },
  openHard: { gain: 0.86, hit: 1 },
  dead: { gain: 0.5, hit: 0.8 },
  mute: { gain: 0.62, hit: 0.85 },
  hammer: { gain: 0.5, hit: 0.6 },
  slide: { gain: 0.6, hit: 0.75 },
  harmonics: { gain: 0.42, hit: 0.9 },
};

/** The noise each context shares (a second of white noise, the same every time). */
const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();
function noiseOf(ctx: BaseAudioContext): AudioBuffer {
  let b = noiseBuffers.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, Math.max(1, Math.round(ctx.sampleRate)), ctx.sampleRate);
    const d = b.getChannelData(0);
    let s = 0x2545f491;
    for (let i = 0; i < d.length; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      d[i] = ((s >>> 0) / 4294967296) * 2 - 1;
    }
    noiseBuffers.set(ctx, b);
  }
  return b;
}

/** Play one note of sample set `sample` into `into` (in place of the voice's own output). */
function sampleInto(v: Voice, into: AudioNode, sample: string, pitch: number, hit: number, release: number): AudioBufferSourceNode | null {
  const out = v.out;
  v.out = into;
  try {
    if (!playSample(v, sample, pitch, hit, release)) return null;
  } finally {
    v.out = out;
  }
  return (v.sources[v.sources.length - 1] as AudioBufferSourceNode | undefined) ?? null;
}

/** A guitar note of zone `zone`, `level` loud (already undoing the engine's velocity gain). */
function guitarNote(v: Voice, g: MegaGuitar, pitch: number, zone: MegaZone, level: number, release: number): boolean {
  const { gain, hit } = ZONE_SOUND[zone];
  const t = v.t;
  const out = v.gain(gain * level);
  out.connect(v.out);
  switch (zone) {
    case 'dead': {
      // A thud with little pitch: the muted note, dark, gone in a few hundredths of a second.
      const lp = v.filter('lowpass', 900, 0.7);
      const env = v.gain(1);
      lp.connect(env).connect(out);
      env.gain.setValueAtTime(1, t);
      env.gain.setTargetAtTime(0, t + 0.012, 0.018);
      if (!sampleInto(v, lp, g.muted, pitch, hit, 0.03)) return false;
      v.naturalEnd = t + 0.12;
      return true;
    }
    case 'mute': {
      const lp = v.filter('lowpass', 2400, 0.8);
      lp.connect(out);
      if (!sampleInto(v, lp, g.muted, pitch, hit, 0.06)) return false;
      v.naturalEnd = Math.min(v.naturalEnd ?? Infinity, t + 0.45);
      return true;
    }
    case 'hammer': {
      // No pick: the note swells in quickly and is a little darker.
      const lp = v.filter('lowpass', 3600, 0.6);
      const env = v.gain(0);
      lp.connect(env).connect(out);
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(1, t + 0.014);
      return !!sampleInto(v, lp, g.sample, pitch, hit, release);
    }
    case 'slide': {
      // In from two frets below.
      const src = sampleInto(v, out, g.sample, pitch, hit, release);
      if (!src) return false;
      src.detune.setValueAtTime(-200, t);
      src.detune.linearRampToValueAtTime(0, t + 0.09);
      return true;
    }
    case 'harmonics': {
      // The 12th-fret harmonic: an octave up, pure.
      const hp = v.filter('highpass', 400, 0.7);
      hp.connect(out);
      return !!sampleInto(v, hp, 's-guitar-harmonics', Math.min(108, pitch + 12), hit, 0.8);
    }
    default:
      return !!sampleInto(v, out, g.sample, pitch, hit, release);
  }
}

/** A noise key: strum, fret or slide noise, or a knock on the body (one-shot: it ignores the key let go). */
function noiseNote(v: Voice, pitch: number, level: number): boolean {
  const kind = megaNoise(pitch) ?? 'body';
  const t = v.t;
  const ctx = v.ctx;
  const out = v.gain(level);
  out.connect(v.out);
  const noise = (start: number, len: number, type: BiquadFilterType, freq: number, q: number, peak: number, offset: number) => {
    const f = v.filter(type, freq, q);
    const env = v.gain(0);
    f.connect(env).connect(out);
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(peak, start + 0.003);
    env.gain.setTargetAtTime(0, start + 0.004, len / 3);
    const src = v.buffer(noiseOf(ctx), 1, start, offset % 0.9);
    src.connect(f);
    src.stop(start + len * 1.6 + 0.02);
  };
  let end = t + 0.1;
  if (kind === 'strumDown' || kind === 'strumUp') {
    // The pick over five or six strings: a quick run of scratches, brighter on the way up.
    const up = kind === 'strumUp';
    const n = up ? 4 : 6;
    const gap = up ? 0.007 : 0.009;
    for (let i = 0; i < n; i++) noise(t + i * gap, 0.018, 'bandpass', (up ? 3800 : 2600) + i * 180, 3, 0.55 - i * 0.04, (pitch % 12) * 0.07 + i * 0.03);
    end = t + n * gap + 0.06;
  } else if (kind === 'fret' || kind === 'slideNoise') {
    // A squeak of skin on wound strings, rising as it slides.
    const len = kind === 'fret' ? 0.08 : 0.22;
    const f = v.filter('bandpass', 1800, 6);
    const env = v.gain(0);
    f.connect(env).connect(out);
    f.frequency.setValueAtTime(kind === 'fret' ? 2200 : 900, t);
    f.frequency.linearRampToValueAtTime(kind === 'fret' ? 2600 : 3200, t + len);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.9, t + 0.01);
    env.gain.setTargetAtTime(0, t + len * 0.6, len / 4);
    const src = v.buffer(noiseOf(ctx), 1, t, (pitch % 6) * 0.11);
    src.connect(f);
    src.stop(t + len * 1.6 + 0.02);
    end = t + len * 1.6 + 0.02;
  } else {
    // A knuckle on the body: a short low thump and a click.
    const osc = ctx.createOscillator();
    const env = v.gain(0);
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(70, t + 0.12);
    osc.connect(env).connect(out);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(1, t + 0.002);
    env.gain.setTargetAtTime(0, t + 0.004, 0.04);
    osc.start(t);
    osc.stop(t + 0.25);
    v.track(osc);
    noise(t, 0.012, 'highpass', 2000, 0.7, 0.3, 0.5);
    end = t + 0.25;
  }
  v.oneShotEnd = end;
  return true;
}

export interface MegaGuitarDef extends SoundInfo {
  level: number;
  release: number;
  samples: string[];
  build(v: Voice, pitch: number, vel: number): boolean;
}

/** The sound definition of Mega guitar `g` (for the bank). */
export function megaGuitarDef(g: MegaGuitar): MegaGuitarDef {
  const base = SAMPLED.find((s) => s.id === g.sample);
  const release = base?.release ?? 0.3;
  return {
    id: g.id,
    name: g.name,
    category: 'Guitar',
    drums: false,
    match: { program: g.program, msb: MEGA_BANK_MSB, lsb: 0 },
    tags: g.tags,
    level: base?.level ?? 1.8,
    release,
    samples: [...new Set([g.sample, g.muted, 's-guitar-harmonics'])],
    build: (v, pitch, vel) => {
      const k = Math.max(1, Math.min(127, Math.round(vel * 127)));
      // The engine scaled the note by its velocity: undo that, every zone has its own level.
      const level = 1 / engineGain(vel);
      if (megaNoise(pitch)) return noiseNote(v, pitch, 0.5 * level);
      return guitarNote(v, g, pitch, megaZone(k), level, release);
    },
  };
}

/** Every Mega guitar's sound definition. */
export const MEGA_GUITAR_DEFS: readonly MegaGuitarDef[] = MEGA_GUITARS.map(megaGuitarDef);
