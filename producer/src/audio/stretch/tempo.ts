// Reading an audio clip's tempo and beats for warping, with the same beat
// tracker "Make a beat from a song" uses (brain/sounds/songAnalysis.ts): the
// tempo, the first downbeat, and, when the playing drifts (a live
// recording), a warp marker on each bar so the clip follows the song's grid.
// A loop cut to whole bars gets the tempo that fits it exactly.

import { ANALYSIS_RATE, estimateTempo, internals, trackBeats } from '../../brain/sounds/songAnalysis';
import { resample } from '../../brain/sounds/fft';

export interface WarpMarkerFound {
  /** Seconds into the audio. */
  at: number;
  /** Beats from the first downbeat. */
  beat: number;
}

export interface ClipTempo {
  bpm: number;
  /** Seconds into the audio of the first downbeat. */
  downbeat: number;
  /** Warp markers: the downbeat, and one a bar where the playing drifts from a steady tempo. */
  markers: WarpMarkerFound[];
  /** 0–1: how sure the reading is. */
  confidence: number;
}

/** Shortest audio a tempo is read from (seconds). */
export const MIN_TEMPO_SECONDS = 1.2;
/** Drift (seconds) from a steady tempo that makes markers a bar. */
const DRIFT = 0.02;

/** The tempo a whole number of bars (4/4) fitting `seconds` exactly, near `bpm` (or half or double it); null when none is close. */
export function loopTempo(seconds: number, bpm: number): number | null {
  if (!(seconds > 0) || !(bpm > 0)) return null;
  const fits: number[] = [];
  for (const bars of [1, 2, 4, 8, 16, 32]) {
    const t = (bars * 4 * 60) / seconds;
    if (t >= 60 && t <= 200) fits.push(t);
  }
  const near = (want: number) => {
    let best: number | null = null;
    for (const t of fits) if (Math.abs(Math.log2(t / want)) < Math.log2(1.03) && (best === null || Math.abs(t - want) < Math.abs(best - want))) best = t;
    return best;
  };
  // Within 3% of the tempo read (or, failing that, half or double it, whichever is nearer the usual 126).
  const t =
    near(bpm) ??
    [near(bpm * 2), near(bpm / 2)].filter((x): x is number => x !== null).sort((a, b) => Math.abs(Math.log2(a / 126)) - Math.abs(Math.log2(b / 126)))[0] ??
    null;
  return t === null ? null : Math.round(t * 100) / 100;
}

