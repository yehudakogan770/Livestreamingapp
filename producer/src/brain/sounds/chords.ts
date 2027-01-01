// Lumora's own chord reader: the chord on every beat of a song, and the key
// from those chords. It hears the notes of the music without the drums and
// the bass (the song less the drums and bass stems, when the stem splitter
// ran) and the bass stem's low notes, beat by beat on the found beats. A
// small model, the same for every root, says how much each beat sounds like
// each of 96 chords (12 roots x 8 kinds); then the likeliest chord sequence
// is chosen (Viterbi), where chords change mostly on bar lines and half
// bars and stay in the key. Trained here on songs played with the app's own
// sounds and split with its own splitter (producer/tools/brain/chords); the
// weights are in chordWeights.ts.

import { binHz, resample, Spectrum } from './fft';
import { CHORD_WEIGHTS } from './chordWeights';

export const CHORD_KINDS = ['maj', 'min', '7', 'maj7', 'min7', 'dim', 'sus4', 'm7b5'] as const;
export type ChordKind = (typeof CHORD_KINDS)[number];

/**
 * Numbers read a beat (before turning to each root): the music's 12 pitch
 * classes, the bass's 12, their levels, then the music's 12 held through the
 * beat and the music's 12 held from frame to frame.
 */
export const CHORD_BEAT_FEATURES = 50;

const RATE = 11025;
const N = 4096;
const HOP = 1024;

export interface ChordFrames {
  rate: number;
  count: number;
  /** The music's pitch classes (12 a frame), 100 Hz to 4.2 kHz. */
  music: Float32Array;
  /** The bass's pitch classes (12 a frame), 30–300 Hz. */
  bass: Float32Array;
}

function pitchTable(n: number, lo: number, hi: number): { pcs: Int8Array; wts: Float32Array } {
  const bins = n / 2 + 1;
  const pcs = new Int8Array(bins).fill(-1);
  const wts = new Float32Array(bins);
  for (let k = 1; k < bins; k++) {
    const hz = binHz(k, n, RATE);
    if (hz < lo || hz > hi) continue;
    const midi = 69 + 12 * Math.log2(hz / 440);
    const near = Math.round(midi);
    pcs[k] = ((near % 12) + 12) % 12;
    wts[k] = Math.cos(Math.min(0.5, Math.abs(midi - near)) * Math.PI) ** 2;
  }
  return { pcs, wts };
}

/** Pitch-class frames of `music` and `bass` (mono, at `rate`): peaks only, so noise counts little. */
export async function chordFrames(music: Float32Array, bass: Float32Array, rate: number, pause: () => Promise<void> = async () => {}): Promise<ChordFrames> {
  const m = resample(music, rate, RATE);
  const b = resample(bass, rate, RATE);
  const count = Math.max(1, Math.floor(m.length / HOP));
  const sp = new Spectrum(N);
  const hi = pitchTable(N, 100, 4200);
  const lo = pitchTable(N, 30, 300);
  const out = { rate: RATE / HOP, count, music: new Float32Array(count * 12), bass: new Float32Array(count * 12) };
  const read = (x: Float32Array, t: number, table: typeof hi, into: Float32Array) => {
    const mag = sp.read(x, t * HOP + HOP / 2 - N / 2);
    for (let k = 2; k < sp.bins - 1; k++) {
      const pc = table.pcs[k]!;
      if (pc < 0) continue;
      const v = mag[k]!;
      if (v < mag[k - 1]! || v < mag[k + 1]!) continue;
      into[t * 12 + pc]! += Math.sqrt(v) * table.wts[k]!;
    }
  };
  for (let t = 0; t < count; t++) {
    read(m, t, hi, out.music);
    read(b, t, lo, out.bass);
    if (t % 400 === 0) await pause();
  }
  return out;
}

/**
 * The numbers read on each beat (beats x CHORD_BEAT_FEATURES), from the
 * frames between one beat and the next (the whole beat, not only its
 * start): each 12 pitch classes as shares (adding up to 1), then the
 * music's and the bass's levels (logs against the song's loud beats), then
 * the music's notes that are held (so a lead's passing note, which comes and
 * goes within the beat, counts less than the chord under it).
 */
