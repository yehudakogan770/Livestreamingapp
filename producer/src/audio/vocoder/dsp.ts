// The vocoder as plain sample math, with no Web Audio nodes. The same code
// runs in the tests and on the audio thread (node.ts sends this very
// function's source to an AudioWorklet, both while playing and in the
// OfflineAudioContext that draws a WAV or MP3 file), so what is heard and
// what is exported are the same sound. That is why everything is inside one
// function with nothing from outside it: its text is all the audio thread gets.
//
// A channel vocoder: the modulator (a voice) is split into bands by a bank of
// band-pass filters (two in a row each, 24 dB/octave skirts), each band's
// level is followed (attack and release), and those levels open the same
// bands of the carrier (a synth, a pad, a chord, a built-in saw or noise).
// Formant shift moves the carrier's bands up or down against the
// modulator's, for a smaller or bigger "mouth". Enhance evens out the
// carrier's bands first (each divided by its own level), so a dull carrier
// still speaks clearly. S and T sounds have little pitch for a carrier to
// carry: the unvoiced part finds them (the modulator's highs against its
// whole level) and lets them through, as the modulator's own highs or as
// noise shaped by them. Spread pans the bands alternately left and right.
//
// Automation (audio/fxAutomation.ts) overrides some knobs block by block:
// dry/wet and output glide to each new value over a few milliseconds,
// formant and band width move the bands a little each block.
//
// Built-in carriers play the part's notes: up to eight at once, each a
// band-limited saw (PolyBLEP) whose pitch comes in as a number per slot
// (0: silent), faded in and out over a few milliseconds so notes never click.

/** The vocoder's settings (also the Mixer's, the presets' and the files'). */
export interface VocoderSettings {
  /** 8–40 bands, spaced evenly in pitch between `low` and `high`. */
  bands: number;
  /** Hz: the lowest and highest band. */
  low: number;
  high: number;
  /** 0.25–2: each band's width against the space between bands (1: they meet). */
  width: number;
  /** −12…12 semitones: the carrier's bands moved against the modulator's. */
  formant: number;
  /** ms: how fast each band opens and closes. */
  attack: number;
  release: number;
  /** 0–1: how much of the S and T sounds is let through. */
  unvoiced: number;
  /** 0: the modulator's own highs; 1: noise shaped by them. */
  noise: number;
  /** 0 the part itself, 1 saw (the part's newest note), 2 noise, 3 chord (every note the part holds). */
  carrier: number;
  /** MIDI note the saw and chord carriers hold when no note is played (0: silent between notes). */
  drone: number;
  /** 0–1: the carrier's bands evened out first. */
  enhance: number;
  /** 0–1: dry part against the vocoder. */
  mix: number;
  /** 0–1: bands panned alternately left and right. */
  spread: number;
  /** dB after it. */
  out: number;
}

export interface VocoderProcessor {
  set(s: VocoderSettings): void;
  /**
   * An automation lane's value for knob `key` (mix, formant, width, attack,
   * release, out) from the next block on; at or below −50000 (AUTO_OFF): the
   * knob's own. Dry/wet and output glide sample by sample, formant and band
   * width a block at a time, so a jump never clicks.
   */
  auto(key: string, value: number): void;
  /**
   * Process `n` frames: the carrier (cL, cR: the part's sound), the
   * modulator (mono), the pitch of each of the built-in carrier's slots in Hz
   * (0: silent) for this block; the result goes into oL, oR (which may be
   * cL, cR).
   */
  process(cL: Float32Array, cR: Float32Array, mod: Float32Array, notes: ArrayLike<number>, oL: Float32Array, oR: Float32Array, n: number): void;
  /** Each band's modulator level lately (for the meter), 0…1. */
  levels(): Float32Array;
  /** Bands' centers (Hz) as set now. */
  centers(): Float64Array;
}

