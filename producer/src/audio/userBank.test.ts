import { beforeEach, describe, expect, it } from 'vitest';
import { SOUNDS } from './bank';
import {
  addUserSounds,
  addUserSoundsShared,
  buildLoaded,
  deleteUserSound,
  isMissingUserSound,
  loadUserSound,
  loadUserSounds,
  onUserSoundsChange,
  regionsToZones,
  setUserSoundStore,
  updateUserSound,
  userKitKeys,
  userSoundFallback,
  userSoundInfos,
  type BufferMaker,
} from './userBank';
import { idHint, isUserSoundId, memoryStore, newSoundId, StorageFullError, toStored, type SoundStore } from '../store/userSounds';
import { readSf2, writeSf2 } from '../formats/sounds/sf2';
import { hzOf, sine } from '../formats/sounds/testFiles';
import type { Instrument, Region } from '../formats/sounds/types';

const RATE = 22050;

/** AudioBuffers without Web Audio. */
const maker: BufferMaker = {
  make(channels, rate) {
    const length = channels[0]?.length ?? 0;
    return {
      sampleRate: rate,
      length,
      duration: length / rate,
      numberOfChannels: channels.length,
      getChannelData: (i: number) => channels[i]!,
    } as unknown as AudioBuffer;
  },
  decode: async () => {
    throw new Error('no decoder in tests');
  },
};

function piano(): Instrument {
  return {
    name: 'My Piano',
    drums: false,
    category: 'Piano',
    program: 0,
    source: 'test',
    samples: [
      { kind: 'pcm', rate: RATE, channels: 1, frames: 2000, data: sine(hzOf(48), RATE, 2000) },
      { kind: 'pcm', rate: RATE, channels: 1, frames: 2000, data: sine(hzOf(72), RATE, 2000) },
    ],
    regions: [
      { sample: 0, lo: 0, hi: 59, vlo: 1, vhi: 127, root: 48, gain: 1, pan: 0, loop: [500, 1500], release: 0.4 },
      { sample: 1, lo: 60, hi: 127, vlo: 1, vhi: 127, root: 72, gain: 0.5, pan: 0, release: 0.4 },
    ],
  };
}

let store: ReturnType<typeof memoryStore>;
beforeEach(() => {
  store = memoryStore();
  setUserSoundStore(store);
});

describe('zones from regions', () => {
  it('cuts keys where regions start and end, and joins neighbors with the same layers', () => {
    const r = (lo: number, hi: number, vlo: number, vhi: number, root: number): Pick<Region, 'lo' | 'hi' | 'vlo' | 'vhi' | 'root'> => ({
      lo,
      hi,
      vlo,
      vhi,
      root,
    });
    const soft = r(0, 63, 1, 64, 50);
    const loud = r(0, 127, 65, 127, 60);
    const top = r(64, 127, 1, 64, 70);
    const z = regionsToZones([soft, loud, top]);
    expect(z.map((x) => [x.lo, x.hi, x.layers.length])).toEqual([
      [0, 63, 2],
      [64, 127, 2],
    ]);
    expect(z[0]!.layers).toEqual([soft, loud]);
    expect(z[1]!.layers).toEqual([top, loud]);
    // Layers keep their own roots.
    expect(z[1]!.layers.map((l) => l.root)).toEqual([70, 60]);
  });
});

describe('ids', () => {
  it('name the kind of sound for other devices', () => {
    const id = newSoundId(33, false);
    expect(isUserSoundId(id)).toBe(true);
    expect(id).toMatch(/^u-[0-9a-f-]{36}-gm33$/);
    expect(idHint(id)).toEqual({ program: 33, drums: false });
    expect(idHint(newSoundId(25, true))).toEqual({ program: 25, drums: true });
    expect(idHint('s-grand')).toBeUndefined();
  });

  it('fall back to the closest built-in sound', () => {
    expect(userSoundFallback('u-x-gm0', SOUNDS)).toBe('s-grand');
    const bass = SOUNDS.find((s) => s.id === userSoundFallback('u-x-gm33', SOUNDS))!;
    expect(bass.category).toBe('Bass');
    const kit = SOUNDS.find((s) => s.id === userSoundFallback('u-x-kit25', SOUNDS))!;
    expect(kit.drums).toBe(true);
    expect(kit.match.program).toBe(25);
  });
});

