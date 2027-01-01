// The granular engine's sample math: one note of a granular sound as plain
// code with no Web Audio nodes. The same code runs in the tests, in the plain
// TypeScript renderer (render.ts) and on the audio thread (grainNode.ts sends
// this very function's text to an AudioWorklet, both while playing and in the
// OfflineAudioContext that draws a WAV file or a keyboard sample pack), so
// what is heard and what is exported are the same sound. That is why
// everything is inside one function with nothing from outside it.
//
// A note plays short pieces ("grains") of a recorded sound, many at once:
// each grain starts at the play position (plus a random spray), lasts the
// grain size, is shaped by a window that starts and ends at zero (so a grain
// never clicks in or out), plays at the note's pitch (plus a random pitch
// spray, snapped to a scale when asked), forward or backward, and sits
// somewhere in the stereo field. Grains start `density` times a second. The
// play position moves through the sound at the scan speed, or stands still
// when frozen.
//
// Keep formants: instead of playing the grains faster or slower, grains two
// periods of the note long start once a period (pitch-synchronous overlap and
// add), so the note's pitch comes from the grains' rate while the sound's
// tone color (its formants) stays where it was recorded.

/** The values that can move while a note plays (read once per block of 128 samples). */
export interface GrainParams {
  /** Play position 0-1 across the sound. */
  position: number;
  /** Scan speed: 1 moves through the sound at its own speed, negative backward, 0 stands still. */
  scan: number;
  /** Random spray of each grain's start, 0-1 of the sound's length. */
  spray: number;
  /** Grain size in milliseconds (5-500). */
  size: number;
  /** Grains a second (1-100). */
  density: number;
  /** Random pitch of each grain, in cents either way (0-2400). */
  pitchSpray: number;
  /** Stereo spread 0-1. */
  spread: number;
  /** Share of grains played backward, 0-1. */
  reverse: number;
  /** Output level 0-1. */
  level: number;
  /** The note's pitch against the sound's root, in cents. */
  detune: number;
  /** Over 0.5: the play position stands still (freeze). */
  freeze: number;
}

/** Settings fixed for the note. */
export interface GrainOptions {
  /** 'smooth': a raised-cosine (Hann) window; 'sharp': short raised-cosine edges and a flat middle. */
  shape: 'smooth' | 'sharp';
  /** 'formant': keep formants (pitch from the grains' rate); otherwise grains are pitched by speed. */
  mode: 'key' | 'formant' | 'fixed';
  /** Pitch spray snapped to: off (any cents), semitones, octaves, fifths and octaves, or a scale over the note. */
  snap: 'off' | 'semi' | 'oct' | 'fifth' | 'major' | 'minor' | 'penta';
  /** The random series' seed (the same seed plays the same grains). */
  seed: number;
  /** The sound's root key's frequency in Hz (keep formants: the pitch the grains' rate starts from). */
  rootHz: number;
}

/** A sound to play grains of: its channels (one or two) at `rate`. */
export interface GrainSourceData {
  ch: Float32Array[];
  rate: number;
  /** Made by the engine: the sound at half, a quarter and an eighth of its rate (for grains pitched up, without aliasing). */
  mips?: Float32Array[][];
}

export interface GrainVoice {
  /** Add the next `n` samples into `L` and `R`. */
  process(L: Float32Array, R: Float32Array, n: number, p: GrainParams): void;
  /** Grains sounding now. */
  active(): number;
}

