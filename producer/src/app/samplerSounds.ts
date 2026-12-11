// Keeping what the Sampler makes, and opening it again: the sound goes to "My
// sounds" on this device like an imported sound (store/userSounds.ts), so
// every part, song, Live voice, drum key (KeySound) and export plays it. It
// never leaves the device. Also here: the keyboard sample pack of a Sampler
// sound (WAV files with their root key, loop and key range, for Yamaha
// Expansion Manager).

import { addUserSounds, replaceUserSound, userSoundData } from '../audio/userBank';
import { buildSound, docSlices, renderInstrument, renderSlice, sliceKeys, sliceName } from '../audio/sampling/build';
import { clipFrames, pcmToClip, renderEdit, type Clip } from '../audio/sampling/clip';
import { defaultDoc, repairDoc, type SamplerDoc } from '../formats/sounds/samplerDoc';
import { noteName } from '../formats/sounds/noteNames';
import type { UserSoundMeta } from '../store/userSounds';
import { samplerWav } from './samplePack';
import { zipBlob, zipEntry, type ZipEntry } from './zip';

/**
 * Keep the doc's sound. With `replace` (the id of the sound it was opened
 * from, of the same kind) it takes that sound's place; else it is a new one.
 */
export async function saveSamplerSound(src: Clip, doc: SamplerDoc, replace?: string): Promise<UserSoundMeta> {
  const inst = buildSound(src, doc);
  if (replace) {
    const kind = /-kit\d+$/.test(replace);
    if (kind === inst.drums) return replaceUserSound(replace, inst);
  }
  const [meta] = await addUserSounds([inst]);
  return meta!;
}

/** Whether sound `meta` can be opened in the Sampler (made there, or any imported sound with a recorded sample). */
export function canOpenInSampler(meta: Pick<UserSoundMeta, 'sampler' | 'regions'>): boolean {
  return !!meta.sampler || meta.regions.length > 0;
}

/**
 * A sound of this device opened in the Sampler: one it made comes back as it
 * was left (`id` set, so saving changes it); any other imported sound gives
 * the sample nearest middle C, at its root key, to make a new sound from.
 */
export async function openInSampler(id: string): Promise<{ src: Clip; doc: SamplerDoc; id?: string }> {
  const { meta, samples } = await userSoundData(id);
  if (meta.sampler) {
    const last = samples[samples.length - 1];
    if (last?.kind !== 'pcm') throw new Error('The recording of this sound is missing.');
    const src = pcmToClip(last);
    return { src, doc: repairDoc(meta.sampler, clipFrames(src), src.rate), id };
  }
  let best = meta.regions[0];
  for (const r of meta.regions) if (best && samples[r.sample]?.kind === 'pcm' && Math.abs(r.root - 60) < Math.abs(best.root - 60)) best = r;
  const s = best && samples[best.sample];
  if (!best || s?.kind !== 'pcm') throw new Error('This sound is kept compressed; open its file in the Sampler instead.');
  const whole = pcmToClip(s);
  const a = Math.max(0, Math.min(clipFrames(whole), best.start ?? 0));
  const b = Math.max(a + 1, Math.min(clipFrames(whole), best.end ?? clipFrames(whole)));
  const src: Clip = { rate: whole.rate, channels: whole.channels.map((c) => c.slice(a, b)) };
  const doc = defaultDoc(clipFrames(src), src.rate, `${meta.name} (sampled)`.slice(0, 60));
  doc.root = Math.round(best.root);
  doc.fine = Math.round((best.root - doc.root) * 100);
  doc.category = meta.category;
  if (best.loop) {
    doc.loop = true;
    doc.loopStart = best.loop[0] - a;
    doc.loopEnd = best.loop[1] - a;
  }
  return { src, doc };
}

function stereo(c: Clip): [Float32Array, Float32Array] {
  const l = c.channels[0] ?? new Float32Array(0);
  return [l, c.channels[1] ?? l];
}

const fileSafe = (s: string) => s.replace(/[^A-Za-z0-9 &'.-]/g, '').trim() || 'My Sample';

/**
 * The doc's sound as WAV files for the keyboard, zipped with a README: an
 * instrument is one file (its root key, loop and key range in `smpl` and
 * `inst` chunks); a kit is one file a slice, each on its key.
 */
export function makeSamplerPack(src: Clip, doc: SamplerDoc): Blob {
  const folder = fileSafe(doc.name);
  const entries: ZipEntry[] = [];
  const lines = [
    `${folder}\n${'='.repeat(folder.length)}\n\nMade with the Sampler of Lumora Producer: ${src.rate} Hz 16-bit stereo WAV files.\n`,
    'Middle C (MIDI note 60) is C3, as on Yamaha keyboards. Each file carries its root key and loop in a `smpl`\n',
    'chunk and its key range in an `inst` chunk: in Yamaha Expansion Manager, import the files as the waves of a\n',
    doc.mode === 'kit' ? 'new Drum Kit voice; each file is on its own key.\n\n' : 'new Normal Voice; the key range is set from the file.\n\n',
  ];
  if (doc.mode === 'kit') {
    const slices = docSlices(doc);
    const keys = sliceKeys(doc, slices.length);
    slices.forEach((s, i) => {
      const [l, r] = stereo(renderSlice(src, doc, s));
      const key = keys[i]!;
      const file = `${String(key).padStart(3, '0')}-${noteName(key)}-${fileSafe(sliceName(doc, i))}.wav`;
      entries.push(zipEntry(`${folder}/${file}`, samplerWav(l, r, key, key, key, undefined, src.rate)));
      lines.push(`  ${file}  key ${noteName(key)}\n`);
    });
  } else {
    const { clip, loop } = renderInstrument(src, doc);
    const [l, r] = stereo(clip);
    const lo = Math.min(doc.lo, doc.hi);
    const hi = Math.max(doc.lo, doc.hi);
    const file = `${String(doc.root).padStart(3, '0')}-${noteName(doc.root)}.wav`;
    entries.push(zipEntry(`${folder}/${file}`, samplerWav(l, r, doc.root, lo, hi, loop, src.rate)));
    lines.push(`  ${file}  keys ${noteName(lo)}-${noteName(hi)}${loop ? '  looped' : ''}\n`);
  }
  entries.push(zipEntry(`${folder}/README.txt`, new TextEncoder().encode(lines.join(''))));
  return zipBlob(entries);
}

/** The edited sample alone as one WAV file (the kept part, as heard). */
export function editedWav(src: Clip, doc: SamplerDoc): Uint8Array {
  const [l, r] = stereo(renderEdit(src, doc.edit));
  return samplerWav(l, r, doc.root, 0, 127, undefined, src.rate);
}
