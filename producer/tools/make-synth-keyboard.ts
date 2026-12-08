// Lumora Synth for the keyboard: the best synth presets rendered to
// multisampled WAV files (44.1 kHz, 16-bit stereo) with the `smpl` chunk (root
// key, loop) and the `inst` chunk (key and velocity range) that Yamaha
// Expansion Manager reads, zipped as
// producer/tools/out/lumora-synth-for-keyboard.zip.
//
// Per preset: one note every 6 semitones over its range (the first and last
// zones stretched to the ends of the keyboard). Sustained sounds get a loop
// (a crossfade is baked in, so the loop point is seamless) and short files;
// decaying sounds are rendered to the end of their decay (at most 4 s).
// The Brass, Strings and Bass families play recorded layers: the masters in
// producer/tools/out/hq must be there (make-samples.py, make-edm.py, make-pro.py).
//
//   node --experimental-transform-types --no-warnings --import ./producer/tools/ts-hooks.mjs producer/tools/make-synth-keyboard.ts
//   SYNTH_KEYBOARD_COUNT=120 (presets; default 120)

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARCHETYPES, GROUPS } from '../src/audio/synth/archetypes.ts';
import { presetsOf, type SynthPreset } from '../src/audio/synth/presets.ts';
import { renderNote } from '../src/audio/synth/render.ts';
import { sampleProvider } from './synth-samples.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HQ = join(ROOT, 'producer/tools/out/hq');
const STAGE = join(ROOT, 'producer/tools/out/synth-keyboard');
const ZIP = join(ROOT, 'producer/tools/out/lumora-synth-for-keyboard.zip');
const SR = 44100;
const STEP = 6;
const COUNT = Number(process.env.SYNTH_KEYBOARD_COUNT ?? 120);
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** Yamaha names middle C (MIDI 60) C3. */
const noteName = (k: number) => `${NAMES[k % 12]}${Math.floor(k / 12) - 2}`;

/** The presets: the featured ones of every group, taken in turn, COUNT in all. */
function pick(): SynthPreset[] {
  const lists = GROUPS.map((g) => presetsOf(g).filter((p) => p.featured));
  const out: SynthPreset[] = [];
  for (let i = 0; out.length < COUNT && lists.some((l) => i < l.length); i++)
    for (const l of lists) if (i < l.length && out.length < COUNT) out.push(l[i]!);
  return out;
}

function wav(left: Float32Array, right: Float32Array, root: number, lo: number, hi: number, loop?: [number, number]): Buffer {
  const n = left.length;
  const data = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(left[i]! * 32767))), i * 4);
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(right[i]! * 32767))), i * 4 + 2);
  }
  const fmt = Buffer.alloc(24);
  fmt.write('fmt ', 0, 'latin1');
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8);
  fmt.writeUInt16LE(2, 10);
  fmt.writeUInt32LE(SR, 12);
  fmt.writeUInt32LE(SR * 4, 16);
  fmt.writeUInt16LE(4, 20);
  fmt.writeUInt16LE(16, 22);
  const dh = Buffer.alloc(8);
  dh.write('data', 0, 'latin1');
  dh.writeUInt32LE(data.length, 4);
  const smpl = Buffer.alloc(8 + 36 + (loop ? 24 : 0));
  smpl.write('smpl', 0, 'latin1');
  smpl.writeUInt32LE(36 + (loop ? 24 : 0), 4);
  smpl.writeUInt32LE(Math.round(1e9 / SR), 16);
  smpl.writeUInt32LE(root, 20);
  smpl.writeUInt32LE(loop ? 1 : 0, 36);
  if (loop) {
    smpl.writeUInt32LE(loop[0], 8 + 36 + 8);
    smpl.writeUInt32LE(loop[1] - 1, 8 + 36 + 12);
  }
  const inst = Buffer.from([0x69, 0x6e, 0x73, 0x74, 7, 0, 0, 0, root, 0, 0, lo, hi, 1, 127, 0]);
  const body = Buffer.concat([Buffer.from('WAVE', 'latin1'), fmt, dh, data, smpl, inst]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

/** Bake a crossfade into [a, b): the end of the loop fades into what came before its start. */
function loopCrossfade(x: Float32Array, a: number, b: number, fade: number) {
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    const at = b - fade + i;
    x[at] = x[at]! * (1 - w) + x[a - fade + i]! * w;
  }
}

