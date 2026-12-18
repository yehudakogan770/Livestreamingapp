// The mastering chain and the loudness meter as plain sample math, with no
// Web Audio nodes: the same code runs in the page and its worker (measuring
// a mix, mastering a file for export) and in the audio thread while playing
// (live.ts sends this very function's source to an AudioWorklet). That is why
// everything is inside one function with nothing from outside it: its text
// is all the audio thread gets.
//
// The chain, in order: trim (brings any mix to a set level, so the glue acts
// the same on a quiet mix as on a loud one), EQ (low cut, low shelf, mid
// bell, high shelf), glue compressor (stereo linked, soft knee), stereo
// width (mid/side, with the lows kept in the middle), drive into a
// look-ahead true-peak limiter (4× oversampled peaks: nothing over the
// ceiling, between samples either), then the output level.
//
// The meter follows ITU-R BS.1770-4 / EBU R128: K-weighting, 400 ms blocks
// every 100 ms, the absolute (−70 LUFS) and relative (−10 LU) gates for the
// integrated loudness, 3 s short-term loudness and its range (LRA), and the
// true peak (4× oversampled).

/** The numbers the chain runs on (mastering.ts makes them from the saved settings). */
export interface ChainSettings {
  /** dB before everything (the level-setting trim). */
  trim: number;
  /** Hz; 20 or less: off. */
  lowCut: number;
  lowGain: number;
  lowFreq: number;
  midGain: number;
  midFreq: number;
  highGain: number;
  highFreq: number;
  glueOn: boolean;
  /** dBFS (after the trim). */
  glueThreshold: number;
  glueRatio: number;
  /** ms. */
  glueAttack: number;
  glueRelease: number;
  /** 0 (mono) … 1.5; 1 leaves it as it is. */
  width: number;
  /** Below about 120 Hz in the middle (no side). */
  monoBass: boolean;
  /** A soft clipper in front of the limiter: it rounds off the tallest peaks (kicks, snares), so a mix gets loud without the limiter pumping. */
  clip: boolean;
  /** dB into the limiter. */
  drive: number;
  /** dBTP: the most any sample, or any point between samples, may reach. */
  ceiling: number;
  /** ms the limiter takes to let go. */
  release: number;
  /** dB after everything (level matching for A/B listening; 0 normally). */
  out: number;
}

/** A loudness reading (LUFS, LU and dBTP; −Infinity where there was nothing to measure). */
export interface LoudnessReading {
  /** Integrated (gated) loudness of everything since the start or the last reset. */
  integrated: number;
  /** The last 400 ms. */
  momentary: number;
  /** The last 3 s. */
  shortTerm: number;
  /** The loudest 3 s. */
  shortTermMax: number;
  /** Seconds in at which the loudest 3 s end. */
  shortTermMaxAt: number;
  /** Loudness range (LRA, EBU Tech 3342). */
  range: number;
  /** Highest true peak (dBTP). */
  truePeak: number;
}

export interface LoudnessMeter {
  /** Measure `n` frames of the left and right channels (`right` null: mono). */
  add(left: Float32Array, right: Float32Array | null, n: number, from?: number): void;
  read(): LoudnessReading;
  reset(): void;
}

export interface MasterChain {
  /** Process `n` frames in place. The output is `latency` frames late. */
  process(left: Float32Array, right: Float32Array, n: number): void;
  set(s: ChainSettings): void;
  /** Frames the output is delayed by (the limiter's look-ahead). */
  readonly latency: number;
  /** Gain reduction now (dB, 0 or below): the glue's and the limiter's, the most since the last call. */
  takeReduction(): { glue: number; limiter: number };
  reset(): void;
}

export interface MasteringDsp {
  /** `truePeak` false: loudness only (quicker; the reading's truePeak is the sample peak). */
  makeMeter(rate: number, truePeak?: boolean): LoudnessMeter;
  makeChain(rate: number, s: ChainSettings): MasterChain;
  /** Coefficients of a filter, normalized: [b0, b1, b2, a1, a2] (the Audio EQ Cookbook). */
  biquad(type: 'lowshelf' | 'highshelf' | 'peaking' | 'highpass' | 'lowpass', f: number, q: number, gain: number, rate: number): number[];
}

/**
 * The DSP itself. Self-contained on purpose: live.ts sends its text to the
 * audio thread. Call it once and keep what it returns.
 */
