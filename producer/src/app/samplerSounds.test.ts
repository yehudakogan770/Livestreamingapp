// The Sampler's sounds kept on the device, opened again, played by the engine
// with their own envelope and filter, and used as drum keys.

import { afterEach, describe, expect, it } from 'vitest';
import { SOUNDS, soundDef } from '../audio/bank';
import { createEngine } from '../audio/engine';
import { FakeBiquad, FakeBufferSource, FakeContext, asContext } from '../audio/fakeAudio';
import { kitKeys } from '../audio/sampler';
import { kitKeyName } from '../audio/kits/keyNames';
import { addUserSounds, loadUserSounds, setUserSoundStore, userSoundInfo, userSoundMetas } from '../audio/userBank';
import { clipFrames, makeClip, type Clip } from '../audio/sampling/clip';
import { equalMarkers } from '../audio/sampling/slice';
import { defaultDoc } from '../formats/sounds/samplerDoc';
import { memoryStore } from '../store/userSounds';
import { sine as sinePcm } from '../formats/sounds/testFiles';
import { readWav } from '../formats/sounds/wavRead';
import { makeSamplerPack, openInSampler, saveSamplerSound } from './samplerSounds';

const RATE = 22050;

function tone(hz: number, seconds: number): Clip {
  const x = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE);
  return makeClip([x], RATE);
}

afterEach(() => setUserSoundStore(null));

describe('Sampler sounds', () => {
  it('keeps an instrument, plays it with its envelope, filter and loop, and opens it again to change it', async () => {
    const store = memoryStore();
    setUserSoundStore(store);
    await loadUserSounds();
    const src = tone(220, 1);
    const doc = defaultDoc(clipFrames(src), RATE, 'Vox pad');
    doc.root = 57;
    doc.loop = true;
    doc.loopStart = 8000;
    doc.loopEnd = 16000;
    doc.play = { ...doc.play, a: 0.4, s: 0.6, r: 1.2, filter: 'lowpass', cutoff: 1500, res: 0.5 };
    const meta = await saveSamplerSound(src, doc);
    expect(meta.id).toMatch(/^u-.*-gm\d+$/);
    expect(meta.source).toBe('Sampler');
    expect(SOUNDS.some((s) => s.id === meta.id)).toBe(true);
    expect(userSoundInfo(meta.id)?.play?.cutoff).toBe(1500);
    expect(soundDef(meta.id)?.release).toBeCloseTo(1.2, 5);

    const ctx = new FakeContext(RATE);
    const e = createEngine(asContext(ctx));
    await e.ready([meta.id]);
    const from = ctx.created.length;
    e.play('t', meta.id, 69, 100, 0.1, 0.5);
    const made = ctx.created.slice(from);
    const src0 = made.find((n): n is FakeBufferSource => n instanceof FakeBufferSource)!;
    expect(src0.loop).toBe(true);
    expect(src0.playbackRate.value).toBeCloseTo(2, 6);
    const f = made.find((n): n is FakeBiquad => n instanceof FakeBiquad && n.Q.value === 9)!;
    expect(f.type).toBe('lowpass');
    expect(f.frequency.value).toBeCloseTo(1500, 0);

    // Opened again: the recording and the whole edit come back.
    const back = await openInSampler(meta.id);
    expect(back.id).toBe(meta.id);
    expect(clipFrames(back.src)).toBe(clipFrames(src));
    expect(back.doc.root).toBe(57);
    expect(back.doc.play.cutoff).toBe(1500);
    const before = store.sampleCount();
    back.doc.name = 'Vox pad 2';
    const again = await saveSamplerSound(back.src, back.doc, back.id);
    expect(again.id).toBe(meta.id);
    expect(userSoundMetas().filter((m) => m.id === meta.id)).toHaveLength(1);
    expect(userSoundInfo(meta.id)?.name).toBe('Vox pad 2');
    // The old samples went with the old version.
    expect(store.sampleCount()).toBe(before);
  });

  it('keeps slices as a kit: each on its key, named, usable as a drum key sound', async () => {
    setUserSoundStore(memoryStore());
    await loadUserSounds();
    const src = tone(110, 2);
    const doc = defaultDoc(clipFrames(src), RATE, 'Chops');
    doc.mode = 'kit';
    doc.markers = equalMarkers(0, clipFrames(src), 4);
    doc.names = ['Hit', 'Stab', 'Rise', 'Tail'];
    const meta = await saveSamplerSound(src, doc);
    expect(meta.id).toMatch(/-kit\d+$/);
    expect(meta.drums).toBe(true);
    expect(await kitKeys(meta.id)).toEqual([36, 37, 38, 39]);
    expect(kitKeyName(meta.id, 37)).toBe('Stab');
    const ctx = new FakeContext(RATE);
    const e = createEngine(asContext(ctx));
    await e.ready([meta.id]);
    const from = ctx.created.length;
    e.play('drums', meta.id, 38, 100, 0.1, 0.2);
    expect(ctx.created.slice(from).some((n) => n instanceof FakeBufferSource)).toBe(true);
    // A kit doesn't take the place of an instrument: a new sound is made.
    const other = await saveSamplerSound(src, { ...doc, mode: 'instrument' }, meta.id);
    expect(other.id).not.toBe(meta.id);
  });

  it('opens an imported sound as a new Sampler sound from its sample', async () => {
    setUserSoundStore(memoryStore());
    const [m] = await addUserSounds([
      {
        name: 'Flute',
        drums: false,
        category: 'Woodwind',
        program: 73,
        source: 'Flute.wav',
        samples: [{ kind: 'pcm', rate: RATE, channels: 1, frames: 4000, data: sinePcm(440, RATE, 4000) }],
        regions: [{ sample: 0, lo: 0, hi: 127, vlo: 0, vhi: 127, root: 69, gain: 1, pan: 0, loop: [1000, 3000] }],
      },
    ]);
    const { src, doc, id } = await openInSampler(m!.id);
    expect(id).toBeUndefined();
    expect(clipFrames(src)).toBe(4000);
    expect(doc.root).toBe(69);
    expect(doc.loop).toBe(true);
    expect(doc.category).toBe('Woodwind');
  });

  it('makes a keyboard pack: WAV files with root key, loop and key range', async () => {
    const src = tone(220, 1);
    const doc = defaultDoc(clipFrames(src), RATE, 'Pack');
    doc.root = 57;
    doc.lo = 36;
    doc.hi = 84;
    doc.loop = true;
    doc.loopStart = 5000;
    doc.loopEnd = 15000;
    const blob = makeSamplerPack(src, doc);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // The zip's first file is the WAV (stored, so its bytes are in the zip as they are).
    const at = bytes.findIndex((_, i) => bytes[i] === 0x52 && bytes[i + 1] === 0x49 && bytes[i + 2] === 0x46 && bytes[i + 3] === 0x46);
    const wav = readWav(bytes.subarray(at));
    expect(wav.root).toBe(57);
    expect(wav.loop).toEqual([5000, 15000]);
    expect(wav.inst?.lo).toBe(36);
    expect(wav.inst?.hi).toBe(84);
  });
});
