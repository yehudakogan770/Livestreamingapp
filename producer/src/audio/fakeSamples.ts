// Stand-in samples for tests: a manifest shaped like the real one (zones every
// 3 semitones, two velocity layers, loops on sustained sounds, kits with most
// GM keys) and "decoded" files that are short sine tones in FakeBuffers, with a
// little silence in front as some MP3 decoders leave.

import { FakeBuffer } from './fakeAudio';
import { EDM_KITS } from './kits/edmKits';
import { RECIPE_KIT_SOUNDS } from './kits/recipeKits';
import { SAMPLED } from './sampled';
import type { Manifest, ManifestLayer, ManifestSound, SampleSource } from './sampler';

/** A low rate keeps the fake files small (the engine works in seconds). */
export const FAKE_RATE = 4000;
/** Frames of decoder delay in front of every fake file. */
export const FAKE_DELAY = 100;

const SUSTAINED = new Set(['Organ', 'Strings', 'Vocal', 'Brass', 'Synth brass', 'Woodwind', 'Synth lead', 'Pad', 'Accordion & harmonica']);

function layers(path: string, sustain: boolean, seconds: number): ManifestLayer[] {
  const frames = Math.round(seconds * FAKE_RATE);
  const loop: [number, number] | undefined = sustain ? [FAKE_RATE, Math.round(2.5 * FAKE_RATE)] : undefined;
  return [
    { vel: 60, vlo: 1, vhi: 87, file: `${path}-60.mp3`, frames, ch: 1, ...(loop ? { loop } : {}) },
    { vel: 115, vlo: 88, vhi: 127, file: `${path}-115.mp3`, frames, ch: 2, ...(loop ? { loop } : {}) },
  ];
}

export function fakeManifest(): Manifest {
  // The recipe kits too (kits/recipeKits.ts): with another sample source, a kit it carries plays from it.
  const all = [...SAMPLED, ...EDM_KITS];
  const sounds: ManifestSound[] = [...all, ...RECIPE_KIT_SOUNDS.filter((r) => !all.some((s) => s.id === r.id))].map((s) => {
    if (s.drums) {
      const zones = [];
      for (let k = 27; k <= 87; k++) if (k !== 30) zones.push({ root: k, lo: k, hi: k, layers: layers(`${s.id}/${k}`, false, k === 49 ? 3 : 0.5) });
      return { id: s.id, kind: 'drums' as const, zones };
    }
    const sustain = SUSTAINED.has(s.category);
    const roots: number[] = [];
    for (let k = 36; k <= 96; k += 3) roots.push(k);
    const zones = roots.map((root, i) => ({
      root,
      lo: i === 0 ? 0 : root - 1,
      hi: i === roots.length - 1 ? 127 : root + 1,
      layers: layers(`${s.id}/${root}`, sustain, sustain ? 2.6 : 3),
    }));
    return { id: s.id, kind: sustain ? ('sustain' as const) : ('decay' as const), zones };
  });
  return { format: 1, version: 'test', sampleRate: FAKE_RATE, sounds };
}

const tones = new Map<number, Float32Array>();
/** A 110 Hz sine after the decoder delay, `length` frames (made once per length: the bank has many files). */
function toneOf(length: number): Float32Array {
  let t = tones.get(length);
  if (!t) {
    t = new Float32Array(length);
    for (let i = FAKE_DELAY; i < length; i++) t[i] = 0.5 * Math.sin((2 * Math.PI * 110 * (i - FAKE_DELAY)) / FAKE_RATE);
    tones.set(length, t);
  }
  return t;
}

/** A sample source with fake files; `fail` paths (or all, with true) cannot be fetched. */
export function fakeSource(opts: { fail?: boolean | ((path: string) => boolean); delay?: number } = {}): SampleSource & { fetched: string[] } {
  const m = fakeManifest();
  const frames = new Map<string, { frames: number; ch: number }>();
  for (const s of m.sounds) for (const z of s.zones) for (const l of z.layers) frames.set(l.file, { frames: l.frames, ch: l.ch });
  const fetched: string[] = [];
  const wait = () => new Promise((r) => setTimeout(r, opts.delay ?? 0));
  return {
    fetched,
    async manifest() {
      await wait();
      if (opts.fail === true) throw new Error('offline');
      return m;
    },
    async file(path) {
      await wait();
      fetched.push(path);
      if (opts.fail === true || (typeof opts.fail === 'function' && opts.fail(path))) throw new Error(`no ${path}`);
      return new TextEncoder().encode(path).buffer as ArrayBuffer;
    },
    async decode(bytes) {
      const path = new TextDecoder().decode(bytes);
      const f = frames.get(path) ?? { frames: FAKE_RATE, ch: 1 };
      const b = new FakeBuffer(f.ch, f.frames + FAKE_DELAY, FAKE_RATE);
      const tone = toneOf(f.frames + FAKE_DELAY);
      for (let ch = 0; ch < f.ch; ch++) b.getChannelData(ch).set(tone);
      return b as unknown as AudioBuffer;
    },
  };
}
