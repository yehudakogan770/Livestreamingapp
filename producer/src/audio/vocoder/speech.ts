// A made-up voice for the vocoder's checks (no recordings): a glottal pulse
// train with a moving pitch, through a vocal tract of three formants that
// glide from vowel to vowel (the same vowel table as the stem splitter's
// voices, tools/brain/stems/voices.py), syllables that swell and fade, and
// hiss bursts for S and T sounds between them. Plus the measure the checks
// use: how closely the band levels of one sound follow another's.

const VOWELS = [
  [730, 1090, 2440],
  [530, 1840, 2480],
  [270, 2290, 3010],
  [570, 840, 2410],
  [300, 870, 2240],
  [660, 1720, 2410],
  [520, 1190, 2390],
];

/** `seconds` of speech-like sound at `sr` (deterministic for a `seed`). */
export function speechLike(sr: number, seconds: number, seed = 1): Float32Array {
  const n = Math.floor(sr * seconds);
  const out = new Float32Array(n);
  let s = seed * 0x9e3779b1 || 1;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const syl = 0.22;
  const count = Math.ceil(seconds / syl) + 1;
  const vowels = Array.from({ length: count }, () => VOWELS[Math.floor(rnd() * VOWELS.length)]!);
  const hiss = Array.from({ length: count }, () => rnd() < 0.4);
  const level = Array.from({ length: count }, () => 0.5 + rnd() * 0.5);
  // Formant resonators' state.
  const st = [0, 0, 0, 0, 0, 0];
  let ph = 0;
  let hp1 = 0;
  let hpx = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const k = Math.floor(t / syl);
    const pos = (t - k * syl) / syl;
    const a = vowels[k]!;
    const b = vowels[k + 1]!;
    const glide = pos < 0.7 ? 0 : (pos - 0.7) / 0.3;
    const f0 = 115 + 25 * Math.sin(TAU * 0.7 * t) + 8 * Math.sin(TAU * 5.5 * t);
    ph += f0 / sr;
    let src = 0;
    if (ph >= 1) {
      ph -= 1;
      src = 1;
    }
    // Voicing swells in and fades out each syllable; the gap between holds hiss.
    const voiced = pos < 0.1 ? pos / 0.1 : pos > 0.78 ? Math.max(0, (0.95 - pos) / 0.17) : 1;
    let x = src * voiced * level[k]! * 4 + (rnd() * 2 - 1) * 0.02 * voiced;
    let y = 0;
    for (let f = 0; f < 3; f++) {
      const fc = a[f]! + (b[f]! - a[f]!) * glide;
      const bw = 60 + fc * 0.06;
      const r = Math.exp((-Math.PI * bw) / sr);
      const c = 2 * r * Math.cos((TAU * fc) / sr);
      const v = (1 - r) * x + c * st[f * 2]! - r * r * st[f * 2 + 1]!;
      st[f * 2 + 1] = st[f * 2]!;
      st[f * 2] = v;
      y += v * [1, 0.7, 0.4][f]!;
    }
    x = y;
    // An S or T: high-passed noise in the gap.
    if (hiss[k] && pos > 0.8) {
      const nz = rnd() * 2 - 1;
      hp1 = 0.6 * (hp1 + nz - hpx);
      hpx = nz;
      x += hp1 * 0.25 * Math.sin(Math.PI * ((pos - 0.8) / 0.2));
    }
    out[i] = x;
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < n; i++) out[i] = (out[i]! / peak) * 0.5;
  return out;
}

const TAU = Math.PI * 2;

/** Each of `bands` bands' level (dB, floored `floorDb` under the loudest) in 10 ms frames. */
export function bandEnvelopes(x: Float32Array, sr: number, bands = 16, lo = 200, hi = 6000, floorDb = 40): number[][] {
  const floor = 10 ** (-floorDb / 20);
  const hop = Math.round(sr * 0.01);
  const out: number[][] = [];
  const r = Math.pow(hi / lo, 1 / (bands - 1));
  for (let b = 0; b < bands; b++) {
    const f = lo * Math.pow(r, b);
    const w = (TAU * f) / sr;
    const q = 4;
    const al = Math.sin(w) / (2 * q);
    const a0 = 1 + al;
    const b0 = al / a0;
    const a1 = (-2 * Math.cos(w)) / a0;
    const a2 = (1 - al) / a0;
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    const env: number[] = [];
    let acc = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i]!;
      const y = b0 * (v - x2) - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = v;
      y2 = y1;
      y1 = y;
      acc += y * y;
      if ((i + 1) % hop === 0) {
        env.push(Math.sqrt(acc / hop));
        acc = 0;
      }
    }
    out.push(env);
  }
  let peak = 1e-12;
  for (const e of out) for (const v of e) peak = Math.max(peak, v);
  return out.map((e) => e.map((v) => 20 * Math.log10(Math.max(v, peak * floor) / peak)));
}

function corr(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i]!;
    mb += b[i]!;
  }
  ma /= n;
  mb /= n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i]! - ma;
    const y = b[i]! - mb;
    sab += x * y;
    saa += x * x;
    sbb += y * y;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}

/**
 * How well `out`'s band levels follow `mod`'s over time: the correlation of
 * each band's level (dB, 10 ms frames), averaged over the bands. `lag`: frames
 * `out` runs behind (the followers' attack).
 */
export function envelopeCorrelation(mod: Float32Array, out: Float32Array, sr: number, lag = 0, bands = 16, lo = 200, hi = 6000): number {
  const a = bandEnvelopes(mod, sr, bands, lo, hi);
  const b = bandEnvelopes(out, sr, bands, lo, hi);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += corr(a[i]!.slice(0, a[i]!.length - lag), b[i]!.slice(lag));
  return sum / a.length;
}
