// The EDM FX library: risers, uplifter snare builds, downlifters, impacts, sub drops, reverse
// cymbals, noise sweeps, vocal-style chops, zaps, lasers and tape stops, every one designed by
// Lumora and made from scratch in the app (fxDsp.ts): nothing recorded, nothing to download, the
// same in every browser, and free to use in anything.
//
// An FX that builds to (or falls from) a bar line is written in beats, and is made at the song's
// tempo, so a 4-bar riser always lasts exactly four bars; the others are written in seconds.

import {
  SR,
  adEnv,
  clamp,
  clap,
  crush,
  drive,
  echo,
  edges,
  expLerp,
  filter,
  finish,
  fit,
  fm,
  fold,
  hat,
  kick,
  lerp,
  metal,
  midiHz,
  mix,
  noise,
  osc,
  pan,
  ramp,
  reverb,
  reverse,
  samples,
  shape,
  silence,
  sing,
  snare,
  stereoMix,
  supersaw,
  table,
  varispeed,
  wide,
  type NoiseColor,
  type Stereo,
  type Vowel,
  type Wave,
} from './fxDsp';

export const FX_KINDS = ['riser', 'build', 'downlifter', 'impact', 'subdrop', 'reverse', 'sweep', 'vocal', 'zap', 'laser', 'tapestop'] as const;
export type FxKind = (typeof FX_KINDS)[number];

export const FX_KIND_NAMES: Record<FxKind, string> = {
  riser: 'Risers',
  build: 'Snare builds',
  downlifter: 'Downlifters',
  impact: 'Impacts',
  subdrop: 'Sub drops',
  reverse: 'Reverse cymbals',
  sweep: 'Noise sweeps',
  vocal: 'Vocal chops',
  zap: 'Zaps',
  laser: 'Lasers',
  tapestop: 'Tape stops',
};

/** Where an FX usually goes in a section: ending on the next bar line (it builds into it), or starting on a bar line. */
export type FxPlace = 'end' | 'start';

export interface FxRender {
  /** Beats a minute (only FX written in beats use it). */
  tempo: number;
  /** Samples to make. */
  n: number;
  /** Seconds a beat lasts at the tempo. */
  beat: number;
}

export interface FxDef {
  id: string;
  name: string;
  kind: FxKind;
  /** Length in beats (made at the song's tempo), or else in seconds. */
  beats?: number;
  seconds?: number;
  /** Seconds after the written length that the sound rings on (a reverb tail). */
  tail?: number;
  place: FxPlace;
  tags: string[];
  /** The note it is pitched on (shown so it can be matched to the song's key), when it has one. */
  note?: string;
  render(r: FxRender): Stereo;
}

/** The length of FX `d` at `tempo` in seconds (its tail included). */
export function fxSeconds(d: Pick<FxDef, 'beats' | 'seconds' | 'tail'>, tempo: number): number {
  const core = d.beats !== undefined ? (d.beats * 60) / clamp(tempo, 20, 400) : (d.seconds ?? 1);
  return core + (d.tail ?? 0);
}

// ---- Risers --------------------------------------------------------------------------------------------

interface NoiseRiser {
  color: NoiseColor;
  /** The band that opens: a low-pass from `lpFrom` to `lpTo`, a high-pass from `hpFrom` to `hpTo`. */
  lpFrom: number;
  lpTo: number;
  hpFrom: number;
  hpTo: number;
  q?: number;
  bend?: number;
  /** A gate that speeds up toward the end (quarters to 32nds). */
  gate?: boolean;
  /** A resonant band sweeping up through it (a "whistle" in the noise). */
  whistle?: number;
  verb?: number;
  seed: number;
}

function noiseRiser(o: NoiseRiser) {
  return ({ n, beat }: FxRender): Stereo => {
    const len = n;
    const t = (i: number) => i / len;
    const lpCurve = (i: number) => expLerp(o.lpFrom, o.lpTo, ramp(t(i), o.bend ?? 1.6));
    const hpCurve = (i: number) => expLerp(o.hpFrom, o.hpTo, ramp(t(i), o.bend ?? 1.6));
    const side = (seed: number) => {
      let x = noise(len, seed, o.color);
      x = filter(x, 'lp', lpCurve, o.q ?? 1.1);
      x = filter(x, 'hp', hpCurve, 0.75);
      if (o.whistle) {
        const w = filter(noise(len, seed + 11, 'white'), 'bp', (i) => expLerp(400, 9000, ramp(t(i), 1.4)), 14);
        mix(x, w, o.whistle);
      }
      return x;
    };
    const st = wide(side(o.seed), side(o.seed + 1), 0.8);
    const env = (i: number) => {
      let g = ramp(t(i), 1.8) * 0.9 + 0.1 * t(i);
      if (o.gate) {
        // Quarters, then 8ths, 16ths and 32nds over the four quarters of the riser.
        const sec = i / SR;
        const q = Math.min(3, Math.floor(t(i) * 4));
        const step = beat / Math.pow(2, q);
        const ph = (sec % step) / step;
        g *= ph < 0.55 ? 1 : 0.15;
      }
      return g;
    };
    shape(st[0], env);
    shape(st[1], env);
    return o.verb ? reverb(st, { decay: 2.4, wet: o.verb, size: 1.3 }) : st;
  };
}

interface SynthRiser {
  wave: 'supersaw' | Wave | 'fm';
  /** Notes of the chord (MIDI) at the start; they rise by `rise` semitones over the riser. */
  notes: number[];
  rise: number;
  /** Low-pass from … to (Hz). */
  lpFrom: number;
  lpTo: number;
  q?: number;
  /** Vibrato that speeds up (Hz at the end) and its depth in semitones. */
  vibHz?: number;
  vibDepth?: number;
  /** Gate speeding up to 32nds. */
  gate?: boolean;
  /** Shepard tone: endless climb (octave layers faded in and out). */
  shepard?: boolean;
  /** Noise mixed in (0 … 1). */
  air?: number;
  drive?: number;
  bend?: number;
  seed: number;
}

function synthRiser(o: SynthRiser) {
  return ({ n, beat }: FxRender): Stereo => {
    const t = (i: number) => i / n;
    const bend = o.bend ?? 1.5;
    const out = silence(n);
    const layer = (note: number, seed: number, p: number) => {
      const hz = (i: number) => {
        const tt = t(i);
        let m = note + o.rise * ramp(tt, bend);
        if (o.vibHz) m += (o.vibDepth ?? 0.3) * Math.sin(2 * Math.PI * expLerp(1, o.vibHz, tt) * (i / SR) * (1 + tt));
        return midiHz(m);
      };
      const hzT = table(hz, n);
      let x: Float32Array;
      if (o.wave === 'supersaw') x = supersaw(n, hzT, seed, 7, 33);
      else if (o.wave === 'fm') x = fm(n, hzT, 2.01, (i) => 0.5 + 6 * ramp(t(i), 2));
      else x = osc(n, hzT, o.wave, (seed % 97) / 97);
      return stereoMix(out, pan(x, p), 1 / Math.sqrt(o.notes.length));
    };
    if (o.shepard) {
      // Octave layers climbing one octave over the riser, each faded by where it is in the range.
      const base = o.notes[0] ?? 48;
      for (let k = 0; k < 5; k++) {
        const x = osc(
          n,
          table((i) => {
            const pos = (k + t(i) * 1.5) % 5;
            return midiHz(base - 12 + pos * 12);
          }, n),
          'saw',
          k * 0.13,
        );
        shape(x, (i) => {
          const pos = (k + t(i) * 1.5) % 5;
          return Math.sin((Math.PI * pos) / 5) ** 2;
        });
        stereoMix(out, pan(x, (k % 2 ? 0.4 : -0.4) * 1), 0.5);
      }
    } else o.notes.forEach((m, k) => layer(m, o.seed + k * 13, o.notes.length === 1 ? 0 : (k / (o.notes.length - 1)) * 1.2 - 0.6));
    for (let c = 0; c < 2; c++) {
      let x = filter(out[c as 0 | 1], 'lp', (i) => expLerp(o.lpFrom, o.lpTo, ramp(t(i), bend)), o.q ?? 2.5);
      x = filter(x, 'hp', 90, 0.7);
      if (o.air) mix(x, filter(noise(n, o.seed + 40 + c, 'white'), 'hp', (i) => expLerp(2000, 8000, t(i)), 0.7), o.air);
      if (o.drive) drive(x, o.drive);
      out[c as 0 | 1] = x;
    }
    const env = (i: number) => {
      let g = 0.15 + 0.85 * ramp(t(i), 1.4);
      if (o.gate) {
        const q = Math.min(3, Math.floor(t(i) * 4));
        const step = beat / Math.pow(2, q + 1);
        g *= ((i / SR) % step) / step < 0.6 ? 1 : 0.05;
      }
      return g;
    };
    shape(out[0], env);
    shape(out[1], env);
    return reverb(out, { decay: 1.8, wet: 0.35, size: 1.1 });
  };
}

