// "Make a keyboard sample pack": a Sound Designer sound rendered to
// multisampled WAV files for Yamaha Expansion Manager (the browser's version
// of producer/tools/make-synth-keyboard.ts): 44.1 kHz 16-bit stereo, one file
// every 6 semitones, each with an `smpl` chunk (root key, and a loop for
// sustained sounds, its crossfade baked in) and an `inst` chunk (key range),
// zipped with a short README. Rendered by the app's own engine in an
// OfflineAudioContext, so the files sound as the sound does in the app.

import { soundDef } from '../audio/bank';
import { loadDynamics } from '../audio/dynamics/node';
import { requestSound } from '../audio/sampler';
import { Voice } from '../audio/voice';
import { zipBlob, zipEntry, type ZipEntry } from './zip';

const SR = 44100;
const STEP = 6;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** Yamaha names middle C (MIDI 60) C3. */
export const noteName = (k: number) => `${NAMES[k % 12]}${Math.floor(k / 12) - 2}`;

/** A WAV file with Yamaha's sampler chunks: `smpl` (root key, loop) and `inst` (key range). */
export function samplerWav(left: Float32Array, right: Float32Array, root: number, lo: number, hi: number, loop?: [number, number], sampleRate = SR): Uint8Array {
  const n = left.length;
  const smplSize = 36 + (loop ? 24 : 0);
  const size = 12 + 24 + 8 + n * 4 + 8 + smplSize + 16;
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  v.setUint32(4, size - 8, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  ascii(36, 'data');
  v.setUint32(40, n * 4, true);
  let at = 44;
  for (let i = 0; i < n; i++) {
    v.setInt16(at, Math.max(-32768, Math.min(32767, Math.round(left[i]! * 32767))), true);
    v.setInt16(at + 2, Math.max(-32768, Math.min(32767, Math.round(right[i]! * 32767))), true);
    at += 4;
  }
  ascii(at, 'smpl');
  v.setUint32(at + 4, smplSize, true);
  v.setUint32(at + 8 + 8, Math.round(1e9 / sampleRate), true);
  v.setUint32(at + 8 + 12, root, true);
  v.setUint32(at + 8 + 28, loop ? 1 : 0, true);
  if (loop) {
    v.setUint32(at + 8 + 36 + 8, loop[0], true);
    v.setUint32(at + 8 + 36 + 12, loop[1] - 1, true);
  }
  at += 8 + smplSize;
  ascii(at, 'inst');
  v.setUint32(at + 4, 7, true);
  out.set([root, 0, 0, lo, hi, 1, 127, 0], at + 8);
  return out;
}

/** Bake a crossfade into [a, b): the end of the loop fades into what came before its start. */
export function loopCrossfade(x: Float32Array, a: number, b: number, fade: number) {
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    const at = b - fade + i;
    x[at] = x[at]! * (1 - w) + x[a - fade + i]! * w;
  }
}

/** The root keys of the pack over `range` (one every 6 semitones; the outer zones reach the ends of the keyboard). */
export function packZones(range: [number, number]): { root: number; lo: number; hi: number }[] {
  const roots: number[] = [];
  for (let k = range[0] + Math.floor(STEP / 2); k <= range[1]; k += STEP) roots.push(k);
  if (roots.length === 0) roots.push(Math.round((range[0] + range[1]) / 2));
  return roots.map((root, i) => ({
    root,
    lo: i === 0 ? 0 : root - Math.floor(STEP / 2),
    hi: i === roots.length - 1 ? 127 : root + Math.ceil(STEP / 2) - 1,
  }));
}

/** One note of sound `id` rendered through the engine's synth and its own effects (OfflineAudioContext). */
async function renderRoot(id: string, root: number, seconds: number, hold: number): Promise<{ left: Float32Array; right: Float32Array }> {
  const d = soundDef(id);
  if (!d) throw new Error('This sound could not be found.');
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.round(seconds * SR)), SR);
  // The FX rack's multiband compressor and transient shaper run on the audio thread.
  await loadDynamics(ctx);
  const lfo = (hz: number) => {
    const o = ctx.createOscillator();
    o.frequency.value = hz;
    o.start(0);
    return o;
  };
  const out = ctx.createGain();
  out.connect(ctx.destination);
  const ins = d.insert?.();
  const into = ins ? ins.make(ctx, out, lfo) : out;
  const g = ctx.createGain();
  g.gain.value = d.level * Math.pow(0.85, 1.5);
  g.connect(into);
  const v = new Voice(ctx, g, 0);
  if (!d.build(v, root, 0.85)) throw new Error('This sound plays nothing.');
  v.release(hold);
  const buf = await ctx.startRendering();
  return { left: buf.getChannelData(0).slice(), right: buf.getChannelData(1).slice() };
}

