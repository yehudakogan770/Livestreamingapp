// The Shaper (like LFOTool, ShaperBox or Kickstart): a drawn curve, in time
// with the song, that shapes a part's volume (and, if asked, a low-pass
// filter's cutoff and the left-right place). Plain sample math with nothing
// from outside the one function: node.ts sends this function's text to an
// AudioWorklet, both while playing and in the OfflineAudioContext that draws
// a WAV or MP3 file, so what is heard and what is exported are the same.
//
// Time: the song's place in quarter notes reaches the audio thread as
// AudioParam events (sample-exact, in a file too): `seq` changes at the frame
// a mark is for, `mark` holds the song's quarter note a moment before
// (modulo `wrap`) and `off` how many frames before, so each mark sets the place again and nothing drifts. Between
// marks the place runs on from the last one at `tempo`, counted in whole
// frames (no error builds up). `trig` changes on each note of the trigger
// part (Retrigger: note): the curve starts again there, then holds its last
// value until the next note. With no note for a bar (or the curve's length,
// if longer) it restarts with the bar until a note comes: a trigger part gone
// or silent here never leaves the part held (silent, for Reverse swell).
//
// The curve is drawn once into a table (again when the settings or the
// tempo change): points with a tension for the line after each, then
// smoothed by a centered average `smooth` ms wide (no lag: the curve is
// known ahead). A jump the table can't see (a retrigger, a cut) is ramped
// over the same time, so nothing clicks.
//
// Automation (audio/fxAutomation.ts) overrides the knobs block by block;
// depth, filter, pan and cutoff glide to each new value sample by sample
// (a few milliseconds), the split a block at a time.
//
// Band: the whole sound, or only its lows or only its highs (split by a
// 24 dB/octave Linkwitz-Riley crossover), the other band left as it is; the
// two add back up to the input's level at every frequency.

export interface ShaperDspSettings {
  /** The curve: x (0–1 of the length), y (0–1), tension of the line after it (−1…1), flat. */
  points: number[];
  /** The curve's length in quarter notes. */
  length: number;
  /** Start again every this many quarter notes (a beat, a bar; 0: never, it loops in time with the song). */
  period: number;
  /** Start again on each note of the trigger part (period is then the bar, followed while no note comes). */
  note: boolean;
  /** Quarter notes the song's place is counted modulo (marks carry it so). */
  wrap: number;
  /** Anti-click smoothing, ms (0–10). */
  smooth: number;
  /** 0–1: how far the volume follows the curve. */
  depth: number;
  /** 0–1: how far the low-pass filter's cutoff follows it (0: no filter). */
  filter: number;
  /** The cutoff at the curve's bottom (Hz); the top is 20 kHz. */
  cutoff: number;
  /** 0–1: how far the left-right place follows it (0.5 on the curve: center). */
  pan: number;
  /** 0: the whole sound, 1: the lows only, 2: the highs only. */
  band: number;
  /** The band split, Hz. */
  split: number;
}

export interface ShaperProcessor {
  set(s: ShaperDspSettings): void;
  /**
   * An automation lane's value for knob `key` (depth, smooth, filter, cutoff,
   * pan, split) from the next block on; at or below −50000 (AUTO_OFF): the
   * knob's own. Depth, filter, pan, cutoff and split glide there over a few
   * milliseconds, so a jump never clicks.
   */
  auto(key: string, value: number): void;
  /**
   * Process `n` frames of L and R in place; `frame` is the clock frame of the
   * first. The params are AudioParam blocks (length 1: the same all block).
   */
  process(
    L: Float32Array,
    R: Float32Array,
    n: number,
    frame: number,
    seq: ArrayLike<number>,
    mark: ArrayLike<number>,
    off: ArrayLike<number>,
    tempo: ArrayLike<number>,
    trig: ArrayLike<number>,
  ): void;
  /** Where in the curve it is now (0–1), and its value after smoothing (0–1). */
  phase(): number;
  value(): number;
}

export interface ShaperDsp {
  makeShaper(sampleRate: number, s: ShaperDspSettings): ShaperProcessor;
  /** The drawn curve's value at x (0–1) before smoothing (the editor draws the same). */
  curveAt(points: readonly number[], x: number): number;
}

