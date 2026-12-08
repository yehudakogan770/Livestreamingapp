// The bank's recorded sounds for the synth tools (make-synth-presets.ts,
// make-synth-keyboard.ts): a SampleProvider that plays the lossless masters in
// producer/tools/out/hq the way the sampler plays the app's files, so a synth
// preset's recorded layers can be rendered without a browser.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SAMPLED } from '../src/audio/sampled.ts';
import type { SampleNote, SampleProvider } from '../src/audio/synth/render.ts';


interface MLayer {
  vel: number;
  vlo: number;
  vhi: number;
  master?: string;
  loop?: [number, number];
}
interface MSound {
  id: string;
  kind: string;
  zones: { root: number; lo: number; hi: number; layers: MLayer[] }[];
}

export function readWav(path: string): { channels: Float32Array[]; rate: number } {
  const b = readFileSync(path);
  let off = 12;
  let ch = 1;
  let rate = 44100;
  let data: Buffer | null = null;
  while (off + 8 <= b.length) {
    const id = b.toString('latin1', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      ch = b.readUInt16LE(off + 10);
      rate = b.readUInt32LE(off + 12);
    } else if (id === 'data') data = b.subarray(off + 8, off + 8 + size);
    off += 8 + size + (size % 2);
  }
  if (!data) throw new Error(`no data in ${path}`);
  const frames = Math.floor(data.length / (2 * ch));
  const channels = Array.from({ length: ch }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < ch; c++) channels[c]![i] = data.readInt16LE((i * ch + c) * 2) / 32768;
  return { channels, rate };
}

/** Plays the masters in `hq` (undefined when there are none). */
export function sampleProvider(HQ: string): SampleProvider | undefined {
  const sounds = new Map<string, MSound>();
  for (const name of ['manifest.json', 'edm-manifest.json', 'pro-manifest.json']) {
    const p = join(HQ, name);
    if (!existsSync(p)) continue;
    for (const s of (JSON.parse(readFileSync(p, 'utf8')) as { sounds: MSound[] }).sounds) sounds.set(s.id, s);
  }
  if (sounds.size === 0) return undefined;
  const release = new Map(SAMPLED.map((s) => [s.id, s.release]));
  const wavs = new Map<string, { channels: Float32Array[]; rate: number }>();
  return (id, pitch, vel) => {
    const s = sounds.get(id);
    if (!s) return undefined;
    const z = s.zones.find((x) => pitch >= x.lo && pitch <= x.hi) ?? s.zones.reduce((a, b) => (Math.abs(b.root - pitch) < Math.abs(a.root - pitch) ? b : a));
    const v = Math.max(1, Math.min(127, Math.round(vel * 127)));
    const l = z.layers.find((x) => v >= x.vlo && v <= x.vhi) ?? z.layers[z.layers.length - 1]!;
    if (!l.master) return undefined;
    let w = wavs.get(l.master);
    if (!w) {
      const p = join(HQ, l.master);
      if (!existsSync(p)) return undefined;
      wavs.set(l.master, (w = readWav(p)));
    }
    const note: SampleNote = { channels: w.channels, rate: w.rate, speed: Math.pow(2, (pitch - z.root) / 12), release: release.get(id) ?? 0.2, oneLayer: z.layers.length === 1 };
    if (l.loop) note.loop = l.loop;
    return note;
  };
}

