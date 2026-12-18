// The Sampler's "Fit to bars": the kept part of a sample stretched (its
// pitch kept, audio/stretch) to exactly N bars at the song's tempo, so a
// loop or a vocal phrase recorded at any tempo plays in time. The result is
// a new recording of just that part; the fades, loop and slice markers are
// moved with the audio.

import type { SamplerDoc } from '../../formats/sounds/samplerDoc';
import type { WarpMode } from '../../model';
import { stretchInWorker, type StretchOptions } from '../stretch/jobs';
import { clipFrames, makeClip, type Clip } from './clip';

/** Bar counts offered. */
export const FIT_BARS = [0.25, 0.5, 1, 2, 4, 8, 16] as const;

/** Seconds `bars` bars last at `bpm` with `beats` beats a bar. */
export function barsSeconds(bars: number, bpm: number, beats = 4): number {
  return (bars * beats * 60) / Math.max(1, bpm);
}

/** The bar count (of FIT_BARS) nearest to `seconds` at `bpm`: what the sample most likely is. */
export function nearestBars(seconds: number, bpm: number, beats = 4): number {
  let best: number = FIT_BARS[0];
  for (const b of FIT_BARS)
    if (Math.abs(Math.log2(barsSeconds(b, bpm, beats) / seconds)) < Math.abs(Math.log2(barsSeconds(best, bpm, beats) / seconds))) best = b;
  return best;
}

/** The doc for the stretched part: the kept part is all of the new recording, positions scaled by `ratio`. */
export function fittedDoc(doc: SamplerDoc, frames: number, ratio: number): SamplerDoc {
  const { start, end } = doc.edit;
  const at = (f: number) => Math.max(0, Math.min(frames, Math.round((f - start) * ratio)));
  const fadeIn = Math.min(frames, Math.round(doc.edit.fadeIn * ratio));
  const fadeOut = Math.min(frames - fadeIn, Math.round(doc.edit.fadeOut * ratio));
  const markers = doc.markers.filter((m) => m > start && m < end).map(at);
  const loopStart = at(doc.loopStart);
  const loopEnd = Math.max(loopStart + 1, Math.min(frames, at(doc.loopEnd)));
  return {
    ...doc,
    edit: { ...doc.edit, start: 0, end: frames, fadeIn, fadeOut },
    loopStart: Math.min(loopStart, frames - 1),
    loopEnd,
    crossfade: Math.min(Math.round(doc.crossfade * ratio), Math.max(0, loopEnd - loopStart)),
    markers: [...new Set(markers)].filter((m) => m > 0 && m < frames),
  };
}

/** The kept part of `src` stretched to `bars` bars at `bpm` (its pitch kept). */
export async function fitToBars(
  src: Clip,
  doc: SamplerDoc,
  bars: number,
  bpm: number,
  mode: WarpMode,
  beats = 4,
  opts: StretchOptions = {},
): Promise<{ src: Clip; doc: SamplerDoc }> {
  const start = Math.max(0, Math.min(clipFrames(src), doc.edit.start));
  const end = Math.max(start + 1, Math.min(clipFrames(src), doc.edit.end));
  const kept = (end - start) / src.rate;
  const length = barsSeconds(bars, bpm, beats);
  const channels = src.channels.map((c) => c.subarray(start, end));
  const out = await stretchInWorker(
    {
      channels,
      rate: src.rate,
      points: [
        { out: 0, src: 0 },
        { out: length, src: kept },
      ],
      length,
      pitch: 0,
      mode,
    },
    opts,
  );
  const clip = makeClip(out, src.rate);
  return { src: clip, doc: fittedDoc(doc, clipFrames(clip), clipFrames(clip) / (end - start)) };
}