/** The vocoder's code (a function whose text is all the audio thread gets). */
export function vocoderDsp() {
  const TAU = Math.PI * 2;
  const SLOTS = 8;
  const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
  const follow = (ms: number, sr: number) => Math.exp(-1 / (Math.max(0.05, ms) * 0.001 * sr));

  /** A band-pass (0 dB at its center) as b0, a1, a2 (b1 = 0, b2 = −b0). */
  function bandpass(f: number, q: number, sr: number, c: Float64Array, o: number) {
    const w = (TAU * f) / sr;
    const al = Math.sin(w) / (2 * q);
    const a0 = 1 + al;
    c[o] = al / a0;
    c[o + 1] = (-2 * Math.cos(w)) / a0;
    c[o + 2] = (1 - al) / a0;
  }

  function makeVocoder(sr: number, s0: VocoderSettings): VocoderProcessor {
    let s = s0;
    let N = 0;
    // Per band: analysis (modulator) and synthesis (carrier) coefficients, two stages each sharing them.
    let ac = new Float64Array(0);
    let sc = new Float64Array(0);
    // Filter states: 8 numbers per band per side (two stages of x1, x2, y1, y2).
    let ast = new Float64Array(0);
    let sst = new Float64Array(0);
    let menv = new Float64Array(0);
    let cenv = new Float64Array(0);
    let norm = new Float64Array(0);
    let gl = new Float64Array(0);
    let gr = new Float64Array(0);
    let live = new Float64Array(0);
    let centers = new Float64Array(0);
    let meter = new Float32Array(0);
    let makeup = 1;
    let aK = 0;
    let rK = 0;
    let outGain = 1;
    let wetGain = 1;
    let dryGain = 0;
    // Automation: the lanes' values by knob; the gains heard (gliding to wetGain, dryGain, outGain); formant and width as laid out.
    const ov: Record<string, number> = {};
    const eff = (k: 'mix' | 'formant' | 'width' | 'attack' | 'release' | 'out') => (ov[k] !== undefined ? ov[k]! : s[k]);
    const glideK = 1 - Math.exp(-1 / (0.004 * sr));
    let hWet = -1;
    let hDry = -1;
    let hOut = -1;
    let curFormant = s0.formant;
    let curWidth = s0.width;
    let autoKey = '';
    // The carrier's overall level (for the gain that keeps its level out of the result).
    let gEnv = 0;
    // The unvoiced part: a high-pass on the modulator (two stages) and the levels of it and of the whole.
    const hpC = new Float64Array(5);
    const hpS = new Float64Array(8);
    const nhS = new Float64Array(8);
    let hpEnv = 0;
    let fullEnv = 0;
    let uGate = 0;
    let seed = 0x2545f491;
    // Built-in carrier slots.
    const phase = new Float64Array(SLOTS + 1);
    const amp = new Float64Array(SLOTS + 1);
    const freq = new Float64Array(SLOTS + 1);
    const since = new Float64Array(SLOTS + 1);
    let clock = 0;
    const ramp = 1 / (0.006 * sr);
    // Changing the number of bands: faded out, rebuilt, faded back in.
    let pending: VocoderSettings | null = null;
    let fade = 1;
    let fadeDir = 0;
    const fadeStep = 1 / (0.006 * sr);
    let silentFor = 0;
    // Work buffers.
    let cm = new Float64Array(128);
    let mm = new Float64Array(128);
    let gn = new Float64Array(128);
    let uv = new Float64Array(128);
    let aL = new Float64Array(128);
    let aR = new Float64Array(128);

    function layout(x: VocoderSettings, reset: boolean) {
      const n = Math.round(clamp(x.bands, 2, 64));
      if (n !== N || reset) {
        N = n;
        ac = new Float64Array(n * 3);
        sc = new Float64Array(n * 3);
        ast = new Float64Array(n * 8);
        sst = new Float64Array(n * 8);
        menv = new Float64Array(n);
        cenv = new Float64Array(n);
        norm = new Float64Array(n);
        gl = new Float64Array(n);
        gr = new Float64Array(n);
        live = new Float64Array(n);
        centers = new Float64Array(n);
        meter = new Float32Array(n);
      }
      const lo = clamp(x.low, 20, sr * 0.4);
      const hi = clamp(Math.max(x.high, lo * 1.5), lo * 1.5, sr * 0.45);
      const r = n > 1 ? Math.pow(hi / lo, 1 / (n - 1)) : 2;
      // Q from the band's share of the space between bands (−3 dB points meet at width 1).
      const q = 1 / ((Math.sqrt(r) - 1 / Math.sqrt(r)) * clamp(x.width, 0.1, 4));
      // Two stages in a row narrow the band: their Q is lowered so the pair's −3 dB width is the one asked for.
      const q2 = q * 0.6436;
      const shift = Math.pow(2, clamp(x.formant, -24, 24) / 12);
      const spread = clamp(x.spread, 0, 1);
      for (let i = 0; i < n; i++) {
        const f = lo * Math.pow(r, i);
        centers[i] = f;
        bandpass(f, q2, sr, ac, i * 3);
        const fs = f * shift;
        live[i] = fs < sr * 0.46 && fs > 15 ? 1 : 0;
        bandpass(clamp(fs, 15, sr * 0.46), q2, sr, sc, i * 3);
        const p = (i % 2 === 0 ? -1 : 1) * spread;
        const a = ((p + 1) * Math.PI) / 4;
        gl[i] = Math.cos(a) * Math.SQRT2;
        gr[i] = Math.sin(a) * Math.SQRT2;
      }
      // Makeup: the bands of a flattened carrier add up to about the modulator's level.
      makeup = 1.6 / Math.sqrt(Math.max(0.35, clamp(x.width, 0.1, 4)));
      // The unvoiced high-pass: 4.5 kHz (below the top band's edge on a low rate).
      const w = (TAU * Math.min(4500, sr * 0.4)) / sr;
      const al = Math.sin(w) / (2 * 0.7071);
      const a0 = 1 + al;
      const cw = Math.cos(w);
      hpC[0] = (1 + cw) / 2 / a0;
      hpC[1] = -(1 + cw) / a0;
      hpC[2] = (1 + cw) / 2 / a0;
      hpC[3] = (-2 * cw) / a0;
      hpC[4] = (1 - al) / a0;
    }

    function apply(x: VocoderSettings) {
      s = x;
      if (ov.formant === undefined) curFormant = x.formant;
      if (ov.width === undefined) curWidth = x.width;
      layout({ ...x, formant: curFormant, width: curWidth }, false);
      retarget();
    }

    /** The knobs as the lanes (or the knobs) have them now. */
    function retarget() {
      aK = follow(clamp(eff('attack'), 0.1, 500), sr);
      rK = follow(clamp(eff('release'), 1, 5000), sr);
      outGain = Math.pow(10, clamp(eff('out'), -60, 24) / 20);
      const mix = clamp(eff('mix'), 0, 1);
      wetGain = mix;
      dryGain = 1 - mix;
    }

    /** Once a block: the lanes' formant and width a step nearer (a block's glide), the rest at once. */
    function automate(n: number) {
      const key = `${ov.mix} ${ov.formant} ${ov.width} ${ov.attack} ${ov.release} ${ov.out}`;
      const f = eff('formant');
      const w = eff('width');
      const moving = Math.abs(f - curFormant) > 1e-4 || Math.abs(w - curWidth) > 1e-5;
      if (key === autoKey && !moving) return;
      autoKey = key;
      if (moving && pending === null) {
        const k = Math.min(1, glideK * n);
        curFormant = Math.abs(f - curFormant) < 0.01 ? f : curFormant + (f - curFormant) * k;
        curWidth = Math.abs(w - curWidth) < 0.001 ? w : curWidth + (w - curWidth) * k;
        layout({ ...s, formant: curFormant, width: curWidth }, false);
      }
      retarget();
    }

    apply(s0);
    hWet = wetGain;
    hDry = dryGain;
    hOut = outGain;

    function grow(n: number) {
      if (cm.length >= n) return;
      cm = new Float64Array(n);
      mm = new Float64Array(n);
      gn = new Float64Array(n);
      uv = new Float64Array(n);
      aL = new Float64Array(n);
      aR = new Float64Array(n);
    }

    function rand() {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return ((seed >>> 0) / 4294967296) * 2 - 1;
    }

    /** The built-in carrier for this block into cm. */
    function builtIn(kind: number, notes: ArrayLike<number>, n: number) {
      // Slots whose pitch changed start now (the saw carrier plays the newest).
      let newest = -1;
      let newestAt = -1;
      let any = false;
      for (let k = 0; k < SLOTS; k++) {
        const f = k < notes.length ? Number(notes[k]) || 0 : 0;
        if (f > 0 && f !== freq[k]) since[k] = clock;
        if (f > 0) {
          freq[k] = f;
          any = true;
          if (since[k]! > newestAt) {
            newestAt = since[k]!;
            newest = k;
          }
        } else freq[k] = freq[k]! > 0 ? -freq[k]! : freq[k]!;
      }
      // The drone (slot 8) while nothing is held.
      const drone = s.drone >= 12 ? 440 * Math.pow(2, (clamp(s.drone, 12, 120) - 69) / 12) : 0;
      freq[SLOTS] = !any && drone > 0 ? drone : freq[SLOTS]! > 0 ? -freq[SLOTS]! : freq[SLOTS]!;
      cm.fill(0, 0, n);
      for (let k = 0; k <= SLOTS; k++) {
        const on = freq[k]! > 0 && (kind !== 1 || k === newest || k === SLOTS);
        let a = amp[k]!;
        if (!on && a <= 0) continue;
        const f = Math.abs(freq[k]!);
        const dt = Math.min(0.45, f / sr);
        let ph = phase[k]!;
        for (let i = 0; i < n; i++) {
          a = on ? (a + ramp > 1 ? 1 : a + ramp) : a - ramp < 0 ? 0 : a - ramp;
          ph += dt;
          if (ph >= 1) ph -= 1;
          // Saw with PolyBLEP at the jump.
          let v = 2 * ph - 1;
          if (ph < dt) {
            const t = ph / dt;
            v -= t + t - t * t - 1;
          } else if (ph > 1 - dt) {
            const t = (ph - 1) / dt;
            v -= t * t + t + t + 1;
          }
          cm[i] = cm[i]! + v * a * 0.5;
        }
        amp[k] = a;
        phase[k] = ph;
      }
      clock += n;
    }

    function process(cL: Float32Array, cR: Float32Array, mod: Float32Array, notes: ArrayLike<number>, oL: Float32Array, oR: Float32Array, n: number) {
      grow(n);
      automate(n);
      const kind = Math.round(s.carrier);
      // The modulator, and whether anything is coming in.
      let peak = 0;
      for (let i = 0; i < n; i++) {
        const v = mod[i]!;
        mm[i] = v;
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
      }
      if (peak > 1e-5) silentFor = 0;
      else silentFor += n;
      // The carrier.
      if (kind === 0) for (let i = 0; i < n; i++) cm[i] = (cL[i]! + cR[i]!) * 0.5;
      else if (kind === 2) {
        for (let i = 0; i < n; i++) cm[i] = rand() * 0.5;
        clock += n;
      } else builtIn(kind, notes, n);
      // Idle: the modulator silent longer than the release: only the dry part.
      const idle = silentFor > Math.max(sr * 0.05, (s.release / 1000) * sr * 6) && pending === null;
      if (idle) {
        for (let i = 0; i < n; i++) {
          hWet += (wetGain - hWet) * glideK;
          hDry += (dryGain - hDry) * glideK;
          hOut += (outGain - hOut) * glideK;
          oL[i] = cL[i]! * hDry * hOut;
          oR[i] = cR[i]! * hDry * hOut;
        }
        menv.fill(0);
        meter.fill(0);
        hpEnv = 0;
        fullEnv = 0;
        uGate = 0;
        return;
      }
      // The carrier's overall level (at once in, slower out: never under the sound, so the gain that takes it out never overshoots).
      const gR = follow(60, sr);
      const enh = clamp(s.enhance, 0, 1);
      for (let i = 0; i < n; i++) {
        const a = cm[i]! < 0 ? -cm[i]! : cm[i]!;
        gEnv = a > gEnv ? a : gR * gEnv + (1 - gR) * a;
        gn[i] = 1 / (gEnv > 0.003 ? gEnv : 0.003);
      }
      // The unvoiced part: the modulator's highs and how much of it they are.
      const u = clamp(s.unvoiced, 0, 1);
      const noisy = clamp(s.noise, 0, 1);
      if (u > 0) {
        const b0 = hpC[0]!;
        const b1 = hpC[1]!;
        const b2 = hpC[2]!;
        const a1 = hpC[3]!;
        const a2 = hpC[4]!;
        const eA = follow(1, sr);
        const eR = follow(40, sr);
        const gK = follow(8, sr);
        for (let i = 0; i < n; i++) {
          const x = mm[i]!;
          let y = b0 * x + b1 * hpS[0]! + b2 * hpS[1]! - a1 * hpS[2]! - a2 * hpS[3]!;
          hpS[1] = hpS[0]!;
          hpS[0] = x;
          hpS[3] = hpS[2]!;
          hpS[2] = y;
          const y2 = b0 * y + b1 * hpS[4]! + b2 * hpS[5]! - a1 * hpS[6]! - a2 * hpS[7]!;
          hpS[5] = hpS[4]!;
          hpS[4] = y;
          hpS[7] = hpS[6]!;
          hpS[6] = y2;
          y = y2;
          const ah = y < 0 ? -y : y;
          const af = x < 0 ? -x : x;
          hpEnv = ah > hpEnv ? eA * hpEnv + (1 - eA) * ah : eR * hpEnv + (1 - eR) * ah;
          fullEnv = af > fullEnv ? eA * fullEnv + (1 - eA) * af : eR * fullEnv + (1 - eR) * af;
          // Mostly highs: an S or a T. The gate opens between a fifth and a half of the level in the highs.
          const ratio = hpEnv / (fullEnv + 1e-9);
          const g = ratio <= 0.2 ? 0 : ratio >= 0.5 ? 1 : (ratio - 0.2) / 0.3;
          uGate = gK * uGate + (1 - gK) * g;
          let src = y;
          if (noisy > 0) {
            // Noise, high-passed the same way, at the level of the modulator's highs.
            const nx = rand();
            let ny = b0 * nx + b1 * nhS[0]! + b2 * nhS[1]! - a1 * nhS[2]! - a2 * nhS[3]!;
            nhS[1] = nhS[0]!;
            nhS[0] = nx;
            nhS[3] = nhS[2]!;
            nhS[2] = ny;
            const ny2 = b0 * ny + b1 * nhS[4]! + b2 * nhS[5]! - a1 * nhS[6]! - a2 * nhS[7]!;
            nhS[5] = nhS[4]!;
            nhS[4] = ny;
            nhS[7] = nhS[6]!;
            nhS[6] = ny2;
            ny = ny2;
            src = y * (1 - noisy) + ny * hpEnv * 2.2 * noisy;
          }
          uv[i] = src * uGate * u * 1.6;
        }
      }
      aL.fill(0, 0, n);
      aR.fill(0, 0, n);
      const sq = Math.sqrt(N) * 0.55;
      const cr = follow(40, sr);
      const nkK = 1 - follow(2, sr);
      const ak = aK;
      const rk = rK;
      // Band by band (each band's state stays in locals for the whole block).
      for (let b = 0; b < N; b++) {
        const o3 = b * 3;
        const o8 = b * 8;
        const ab0 = ac[o3]!;
        const aa1 = ac[o3 + 1]!;
        const aa2 = ac[o3 + 2]!;
        const sb0 = sc[o3]!;
        const sa1 = sc[o3 + 1]!;
        const sa2 = sc[o3 + 2]!;
        let ax1 = ast[o8]!;
        let ax2 = ast[o8 + 1]!;
        let ay1 = ast[o8 + 2]!;
        let ay2 = ast[o8 + 3]!;
        let az1 = ast[o8 + 4]!;
        let az2 = ast[o8 + 5]!;
        let sx1 = sst[o8]!;
        let sx2 = sst[o8 + 1]!;
        let sy1 = sst[o8 + 2]!;
        let sy2 = sst[o8 + 3]!;
        let sz1 = sst[o8 + 4]!;
        let sz2 = sst[o8 + 5]!;
        let me = menv[b]!;
        let ce = cenv[b]!;
        let nk = norm[b]!;
        let peakEnv = 0;
        const on = live[b]!;
        const l = gl[b]! * on;
        const r = gr[b]! * on;
        for (let i = 0; i < n; i++) {
          // Analysis: the modulator's band, two stages.
          const x = mm[i]!;
          const y1 = ab0 * (x - ax2) - aa1 * ay1 - aa2 * ay2;
          // The second stage's input is the first's output (its last two are ay1, ay2).
          const y2 = ab0 * (y1 - ay2) - aa1 * az1 - aa2 * az2;
          ax2 = ax1;
          ax1 = x;
          ay2 = ay1;
          ay1 = y1;
          az2 = az1;
          az1 = y2;
          const a = y2 < 0 ? -y2 : y2;
          me = a > me ? ak * me + (1 - ak) * a : rk * me + (1 - rk) * a;
          if (me > peakEnv) peakEnv = me;
          // Synthesis: the carrier's band, two stages.
          const c = cm[i]!;
          const z1 = sb0 * (c - sx2) - sa1 * sy1 - sa2 * sy2;
          const z2 = sb0 * (z1 - sy2) - sa1 * sz1 - sa2 * sz2;
          sx2 = sx1;
          sx1 = c;
          sy2 = sy1;
          sy1 = z1;
          sz2 = sz1;
          sz1 = z2;
          const ac2 = z2 < 0 ? -z2 : z2;
          ce = ac2 > ce ? ac2 : cr * ce + (1 - cr) * ac2;
          // The carrier's band at an even level (enhance) or at its own share of the carrier's level.
          // (Down at once, up over a couple of milliseconds: the gain that was high over silence never meets a note starting.)
          const g = gn[i]!;
          const top = g * sq * 6;
          const flat = ce * top > 1 ? 1 / ce : top;
          const want = g * sq * (1 - enh) + flat * enh;
          nk = want < nk ? want : nk + (want - nk) * nkK;
          const v = z2 * nk * me;
          aL[i] = aL[i]! + v * l;
          aR[i] = aR[i]! + v * r;
        }
        ast[o8] = ax1;
        ast[o8 + 1] = ax2;
        ast[o8 + 2] = ay1;
        ast[o8 + 3] = ay2;
        ast[o8 + 4] = az1;
        ast[o8 + 5] = az2;
        sst[o8] = sx1;
        sst[o8 + 1] = sx2;
        sst[o8 + 2] = sy1;
        sst[o8 + 3] = sy2;
        sst[o8 + 4] = sz1;
        sst[o8 + 5] = sz2;
        menv[b] = me;
        cenv[b] = ce;
        norm[b] = nk;
        meter[b] = Math.max(meter[b]! * 0.8, Math.min(1, peakEnv * 4));
      }
      for (let i = 0; i < n; i++) {
        hWet += (wetGain - hWet) * glideK;
        hDry += (dryGain - hDry) * glideK;
        hOut += (outGain - hOut) * glideK;
        if (fadeDir !== 0) {
          fade += fadeDir * fadeStep;
          if (fade <= 0) {
            fade = 0;
            fadeDir = 1;
            if (pending) {
              const p = pending;
              pending = null;
              layout(p, true);
              apply(p);
            }
          } else if (fade >= 1) {
            fade = 1;
            fadeDir = 0;
          }
        }
        const w = hWet * makeup * fade;
        const uvv = u > 0 ? uv[i]! * hWet * fade : 0;
        oL[i] = (cL[i]! * hDry + aL[i]! * w + uvv) * hOut;
        oR[i] = (cR[i]! * hDry + aR[i]! * w + uvv) * hOut;
      }
    }

    return {
      set(x: VocoderSettings) {
        if (Math.round(clamp(x.bands, 2, 64)) !== N) {
          // A new set of bands: faded out first (the filters start over).
          pending = x;
          if (fadeDir === 0) fadeDir = -1;
          if (silentFor > sr) {
            pending = null;
            fadeDir = 0;
            fade = 1;
            layout(x, true);
            apply(x);
          }
          return;
        }
        if (pending) pending = x;
        else apply(x);
      },
      auto(key: string, value: number) {
        if (!(value > -50000) || !Number.isFinite(value)) delete ov[key];
        else ov[key] = value;
      },
      process,
      levels: () => meter,
      centers: () => centers,
    };
  }

  return { makeVocoder, SLOTS };
}
