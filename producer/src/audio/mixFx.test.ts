import { describe, expect, it } from 'vitest';
import { masteringPreset } from './mastering/mastering';
import {
  DEFAULT_DUCK,
  FLAT_EQ,
  MASTER_PRESETS,
  TRACK_PRESETS,
  compressorAutoMakeup,
  delayRing,
  delaySeconds,
  duckDepth,
  duckGain,
  duckLength,
  duckSamples,
  duckShape,
  eqActive,
  eqResponse,
  fxActive,
  renameDuckSource,
  repairMixer,
  repairTrackFx,
  DUCK_MAX,
} from './mixFx';
import { MASTER_LIMITER } from './engine';

describe('mixer effects: data', () => {
  it('keeps nothing for a track or style without effects (old styles load unchanged)', () => {
    expect(repairTrackFx(undefined)).toBeUndefined();
    expect(repairTrackFx(null)).toBeUndefined();
    expect(repairTrackFx({})).toBeUndefined();
    expect(repairTrackFx('eq')).toBeUndefined();
    expect(repairTrackFx({ delay: 0 })).toBeUndefined();
    expect(repairMixer(undefined)).toBeUndefined();
    expect(repairMixer({ master: {} })).toBeUndefined();
    expect(fxActive(undefined)).toBe(false);
  });

  it('fills in missing values with the defaults and clamps the rest into range', () => {
    const fx = repairTrackFx({
      eq: { lowCut: 5, highCut: 1e9, lowGain: 99, midQ: 'x' },
      comp: { ratio: 100, attack: -4, on: false },
      drive: { amount: 2 },
      duck: { source: '  ', curve: 'wobble', sync: '1/3', amount: -1 },
      delay: 3,
    })!;
    expect(fx.eq).toEqual({ ...FLAT_EQ, lowCut: 20, highCut: 20000, lowGain: 15 });
    expect(fx.comp).toMatchObject({ on: false, ratio: 20, attack: 0.1, threshold: -18 });
    expect(fx.drive).toEqual({ on: true, amount: 1, mix: 1 });
    expect(fx.duck).toEqual({ ...DEFAULT_DUCK, amount: 0 });
    expect(fx.delay).toBe(1);
    const m = repairMixer({ delay: { time: '1/3', feedback: 5, lowCut: 3000, highCut: 1000, pingPong: 'yes' }, master: { glue: { threshold: -100 } } })!;
    expect(m.delay).toEqual({ time: '1/8d', feedback: 0.85, lowCut: 2000, highCut: 2000, pingPong: true });
    expect(m.master?.glue).toMatchObject({ on: true, threshold: -60, ratio: 2 });
    expect(m.master?.eq).toBeUndefined();
  });

  it('keeps the master’s mastering (repaired) and drops a broken one', () => {
    const m = repairMixer({ master: { mastering: { ...masteringPreset('warm'), target: -50 } } })!;
    expect(m.master?.mastering).toEqual({ ...masteringPreset('warm'), target: -20 });
    expect(repairMixer({ master: { mastering: 'loud' } })).toBeUndefined();
  });

  it('tells when an effect does anything', () => {
    expect(eqActive(FLAT_EQ)).toBe(false);
    expect(eqActive({ ...FLAT_EQ, lowCut: 30 })).toBe(true);
    expect(eqActive({ ...FLAT_EQ, lowCut: 30, on: false })).toBe(false);
    expect(fxActive({ eq: FLAT_EQ })).toBe(false);
    expect(fxActive({ delay: 0.1 })).toBe(true);
    expect(fxActive({ duck: { ...DEFAULT_DUCK, on: false } })).toBe(false);
    expect(fxActive({ duck: DEFAULT_DUCK })).toBe(true);
  });

  it('has presets that survive a save and load as they are', () => {
    for (const p of TRACK_PRESETS) expect(repairTrackFx(JSON.parse(JSON.stringify(p.fx))), p.id).toEqual(p.fx);
    for (const p of MASTER_PRESETS) expect(repairMixer({ master: JSON.parse(JSON.stringify(p.master)) })?.master, p.id).toEqual(p.master);
    expect(TRACK_PRESETS.map((p) => p.name)).toEqual(expect.arrayContaining(['EDM pump', 'Punchy drums', 'Wide pad', 'Vocal clean']));
  });

  it('follows a sidechain source to its new id', () => {
    const fx = { duck: { ...DEFAULT_DUCK, source: 'old' } };
    expect(renameDuckSource(fx, new Map([['old', 'new']]))?.duck?.source).toBe('new');
    expect(renameDuckSource(fx, new Map([['x', 'y']]))).toBe(fx);
    const kick = { duck: DEFAULT_DUCK };
    expect(renameDuckSource(kick, new Map([['kick', 'y']]))).toBe(kick);
  });
});