export interface PackProgress {
  done: number;
  total: number;
}

/**
 * The sample pack of sound `id` named `name` (a zip), over keys `range`.
 * Sustained sounds are held to their sustain and looped (1.5 s loop, 0.3 s
 * crossfade); sounds that die away are rendered to the end (4 s at most).
 */
export async function makeSamplePack(id: string, name: string, range: [number, number] = [36, 96], progress?: (p: PackProgress) => void): Promise<Blob> {
  const d = soundDef(id);
  if (!d) throw new Error('This sound could not be found.');
  await Promise.all([...d.samples.map((s) => requestSound(s)), d.prepare?.()]);
  const folder = name.replace(/[^A-Za-z0-9 &'.-]/g, '').trim() || 'My Sound';
  const zones = packZones(range);
  const entries: ZipEntry[] = [];
  const readme = [
    `${folder}\n${'='.repeat(folder.length)}\n\n`,
    'Made with the Sound Designer of Lumora Producer. 44.1 kHz 16-bit stereo WAV files, one per root key, named\n',
    '<MIDI note>-<note>.wav (middle C, MIDI note 60, is C3 as on Yamaha keyboards). Each file carries its key range\n',
    'in an `inst` chunk and its root key and loop (sustained sounds) in a `smpl` chunk.\n\n',
    'In Yamaha Expansion Manager: make a new Normal Voice, import these files as its waves, and the key ranges are\n',
    `set from the files. Nearest keyboard voice: General MIDI program ${d.match.program + 1}.\n\n`,
  ];
  // How the sound behaves: held (sustain) or dying away. Read from a short render of the middle key.
  const def = d as unknown as { release: number };
  const mid = zones[Math.floor(zones.length / 2)]!.root;
  const probe = await renderRoot(id, mid, 2.5, 2.5);
  const tail = rms(probe.left, Math.round(1.9 * SR), Math.round(2.4 * SR));
  const head = Math.max(rms(probe.left, 0, Math.round(0.5 * SR)), 1e-9);
  const sustained = tail > head * 0.15;
  let done = 0;
  for (const z of zones) {
    let left: Float32Array;
    let right: Float32Array;
    let loop: [number, number] | undefined;
    if (sustained) {
      const settle = 1.2;
      const len = settle + 1.6;
      const r = await renderRoot(id, z.root, len, len);
      loop = [Math.round(settle * SR), Math.round((settle + 1.5) * SR)];
      loopCrossfade(r.left, loop[0], loop[1], Math.round(0.3 * SR));
      loopCrossfade(r.right, loop[0], loop[1], Math.round(0.3 * SR));
      left = r.left.subarray(0, loop[1]);
      right = r.right.subarray(0, loop[1]);
    } else {
      const len = Math.min(4, 2 + Math.min(1.5, def.release));
      const r = await renderRoot(id, z.root, len, Math.min(1.5, len * 0.5));
      left = r.left;
      right = r.right;
      const f = Math.min(left.length, Math.round(0.05 * SR));
      for (let j = 0; j < f; j++) {
        const w = 1 - j / f;
        left[left.length - f + j]! *= w;
        right[right.length - f + j]! *= w;
      }
    }
    // The peak kept under -1 dBFS.
    let pk = 0;
    for (let j = 0; j < left.length; j++) pk = Math.max(pk, Math.abs(left[j]!), Math.abs(right[j]!));
    const g = pk > 0.89 ? 0.89 / pk : 1;
    if (g !== 1)
      for (let j = 0; j < left.length; j++) {
        left[j]! *= g;
        right[j]! *= g;
      }
    const file = `${String(z.root).padStart(3, '0')}-${noteName(z.root)}.wav`;
    entries.push(zipEntry(`${folder}/${file}`, samplerWav(left, right, z.root, z.lo, z.hi, loop)));
    readme.push(`  ${file}  keys ${noteName(z.lo)}-${noteName(z.hi)}${loop ? '  looped' : ''}\n`);
    done++;
    progress?.({ done, total: zones.length });
  }
  entries.push(zipEntry(`${folder}/README.txt`, new TextEncoder().encode(readme.join(''))));
  return zipBlob(entries);
}

function rms(x: Float32Array, a: number, b: number): number {
  let s = 0;
  const end = Math.min(b, x.length);
  for (let i = a; i < end; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, end - a));
}
