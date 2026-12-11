// From the Sampler's edit to a sound kept on the device (an Instrument, as the
// sound import makes them, see formats/sounds/types.ts):
//   - a playable instrument: the edited sample on a range of keys from its
//     root key, looped (with its crossfade baked in) or not, with its
//     envelope and filter;
//   - a kit: each slice on a key of its own, as a drum kit's sounds are, with
//     the slice names as the key names.
// The original recording goes with it as one more sample (no region plays
// it), with the whole edit, so the Sampler can open the sound again.

import { DEFAULT_PROGRAM } from '../../formats/sounds/categories';
import { MAX_SLICES, type SamplerDoc } from '../../formats/sounds/samplerDoc';
import type { Instrument, Region, SampleData } from '../../formats/sounds/types';
import { DRUM_NOTE_NAMES } from '../drums';
import { bakeCrossfade, clipFrames, clipToPcm, cutPart, editGain, editLevelAt, renderEdit, type Clip } from './clip';
import { slicesOf, markersIn, type Slice } from './slice';

export const SAMPLER_SOURCE = 'Sampler';

/** The keys pads play from: C1 (MIDI 36) up, as on a pad controller. */
export const PAD_BASE = 36;

/** Drum keys in the order a beat needs them: kick, snare, hats, clap, toms, cymbals, then the rest. */
export const DRUM_ORDER = [
  36, 38, 42, 46, 39, 37, 44, 41, 43, 45, 47, 48, 50, 49, 51, 57, 52, 55, 53, 54, 56, 35, 40, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73,
  74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98,
];

export type KeyLayout = 'pads' | 'drums';

/** The key of each of `n` slices: one after another from C1 ('pads'), or the drum keys a beat needs first ('drums'). */
export function layoutKeys(n: number, layout: KeyLayout): number[] {
  const count = Math.min(n, MAX_SLICES);
  return layout === 'drums' ? DRUM_ORDER.slice(0, count) : Array.from({ length: count }, (_, i) => PAD_BASE + i);
}

/** The keys of the doc's slices: its own where it has one for the slice, else the pad layout, never twice the same key. */
export function sliceKeys(doc: Pick<SamplerDoc, 'keys'>, n: number): number[] {
  const out: number[] = [];
  const used = new Set<number>();
  for (let i = 0; i < n; i++) {
    let k = doc.keys[i];
    if (k === undefined || used.has(k)) {
      k = PAD_BASE + i;
      while (used.has(k) && k < 127) k++;
    }
    used.add(k);
    out.push(k);
  }
  return out;
}

export function sliceName(doc: Pick<SamplerDoc, 'names'>, i: number): string {
  return doc.names[i]?.trim() || `Slice ${i + 1}`;
}

/** The doc's slices (the whole kept part when there are no markers). */
export function docSlices(doc: Pick<SamplerDoc, 'markers' | 'edit'>): Slice[] {
  return slicesOf(markersIn(doc.markers, doc.edit.start, doc.edit.end), doc.edit.start, doc.edit.end);
}

/** One slice as heard: its part of the recording with the edit's gain and fades, short fades at its own ends. */
export function renderSlice(src: Clip, doc: Pick<SamplerDoc, 'edit'>, s: Slice): Clip {
  const gain = editGain(src, doc.edit);
  const part = cutPart(src, s.start, s.end);
  for (const ch of part.channels) for (let i = 0; i < ch.length; i++) ch[i]! *= editLevelAt(doc.edit, gain, s.start + i);
  return part;
}

/**
 * The instrument's sample: the kept part as heard, and its loop in frames of
 * that sample (crossfade baked in, nothing kept after the loop's end).
 */
export function renderInstrument(src: Clip, doc: SamplerDoc): { clip: Clip; loop?: [number, number] } {
  const clip = renderEdit(src, doc.edit);
  const n = clipFrames(clip);
  if (!doc.loop) return { clip };
  const a = Math.max(0, Math.min(n - 2, doc.loopStart - doc.edit.start));
  const b = Math.max(a + 2, Math.min(n, doc.loopEnd - doc.edit.start));
  if (b - a < Math.round(clip.rate * 0.005)) return { clip };
  const channels = clip.channels.map((ch) => {
    const out = ch.slice(0, b);
    bakeCrossfade(out, a, b, doc.crossfade);
    return out;
  });
  return { clip: { rate: clip.rate, channels }, loop: [a, b] };
}

/** The sound to keep for the doc (an instrument or a kit), with the original recording and the doc. */
export function buildSound(src: Clip, doc: SamplerDoc): Instrument {
  const original = clipToPcm(src);
  const kit = doc.mode === 'kit';
  const samples: SampleData[] = [];
  const regions: Region[] = [];
  let keyNames: Record<number, string> | undefined;
  if (kit) {
    const slices = docSlices(doc).slice(0, MAX_SLICES);
    const keys = sliceKeys(doc, slices.length);
    keyNames = {};
    slices.forEach((s, i) => {
      const key = keys[i]!;
      samples.push(clipToPcm(renderSlice(src, doc, s)));
      regions.push({ sample: i, lo: key, hi: key, vlo: 0, vhi: 127, root: key, gain: 1, pan: 0 });
      keyNames![key] = sliceName(doc, i);
    });
  } else {
    const { clip, loop } = renderInstrument(src, doc);
    samples.push(clipToPcm(clip));
    const lo = Math.min(doc.lo, doc.hi);
    const hi = Math.max(doc.lo, doc.hi);
    regions.push({ sample: 0, lo, hi, vlo: 0, vhi: 127, root: doc.root + doc.fine / 100, gain: 1, pan: 0, release: doc.play.r, ...(loop ? { loop } : {}) });
  }
  samples.push(original);
  return {
    name: doc.name.trim().slice(0, 60) || 'My sample',
    drums: kit,
    category: kit ? 'Perc & Drum' : doc.category,
    regions,
    samples,
    program: kit ? 0 : DEFAULT_PROGRAM[doc.category],
    source: SAMPLER_SOURCE,
    ...(kit ? {} : { play: { ...doc.play } }),
    ...(keyNames ? { keyNames } : {}),
    sampler: structuredClone(doc),
  };
}

/** A key's name for a kit's key list ("Kick 1", or "Key 101"). */
export function drumKeyLabel(key: number): string {
  return DRUM_NOTE_NAMES[key] ?? `Key ${key}`;
}