export function shaperDsp(): ShaperDsp {
  /** Tension t (−1…1) on a line 0…1: 0 straight, above 0 slow then fast, below 0 fast then slow. */
  function bend(u: number, t: number): number {
    if (Math.abs(t) < 1e-4) return u;
    const a = t * 6;
    return (Math.exp(a * u) - 1) / (Math.exp(a) - 1);
  }

  function curveAt(p: readonly number[], x: number): number {
    const n = Math.floor(p.length / 3);
    if (n === 0) return 1;
    if (x <= p[0]!) return p[1]!;
    for (let i = 0; i < n - 1; i++) {
      const x0 = p[i * 3]!;
      const x1 = p[i * 3 + 3]!;
      if (x < x1) {
        if (x1 - x0 < 1e-9) return p[i * 3 + 4]!;
        const y0 = p[i * 3 + 1]!;
        const y1 = p[i * 3 + 4]!;
        return y0 + (y1 - y0) * bend((x - x0) / (x1 - x0), p[i * 3 + 2]!);
      }
    }
    return p[(n - 1) * 3 + 1]!;
  }

  function makeShaper(sampleRate: number, s0: ShaperDspSettings): ShaperProcessor {
    let s = s0;
    let table = new Float32Array(2);
    let tableTempo = -1;
    let dirty = true;
    // The song's place: quarter notes at anchorFrame, then on at qpf (quarter notes a frame).
    let anchorFrame = 0;
    let anchorQn = 0;
    let lastSeq = 0;
    let lastTempo = -1;
    let qpf = 120 / 60 / sampleRate;
    let lastTrig = 0;
    let trigFrame = -1;
    let x = 1;
    let c = -1;
    // The filter (low-pass, both sides) and its coefficients, worked out every 16 frames.
    let fb0 = 1,
      fb1 = 0,
      fb2 = 0,
      fa1 = 0,
      fa2 = 0;
    let fxL1 = 0,
      fxL2 = 0,
      fyL1 = 0,
      fyL2 = 0,
      fxR1 = 0,
      fxR2 = 0,
      fyR1 = 0,
      fyR2 = 0;
    let filterOn = false;
    // Automation: the lanes' values by knob, and the glides toward them (-1: not started).
    const ov: Record<string, number> = {};
    const eff = (k: 'depth' | 'smooth' | 'filter' | 'cutoff' | 'pan' | 'split') => (ov[k] !== undefined ? ov[k]! : s[k]);
    const glideK = 1 - Math.exp(-1 / (0.004 * sampleRate));
    let gDepth = -1;
    let gFilter = -1;
    let gPan = -1;
    let gLogCut = NaN;
    let curSplit = s0.split;
    let tableSmooth = s0.smooth;
    // The band split: two Butterworth low-passes in a row, per side.
    let sb0 = 1,
      sb1 = 0,
      sb2 = 0,
      sa1 = 0,
      sa2 = 0;
    let hb0 = 1,
      hb1 = 0,
      hb2 = 0;
    const st = new Float64Array(32);
    /** One biquad step of the band split on the state at st[o…o+3] (shared a1, a2). */
    function bq(x: number, o: number, b0: number, b1: number, b2: number): number {
      const y = b0 * x + b1 * st[o]! + b2 * st[o + 1]! - sa1 * st[o + 2]! - sa2 * st[o + 3]!;
      st[o + 1] = st[o]!;
      st[o] = x;
      st[o + 3] = st[o + 2]!;
      st[o + 2] = y;
      return y;
    }

    function splitCoefs() {
      const w = (2 * Math.PI * Math.min(sampleRate * 0.45, Math.max(20, curSplit))) / sampleRate;
      const cs = Math.cos(w);
      const al = Math.sin(w) / (2 * Math.SQRT1_2);
      const a0 = 1 + al;
      sb0 = (1 - cs) / 2 / a0;
      sb1 = (1 - cs) / a0;
      sb2 = sb0;
      hb0 = (1 + cs) / 2 / a0;
      hb1 = -(1 + cs) / a0;
      hb2 = hb0;
      sa1 = (-2 * cs) / a0;
      sa2 = (1 - al) / a0;
    }

    function filterCoefs(f: number) {
      const w = (2 * Math.PI * Math.min(sampleRate * 0.45, f)) / sampleRate;
      const cs = Math.cos(w);
      const al = Math.sin(w) / (2 * 0.9);
      const a0 = 1 + al;
      fb0 = (1 - cs) / 2 / a0;
      fb1 = (1 - cs) / a0;
      fb2 = fb0;
      fa1 = (-2 * cs) / a0;
      fa2 = (1 - al) / a0;
    }

    /** The curve drawn into the table, smoothed `smooth` ms at `tempo`. */
    function build(tempo: number) {
      const lenSec = (s.length * 60) / tempo;
      const N = Math.max(1024, Math.min(262144, Math.ceil((lenSec * sampleRate) / 4)));
      const raw = new Float64Array(N + 1);
      for (let i = 0; i <= N; i++) raw[i] = curveAt(s.points, i / N);
      tableSmooth = eff('smooth');
      const w = Math.round(((tableSmooth / 1000) * N) / lenSec);
      const out = new Float32Array(N + 1);
      if (w < 2) {
        for (let i = 0; i <= N; i++) out[i] = raw[i]!;
      } else {
        // A centered average w entries wide: round the loop when the curve loops, held at its ends when a note starts it.
        const loop = !s.note;
        const at = (i: number) => (loop ? raw[((i % N) + N) % N]! : raw[Math.max(0, Math.min(N, i))]!);
        const half = w / 2;
        const lo = -Math.ceil(half);
        let sum = 0;
        for (let k = lo; k < lo + w; k++) sum += at(k);
        for (let i = 0; i <= N; i++) {
          out[i] = sum / w;
          sum += at(i + lo + w) - at(i + lo);
        }
      }
      table = out;
      tableTempo = tempo;
      dirty = false;
    }

    function set(n: ShaperDspSettings) {
      const splitChanged = n.split !== s.split || n.band !== s.band;
      s = n;
      dirty = true;
      if (splitChanged && ov.split === undefined) {
        st.fill(0);
        curSplit = s.split;
      }
      splitCoefs();
    }

    function auto(key: string, value: number) {
      if (!(value > -50000) || !Number.isFinite(value)) delete ov[key];
      else ov[key] = value;
    }
    splitCoefs();

    function read(x: number): number {
      const N = table.length - 1;
      const p = Math.max(0, Math.min(1, x)) * N;
      const i = Math.min(N - 1, Math.floor(p));
      const f = p - i;
      return table[i]! + (table[i + 1]! - table[i]!) * f;
    }

    function process(
      L: Float32Array,
      R: Float32Array,
      n: number,
      frame: number,
      seq: ArrayLike<number>,
      mark: ArrayLike<number>,
      off: ArrayLike<number>,
      tempoP: ArrayLike<number>,
      trig: ArrayLike<number>,
    ) {
      const seqK = seq.length === 1;
      const markK = mark.length === 1;
      const offK = off.length === 1;
      const tempoK = tempoP.length === 1;
      const trigK = trig.length === 1;
      // Automation: smooth redraws the table (in steps of a tenth of a millisecond), the split moves a block at a time.
      const smoothNow = Math.max(0, Math.min(10, eff('smooth')));
      if (Math.abs(smoothNow - tableSmooth) >= 0.1) dirty = true;
      const splitT = Math.max(20, eff('split'));
      if (Math.abs(splitT - curSplit) > 0.01) {
        curSplit = Math.abs(splitT - curSplit) < 0.5 ? splitT : curSplit + (splitT - curSplit) * Math.min(1, glideK * n);
        splitCoefs();
      }
      const slew = smoothNow > 0 ? (1.05 * 1000) / (smoothNow * sampleRate) : 2;
      const len = Math.max(1e-6, s.length);
      const period = s.period > 0 ? s.period : len;
      const wrap = s.wrap > 0 ? s.wrap : 16;
      const band = s.band;
      const depthT = Math.max(0, Math.min(1, eff('depth')));
      const filterT = Math.max(0, Math.min(1, eff('filter')));
      const panT = Math.max(0, Math.min(1, eff('pan')));
      const logCutT = Math.log(Math.max(20, eff('cutoff')));
      if (gDepth < 0) gDepth = depthT;
      if (gFilter < 0) gFilter = filterT;
      if (gPan < 0) gPan = panT;
      if (!Number.isFinite(gLogCut)) gLogCut = logCutT;
      const logHi = Math.log(20000);
      for (let i = 0; i < n; i++) {
        const f = frame + i;
        const tp = tempoK ? tempoP[0]! : tempoP[i]!;
        if (tp !== lastTempo && tp > 0) {
          // A new tempo: the place so far kept, then on at the new speed.
          if (lastTempo > 0) {
            anchorQn += (f - anchorFrame) * qpf;
            anchorFrame = f;
          }
          lastTempo = tp;
          qpf = tp / 60 / sampleRate;
        }
        const sq = seqK ? seq[0]! : seq[i]!;
        if (sq !== lastSeq) {
          lastSeq = sq;
          anchorFrame = f;
          anchorQn = (markK ? mark[0]! : mark[i]!) + (offK ? off[0]! : off[i]!) * qpf;
        }
        const tg = trigK ? trig[0]! : trig[i]!;
        if (tg !== lastTrig) {
          lastTrig = tg;
          trigFrame = f;
        }
        if (dirty || (lastTempo > 0 && Math.abs(lastTempo - tableTempo) > 1e-3)) build(lastTempo > 0 ? lastTempo : 120);
        const sinceTrig = trigFrame < 0 ? Infinity : (f - trigFrame) * qpf;
        if (s.note && sinceTrig < Math.max(len, period)) {
          x = sinceTrig >= len ? 1 : sinceTrig / len;
        } else {
          let q = anchorQn + (f - anchorFrame) * qpf;
          q = q - Math.floor(q / wrap) * wrap;
          q = q - Math.floor(q / period) * period;
          q = q - Math.floor(q / len) * len;
          x = q / len;
        }
        const target = read(x);
        if (c < 0) c = target;
        else if (target > c + slew) c += slew;
        else if (target < c - slew) c -= slew;
        else c = target;

        const inL = L[i]!;
        const inR = R[i]!;
        let aL = inL;
        let aR = inR;
        let restL = 0;
        let restR = 0;
        if (band !== 0) {
          // Linkwitz-Riley: two low-passes in a row for the lows, two high-passes for the highs, per side.
          const lowL = bq(bq(inL, 0, sb0, sb1, sb2), 4, sb0, sb1, sb2);
          const lowR = bq(bq(inR, 8, sb0, sb1, sb2), 12, sb0, sb1, sb2);
          const highL = bq(bq(inL, 16, hb0, hb1, hb2), 20, hb0, hb1, hb2);
          const highR = bq(bq(inR, 24, hb0, hb1, hb2), 28, hb0, hb1, hb2);
          if (band === 1) {
            aL = lowL;
            aR = lowR;
            restL = highL;
            restR = highR;
          } else {
            aL = highL;
            aR = highR;
            restL = lowL;
            restR = lowR;
          }
        }
        // The knobs glide toward the lanes' values (or the knobs') sample by sample.
        gDepth += (depthT - gDepth) * glideK;
        gFilter += (filterT - gFilter) * glideK;
        gPan += (panT - gPan) * glideK;
        gLogCut += (logCutT - gLogCut) * glideK;
        if (Math.abs(depthT - gDepth) < 1e-6) gDepth = depthT;
        if (Math.abs(filterT - gFilter) < 1e-6) gFilter = filterT;
        if (Math.abs(panT - gPan) < 1e-6) gPan = panT;
        const depth = gDepth;
        const fAmt = gFilter;
        const panAmt = gPan;
        if (fAmt <= 0) filterOn = false;
        else {
          if (!filterOn || (i & 15) === 0) {
            const k = 1 - fAmt * (1 - c);
            filterCoefs(Math.exp(gLogCut + (logHi - gLogCut) * k));
            if (!filterOn) {
              // Started as if it had been running on this sound (a filter at rest on it): no jump.
              fxL1 = fxL2 = fyL1 = fyL2 = aL;
              fxR1 = fxR2 = fyR1 = fyR2 = aR;
              filterOn = true;
            }
          }
          const yl = fb0 * aL + fb1 * fxL1 + fb2 * fxL2 - fa1 * fyL1 - fa2 * fyL2;
          fxL2 = fxL1;
          fxL1 = aL;
          fyL2 = fyL1;
          fyL1 = yl;
          const yr = fb0 * aR + fb1 * fxR1 + fb2 * fxR2 - fa1 * fyR1 - fa2 * fyR2;
          fxR2 = fxR1;
          fxR1 = aR;
          fyR2 = fyR1;
          fyR1 = yr;
          aL = yl;
          aR = yr;
        }
        const g = 1 - depth * (1 - c);
        let gl = g;
        let gr = g;
        if (panAmt > 0) {
          const p = panAmt * (2 * c - 1);
          if (p > 0) gl *= 1 - p;
          else gr *= 1 + p;
        }
        L[i] = aL * gl + restL;
        R[i] = aR * gr + restR;
      }
      // Tiny leftovers in the filters are cleared (no denormals in a long silence).
      for (let k = 0; k < 32; k++) if (Math.abs(st[k]!) < 1e-20) st[k] = 0;
    }

    return {
      set,
      auto,
      process,
      phase: () => x,
      value: () => (c < 0 ? 1 : c),
    };
  }

  return { makeShaper, curveAt };
}