describe('mixer effects: the sidechain duck', () => {
  it('ducks with a quick attack, holds, and comes back over the release', () => {
    const s = duckShape({ attack: 10, hold: 20, release: 100, curve: 'linear', sync: 'off' }, 128);
    expect(s).toEqual({ attack: 0.01, hold: 0.02, release: 0.1, curve: 'linear' });
    expect(duckDepth(s, -0.001)).toBe(0);
    expect(duckDepth(s, 0)).toBe(0);
    expect(duckDepth(s, 0.005)).toBeCloseTo(Math.SQRT1_2, 5);
    expect(duckDepth(s, 0.01)).toBe(1);
    expect(duckDepth(s, 0.029)).toBe(1);
    expect(duckDepth(s, 0.08)).toBeCloseTo(0.5, 5);
    expect(duckDepth(s, 0.1301)).toBe(0);
    expect(duckLength(s)).toBeCloseTo(0.13, 10);
  });

  it('fits a synced duck to the beat: all the way back up as the next beat lands', () => {
    for (const tempo of [90, 128, 174]) {
      const beat = 60 / tempo;
      const s = duckShape({ ...DEFAULT_DUCK, sync: '1/4' }, tempo);
      expect(duckLength(s)).toBeCloseTo(beat, 9);
      expect(duckDepth(s, beat - 1e-4)).toBeLessThan(0.001);
      expect(duckLength(duckShape({ ...DEFAULT_DUCK, sync: '1/8' }, tempo))).toBeCloseTo(beat / 2, 9);
      expect(duckLength(duckShape({ ...DEFAULT_DUCK, sync: '1/2' }, tempo))).toBeCloseTo(beat * 2, 9);
    }
    // Never longer than a long song's pieces settle for, nor shorter than its attack and hold.
    expect(duckLength(duckShape({ ...DEFAULT_DUCK, attack: 50, hold: 450, release: 1500, sync: 'off' }, 120))).toBeLessThanOrEqual(DUCK_MAX);
    expect(duckLength(duckShape({ ...DEFAULT_DUCK, attack: 50, hold: 450, sync: '1/2' }, 20))).toBeLessThanOrEqual(DUCK_MAX);
    expect(duckShape({ ...DEFAULT_DUCK, hold: 300, sync: '1/8' }, 200).release).toBe(0.01);
    // A duck that drops at once would click: the attack is at least a millisecond.
    expect(duckShape({ ...DEFAULT_DUCK, attack: 0 }, 120).attack).toBe(0.001);
  });

  it('shapes the release by its curve', () => {
    const at = (curve: 'smooth' | 'linear' | 'swell' | 'snap') => duckDepth(duckShape({ attack: 1, hold: 0, release: 100, curve, sync: 'off' }, 120), 0.001 + 0.05);
    expect(at('linear')).toBeCloseTo(0.5, 5);
    expect(at('smooth')).toBeCloseTo(0.5, 5);
    expect(at('swell')).toBeGreaterThan(0.8);
    expect(at('snap')).toBeLessThan(0.2);
  });

  it('adds overlapping ducks up, but never past all the way down', () => {
    const s = duckShape({ attack: 1, hold: 0, release: 200, curve: 'linear', sync: 'off' }, 120);
    // One kick: halfway back after half the release.
    expect(duckGain(s, 0.8, [0], 0.101)).toBeCloseTo(1 - 0.8 * 0.5, 5);
    // A second kick during the first's release: back to full depth, and not deeper.
    expect(duckGain(s, 0.8, [0, 0.1], 0.102)).toBeCloseTo(0.2, 5);
    expect(duckGain(s, 1, [0, 0.1], 0.102)).toBe(0);
    // Untouched between ducks, and before the first kick.
    expect(duckGain(s, 0.8, [0, 0.5], 0.3)).toBe(1);
    expect(duckGain(s, 0.8, [0.5], 0.2)).toBe(1);
  });

  it('draws one duck as samples from its kick to silence', () => {
    const s = duckShape({ attack: 2, hold: 10, release: 50, curve: 'smooth', sync: 'off' }, 120);
    const d = duckSamples(s, 48000);
    expect(d.length).toBe(Math.ceil(duckLength(s) * 48000) + 1);
    expect(d[0]).toBe(0);
    expect(d[96]).toBeCloseTo(1, 5);
    expect(d[300]).toBe(1);
    expect(d[d.length - 1]).toBe(0);
    for (let i = 0; i < d.length; i++) expect(d[i]).toBeCloseTo(duckDepth(s, i / 48000), 6);
  });
});