// ---- Snare builds ---------------------------------------------------------------------------------------

interface Build {
  hit: 'snare' | 'clap' | 'kick' | 'hat' | 'snareClap' | 'tom';
  /** The note values it steps through, one for each part of the build (4 = quarters, 16 = 16ths). */
  steps: number[];
  /** Semitones the hits rise over the build. */
  rise: number;
  /** A high-pass that opens (Hz at the end), thinning the build out as it reaches the drop. */
  hpTo?: number;
  /** A noise riser under it (0 … 1). */
  noise?: number;
  verb?: number;
  seed: number;
}

function build(o: Build) {
  return ({ n, beat }: FxRender): Stereo => {
    const out = silence(n);
    const total = n / SR;
    const parts = o.steps.length;
    const hitAt = (pitch: number, seed: number): Float32Array => {
      switch (o.hit) {
        case 'snare':
          return snare(seed, pitch, 1);
        case 'clap':
          return clap(seed, 1100 * Math.pow(2, pitch / 12));
        case 'kick':
          return kick(seed, 150 * Math.pow(2, pitch / 24), 50, 0.18, 0.4);
        case 'hat':
          return hat(seed, 0.04);
        case 'tom': {
          const x = osc(samples(0.3), (i) => 130 * Math.pow(2, pitch / 12) * (1 + 0.5 * Math.exp(-i / (0.02 * SR))), 'sine');
          return edges(shape(x, adEnv(0.001, 0.12)), 0.2, 10);
        }
        default: {
          const s = snare(seed, pitch, 1);
          mix(s, clap(seed + 1, 1300 * Math.pow(2, pitch / 12)), 0.7);
          return s;
        }
      }
    };
    let i = 0;
    let t = 0;
    while (t < total - 0.001) {
      const part = Math.min(parts - 1, Math.floor((t / total) * parts));
      const step = (4 / o.steps[part]!) * beat;
      const along = t / total;
      const vel = 0.35 + 0.65 * ramp(along, 1.3);
      const h = hitAt(o.rise * along, o.seed + i);
      // Hits move across the stereo field a little, as a real roll does.
      stereoMix(out, pan(h, i % 2 ? 0.12 : -0.12), vel, Math.round(t * SR));
      t += step;
      i++;
    }
    if (o.noise) {
      const r = noiseRiser({ color: 'white', lpFrom: 1500, lpTo: 16000, hpFrom: 300, hpTo: 3000, seed: o.seed + 99 })({ n, beat, tempo: 60 / beat });
      stereoMix(out, r, o.noise * 0.5);
    }
    for (const c of [0, 1] as const) out[c] = filter(out[c], 'hp', (k) => expLerp(60, o.hpTo ?? 200, ramp(k / n, 2)), 0.8);
    return o.verb ? reverb(out, { decay: 1.2, wet: o.verb, size: 0.9 }) : out;
  };
}

// ---- Downlifters and sub drops --------------------------------------------------------------------------

interface Down {
  color: NoiseColor;
  from: number;
  to: number;
  /** A synth falling with it: start note (MIDI) and how far (semitones). */
  synth?: [number, number];
  q?: number;
  verb?: number;
  seed: number;
}

function downlifter(o: Down) {
  return ({ n }: FxRender): Stereo => {
    const t = (i: number) => i / n;
    const side = (seed: number) => filter(noise(n, seed, o.color), 'bp', (i) => expLerp(o.from, o.to, ramp(t(i), 0.6)), o.q ?? 1.2);
    const st = wide(side(o.seed), side(o.seed + 1), 0.9);
    if (o.synth) {
      const [m, d] = o.synth;
      const x = filter(supersaw(n, (i) => midiHz(m - d * ramp(t(i), 0.7)), o.seed + 5, 5, 25), 'lp', (i) => expLerp(9000, 400, t(i)), 1.5);
      stereoMix(st, pan(x, 0), 0.7);
    }
    const env = (i: number) => (1 - ramp(t(i), 0.8)) * Math.min(1, i / (0.01 * SR));
    shape(st[0], env);
    shape(st[1], env);
    return reverb(st, { decay: 2, wet: o.verb ?? 0.3, size: 1.2 });
  };
}

interface Drop {
  from: number;
  to: number;
  /** Seconds the pitch takes to fall (the rest rings at the bottom). */
  fall: number;
  drive?: number;
  /** A kick at the start. */
  punch?: boolean;
  /** A wobble in the tail (Hz). */
  wobble?: number;
  /** Seconds it lasts. */
  decay: number;
  seed: number;
}

function subDrop(o: Drop) {
  return ({ n }: FxRender): Stereo => {
    const fallN = o.fall * SR;
    const x = osc(n, (i) => expLerp(o.from, o.to, ramp(Math.min(1, i / fallN), 0.55)), 'sine');
    if (o.drive) {
      // Harmonics so it is heard on small speakers too.
      const h = drive(x.slice(), o.drive);
      for (let i = 0; i < n; i++) x[i] = x[i]! * 0.7 + h[i]! * 0.35;
    }
    shape(x, (i) => {
      const s = i / SR;
      let g = Math.min(1, s / 0.004) * Math.exp(-Math.max(0, s - o.decay * 0.25) / (o.decay * 0.4));
      if (o.wobble) g *= 0.65 + 0.35 * Math.cos(2 * Math.PI * o.wobble * s);
      return g;
    });
    if (o.punch) mix(x, kick(o.seed, 190, 50, 0.25, 0.6), 0.8);
    return pan(filter(x, 'lp', 2500, 0.7), 0);
  };
}

// ---- Impacts ----------------------------------------------------------------------------------------------

interface Impact {
  /** A low boom (Hz, and seconds it rings). */
  boom?: [number, number];
  /** Kick punch on top. */
  punch?: number;
  /** A noise burst (a blast or a crash's wash): level and seconds. */
  blast?: [number, number];
  /** Cymbal crash layer: level. */
  crash?: number;
  /** Metallic clang (Hz base) and level. */
  clang?: [number, number];
  /** Low "thunder" rumble (level). */
  rumble?: number;
  /** A clap on top. */
  clap?: number;
  verb: number;
  decay: number;
  drive?: number;
  seed: number;
}

