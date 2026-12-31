// A small, fast FFT for the sound reading (song analysis, sound tagging):
// radix-2, in place, with the tables made once per size. Plain TypeScript,
// so it runs the same in the app, in a Worker and in the training tools.

interface Plan {
  n: number;
  /** Each stage's twiddles one after another: the stage of half-size h at h..2h-1. */
  cos: Float64Array;
  sin: Float64Array;
  /** The pairs of positions the bit-reversal swaps. */
  swaps: Uint32Array;
  window: Float64Array;
}

const plans = new Map<number, Plan>();

function plan(n: number): Plan {
  let p = plans.get(n);
  if (p) return p;
  if (n < 2 || (n & (n - 1)) !== 0) throw new RangeError(`FFT size ${n} is not a power of two`);
  const cos = new Float64Array(n);
  const sin = new Float64Array(n);
  for (let half = 1; half < n; half <<= 1)
    for (let k = 0; k < half; k++) {
      const i = (k * n) / (2 * half);
      cos[half + k] = Math.cos((-2 * Math.PI * i) / n);
      sin[half + k] = Math.sin((-2 * Math.PI * i) / n);
    }
  const bits = Math.log2(n);
  const swaps: number[] = [];
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    if (r > i) swaps.push(i, r);
  }
  // A Hann window, the usual choice for reading music.
  const window = new Float64Array(n);
  for (let i = 0; i < n; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  p = { n, cos, sin, swaps: Uint32Array.from(swaps), window };
  plans.set(n, p);
  return p;
}

/** In-place complex FFT of `re`/`im` (length a power of two). */
export function fft(re: Float64Array, im: Float64Array): void {
  const { n, cos, sin, swaps } = plan(re.length);
  for (let p = 0; p < swaps.length; p += 2) {
    const i = swaps[p]!;
    const j = swaps[p + 1]!;
    const tr = re[i]!;
    re[i] = re[j]!;
    re[j] = tr;
    const ti = im[i]!;
    im[i] = im[j]!;
    im[j] = ti;
  }
  for (let half = 1; half < n; half <<= 1) {
    const size = half << 1;
    if (half === 1) {
      // The first stage's twiddle is 1.
      for (let a = 0; a < n; a += 2) {
        const xr = re[a + 1]!;
        const xi = im[a + 1]!;
        const ar = re[a]!;
        const ai = im[a]!;
        re[a + 1] = ar - xr;
        im[a + 1] = ai - xi;
        re[a] = ar + xr;
        im[a] = ai + xi;
      }
    } else if (half < 16) {
      // Short stages: one twiddle across the whole array.
      for (let k = 0; k < half; k++) {
        const c = cos[half + k]!;
        const s = sin[half + k]!;
        for (let a = k; a < n; a += size) butterfly(re, im, a, a + half, c, s);
      }
    } else {
      for (let start = 0; start < n; start += size)
        for (let k = 0; k < half; k++) butterfly(re, im, start + k, start + k + half, cos[half + k]!, sin[half + k]!);
    }
  }
}

function butterfly(re: Float64Array, im: Float64Array, a: number, b: number, c: number, s: number): void {
  const br = re[b]!;
  const bi = im[b]!;
  const xr = br * c - bi * s;
  const xi = br * s + bi * c;
  const ar = re[a]!;
  const ai = im[a]!;
  re[b] = ar - xr;
  im[b] = ai - xi;
  re[a] = ar + xr;
  im[a] = ai + xi;
}

/**
 * Reads the magnitude spectrum of frames of a signal, one after another,
 * reusing its buffers (no garbage per frame).
 */
export class Spectrum {
  readonly n: number;
  readonly bins: number;
  readonly mag: Float64Array;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly win: Float64Array;

  constructor(n: number) {
    this.n = n;
    this.bins = n / 2 + 1;
    this.mag = new Float64Array(this.bins);
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
    this.win = plan(n).window;
  }

  /** The magnitudes of the frame of `x` starting at `start` (zeros past either end), into `this.mag`. */
  read(x: Float32Array, start: number): Float64Array {
    const { n, re, im, win } = this;
    for (let i = 0; i < n; i++) {
      const j = start + i;
      re[i] = j >= 0 && j < x.length ? x[j]! * win[i]! : 0;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < this.bins; k++) this.mag[k] = Math.sqrt(re[k]! * re[k]! + im[k]! * im[k]!);
    return this.mag;
  }
}

/** Frequency of bin `k` of an FFT of size `n` at `rate`. */
export function binHz(k: number, n: number, rate: number): number {
  return (k * rate) / n;
}

/** Mel scale (HTK). */
export function hzToMel(f: number): number {
  return 2595 * Math.log10(1 + f / 700);
}
export function melToHz(m: number): number {
  return 700 * (10 ** (m / 2595) - 1);
}

/**
 * A triangular mel filter bank as sparse weights: for each band, the bins it
 * reads and their weights.
 */
export function melBank(n: number, rate: number, bands: number, lo = 30, hi = rate / 2): { bin: Int32Array; w: Float32Array }[] {
  const mLo = hzToMel(lo);
  const mHi = hzToMel(hi);
  const edges = Array.from({ length: bands + 2 }, (_, i) => melToHz(mLo + ((mHi - mLo) * i) / (bands + 1)));
  const out: { bin: Int32Array; w: Float32Array }[] = [];
  const bins = n / 2 + 1;
  for (let b = 0; b < bands; b++) {
    const [f0, f1, f2] = [edges[b]!, edges[b + 1]!, edges[b + 2]!];
    const idx: number[] = [];
    const ws: number[] = [];
    for (let k = 0; k < bins; k++) {
      const f = binHz(k, n, rate);
      let w = 0;
      if (f > f0 && f <= f1) w = (f - f0) / (f1 - f0);
      else if (f > f1 && f < f2) w = (f2 - f) / (f2 - f1);
      if (w > 0) {
        idx.push(k);
        ws.push(w);
      }
    }
    // A band narrower than one bin still reads its nearest bin.
    if (!idx.length) {
      idx.push(Math.min(bins - 1, Math.round((f1 * n) / rate)));
      ws.push(1);
    }
    out.push({ bin: Int32Array.from(idx), w: Float32Array.from(ws) });
  }
  return out;
}

/** A signal resampled by linear interpolation (good enough for reading, never for playing). */
export function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x;
  // Going down: average over the step first, so the highs don't fold back.
  const ratio = from / to;
  let src = x;
  if (ratio > 1.5) {
    const k = Math.floor(ratio);
    src = new Float32Array(x.length);
    let acc = 0;
    for (let i = 0; i < x.length; i++) {
      acc += x[i]!;
      if (i >= k) acc -= x[i - k]!;
      src[i] = acc / k;
    }
  }
  const n = Math.floor(x.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * ratio;
    const j = Math.floor(p);
    const f = p - j;
    out[i] = src[j]! * (1 - f) + (src[j + 1] ?? src[j]!) * f;
  }
  return out;
}
