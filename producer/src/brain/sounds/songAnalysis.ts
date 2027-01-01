// Reading a song: tempo and beats, key, the chords (chords.ts), the energy curve, the
// song's sections (intro, build, drop, breakdown, outro) and the drum and bass
// grooves, quantized to 16ths. Everything runs on the device (in a Worker in
// the app); the audio never leaves it.
//
// Input: one channel at ANALYSIS_RATE (decode.ts makes it from any file the
// browser can decode).

import { BASS_BINS, bassStepChances, bassStepFeatures } from './bassSteps';
import { CHORD_BEAT_FEATURES, CHORD_KINDS, chordBeatFeatures, phraseGrid, chordChances, chordFrames, chordPath, keyOfChords } from './chords';
import { CHORD_WEIGHTS } from './chordWeights';
import { BASS_STEP_WEIGHTS } from './bassStepsWeights';
import { DRUM_STEP_BANDS, DRUM_STEP_OUTPUTS, bandLevels, stepChances, stepFeatures } from './drumSteps';
import { DRUM_STEP_WEIGHTS } from './drumStepsWeights';
import { Spectrum, binHz, melBank, resample } from './fft';
import { bestPhase, hasMeter, phaseFeatures, tempoFeatures, tempoScore } from './meter';

export const ANALYSIS_RATE = 22050;
/** Onset frames: 1024-point spectra every 256 samples (11.6 ms). */
const N = 1024;
const HOP = 256;
/** Pitch frames: 4096-point spectra at half the rate, every 2048 samples (186 ms). */
const CN = 4096;
const CHOP = 2048;

export const ROLES = ['kick', 'snare', 'clap', 'hat', 'openHat', 'perc'] as const;
export type DrumRole = (typeof ROLES)[number];

export type ChordQuality = 'maj' | 'min' | '7' | 'maj7' | 'min7' | 'dim' | 'sus4' | 'm7b5';

export interface BarChord {
  /** 0 = C … 11 = B. */
  root: number;
  quality: ChordQuality;
  /** "Am", "F", "G7"; "" when nothing clear was heard. */
  name: string;
  confidence: number;
  /** Chords that come in later in the bar (beat 1–3 of 0–3), when the chord changes inside it. */
  changes?: { beat: number; root: number; quality: ChordQuality; name: string }[];
}

export type SectionKind = 'intro' | 'verse' | 'build' | 'drop' | 'breakdown' | 'outro';

export interface SongSection {
  kind: SectionKind;
  /** First bar and number of bars. */
  start: number;
  bars: number;
  /** 0–1, against the loudest part of the song. */
  energy: number;
  /** Whether a kick plays through it. */
  drums: boolean;
}

/** One bar of 16 steps: 0 rest, else the hit's velocity (1–127). */
export type StepRow = number[];

export interface DrumGroove {
  /** Velocity per 16th, by role. */
  steps: Record<DrumRole, StepRow>;
  /** Where the off-beat 16th of each pair lands (0.5 straight, 0.67 a full shuffle). */
  swing: number;
  /** How sure the reading is (0–1): how alike the bars it came from were. */
  confidence: number;
}

export interface BassGroove {
  /** Per 16th: 0 rest, 1 a new note, 2 held. */
  steps: number[];
  /** Per 16th, semitones above the bar's chord root for the note starting there (0, 7 or 12). */
  interval: number[];
}

/** What the sound of the song is like (to choose sounds that match). */
export interface SongCharacter {
  /** 0–1: the kick rings long and low (an 808) rather than short and punchy. */
  kickBoom: number;
  /** 0–1: how much of the low end is a pure sub (sine-like) against a buzzy mid bass. */
  subBass: number;
  /** 0–1: brightness of the loud parts (supersaws, open hats). */
  brightness: number;
  /** 0–1: how short the notes above the bass are (plucks, stabs) against held (pads, supersaws). */
  plucky: number;
  /** 0–1: how wide and dense the chords are (supersaw walls). */
  density: number;
}

export interface SongAnalysis {
  /** Seconds. */
  duration: number;
  bpm: number;
  /** Half and double readings and how strong each was (the app may offer them). */
  tempoCandidates: { bpm: number; score: number }[];
  tempoConfidence: number;
  /** Beat times in seconds. */
  beats: number[];
  /** Index into `beats` of each bar's first beat. */
  barStarts: number[];
  key: { root: number; scale: 'major' | 'minor'; name: string; confidence: number };
  /** A chord a bar (bars in `barStarts` order), with the changes inside it. */
  chords: BarChord[];
  /** Loudness of each bar, 0–1. */
  barEnergy: number[];
  /** Loudness every half second, 0–1 (for drawing). */
  energyCurve: number[];
  sections: SongSection[];
  /** The groove of the loudest part (the drop), and of each section. */
  drums: DrumGroove;
  sectionDrums: DrumGroove[];
  bass: BassGroove;
  character: SongCharacter;
}

export type Progress = (fraction: number, step: string) => void;

const NOTE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const SUFFIX: Record<ChordQuality, string> = { maj: '', min: 'm', '7': '7', maj7: 'maj7', min7: 'm7', dim: 'dim', sus4: 'sus4', m7b5: 'm7b5' };

export function chordLabel(root: number, quality: ChordQuality, names: readonly string[] = NOTE): string {
  return names[((root % 12) + 12) % 12] + SUFFIX[quality];
}

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** The note names a key is written with: sharps in G, D, A, E, B, F# major (E, B, F#, C#, G# minor), flats in F to Db (D to Bb minor). */
export function keyNames(key: { root: number; scale: 'major' | 'minor' }): readonly string[] {
  const r = ((key.root % 12) + 12) % 12;
  if ((key.scale === 'major' ? [7, 2, 9, 4, 11, 6] : [4, 11, 6, 1, 8]).includes(r)) return SHARPS;
  if ((key.scale === 'major' ? [5, 10, 3, 8, 1] : [2, 7, 0, 5, 10, 3]).includes(r)) return FLATS;
  return NOTE;
}

// ---- Frame features ------------------------------------------------------

interface Frames {
  count: number;
  /** Frames a second. */
  rate: number;
  /** Onset strength (positive change of the log mel spectrum). */
  onset: Float32Array;
  /** Band flux (positive change in each band): low 30–120 Hz, body 150–400, mid 1–4 kHz, high 6–11 kHz. */
  fLow: Float32Array;
  fBody: Float32Array;
  fMid: Float32Array;
  fHigh: Float32Array;
  /** Band energies (linear). */
  eLow: Float32Array;
  eBass: Float32Array;
  eMid: Float32Array;
  eHigh: Float32Array;
  eBody: Float32Array;
  /** How noise-like the mids are (spectral flatness of 1–4 kHz, 0 tonal … 1 noise). */
  flatMid: Float32Array;
  rms: Float32Array;
  /** Energies in the drum-step model's bands (frames x DRUM_STEP_BANDS). */
  eBands: Float32Array;
  /** The power of the lowest bins, one by one (frames x BASS_BINS, from bin 1), for the bass-step model. */
  lowBins: Float32Array;
}

function bandRange(lo: number, hi: number, n: number, rate: number): [number, number] {
  return [Math.max(1, Math.ceil((lo * n) / rate)), Math.min(n / 2, Math.floor((hi * n) / rate))];
}

