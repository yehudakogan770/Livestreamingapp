// Replace drums' reading (drumReplace.ts) on a made-up loop whose every hit is
// known: found on the right row, to the millisecond, off the grid too, and
// with loud and soft hits told apart.

import { describe, expect, it } from 'vitest';
import { ANALYSIS_RATE } from '../sounds/songAnalysis';
import { chordTone, hat, kick, mixAt, snare } from '../sounds/testAudio';
import { levelVelocity, readDrumHits, refineOnset, type ReplaceRow } from './drumReplace';

const R = ANALYSIS_RATE;

/** Two bars at `bpm`, off-beat 16ths late by `swing` of a 16th: kick on the beats, snare on 2 and 4, hats on the 8ths (every other one soft). */
function loop(bpm: number, swing: number): { x: Float32Array; hits: { at: number; row: ReplaceRow; soft?: boolean }[] } {
  const step = 60 / bpm / 4;
  const bars = 2;
  const x = new Float32Array(Math.ceil((bars * 16 * step + 0.6) * R));
  const hits: { at: number; row: ReplaceRow; soft?: boolean }[] = [];
  const K = kick();
  const S = snare();
  const H = hat();
  for (let s = 0; s < bars * 16; s++) {
    // Each 16th a little early or late, as played (up to ±4 ms), the off-beats swung.
    const at = 0.1 + s * step + (s % 2 ? swing * step : 0) + 0.004 * Math.sin(s * 2.3);
    if (s % 4 === 0) {
      mixAt(x, K, at);
      hits.push({ at, row: 'kick' });
    }
    if (s % 8 === 4) {
      mixAt(x, S, at);
      hits.push({ at, row: 'snare' });
    }
    if (s % 2 === 0) {
      const soft = s % 4 === 2;
      mixAt(x, H, at, soft ? 0.3 : 1);
      hits.push({ at, row: 'hat', soft });
    }
  }
  return { x, hits };
}

describe('replace drums: reading the hits', () => {
  it('finds each kick, snare and hat to the millisecond, swung and off the grid', async () => {
    for (const [bpm, swing] of [
      [124, 0],
      [96, 0.2],
    ] as const) {
      const { x, hits } = loop(bpm, swing);
      const read = await readDrumHits(x, R);
      expect(read.sound).toBe('drums');
      for (const row of ['kick', 'snare', 'hat'] as const) {
        const want = hits.filter((h) => h.row === row);
        const got = read.hits.filter((h) => h.row === row);
        const errs = want.map((w) => Math.min(...got.map((g) => Math.abs(g.at - w.at))));
        const found = errs.filter((e) => e < 0.03).length;
        expect(found / want.length, `${row} at ${bpm}`).toBeGreaterThanOrEqual(0.9);
        // No more than one extra hit in ten.
        expect(got.length, `${row} extra at ${bpm}`).toBeLessThanOrEqual(Math.ceil(want.length * 1.1));
        const close = errs.filter((e) => e < 0.03).sort((a, b) => a - b);
        expect(close[Math.floor(close.length / 2)]!, `${row} median at ${bpm}`).toBeLessThan(0.002);
        expect(close[Math.floor(close.length * 0.9)]!, `${row} p90 at ${bpm}`).toBeLessThan(0.005);
      }
    }
  });

  it('gives soft hits a lower level and velocity than loud ones', async () => {
    const { x, hits } = loop(120, 0);
    const read = await readDrumHits(x, R);
    const hatsAt = (soft: boolean) =>
      hits
        .filter((h) => h.row === 'hat' && !!h.soft === soft)
        .map((w) => read.hits.find((g) => g.row === 'hat' && Math.abs(g.at - w.at) < 0.03))
        .filter((g) => g !== undefined);
    const loud = hatsAt(false);
    const soft = hatsAt(true);
    expect(loud.length).toBeGreaterThan(4);
    expect(soft.length).toBeGreaterThan(4);
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    // 0.3 of the loudness is about 10 dB down.
    expect(avg(loud.map((h) => h.level)) - avg(soft.map((h) => h.level))).toBeGreaterThan(6);
    expect(Math.max(...soft.map((h) => h.velocity))).toBeLessThan(Math.min(...loud.map((h) => h.velocity)));
    for (const h of read.hits) expect(h.level).toBeLessThanOrEqual(0);
  });

  it('says when a clip is notes, not drums', async () => {
    const x = new Float32Array(R * 3);
    mixAt(x, chordTone([57, 60, 64], 1.4), 0.1);
    mixAt(x, chordTone([53, 57, 60], 1.4), 1.5);
    expect((await readDrumHits(x, R)).sound).toBe('tonal');
  });

  it('finds an onset within half a millisecond after a loud tail', () => {
    const rate = 44100;
    const x = new Float32Array(rate / 2);
    // A ringing tail, then a burst starting at sample 10000.
    for (let i = 0; i < x.length; i++) {
      x[i] = 0.3 * Math.sin(i * 0.9) * Math.exp(-i / 4000);
      if (i >= 10000) x[i]! += Math.sin(i * 1.7) * Math.exp(-(i - 10000) / 800);
    }
    const r = refineOnset(x, rate, 10000 / rate + 0.006);
    expect(Math.abs(r.at - 10000)).toBeLessThanOrEqual(22);
  });

  it('maps loudness to velocity: the loudest 127, quieter lower, never under 1', () => {
    expect(levelVelocity(0)).toBe(127);
    expect(levelVelocity(-20)).toBeLessThan(80);
    expect(levelVelocity(-20)).toBeGreaterThan(50);
    expect(levelVelocity(-100)).toBe(1);
  });
});