function impact(o: Impact) {
  return ({ n }: FxRender): Stereo => {
    const out = silence(n);
    if (o.boom) {
      const [hz, ring] = o.boom;
      const b = osc(n, (i) => hz * (1 + 1.8 * Math.exp(-i / (0.05 * SR))), 'sine');
      shape(b, adEnv(0.002, ring));
      if (o.drive) drive(b, o.drive);
      stereoMix(out, pan(b, 0), 1);
    }
    if (o.punch) stereoMix(out, pan(kick(o.seed, 200, 52, 0.3, 0.7), 0), o.punch);
    if (o.blast) {
      const [lvl, s] = o.blast;
      const side = (seed: number) => shape(filter(noise(n, seed, 'pink'), 'lp', (i) => expLerp(12000, 300, Math.min(1, i / (s * SR))), 0.8), adEnv(0.001, s * 0.4));
      stereoMix(out, wide(side(o.seed + 3), side(o.seed + 4), 0.9), lvl);
    }
    if (o.crash) {
      const side = (seed: number) => {
        const m = metal(n, 410, seed);
        mix(m, noise(n, seed + 1), 0.7);
        return shape(filter(filter(m, 'hp', 3500, 0.7), 'lp', 14000, 0.7), adEnv(0.001, 1.1));
      };
      stereoMix(out, wide(side(o.seed + 5), side(o.seed + 6), 0.9), o.crash * 0.6);
    }
    if (o.clang) {
      const [base, lvl] = o.clang;
      const side = (seed: number) => shape(filter(metal(n, base, seed), 'bp', base * 5, 2), adEnv(0.0005, 0.6));
      stereoMix(out, wide(side(o.seed + 7), side(o.seed + 8), 0.6), lvl);
    }
    if (o.rumble) {
      const side = (seed: number) => shape(filter(noise(n, seed, 'brown'), 'lp', 180, 1.2), (i) => Math.min(1, i / (0.05 * SR)) * Math.exp(-i / (o.decay * 0.45 * SR)));
      stereoMix(out, wide(side(o.seed + 9), side(o.seed + 10), 1), o.rumble);
    }
    if (o.clap) stereoMix(out, pan(clap(o.seed + 11, 1300), 0), o.clap);
    const wet = reverb(out, { decay: o.decay, wet: o.verb, size: 1.6, damp: 5000 });
    return wet;
  };
}

// ---- Reverse cymbals and swells ------------------------------------------------------------------------------

interface Reverse {
  source: 'crash' | 'ride' | 'china' | 'noise' | 'chord' | 'vocal';
  bright: number;
  verb: number;
  seed: number;
}

function reverseFx(o: Reverse) {
  return ({ n }: FxRender): Stereo => {
    // Made forward with its tail, then turned around: it swells into the bar line.
    const side = (seed: number): Float32Array => {
      let x: Float32Array;
      if (o.source === 'noise') x = filter(noise(n, seed, 'white'), 'hp', 1500, 0.7);
      else if (o.source === 'chord') {
        x = new Float32Array(n);
        for (const m of [57, 60, 64, 69]) mix(x, supersaw(n, midiHz(m), seed + m, 5, 20), 0.35);
        x = filter(x, 'lp', 5000, 0.8);
      } else if (o.source === 'vocal') x = sing(n, { pitch: () => 69, vowels: ['a', 'o'], seed, breath: 0.15 });
      else {
        const base = o.source === 'ride' ? 520 : o.source === 'china' ? 300 : 410;
        x = metal(n, base, seed);
        mix(x, noise(n, seed + 2), o.source === 'ride' ? 0.3 : 0.8);
        x = filter(x, 'hp', o.source === 'china' ? 2000 : 3000, 0.8);
        if (o.source === 'china') x = filter(x, 'bp', 4500, 1.2);
      }
      x = filter(x, 'lp', 6000 + 9000 * o.bright, 0.7);
      return shape(x, (i) => Math.exp(-i / (n * 0.3)));
    };
    const fwd = reverb(wide(side(o.seed), side(o.seed + 1), 0.8), { decay: 2.5, wet: o.verb, size: 1.4 });
    return [reverse(fwd[0]), reverse(fwd[1])];
  };
}

// ---- Noise sweeps -------------------------------------------------------------------------------------------

interface Sweep {
  dir: 'up' | 'down' | 'updown';
  mode: 'bp' | 'lp' | 'hp';
  from: number;
  to: number;
  q: number;
  color: NoiseColor;
  /** Moves from one side to the other. */
  pan?: boolean;
  verb?: number;
  seed: number;
}

function sweep(o: Sweep) {
  return ({ n }: FxRender): Stereo => {
    const t = (i: number) => i / n;
    const pos = (i: number) => (o.dir === 'up' ? t(i) : o.dir === 'down' ? 1 - t(i) : 1 - Math.abs(2 * t(i) - 1));
    const x = filter(noise(n, o.seed, o.color), o.mode, (i) => expLerp(o.from, o.to, pos(i)), o.q);
    shape(x, (i) => Math.sin(Math.PI * t(i)) ** 1.2);
    const st = o.pan ? pan(x, (i) => lerp(-0.8, 0.8, t(i))) : wide(x, filter(noise(n, o.seed + 1, o.color), o.mode, (i) => expLerp(o.from, o.to, pos(i)), o.q), 0.7);
    if (!o.pan) {
      const env = (i: number) => Math.sin(Math.PI * t(i)) ** 1.2;
      shape(st[1], env);
    }
    return o.verb ? reverb(st, { decay: 1.6, wet: o.verb }) : st;
  };
}

// ---- Vocal chops ----------------------------------------------------------------------------------------------

interface Vocal {
  /** Syllables: [vowels, note (MIDI), length in 16ths]; a 0 note is a rest. */
  parts: [Vowel[], number, number][];
  /** Formant shift (a higher, smaller voice above 1). */
  formant?: number;
  /** Pitch glides between notes (portamento, seconds). */
  glide?: number;
  breath?: number;
  verb?: number;
  delay?: boolean;
  /** Seconds for each 16th when the chop isn't tempo-synced. */
  step?: number;
  seed: number;
}

function vocal(o: Vocal) {
  return ({ n, beat, tempo }: FxRender): Stereo => {
    const step = o.step ?? beat / 4;
    const out = new Float32Array(n);
    let at = 0;
    let prev = o.parts.find((p) => p[1] > 0)?.[1] ?? 69;
    o.parts.forEach(([vowels, note, len], k) => {
      const sylN = Math.round(len * step * SR);
      if (note > 0 && at < n) {
        const from = prev;
        const g = o.glide ?? 0;
        const x = sing(sylN, {
          pitch: (i) => (g > 0 ? lerp(from, note, Math.min(1, i / (g * SR))) : note),
          vowels,
          seed: o.seed + k,
          breath: o.breath,
          formantShift: o.formant ?? 1.05,
          vibrato: len >= 8 ? 0.15 : 0.04,
        });
        // A chop: fast in, held, a short release (cut like a sliced sample).
        shape(x, (i) => Math.min(1, i / (0.006 * SR)) * Math.min(1, (sylN - i) / (0.025 * SR)));
        mix(out, x, 1, at);
        prev = note;
      }
      at += sylN;
    });
    let st = pan(filter(out, 'hp', 160, 0.7), 0);
    if (o.delay) st = echo(st, (60 / tempo) * 0.75, 0.38, 0.3, true, 4500);
    return reverb(st, { decay: 1.8, wet: o.verb ?? 0.25, size: 1.1 });
  };
}

// ---- Zaps and lasers --------------------------------------------------------------------------------------------

interface Zap {
  from: number;
  to: number;
  /** Seconds of each shot and how many (spaced by `gap`). */
  shot: number;
  shots?: number;
  gap?: number;
  wave: Wave | 'fm';
  /** Pitch curve: below 1 drops fast at first (a laser), above 1 late. */
  bend?: number;
  fold?: number;
  crush?: number;
  resonant?: boolean;
  delay?: number;
  verb?: number;
  seed: number;
}