async function frameFeatures(x: Float32Array, progress: Progress, from: number, to: number): Promise<Frames> {
  const count = Math.max(1, Math.floor(x.length / HOP));
  const sp = new Spectrum(N);
  const mel = melBank(N, ANALYSIS_RATE, 40, 30, 11000);
  const bands = {
    low: bandRange(30, 120, N, ANALYSIS_RATE),
    bass: bandRange(40, 250, N, ANALYSIS_RATE),
    body: bandRange(150, 400, N, ANALYSIS_RATE),
    mid: bandRange(1000, 4000, N, ANALYSIS_RATE),
    high: bandRange(6000, 11000, N, ANALYSIS_RATE),
  };
  const f: Frames = {
    count,
    rate: ANALYSIS_RATE / HOP,
    onset: new Float32Array(count),
    fLow: new Float32Array(count),
    fBody: new Float32Array(count),
    fMid: new Float32Array(count),
    fHigh: new Float32Array(count),
    eLow: new Float32Array(count),
    eBass: new Float32Array(count),
    eMid: new Float32Array(count),
    eHigh: new Float32Array(count),
    eBody: new Float32Array(count),
    flatMid: new Float32Array(count),
    rms: new Float32Array(count),
    eBands: new Float32Array(count * DRUM_STEP_BANDS.length),
    lowBins: new Float32Array(count * BASS_BINS),
  };
  const stepBands = DRUM_STEP_BANDS.map(([lo, hi]) => bandRange(lo, hi, N, ANALYSIS_RATE));
  const prevMel = new Float64Array(40);
  for (let t = 0; t < count; t++) {
    const mag = sp.read(x, t * HOP - N / 2);
    let total = 0;
    for (let k = 0; k < sp.bins; k++) {
      const m = mag[k]!;
      total += m * m;
    }
    f.rms[t] = Math.sqrt(total / N);
    let on = 0;
    for (let b = 0; b < mel.length; b++) {
      const { bin, w } = mel[b]!;
      let e = 0;
      for (let i = 0; i < bin.length; i++) e += mag[bin[i]!]! * w[i]!;
      const l = Math.log(1 + 100 * e);
      if (t > 0) on += Math.max(0, l - prevMel[b]!);
      prevMel[b] = l;
    }
    f.onset[t] = on;
    const energy = ([lo, hi]: [number, number]) => {
      let s = 0;
      for (let k = lo; k <= hi; k++) s += mag[k]! * mag[k]!;
      return s;
    };
    f.eLow[t] = energy(bands.low);
    f.eBass[t] = energy(bands.bass);
    f.eMid[t] = energy(bands.mid);
    f.eHigh[t] = energy(bands.high);
    f.eBody[t] = energy(bands.body);
    for (let b = 0; b < stepBands.length; b++) f.eBands[t * stepBands.length + b] = energy(stepBands[b]!);
    for (let k = 0; k < BASS_BINS; k++) f.lowBins[t * BASS_BINS + k] = mag[k + 1]! * mag[k + 1]!;
    {
      const [lo, hi] = bands.mid;
      let lg = 0;
      let ar = 0;
      for (let k = lo; k <= hi; k++) {
        lg += Math.log(mag[k]! + 1e-9);
        ar += mag[k]!;
      }
      const cnt = hi - lo + 1;
      f.flatMid[t] = ar > 1e-7 ? Math.exp(lg / cnt) / (ar / cnt) : 0;
    }
    if (t % 2000 === 0) {
      progress(from + ((to - from) * t) / count, 'Listening');
      await pause();
    }
  }
  // Band attacks: how much each band's loudness rose over the last three
  // frames (a level, not a spectrum, so a kick's falling pitch is one hit).
  bandFlux(f.eLow, f.fLow);
  bandFlux(f.eBody, f.fBody);
  bandFlux(f.eMid, f.fMid);
  bandFlux(f.eHigh, f.fHigh);
  return f;
}

function bandFlux(e: Float32Array, out: Float32Array): void {
  const top = Float32Array.from(e).sort()[Math.floor(e.length * 0.99)] || 1e-12;
  const l = new Float32Array(e.length);
  for (let i = 0; i < e.length; i++) l[i] = Math.log(1 + (1000 * e[i]!) / top);
  for (let i = 0; i < e.length; i++) out[i] = i >= 3 ? Math.max(0, l[i]! - Math.min(l[i - 1]!, l[i - 2]!, l[i - 3]!)) : 0;
}

/** Lets a Worker report progress (and the page stay responsive when there is no Worker). */
function pause(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

// ---- Tempo and beats -------------------------------------------------------

function movingAverage(x: Float32Array, half: number): Float32Array {
  const out = new Float32Array(x.length);
  let acc = 0;
  let lo = 0;
  let hi = -1;
  for (let i = 0; i < x.length; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(x.length - 1, i + half);
    while (hi < b) acc += x[++hi]!;
    while (lo < a) acc -= x[lo++]!;
    out[i] = acc / (b - a + 1);
  }
  return out;
}

/** The onset curve with its slow level taken away, so only the attacks are left. */
function attacks(onset: Float32Array, rate: number): Float32Array {
  const avg = movingAverage(onset, Math.round(rate * 0.25));
  const out = new Float32Array(onset.length);
  let max = 1e-9;
  for (let i = 0; i < onset.length; i++) {
    out[i] = Math.max(0, onset[i]! - avg[i]!);
    if (out[i]! > max) max = out[i]!;
  }
  for (let i = 0; i < out.length; i++) out[i]! /= max;
  return out;
}

function interp(x: Float32Array, p: number): number {
  const i = Math.floor(p);
  if (i < 0 || i >= x.length - 1) return 0;
  const f = p - i;
  return x[i]! * (1 - f) + x[i + 1]! * f;
}

/** Autocorrelation at a fractional lag. */
function autoAt(o: Float32Array, lag: number): number {
  let s = 0;
  const n = o.length - Math.ceil(lag) - 1;
  for (let i = 0; i < n; i++) s += o[i]! * interp(o, i + lag);
  return s / Math.max(1, n);
}

/** How well a pulse train at `bpm` (beat, two beats, half beat, bar) lines up with the attacks `o`. */
function pulseScore(o: Float32Array, rate: number, bpm: number): number {
  const lag = (rate * 60) / bpm;
  return autoAt(o, lag) + 0.5 * autoAt(o, lag * 2) + 0.25 * autoAt(o, lag / 2) + 0.25 * autoAt(o, lag * 4);
}

/**
 * The tempo: the beat period whose pulse train (beat, two beats, half beat)
 * lines up best with the attacks, weighed toward the tempos music is usually
 * in. Half and double readings are scored too.
 */
export function estimateTempo(o: Float32Array, rate: number): { bpm: number; candidates: { bpm: number; score: number }[]; confidence: number } {
  const score = (bpm: number) => pulseScore(o, rate, bpm);
  const prior = (bpm: number) => Math.exp(-0.5 * (Math.log2(bpm / 126) / 0.75) ** 2);
  let best = 120;
  let bestS = -1;
  const raw = new Map<number, number>();
  for (let bpm = 60; bpm <= 200; bpm += 0.5) {
    const s = score(bpm);
    raw.set(bpm, s);
    const w = s * prior(bpm);
    if (w > bestS) {
      bestS = w;
      best = bpm;
    }
  }
  // Fine search around the best.
  for (let bpm = best - 0.5; bpm <= best + 0.5; bpm += 0.05) {
    const w = score(bpm) * prior(bpm);
    if (w > bestS) {
      bestS = w;
      best = bpm;
    }
  }
  const near = Math.round(best);
  if (Math.abs(best - near) < 0.3) best = near;
  else best = Math.round(best * 10) / 10;
  const candidates = [best / 2, best, best * 2]
    .filter((b) => b >= 50 && b <= 220)
    .map((b) => ({ bpm: Math.round(b * 10) / 10, score: score(b) }))
    .sort((a, b) => b.score - a.score);
  const values = [...raw.values()].sort((a, b) => a - b);
  const median = values[Math.floor(values.length / 2)] ?? 0;
  const confidence = Math.max(0, Math.min(1, (score(best) - median) / Math.max(1e-9, score(best))));
  return { bpm: best, candidates, confidence };
}

/**
 * Beat times by dynamic programming (Ellis, 2007): each beat sits on an
 * attack and about a beat period after the one before, which follows a tempo
 * that drifts a little without losing the grid.
 */
export function trackBeats(o: Float32Array, rate: number, bpm: number): number[] {
  const period = (rate * 60) / bpm;
  const n = o.length;
  const score = new Float64Array(n);
  const from = new Int32Array(n).fill(-1);
  const tight = 400;
  for (let t = 0; t < n; t++) {
    let best = 0;
    let arg = -1;
    const lo = Math.max(0, Math.round(t - period * 1.5));
    const hi = Math.round(t - period * 0.66);
    for (let p = lo; p <= hi; p++) {
      const r = Math.log((t - p) / period);
      const s = score[p]! - tight * r * r;
      if (arg < 0 || s > best) {
        best = s;
        arg = p;
      }
    }
    score[t] = o[t]! + (arg >= 0 ? Math.max(0, best) : 0);
    from[t] = arg >= 0 && best > 0 ? arg : -1;
  }
  // The best ending within the last beat.
  let end = n - 1;
  for (let t = Math.max(0, Math.round(n - period)); t < n; t++) if (score[t]! > score[end]!) end = t;
  const beats: number[] = [];
  for (let t = end; t >= 0; t = from[t]!) {
    beats.push(t);
    if (from[t]! < 0) break;
  }
  beats.reverse();
  // Before the first beat found (a quiet start), keep the grid going backward.
  const first = beats[0] ?? 0;
  const before: number[] = [];
  for (let t = first - period; t >= 0; t -= period) before.unshift(t);
  return [...before, ...beats].map((t) => t / rate);
}

/** The tempo the beats keep on average (a line fitted through their times), rounded to a whole BPM when that close. */
function refineTempo(beats: number[], bpm: number): number {
  const n = beats.length;
  if (n < 8) return bpm;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += beats[i]!;
    sxx += i * i;
    sxy += i * beats[i]!;
  }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  if (!(slope > 0)) return bpm;
  const fit = 60 / slope;
  if (Math.abs(fit - bpm) > bpm * 0.04) return bpm;
  const whole = Math.round(fit);
  return Math.abs(fit - whole) < 0.35 ? whole : Math.round(fit * 10) / 10;
}

