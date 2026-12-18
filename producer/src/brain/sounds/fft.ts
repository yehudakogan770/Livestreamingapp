// A small, fast FFT for the sound reading (song analysis, sound tagging):
// radix-2, in place, with the tables made once per size. Plain TypeScript,
// so it runs the same in the app, in a Worker and in the training tools.

interface Plan {
  n: number;
  cos: Float64Array;
  sin: Float64Array;
  rev: Uint32Array;
  window: Float64Array;
}

const plans = new Map<number, Plan>();

function plan(n: number): Plan {
  let p = plans.get(n);
  if (p) return p;
  if (n < 2 || (n & (n - 1)) !== 0) throw new RangeError(`FFT size ${n} is not a power of two`);
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / n);
    sin[i] = Math.sin((-2 * Math.PI * i) / n);
  }
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  // A Hann window, the usual choice for reading music.
  const window = new Float64Array(n);
  for (let i = 0; i < n; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  p = { n, cos, sin, rev, window };
  plans.set(n, p);
  return p;
}

/** In-place complex FFT of `re`/`im` (length a power of two). */
export function fft(re: Float64Array, im: Float64Array): void {
  const { n, cos, sin, rev } = plan(re.length);
  for (let i = 0; i < n; i++) {
    const j = rev[i]!;
    if (j > i) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const c = cos[k * step]!;
        const s = sin[k * step]!;
        const a = start + k;
        const b = a + half;
        const xr = re[b]! * c - im[b]! * s;
        const xi = re[b]! * s + im[b]! * c;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a] = re[a]! + xr;
        im[a] = im[a]! + xi;
      }
    }
  }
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
