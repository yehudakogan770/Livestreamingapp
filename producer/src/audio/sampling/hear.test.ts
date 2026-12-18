import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isDrumClass, loadSoundModel } from '../../brain/sounds/soundModel';
import { hat, kick, snare } from '../../brain/sounds/testAudio';
import { ANALYSIS_RATE } from '../../brain/sounds/songAnalysis';
import { defaultDoc } from '../../formats/sounds/samplerDoc';
import { hearSlices, kitFromHeard } from './hear';

const model = loadSoundModel(new Uint8Array(readFileSync(resolve(__dirname, '../../brain/weights/sounds.bin'))));

describe('naming slices by sound', () => {
  it('names repeats in turn and puts each kind on its drum key', () => {
    const k = kitFromHeard([
      { kind: 'kick', sure: 0.9 },
      { kind: 'snare', sure: 0.8 },
      { kind: 'kick', sure: 0.7 },
      { kind: 'hat', sure: 0.9 },
      { kind: 'piano', sure: 0.9 },
    ]);
    expect(k.names).toEqual(['Kick', 'Snare', 'Kick 2', 'Hat', 'Piano']);
    expect(k.keys).toEqual([36, 38, 35, 42, 37]);
  });

  it('keeps the name and key of a slice it is not sure about, and never uses a key twice', () => {
    const k = kitFromHeard([{ kind: 'kick', sure: 0.9 }, { kind: 'snare', sure: 0.1 }, null], ['', 'My hit', 'Third'], [40, 36, 36]);
    expect(k.names).toEqual(['Kick', 'My hit', 'Third']);
    expect(k.keys[1]).toBe(36);
    expect(k.keys[0]).toBe(35);
    expect(new Set(k.keys).size).toBe(3);
  });

  it('hears the kick, snare and hat of a recording', () => {
    const rate = ANALYSIS_RATE;
    const gap = Math.round(rate * 0.5);
    const x = new Float32Array(gap * 3);
    [kick(), snare(), hat()].forEach((h, i) => x.set(h.subarray(0, gap), i * gap));
    const src = { rate, channels: [x] };
    const doc = { ...defaultDoc(x.length, rate, 'Test'), markers: [gap, gap * 2] };
    const heard = hearSlices(model, src, doc);
    // The made-up hat is short noise; the model only promises it is a drum hit.
    expect(heard.slice(0, 2).map((h) => h?.kind)).toEqual(['kick', 'snare']);
    expect(isDrumClass(heard[2]!.kind)).toBe(true);
    const kit = kitFromHeard(heard);
    expect(kit.names.slice(0, 2)).toEqual(['Kick', 'Snare']);
    expect(kit.keys.slice(0, 2)).toEqual([36, 38]);
  });
});
