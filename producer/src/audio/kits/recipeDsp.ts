// The recipe renderer of Lumora's recipe drum kits: makes one key's sound at a velocity from the
// sources of the kit pool (layering, pitch, filters, drive, transient, envelope, compression, room,
// level). It is the same, sample for sample, as producer/tools/kit_dsp.py (the reference, used for the
// keyboard export and the checks); recipeDsp.test.ts compares the two.

export const SR = 44100;
const RR_SEMIS = [0, 0.12, -0.1];
const RR_DB = [0, -0.3, 0.2];
const RR_TILT = [0, -1.5, 1.2];
/** Value of a curve given at velocities 0.1, 0.2 ... 1 at velocity v (straight lines between, flat outside). */
function curve(c: number[], v: number): number {
  const x = v * 10 - 1;
  if (x <= 0) return c[0] ?? 0;
  if (x >= c.length - 1) return c[c.length - 1] ?? 0;
  const i = Math.floor(x);
  const f = x - i;
  return c[i]! * (1 - f) + c[i + 1]! * f;
}

/** The attack edge: the band over EDGE_HZ, in the first few milliseconds (time constant EDGE_S). */
const EDGE_HZ = 2000;
const EDGE_S = 0.005;
const ROOM_MS = [7.1, 11.3, 17.9, 23.7, 31.1, 41.3, 53.9, 67.1, 83.3, 101.9];

/** One layer of a recipe: [source index, gain dB, semitones, delay ms, velocity sensitivity]. */
export type RecipeLayer = [number, number, number, number, number];

/** How one key sounds (see kit_dsp.py for each field). */
export interface Recipe {
  l: RecipeLayer[];
  pv?: number;
  hp?: number;
  lp?: number;
  lv?: number;
  eq?: [number, number, number];
  hs?: [number, number];
  vc?: number;
  dr?: number;
  dv?: number;
  tr?: number;
  tv?: number;
  /** Attack edge: the high band (over 2 kHz) of the first milliseconds, more on hard hits (+ at·(v−0.5), at least −0.9). */
  at?: number;
  /** The velocity shelf's own curve: dB added at velocities 0.1, 0.2 ... 1 (straight lines between). */
  hc?: number[];
  /** The attack edge's own velocity curve: edge added at velocities 0.1, 0.2 ... 1 (straight lines between). */
  ae?: number[];
  a?: number;
  h?: number;
  d?: number;
  dk?: number;
  n: number;
  cp?: number;
  rm?: number;
  rv?: number;
  rs?: number;
  g?: number;
}

/** A source of the pool: its velocity layers, each with its round robins (files of the samples folder). */
export interface PoolSource {
  layers: { v: number; f: string[]; p?: number }[];
}

/** Where a sound starts (as the sampler does for decoded MP3s): the first sample above 0.3 % of the peak in the first 0.2 s, less 1 ms. */
export function trimStart(x: Float32Array): Float32Array {
  let pk = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]!);
    if (a > pk) pk = a;
  }
  if (pk <= 0) return x;
  const n = Math.min(x.length, Math.floor(SR * 0.2));
  const th = pk * 0.003;
  for (let i = 0; i < n; i++) if (Math.abs(x[i]!) > th) return x.subarray(Math.max(0, i - Math.round(SR * 0.001)));
  return x;
}

const db = (g: number) => Math.pow(10, g / 20);

function biquad(kind: 'lp' | 'hp' | 'hs' | 'peak', f: number, q: number, gainDb = 0): [number, number, number, number, number] {
  const w = (2 * Math.PI * f) / SR;
  const cw = Math.cos(w);
  const al = Math.sin(w) / (2 * q);
  let b: number[];
  let a: number[];
  if (kind === 'lp') {
    b = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2];
    a = [1 + al, -2 * cw, 1 - al];
  } else if (kind === 'hp') {
    b = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2];
    a = [1 + al, -2 * cw, 1 - al];
  } else if (kind === 'hs') {
    const A = Math.pow(10, gainDb / 40);
    const sa = 2 * Math.sqrt(A) * ((Math.sin(w) / 2) * Math.SQRT2);
    b = [A * (A + 1 + (A - 1) * cw + sa), -2 * A * (A - 1 + (A + 1) * cw), A * (A + 1 + (A - 1) * cw - sa)];
    a = [A + 1 - (A - 1) * cw + sa, 2 * (A - 1 - (A + 1) * cw), A + 1 - (A - 1) * cw - sa];
  } else {
    const A = Math.pow(10, gainDb / 40);
    b = [1 + al * A, -2 * cw, 1 - al * A];
    a = [1 + al / A, -2 * cw, 1 - al / A];
  }
  return [b[0]! / a[0]!, b[1]! / a[0]!, b[2]! / a[0]!, a[1]! / a[0]!, a[2]! / a[0]!];
}

function filter(y: Float64Array, [b0, b1, b2, a1, a2]: [number, number, number, number, number]) {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < y.length; i++) {
    const x = y[i]!;
    const o = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = o;
    y[i] = o;
  }
}