function zap(o: Zap) {
  return ({ n, beat }: FxRender): Stereo => {
    const out = silence(n);
    const shotN = samples(o.shot);
    const shots = o.shots ?? 1;
    for (let k = 0; k < shots; k++) {
      const drift = 1 + k * 0.06;
      const hz = (i: number) => expLerp(o.from * drift, o.to * drift, ramp(i / shotN, o.bend ?? 0.5));
      let x = o.wave === 'fm' ? fm(shotN, hz, 1.5, (i) => 8 * (1 - i / shotN)) : osc(shotN, hz, o.wave);
      if (o.fold) fold(x, o.fold);
      if (o.crush) crush(x, o.crush, 4);
      if (o.resonant) x = filter(x, 'lp', (i) => hz(i) * 4, 6);
      shape(x, adEnv(0.0015, o.shot * 0.45));
      edges(x, 0.5, 4);
      stereoMix(out, pan(x, shots > 1 ? (k % 2 ? 0.35 : -0.35) : 0), 1, Math.round(k * (o.gap ?? o.shot) * SR));
    }
    let st = out;
    if (o.delay) st = echo(st, beat * o.delay, 0.42, 0.35);
    return o.verb ? reverb(st, { decay: 1.4, wet: o.verb }) : st;
  };
}

// ---- Tape stops -------------------------------------------------------------------------------------------------

interface TapeStop {
  /** What is playing when the tape stops. */
  source: 'beat' | 'chord' | 'bass' | 'full';
  /** Beats it plays at speed before stopping, and beats the stop takes. */
  play: number;
  stop: number;
  /** Spin up instead (from stopped to full speed). */
  up?: boolean;
  /** A rewind: fast backward. */
  rewind?: boolean;
  seed: number;
}

/** One bar of music at `beat` seconds a beat, to slow down: four on the floor, a chord, or a bass line. */
function tapeSource(kind: TapeStop['source'], beat: number, seed: number, bars: number): Float32Array {
  const n = samples(beat * 4 * bars + 1);
  const x = new Float32Array(n);
  const beats = 4 * bars;
  const withBeat = kind === 'beat' || kind === 'full';
  const withChord = kind === 'chord' || kind === 'full';
  const withBass = kind === 'bass' || kind === 'full';
  for (let b = 0; b < beats; b++) {
    const at = Math.round(b * beat * SR);
    if (withBeat) {
      mix(x, kick(seed + b, 160, 48, 0.3, 0.5), 0.9, at);
      mix(x, hat(seed + 50 + b, 0.05), 0.35, at + Math.round(beat * 0.5 * SR));
      if (b % 2 === 1) mix(x, clap(seed + 80 + b, 1250), 0.6, at);
    }
    if (withBass) {
      const nb = samples(beat * 0.45);
      const bass = filter(osc(nb, midiHz(b % 4 === 3 ? 31 : 33), 'saw'), 'lp', 700, 2);
      shape(bass, adEnv(0.003, 0.18));
      mix(x, edges(bass, 1, 10), 0.6, at + Math.round(beat * 0.5 * SR));
    }
  }
  if (withChord) {
    const c = new Float32Array(n);
    for (const m of [57, 60, 64, 67]) mix(c, supersaw(n, midiHz(m), seed + m, 5, 20), 0.3);
    const f = filter(c, 'lp', 4200, 0.9);
    // Pumping, as if ducked by the kick.
    shape(f, (i) => {
      const ph = ((i / SR) % beat) / beat;
      return 0.25 + 0.75 * Math.min(1, ph * 3.5);
    });
    mix(x, f, 0.5);
  }
  return x;
}

function tapeStop(o: TapeStop) {
  return ({ n, beat }: FxRender): Stereo => {
    const playN = o.play * beat * SR;
    const stopN = o.stop * beat * SR;
    const src = tapeSource(o.source, beat, o.seed, Math.max(1, Math.ceil((o.play + o.stop) / 4) + (o.rewind ? 1 : 0)));
    let x: Float32Array;
    if (o.rewind) {
      // Plays, then spins backward fast for the rest.
      x = varispeed(
        src,
        (i) => {
          if (i < playN) return 1;
          const t = (i - playN) / stopN;
          return -Math.min(4, 0.5 + 6 * t) * (1 - ramp(t, 3) * 0.5);
        },
        n,
      );
    } else if (o.up) {
      x = varispeed(src, (i) => ramp(Math.min(1, i / stopN), 0.6), n);
    } else {
      x = varispeed(
        src,
        (i) => {
          if (i < playN) return 1;
          const t = (i - playN) / stopN;
          return Math.max(0, 1 - ramp(t, 0.75));
        },
        n,
      );
      // The level falls with the speed (the low end goes last).
      shape(x, (i) => (i < playN ? 1 : Math.max(0, 1 - ramp((i - playN) / stopN, 1.6))));
    }
    x = filter(x, 'hp', 30, 0.7);
    return [x, x.slice()];
  };
}

// ---- The library --------------------------------------------------------------------------------------------------

type Opts = Partial<Pick<FxDef, 'tail' | 'note' | 'place'>>;

const BAR = 4;
const list: FxDef[] = [];

function add(id: string, name: string, kind: FxKind, length: { beats: number } | { seconds: number }, tags: string[], render: (r: FxRender) => Stereo, opts: Opts = {}) {
  const place: FxPlace = opts.place ?? (kind === 'riser' || kind === 'build' || kind === 'reverse' ? 'end' : 'start');
  list.push({ id, name, kind, ...length, tags, place, render, ...(opts.tail ? { tail: opts.tail } : {}), ...(opts.note ? { note: opts.note } : {}) });
}

const bars = (b: number) => ({ beats: b * BAR });
const secs = (s: number) => ({ seconds: s });
const barName = (b: number) => (b === 1 ? '1 bar' : `${b} bars`);

// Risers: noise.
for (const [b, seed] of [
  [1, 101],
  [2, 102],
  [4, 104],
  [8, 108],
] as const)
  add(`fx-riser-white-${b}`, `White Noise Riser · ${barName(b)}`, 'riser', bars(b), ['noise', 'white noise', 'build-up', 'drop'], noiseRiser({ color: 'white', lpFrom: 800, lpTo: 17000, hpFrom: 120, hpTo: 1800, seed }));
for (const [b, seed] of [
  [2, 112],
  [4, 114],
  [8, 118],
] as const)
  add(`fx-riser-air-${b}`, `Airy Riser · ${barName(b)}`, 'riser', bars(b), ['noise', 'pink noise', 'soft', 'build-up'], noiseRiser({ color: 'pink', lpFrom: 400, lpTo: 12000, hpFrom: 80, hpTo: 900, q: 0.8, verb: 0.4, seed }));