export function grainDsp() {
  /** Most grains of one note at once: an older grain makes room when more would start. */
  const MAX_GRAINS = 64;
  const WIN = 2048;
  // One raised-cosine cycle: the smooth window, and the sharp window's edges.
  const HANN = new Float32Array(WIN + 1);
  for (let i = 0; i <= WIN; i++) HANN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN);
  /** The sharp window's edges, in seconds (a grain shorter than 4 edges uses a quarter of its length). */
  const SHARP_EDGE = 0.0025;
  const SCALES: Record<string, number[]> = {
    semi: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    oct: [0],
    fifth: [0, 7],
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    penta: [0, 3, 5, 7, 10],
  };

  function rng(seed: number) {
    let a = seed >>> 0 || 1;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** `cents` snapped to the nearest step of `snap` (over the note: 0 is the note itself). */
  function snapCents(cents: number, snap: string): number {
    const set = SCALES[snap];
    if (!set) return cents;
    const semis = cents / 100;
    const o = Math.floor(semis / 12);
    let best = 0;
    let bd = Infinity;
    for (let k = o - 1; k <= o + 1; k++)
      for (let i = 0; i < set.length; i++) {
        const v = 12 * k + set[i]!;
        const d = Math.abs(v - semis);
        if (d < bd) {
          bd = d;
          best = v;
        }
      }
    return best * 100;
  }

  // A half-band low pass (windowed sinc, 23 taps) for halving a sound's rate.
  const HB: number[] = [];
  let hbSum = 0;
  for (let k = -11; k <= 11; k++) {
    const x = k / 2;
    const sinc = k === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const w = 0.42 + 0.5 * Math.cos((Math.PI * k) / 12) + 0.08 * Math.cos((2 * Math.PI * k) / 12);
    HB.push(sinc * w);
    hbSum += sinc * w;
  }
  for (let k = 0; k < HB.length; k++) HB[k] = HB[k]! / hbSum;

  function halve(x: Float32Array): Float32Array {
    const n = Math.ceil(x.length / 2) + 1;
    const y = new Float32Array(n);
    const last = x.length - 1;
    for (let j = 0; j < n; j++) {
      let s = 0;
      const c = 2 * j;
      for (let k = 0; k < 23; k++) {
        const i = c + k - 11;
        if (i >= 0 && i <= last) s += HB[k]! * x[i]!;
      }
      y[j] = s;
    }
    return y;
  }

  /** The sound at its own rate and at 1/2, 1/4 and 1/8 of it (made once per sound). */
  function mipsOf(src: GrainSourceData): Float32Array[][] {
    if (!src.mips) {
      const levels: Float32Array[][] = [src.ch.slice(0, 2)];
      for (let l = 1; l < 4; l++) levels.push(levels[l - 1]!.map(halve));
      src.mips = levels;
    }
    return src.mips;
  }

  function makeVoice(sampleRate: number, src: GrainSourceData, opts: GrainOptions): GrainVoice {
    const chL = src.ch[0]!;
    const len = chL.length;
    const mips = mipsOf(src);
    const rate = src.rate;
    const random = rng(opts.seed);
    const sharp = opts.shape === 'sharp';
    const formant = opts.mode === 'formant';
    // The grains (struct of arrays: nothing made while playing).
    const gPos = new Float64Array(MAX_GRAINS);
    const gInc = new Float64Array(MAX_GRAINS);
    const gAge = new Int32Array(MAX_GRAINS);
    const gLen = new Int32Array(MAX_GRAINS);
    const gEdge = new Int32Array(MAX_GRAINS);
    const gL = new Float32Array(MAX_GRAINS);
    const gR = new Float32Array(MAX_GRAINS);
    const gDelay = new Int32Array(MAX_GRAINS);
    const gOn = new Uint8Array(MAX_GRAINS);
    /** The level of `mips` each grain reads (faster grains read a lower rate: no aliasing). */
    const gLev = new Uint8Array(MAX_GRAINS);
    let count = 0;
    /** Where the play position has moved to by scanning, in the sound's frames. */
    let scanned = 0;
    /** Samples until the next grain starts. */
    let until = 0;
    let level = -1;

    function start(at: number, p: GrainParams) {
      if (len < 8) return;
      // A free slot, else the oldest grain makes room (it is cut where its window is, so it is faded quickly instead).
      let slot = -1;
      let oldest = -1;
      let oldAge = -1;
      for (let i = 0; i < MAX_GRAINS; i++) {
        if (!gOn[i]) {
          slot = i;
          break;
        }
        if (gAge[i]! > oldAge) {
          oldAge = gAge[i]!;
          oldest = i;
        }
      }
      if (slot < 0) {
        // The oldest grain fades out from where its window is, over 2 ms (no click), and makes room.
        const o = oldest;
        const fade = Math.max(1, Math.round(0.002 * sampleRate));
        if (gEdge[o]! >= 0 && gLen[o]! - gAge[o]! > fade) {
          const w = windowAt(o, gAge[o]!);
          gL[o] = gL[o]! * w;
          gR[o] = gR[o]! * w;
          gEdge[o] = -1;
          gAge[o] = 0;
          gLen[o] = fade;
        }
        return;
      }
      const baseSpeed = rate / sampleRate;
      let cents = formant ? 0 : p.detune;
      if (p.pitchSpray > 0) cents += snapCents((random() * 2 - 1) * p.pitchSpray, opts.snap);
      let inc = baseSpeed * Math.pow(2, cents / 1200);
      let n: number;
      if (formant) {
        const hz = Math.min(2000, Math.max(20, opts.rootHz * Math.pow(2, p.detune / 1200)));
        n = Math.max(8, Math.round((2 * sampleRate) / hz));
      } else n = Math.max(8, Math.round((Math.min(500, Math.max(5, p.size)) / 1000) * sampleRate));
      // The grain must fit in the sound: a shorter grain where it would not.
      let span = n * inc;
      if (span > len - 2) {
        n = Math.max(8, Math.floor((len - 2) / inc));
        span = n * inc;
      }
      const reverse = p.reverse > 0 && random() < p.reverse;
      const centre = Math.min(1, Math.max(0, p.position)) * (len - 1) + scanned;
      const spray = p.spray > 0 ? (random() * 2 - 1) * p.spray * len : 0;
      let from = centre + spray;
      // Wrapped into the sound, then kept where the whole grain fits.
      from = ((from % len) + len) % len;
      from = Math.min(len - 2 - span, Math.max(0, from));
      const lev = inc > 1.35 ? Math.min(3, Math.floor(Math.log2(inc / 1.35)) + 1) : 0;
      const k = 1 / (1 << lev);
      if (reverse) {
        gPos[slot] = (from + span) * k;
        inc = -inc;
      } else gPos[slot] = from * k;
      gInc[slot] = inc * k;
      gLev[slot] = lev;
      gAge[slot] = 0;
      gLen[slot] = n;
      gEdge[slot] = formant || !sharp ? 0 : Math.max(1, Math.min(Math.round(SHARP_EDGE * sampleRate), Math.floor(n / 4)));
      // Equal-power pan, and a level that keeps the sum about as loud however many grains overlap.
      const pan = p.spread > 0 ? (random() * 2 - 1) * Math.min(1, p.spread) : 0;
      const overlap = formant ? 2 : (p.density * n) / sampleRate;
      const norm = 1 / Math.sqrt(1 + overlap * (sharp ? 0.8 : 0.375));
      const a = ((pan + 1) * Math.PI) / 4;
      gL[slot] = Math.cos(a) * Math.SQRT2 * norm;
      gR[slot] = Math.sin(a) * Math.SQRT2 * norm;
      gDelay[slot] = at;
      gOn[slot] = 1;
      count++;
    }

    /** Grain `i`'s window at age `t`. */
    function windowAt(i: number, t: number): number {
      const n = gLen[i]!;
      const e = gEdge[i]!;
      if (e === 0) return HANN[Math.floor((t / n) * WIN)]!;
      if (e < 0) return 1 - t / n; // a cut grain's short tail
      if (t < e) return HANN[Math.floor((t / e) * (WIN / 2))]!;
      if (t > n - e) return HANN[Math.floor(((n - t) / e) * (WIN / 2))]!;
      return 1;
    }

    return {
      active: () => count,
      process(L, R, n, p) {
        const lv = Math.max(0, Math.min(1, p.level));
        if (level < 0) level = lv;
        // New grains in this block, at their own samples.
        if (formant) {
          const hz = Math.min(2000, Math.max(20, opts.rootHz * Math.pow(2, p.detune / 1200)));
          const every = sampleRate / hz;
          while (until < n) {
            start(Math.max(0, Math.floor(until)), p);
            until += every;
          }
        } else {
          const every = sampleRate / Math.min(100, Math.max(1, p.density));
          while (until < n) {
            start(Math.max(0, Math.floor(until)), p);
            until += every;
          }
        }
        until -= n;
        // The play position moves on (frames of the sound per block).
        if (!(p.freeze > 0.5) && p.scan !== 0) {
          scanned += p.scan * n * (rate / sampleRate);
          if (scanned > len || scanned < -len) scanned %= len;
        }
        // The level glides over the block (no steps when it is turned).
        const l0 = level;
        const dl = (lv - l0) / n;
        level = lv;
        for (let i = 0; i < MAX_GRAINS; i++) {
          if (!gOn[i]) continue;
          const d = gDelay[i]!;
          gDelay[i] = 0;
          const gn = gLen[i]!;
          let age = gAge[i]!;
          let pos = gPos[i]!;
          const inc = gInc[i]!;
          const gl = gL[i]!;
          const gr = gR[i]!;
          const e = gEdge[i]!;
          const lv = mips[gLev[i]!]!;
          const chL = lv[0]!;
          const chR = lv[1] ?? lv[0]!;
          const end = Math.min(n, d + (gn - age));
          if (e === 0) {
            const k = WIN / gn;
            for (let s = d; s < end; s++) {
              const j = pos | 0;
              const f = pos - j;
              const w = HANN[(age * k) | 0]! * (l0 + dl * s);
              const a = chL[j]!;
              const b = chR[j]!;
              L[s] = L[s]! + (a + (chL[j + 1]! - a) * f) * w * gl;
              R[s] = R[s]! + (b + (chR[j + 1]! - b) * f) * w * gr;
              pos += inc;
              age++;
            }
          } else {
            for (let s = d; s < end; s++) {
              const j = pos | 0;
              const f = pos - j;
              const w = windowAt(i, age) * (l0 + dl * s);
              const a = chL[j]!;
              const b = chR[j]!;
              L[s] = L[s]! + (a + (chL[j + 1]! - a) * f) * w * gl;
              R[s] = R[s]! + (b + (chR[j + 1]! - b) * f) * w * gr;
              pos += inc;
              age++;
            }
          }
          gAge[i] = age;
          gPos[i] = pos;
          if (age >= gn) {
            gOn[i] = 0;
            count--;
          }
        }
      },
    };
  }

  return { makeVoice, snapCents, MAX_GRAINS };
}

export const GRAIN_DSP = grainDsp();