export function masteringDsp(): MasteringDsp {
  const LN10_20 = Math.LN10 / 20;
  const dbLin = (db: number) => Math.exp(db * LN10_20);
  const linDb = (x: number) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
  const clampN = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

  function biquad(type: 'lowshelf' | 'highshelf' | 'peaking' | 'highpass' | 'lowpass', f: number, q: number, gain: number, rate: number): number[] {
    const w0 = (2 * Math.PI * clampN(f, 1, rate / 2 - 1)) / rate;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const A = Math.pow(10, gain / 40);
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    if (type === 'lowpass' || type === 'highpass') {
      const alpha = sin / (2 * q);
      const lp = type === 'lowpass';
      b1 = lp ? 1 - cos : -(1 + cos);
      b0 = Math.abs(b1) / 2;
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else if (type === 'peaking') {
      const alpha = sin / (2 * q);
      b0 = 1 + alpha * A;
      b1 = -2 * cos;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cos;
      a2 = 1 - alpha / A;
    } else {
      // Shelf slope 1.
      const s = 2 * Math.sqrt(A) * (sin / 2) * Math.SQRT2;
      if (type === 'lowshelf') {
        b0 = A * (A + 1 - (A - 1) * cos + s);
        b1 = 2 * A * (A - 1 - (A + 1) * cos);
        b2 = A * (A + 1 - (A - 1) * cos - s);
        a0 = A + 1 + (A - 1) * cos + s;
        a1 = -2 * (A - 1 + (A + 1) * cos);
        a2 = A + 1 + (A - 1) * cos - s;
      } else {
        b0 = A * (A + 1 + (A - 1) * cos + s);
        b1 = -2 * A * (A - 1 + (A + 1) * cos);
        b2 = A * (A + 1 + (A - 1) * cos - s);
        a0 = A + 1 - (A - 1) * cos + s;
        a1 = 2 * (A - 1 - (A + 1) * cos);
        a2 = A + 1 - (A - 1) * cos - s;
      }
    }
    return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  }

  /** A filter on one channel (transposed direct form II). */
  function filter(c: number[]) {
    let z1 = 0;
    let z2 = 0;
    let [b0, b1, b2, a1, a2] = c as [number, number, number, number, number];
    return {
      run(x: number): number {
        const y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        return y;
      },
      set(n: number[]) {
        [b0, b1, b2, a1, a2] = n as [number, number, number, number, number];
      },
      reset() {
        z1 = 0;
        z2 = 0;
      },
    };
  }

  // ---- K-weighting (BS.1770-4; the coefficients for any rate, as libebur128 works them out) ----

  function kWeighting(rate: number): [number[], number[]] {
    let f0 = 1681.974450955533;
    const G = 3.999843853973347;
    let Q = 0.7071752369554196;
    let K = Math.tan((Math.PI * f0) / rate);
    const Vh = Math.pow(10, G / 20);
    const Vb = Math.pow(Vh, 0.4996667741545416);
    let a0 = 1 + K / Q + K * K;
    const shelf = [
      (Vh + (Vb * K) / Q + K * K) / a0,
      (2 * (K * K - Vh)) / a0,
      (Vh - (Vb * K) / Q + K * K) / a0,
      (2 * (K * K - 1)) / a0,
      (1 - K / Q + K * K) / a0,
    ];
    f0 = 38.13547087602444;
    Q = 0.5003270373238773;
    K = Math.tan((Math.PI * f0) / rate);
    a0 = 1 + K / Q + K * K;
    const hp = [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
    return [shelf, hp];
  }

  // ---- True peak: 4× oversampling (a 48-tap windowed-sinc interpolator, 12 taps a phase) ----

  const TP_TAPS = 12;
  const TP_PHASES = 4;
  /** Frames the true-peak reading of a frame comes late by. */
  const TP_DELAY = TP_TAPS / 2;
  const TP_COEF: Float64Array[] = (() => {
    const n = TP_TAPS * TP_PHASES;
    const center = (n - 1) / 2;
    const h = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i - center) / TP_PHASES;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      // Blackman–Harris window.
      const w = (2 * Math.PI * i) / (n - 1);
      h[i] = sinc * (0.35875 - 0.48829 * Math.cos(w) + 0.14128 * Math.cos(2 * w) - 0.01168 * Math.cos(3 * w));
    }
    const phases: Float64Array[] = [];
    for (let p = 0; p < TP_PHASES; p++) {
      const c = new Float64Array(TP_TAPS);
      let sum = 0;
      for (let j = 0; j < TP_TAPS; j++) sum += c[j] = h[j * TP_PHASES + p]!;
      // Reversed, to run over the history oldest first.
      const rev = new Float64Array(TP_TAPS);
      for (let j = 0; j < TP_TAPS; j++) rev[j] = c[TP_TAPS - 1 - j]! / sum;
      phases.push(rev);
    }
    return phases;
  })();

  /**
   * Follows one channel and gives, for each frame, the highest point of the
   * sound between the frame TP_DELAY back and the one before it (4× oversampled).
   * Below `quiet` the samples are taken as they are (no point between two
   * quiet samples can be loud), which saves most of the work.
   */
  function truePeakFollower(quietAt: number) {
    let quiet = quietAt;
    const hist = new Float64Array(TP_TAPS * 2);
    let at = 0;
    let hot = 0;
    return {
      next(x: number): number {
        hist[at] = x;
        hist[at + TP_TAPS] = x;
        at = (at + 1) % TP_TAPS;
        const ax = x < 0 ? -x : x;
        if (ax > quiet) hot = TP_TAPS;
        const mid = hist[at + TP_TAPS - TP_DELAY]!;
        const amid = mid < 0 ? -mid : mid;
        if (hot <= 0) return amid;
        hot--;
        let peak = amid;
        for (let p = 1; p < TP_PHASES; p++) {
          const c = TP_COEF[p]!;
          let y = 0;
          // Oldest first: hist[at] is the oldest frame held.
          for (let j = 0; j < TP_TAPS; j++) y += c[j]! * hist[at + j]!;
          const ay = y < 0 ? -y : y;
          if (ay > peak) peak = ay;
        }
        return peak;
      },
      setQuiet(q: number) {
        quiet = q;
      },
      reset() {
        hist.fill(0);
        hot = 0;
      },
    };
  }

  // ---- The loudness meter ---------------------------------------------------------------------

  /** Loudness blocks are kept in 0.1 dB bins from −70 to +10 LUFS. */
  const BIN_LO = -70;
  const BINS = 800;
  const loudness = (meanSquare: number) => (meanSquare > 0 ? -0.691 + 10 * Math.log10(meanSquare) : -Infinity);
  const binOf = (l: number) => clampN(Math.floor((l - BIN_LO) * 10), 0, BINS - 1);

  function makeMeter(rate: number, truePeak = true): LoudnessMeter {
    const [ks, kh] = kWeighting(rate);
    const filters = [0, 1].map(() => [filter(ks!), filter(kh!)]);
    const tps = [truePeakFollower(truePeak ? 0.1 : Infinity), truePeakFollower(truePeak ? 0.1 : Infinity)];
    const sub = Math.max(1, Math.round(rate / 10));
    // The last 30 sub-blocks of 100 ms (3 s).
    const ring = new Float64Array(30);
    let filled = 0;
    let ringAt = 0;
    let acc = 0;
    let accN = 0;
    let frames = 0;
    // Integrated: each 400 ms block's mean square, by its loudness bin (count and sum).
    const iCount = new Float64Array(BINS);
    const iSum = new Float64Array(BINS);
    // Loudness range: each 3 s block's mean square, the same way.
    const sCount = new Float64Array(BINS);
    const sSum = new Float64Array(BINS);
    let momentary = -Infinity;
    let shortTerm = -Infinity;
    let shortMax = -Infinity;
    let shortMaxAt = 0;
    let peak = 0;
    let mono = false;

    const mean = (count: number) => {
      let s = 0;
      for (let i = 0; i < count; i++) s += ring[(ringAt - 1 - i + 30) % 30]!;
      return s / count;
    };

    function subBlockDone() {
      ring[ringAt] = acc / accN;
      ringAt = (ringAt + 1) % 30;
      if (filled < 30) filled++;
      acc = 0;
      accN = 0;
      if (filled >= 4) {
        const ms = mean(4);
        momentary = loudness(ms);
        if (momentary > BIN_LO) {
          const b = binOf(momentary);
          iCount[b]!++;
          iSum[b]! += ms;
        }
      }
      if (filled >= 30) {
        const ms = mean(30);
        shortTerm = loudness(ms);
        if (shortTerm > shortMax) {
          shortMax = shortTerm;
          shortMaxAt = frames / rate;
        }
        if (shortTerm > BIN_LO) {
          const b = binOf(shortTerm);
          sCount[b]!++;
          sSum[b]! += ms;
        }
      } else if (filled >= 4) {
        // Under 3 s so far: what there is.
        shortTerm = loudness(mean(filled));
      }
    }

    function gatedMean(count: Float64Array, sum: Float64Array, relative: number): { gate: number; mean: number } {
      let n = 0;
      let s = 0;
      for (let b = 0; b < BINS; b++) {
        n += count[b]!;
        s += sum[b]!;
      }
      if (!n) return { gate: -Infinity, mean: 0 };
      const gate = loudness(s / n) + relative;
      const from = binOf(gate);
      n = 0;
      s = 0;
      for (let b = from; b < BINS; b++) {
        n += count[b]!;
        s += sum[b]!;
      }
      return { gate, mean: n ? s / n : 0 };
    }

    return {
      add(left, right, n, from = 0) {
        if (!right) mono = true;
        const [l1, l2] = filters[0]!;
        const [r1, r2] = filters[1]!;
        const tl = tps[0]!;
        const tr = tps[1]!;
        for (let i = from; i < from + n; i++) {
          const xl = left[i]!;
          const yl = l2!.run(l1!.run(xl));
          let e = yl * yl;
          let p = tl.next(xl);
          if (right) {
            const xr = right[i]!;
            const yr = r2!.run(r1!.run(xr));
            e += yr * yr;
            const pr = tr.next(xr);
            if (pr > p) p = pr;
          }
          if (p > peak) peak = p;
          acc += e;
          accN++;
          frames++;
          if (accN >= sub) subBlockDone();
        }
      },
      read(): LoudnessReading {
        const integrated = gatedMean(iCount, iSum, -10).mean;
        // LRA: short-term blocks over −70 LUFS and −20 LU under their mean; the 10th to the 95th percentile.
        const { gate } = gatedMean(sCount, sSum, -20);
        let range = 0;
        if (Number.isFinite(gate)) {
          const from = binOf(gate);
          let total = 0;
          for (let b = from; b < BINS; b++) total += sCount[b]!;
          if (total > 0) {
            const pct = (q: number) => {
              let seen = 0;
              for (let b = from; b < BINS; b++) {
                seen += sCount[b]!;
                if (seen >= q * total) return BIN_LO + (b + 0.5) / 10;
              }
              return BIN_LO + BINS / 10;
            };
            range = Math.max(0, pct(0.95) - pct(0.1));
          }
        }
        // A mono file counts its one channel as both (as it would play on two speakers).
        const monoAdd = mono ? 3.0103 : 0;
        return {
          integrated: integrated > 0 ? loudness(integrated) + monoAdd : -Infinity,
          momentary: momentary + monoAdd,
          shortTerm: shortTerm + monoAdd,
          shortTermMax: shortMax + monoAdd,
          shortTermMaxAt: shortMaxAt,
          range,
          truePeak: linDb(peak),
        };
      },
      reset() {
        for (const f of filters) for (const x of f) x.reset();
        for (const t of tps) t.reset();
        ring.fill(0);
        filled = 0;
        ringAt = 0;
        acc = 0;
        accN = 0;
        frames = 0;
        iCount.fill(0);
        iSum.fill(0);
        sCount.fill(0);
        sSum.fill(0);
        momentary = -Infinity;
        shortTerm = -Infinity;
        shortMax = -Infinity;
        shortMaxAt = 0;
        peak = 0;
        mono = false;
      },
    };
  }

  // ---- The chain --------------------------------------------------------------------------

  function makeChain(rate: number, first: ChainSettings): MasterChain {
    let s = first;
    // EQ: low cut (two 12 dB/oct stages), low shelf, mid bell, high shelf, for each channel.
    const eq = [0, 1].map(() => [0, 1, 2, 3, 4].map(() => filter([1, 0, 0, 0, 0])));
    let eqUsed = [false, false, false, false, false];
    // The side's own low cut (keeps the lows in the middle).
    const sideCut = filter(biquad('highpass', 120, Math.SQRT1_2, 0, rate));
    // Glue: an RMS level (5 ms), the gain worked out every CTRL frames and smoothed in dB.
    const CTRL = 16;
    let env = 0;
    let glueGr = 0;
    let glueFrom = 1;
    let glueTo = 1;
    let ctrlAt = 0;
    const envCoef = Math.exp(-1 / (0.005 * rate));
    let atkCoef = 0;
    let relCoef = 0;
    // Limiter: look-ahead L frames, the needed gain's minimum over W frames, averaged over A.
    const L = Math.max(8, Math.round(rate * 0.0015));
    const W = L + 4;
    const A = L - 2;
    const D = L + TP_DELAY;
    const tpL = truePeakFollower(0.25);
    const tpR = truePeakFollower(0.25);
    const delayL = new Float64Array(D + 1);
    const delayR = new Float64Array(D + 1);
    let delayAt = 0;
    // A monotonic queue (ring) for the running minimum of the needed gain over W frames.
    const qVal = new Float64Array(W + 2);
    const qIdx = new Float64Array(W + 2);
    let qHead = 0;
    let qLen = 0;
    let index = 0;
    // The running average of that minimum over A frames.
    const avgRing = new Float64Array(A).fill(1);
    let avgAt = 0;
    let avgSum = A;
    let gain = 1;
    let limRel = 0;
    let limGr = 0;
    let ceil = 1;
    let clipKnee = 1;
    let clipRoom = 1;
    // Gains move smoothly (about 20 ms) when they change.
    const smooth = 1 - Math.exp(-1 / (0.02 * rate));
    let trimNow = 1;
    let driveNow = 1;
    let outNow = 1;
    let trimTo = 1;
    let driveTo = 1;
    let outTo = 1;
    let fresh = true;

    function set(n: ChainSettings) {
      s = n;
      const stages: [number[], boolean][] = [
        [biquad('highpass', Math.max(n.lowCut, 10), Math.SQRT1_2, 0, rate), n.lowCut > 20],
        [biquad('highpass', Math.max(n.lowCut, 10), Math.SQRT1_2, 0, rate), n.lowCut > 20],
        [biquad('lowshelf', n.lowFreq, 1, n.lowGain, rate), Math.abs(n.lowGain) > 0.01],
        [biquad('peaking', n.midFreq, 0.9, n.midGain, rate), Math.abs(n.midGain) > 0.01],
        [biquad('highshelf', n.highFreq, 1, n.highGain, rate), Math.abs(n.highGain) > 0.01],
      ];
      eqUsed = stages.map(([, used]) => used);
      for (const ch of eq) stages.forEach(([c], i) => ch[i]!.set(c));
      atkCoef = Math.exp(-CTRL / (Math.max(0.1, n.glueAttack) * 0.001 * rate));
      relCoef = Math.exp(-CTRL / (Math.max(1, n.glueRelease) * 0.001 * rate));
      limRel = 1 - Math.exp(-1 / (Math.max(1, n.release) * 0.001 * rate));
      ceil = dbLin(clampN(n.ceiling, -12, 0));
      // The clipper tops out 1 dB over the ceiling: the limiter takes the last dB, between samples too.
      const clipAt = ceil * dbLin(1);
      clipKnee = clipAt * 0.7;
      clipRoom = clipAt - clipKnee;
      // Points between samples rise at most a few dB over the samples around them: only near the ceiling are they worked out.
      tpL.setQuiet(ceil * 0.5);
      tpR.setQuiet(ceil * 0.5);
      trimTo = dbLin(clampN(n.trim, -48, 48));
      driveTo = dbLin(clampN(n.drive, -24, 36));
      outTo = dbLin(clampN(n.out, -48, 24));
      if (fresh) {
        trimNow = trimTo;
        driveNow = driveTo;
        outNow = outTo;
      }
    }

    function glueGain(): number {
      // The gain computer: a 6 dB soft knee around the threshold.
      const level = 10 * Math.log10(env + 1e-20);
      const over = level - s.glueThreshold;
      const knee = 6;
      let gr = 0;
      if (over >= knee / 2) gr = over * (1 / s.glueRatio - 1);
      else if (over > -knee / 2) {
        const t = over + knee / 2;
        gr = ((1 / s.glueRatio - 1) * t * t) / (2 * knee);
      }
      // Toward more reduction at the attack's pace, back at the release's.
      glueGr = gr < glueGr ? gr + (glueGr - gr) * atkCoef : gr + (glueGr - gr) * relCoef;
      return dbLin(glueGr);
    }

    let maxGlue = 0;
    let minGain = 1;

    set(first);
    fresh = false;

    return {
      latency: D + 1,
      set,
      process(left, right, n) {
        const eqL = eq[0]!;
        const eqR = eq[1]!;
        const width = clampN(s.width, 0, 2);
        const glueOn = s.glueOn && s.glueRatio > 1.001;
        for (let i = 0; i < n; i++) {
          trimNow += (trimTo - trimNow) * smooth;
          driveNow += (driveTo - driveNow) * smooth;
          outNow += (outTo - outNow) * smooth;
          let l = left[i]! * trimNow;
          let r = right[i]! * trimNow;
          // EQ.
          for (let k = 0; k < 5; k++) {
            if (!eqUsed[k]) continue;
            l = eqL[k]!.run(l);
            r = eqR[k]!.run(r);
          }
          // Glue.
          if (glueOn) {
            const d = l * l > r * r ? l * l : r * r;
            env = d + (env - d) * envCoef;
            if (ctrlAt === 0) {
              glueFrom = glueTo;
              glueTo = glueGain();
              if (glueGr < maxGlue) maxGlue = glueGr;
            }
            const g = glueFrom + ((glueTo - glueFrom) * (ctrlAt + 1)) / CTRL;
            ctrlAt = (ctrlAt + 1) % CTRL;
            l *= g;
            r *= g;
          }
          // Width (mid/side).
          if (width !== 1 || s.monoBass) {
            const m = (l + r) * 0.5;
            let side = (l - r) * 0.5;
            if (s.monoBass) side = sideCut.run(side);
            side *= width;
            l = m + side;
            r = m - side;
          }
          // The limiter.
          l *= driveNow;
          r *= driveNow;
          if (s.clip) {
            // Straight up to 70% of the clip level, then rounded off toward it (tanh).
            const al = l < 0 ? -l : l;
            if (al > clipKnee) l = (l < 0 ? -1 : 1) * (clipKnee + clipRoom * Math.tanh((al - clipKnee) / clipRoom));
            const ar = r < 0 ? -r : r;
            if (ar > clipKnee) r = (r < 0 ? -1 : 1) * (clipKnee + clipRoom * Math.tanh((ar - clipKnee) / clipRoom));
          }
          const pl = tpL.next(l);
          const pr = tpR.next(r);
          const p = pl > pr ? pl : pr;
          const need = p > ceil ? ceil / p : 1;
          // Running minimum over the last W frames.
          while (qLen > 0 && qVal[(qHead + qLen - 1) % (W + 2)]! >= need) qLen--;
          qVal[(qHead + qLen) % (W + 2)] = need;
          qIdx[(qHead + qLen) % (W + 2)] = index;
          qLen++;
          while (qIdx[qHead]! <= index - W) {
            qHead = (qHead + 1) % (W + 2);
            qLen--;
          }
          const least = qVal[qHead]!;
          index++;
          avgSum += least - avgRing[avgAt]!;
          avgRing[avgAt] = least;
          avgAt = (avgAt + 1) % A;
          const smoothed = avgSum / A;
          gain = smoothed < gain ? smoothed : gain + (smoothed - gain) * limRel;
          if (gain > smoothed) gain = smoothed;
          // Out of the look-ahead delay.
          const outAt = delayAt;
          const yl = delayL[outAt]!;
          const yr = delayR[outAt]!;
          delayL[outAt] = l;
          delayR[outAt] = r;
          delayAt = (delayAt + 1) % (D + 1);
          let ol = yl * gain;
          let or = yr * gain;
          // The last guard (the smoothing above already keeps under it): never a sample over the ceiling.
          if (ol > ceil) ol = ceil;
          else if (ol < -ceil) ol = -ceil;
          if (or > ceil) or = ceil;
          else if (or < -ceil) or = -ceil;
          left[i] = ol * outNow;
          right[i] = or * outNow;
          if (gain < minGain) minGain = gain;
        }
        // Denormals and the like: a glue level that has died away to nothing.
        if (env < 1e-20) env = 0;
      },
      takeReduction() {
        const r = { glue: maxGlue, limiter: Math.min(0, linDb(minGain)) };
        maxGlue = 0;
        minGain = 1;
        return r;
      },
      reset() {
        for (const ch of eq) for (const f of ch) f.reset();
        sideCut.reset();
        env = 0;
        glueGr = 0;
        glueFrom = 1;
        glueTo = 1;
        ctrlAt = 0;
        tpL.reset();
        tpR.reset();
        delayL.fill(0);
        delayR.fill(0);
        delayAt = 0;
        qHead = 0;
        qLen = 0;
        index = 0;
        avgRing.fill(1);
        avgAt = 0;
        avgSum = A;
        gain = 1;
        maxGlue = 0;
        minGain = 1;
        trimNow = trimTo;
        driveNow = driveTo;
        outNow = outTo;
      },
    };
  }

  return { makeMeter, makeChain, biquad };
}