/**
 * Beats sit on the kicks and snares, not between them: the off-beat hats of
 * dance music are often the loudest attacks, so the grid is moved by half a
 * beat when the drums say it is off by that much.
 */
function alignBeats(beats: number[], f: Frames): number[] {
  if (beats.length < 8) return beats;
  const period = median(beats.slice(1).map((b, i) => b - beats[i]!));
  const levels = [hitLevel(f.fLow), 0, hitLevel(f.fMid)];
  // Snares and claps mark the beat most surely; kicks often fall between beats.
  const at = (t: number) => {
    const mid = peakNear(f.fMid, f.rate, t, 0.03, 0.03);
    const back = mid.v > levels[2]! ? noiseAt(f, mid.at) : 0;
    return 0.7 * Math.min(3, peakNear(f.fLow, f.rate, t, 0.03, 0.03).v / levels[0]!) + 3 * back;
  };
  let on = 0;
  let off = 0;
  for (const b of beats) {
    on += at(b);
    off += at(b + period / 2);
  }
  let out = beats;
  if (off > on * 1.15) {
    out = beats.map((b) => b + period / 2);
    if (out[0]! - period >= 0) out.unshift(out[0]! - period);
  }
  // Then onto the drums' own attacks: the band curves the drums are read
  // from peak a little later than the curve the beats were found on.
  const th = hitLevel(f.fHigh);
  const shifts: number[] = [];
  for (const b of out) {
    const a = Math.max(0, Math.floor((b - 0.06) * f.rate));
    const z = Math.min(f.count - 1, Math.ceil((b + 0.06) * f.rate));
    let best = 0;
    let at = -1;
    for (let i = a; i <= z; i++) {
      const v = f.fLow[i]! / levels[0]! + f.fMid[i]! / levels[2]! + f.fHigh[i]! / th;
      if (v > best) {
        best = v;
        at = i;
      }
    }
    if (best > 2) shifts.push(at / f.rate - b);
  }
  const shift = shifts.length >= 4 ? median(shifts) : 0;
  return shift ? out.map((b) => b + shift) : out;
}

// ---- Pitch: key and chords ------------------------------------------------

/** Krumhansl–Kessler key profiles. */
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlate(a: ArrayLike<number>, b: ArrayLike<number>, shift: number): number {
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < 12; i++) {
    ma += a[i]!;
    mb += b[i]!;
  }
  ma /= 12;
  mb /= 12;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < 12; i++) {
    const x = a[(i + shift) % 12]! - ma;
    const y = b[i]! - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return num / Math.sqrt(Math.max(1e-12, da * db));
}

/** The key whose profile matches `chroma` best. */
export function estimateKey(chroma: ArrayLike<number>, minorBias = false): SongAnalysis['key'] {
  const scores: { root: number; scale: 'major' | 'minor'; r: number }[] = [];
  for (let root = 0; root < 12; root++) {
    scores.push({ root, scale: 'major', r: correlate(chroma, MAJOR, root) });
    scores.push({ root, scale: 'minor', r: correlate(chroma, MINOR, root) });
  }
  scores.sort((a, b) => b.r - a.r);
  let top = scores[0]!;
  const second = scores[1]!;
  // A major key and its relative minor share every note; when they are this
  // close, the minor is the likelier reading for dance music.
  if (top.scale === 'major' && second.scale === 'minor' && second.root === (top.root + 9) % 12 && top.r - second.r < (minorBias ? 0.08 : 0)) top = second;
  return {
    root: top.root,
    scale: top.scale,
    name: `${NOTE[top.root]} ${top.scale}`,
    confidence: Math.max(0, Math.min(1, (top.r - second.r) * 4 + top.r * 0.5)),
  };
}

/**
 * A major key or its relative minor (C major or A minor: the same notes)?
 * The chord that starts the song's phrases decides: the tonic is where
 * phrases begin. Kept as it is when the pitch alone was clear.
 */
export function relativeKey(
  key: SongAnalysis['key'],
  chroma: ArrayLike<number>,
  chords: BarChord[],
  sections: Pick<SongSection, 'start' | 'bars'>[],
): SongAnalysis['key'] {
  const major = key.scale === 'major' ? key.root : (key.root + 3) % 12;
  const minor = (major + 9) % 12;
  const rMajor = correlate(chroma, MAJOR, major);
  const rMinor = correlate(chroma, MINOR, minor);
  if (Math.abs(rMajor - rMinor) > 0.15) return key;
  let votesMajor = 0;
  let votesMinor = 0;
  const starts = sections.length ? sections.flatMap((s) => Array.from({ length: Math.ceil(s.bars / 4) }, (_, k) => s.start + k * 4)) : [0];
  for (const b of starts) {
    const c = chords[b];
    if (!c || !c.name) continue;
    if (c.root === major && (c.quality === 'maj' || c.quality === 'maj7')) votesMajor++;
    if (c.root === minor && (c.quality === 'min' || c.quality === 'min7')) votesMinor++;
  }
  if (votesMajor === votesMinor) return key;
  const root = votesMinor > votesMajor ? minor : major;
  const scale = votesMinor > votesMajor ? 'minor' : 'major';
  if (root === key.root && scale === key.scale) return key;
  return { root, scale, name: `${NOTE[root]} ${scale}`, confidence: Math.min(key.confidence, 0.6) };
}

interface PitchFrames {
  rate: number;
  /** 12 values a frame. */
  chroma: Float32Array;
  /** Pitch classes of the low end only (40–220 Hz), 12 a frame. */
  bass: Float32Array;
  count: number;
}

async function pitchFrames(x: Float32Array): Promise<PitchFrames> {
  const half = ANALYSIS_RATE / 2;
  const y = resample(x, ANALYSIS_RATE, half);
  const count = Math.max(1, Math.floor(y.length / CHOP));
  const sp = new Spectrum(CN);
  const chroma = new Float32Array(count * 12);
  const bass = new Float32Array(count * 12);
  // Each bin's pitch class and how close it is to the note's center.
  const pcs = new Int8Array(sp.bins).fill(-1);
  const wts = new Float32Array(sp.bins);
  for (let k = 1; k < sp.bins; k++) {
    const hz = binHz(k, CN, half);
    if (hz < 40 || hz > 4200) continue;
    const midi = 69 + 12 * Math.log2(hz / 440);
    const near = Math.round(midi);
    const off = Math.abs(midi - near);
    pcs[k] = ((near % 12) + 12) % 12;
    wts[k] = Math.cos(Math.min(0.5, off) * Math.PI) ** 2;
  }
  const bassTop = Math.floor((220 * CN) / half);
  for (let t = 0; t < count; t++) {
    const mag = sp.read(y, t * CHOP - CN / 2);
    // Peaks only: a bin counts when it stands above its neighbors (harmonics of notes, not noise).
    for (let k = 2; k < sp.bins - 1; k++) {
      const pc = pcs[k]!;
      if (pc < 0) continue;
      const m = mag[k]!;
      if (m < mag[k - 1]! || m < mag[k + 1]!) continue;
      const v = Math.sqrt(m) * wts[k]!;
      chroma[t * 12 + pc]! += v;
      if (k <= bassTop) bass[t * 12 + pc]! += v;
    }
    if (t % 300 === 0) await pause();
  }
  return { rate: half / CHOP, chroma, bass, count };
}

