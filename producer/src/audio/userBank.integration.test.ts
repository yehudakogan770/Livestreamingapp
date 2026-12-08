// Imported sounds in the bank, the engine and the export lookups (needs the
// bank.ts / sampler.ts / engine.ts / files.ts integration).

import { afterEach, describe, expect, it } from 'vitest';
import { SOUNDS, migrateVoice, soundDef } from './bank';
import { createEngine } from './engine';
import { FakeBufferSource, FakeContext, asContext } from './fakeAudio';
import { kitKeys, sampleState } from './sampler';
import { addUserSounds, deleteUserSound, isMissingUserSound, loadUserSounds, setUserSoundStore } from './userBank';
import { memoryStore } from '../store/userSounds';
import { soundMatch } from '../app/files';
import { sine } from '../formats/sounds/testFiles';
import type { Instrument } from '../formats/sounds/types';

const RATE = 22050;

function bass(): Instrument {
  return {
    name: 'Fretless',
    drums: false,
    category: 'Bass',
    program: 35,
    source: 'test',
    samples: [
      {
        kind: 'pcm',
        rate: RATE,
        channels: 1,
        frames: 4000,
        data: sine(55, RATE, 4000),
      },
      {
        kind: 'pcm',
        rate: RATE,
        channels: 1,
        frames: 4000,
        data: sine(110, RATE, 4000),
      },
    ],
    // Two velocity layers on the same keys with different roots.
    regions: [
      { sample: 0, lo: 0, hi: 127, vlo: 1, vhi: 64, root: 33, gain: 1, pan: 0 },
      {
        sample: 1,
        lo: 0,
        hi: 127,
        vlo: 65,
        vhi: 127,
        root: 45,
        gain: 1,
        pan: 0,
        loop: [1000, 3000],
      },
    ],
  };
}

afterEach(() => setUserSoundStore(null));

describe('imported sounds in the bank', () => {
  it('are listed, played with each layer’s own root, exported with their voice, and fall back when missing', async () => {
    setUserSoundStore(memoryStore());
    await loadUserSounds();
    const before = SOUNDS.length;
    const [m] = await addUserSounds([bass()]);
    const id = m!.id;
    expect(SOUNDS).toHaveLength(before + 1);
    expect(SOUNDS[SOUNDS.length - 1]).toMatchObject({
      id,
      name: 'Fretless',
      category: 'Bass',
      drums: false,
    });
    expect(migrateVoice(id)).toBe(id);
    expect(soundDef(id)!.id).toBe(id);
    expect(soundMatch(id)).toEqual({ program: 35, msb: 0, lsb: 0 });

    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    expect(e.sound(id)?.name).toBe('Fretless');
    await e.ready([id]);
    expect(sampleState(id)).toBe('ready');
    const play = (pitch: number, vel: number) => {
      const from = ctx.created.length;
      e.play('t', id, pitch, vel, 1, 0.5);
      return ctx.created.slice(from).find((n): n is FakeBufferSource => n instanceof FakeBufferSource)!;
    };
    expect(play(45, 40).playbackRate.value).toBeCloseTo(Math.pow(2, 12 / 12), 6);
    const loud = play(45, 120);
    expect(loud.playbackRate.value).toBe(1);
    expect(loud.loop).toBe(true);
    expect(loud.loopStart).toBeCloseTo(1000 / RATE, 6);

    // Deleted (or a style from another device): the closest built-in bass plays, and exports as it.
    await deleteUserSound(id);
    expect(SOUNDS).toHaveLength(before);
    expect(isMissingUserSound(id)).toBe(true);
    const fallback = soundDef(id)!;
    expect(fallback.category).toBe('Bass');
    expect(migrateVoice(id)).toBe(id);
    expect(soundMatch(id)).toEqual(fallback.match);
  });

  it('kits give their keys', async () => {
    setUserSoundStore(memoryStore());
    const kit: Instrument = {
      ...bass(),
      name: 'Kit',
      drums: true,
      category: 'Perc & Drum',
      regions: [
        {
          sample: 0,
          lo: 36,
          hi: 36,
          vlo: 1,
          vhi: 127,
          root: 36,
          gain: 1,
          pan: 0,
        },
        {
          sample: 1,
          lo: 38,
          hi: 38,
          vlo: 1,
          vhi: 127,
          root: 38,
          gain: 1,
          pan: 0,
        },
      ],
    };
    const [m] = await addUserSounds([kit]);
    expect(await kitKeys(m!.id)).toEqual([36, 38]);
    expect(SOUNDS.find((s) => s.id === m!.id)).toMatchObject({
      drums: true,
      category: 'Drum kits',
    });
  });
});