describe('the user bank', () => {
  it('keeps, lists, renames, recategorizes and deletes', async () => {
    await loadUserSounds();
    const seen: string[][] = [];
    const stop = onUserSoundsChange((c) => seen.push([...c.removed, ...c.changed]));
    const [m] = await addUserSounds([piano()]);
    expect(userSoundInfos()).toHaveLength(1);
    const info = userSoundInfos()[0]!;
    expect(info).toMatchObject({ id: m!.id, name: 'My Piano', category: 'Piano', drums: false, match: { program: 0, msb: 0, lsb: 0 }, psr: 'Piano' });
    expect(info.release).toBeCloseTo(0.4);
    expect(info.level).toBeGreaterThan(0.3);
    expect(info.bytes).toBe(8000);

    await updateUserSound(m!.id, { name: '  Stage Piano ', category: 'E.Piano', favorite: true });
    expect(userSoundInfos()[0]).toMatchObject({ name: 'Stage Piano', category: 'Keys', psr: 'E.Piano', favorite: true, match: { program: 4 } });
    // The store has it too (survives a restart).
    setUserSoundStore(store);
    await loadUserSounds();
    expect(userSoundInfos()[0]!.name).toBe('Stage Piano');

    await deleteUserSound(m!.id);
    expect(userSoundInfos()).toHaveLength(0);
    expect(store.sampleCount()).toBe(0);
    expect(isMissingUserSound(m!.id)).toBe(true);
    stop();
    expect(seen.length).toBeGreaterThanOrEqual(1);
  });

  it('loads a sound into zones and buffers the sampler plays (gain and loop applied)', async () => {
    const [m] = await addUserSounds([piano()]);
    const loaded = await loadUserSound(m!.id, undefined, maker);
    expect(loaded.drums).toBe(false);
    expect(loaded.zones.map((z) => [z.lo, z.hi, z.root])).toEqual([
      [0, 59, 48],
      [60, 127, 72],
    ]);
    const low = loaded.zones[0]!.layers[0]!;
    expect(low.loop![0]).toBeCloseTo(500 / RATE, 6);
    expect(low.loop![1]).toBeCloseTo(1500 / RATE, 6);
    const high = loaded.zones[1]!.layers[0]!;
    const peak = Math.max(...high.buffer.getChannelData(0));
    expect(peak).toBeCloseTo(0.25, 2);
  });

  it('a SoundFont imported together keeps each shared sample once, and deleting one preset keeps the other’s', async () => {
    const s = sine(440, RATE, 1000);
    const font = readSf2(
      writeSf2(
        [
          { name: 'A', program: 0, bank: 0, zones: [{ sample: 0, lo: 0, hi: 127 }] },
          { name: 'B', program: 1, bank: 0, zones: [{ sample: 0, lo: 0, hi: 127 }] },
          {
            name: 'Kit',
            program: 0,
            bank: 128,
            zones: [
              { sample: 0, lo: 36, hi: 36 },
              { sample: 0, lo: 38, hi: 38 },
            ],
          },
        ],
        [{ name: 's', data: s, rate: RATE, pitch: 69 }],
      ),
    );
    const metas = await addUserSoundsShared(font.instruments);
    expect(store.sampleCount()).toBe(1);
    const kit = metas.find((x) => x.drums)!;
    expect(kit.id).toMatch(/-kit0$/);
    expect(userKitKeys(kit.id)).toEqual([36, 38]);
    await deleteUserSound(metas[0]!.id);
    expect(store.sampleCount()).toBe(1);
    const b = await loadUserSound(metas[1]!.id, undefined, maker);
    expect(b.zones[0]!.layers[0]!.root).toBe(69);
  });

  it('reports a full device clearly', async () => {
    const full: SoundStore = {
      ...memoryStore(),
      async put() {
        throw new StorageFullError();
      },
    };
    setUserSoundStore(full);
    await expect(addUserSounds([piano()])).rejects.toThrow(/enough space/);
    expect(userSoundInfos()).toHaveLength(0);
  });

  it('builds stereo buffers from panned mono regions', async () => {
    const inst = piano();
    inst.regions[0]!.pan = -1;
    const { sounds, samples } = toStored([inst]);
    const loaded = await buildLoaded(
      false,
      sounds[0]!.regions,
      samples.map((x) => x.data),
      sounds[0]!.sampleKeys,
      maker,
    );
    const b = loaded.zones[0]!.layers[0]!.buffer;
    expect(b.numberOfChannels).toBe(2);
    expect(Math.max(...b.getChannelData(1))).toBeLessThan(1e-6);
  });
});