const QUALITIES: { q: ChordQuality; tones: number[]; w: number[]; bias: number }[] = [
  { q: 'maj', tones: [0, 4, 7], w: [1, 0.85, 0.8], bias: 0.06 },
  { q: 'min', tones: [0, 3, 7], w: [1, 0.85, 0.8], bias: 0.06 },
  { q: '7', tones: [0, 4, 7, 10], w: [1, 0.8, 0.7, 0.6], bias: 0 },
  { q: 'maj7', tones: [0, 4, 7, 11], w: [1, 0.8, 0.7, 0.6], bias: 0 },
  { q: 'min7', tones: [0, 3, 7, 10], w: [1, 0.8, 0.7, 0.6], bias: 0 },
  { q: 'dim', tones: [0, 3, 6], w: [1, 0.85, 0.8], bias: -0.04 },
  { q: 'sus4', tones: [0, 5, 7], w: [1, 0.85, 0.8], bias: -0.04 },
];

function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < 12; i++) {
    num += a[i]! * b[i]!;
    da += a[i]! * a[i]!;
    db += b[i]! * b[i]!;
  }
  return num / Math.sqrt(Math.max(1e-12, da * db));
}

/** Pitch classes of `key`'s scale (natural minor for minor). */
function scaleOf(key: { root: number; scale: 'major' | 'minor' }): Set<number> {
  const steps = key.scale === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  return new Set(steps.map((s) => (s + key.root) % 12));
}

/** The chord a stretch of chroma sounds like (with the low end's note as a hint for the root). */
export function chordOf(chroma: ArrayLike<number>, bass: ArrayLike<number>, key: { root: number; scale: 'major' | 'minor' } | null): BarChord {
  let total = 0;
  for (let i = 0; i < 12; i++) total += chroma[i]!;
  if (total < 1e-6) return { root: 0, quality: 'maj', name: '', confidence: 0 };
  let bassTotal = 0;
  let bassTop = -1;
  for (let i = 0; i < 12; i++) {
    bassTotal += bass[i]!;
    if (bassTop < 0 || bass[i]! > bass[bassTop]!) bassTop = i;
  }
  const inKey = key ? scaleOf(key) : null;
  let best: BarChord = { root: 0, quality: 'maj', name: '', confidence: 0 };
  let bestScore = -Infinity;
  let second = -Infinity;
  const t = new Float64Array(12);
  for (let root = 0; root < 12; root++) {
    for (const { q, tones, w, bias } of QUALITIES) {
      t.fill(0);
      tones.forEach((s, i) => (t[(root + s) % 12] = w[i]!));
      let s = cosine(chroma, t) + bias;
      if (bassTotal > 1e-6 && bassTop === root) s += 0.08 * (bass[bassTop]! / bassTotal) * 2;
      if (inKey && tones.every((x) => inKey.has((root + x) % 12))) s += 0.05;
      if (s > bestScore) {
        second = bestScore;
        bestScore = s;
        best = { root, quality: q, name: chordLabel(root, q), confidence: 0 };
      } else if (s > second) second = s;
    }
  }
  best.confidence = Math.max(0, Math.min(1, bestScore - 0.4 + (bestScore - second) * 3));
  return best;
}

// ---- Drums -----------------------------------------------------------------

/** Times (seconds) of every 16th, four to a beat, from the beats. */
function sixteenths(beats: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < beats.length - 1; i++) {
    const a = beats[i]!;
    const d = (beats[i + 1]! - a) / 4;
    for (let k = 0; k < 4; k++) out.push(a + k * d);
  }
  return out;
}

function peakNear(x: Float32Array, rate: number, sec: number, before: number, after: number): { v: number; at: number } {
  const a = Math.max(0, Math.floor((sec - before) * rate));
  const b = Math.min(x.length - 1, Math.ceil((sec + after) * rate));
  let v = 0;
  let at = Math.round(sec * rate);
  for (let i = a; i <= b; i++)
    if (x[i]! > v) {
      v = x[i]!;
      at = i;
    }
  return { v, at };
}

/** A threshold for "a hit" in a flux curve: well above its usual level. */
function hitLevel(x: Float32Array): number {
  const s = Float32Array.from(x).sort();
  const p50 = s[Math.floor(s.length * 0.5)]!;
  const p97 = s[Math.floor(s.length * 0.97)]!;
  return p50 + (p97 - p50) * 0.3;
}

/**
 * How much the mids keep sounding 35–60 ms after an attack at frame `at`,
 * against just before it (0–1): high for snares and claps, low for clicks.
 */
function noiseAt(f: Frames, at: number): number {
  const before = Math.min(f.eMid[at - 6] ?? 0, f.eMid[at - 5] ?? 0) + 1e-9;
  let after = 0;
  let flat = 0;
  for (let k = 3; k <= 5; k++) {
    after += f.eMid[at + k] ?? 0;
    flat += f.flatMid[at + k] ?? 0;
  }
  after /= 3;
  flat /= 3;
  const ratio = after / before;
  // It lasts: a closed hat's noise is gone by then.
  const top = Math.max(f.eMid[at] ?? 0, f.eMid[at + 1] ?? 0) + 1e-12;
  const lasts = Math.max(0, Math.min(1, (after / top - 0.03) / 0.12));
  // In the mids, not only the highs (an open hat rings on too, up high).
  let high = 0;
  for (let k = 3; k <= 5; k++) high += f.eHigh[at + k] ?? 0;
  const mids = Math.max(0, Math.min(1, (after / (high / 3 + 1e-12) - 0.25) / 0.5));
  // Noise, not notes: a chord or a lead's stab rings on too, but in tones.
  const noisy = Math.max(0, Math.min(1, (flat - 0.15) / 0.3));
  // And then it dies away, as a drum does (a chord held on keeps its level).
  let tail = 0;
  for (let k = 12; k <= 14; k++) tail += f.eMid[at + k] ?? 0;
  const dies = Math.max(0, Math.min(1, (0.75 - tail / 3 / (after + 1e-12)) / 0.4));
  return Math.max(0, Math.min(1, Math.log2(Math.max(1, ratio)) / 2)) * noisy * lasts * mids * dies;
}

interface StepHits {
  /** Per 16th of the song: velocity per role (0 = none). */
  hits: Record<DrumRole, Float32Array>;
  /** Per pair of 16ths: where the strongest attack near its off-beat 16th landed, as a fraction of the pair (for swing; NaN when none). */
  offsets: number[];
}

/**
 * The drum hits on each 16th of `grid`. With `chances` (the drum-step
 * model's, from the drums stem) the model says which drums start where;
 * without, they are read from the band attacks.
 */
