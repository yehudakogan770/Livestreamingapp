// Made-up audio for the sound reading's tests: drum hits, chords and a song
// assembled from them, with a known tempo, key, chords and groove.

import { ANALYSIS_RATE } from './songAnalysis';

const SR = ANALYSIS_RATE;

/** A small repeatable noise source. */
function noise(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a ^= a << 13;
    a ^= a >>> 17;
    a ^= a << 5;
    return ((a >>> 0) / 4294967296) * 2 - 1;
  };
}

export function kick(boom = false): Float32Array {
  const len = Math.round(SR * (boom ? 0.9 : 0.3));
  const out = new Float32Array(len);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const f = 50 + 110 * Math.exp(-t * 30);
    ph += (2 * Math.PI * f) / SR;
    out[i] = Math.sin(ph) * Math.exp(-t * (boom ? 3 : 14)) * 0.9;
  }
  return out;
}

export function snare(seed = 7): Float32Array {
  const len = Math.round(SR * 0.22);
  const out = new Float32Array(len);
  const n = noise(seed);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    out[i] = (n() * 0.6 * Math.exp(-t * 18) + Math.sin(2 * Math.PI * 190 * t) * 0.5 * Math.exp(-t * 25)) * 0.8;
  }
  return out;
}

export function clap(seed = 11): Float32Array {
  const len = Math.round(SR * 0.2);
  const out = new Float32Array(len);
  const n = noise(seed);
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    // Three quick bursts, then the tail; noise around 1–2 kHz (no drum body).
    const burst = t < 0.03 ? Math.exp(-((t % 0.01) * 300)) : Math.exp(-(t - 0.03) * 20);
    const w = n();
    hi += 0.45 * (w - hi);
    lo += 0.06 * (w - lo);
    out[i] = (hi - lo) * burst * 1.6;
  }
  return out;
}

export function hat(open = false, seed = 3): Float32Array {
  const len = Math.round(SR * (open ? 0.35 : 0.05));
  const out = new Float32Array(len);
  const n = noise(seed);
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const w = n();
    // A rough high-pass (difference of samples) keeps only the highs.
    out[i] = (w - prev) * 0.35 * Math.exp(-t * (open ? 7 : 70));
    prev = w;
  }
  return out;
}

/** A chord as a few soft saw-like tones (MIDI pitches), `seconds` long. */
export function chordTone(pitches: number[], seconds: number, level = 0.12): Float32Array {
  const len = Math.round(SR * seconds);
  const out = new Float32Array(len);
  for (const p of pitches) {
    const f = 440 * 2 ** ((p - 69) / 12);
    for (let h = 1; h <= 4; h++) {
      if (f * h > SR / 2) break;
      const a = level / h;
      for (let i = 0; i < len; i++) out[i]! += Math.sin((2 * Math.PI * f * h * i) / SR) * a;
    }
  }
  // Soft start and end.
  const ramp = Math.min(len / 2, Math.round(SR * 0.01));
  for (let i = 0; i < ramp; i++) {
    out[i]! *= i / ramp;
    out[len - 1 - i]! *= i / ramp;
  }
  return out;
}

export function mixAt(into: Float32Array, sound: Float32Array, atSec: number, gain = 1): void {
  const a = Math.round(atSec * SR);
  for (let i = 0; i < sound.length && a + i < into.length; i++) if (a + i >= 0) into[a + i]! += sound[i]! * gain;
}

export interface TestSong {
  audio: Float32Array;
  bpm: number;
  /** Per 16th of one bar: which drums play. */
  pattern: Record<'kick' | 'clap' | 'hat' | 'openHat', string>;
}

/**
 * A song at `bpm`: `bars` bars of the pattern, over A minor chords (Am, Dm,
 * Em, Am, a bar each) when `chords` is on, starting after a short silence
 * (`lead` seconds; below zero, the song starts that far into its first bar).
 */
export function testSong(
  opts: {
    bpm?: number;
    bars?: number;
    chords?: boolean;
    drums?: boolean;
    lead?: number;
    pattern?: Partial<TestSong['pattern']>;
    boom?: boolean;
    /** Where each off-beat 16th lands in its pair (0.5 straight). */
    swing?: number;
  } = {},
): TestSong {
  const bpm = opts.bpm ?? 128;
  const bars = opts.bars ?? 16;
  const lead = opts.lead ?? 0.25;
  const pattern = {
    kick: 'x...x...x...x...',
    clap: '....x.......x...',
    hat: '..x...x...x...x.',
    openHat: '................',
    ...opts.pattern,
  };
  const beat = 60 / bpm;
  const audio = new Float32Array(Math.ceil((lead + bars * 4 * beat + 1) * SR));
  const k = kick(opts.boom);
  const c = clap();
  const h = hat();
  const oh = hat(true);
  const progression = [
    [57, 60, 64, 69], // Am
    [50, 57, 62, 65], // Dm
    [52, 59, 64, 67], // Em
    [57, 60, 64, 69], // Am
  ];
  const bassRoots = [45, 38, 40, 45];
  for (let b = 0; b < bars; b++) {
    const bar = lead + b * 4 * beat;
    if (opts.chords !== false) {
      mixAt(audio, chordTone(progression[b % 4]!, 4 * beat - 0.02), bar);
      mixAt(audio, chordTone([bassRoots[b % 4]!], 4 * beat - 0.02, 0.2), bar);
    }
    if (opts.drums === false) continue;
    for (let s = 0; s < 16; s++) {
      const t = bar + ((s + (s % 2 ? 2 * (opts.swing ?? 0.5) - 1 : 0)) * beat) / 4;
      if (pattern.kick[s] === 'x') mixAt(audio, k, t);
      if (pattern.clap[s] === 'x') mixAt(audio, c, t);
      if (pattern.hat[s] === 'x') mixAt(audio, h, t);
      if (pattern.openHat[s] === 'x') mixAt(audio, oh, t);
    }
  }
  return { audio, bpm, pattern };
}