describe('mixer effects: delay, compressor and EQ math', () => {
  it('times the delay to the tempo', () => {
    expect(delaySeconds('1/4', 120)).toBeCloseTo(0.5, 10);
    expect(delaySeconds('1/8d', 120)).toBeCloseTo(0.375, 10);
    expect(delaySeconds('1/8', 120)).toBeCloseTo(0.25, 10);
    expect(delaySeconds('1/16', 128)).toBeCloseTo(60 / 128 / 4, 10);
    expect(delaySeconds('1/4', 20)).toBe(2);
    // The echoes fade under −60 dB.
    const ring = delayRing({ time: '1/4', feedback: 0.5, lowCut: 200, highCut: 6000, pingPong: false }, 120);
    expect(ring).toBeGreaterThanOrEqual(0.5 * (Math.log(1e-3) / Math.log(0.5)));
    expect(delayRing({ time: '1/4', feedback: 0, lowCut: 200, highCut: 6000, pingPong: false }, 120)).toBe(0.5);
  });

  it('knows the makeup gain a browser compressor adds by itself (measured +2.31 dB for the master limiter)', () => {
    const db = 20 * Math.log10(compressorAutoMakeup(MASTER_LIMITER.threshold, MASTER_LIMITER.knee, MASTER_LIMITER.ratio));
    expect(db).toBeCloseTo(2.31, 1);
    // No compression, no makeup; more compression, more makeup.
    expect(compressorAutoMakeup(0, 0, 1)).toBeCloseTo(1, 5);
    expect(compressorAutoMakeup(-30, 6, 8)).toBeGreaterThan(compressorAutoMakeup(-10, 6, 2));
  });

  it('draws the EQ curve: flat, cuts at their frequency, bands where they are set', () => {
    const f = [20, 50, 100, 1000, 5000, 20000];
    for (const db of eqResponse(FLAT_EQ, f)) expect(Math.abs(db)).toBeLessThan(1e-6);
    const cut = eqResponse({ ...FLAT_EQ, lowCut: 100, highCut: 5000 }, [100, 1000, 5000, 25]);
    // A 24 dB/octave cut: −6 dB at its frequency, steep below.
    expect(cut[0]).toBeCloseTo(-6, 0);
    expect(Math.abs(cut[1]!)).toBeLessThan(0.3);
    expect(cut[2]).toBeCloseTo(-6, 0);
    expect(cut[3]).toBeLessThan(-40);
    const bell = eqResponse({ ...FLAT_EQ, midGain: 6, midFreq: 1000 }, [1000, 100, 10000]);
    expect(bell[0]).toBeCloseTo(6, 3);
    expect(Math.abs(bell[1]!)).toBeLessThan(0.5);
    const off = eqResponse({ ...FLAT_EQ, midGain: 6, on: false }, [1000]);
    expect(off[0]).toBe(0);
  });
});