add('fx-riser-gated-4', 'Gated Noise Riser · 4 bars', 'riser', bars(4), ['noise', 'gated', 'stutter', 'build-up'], noiseRiser({ color: 'white', lpFrom: 1200, lpTo: 16000, hpFrom: 200, hpTo: 2500, gate: true, seed: 121 }));
add('fx-riser-gated-2', 'Gated Noise Riser · 2 bars', 'riser', bars(2), ['noise', 'gated', 'stutter', 'build-up'], noiseRiser({ color: 'white', lpFrom: 1500, lpTo: 16000, hpFrom: 300, hpTo: 3000, gate: true, bend: 1.2, seed: 122 }));
add('fx-riser-whistle-4', 'Whistling Wind Riser · 4 bars', 'riser', bars(4), ['noise', 'resonant', 'wind', 'build-up'], noiseRiser({ color: 'pink', lpFrom: 600, lpTo: 14000, hpFrom: 100, hpTo: 1200, whistle: 0.9, verb: 0.3, seed: 123 }));
add('fx-riser-storm-8', 'Storm Riser · 8 bars', 'riser', bars(8), ['noise', 'dark', 'long', 'cinematic'], noiseRiser({ color: 'brown', lpFrom: 200, lpTo: 9000, hpFrom: 30, hpTo: 600, q: 1.6, whistle: 0.4, verb: 0.5, bend: 2.2, seed: 124 }));
add('fx-riser-resonant-2', 'Resonant Sweep Riser · 2 bars', 'riser', bars(2), ['noise', 'resonant', 'acid', 'build-up'], noiseRiser({ color: 'white', lpFrom: 300, lpTo: 15000, hpFrom: 60, hpTo: 500, q: 7, seed: 125 }));
// Risers: synth.
for (const [b, seed] of [
  [2, 131],
  [4, 134],
  [8, 138],
] as const)
  add(`fx-riser-supersaw-${b}`, `Supersaw Riser · ${barName(b)}`, 'riser', bars(b), ['synth', 'supersaw', 'festival', 'build-up', 'tonal'], synthRiser({ wave: 'supersaw', notes: [48, 55, 60], rise: 12, lpFrom: 300, lpTo: 12000, air: 0.15, seed }), { note: 'C' });
add('fx-riser-pitch-1', 'Pitch Riser · 1 bar', 'riser', bars(1), ['synth', 'pitch', 'quick', 'tonal'], synthRiser({ wave: 'saw', notes: [60], rise: 24, lpFrom: 1500, lpTo: 9000, bend: 1.2, seed: 141 }), { note: 'C' });
add('fx-riser-pitch-2', 'Pitch Riser · 2 bars', 'riser', bars(2), ['synth', 'pitch', 'tonal'], synthRiser({ wave: 'square', notes: [48, 60], rise: 24, lpFrom: 800, lpTo: 8000, bend: 1.4, seed: 142 }), { note: 'C' });
add('fx-riser-sine-4', 'Sine Climb · 4 bars', 'riser', bars(4), ['synth', 'sine', 'clean', 'tension'], synthRiser({ wave: 'sine', notes: [60, 67], rise: 24, lpFrom: 18000, lpTo: 18000, q: 0.7, vibHz: 9, vibDepth: 0.25, seed: 143 }), { note: 'C' });
add('fx-riser-siren-4', 'Rave Siren Riser · 4 bars', 'riser', bars(4), ['synth', 'siren', 'rave', 'hardstyle'], synthRiser({ wave: 'saw', notes: [64], rise: 12, lpFrom: 2000, lpTo: 11000, vibHz: 14, vibDepth: 2.5, drive: 1.5, seed: 144 }));
add('fx-riser-tension-8', 'Tension Cluster · 8 bars', 'riser', bars(8), ['synth', 'dark', 'cinematic', 'dissonant'], synthRiser({ wave: 'saw', notes: [48, 49, 55, 56, 61], rise: 12, lpFrom: 200, lpTo: 7000, q: 1.2, bend: 2, seed: 145 }));
add('fx-riser-tension-4', 'Tension Cluster · 4 bars', 'riser', bars(4), ['synth', 'dark', 'dissonant'], synthRiser({ wave: 'saw', notes: [52, 53, 58, 59], rise: 12, lpFrom: 300, lpTo: 8000, bend: 1.8, seed: 146 }));
add('fx-riser-shepard-4', 'Endless Shepard Riser · 4 bars', 'riser', bars(4), ['synth', 'shepard', 'endless', 'tension'], synthRiser({ wave: 'saw', notes: [48], rise: 0, lpFrom: 1500, lpTo: 6000, shepard: true, seed: 147 }));
add('fx-riser-shepard-8', 'Endless Shepard Riser · 8 bars', 'riser', bars(8), ['synth', 'shepard', 'endless', 'long'], synthRiser({ wave: 'saw', notes: [43], rise: 0, lpFrom: 1000, lpTo: 7000, shepard: true, bend: 1.2, seed: 148 }));
add('fx-riser-gated-saw-4', 'Trance Gate Riser · 4 bars', 'riser', bars(4), ['synth', 'gated', 'trance', 'tonal'], synthRiser({ wave: 'supersaw', notes: [57, 64, 69], rise: 12, lpFrom: 500, lpTo: 10000, gate: true, seed: 149 }), { note: 'A' });
add('fx-riser-fm-2', 'FM Scream Riser · 2 bars', 'riser', bars(2), ['synth', 'fm', 'aggressive', 'dubstep'], synthRiser({ wave: 'fm', notes: [55], rise: 19, lpFrom: 2500, lpTo: 14000, drive: 2, bend: 1.3, seed: 150 }));
add('fx-riser-hoover-2', 'Hoover Riser · 2 bars', 'riser', bars(2), ['synth', 'hoover', 'rave', 'hardstyle'], synthRiser({ wave: 'supersaw', notes: [45, 57], rise: 12, lpFrom: 1200, lpTo: 9000, vibHz: 6, vibDepth: 0.6, drive: 2.5, seed: 151 }), { note: 'A' });
add('fx-riser-wobble-4', 'Wobble Riser · 4 bars', 'riser', bars(4), ['synth', 'wobble', 'dubstep', 'bass music'], synthRiser({ wave: 'saw', notes: [36, 43], rise: 12, lpFrom: 200, lpTo: 5000, q: 5, gate: true, drive: 3, seed: 152 }), { note: 'C' });

// Uplifter snare builds.
add('fx-build-snare-4', 'Snare Build · 4 bars', 'build', bars(4), ['snare', 'roll', 'build-up', 'edm'], build({ hit: 'snare', steps: [4, 8, 16, 32], rise: 7, hpTo: 400, seed: 201 }));
add('fx-build-snare-8', 'Snare Build · 8 bars', 'build', bars(8), ['snare', 'roll', 'build-up', 'long'], build({ hit: 'snare', steps: [4, 4, 8, 8, 16, 16, 32, 32], rise: 12, hpTo: 600, noise: 0.5, seed: 202 }));
add('fx-build-snare-2', 'Snare Build · 2 bars', 'build', bars(2), ['snare', 'roll', 'short'], build({ hit: 'snare', steps: [8, 16, 32, 64], rise: 5, hpTo: 350, seed: 203 }));
add('fx-build-clap-4', 'Clap Build · 4 bars', 'build', bars(4), ['clap', 'roll', 'build-up', 'house'], build({ hit: 'clap', steps: [4, 8, 16, 32], rise: 5, hpTo: 500, verb: 0.25, seed: 204 }));
add('fx-build-kick-4', 'Kick Build · 4 bars', 'build', bars(4), ['kick', 'roll', 'big room', 'build-up'], build({ hit: 'kick', steps: [4, 8, 16, 32], rise: 12, hpTo: 300, seed: 205 }));
add('fx-build-hat-2', 'Hi-Hat Roll · 2 bars', 'build', bars(2), ['hi-hat', 'roll', 'trap'], build({ hit: 'hat', steps: [8, 16, 32, 64], rise: 0, hpTo: 3000, seed: 206 }));
add('fx-build-snareclap-4', 'Snare and Clap Build · 4 bars', 'build', bars(4), ['snare', 'clap', 'festival', 'build-up'], build({ hit: 'snareClap', steps: [4, 8, 16, 32], rise: 9, hpTo: 450, noise: 0.6, verb: 0.2, seed: 207 }));
add('fx-build-tom-2', 'Tom Roll Build · 2 bars', 'build', bars(2), ['tom', 'roll', 'tribal'], build({ hit: 'tom', steps: [8, 16, 16, 32], rise: 12, hpTo: 150, verb: 0.2, seed: 208 }));
add('fx-build-snare-1', 'Snare Fill · 1 bar', 'build', bars(1), ['snare', 'fill', 'short'], build({ hit: 'snare', steps: [16, 32], rise: 4, hpTo: 300, seed: 209 }));