/** The tempo and beats of `mono` (one channel at `rate`); null when it is too short or has no beat to read. */
export async function readClipTempo(mono: Float32Array, rate: number): Promise<ClipTempo | null> {
  const seconds = mono.length / rate;
  if (seconds < MIN_TEMPO_SECONDS) return null;
  const x = resample(mono, rate, ANALYSIS_RATE);
  const f = await internals.frameFeatures(x, () => undefined, 0, 1);
  const o = internals.attacks(f.onset, f.rate);
  let peak = 0;
  for (let i = 0; i < o.length; i++) peak = Math.max(peak, o[i]!);
  if (!(peak > 0)) return null;
  const tempo = estimateTempo(o, f.rate);
  let beats = internals.alignBeats(trackBeats(o, f.rate, tempo.bpm), f);
  let bpm = internals.refineTempo(beats, tempo.bpm);
  const loop = loopTempo(seconds, bpm);
  const period = () => 60 / bpm;
  if (loop !== null) {
    // A loop: a steady grid from its start (its first beat is where it was cut).
    bpm = loop;
    const first = beats.find((b) => b >= -0.01) ?? 0;
    const phase = first < 0.06 || Math.abs(first - period()) < 0.06 ? 0 : first % period();
    beats = [];
    for (let t = phase; t < seconds - 0.01; t += period()) beats.push(t);
  }
  if (!beats.length) return null;
  /** `t` moved onto the strongest attack within a fifth of a beat (`period` seconds); null when there is no clear one. */
  const snap = (t: number, period: number): number | null => {
    const a = Math.max(1, Math.floor((t - period * 0.2) * f.rate));
    const b = Math.min(o.length - 2, Math.ceil((t + period * 0.2) * f.rate));
    let best = -1;
    for (let i = a; i <= b; i++) if (best < 0 || o[i]! > o[best]!) best = i;
    if (best < 0 || o[best]! < 0.2) return null;
    return best / f.rate;
  };
  /** Onto where the sound near `t` starts: back from its loudest point to where it was a sixth as loud. */
  const attack = (t: number) => {
    const step = Math.max(1, Math.round(ANALYSIS_RATE * 0.002));
    const a = Math.max(0, Math.round((t - 0.04) * ANALYSIS_RATE));
    const b = Math.min(x.length, Math.round((t + 0.05) * ANALYSIS_RATE));
    const env: number[] = [];
    for (let i = a; i < b; i += step) {
      let m = 0;
      for (let j = i; j < Math.min(b, i + step); j++) m = Math.max(m, Math.abs(x[j]!));
      env.push(m);
    }
    if (env.length < 3) return t;
    let pk = 0;
    for (let i = 1; i < env.length; i++) if (env[i]! > env[pk]!) pk = i;
    let i = pk;
    while (i > 0 && env[i - 1]! > env[pk]! / 6) i--;
    return (a + i * step) / ANALYSIS_RATE;
  };
  /** A beat placed on its hit (as it is when there is no clear one). */
  const onHit = (t: number, period: number) => {
    const s = snap(t, period);
    return s === null ? t : attack(s);
  };

  // The downbeat: of the four ways to group the beats, the one with the most low end on its first beats.
  const low = (t: number) => internals.peakNear(f.eLow, f.rate, t, 0.02, 0.05).v;
  const sum = [0, 0, 0, 0];
  const count = [0, 0, 0, 0];
  beats.forEach((b, i) => {
    sum[i % 4]! += low(b);
    count[i % 4]!++;
  });
  const score = sum.map((v, i) => v / Math.max(1, count[i]!));
  let phase = score.indexOf(Math.max(...score));
  // A loop starts on its downbeat unless the low end clearly says otherwise; elsewhere the first beat is preferred when it is about as strong.
  if (score[phase % 4]! <= 1.15 * score[0]!) phase = 0;
  if (loop === null) {
    // The first bar line with a beat on it.
    while (phase >= 4) phase -= 4;
  }
  const downbeat = loop !== null ? beats[phase]! : onHit(beats[phase]!, period());
  // Steady or drifting: a line through the beats.
  const markers: WarpMarkerFound[] = [{ at: downbeat, beat: 0 }];
  if (loop === null && beats.length >= 8) {
    const p = period();
    let drift = 0;
    for (const b of beats) {
      const k = Math.round((b - downbeat) / p);
      drift = Math.max(drift, Math.abs(b - (downbeat + k * p)));
    }
    if (drift > DRIFT) {
      // A marker on each bar's first beat that has a clear hit, so the clip follows its own timing.
      markers.length = 0;
      for (let i = phase; i < beats.length; i += 4) {
        const s = snap(beats[i]!, p);
        if (s !== null) markers.push({ at: attack(s), beat: i - phase });
      }
      if (!markers.length) markers.push({ at: downbeat, beat: 0 });
      // Bars before the first one found (the tracker settles in after a bar or two): stepped back at the local tempo.
      for (let k = 0; k < 64 && markers.length > 1; k++) {
        const [m0, m1] = [markers[0]!, markers[1]!];
        const bar = ((m1.at - m0.at) / (m1.beat - m0.beat)) * 4;
        const guess = m0.at - bar;
        // Right at the start the attack curve has nothing before it to rise from: the sound itself is read there.
        const s = guess < 0.1 ? Math.max(0, guess) : snap(guess, bar / 4);
        if (s === null) break;
        const at = attack(s);
        if (at < -bar * 0.05 || m0.at - at < bar * 0.6) break;
        markers.unshift({ at: Math.max(0, at), beat: m0.beat - 4 });
      }
    }
  }
  return { bpm: Math.round(bpm * 100) / 100, downbeat, markers, confidence: tempo.confidence };
}