export function chordBeatFeatures(f: ChordFrames, beats: number[]): Float32Array {
  const B = beats.length;
  const F = CHORD_BEAT_FEATURES;
  const out = new Float32Array(B * F);
  const lv = new Float64Array(B * 2);
  const share = (v: Float64Array, o: number) => {
    let s = 0;
    for (let k = 0; k < 12; k++) s += v[k]!;
    for (let k = 0; k < 12; k++) out[o + k] = s > 1e-9 ? v[k]! / s : 1 / 12;
    return s;
  };
  for (let i = 0; i < B; i++) {
    const a = beats[i]!;
    const e = beats[i + 1] ?? a + (i > 0 ? a - beats[i - 1]! : 0.5);
    let fa = Math.max(0, Math.round(a * f.rate));
    let fb = Math.min(f.count, Math.round(e * f.rate));
    if (fb <= fa) [fa, fb] = [Math.min(f.count - 1, fa), Math.min(f.count, fa + 1)];
    for (const [src, off] of [
      [f.music, 0],
      [f.bass, 12],
    ] as const) {
      const v = new Float64Array(12);
      for (let t = fa; t < fb; t++) for (let k = 0; k < 12; k++) v[k]! += src[t * 12 + k]!;
      lv[i * 2 + off / 12] = share(v, i * F + off) / Math.max(1, fb - fa);
    }
    // Held notes: each pitch class's lowest share over the beat's frames
    // (a passing note of the lead is gone in some of them), and its level
    // where it sounds in two frames running.
    const low = new Float64Array(12).fill(Infinity);
    const run = new Float64Array(12);
    for (let t = fa; t < fb; t++) {
      let s = 0;
      for (let k = 0; k < 12; k++) s += f.music[t * 12 + k]!;
      for (let k = 0; k < 12; k++) {
        const v = f.music[t * 12 + k]!;
        low[k] = Math.min(low[k]!, s > 1e-9 ? v / s : 0);
        if (t > 0) run[k]! += Math.min(v, f.music[(t - 1) * 12 + k]!);
      }
    }
    share(low, i * F + 26);
    share(run, i * F + 38);
  }
  for (let c = 0; c < 2; c++) {
    const xs = Array.from({ length: B }, (_, i) => lv[i * 2 + c]!).sort((x, y) => x - y);
    const top = xs[Math.floor(B * 0.9)] || 1e-9;
    for (let i = 0; i < B; i++) out[i * F + 24 + c] = Math.log(1e-3 + lv[i * 2 + c]! / top);
  }
  return out;
}

/** The model's `n` inputs for one beat turned to `root`: every pitch class counted from it. */
function turned(x: Float32Array, o: number, root: number, into: Float64Array, n: number): void {
  for (const g of [0, 12, 26, 38]) if (g < n) for (let k = 0; k < 12; k++) into[g + k] = x[o + g + ((k + root) % 12)]!;
  into[24] = x[o + 24]!;
  into[25] = x[o + 25]!;
}

/** Each beat's log chances of the 96 chords (root * 8 + kind), from chordBeatFeatures. */
export function chordChances(x: Float32Array, beats: number): Float32Array {
  const { mean, std, layers } = CHORD_WEIGHTS;
  const F = CHORD_BEAT_FEATURES;
  const n = mean.length;
  const K = CHORD_KINDS.length;
  const out = new Float32Array(beats * 12 * K);
  const inp = new Float64Array(n);
  const bufs = [inp, ...layers.map((l) => new Float64Array(l.b.length))];
  for (let i = 0; i < beats; i++) {
    for (let r = 0; r < 12; r++) {
      turned(x, i * F, r, inp, n);
      for (let j = 0; j < n; j++) inp[j] = (inp[j]! - mean[j]!) / std[j]!;
      for (let l = 0; l < layers.length; l++) {
        const { w, b } = layers[l]!;
        const cur = bufs[l]!;
        const y = bufs[l + 1]!;
        for (let j = 0; j < b.length; j++) {
          let v = b[j]!;
          for (let q = 0; q < cur.length; q++) v += w[j * cur.length + q]! * cur[q]!;
          y[j] = l < layers.length - 1 ? Math.max(0, v) : v;
        }
      }
      out.set(bufs[layers.length]!, (i * 12 + r) * K);
    }
    // Log softmax over the 96.
    const o = i * 12 * K;
    let mx = -Infinity;
    for (let c = 0; c < 12 * K; c++) mx = Math.max(mx, out[o + c]!);
    let s = 0;
    for (let c = 0; c < 12 * K; c++) s += Math.exp(out[o + c]! - mx);
    const ls = mx + Math.log(s);
    for (let c = 0; c < 12 * K; c++) out[o + c]! -= ls;
  }
  return out;
}

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10];
const TONES: Record<ChordKind, number[]> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dim: [0, 3, 6],
  sus4: [0, 5, 7],
  m7b5: [0, 3, 6, 10],
};

/** Whether chord (root, kind) uses only the notes of the key (minor keys also allow the raised 7th's V and V7). */
export function inKey(root: number, kind: number, key: { root: number; scale: 'major' | 'minor' }): boolean {
  const steps = key.scale === 'major' ? MAJOR_SCALE : MINOR_SCALE;
  const set = new Set(steps.map((s) => (s + key.root) % 12));
  const tones = TONES[CHORD_KINDS[kind]!];
  if (tones.every((t) => set.has((root + t) % 12))) return true;
  return key.scale === 'minor' && (root - key.root + 12) % 12 === 7 && (kind === 0 || kind === 2);
}

/**
 * The likeliest chord on each beat (root * 7 + kind), from chordChances.
 * `place` is each beat's place in its bar (0 the bar's first beat, 2 its
 * middle); a change costs `change[place]` (log), a chord outside `key`
 * costs the weights' key cost.
 */
