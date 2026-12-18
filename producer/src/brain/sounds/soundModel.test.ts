import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SOUNDS } from '../../audio/bank';
import { hearInstrument } from './hearInstrument';
import { SOUND_FEATURES, soundFeatures } from './soundFeatures';
import { CLASS_CATEGORY, classOfDrumKey, hearSound, isDrumClass, loadSoundModel, soundsLike, SOUND_CLASSES } from './soundModel';
import { ANALYSIS_RATE } from './songAnalysis';
import { chordTone, hat, kick, snare } from './testAudio';

/** A bright note that swells in (a synth string or brass). */
const saw = (f: number) =>
  new Float32Array(Math.round(ANALYSIS_RATE * 1.5)).map((_, i) => {
    const t = i / ANALYSIS_RATE;
    let v = 0;
    for (let h = 1; h < 12; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
    return v * 0.2 * Math.min(1, t / 0.3);
  });

const model = loadSoundModel(new Uint8Array(readFileSync(resolve(__dirname, '../weights/sounds.bin'))));

describe('sound features', () => {
  it('are the same for a quiet and a loud copy', () => {
    const a = soundFeatures(kick(), ANALYSIS_RATE);
    const b = soundFeatures(
      kick().map((x) => x * 0.2),
      ANALYSIS_RATE,
    );
    expect(a.length).toBe(SOUND_FEATURES);
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 1));
  });
});

describe('sound model', () => {
  it('has 17 kinds, each with a keyboard category', () => {
    expect(SOUND_CLASSES).toHaveLength(17);
    for (const c of SOUND_CLASSES) expect(CLASS_CATEGORY[c]).toBeTruthy();
    expect(classOfDrumKey(36)).toBe('kick');
    expect(classOfDrumKey(46)).toBe('cymbal');
  });

  it('keeps its held-out accuracy', () => {
    expect(model.meta.eval?.drumHits).toBeGreaterThan(0.9);
    expect(model.meta.eval?.instruments).toBeGreaterThan(0.6);
  });

  it('tells drum hits from notes', () => {
    expect(isDrumClass(hearSound(model, kick(), ANALYSIS_RATE).kind)).toBe(true);
    expect(isDrumClass(hearSound(model, snare(), ANALYSIS_RATE).kind)).toBe(true);
    expect(isDrumClass(hearSound(model, hat(), ANALYSIS_RATE).kind)).toBe(true);
    expect(isDrumClass(hearSound(model, chordTone([60, 64, 67], 1.5, 0.3), ANALYSIS_RATE).kind)).toBe(false);
    expect(isDrumClass(hearSound(model, saw(220), ANALYSIS_RATE).kind)).toBe(false);
  });

  it('finds pianos like a piano', () => {
    const piano = model.index.find((e) => e.id === 's-grand')!;
    const near = soundsLike(model, piano.vec, 6, 's-grand').map((x) => SOUNDS.find((s) => s.id === x.id)?.category);
    expect(near.filter((c) => c === 'Piano' || c === 'Keys').length).toBeGreaterThanOrEqual(3);
  });

  it('listens to an imported instrument', async () => {
    const tone = saw(220);
    const data = Int16Array.from(tone, (x) => Math.round(x * 32767));
    const inst = {
      regions: [{ sample: 0, lo: 0, hi: 127, vlo: 1, vhi: 127, root: 57, gain: 1, pan: 0 }],
      samples: [{ kind: 'pcm' as const, rate: ANALYSIS_RATE, channels: 1, frames: data.length, data }],
    };
    const h = (await hearInstrument(model, inst))!;
    expect(isDrumClass(h.kind)).toBe(false);
    expect(h.vec).toHaveLength(32);
  });
});