// Downlifters.
for (const [b, seed] of [
  [1, 301],
  [2, 302],
  [4, 304],
] as const)
  add(`fx-down-noise-${b}`, `Noise Downlifter · ${barName(b)}`, 'downlifter', bars(b), ['noise', 'down', 'after the drop'], downlifter({ color: 'white', from: 12000, to: 250, seed }));
add('fx-down-synth-2', 'Synth Downlifter · 2 bars', 'downlifter', bars(2), ['synth', 'supersaw', 'down'], downlifter({ color: 'pink', from: 8000, to: 300, synth: [72, 24], seed: 305 }), { note: 'C' });
add('fx-down-deep-4', 'Deep Downlifter · 4 bars', 'downlifter', bars(4), ['noise', 'dark', 'down', 'breakdown'], downlifter({ color: 'brown', from: 4000, to: 80, q: 1.8, verb: 0.5, seed: 306 }));
add('fx-down-whoosh-1', 'Down Whoosh · 1 bar', 'downlifter', bars(1), ['noise', 'whoosh', 'quick'], downlifter({ color: 'pink', from: 9000, to: 600, q: 2.5, verb: 0.2, seed: 307 }));

// Sub drops.
add('fx-subdrop-short', 'Sub Drop · Short', 'subdrop', secs(1.2), ['sub', '808', 'drop'], subDrop({ from: 110, to: 36, fall: 0.5, decay: 1.2, seed: 401 }));
add('fx-subdrop-long', 'Sub Drop · Long', 'subdrop', secs(3.5), ['sub', 'long', 'drop'], subDrop({ from: 130, to: 30, fall: 2, decay: 3.5, seed: 402 }));
add('fx-subdrop-punch', 'Punch Sub Drop', 'subdrop', secs(2), ['sub', 'kick', 'drop', 'big room'], subDrop({ from: 150, to: 34, fall: 0.9, decay: 2, punch: true, seed: 403 }));
add('fx-subdrop-dirty', 'Dirty Sub Drop', 'subdrop', secs(2.2), ['sub', 'distorted', 'dubstep'], subDrop({ from: 140, to: 38, fall: 1.2, decay: 2.2, drive: 4, seed: 404 }));
add('fx-subdrop-wobble', 'Wobble Sub Drop', 'subdrop', secs(2.6), ['sub', 'wobble', 'bass music'], subDrop({ from: 120, to: 40, fall: 1, decay: 2.6, drive: 2, wobble: 3, seed: 405 }));
add('fx-subdrop-808', '808 Boom Drop', 'subdrop', secs(2.4), ['808', 'trap', 'drop'], subDrop({ from: 75, to: 42, fall: 1.4, decay: 2.4, drive: 1.2, punch: true, seed: 406 }));
add('fx-subdrop-deep', 'Deep Space Drop', 'subdrop', secs(5), ['sub', 'cinematic', 'long'], subDrop({ from: 90, to: 25, fall: 3.5, decay: 5, seed: 407 }));

// Impacts and booms.
add('fx-impact-cinematic', 'Cinematic Boom', 'impact', secs(4), ['boom', 'cinematic', 'trailer'], impact({ boom: [42, 1.4], blast: [0.6, 1.5], rumble: 0.8, verb: 0.55, decay: 3.5, seed: 501 }));
add('fx-impact-bigroom', 'Big Room Impact', 'impact', secs(3), ['impact', 'big room', 'crash', 'drop'], impact({ boom: [48, 0.8], punch: 1, crash: 1, blast: [0.4, 0.5], verb: 0.4, decay: 2.2, seed: 502 }));
add('fx-impact-trailer', 'Trailer Hit', 'impact', secs(4), ['impact', 'metal', 'cinematic'], impact({ boom: [40, 1.2], clang: [180, 0.5], blast: [0.5, 1.0], verb: 0.6, decay: 3.5, seed: 503 }));
add('fx-impact-punch', 'Short Punch Impact', 'impact', secs(1.2), ['impact', 'short', 'punchy'], impact({ boom: [55, 0.35], punch: 1, blast: [0.35, 0.25], verb: 0.2, decay: 0.9, drive: 1, seed: 504 }));
add('fx-impact-explosion', 'Explosion', 'impact', secs(4), ['explosion', 'noise', 'cinematic'], impact({ boom: [35, 1.6], blast: [1, 2.2], rumble: 1, verb: 0.45, decay: 3, drive: 2, seed: 505 }));
add('fx-impact-metal', 'Metal Slam', 'impact', secs(2.5), ['metal', 'industrial', 'techno'], impact({ punch: 0.7, clang: [140, 1], blast: [0.3, 0.3], verb: 0.45, decay: 2, seed: 506 }));
add('fx-impact-thunder', 'Thunder Boom', 'impact', secs(5), ['thunder', 'rumble', 'ambient'], impact({ boom: [32, 2], rumble: 1.2, blast: [0.3, 2.5], verb: 0.6, decay: 4, seed: 507 }));
add('fx-impact-clap', 'Clap Impact', 'impact', secs(2), ['clap', 'impact', 'house'], impact({ boom: [52, 0.6], clap: 1, crash: 0.5, verb: 0.5, decay: 1.8, seed: 508 }));
add('fx-impact-sub', 'Sub Boom', 'impact', secs(3), ['sub', 'boom', 'deep'], impact({ boom: [38, 1.8], punch: 0.6, verb: 0.25, decay: 2, seed: 509 }));
add('fx-impact-crash', 'Crash Impact', 'impact', secs(3), ['crash', 'cymbal', 'drop'], impact({ punch: 0.8, crash: 1.4, verb: 0.35, decay: 2.5, seed: 510 }));
add('fx-impact-distorted', 'Distorted Impact', 'impact', secs(2.5), ['distorted', 'hardstyle', 'impact'], impact({ boom: [50, 0.9], punch: 1, blast: [0.5, 0.6], verb: 0.35, decay: 1.8, drive: 5, seed: 511 }));

// Reverse cymbals and swells.
for (const [b, seed] of [
  [1, 601],
  [2, 602],
] as const)
  add(`fx-reverse-crash-${b}`, `Reverse Crash · ${barName(b)}`, 'reverse', bars(b), ['crash', 'cymbal', 'reverse'], reverseFx({ source: 'crash', bright: 0.7, verb: 0.25, seed }));
add('fx-reverse-crash-half', 'Reverse Crash · 2 beats', 'reverse', { beats: 2 }, ['crash', 'cymbal', 'reverse', 'short'], reverseFx({ source: 'crash', bright: 0.9, verb: 0.15, seed: 603 }));
add('fx-reverse-ride-1', 'Reverse Ride · 1 bar', 'reverse', bars(1), ['ride', 'cymbal', 'reverse'], reverseFx({ source: 'ride', bright: 0.5, verb: 0.2, seed: 604 }));
add('fx-reverse-china-1', 'Reverse China · 1 bar', 'reverse', bars(1), ['china', 'cymbal', 'reverse', 'trashy'], reverseFx({ source: 'china', bright: 0.6, verb: 0.2, seed: 605 }));
add('fx-reverse-noise-2', 'Reverse Noise Swell · 2 bars', 'reverse', bars(2), ['noise', 'swell', 'reverse'], reverseFx({ source: 'noise', bright: 0.4, verb: 0.5, seed: 606 }));
add('fx-reverse-chord-2', 'Reverse Chord Swell · 2 bars', 'reverse', bars(2), ['synth', 'chord', 'swell', 'tonal'], reverseFx({ source: 'chord', bright: 0.3, verb: 0.6, seed: 607 }), { note: 'Am' });
add('fx-reverse-vocal-1', 'Reverse Vocal Swell · 1 bar', 'reverse', bars(1), ['vocal', 'swell', 'reverse', 'tonal'], reverseFx({ source: 'vocal', bright: 0.2, verb: 0.7, seed: 608 }), { note: 'A' });

