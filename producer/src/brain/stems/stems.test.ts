import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeWav } from '../../formats/wav';
import { headHalo, loadStemModel, STEMS } from './stemModel';
import { SplitCancelled, splitStems, stemMasks, stereoWav, STEM_RATE, type SplitStem } from './splitStems';
import { STEM_GROUPS } from './stems';

const model = loadStemModel(new Uint8Array(readFileSync(resolve(__dirname, '../weights/stems.bin'))));
const SR = STEM_RATE;

function noise(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a ^= a << 13;
    a ^= a >>> 17;
    a ^= a << 5;
    return ((a >>> 0) / 4294967296) * 2 - 1;
  };
}

/** A made-up 4-second groove at 120 BPM, each instrument kept apart (left and right). */
function groove() {
  const n = SR * 4;
  const part = () => [new Float32Array(n), new Float32Array(n)] as const;
  const drums = part();
  const bass = part();
  const keys = part();
  const rnd = noise(3);
  const beat = SR / 2;
  for (let b = 0; b < 8; b++) {
    // Kick on every beat, a hi-hat between.
    let ph = 0;
    for (let i = 0; i < SR * 0.3; i++) {
      const t = i / SR;
      ph += (2 * Math.PI * (50 + 110 * Math.exp(-t * 30))) / SR;
      const v = Math.sin(ph) * Math.exp(-t * 20) * 0.6;
      drums[0][b * beat + i]! += v;
      drums[1][b * beat + i]! += v;
    }
    let lp = 0;
    for (let i = 0; i < SR * 0.06; i++) {
      const x = rnd();
      const hp = x - lp;
      lp += 0.5 * (x - lp);
      const v = hp * Math.exp((-i / SR) * 60) * 0.25;
      drums[0][b * beat + beat / 2 + i]! += v;
      drums[1][b * beat + beat / 2 + i]! += v;
    }
  }
  // A bass note an 8th long on every 8th (A1, then D2), buzzy like a synth bass.
  for (let e = 0; e < 16; e++) {
    const f = e < 8 ? 55 : 73.42;
    const at = (e * beat) / 2;
    for (let i = 0; i < beat / 2 - 200; i++) {
      const t = i / SR;
      let v = 0;
      for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
      v *= 0.2 * Math.min(1, t / 0.005) * Math.exp(-t * 2);
      bass[0][at + i]! += v;
      bass[1][at + i]! += v;
    }
  }
  // Held chords (A minor, then D minor) on a soft electric piano, wide.
  const chords = [
    [440, 523.25, 659.25],
    [293.66, 349.23, 440],
  ];
  for (let half = 0; half < 2; half++)
    for (const [ci, f] of chords[half]!.entries())
      for (let i = 0; i < SR * 2; i++) {
        const t = i / SR;
        const v = (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t) + 0.15 * Math.sin(6 * Math.PI * f * t)) * 0.07 * Math.exp(-t * 0.6);
        keys[0][half * SR * 2 + i]! += v * (ci === 0 ? 1.3 : 0.7);
        keys[1][half * SR * 2 + i]! += v * (ci === 0 ? 0.7 : 1.3);
      }
  const mix = part();
  for (const c of [0, 1] as const) for (let i = 0; i < n; i++) mix[c][i] = drums[c][i]! + bass[c][i]! + keys[c][i]!;
  return { mix, drums, bass, keys };
}

function channels(s: SplitStem): [Float32Array, Float32Array] {
  const n = s.pcm.length / 2;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    l[i] = s.pcm[i * 2]! / 32767;
    r[i] = s.pcm[i * 2 + 1]! / 32767;
  }
  return [l, r];
}

/** Signal-to-distortion ratio (dB) of `est` against `ref`, both channels. */
function sdr(ref: readonly Float32Array[], est: readonly Float32Array[]): number {
  let s = 0;
  let d = 0;
  for (let c = 0; c < 2; c++)
    for (let i = 0; i < ref[c]!.length; i++) {
      s += ref[c]![i]! ** 2;
      d += (ref[c]![i]! - est[c]![i]!) ** 2;
    }
  return 10 * Math.log10(s / d);
}

describe('stem model', () => {
  it('loads, small enough to ship, with its measured numbers', () => {
    const bytes = readFileSync(resolve(__dirname, '../weights/stems.bin')).length;
    expect(bytes).toBeLessThan(4_000_000);
    expect(model.meta.stems).toEqual([...STEMS]);
    expect(model.meta.edges.length).toBe(model.meta.bands + 1);
    expect(model.meta.sdr?.['model']?.drums).toBeGreaterThan(0);
  });

  it('has a head after the network, run a tile of frames at a time with the same masks as on the whole song at once', async () => {
    expect(model.head.length).toBeGreaterThan(0);
    const g = groove();
    const L = g.mix[0].subarray(0, SR * 2);
    const R = g.mix[1].subarray(0, SR * 2);
    const run = (tile: number) => stemMasks(model, L, R, () => {}, { cancelled: false }, tile);
    const whole = await run(1e6);
    for (const tile of [headHalo(model), 37, 64]) {
      const { masks } = await run(tile);
      let worst = 0;
      for (let i = 0; i < masks.length; i++) worst = Math.max(worst, Math.abs(masks[i]! - whole.masks[i]!));
      expect(worst).toBeLessThan(1e-5);
    }
  });
});

describe('splitting stems', () => {
  const g = groove();
  let stems: SplitStem[] = [];
  it('splits a groove into drums, bass and everything else', async () => {
    stems = await splitStems(model, g.mix[0], g.mix[1], STEM_GROUPS);
    expect(stems.map((s) => s.name)).toEqual(['Drums', 'Bass', 'Everything else']);
    for (const s of stems) expect(s.pcm.length).toBe(g.mix[0].length * 2);
    const [d, b, rest] = stems.map(channels);
    // Each stem is clearly closer to its own instrument than the whole mix is (SDR, dB).
    const pairs: [readonly Float32Array[], Float32Array[]][] = [
      [g.drums, d!],
      [g.bass, b!],
      [g.keys, rest!],
    ];
    for (const [ref, est] of pairs) {
      expect(sdr(ref, est)).toBeGreaterThan(2);
      expect(sdr(ref, est)).toBeGreaterThan(sdr(ref, g.mix) + 3);
    }
  });

  it('adds back up to the song', () => {
    const parts = stems.map(channels);
    const sum = [0, 1].map((c) => g.mix[c]!.map((_, i) => parts.reduce((a, p) => a + p[c]![i]!, 0)));
    expect(sdr(g.mix, sum)).toBeGreaterThan(35);
  });

  it('stops when cancelled', async () => {
    await expect(splitStems(model, g.mix[0], g.mix[1], STEM_GROUPS, () => {}, { cancelled: true })).rejects.toBeInstanceOf(SplitCancelled);
  });

  it('writes stems as stereo WAV files', () => {
    const wav = stereoWav(stems[0]!.pcm, SR);
    const back = decodeWav(wav);
    expect(back.sampleRate).toBe(SR);
    expect(back.channels.length).toBe(2);
    const [l] = channels(stems[0]!);
    for (let i = 0; i < 2000; i += 97) expect(back.channels[0]![i]!).toBeCloseTo(l![i]!, 3);
  });
});