function stepHits(f: Frames, grid: number[], chances?: Float32Array): StepHits {
  const O = DRUM_STEP_OUTPUTS.length;
  const sure = (i: number, k: number) => chances![i * O + k]! > 0.5;
  const r = f.rate;
  const hits = Object.fromEntries(ROLES.map((k) => [k, new Float32Array(grid.length)])) as Record<DrumRole, Float32Array>;
  const tl = hitLevel(f.fLow);
  const tb = hitLevel(f.fBody);
  const tm = hitLevel(f.fMid);
  const th = hitLevel(f.fHigh);
  const offsets: number[] = new Array(grid.length >> 1).fill(NaN);
  const step = grid.length > 1 ? grid[1]! - grid[0]! : 0.1;
  const win = Math.min(0.035, step * 0.4);
  let lastKick = { at: -1e9, v: 0 };
  const highs: ({ v: number; at: number } | undefined)[] = new Array(grid.length);
  const vel = (v: number, t: number) => Math.max(40, Math.min(127, Math.round(60 + 40 * Math.min(1.7, v / t - 1))));
  const onsetLevel = hitLevel(f.onset) * 1.5;
  for (let i = 0; i < grid.length; i++) {
    const s = grid[i]!;
    const low = peakNear(f.fLow, r, s, win, win);
    const body = peakNear(f.fBody, r, s, win, win);
    const mid = peakNear(f.fMid, r, s, win, win);
    const high = peakNear(f.fHigh, r, s, win, win);
    // A kick: a jump in the lows, and not just the tail of the kick before
    // (a falling-pitch kick swells in the lowest band as it drops).
    const tail = low.at - lastKick.at < r * 0.16 && low.v < lastKick.v * 0.75;
    // A bass note starting is a jump in the lows too, but with nothing above
    // it; a kick hits the drum's body (150–400 Hz) at the same moment.
    const struck = body.v > tb * 1.5 && Math.abs(body.at - low.at) <= 3;
    const kickHit = chances ? sure(i, 0) : low.v > tl * 1.15 && !tail && struck;
    if (kickHit) {
      hits.kick[i] = vel(low.v, tl);
      lastKick = { at: low.at, v: low.v };
    }
    // A snare or clap: noise in the mids that lasts (a kick's click and a
    // closed hat are gone within a few milliseconds).
    const noise = noiseAt(f, mid.at);
    const midHit = chances ? sure(i, 1) : mid.v > tm * 1.1 && noise > 0.35;
    if (midHit) {
      // A clap has little body (150–400 Hz) under its noise; a snare has a
      // drum's ring. With a kick on the same step the body is the kick's.
      const bodyRatio = body.v / tb / (mid.v / tm);
      if (!hits.kick[i] && bodyRatio > 0.75) hits.snare[i] = vel(mid.v, tm);
      else hits.clap[i] = vel(mid.v, tm);
    }
    if (chances) {
      // The likelier of a closed and an open hat.
      if (sure(i, 3) && chances[i * O + 3]! >= chances[i * O + 2]!) hits.openHat[i] = Math.max(1, vel(high.v, th) - 8);
      else if (sure(i, 2)) hits.hat[i] = vel(high.v, th);
    } else if (!midHit && !(mid.v > tm * 1.1 && noise > 0.15)) highs[i] = high;
    // Swing: where the attack near an off-beat 16th lands between the attacks around it.
    if (i % 2 === 1 && i + 1 < grid.length) {
      const a0 = grid[i - 1]!;
      const b0 = grid[i + 1]!;
      const curve = peakNear(f.fHigh, r, (a0 + b0) / 2, (b0 - a0) * 0.12, (b0 - a0) * 0.12).v > th ? f.fHigh : f.onset;
      const p = peakNear(curve, r, (a0 + b0) / 2, (b0 - a0) * 0.18, (b0 - a0) * 0.3);
      const pa = peakNear(curve, r, a0, (b0 - a0) * 0.12, (b0 - a0) * 0.12);
      const pb = peakNear(curve, r, b0, (b0 - a0) * 0.12, (b0 - a0) * 0.12);
      // Measured from the attacks on either side when they are there (they carry the same delay as this one).
      const a = pa.v > p.v * 0.5 ? pa.at / r : a0;
      const b = pb.v > p.v * 0.5 ? pb.at / r : b0;
      // Only real attacks on the off-beat 16th count (most grooves have none there).
      // (A real attack: a peak of its own, not the next beat's rise at the window's edge.)
      const peak = (curve[p.at + 1] ?? 0) <= p.v && (curve[p.at - 1] ?? 0) <= p.v;
      if (peak && p.v > (curve === f.fHigh ? th : onsetLevel) && b > a) offsets[i >> 1] = (p.at / r - a) / (b - a);
    }
  }
  // Hats: a kick's attack reaches the highs too, so on a kick a hat must be
  // about as strong as the hats between the kicks.
  const alone = highs.filter((h, i) => h && !hits.kick[i] && h.v > th * 0.7).map((h) => h!.v);
  const usual = alone.length ? median(alone) : th;
  highs.forEach((h, i) => {
    if (!h || h.v <= (hits.kick[i] ? Math.max(th * 0.7, usual * 0.6) : th * 0.7)) return;
    // Open hat: the highs still ring a 16th later.
    const later = Math.min(f.eHigh.length - 1, h.at + Math.round(r * 0.1));
    const ring = f.eHigh[later]! / Math.max(1e-12, f.eHigh[h.at]!);
    if (ring > 0.08) hits.openHat[i] = Math.max(1, vel(h.v, th) - 8);
    else hits.hat[i] = vel(h.v, th);
  });
  return { hits, offsets };
}

/** The usual bar of a stretch of bars: a hit where most bars have one. */
function consensus(hits: Record<DrumRole, Float32Array>, bars: number[], stepsPerBar = 16): { steps: Record<DrumRole, StepRow>; confidence: number } {
  const steps = Object.fromEntries(ROLES.map((k) => [k, new Array(stepsPerBar).fill(0)])) as Record<DrumRole, StepRow>;
  if (!bars.length) return { steps, confidence: 0 };
  let agree = 0;
  let cells = 0;
  for (const role of ROLES) {
    for (let s = 0; s < stepsPerBar; s++) {
      let n = 0;
      let v = 0;
      for (const b of bars) {
        const h = hits[role][b * stepsPerBar + s] ?? 0;
        if (h > 0) {
          n++;
          v += h;
        }
      }
      const frac = n / bars.length;
      if (frac >= 0.5) steps[role][s] = Math.round(v / n);
      if (frac > 0) {
        cells++;
        agree += Math.abs(frac - 0.5) * 2;
      }
    }
  }
  return { steps, confidence: cells ? agree / cells : 0 };
}

// ---- Putting it together ----------------------------------------------------

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

function rmsOf(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, x.length));
}

function mean(xs: ArrayLike<number>, a = 0, b = xs.length): number {
  let s = 0;
  for (let i = a; i < b; i++) s += xs[i]!;
  return b > a ? s / (b - a) : 0;
}

/** Song sections from the bars' energy: boundaries where it changes, at 4-bar steps. */
export function findSections(barEnergy: number[], barKick: number[]): SongSection[] {
  const n = barEnergy.length;
  if (!n) return [];
  const feat = barEnergy.map((e, i) => [e, barKick[i]!]);
  const cuts = [0];
  const novelty = (i: number) => {
    if (i <= 0 || i >= n) return 0;
    const a = Math.max(0, i - 4);
    const b = Math.min(n, i + 4);
    let d = 0;
    for (let k = 0; k < 2; k++) {
      const before = mean(
        feat.slice(a, i).map((f) => f[k]!),
        0,
        i - a,
      );
      const after = mean(
        feat.slice(i, b).map((f) => f[k]!),
        0,
        b - i,
      );
      d += Math.abs(after - before) * (k === 0 ? 1 : 0.6);
    }
    return d;
  };
  // Boundaries where the energy or the drums change most, at least four bars apart.
  const scored = Array.from({ length: n }, (_, i) => ({ i, v: i >= 2 && i <= n - 2 ? novelty(i) : 0 }))
    .filter(({ i, v }) => v > 0.16 && v >= novelty(i - 1) && v >= novelty(i + 1))
    .sort((a, b) => b.v - a.v);
  for (const { i } of scored) if (cuts.every((c) => Math.abs(c - i) >= 4) && n - i >= 2) cuts.push(i);
  cuts.sort((a, b) => a - b);
  cuts.push(n);
  const max = Math.max(1e-9, ...barEnergy);
  const raw = cuts.slice(0, -1).map((start, i) => {
    const end = cuts[i + 1]!;
    return {
      start,
      bars: end - start,
      energy: mean(barEnergy, start, end) / max,
      drums: mean(barKick, start, end) > 0.4,
    };
  });
  const loud = Math.max(...raw.map((s) => s.energy));
  return raw.map((s, i): SongSection => {
    let kind: SectionKind = 'verse';
    const next = raw[i + 1];
    if (i === 0 && raw.length > 1 && (!s.drums || s.energy < loud * 0.8)) kind = 'intro';
    else if (i === raw.length - 1 && raw.length > 1 && (!s.drums || s.energy < loud * 0.8)) kind = 'outro';
    else if (s.energy >= loud * 0.88 && s.drums) kind = 'drop';
    else if (next && next.energy >= loud * 0.88 && next.drums && next.energy > s.energy + 0.08) kind = 'build';
    else if (!s.drums || s.energy < loud * 0.6) kind = 'breakdown';
    return { kind, ...s };
  });
}

