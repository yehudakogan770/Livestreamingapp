// Audio to notes, Chords: a piano, pad or guitar part read as a chord on
// every beat. It is the song reader's own chord model (brain/sounds/chords.ts,
// trained on the app's sounds): pitch frames, the 50 numbers of each beat,
// the network's chances of the 96 chords, then the Viterbi over the beats
// (a change costs more inside a bar than on a bar line; with the song's key,
// a chord outside it costs a little more). Beats where nothing sounds are
// left out. The voicing itself is written by app/toNotes.ts.

import { CHORD_BEAT_FEATURES, CHORD_KINDS, chordBeatFeatures, chordChances, chordFrames, chordPath, type ChordKind } from '../sounds/chords';
import { CHORD_TONES } from './chordTones';
import { estimateKey } from '../sounds/songAnalysis';

export interface FoundChord {
  /** Seconds from the start of the audio read. */
  start: number;
  end: number;
  /** 0 = C … 11 = B. */
  root: number;
  kind: ChordKind;
  /** The bass note heard under it (pitch class), when it is not the root. */
  bass?: number;
  /** How sure (0–1): the chord's chance, averaged over its beats. */
  confidence: number;
}

/**
 * The chords of `mono` (at `rate`) on `beats` (seconds of the audio; the
 * last one ends the last beat), with `place` each beat's place in its bar
 * (0 the bar's first beat). `key`: the song's key, or null.
 */
export async function chordsOf(
  mono: Float32Array,
  rate: number,
  beats: readonly number[],
  place: readonly number[],
  key: { root: number; scale: 'major' | 'minor' } | null,
): Promise<FoundChord[]> {
  const B = beats.length - 1;
  if (B < 1) return [];
  const cf = await chordFrames(mono, mono, rate);
  const all = chordBeatFeatures(cf, [...beats]);
  const x = all.subarray(0, B * CHORD_BEAT_FEATURES);
  const lp = chordChances(x, B);
  // Without the song's key: the key the clip's notes fit best.
  let k = key;
  if (!k) {
    const pcs = new Float64Array(12);
    for (let t = 0; t < cf.count; t++) for (let q = 0; q < 12; q++) pcs[q]! += cf.music[t * 12 + q]!;
    const e = estimateKey(pcs, true);
    k = { root: e.root, scale: e.scale };
  }
  const path = chordPath(lp, B, place.slice(0, B), k);
  const K = CHORD_KINDS.length;
  const S = 12 * K;
  // A beat is heard when the music's level is not far under its loud beats (as the song reader hears it).
  const audible = (i: number) => x[i * CHORD_BEAT_FEATURES + 24]! > -4.5;
  const out: FoundChord[] = [];
  let i = 0;
  while (i < B) {
    if (!audible(i)) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < B && path[j + 1] === path[i] && audible(j + 1)) j++;
    const c = path[i]!;
    const root = Math.floor(c / K);
    let conf = 0;
    const bassShare = new Float64Array(12);
    for (let k = i; k <= j; k++) {
      conf += Math.exp(lp[k * S + c]!);
      for (let q = 0; q < 12; q++) bassShare[q]! += x[k * CHORD_BEAT_FEATURES + 12 + q]!;
    }
    let low = root;
    for (let q = 0; q < 12; q++) if (bassShare[q]! > bassShare[low]! * 1.6) low = q;
    const kind = CHORD_KINDS[c % K]!;
    const tones = CHORD_TONES[kind].map((t) => (t + root) % 12);
    out.push({
      start: beats[i]!,
      end: beats[j + 1]!,
      root,
      kind,
      ...(low !== root && tones.includes(low) ? { bass: low } : {}),
      confidence: conf / (j - i + 1),
    });
    i = j + 1;
  }
  return out;
}
