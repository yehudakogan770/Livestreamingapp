// Listening to an imported instrument: a few of its notes (low, middle and
// high in its range) through Lumora's own sound model. This is what tags a sound
// whose name doesn't say what it is, and what finds sounds like it. On the
// device: the audio is never sent anywhere.

import url from '../weights/sounds.bin?url';
import type { Instrument, Region, SampleData } from '../../formats/sounds/types';
import { SOUND_FEATURES } from './soundFeatures';
import { soundFeatures } from './soundFeatures';
import { loadSoundModel, runSound, SOUND_CLASSES, unit, type SoundClass, type SoundModel } from './soundModel';

let model: Promise<SoundModel | null> | null = null;

/** The sound model, or null if it could not be read (sounds are then not tagged). */
export function loadSounds(): Promise<SoundModel | null> {
  return (model ??= fetch(url)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((b) => loadSoundModel(new Uint8Array(b)))
    .catch(() => null));
}

/** One sample as mono numbers (the part a region plays); compressed files are decoded by the browser. */
export async function monoOf(s: SampleData, r?: Pick<Region, 'start' | 'end'>): Promise<{ x: Float32Array; rate: number } | null> {
  if (s.kind === 'pcm') {
    const from = Math.max(0, r?.start ?? 0);
    const to = Math.min(s.frames, r?.end ?? s.frames, from + Math.ceil(s.rate * 2));
    const x = new Float32Array(Math.max(0, to - from));
    for (let i = 0; i < x.length; i++) {
      let v = 0;
      for (let c = 0; c < s.channels; c++) v += s.data[(from + i) * s.channels + c]!;
      x[i] = v / s.channels / 32768;
    }
    return { x, rate: s.rate };
  }
  const Ctx = globalThis.OfflineAudioContext;
  if (!Ctx) return null;
  try {
    const b = await new Ctx(1, 1, 22050).decodeAudioData(s.bytes.slice().buffer);
    const n = Math.min(b.length, Math.ceil(b.sampleRate * 2));
    const x = new Float32Array(n);
    for (let c = 0; c < b.numberOfChannels; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) x[i]! += d[i]! / b.numberOfChannels;
    }
    return { x, rate: b.sampleRate };
  } catch {
    return null;
  }
}

export interface InstrumentHeard {
  kind: SoundClass;
  sure: number;
  /** What it sounds like (for "Sounds like this"). */
  vec: Float32Array;
}

/** Up to `n` regions spread over the instrument's range (loudest layer of each). */
function spread(inst: Pick<Instrument, 'regions'>, n: number): Region[] {
  const byRoot = new Map<number, Region>();
  for (const r of inst.regions) {
    const k = Math.round(r.root);
    const had = byRoot.get(k);
    if (!had || r.vhi > had.vhi) byRoot.set(k, r);
  }
  const list = [...byRoot.values()].sort((a, b) => a.root - b.root);
  if (list.length <= n) return list;
  return Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]!);
}

/** What kind of sound an instrument is, from three of its notes heard together. */
export async function hearInstrument(m: SoundModel, inst: Pick<Instrument, 'regions' | 'samples'>): Promise<InstrumentHeard | null> {
  const p = new Float32Array(SOUND_CLASSES.length);
  const vec = new Float32Array(32);
  let heard = 0;
  for (const r of spread(inst, 3)) {
    const s = inst.samples[r.sample];
    const mono = s && (await monoOf(s, r));
    if (!mono || mono.x.length < 256) continue;
    const f = soundFeatures(mono.x, mono.rate);
    if (f.length !== SOUND_FEATURES) continue;
    const out = runSound(m, f);
    out.p.forEach((v, i) => (p[i]! += v));
    out.vec.forEach((v, i) => (vec[i]! += v));
    heard++;
  }
  if (!heard) return null;
  let best = 0;
  for (let i = 1; i < p.length; i++) if (p[i]! > p[best]!) best = i;
  return { kind: SOUND_CLASSES[best]!, sure: p[best]! / heard, vec: unit(vec) };
}
