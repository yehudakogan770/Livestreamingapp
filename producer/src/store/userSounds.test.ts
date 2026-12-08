import { describe, expect, it } from 'vitest';
import { formatBytes, levelFor, memoryStore, toStored, validMeta, appCategory } from './userSounds';
import { sine } from '../formats/sounds/testFiles';
import type { Instrument, PcmSample } from '../formats/sounds/types';

const pcm = (amp: number): PcmSample => ({ kind: 'pcm', rate: 22050, channels: 1, frames: 22050, data: sine(440, 22050, 22050, amp) });

function inst(name: string, samples: PcmSample[]): Instrument {
  return {
    name,
    drums: false,
    category: 'Strings',
    program: 48,
    source: 'x',
    samples,
    regions: samples.map((_, i) => ({ sample: i, lo: i * 10, hi: i * 10 + 9, vlo: 1, vhi: 127, root: 60, gain: 1, pan: 0 })),
  };
}

describe('keeping imported sounds', () => {
  it('round-trips through the store, sharing samples within an import', async () => {
    const shared = pcm(0.5);
    const a = inst('A', [shared, pcm(0.2)]);
    const b = inst('B', [shared]);
    const { sounds, samples } = toStored([a, b]);
    expect(samples).toHaveLength(2);
    expect(sounds[1]!.sampleKeys[0]).toBe(sounds[0]!.sampleKeys[0]);
    expect(sounds[0]).toMatchObject({ name: 'A', category: 'Strings', program: 48, msb: 0, keyLo: 0, keyHi: 19, layers: 1, bytes: 88200 });
    const s = memoryStore();
    await s.put(sounds, samples);
    const back = await s.list();
    expect(back.map((m) => m.name).sort()).toEqual(['A', 'B']);
    const data = await s.samples(back.find((m) => m.name === 'B')!.sampleKeys);
    expect(data[0]).toMatchObject({ kind: 'pcm', frames: 22050 });
    expect(Array.from((data[0] as PcmSample).data.subarray(0, 10))).toEqual(Array.from(shared.data.subarray(0, 10)));
    await s.remove(sounds[0]!.id);
    expect(s.sampleCount()).toBe(1);
    await s.remove(sounds[1]!.id);
    expect(s.sampleCount()).toBe(0);
  });

  it('copies sample views into their own buffers (the database keeps whole buffers)', () => {
    const big = new Int16Array(100);
    const view = big.subarray(10, 20);
    const { samples } = toStored([inst('X', [{ kind: 'pcm', rate: 44100, channels: 1, frames: 10, data: view }])]);
    const d = samples[0]!.data as PcmSample;
    expect(d.data.buffer.byteLength).toBe(20);
  });

  it('sets quieter samples louder', () => {
    expect(levelFor(inst('q', [pcm(0.05)]))).toBeGreaterThan(levelFor(inst('l', [pcm(0.5)])));
  });

  it('checks records read back', () => {
    const { sounds } = toStored([inst('A', [pcm(0.1)])]);
    expect(validMeta(sounds[0])).toBe(true);
    expect(validMeta({ ...sounds[0], id: 's-grand' })).toBe(false);
    expect(validMeta({ ...sounds[0], category: 'Nope' })).toBe(false);
    expect(validMeta({ ...sounds[0], regions: [{ sample: 5 }] })).toBe(false);
    expect(validMeta(null)).toBe(false);
  });

  it('formats sizes and categories', () => {
    expect(formatBytes(512)).toBe('512 bytes');
    expect(formatBytes(2_500_000)).toBe('2.5 MB');
    expect(formatBytes(3_200_000_000)).toBe('3.2 GB');
    expect(appCategory({ category: 'Choir & Pad', drums: false })).toBe('Pad');
    expect(appCategory({ category: 'Piano', drums: true })).toBe('Drum kits');
  });
});
