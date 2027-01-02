// The multiband compressor ("OTT" style), the transient shaper and the
// retrospective recorder's ring buffer as plain sample math, with no Web
// Audio nodes. The same code runs in the tests and on the audio thread
// (node.ts sends this very function's source to an AudioWorklet, both while
// playing and in the OfflineAudioContext that draws a WAV or MP3 file), so
// what is heard and what is exported are the same sound. That is why
// everything is inside one function with nothing from outside it: its text
// is all the audio thread gets.
//
// Multiband: the sound is split in three bands (low, mid, high) by
// Linkwitz-Riley crossovers (24 dB/octave: two Butterworth filters in a row;
// the low band also goes through the high crossover's all-pass, so the three
// bands add back up to the input with a flat level). Each band is squashed
// from above (downward, near-limiting above its threshold) and lifted from
// below (upward: quiet detail brought up), as Xfer's OTT and Live's
// Multiband Dynamics do. Depth scales every band's gain change; Time scales
// the detectors' attack and release.
//
// Transient shaper: four envelope followers on the level, compared in dB (so
// the same hit played louder or softer is shaped the same): a fast against
// a slow attack finds the start of each hit (Attack lifts or softens it), a
// slow against a fast release finds the ring after it (Sustain lengthens or
// shortens it).

/** The multiband compressor's settings (also the Mixer's and the Sound Designer's). */
export interface MultibandSettings {
  /** 0–1: how much of each band's gain change is used (0: the bands pass untouched). */
  depth: number;
  /** 0.1–4: the detectors' attack and release times, as a multiple of the usual ones. */
  time: number;
  /** 0–1: the upward part (quiet sound lifted). */
  up: number;
  /** 0–1: the downward part (loud sound squashed). */
  down: number;
  /** dB into the bands, and out at the end. */
  inGain: number;
  outGain: number;
  /** Crossovers in Hz: low/mid and mid/high. */
  lowX: number;
  highX: number;
  /** Each band's gain after it is compressed (dB). */
  lowGain: number;
  midGain: number;
  highGain: number;
}

/** The transient shaper's settings. */
export interface TransientSettings {
  /** −1…1: softer or harder hits. */
  attack: number;
  /** −1…1: shorter or longer ring after each hit. */
  sustain: number;
  /** dB after it. */
  out: number;
}

export interface MultibandProcessor {
  set(s: MultibandSettings): void;
  /** An automation lane's value for `depth` from the next block on (at or below −50000: the knob's); it glides there over a few ms. */
  auto(key: string, value: number): void;
  /** Process `n` frames of the two channels in place. */
  process(L: Float32Array, R: Float32Array, n: number): void;
  /** Each band's gain change lately (dB, low, mid, high), for meters. */
  gains(): [number, number, number];
}

export interface TransientProcessor {
  set(s: TransientSettings): void;
  /** An automation lane's value for `attack` or `sustain` from the next block on (at or below −50000: the knob's); each glides there over a few ms. */
  auto(key: string, value: number): void;
  process(L: Float32Array, R: Float32Array, n: number): void;
}

export interface Ring {
  /** Keep `n` frames (they go in after what was kept before). */
  write(L: Float32Array, R: Float32Array, n: number, time: number): void;
  /** Frames kept (up to the ring's length). */
  frames(): number;
  /** The kept sound, oldest first; `end`: the clock time just after its last frame; `contiguous`: how many of the last frames follow each other with no silence left out. */
  snapshot(): { left: Float32Array; right: Float32Array; end: number; contiguous: number };
  /** While on, silence is kept too (the transport is playing: the bars must stay in place). */
  hold(on: boolean): void;
  clear(): void;
}