/** A one-pole follower of |x| (time constant `tau` seconds). */
/** Samples of the peak hold of the envelope followers: 12 ms, longer than half a period of a 50 Hz kick. */
const HOLD = 2 * Math.round(0.006 * SR) + 1;

/** The peak of |y| over the last HOLD samples (so the followers ride the level, not each wave). */
function peakHold(y: Float64Array): Float64Array {
  const out = new Float64Array(y.length);
  const q = new Int32Array(y.length);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < y.length; i++) {
    const a = Math.abs(y[i]!);
    while (tail > head && Math.abs(y[q[tail - 1]!]!) <= a) tail--;
    q[tail++] = i;
    if (q[head]! <= i - HOLD) head++;
    out[i] = Math.abs(y[q[head]!]!);
  }
  return out;
}

/** A one-pole follower (time constant `tau` s) of the held peak of |y|. */
function follow(held: Float64Array, tau: number): Float64Array {
  const c = 1 - Math.exp(-1 / (tau * SR));
  const e = new Float64Array(held.length);
  let s = 0;
  for (let i = 0; i < held.length; i++) {
    s += c * (held[i]! - s);
    e[i] = s;
  }
  return e;
}

/** The two layers around velocity `v`, crossfaded: [layer index, weight]. */
export function pickLayers(layers: { v: number }[], v: number): [number, number][] {
  if (layers.length === 1 || v <= layers[0]!.v) return [[0, 1]];
  const last = layers.length - 1;
  if (v >= layers[last]!.v) return [[last, 1]];
  for (let i = 0; i < last; i++) {
    const a = layers[i]!.v;
    const b = layers[i + 1]!.v;
    if (a <= v && v < b) {
      const w = (v - a) / (b - a);
      return [
        [i, 1 - w],
        [i + 1, w],
      ];
    }
  }
  return [[last, 1]];
}

/** The files recipe `r` reads at velocity `v` (to load before rendering). */
export function recipeFiles(r: Recipe, sources: PoolSource[], v: number, rr: number): string[] {
  const out: string[] = [];
  for (const [s] of r.l) {
    const src = sources[s];
    if (!src) continue;
    for (const [li] of pickLayers(src.layers, v)) {
      const f = src.layers[li]!.f;
      out.push(f[rr % f.length]!);
    }
  }
  return out;
}

/**
 * The sound of recipe `r` at velocity `v` (0–1) and round robin `rr`, at 44.1 kHz. `load` gives a
 * file's samples (trimmed with trimStart); undefined when one isn't loaded.
 */