// Noise sweeps.
add('fx-sweep-up', 'Noise Sweep Up', 'sweep', secs(2), ['noise', 'sweep', 'up', 'transition'], sweep({ dir: 'up', mode: 'bp', from: 300, to: 12000, q: 2.5, color: 'white', seed: 701 }));
add('fx-sweep-down', 'Noise Sweep Down', 'sweep', secs(2), ['noise', 'sweep', 'down', 'transition'], sweep({ dir: 'down', mode: 'bp', from: 300, to: 12000, q: 2.5, color: 'white', seed: 702 }));
add('fx-sweep-updown', 'Noise Sweep Up and Down', 'sweep', secs(3), ['noise', 'sweep', 'transition'], sweep({ dir: 'updown', mode: 'bp', from: 250, to: 10000, q: 3, color: 'pink', seed: 703 }));
add('fx-sweep-whoosh', 'Whoosh', 'sweep', secs(0.9), ['whoosh', 'quick', 'transition'], sweep({ dir: 'updown', mode: 'lp', from: 400, to: 9000, q: 1.2, color: 'pink', pan: true, seed: 704 }));
add('fx-sweep-flyby', 'Fly-By', 'sweep', secs(1.6), ['whoosh', 'pan', 'cinematic'], sweep({ dir: 'updown', mode: 'bp', from: 500, to: 6000, q: 1.5, color: 'pink', pan: true, verb: 0.3, seed: 705 }));
add('fx-sweep-resonant', 'Resonant Sweep', 'sweep', { beats: 4 }, ['noise', 'resonant', 'acid'], sweep({ dir: 'up', mode: 'lp', from: 200, to: 14000, q: 9, color: 'white', seed: 706 }));
add('fx-sweep-hiss', 'High Hiss Sweep', 'sweep', { beats: 2 }, ['noise', 'air', 'bright'], sweep({ dir: 'up', mode: 'hp', from: 1500, to: 12000, q: 0.9, color: 'white', seed: 707 }));
add('fx-sweep-wind', 'Wind Gust', 'sweep', secs(3), ['wind', 'ambient', 'noise'], sweep({ dir: 'updown', mode: 'bp', from: 250, to: 1500, q: 6, color: 'pink', verb: 0.3, seed: 708 }));
add('fx-sweep-dark', 'Dark Swell', 'sweep', { beats: 8 }, ['noise', 'dark', 'breakdown'], sweep({ dir: 'up', mode: 'lp', from: 100, to: 3000, q: 1.5, color: 'brown', verb: 0.4, seed: 709 }));

// Vocal chops (formant synthesis: sung vowels, no recordings).
const A: Vowel[] = ['a'];
const O: Vowel[] = ['o'];
const E: Vowel[] = ['e'];
const I: Vowel[] = ['i'];
const U: Vowel[] = ['u'];
add('fx-vox-ah', 'Vox Chop "Ah"', 'vocal', { beats: 1 }, ['vocal', 'chop', 'ah', 'tonal'], vocal({ parts: [[A, 69, 3]], seed: 801 }), { note: 'A', tail: 0.6 });
add('fx-vox-oh', 'Vox Chop "Oh"', 'vocal', { beats: 1 }, ['vocal', 'chop', 'oh', 'tonal'], vocal({ parts: [[O, 69, 3]], seed: 802 }), { note: 'A', tail: 0.6 });
add('fx-vox-ee', 'Vox Chop "Ee"', 'vocal', { beats: 1 }, ['vocal', 'chop', 'ee', 'tonal'], vocal({ parts: [[I, 72, 2]], seed: 803 }), { note: 'C', tail: 0.6 });
add('fx-vox-oo', 'Vox Chop "Oo"', 'vocal', { beats: 1 }, ['vocal', 'chop', 'oo', 'tonal'], vocal({ parts: [[U, 64, 3]], seed: 804 }), { note: 'E', tail: 0.6 });
add('fx-vox-eh', 'Vox Chop "Eh"', 'vocal', { beats: 1 }, ['vocal', 'chop', 'eh', 'tonal'], vocal({ parts: [[E, 67, 2]], seed: 805 }), { note: 'G', tail: 0.6 });
add('fx-vox-yeah', 'Vox Glide "Ee-Ah"', 'vocal', { beats: 2 }, ['vocal', 'glide', 'tonal'], vocal({ parts: [[['i', 'e', 'a'], 72, 6]], formant: 1.1, seed: 806 }), { note: 'C', tail: 0.7 });
add('fx-vox-oh-ee', 'Vox Glide "Oh-Ee"', 'vocal', { beats: 2 }, ['vocal', 'glide', 'tonal'], vocal({ parts: [[['o', 'i'], 69, 6]], seed: 807 }), { note: 'A', tail: 0.7 });
add('fx-vox-chipmunk', 'Pitched-Up Chop', 'vocal', { beats: 1 }, ['vocal', 'chop', 'pitched up', 'future bass', 'tonal'], vocal({ parts: [[A, 81, 2], [I, 84, 2]], formant: 1.45, seed: 808 }), { note: 'A', tail: 0.5 });
add('fx-vox-deep', 'Deep Vox "Oh"', 'vocal', { beats: 2 }, ['vocal', 'deep', 'pitched down', 'tonal'], vocal({ parts: [[O, 52, 6]], formant: 0.78, breath: 0.15, seed: 809 }), { note: 'E', tail: 0.8 });
add('fx-vox-riff', 'Vox Chop Riff', 'vocal', { beats: 4 }, ['vocal', 'riff', 'future bass', 'tonal'], vocal({ parts: [[A, 69, 2], [O, 72, 2], [[], 0, 1], [I, 76, 1], [A, 74, 2], [O, 72, 2], [[], 0, 2], [U, 69, 4]], formant: 1.15, glide: 0.03, delay: true, seed: 810 }), { note: 'A', tail: 0.8 });
add('fx-vox-stutter', 'Vox Stutter', 'vocal', { beats: 2 }, ['vocal', 'stutter', 'build-up', 'tonal'], vocal({ parts: Array.from({ length: 8 }, (_, k) => [k % 2 ? O : A, 69, 1] as [Vowel[], number, number]), formant: 1.1, seed: 811 }), { note: 'A', tail: 0.4 });
add('fx-vox-tropical', 'Tropical Vox Flute', 'vocal', { beats: 4 }, ['vocal', 'tropical', 'house', 'tonal'], vocal({ parts: [[U, 76, 3], [O, 74, 1], [U, 72, 2], [O, 69, 2], [[], 0, 2], [U, 72, 2], [U, 69, 4]], formant: 1.3, glide: 0.04, breath: 0.25, delay: true, seed: 812 }), { note: 'A', tail: 0.8 });
add('fx-vox-swell', 'Vox Swell "Aah"', 'vocal', { beats: 8 }, ['vocal', 'pad', 'swell', 'tonal'], vocal({ parts: [[['o', 'a'], 64, 32]], breath: 0.2, verb: 0.5, seed: 813 }), { note: 'E', tail: 1.2 });
add('fx-vox-hah', 'Vox Shout "Hah"', 'vocal', secs(0.6), ['vocal', 'shout', 'hardstyle'], vocal({ parts: [[A, 62, 3]], formant: 0.95, breath: 0.6, step: 0.12, seed: 814 }), { note: 'D', tail: 0.4 });
add('fx-vox-rise', 'Vox Riser', 'vocal', { beats: 8 }, ['vocal', 'riser', 'build-up', 'tonal'], vocal({ parts: [[['u', 'o', 'a', 'i'], 72, 32]], glide: 4, seed: 815 }), { note: 'C', tail: 0.6, place: 'end' });