export interface DynamicsDsp {
  makeMultiband(rate: number, s: MultibandSettings): MultibandProcessor;
  makeTransient(rate: number, s: TransientSettings): TransientProcessor;
  makeRing(rate: number, seconds: number): Ring;
  /** The two LR4 halves and the all-pass, for the tests: the coefficients of a low/high pass or all-pass biquad. */
  coefficients(type: 'lp' | 'hp' | 'ap', f: number, rate: number): number[];
  /** The gain change (dB) of one band at a steady level (dB), as the detector sees it. */
  bandCurve(band: number, level: number, s: MultibandSettings, depthNow?: number): number;
}

export function dynamicsDsp(): DynamicsDsp {
  const LN10_20 = Math.LN10 / 20;
  const toDb = (x: number) => 8.685889638 * Math.log(x + 1e-12);
  const fromDb = (d: number) => Math.exp(d * LN10_20);
  const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

  // ---- Biquads (the Audio EQ Cookbook), normalized: [b0, b1, b2, a1, a2] --------------------

  function coefficients(type: 'lp' | 'hp' | 'ap', f: number, rate: number): number[] {
    const w0 = (2 * Math.PI * clamp(f, 10, rate * 0.45)) / rate;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
    const a0 = 1 + alpha;
    let b: number[];
    if (type === 'lp') b = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2];
    else if (type === 'hp') b = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
    else b = [1 - alpha, -2 * cos, 1 + alpha];
    return [b[0]! / a0, b[1]! / a0, b[2]! / a0, (-2 * cos) / a0, (1 - alpha) / a0];
  }

  /** A biquad's state for one channel (transposed direct form II). */
  function filt() {
    return { z1: 0, z2: 0 };
  }
  type F = { z1: number; z2: number };
  function run(c: number[], s: F, x: number): number {
    const y = c[0]! * x + s.z1;
    s.z1 = c[1]! * x - c[3]! * y + s.z2;
    s.z2 = c[2]! * x - c[4]! * y;
    return y;
  }

  /** A follower's coefficient for a time in seconds (one pole: 63% of the way in that time). */
  const coef = (sec: number, rate: number) => 1 - Math.exp(-1 / Math.max(1, sec * rate));

  // ---- Multiband ---------------------------------------------------------------------

  // Per band (low, mid, high): thresholds (dBFS, after the input gain) and the detectors' times (seconds), as OTT has them.
  const DOWN_T = [-33.8, -30.2, -35.5];
  const UP_T = [-40.8, -41.8, -40.8];
  const ATTACK = [0.0478, 0.0224, 0.0135];
  const RELEASE = [0.282, 0.282, 0.132];
  /** Downward ratio (near limiting) and upward ratio. */
  const DOWN_R = 66.7;
  const UP_R = 4.17;
  /** The most a band is lifted (dB), and the level below which it is not lifted at all (no noise brought up from silence). */
  const MAX_UP = 24;
  const FLOOR = -80;
  const KNEE = 6;
  /** How far (dB) a sudden hit may go over the slow detector before the fast one takes over. */
  const GUARD = 6;

  function bandCurve(band: number, level: number, s: MultibandSettings, depthNow?: number): number {
    const depth = clamp(num(depthNow ?? s.depth, 1), 0, 1);
    let g = 0;
    // Downward, with a soft knee.
    const over = level - DOWN_T[band]!;
    const slopeD = (1 - 1 / DOWN_R) * clamp(num(s.down, 1), 0, 1);
    if (over >= KNEE / 2) g -= over * slopeD;
    else if (over > -KNEE / 2) g -= (slopeD * (over + KNEE / 2) ** 2) / (2 * KNEE);
    // Upward, faded out near the floor.
    const under = UP_T[band]! - level;
    if (under > 0 && level > FLOOR) {
      const fade = clamp((level - FLOOR) / 12, 0, 1);
      g += Math.min(MAX_UP, under * (1 - 1 / UP_R) * clamp(num(s.up, 1), 0, 1)) * fade;
    }
    return g * depth;
  }

  function makeMultiband(rate: number, s0: MultibandSettings): MultibandProcessor {
    let s = s0;
    let lo: number[] = [];
    let hi: number[] = [];
    let ap: number[] = [];
    const att = [0, 0, 0];
    const rel = [0, 0, 0];
    const bandGain = [0, 0, 0];
    let inG = 1;
    let outG = 1;
    // Filter states: per channel, the low/mid crossover's two low and two high passes, the mid/high one's, and the all-pass.
    const st = [0, 1].map(() => ({
      l1: filt(),
      l2: filt(),
      h1: filt(),
      h2: filt(),
      m1: filt(),
      m2: filt(),
      t1: filt(),
      t2: filt(),
      a: filt(),
    }));
    const env = [0, 0, 0];
    // A fast follower beside each band's own: a hit after a quiet stretch is caught within a few dB, not let through lifted.
    const fast = [0, 0, 0];
    const fastA = 1;
    const gr = [0, 0, 0];
    const shown = [0, 0, 0];
    function set(x: MultibandSettings) {
      s = x;
      const lowX = clamp(num(x.lowX, 120), 40, 1000);
      const highX = clamp(num(x.highX, 2500), lowX * 1.5, 16000);
      lo = coefficients('lp', lowX, rate);
      hi = coefficients('hp', lowX, rate);
      const lo2 = coefficients('lp', highX, rate);
      const hi2 = coefficients('hp', highX, rate);
      ap = coefficients('ap', highX, rate);
      mlo = lo2;
      mhi = hi2;
      const t = clamp(num(x.time, 1), 0.1, 4);
      for (let b = 0; b < 3; b++) {
        att[b] = coef(ATTACK[b]! * t, rate);
        rel[b] = coef(RELEASE[b]! * t, rate);
      }
      bandGain[0] = fromDb(clamp(num(x.lowGain, 0), -24, 24));
      bandGain[1] = fromDb(clamp(num(x.midGain, 0), -24, 24));
      bandGain[2] = fromDb(clamp(num(x.highGain, 0), -24, 24));
      inG = fromDb(clamp(num(x.inGain, 0), -24, 24));
      outG = fromDb(clamp(num(x.outGain, 0), -24, 24));
    }
    let mlo: number[] = [];
    let mhi: number[] = [];
    set(s0);
    // The gain is worked out every few frames (cheap) and followed sample by sample.
    const STEP = 8;
    const cur = [1, 1, 1];
    const tgt = [1, 1, 1];
    // The gain comes down at once (a hit is caught) and goes up smoothly (nothing lifted in a rush as a sound starts).
    const down = coef(0.00004, rate);
    const seen = [0, 0, 0];
    const up = coef(0.01, rate);
    let count = 0;
    // Automation of the depth: the lane's value (NaN: the knob's), and the depth heard, gliding to it.
    let depthLane = NaN;
    let depthNow = -1;
    const glide = coef(0.004, rate);
    const bl = [0, 0, 0];
    const br = [0, 0, 0];
    function process(L: Float32Array, R: Float32Array, n: number) {
      const a = st[0]!;
      const b = st[1]!;
      const depthT = clamp(num(Number.isNaN(depthLane) ? s.depth : depthLane, 1), 0, 1);
      if (depthNow < 0) depthNow = depthT;
      for (let i = 0; i < n; i++) {
        if (depthNow !== depthT) {
          depthNow += (depthT - depthNow) * glide;
          if (Math.abs(depthT - depthNow) < 1e-5) depthNow = depthT;
        }
        const xl = L[i]! * inG;
        const xr = R[i]! * inG;
        // Low band, and the rest, at the low crossover (LR4: each half twice).
        let lowL = run(lo, a.l2, run(lo, a.l1, xl));
        let lowR = run(lo, b.l2, run(lo, b.l1, xr));
        const restL = run(hi, a.h2, run(hi, a.h1, xl));
        const restR = run(hi, b.h2, run(hi, b.h1, xr));
        // The low band through the high crossover's all-pass (so the three add back up flat).
        lowL = run(ap, a.a, lowL);
        lowR = run(ap, b.a, lowR);
        bl[0] = lowL;
        br[0] = lowR;
        bl[1] = run(mlo, a.m2, run(mlo, a.m1, restL));
        br[1] = run(mlo, b.m2, run(mlo, b.m1, restR));
        bl[2] = run(mhi, a.t2, run(mhi, a.t1, restL));
        br[2] = run(mhi, b.t2, run(mhi, b.t1, restR));
        let yl = 0;
        let yr = 0;
        for (let k = 0; k < 3; k++) {
          // Stereo-linked peak follower.
          const v = Math.max(Math.abs(bl[k]!), Math.abs(br[k]!));
          const e = env[k]!;
          env[k] = e + (v > e ? att[k]! : rel[k]!) * (v - e);
          const f = fast[k]!;
          fast[k] = f + (v > f ? fastA : rel[k]!) * (v - f);
          // Worked out every few frames, and at once when a band suddenly gets louder (a hit).
          if (count === 0 || fast[k]! > seen[k]! * 1.25) {
            seen[k] = fast[k]!;
            const g = bandCurve(k, Math.max(toDb(env[k]!), toDb(fast[k]!) - GUARD), s, depthNow);
            gr[k] = g;
            tgt[k] = fromDb(g) * bandGain[k]!;
          }
          const c = cur[k]!;
          cur[k] = c + (tgt[k]! > c ? up : down) * (tgt[k]! - c);
          yl += bl[k]! * cur[k]!;
          yr += br[k]! * cur[k]!;
        }
        if (++count === STEP) count = 0;
        L[i] = yl * outG;
        R[i] = yr * outG;
      }
      for (let k = 0; k < 3; k++) shown[k] = gr[k]!;
    }
    function auto(key: string, value: number) {
      if (key === 'depth') depthLane = value > -50000 && Number.isFinite(value) ? value : NaN;
    }
    return { set, auto, process, gains: () => [shown[0]!, shown[1]!, shown[2]!] };
  }

  // ---- Transient shaper --------------------------------------------------------------

  function makeTransient(rate: number, s0: TransientSettings): TransientProcessor {
    let attack = 0;
    let sustain = 0;
    let out = 1;
    const fastA = coef(0.0008, rate);
    const slowA = coef(0.02, rate);
    const midR = coef(0.08, rate);
    const fastR = coef(0.025, rate);
    const slowR = coef(0.3, rate);
    const quick = coef(0.0005, rate);
    const smooth = coef(0.0004, rate);
    const drop = coef(0.00005, rate);
    // Four followers: fast and slow attack (both with the same release), slow and fast release (both with a quick attack).
    let eFA = 0;
    let eSA = 0;
    let eSR = 0;
    let eFR = 0;
    let g = 0;
    // The knobs (or the automation lanes' values, NaN: none), and attack and sustain as heard, gliding to them.
    let attackKnob = 0;
    let sustainKnob = 0;
    let attackLane = NaN;
    let sustainLane = NaN;
    let started = false;
    const glide = coef(0.004, rate);
    function set(x: TransientSettings) {
      attackKnob = clamp(num(x.attack, 0), -1, 1);
      sustainKnob = clamp(num(x.sustain, 0), -1, 1);
      out = fromDb(clamp(num(x.out, 0), -24, 24));
    }
    set(s0);
    function auto(key: string, value: number) {
      const v = value > -50000 && Number.isFinite(value) ? clamp(value, -1, 1) : NaN;
      if (key === 'attack') attackLane = v;
      else if (key === 'sustain') sustainLane = v;
    }
    function process(L: Float32Array, R: Float32Array, n: number) {
      const aT = Number.isNaN(attackLane) ? attackKnob : attackLane;
      const sT = Number.isNaN(sustainLane) ? sustainKnob : sustainLane;
      if (!started) {
        attack = aT;
        sustain = sT;
        started = true;
      }
      for (let i = 0; i < n; i++) {
        if (attack !== aT) attack = Math.abs(aT - attack) < 1e-5 ? aT : attack + (aT - attack) * glide;
        if (sustain !== sT) sustain = Math.abs(sT - sustain) < 1e-5 ? sT : sustain + (sT - sustain) * glide;
        const l = L[i]!;
        const r = R[i]!;
        const v = Math.max(Math.abs(l), Math.abs(r));
        eFA += (v > eFA ? fastA : midR) * (v - eFA);
        eSA += (v > eSA ? slowA : midR) * (v - eSA);
        eSR += (v > eSR ? quick : slowR) * (v - eSR);
        eFR += (v > eFR ? quick : fastR) * (v - eFR);
        const level = toDb(eFA);
        // The hit's start: how far the fast follower is ahead of the slow one (dB).
        const onset = clamp(toDb(eFA) - toDb(eSA), 0, 24);
        // The ring after it: how far the slow release hangs over the fast one (dB).
        const tail = clamp(toDb(eSR) - toDb(eFR), 0, 24);
        // A new hit ends the ring of the one before: the sustain gives way to it at once.
        const gate = onset > 6 ? 0 : 1 - onset / 6;
        let target = attack * onset * 0.6 + sustain * tail * 1.1 * gate;
        target = clamp(target, -18, 12);
        // Nothing lifted out of silence.
        if (level < -70) target *= clamp((level + 90) / 20, 0, 1);
        // Down at once when a hit comes (a lifted ring must not lift the hit after it), up smoothly.
        g += (target < g ? drop : smooth) * (target - g);
        const k = fromDb(g) * out;
        L[i] = l * k;
        R[i] = r * k;
      }
    }
    return { set, auto, process };
  }

  // ---- The recorder's ring -----------------------------------------------------------

  function makeRing(rate: number, seconds: number): Ring {
    const size = Math.max(rate, Math.round(rate * clamp(seconds, 1, 600)));
    // 16-bit: half the memory of floats, and far below what anyone hears.
    const left = new Int16Array(size);
    const right = new Int16Array(size);
    let at = 0;
    let filled = 0;
    let end = 0;
    let contiguous = 0;
    let quiet = 0;
    let holding = false;
    /** Silence kept after a sound before the recorder rests (seconds). */
    const REST = Math.round(rate * 1);
    const q = (x: number) => (x >= 1 ? 32767 : x <= -1 ? -32767 : Math.round(x * 32767));
    function write(L: Float32Array, R: Float32Array, n: number, time: number) {
      let peak = 0;
      for (let i = 0; i < n; i++) {
        const v = Math.abs(L[i]!) + Math.abs(R[i]!);
        if (v > peak) peak = v;
      }
      if (peak < 2e-5) quiet += n;
      else quiet = 0;
      // Resting: a long silence is not kept (nothing playing: the ring costs next to nothing).
      if (!holding && quiet > REST) {
        contiguous = 0;
        return;
      }
      for (let i = 0; i < n; i++) {
        left[at] = q(L[i]!);
        right[at] = q(R[i]!);
        if (++at === size) at = 0;
      }
      filled = Math.min(size, filled + n);
      contiguous = Math.min(size, contiguous + n);
      end = time + n / rate;
    }
    function snapshot() {
      const n = filled;
      const l = new Float32Array(n);
      const r = new Float32Array(n);
      const start = (at - n + size) % size;
      for (let i = 0; i < n; i++) {
        const j = (start + i) % size;
        l[i] = left[j]! / 32767;
        r[i] = right[j]! / 32767;
      }
      return { left: l, right: r, end, contiguous: Math.min(contiguous, n) };
    }
    return {
      write,
      frames: () => filled,
      snapshot,
      hold(on: boolean) {
        holding = on;
      },
      clear() {
        at = 0;
        filled = 0;
        contiguous = 0;
        quiet = 0;
      },
    };
  }

  return { makeMultiband, makeTransient, makeRing, coefficients, bandCurve };
}