/**
 * Everything about a song (mono, at ANALYSIS_RATE). Reports progress as it
 * goes; a four-minute song takes a few seconds.
 */
/** The song's drums and bass apart (from the stem splitter), mono at ANALYSIS_RATE, to read each groove from. */
export interface SongStems {
  drums?: Float32Array;
  bass?: Float32Array;
  /** For the meter's trainer (producer/tools/brain/drums): what each tempo reading's inputs were. */
  look?: (reads: { bpm: number; x: number[]; grid: number[]; phase: number[][] }[]) => void;
  /** For the chord model's trainer (producer/tools/brain/chords): what each beat's inputs were. */
  lookChords?: (read: { x: Float32Array; beats: number[]; place: number[]; profile: number[] }) => void;
}

export async function analyzeSong(x: Float32Array, progress: Progress = () => {}, stems: SongStems = {}): Promise<SongAnalysis> {
  const duration = x.length / ANALYSIS_RATE;
  progress(0, 'Listening');
  const f = await frameFeatures(x, progress, 0, 0.55);
  progress(0.55, 'Finding the beat');
  await pause();
  // The drums alone, when the song has them (a drums stem that is all but
  // silent is a song without drums: read the whole song then).
  const drumsAlone = stems.drums && rmsOf(stems.drums) > 0.05 * rmsOf(x) ? stems.drums : undefined;
  const fd = drumsAlone ? await frameFeatures(drumsAlone, () => {}, 0, 0) : f;
  const o = attacks(f.onset, f.rate);
  const tempo = estimateTempo(o, f.rate);
  // The beats are found on the whole song, then lined up with the drums
  // alone (cleaner attacks: the kicks and snares say where the beat is).
  let beatTimes = alignBeats(trackBeats(o, f.rate, tempo.bpm), fd);
  progress(0.6, 'Finding the key and chords');
  await pause();
  const p = await pitchFrames(x);
  const chromaAt = (a: number, b: number) => {
    const out = new Float64Array(12);
    const bassOut = new Float64Array(12);
    const fa = Math.max(0, Math.floor(a * p.rate));
    const fb = Math.min(p.count, Math.max(fa + 1, Math.ceil(b * p.rate)));
    for (let t = fa; t < fb; t++)
      for (let k = 0; k < 12; k++) {
        out[k]! += p.chroma[t * 12 + k]!;
        bassOut[k]! += p.bass[t * 12 + k]!;
      }
    return { chroma: out, bass: bassOut };
  };

  // With the drums alone, the meter: which of the tempo, its half, double,
  // two thirds and three halves the beat is, and the 16th the bars start on
  // (meter.ts), from what the drum-step model hears on the 16ths of each.
  const levels = drumsAlone && DRUM_STEP_WEIGHTS.layers.length ? bandLevels(fd.eBands, fd.count) : undefined;
  const chancesOf = (grid: number[]) => stepChances(stepFeatures(levels!, fd.flatMid, fd.count, fd.rate, grid), grid.length);
  let phase = -1;
  let gridChances: { grid: number[]; chances: Float32Array } | undefined;
  if (levels && (hasMeter() || stems.look)) {
    const bpms = [tempo.bpm, tempo.bpm / 2, tempo.bpm * 2, (tempo.bpm * 2) / 3, (tempo.bpm * 3) / 2].filter((b) => b >= 55 && b <= 210);
    const fits = bpms.map((b) => pulseScore(o, f.rate, b));
    const topFit = Math.max(1e-9, ...fits);
    const reads = bpms.map((bpm, i) => {
      const beats = i === 0 ? beatTimes : alignBeats(trackBeats(o, f.rate, bpm), fd);
      const grid = sixteenths(beats);
      const chances = chancesOf(grid);
      return { bpm, beats, grid, chances, x: tempoFeatures(chances, grid.length, bpm, fits[i]! / topFit) };
    });
    const pick = hasMeter() ? reads.reduce((best, r, i) => (tempoScore(r.x) > tempoScore(reads[best]!.x) ? i : best), 0) : 0;
    // How much the chords change at each 16th: the two beats after it
    // against the two before, from pitch frames that lie wholly on their
    // side (a frame hears 0.19 s either side of its middle).
    const span = CN / 2 / (ANALYSIS_RATE / 2);
    const wholly = (a: number, b: number) => {
      const fa = Math.max(0, Math.ceil((a + span) * p.rate));
      const fb = Math.min(p.count - 1, Math.max(fa, Math.floor((b - span) * p.rate)));
      const out = new Float64Array(12);
      for (let t = fa; t <= fb; t++) for (let k = 0; k < 12; k++) out[k]! += p.chroma[t * 12 + k] ?? 0;
      return out;
    };
    const changes = (grid: number[], bpm: number) => {
      const beats = 120 / bpm;
      return Float64Array.from(grid, (t) => 1 - cosine(wholly(t - beats, t), wholly(t, t + beats)));
    };
    if (stems.look)
      stems.look(reads.map((r) => ({ bpm: r.bpm, x: r.x, grid: r.grid, phase: phaseFeatures(r.chances, r.grid.length, changes(r.grid, r.bpm)) })));
    if (hasMeter()) {
      const r = reads[pick]!;
      tempo.bpm = r.bpm;
      beatTimes = r.beats;
      phase = bestPhase(phaseFeatures(r.chances, r.grid.length, changes(r.grid, r.bpm)));
      const sub = phase % 4;
      if (sub) {
        // The beats were a 16th or two off: move them onto the bars' 16ths.
        const n = beatTimes.length;
        beatTimes = beatTimes.map((b, i) => b + ((i + 1 < n ? beatTimes[i + 1]! - b : b - beatTimes[i - 1]!) * sub) / 4);
      } else gridChances = { grid: r.grid, chances: r.chances };
      phase = (phase - sub) / 4;
      tempo.candidates = [tempo.bpm / 2, tempo.bpm, tempo.bpm * 2]
        .filter((b) => b >= 50 && b <= 220)
        .map((b) => ({ bpm: Math.round(b * 10) / 10, score: pulseScore(o, f.rate, b) }))
        .sort((a, b) => b.score - a.score);
    }
  }
  tempo.bpm = refineTempo(beatTimes, tempo.bpm);

  // The first beat of each bar: the meter's, or else, of the four ways to
  // group the beats, the one whose bar lines carry the most chord changes
  // and kicks.
  if (phase < 0) {
    const beatChroma = beatTimes.map((t, i) => chromaAt(t, beatTimes[i + 1] ?? t + 60 / tempo.bpm).chroma);
    const lowAt = (t: number) => peakNear(f.fLow, f.rate, t, 0.03, 0.03).v;
    const phaseScore = [0, 0, 0, 0];
    for (let i = 1; i < beatTimes.length; i++) {
      const change = 1 - cosine(beatChroma[i - 1]!, beatChroma[i]!);
      phaseScore[i % 4]! += change * 2 + lowAt(beatTimes[i]!) * 0.2;
    }
    phase = phaseScore.indexOf(Math.max(...phaseScore));
  }
  const barStarts: number[] = [];
  for (let i = phase; i + 4 <= beatTimes.length; i += 4) barStarts.push(i);

  // Key from the whole song's pitch, then a chord a bar.
  const total = new Float64Array(12);
  for (let t = 0; t < p.count; t++) for (let k = 0; k < 12; k++) total[k]! += p.chroma[t * 12 + k]! + 0.5 * p.bass[t * 12 + k]!;
  let key = estimateKey(total, true);
  const barTime = (b: number) => beatTimes[barStarts[b]!]!;
  const barEnd = (b: number) => beatTimes[barStarts[b]! + 4] ?? barTime(b) + (4 * 60) / tempo.bpm;
  let chords = barStarts.map((_, b) => {
    const c = chromaAt(barTime(b), barEnd(b));
    return chordOf(c.chroma, c.bass, key);
  });
  // Lumora's chord model (chords.ts): a chord on every beat, from the music
  // without the drums and bass, and the bass's own notes; the key from them.
  let keyRead = false;
  // The key and the chord on each beat are chosen once the song's sections are found (below): where its phrases start helps tell the key from its relative major or minor.
  let readChords: ((sectionBars: number[]) => void) | null = null;
  if (CHORD_WEIGHTS.layers.length || stems.lookChords) {
    const { drums: sd, bass: sb } = stems;
    const music = sd && sb ? Float32Array.from(x, (v, i) => v - (sd[i] ?? 0) - (sb[i] ?? 0)) : x;
    const cf = await chordFrames(music, sb ?? x, ANALYSIS_RATE, pause);
    const B = beatTimes.length;
    const cx = chordBeatFeatures(cf, beatTimes);
    const place = beatTimes.map((_, i) => (((i - phase) % 4) + 4) % 4);
    // How well the song's pitch fits each key's profile (major keys, then minor).
    const pitch = new Float64Array(12);
    for (let t = 0; t < cf.count; t++) for (let k = 0; k < 12; k++) pitch[k]! += cf.music[t * 12 + k]! + 0.5 * cf.bass[t * 12 + k]!;
    const profile = [MAJOR, MINOR].flatMap((pr) => Array.from({ length: 12 }, (_, r) => correlate(pitch, pr, r)));
    stems.lookChords?.({ x: cx, beats: beatTimes, place, profile });
    if (CHORD_WEIGHTS.layers.length && B && barStarts.length) {
      const lp = chordChances(cx, B);
      const fit = (r: number, scale: 'major' | 'minor') => profile[(scale === 'major' ? 0 : 12) + r]!;
      readChords = (sectionBars) => {
        const starts = barStarts.filter((_, b) => b % 4 === 0);
        let path = chordPath(lp, B, place, null);
        const grid = phraseGrid(barStarts, sectionBars);
        let k = keyOfChords(path, starts, fit, grid);
        path = chordPath(lp, B, place, k);
        k = keyOfChords(path, starts, fit, grid);
        key = { root: k.root, scale: k.scale, name: `${NOTE[k.root]} ${k.scale}`, confidence: Math.max(0, Math.min(1, (k.score - k.second) * 2)) };
        keyRead = true;
        const S = 12 * CHORD_KINDS.length;
        const audible = (i: number) => cx[i * CHORD_BEAT_FEATURES + 24]! > -4.5;
        const named = (i: number): BarChord => {
          const c = path[i]!;
          const root = Math.floor(c / CHORD_KINDS.length);
          const quality = CHORD_KINDS[c % CHORD_KINDS.length]!;
          return { root, quality, name: chordLabel(root, quality), confidence: Math.exp(lp[i * S + c]!) };
        };
        chords = barStarts.map((first) => {
          const four = [0, 1, 2, 3].map((j) => Math.min(B - 1, first + j));
          if (!four.some(audible)) return { root: 0, quality: 'maj', name: '', confidence: 0 };
          const head = named(four[0]!);
          const changes = four
            .slice(1)
            .map((i, j) => ({ beat: j + 1, ...named(i) }))
            .filter((c, j, all) => c.name !== (j ? all[j - 1]!.name : head.name));
          const conf = four.reduce((sum, i) => sum + named(i).confidence, 0) / 4;
          return {
            ...head,
            confidence: Math.max(0.06, conf),
            ...(changes.length ? { changes: changes.map(({ beat, root, quality, name }) => ({ beat, root, quality, name })) } : {}),
          };
        });
      };
    }
  }
  progress(0.8, 'Reading the drums');
  await pause();

  // Energy.
  const rmsDb = (a: number, b: number) => {
    const fa = Math.max(0, Math.floor(a * f.rate));
    const fb = Math.min(f.count, Math.max(fa + 1, Math.ceil(b * f.rate)));
    let s = 0;
    for (let t = fa; t < fb; t++) s += f.rms[t]! * f.rms[t]!;
    return 10 * Math.log10(s / (fb - fa) + 1e-10);
  };
  const toUnit = (db: number[]) => {
    const top = Math.max(...db);
    return db.map((d) => Math.max(0, Math.min(1, 1 + (d - top) / 30)));
  };
  const barEnergy = toUnit(barStarts.map((_, b) => rmsDb(barTime(b), barEnd(b))));
  const halfSeconds = Math.max(1, Math.ceil(duration * 2));
  const energyCurve = toUnit(Array.from({ length: halfSeconds }, (_, i) => rmsDb(i / 2, (i + 1) / 2)));

  // Drums on the 16th grid, bar by bar.
  const firstBeat = barStarts[0] ?? 0;
  let grid = sixteenths(beatTimes.slice(firstBeat));
  // The drum hits from the drums alone when they are there (nothing else
  // attacks in them): Lumora's drum-step model says which drums start on each step.
  let chances = !levels
    ? undefined
    : gridChances && gridChances.grid[firstBeat * 4] === grid[0]
      ? gridChances.chances.slice(firstBeat * 4 * DRUM_STEP_OUTPUTS.length, (firstBeat * 4 + grid.length) * DRUM_STEP_OUTPUTS.length)
      : chancesOf(grid);
  let { hits, offsets } = stepHits(fd, grid, chances);
  // Swung 16ths: read the steps again where the off-beat 16ths really land.
  const swung = swingOf(offsets);
  if (levels && swung > 0.5) {
    const straight = grid;
    grid = straight.map((t, i) => (i % 2 === 1 && i + 1 < straight.length ? straight[i - 1]! + (straight[i + 1]! - straight[i - 1]!) * swung : t));
    chances = chancesOf(grid);
    hits = stepHits(fd, grid, chances).hits;
  }
  const barKick = barStarts.map((_, b) => {
    let n = 0;
    for (let s = 0; s < 16; s++) if (hits.kick[b * 16 + s]! > 0) n++;
    return Math.min(1, n / 3);
  });
  const sections = findSections(barEnergy, barKick);
  readChords?.(sections.map((x) => x.start));
  if (!keyRead) key = relativeKey(key, total, chords, sections);
  const barsOf = (s: SongSection) => Array.from({ length: s.bars }, (_, i) => s.start + i).filter((b) => (b + 1) * 16 <= grid.length);
  const sectionDrums = sections.map((s) => groove(hits, barsOf(s), offsets, swung));
  // The groove of the song: the loudest section with drums (the drop).
  const withDrums = sections.map((s, i) => ({ s, i })).filter(({ s }) => s.drums);
  const main = (withDrums.length ? withDrums : sections.map((s, i) => ({ s, i }))).reduce((a, b) => (b.s.energy > a.s.energy ? b : a), {
    s: sections[0]!,
    i: 0,
  });
  const drums = sectionDrums[main.i] ?? groove(hits, [], offsets, swung);

  progress(0.9, 'Reading the bass');
  await pause();
  const mainBars = main.s ? barsOf(main.s) : [];
  const bassAlone = stems.bass && rmsOf(stems.bass) > 0.05 * rmsOf(x) ? stems.bass : undefined;
  const fb = bassAlone ? await frameFeatures(bassAlone, () => {}, 0, 0) : f;
  // With the bass alone, Lumora's bass-step model says where its notes start.
  const bassChances =
    bassAlone && BASS_STEP_WEIGHTS.layers.length ? bassStepChances(bassStepFeatures(fb.lowBins, fb.count, fb.rate, grid, chances), grid.length) : undefined;
  const bass = bassGroove(fb, p, grid, mainBars, chords, drums, bassChances);
  const character = characterOf(f, grid, mainBars, drums);
  progress(1, 'Done');
  // The key and chords written the way the key is ("G# minor" with "E" and "F#", "F minor" with "Db").
  const names = keyNames(key);
  const spell = <C extends { root: number; quality: ChordQuality; name: string }>(c: C): C =>
    c.name ? { ...c, name: chordLabel(c.root, c.quality, names) } : c;
  return {
    duration,
    bpm: tempo.bpm,
    tempoCandidates: tempo.candidates,
    tempoConfidence: tempo.confidence,
    beats: beatTimes,
    barStarts,
    key: { ...key, name: `${names[key.root]} ${key.scale}` },
    chords: chords.map((c) => (c.changes ? { ...spell(c), changes: c.changes.map(spell) } : spell(c))),
    barEnergy,
    energyCurve,
    sections,
    drums,
    sectionDrums,
    bass,
    character,
  };
}