// Zaps.
add('fx-zap-classic', 'Classic Zap', 'zap', secs(0.35), ['zap', 'down', 'retro'], zap({ from: 3000, to: 90, shot: 0.3, wave: 'square', bend: 0.4, seed: 901 }));
add('fx-zap-up', 'Zap Up', 'zap', secs(0.3), ['zap', 'up', 'retro'], zap({ from: 120, to: 3500, shot: 0.25, wave: 'square', bend: 2, seed: 902 }));
add('fx-zap-fm', 'FM Zap', 'zap', secs(0.45), ['zap', 'fm', 'metallic'], zap({ from: 2200, to: 60, shot: 0.4, wave: 'fm', bend: 0.5, seed: 903 }));
add('fx-zap-folded', 'Folded Zap', 'zap', secs(0.4), ['zap', 'aggressive', 'dubstep'], zap({ from: 1500, to: 50, shot: 0.35, wave: 'saw', fold: 2.5, seed: 904 }));
add('fx-zap-8bit', '8-Bit Zap', 'zap', secs(0.35), ['zap', 'chiptune', 'retro'], zap({ from: 2000, to: 200, shot: 0.3, wave: 'square', crush: 4, bend: 0.8, seed: 905 }));
add('fx-zap-bubble', 'Bubble Blip', 'zap', secs(0.25), ['blip', 'bubble', 'cute'], zap({ from: 300, to: 1800, shot: 0.12, wave: 'sine', bend: 2.5, seed: 906 }));
add('fx-zap-triple', 'Triple Zap', 'zap', { beats: 1 }, ['zap', 'rhythmic', 'stutter'], zap({ from: 2500, to: 120, shot: 0.11, shots: 3, gap: 0.125, wave: 'square', bend: 0.4, seed: 907 }), { tail: 0.2 });
add('fx-zap-plasma', 'Plasma Zap', 'zap', secs(0.6), ['zap', 'resonant', 'sci-fi'], zap({ from: 4000, to: 80, shot: 0.55, wave: 'saw', resonant: true, bend: 0.35, verb: 0.2, seed: 908 }));
add('fx-zap-chirp', 'Chirp', 'zap', secs(0.15), ['chirp', 'tiny', 'glitch'], zap({ from: 6000, to: 1500, shot: 0.07, wave: 'sine', bend: 0.6, seed: 909 }));

// Lasers.
add('fx-laser-shot', 'Laser Shot', 'laser', secs(0.5), ['laser', 'sci-fi', 'shot'], zap({ from: 5000, to: 300, shot: 0.22, wave: 'sine', bend: 0.25, verb: 0.25, seed: 951 }));
add('fx-laser-burst', 'Laser Burst', 'laser', { beats: 1 }, ['laser', 'burst', 'rhythmic'], zap({ from: 4200, to: 400, shot: 0.09, shots: 4, gap: 0.0625, wave: 'triangle', bend: 0.3, verb: 0.2, seed: 952 }), { tail: 0.3 });
add('fx-laser-echo', 'Laser Echo', 'laser', { beats: 2 }, ['laser', 'echo', 'dub'], zap({ from: 3500, to: 250, shot: 0.2, wave: 'sine', bend: 0.3, delay: 0.75, seed: 953 }), { tail: 0.8 });
add('fx-laser-heavy', 'Heavy Laser', 'laser', secs(0.8), ['laser', 'heavy', 'dubstep'], zap({ from: 2500, to: 70, shot: 0.6, wave: 'saw', fold: 1.2, resonant: true, bend: 0.3, verb: 0.2, seed: 954 }));
add('fx-laser-sweep', 'Laser Sweep', 'laser', secs(1.2), ['laser', 'sweep', 'sci-fi'], zap({ from: 200, to: 7000, shot: 1, wave: 'triangle', bend: 1.4, verb: 0.35, seed: 955 }));
add('fx-laser-pew', 'Pew Pew', 'laser', secs(0.6), ['laser', 'retro', 'game'], zap({ from: 3000, to: 500, shot: 0.12, shots: 2, gap: 0.2, wave: 'square', bend: 0.3, seed: 956 }));

// Tape stops.
add('fx-tapestop-beat-1', 'Tape Stop · Beat, 1 beat', 'tapestop', { beats: 2 }, ['tape stop', 'beat', 'transition'], tapeStop({ source: 'beat', play: 1, stop: 1, seed: 1001 }));
add('fx-tapestop-beat-2', 'Tape Stop · Beat, 2 beats', 'tapestop', { beats: 4 }, ['tape stop', 'beat', 'transition'], tapeStop({ source: 'beat', play: 2, stop: 2, seed: 1002 }));
add('fx-tapestop-chord', 'Tape Stop · Chord', 'tapestop', { beats: 4 }, ['tape stop', 'chord', 'tonal'], tapeStop({ source: 'chord', play: 2, stop: 2, seed: 1003 }), { note: 'Am' });
add('fx-tapestop-full-bar', 'Tape Stop · Full Mix, 1 bar', 'tapestop', { beats: 8 }, ['tape stop', 'full', 'transition'], tapeStop({ source: 'full', play: 4, stop: 4, seed: 1004 }), { note: 'Am' });
add('fx-tapestop-bass', 'Power Down · Bass', 'tapestop', { beats: 4 }, ['power down', 'bass', 'transition'], tapeStop({ source: 'bass', play: 2, stop: 2, seed: 1005 }), { note: 'A' });
add('fx-tapestart-full', 'Tape Start · Spin Up', 'tapestop', { beats: 2 }, ['tape start', 'spin up', 'transition'], tapeStop({ source: 'full', play: 0, stop: 2, up: true, seed: 1006 }), { note: 'Am', place: 'start' });
add('fx-rewind', 'Rewind', 'tapestop', { beats: 4 }, ['rewind', 'dj', 'transition'], tapeStop({ source: 'full', play: 2, stop: 2, rewind: true, seed: 1007 }), { note: 'Am' });

/** Every FX, by kind in the library's order. */
export const FX_LIST: readonly FxDef[] = FX_KINDS.flatMap((k) => list.filter((d) => d.kind === k));

const BY_ID = new Map(FX_LIST.map((d) => [d.id, d]));
export function fxDef(id: string): FxDef | undefined {
  return BY_ID.get(id);
}

/** Loudness by kind (dBFS of the loudest sample): long, busy FX a little under the hits. */
const KIND_PEAK: Record<FxKind, number> = {
  riser: -3,
  build: -2,
  downlifter: -3,
  impact: -1,
  subdrop: -5,
  reverse: -3,
  sweep: -4,
  vocal: -5,
  zap: -6,
  laser: -5,
  tapestop: -4,
};

/** Make FX `d` at `tempo`: stereo at 44.1 kHz, its exact length (with its tail), leveled. */
export function renderFx(d: FxDef, tempo: number): Stereo {
  const t = clamp(tempo, 20, 400);
  const n = samples(fxSeconds(d, t));
  const out = d.render({ tempo: t, n, beat: 60 / t });
  return finish([fit(out[0], n), fit(out[1], n)], KIND_PEAK[d.kind]);
}