export function chordPath(lp: Float32Array, beats: number, place: number[], key: { root: number; scale: 'major' | 'minor' } | null): number[] {
  const S = 12 * CHORD_KINDS.length;
  const { change, outOfKey } = CHORD_WEIGHTS.path;
  const bonus = new Float32Array(S);
  if (key) for (let c = 0; c < S; c++) bonus[c] = inKey(Math.floor(c / CHORD_KINDS.length), c % CHORD_KINDS.length, key) ? 0 : -outOfKey;
  if (!beats) return [];
  let score = new Float64Array(S);
  for (let c = 0; c < S; c++) score[c] = lp[c]! + bonus[c]!;
  const back = new Int16Array(beats * S);
  for (let i = 1; i < beats; i++) {
    const cost = change[place[i]! & 3]!;
    let best = 0;
    for (let c = 1; c < S; c++) if (score[c]! > score[best]!) best = c;
    const next = new Float64Array(S);
    for (let c = 0; c < S; c++) {
      const stay = score[c]!;
      const move = score[best]! - cost;
      const from = stay >= move ? c : best;
      next[c] = Math.max(stay, move) + lp[i * S + c]! + bonus[c]!;
      back[i * S + c] = from;
    }
    score = next;
  }
  let c = 0;
  for (let k = 1; k < S; k++) if (score[k]! > score[c]!) c = k;
  const out = new Array<number>(beats);
  for (let i = beats - 1; i >= 0; i--) {
    out[i] = c;
    c = back[i * S + c]!;
  }
  return out;
}

/**
 * The first beat of every 4th bar (`barStarts`), counted from the bar where
 * most of the song's sections start (`sectionBars`, bars mod 4): where its
 * phrases start, so where a loop that could be read in a key or its
 * relative major or minor comes back to its first chord.
 */
export function phraseGrid(barStarts: number[], sectionBars: number[]): number[] {
  const votes = [0, 0, 0, 0];
  for (const b of sectionBars) if (b > 0 && b < barStarts.length) votes[b % 4]! += 1;
  const o = votes.indexOf(Math.max(...votes));
  return barStarts.filter((_, i) => i % 4 === o);
}

/**
 * The key from the chords: each of the 24 keys is scored by how long the
 * song stays on each of its chords (its tonic chord, the other chords of
 * the key, chords outside it), whether every 4th bar and the song's phrases
 * (`grid`, phraseGrid) start on its tonic, whether the song starts and ends
 * on it, and how well the song's pitch fits the key's profile.
 */
export function keyOfChords(
  path: number[],
  sectionStarts: number[],
  profile: (root: number, scale: 'major' | 'minor') => number,
  grid: number[] = [],
): { root: number; scale: 'major' | 'minor'; score: number; second: number } {
  const K = CHORD_KINDS.length;
  const w = CHORD_WEIGHTS.key;
  let best = { root: 0, scale: 'major' as 'major' | 'minor', score: -Infinity, second: -Infinity };
  const n = Math.max(1, path.length);
  for (const scale of ['major', 'minor'] as const)
    for (let root = 0; root < 12; root++) {
      const x = keyFeatures(path, sectionStarts, { root, scale }, K, n, profile(root, scale), w.length > 10 ? grid : undefined);
      let s = 0;
      for (let j = 0; j < x.length; j++) s += w[j]! * x[j]!;
      if (s > best.score) best = { root, scale, score: s, second: best.score };
      else if (s > best.second) best.second = s;
    }
  return best;
}

/** What the key's score reads (see keyOfChords); the trainer reads the same. */
export function keyFeatures(
  path: number[],
  sectionStarts: number[],
  key: { root: number; scale: 'major' | 'minor' },
  K: number,
  n: number,
  profile: number,
  grid?: number[],
): number[] {
  const minor = key.scale === 'minor';
  // Time on the tonic chord, on the chord a fourth and a fifth up, on the other chords of the key, outside it.
  let tonic = 0;
  let four = 0;
  let five = 0;
  let other = 0;
  let out = 0;
  const isTonic = (c: number) => (Math.floor(c / K) - key.root + 12) % 12 === 0 && (minor ? [1, 4] : [0, 3]).includes(c % K);
  for (const c of path) {
    const rel = (Math.floor(c / K) - key.root + 12) % 12;
    if (isTonic(c)) tonic++;
    else if (!inKey(Math.floor(c / K), c % K, key)) out++;
    else if (rel === 5) four++;
    else if (rel === 7) five++;
    else other++;
  }
  let starts = 0;
  for (const s of sectionStarts) if (path[s] !== undefined && isTonic(path[s]!)) starts++;
  const first = path.length && isTonic(path[0]!) ? 1 : 0;
  const last = path.length && isTonic(path[path.length - 1]!) ? 1 : 0;
  const x = [tonic / n, four / n, five / n, other / n, out / n, starts / Math.max(1, sectionStarts.length), first, last, profile, minor ? 1 : 0];
  if (grid) x.push(grid.filter((g) => path[g] !== undefined && isTonic(path[g]!)).length / Math.max(1, grid.length));
  return x;
}
