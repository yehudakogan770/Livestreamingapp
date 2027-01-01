import { describe, expect, it } from 'vitest';
import { GRAIN_PRESETS } from './grainPresets';
import { parsePatch, renderPreview, serializePatch } from './params';
import { grainSource, parseSynthSource } from './grainSources';
import { synthPreset } from './presets';
import { modTargets, targetInfo } from './mod';

const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

describe('granular presets', () => {
  it('has 12-16 presets with plain names, each from a sound of the app', () => {
    expect(GRAIN_PRESETS.length).toBeGreaterThanOrEqual(12);
    expect(GRAIN_PRESETS.length).toBeLessThanOrEqual(16);
    expect(new Set(GRAIN_PRESETS.map((p) => p.name)).size).toBe(GRAIN_PRESETS.length);
    for (const p of GRAIN_PRESETS) {
      expect(p.name).toMatch(/^[A-Z][a-z]+( [A-Z][a-z]+)*$/);
      const s = parseSynthSource(p.patch.grain!.source);
      expect(s, p.name).not.toBeNull();
      expect(synthPreset(s!.preset), p.patch.grain!.source).toBeDefined();
      for (const r of p.patch.mod ?? []) expect(targetInfo(r.target), r.target).toBeDefined();
    }
  });

  it('each one sounds, stays under full scale, and reads back from its file the same', () => {
    for (const p of GRAIN_PRESETS) {
      expect(grainSource(p.patch.grain!.source), p.name).toBeDefined();
      const r = renderPreview(p.patch, 60, 1500, { sampleRate: 22050 });
      const level = Math.max(rms(r.left), rms(r.right));
      const peak = [...r.left, ...r.right].reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      console.log(`${p.name}: rms ${level.toFixed(3)} peak ${peak.toFixed(3)}`);
      expect(level, p.name).toBeGreaterThan(0.02);
      expect(peak, p.name).toBeLessThan(1);
      expect(parsePatch(JSON.parse(JSON.stringify(serializePatch(p.patch))))).toEqual(p.patch);
    }
  });

  it('lists the granular targets for the matrix only when the patch has grains', () => {
    const p = GRAIN_PRESETS[0]!.patch;
    expect(modTargets(p).some((t) => t.key === 'grain.size')).toBe(true);
    expect(modTargets({ ...p, grain: undefined }).some((t) => t.key.startsWith('grain.'))).toBe(false);
  });
});