function groove(hits: Record<DrumRole, Float32Array>, bars: number[], offsets: number[], songSwing = 0.5): DrumGroove {
  const c = consensus(hits, bars);
  // Swing from the off-beat 16ths of these bars (straight when they don't say).
  return {
    steps: c.steps,
    swing: swingOf(
      bars.flatMap((b) => offsets.slice(b * 8, b * 8 + 8)),
      songSwing,
    ),
    confidence: c.confidence,
  };
}

/** The swing that off-beat 16th offsets (stepHits) say: straight (0.5) unless most land clearly late. */
function swingOf(offsets: number[], few = 0.5): number {
  const mine = offsets.filter((x) => !Number.isNaN(x));
  const near = mine.filter((x) => x > 0.35 && x < 0.8);
  // Too few off-beat hits to say: `few` (the whole song's swing for a section).
  if (near.length < 8) return few;
  const m = median(near);
  return near.length >= mine.length / 2 && m > 0.56 ? Math.min(0.7, Math.round(m * 100) / 100) : 0.5;
}

function bassGroove(f: Frames, p: PitchFrames, grid: number[], bars: number[], chords: BarChord[], drums: DrumGroove, chances?: Float32Array): BassGroove {
  const steps = new Array(16).fill(0);
  const interval = new Array(16).fill(0);
  if (!bars.length) return fallbackBass(drums);
  // Per 16th: how loud the low end is, and whether it rises (a new note).
  const at = (i: number) => {
    const t = grid[i] ?? 0;
    const a = Math.floor(t * f.rate);
    const b = Math.min(f.count - 1, a + Math.max(1, Math.floor(f.rate * 0.05)));
    let e = 0;
    for (let k = a; k <= b; k++) e += f.eBass[k] ?? 0;
    return e / (b - a + 1);
  };
  const on = new Array(16).fill(0);
  const sounding = new Array(16).fill(0);
  const fifth = new Array(16).fill(0);
  for (const bar of bars) {
    const level = Array.from({ length: 16 }, (_, s) => at(bar * 16 + s));
    const top = Math.max(1e-12, ...level);
    for (let s = 0; s < 16; s++) {
      const v = level[s]! / top;
      const prev = s ? level[s - 1]! / top : 0;
      if (v > 0.25) sounding[s]++;
      if (chances ? chances[bar * 16 + s]! > 0.5 : v > 0.35 && (v > prev * 1.5 || prev < 0.25)) on[s]++;
      // Which note the low end plays here: the root or the fifth of the bar's chord.
      const chord = chords[bar];
      if (chord && chord.name) {
        const t = grid[bar * 16 + s] ?? 0;
        const fr = Math.min(p.count - 1, Math.floor(t * p.rate));
        const root = p.bass[fr * 12 + chord.root] ?? 0;
        const five = p.bass[fr * 12 + ((chord.root + 7) % 12)] ?? 0;
        if (five > root * 1.3) fifth[s]++;
      }
    }
  }
  const n = bars.length;
  for (let s = 0; s < 16; s++) {
    if (on[s]! / n >= 0.45) steps[s] = 1;
    else if (sounding[s]! / n >= 0.5 && s > 0 && steps[s - 1]) steps[s] = 2;
    if (steps[s] === 1 && fifth[s]! / n >= 0.5) interval[s] = 7;
  }
  if (!steps.some((x) => x === 1)) return fallbackBass(drums);
  return { steps, interval };
}