export function renderRecipe(r: Recipe, v: number, rr: number, sources: PoolSource[], load: (file: string) => Float32Array | undefined): Float32Array {
  v = Math.min(1, Math.max(0, v));
  // Round robins of a single recording differ a little too (as a drummer's hits do): pitch, level and
  // brightness (RR_TILT, dB on the velocity shelf).
  const hum = RR_SEMIS[rr % 3]!;
  const parts: { d: number; y: Float32Array; rate: number; k: number; len: number }[] = [];
  for (const [s, gain, semis, delay, vs] of r.l) {
    const src = sources[s];
    if (!src) continue;
    for (const [li, w] of pickLayers(src.layers, v)) {
      const lay = src.layers[li]!;
      const x = load(lay.f[rr % lay.f.length]!);
      if (!x || x.length === 0) continue;
      const rate = Math.pow(2, (semis + (lay.p ?? 0) + (r.pv ?? 0) * (v - 0.75) + hum) / 12);
      const len = rate === 1 ? x.length : Math.floor((x.length - 1) / rate) + 1;
      parts.push({ d: Math.round((delay * SR) / 1000), y: x, rate, k: db(gain) * w * Math.pow(Math.max(v, 0.05), vs), len });
    }
  }
  if (parts.length === 0) return new Float32Array(0);
  let mixLen = 0;
  for (const p of parts) mixLen = Math.max(mixLen, p.d + p.len);
  const rm = Math.max(0, (r.rm ?? 0) * (1 + (r.rv ?? 0) * (v - 0.5)));
  const rs = 0.6 + 0.8 * (r.rs ?? 0.5);
  const taps = ROOM_MS.map((ms) => Math.round((SR * ms * rs) / 1000));
  const tail = rm > 0 ? taps[taps.length - 1]! + Math.round(0.03 * SR) : 0;
  const n = Math.min(mixLen + tail, Math.round(r.n * SR));
  const y = new Float64Array(n);
  for (const { d, y: x, rate, k, len } of parts) {
    const m = Math.min(len, n - d);
    if (rate === 1) {
      for (let i = 0; i < m; i++) y[d + i]! += x[i]! * k;
    } else {
      const last = x.length - 1;
      for (let i = 0; i < m; i++) {
        const pos = i * rate;
        const j = Math.floor(pos);
        const fr = pos - j;
        const s = j >= last ? x[last]! : x[j]! + (x[j + 1]! - x[j]!) * fr;
        y[d + i]! += s * k;
      }
    }
  }
  if ((r.hp ?? 0) > 0) filter(y, biquad('hp', r.hp!, Math.SQRT1_2));
  if ((r.lp ?? 0) > 0) filter(y, biquad('lp', Math.min(r.lp! * Math.pow(2, -(r.lv ?? 0) * (1 - v)), SR * 0.45), Math.SQRT1_2));
  if (r.hs) filter(y, biquad('hs', r.hs[0], Math.SQRT1_2, r.hs[1] * (v - 0.6) + RR_TILT[rr % 3]! + (r.hc ? curve(r.hc, v) : 0)));
  if (r.eq) filter(y, biquad('peak', r.eq[0], r.eq[2], r.eq[1]));
  const k = (r.dr ?? 0) + (r.dv ?? 0) * v;
  if (k > 0.001) for (let i = 0; i < n; i++) y[i] = Math.tanh(k * y[i]!) / k;
  const a = (r.tr ?? 0) + (r.tv ?? 0) * (v - 0.5);
  if (Math.abs(a) > 0.001) {
    const held = peakHold(y);
    const fast = follow(held, 0.0005);
    const slow = follow(held, 0.015);
    for (let i = 0; i < n; i++) y[i]! *= Math.pow(Math.min(4, Math.max(0.25, (fast[i]! + 1e-5) / (slow[i]! + 1e-5))), a);
  }
  if ((r.at ?? 0) !== 0 || r.ae) {
    // The stick's edge: a hard hit has more of the high band in its first milliseconds, a soft one less
    // (plus the key's own velocity curve, ae, where its recordings need it).
    const ka = Math.max(-0.9, (r.at ?? 0) * (v - 0.5) + (r.ae ? curve(r.ae, v) : 0));
    const c = 1 - Math.exp((-2 * Math.PI * EDGE_HZ) / SR);
    // From the hit's onset (its first sample at a tenth of the peak of its first 200 ms)
    const head = Math.min(n, Math.round(0.2 * SR));
    let mx = 0;
    for (let i = 0; i < head; i++) mx = Math.max(mx, Math.abs(y[i]!));
    let on = 0;
    while (on < head && Math.abs(y[on]!) < 0.1 * mx) on++;
    if (on >= head) on = 0;
    let lp = 0;
    const k = Math.exp(-1 / (EDGE_S * SR));
    let w = 1;
    for (let i = 0; i < n; i++) {
      lp += c * (y[i]! - lp);
      if (w < 1e-12) continue;
      y[i]! += ka * (y[i]! - lp) * w;
      if (i >= on) w *= k;
    }
  }
  const att = (r.a ?? 0) / 1000;
  const d = (r.d ?? 0) * (1 + (r.dk ?? 0) * (v - 0.5));
  const h = r.h ?? 0;
  if (att > 0 || d > 0) {
    // The decay by a factor per sample once the hold is over (the same curve as exp(-(t - h) / d))
    const k = d > 0 ? Math.exp(-1 / (d * SR)) : 1;
    let fall = 1;
    let falling = false;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      let e = att > 0 ? Math.min(1, t / att) : 1;
      if (d > 0 && t > h) {
        fall = falling ? fall * k : Math.exp(-(t - h) / d);
        falling = true;
        e *= fall;
      }
      y[i]! *= e;
    }
  }
  if ((r.cp ?? 0) > 0) {
    const e = follow(peakHold(y), 0.005);
    let mx = 0;
    for (let i = 0; i < n; i++) if (e[i]! > mx) mx = e[i]!;
    const thr = 0.3 * mx + 1e-12;
    const p = -r.cp! * 0.6;
    for (let i = 0; i < n; i++) if (e[i]! > thr) y[i]! *= Math.pow(e[i]! / thr, p);
  }
  if (rm > 0) {
    const c = 1 - Math.exp((-2 * Math.PI * 4000) / SR);
    const g = taps.map((_, i) => Math.pow(0.75, i) * (i % 2 === 0 ? 1 : -1));
    const dry = Float64Array.from(y);
    let s = 0;
    for (let i = 0; i < n; i++) {
      let w = 0;
      for (let t = 0; t < taps.length; t++) {
        const j = i - taps[t]!;
        if (j >= 0) w += g[t]! * dry[j]!;
      }
      s += c * (w - s);
      y[i]! += rm * s;
    }
  }
  const fade = Math.min(n, Math.round(0.003 * SR));
  for (let i = 0; i < fade; i++) y[n - fade + i]! *= 0.5 + 0.5 * Math.cos((Math.PI * (i + 1)) / fade);
  const out = new Float32Array(n);
  const gain = db((r.g ?? 0) + (r.vc ?? 0) * (1 - v) + RR_DB[rr % 3]!);
  for (let i = 0; i < n; i++) out[i] = y[i]! * gain;
  return out;
}
