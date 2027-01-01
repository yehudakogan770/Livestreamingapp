// Capture audio: what the recorder kept (play/retro.ts) cut down to the part
// that was played (the silence before and after left out), and, when the
// transport was playing, widened to whole bars so the clip drops onto the
// grid in time.

import type { BarGrid } from '../play/transport';

/** Below this (dBFS) counts as silence when trimming. */
export const SILENCE_DB = -54;

/** The frames [from, to) where anything louder than silence was heard (null: nothing was). */
export function playedRange(left: Float32Array, right: Float32Array, rate: number, thresholdDb = SILENCE_DB): { from: number; to: number } | null {
  const th = 10 ** (thresholdDb / 20);
  const n = Math.min(left.length, right.length);
  const loud = (i: number) => Math.abs(left[i]!) > th || Math.abs(right[i]!) > th;
  let first = -1;
  for (let i = 0; i < n; i++)
    if (loud(i)) {
      first = i;
      break;
    }
  if (first < 0) return null;
  let last = first;
  for (let i = n - 1; i > first; i--)
    if (loud(i)) {
      last = i;
      break;
    }
  // A little before the first sound (no clipped start) and after the last (the tail dies out).
  const from = Math.max(0, first - Math.round(rate * 0.005));
  const to = Math.min(n, last + 1 + Math.round(rate * 0.05));
  return { from, to };
}

/** The sound to keep: frames [from, to) of what was kept (either end may reach past it: silence is added there). */
export interface RetroCut {
  from: number;
  to: number;
  /** Lined up with the bars: the first bar's number (song bars from 0 in song mode, else bars since Play), and how many bars. */
  bar: number | null;
  bars: number;
  /** Song mode: the bar is a song bar (the clip goes there). */
  song: boolean;
}

/**
 * Where to cut the kept sound (`frames` long, its last frame just before
 * audio-clock `end`; the last `contiguous` frames with no silence left out).
 * With a bar grid that covers the played part, the cut starts on the bar
 * line at or before the first sound and ends on the bar line after the last.
 */
export function cutToBars(
  range: { from: number; to: number },
  snap: { frames: number; rate: number; end: number; contiguous: number },
  grid: BarGrid | null,
): RetroCut {
  const plain: RetroCut = { ...range, bar: null, bars: 0, song: false };
  if (!grid) return plain;
  const { frames, rate, end, contiguous } = snap;
  // Only within the stretch the clock holds for (nothing left out, inside the playing).
  if (range.from < frames - contiguous) return plain;
  const t0 = end - (frames - range.from) / rate;
  const t1 = end - (frames - range.to) / rate;
  if (t0 < grid.from - 0.05 || t0 > grid.to) return plain;
  const bt = grid.barTicks;
  const startBar = Math.floor(grid.tickAt(t0) / bt + 1e-6);
  const endBar = Math.max(startBar + 1, Math.ceil(grid.tickAt(t1) / bt - 1e-3));
  const from = range.from - Math.round((t0 - grid.timeAt(startBar * bt)) * rate);
  const to = range.to + Math.round((grid.timeAt(endBar * bt) - t1) * rate);
  return { from, to, bar: startBar, bars: endBar - startBar, song: grid.song };
}

/** Frames [from, to) of the two channels (silence where it reaches past them). */
export function cutChannels(left: Float32Array, right: Float32Array, from: number, to: number): [Float32Array, Float32Array] {
  const n = Math.max(0, to - from);
  const out: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)];
  [left, right].forEach((src, c) => {
    const a = Math.max(0, from);
    const b = Math.min(src.length, to);
    if (b > a) out[c]!.set(src.subarray(a, b), a - from);
  });
  return out;
}