/** No clear bass line: one that follows the kick, held to the next. */
function fallbackBass(drums: DrumGroove): BassGroove {
  const steps = new Array(16).fill(0);
  const kicks = drums.steps.kick.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  const starts = kicks.length ? kicks : [0, 4, 8, 12];
  for (let i = 0; i < 16; i++) steps[i] = starts.includes(i) ? 1 : i > 0 && steps[i - 1] ? 2 : 0;
  return { steps, interval: new Array(16).fill(0) };
}

function characterOf(f: Frames, grid: number[], bars: number[], drums: DrumGroove): SongCharacter {
  const r = f.rate;
  // The kick: how long its low end rings after the hit.
  const kickSteps = drums.steps.kick.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  const rings: number[] = [];
  const subs: number[] = [];
  for (const b of bars.slice(0, 16)) {
    for (const s of kickSteps) {
      const t = grid[b * 16 + s];
      if (t === undefined) continue;
      const a = Math.round(t * r);
      const peak = Math.max(f.eLow[a] ?? 0, f.eLow[a + 1] ?? 0, f.eLow[a + 2] ?? 0);
      // 80 ms on: an 808 still rings at full strength, a punchy kick has mostly gone.
      const later = f.eLow[a + Math.round(r * 0.08)] ?? 0;
      if (peak > 0) rings.push(later / peak);
    }
    // Low end: the sub (30–120 Hz) against the whole bass band (40–250 Hz).
    const t0 = grid[b * 16];
    const t1 = grid[b * 16 + 15];
    if (t0 !== undefined && t1 !== undefined) {
      const a = Math.round(t0 * r);
      const z = Math.round(t1 * r);
      let lo = 0;
      let all = 0;
      for (let k = a; k < z; k++) {
        lo += f.eLow[k] ?? 0;
        all += f.eBass[k] ?? 0;
      }
      if (all > 0) subs.push(lo / all);
    }
  }
  // Above the bass: brightness (the share of 1–11 kHz against 150 Hz up), and how fast the mids fall between hits.
  let cen = 0;
  let cn = 0;
  const decays: number[] = [];
  let midFlux = 0;
  let midE = 0;
  for (const b of bars) {
    const t0 = grid[b * 16];
    const t1 = grid[Math.min(grid.length - 1, b * 16 + 15)];
    if (t0 === undefined || t1 === undefined) continue;
    const a = Math.round(t0 * r);
    const z = Math.round(t1 * r);
    for (let k = a; k < z; k++) {
      cen += (f.eMid[k] ?? 0) + (f.eHigh[k] ?? 0);
      cn += (f.eBody[k] ?? 0) + (f.eMid[k] ?? 0) + (f.eHigh[k] ?? 0);
      midFlux += f.fMid[k] ?? 0;
      midE += Math.sqrt(f.eMid[k] ?? 0);
    }
    for (let s = 0; s < 16; s += 2) {
      const t = grid[b * 16 + s];
      if (t === undefined) continue;
      const k = Math.round(t * r);
      const p0 = f.eMid[k] ?? 0;
      const p1 = f.eMid[k + Math.round(r * 0.09)] ?? 0;
      if (p0 > 0) decays.push(p1 / p0);
    }
  }
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const ring = median(rings);
  const sub = median(subs);
  const decay = median(decays);
  return {
    kickBoom: clamp((ring - 0.35) / 0.4),
    subBass: clamp((sub - 0.35) / 0.5),
    brightness: clamp(((cn ? cen / cn : 0) - 0.05) / 0.4),
    plucky: clamp((0.9 - decay) / 0.6),
    density: clamp(midE > 0 ? 1 - (midFlux / midE) * 6 : 0),
  };
}

/** The inner steps, for tests and for reading an audio clip's tempo (audio/stretch/tempo.ts). */
export const internals = { frameFeatures, sixteenths, noiseAt, hitLevel, peakNear, attacks, alignBeats, refineTempo, stepHits };