function main() {
  const layers = sampleProvider(HQ);
  if (!layers) console.warn('No masters in producer/tools/out/hq: presets with recorded layers will be skipped.');
  rmSync(STAGE, { recursive: true, force: true });
  const presets = pick();
  const readme: string[] = [
    'Lumora Synth for the keyboard\n=============================\n\n',
    'One folder per sound: 44.1 kHz 16-bit stereo WAV files, one per root key, named <MIDI note>-<note>.wav (middle C,\n',
    'MIDI note 60, is C3 as on Yamaha keyboards). Each file carries its key range in an `inst` chunk and its root key\n',
    "and loop (sustained sounds) in a `smpl` chunk: in Yamaha Expansion Manager, make a new Normal Voice, import a\n",
    "folder's files as its waves and the key ranges are set from the files. The General MIDI program in brackets is the\n",
    'nearest keyboard voice (for choosing a voice category).\n\n',
  ];
  let files = 0;
  let skipped = 0;
  for (const p of presets) {
    if (p.samples.length && !layers) {
      skipped++;
      continue;
    }
    const a = ARCHETYPES.get(p.archetype)!;
    const [lo0, hi0] = a.range;
    const roots: number[] = [];
    for (let k = lo0 + Math.floor(STEP / 2); k <= hi0; k += STEP) roots.push(k);
    if (roots.length === 0) roots.push(Math.round((lo0 + hi0) / 2));
    const sustained = p.patch.amp.s > 0.05;
    const folder = `${p.group}/${p.name}`.replace(/[^A-Za-z0-9 &/'.-]/g, '');
    mkdirSync(join(STAGE, folder), { recursive: true });
    readme.push(`${folder}  (${p.id}, GM program ${p.match.program + 1})\n`);
    roots.forEach((root, i) => {
      const lo = i === 0 ? 0 : root - Math.floor(STEP / 2);
      const hi = i === roots.length - 1 ? 127 : root + Math.ceil(STEP / 2) - 1;
      let r;
      let loop: [number, number] | undefined;
      if (sustained) {
        // Held long enough to reach the sustain, then a loop of 1.5 s with a 0.3 s crossfade.
        const settle = Math.min(4, p.patch.amp.a + p.patch.amp.d + 0.6);
        const len = settle + 1.6;
        r = renderNote(p.patch, root, 0.85, { sampleRate: SR, seconds: len, hold: len, layers });
        loop = [Math.round(settle * SR), Math.round((settle + 1.5) * SR)];
        loopCrossfade(r.left, loop[0], loop[1], Math.round(0.3 * SR));
        loopCrossfade(r.right, loop[0], loop[1], Math.round(0.3 * SR));
        r = { ...r, left: r.left.subarray(0, loop[1]), right: r.right.subarray(0, loop[1]) };
      } else {
        const len = Math.min(4, p.patch.amp.a + p.patch.amp.d * 2.5 + 0.2);
        r = renderNote(p.patch, root, 0.85, { sampleRate: SR, seconds: len, hold: len, layers });
        // Fade out the last 50 ms.
        const f = Math.min(r.left.length, Math.round(0.05 * SR));
        for (let j = 0; j < f; j++) {
          const w = 1 - j / f;
          r.left[r.left.length - f + j]! *= w;
          r.right[r.right.length - f + j]! *= w;
        }
      }
      // The preset's level as in the app (-20 dB ear-weighted), the peak kept under -1 dBFS.
      let pk = 0;
      for (let j = 0; j < r.left.length; j++) pk = Math.max(pk, Math.abs(r.left[j]!), Math.abs(r.right[j]!));
      const g = pk > 0.89 ? 0.89 / pk : 1;
      if (g !== 1)
        for (let j = 0; j < r.left.length; j++) {
          r.left[j]! *= g;
          r.right[j]! *= g;
        }
      const name = `${String(root).padStart(3, '0')}-${noteName(root)}.wav`;
      writeFileSync(join(STAGE, folder, name), wav(r.left, r.right, root, lo, hi, loop));
      readme.push(`  ${name}  keys ${noteName(lo)}-${noteName(hi)}${loop ? '  looped' : ''}\n`);
      files++;
    });
  }
  writeFileSync(join(STAGE, 'README.txt'), readme.join(''));
  rmSync(ZIP, { force: true });
  execFileSync('zip', ['-q', '-r', '-6', ZIP, '.'], { cwd: STAGE });
  const mb = statSync(ZIP).size / 1e6;
  console.log(`${presets.length - skipped} presets, ${files} files; ${ZIP} ${mb.toFixed(1)} MB${skipped ? ` (${skipped} skipped: no masters)` : ''}`);
}

main();
