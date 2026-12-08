// The EDM drum kits: registry and manifest (docs/producer-samples/edm-kits-manifest.json).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SAMPLED } from '../sampled';
import { EDM_KITS, EDM_KITS_MANIFEST, UPGRADED_KITS } from './edmKits';

const DIR = join(__dirname, '../../../../docs/producer-samples');

interface Layer {
  vel: number;
  vlo: number;
  vhi: number;
  file: string;
  frames: number;
  ch: number;
}
interface Zone {
  root: number;
  lo: number;
  hi: number;
  layers: Layer[];
}
interface Entry {
  id: string;
  kind: string;
  name: string;
  program: number;
  zones: Zone[];
}

const manifest = JSON.parse(readFileSync(join(DIR, EDM_KITS_MANIFEST), 'utf8')) as { format: number; sampleRate: number; bytes: number; sounds: Entry[] };

describe('EDM drum kits', () => {
  it('has at least 15 new kits with their own ids, plus the upgraded kits of the bank', () => {
    expect(EDM_KITS.length).toBeGreaterThanOrEqual(15);
    const sampled = new Set(SAMPLED.map((s) => s.id));
    const ids = new Set<string>();
    for (const k of EDM_KITS) {
      expect(k.id).toMatch(/^s-kit-[a-z0-9-]+$/);
      expect(sampled.has(k.id), k.id).toBe(false);
      expect(ids.has(k.id)).toBe(false);
      ids.add(k.id);
      expect(k.drums).toBe(true);
      expect(k.match.msb).toBe(127);
      expect(k.tags).toContain('edm');
    }
    for (const id of UPGRADED_KITS) expect(sampled.has(id), id).toBe(true);
    const names = new Set([...SAMPLED, ...EDM_KITS].map((s) => s.name));
    expect(names.size).toBe(SAMPLED.length + EDM_KITS.length);
  });

  it('has a valid format-1 manifest with every kit', () => {
    expect(manifest.format).toBe(1);
    expect(manifest.sampleRate).toBe(44100);
    expect(manifest.bytes).toBeLessThan(25e6);
    const ids = manifest.sounds.map((s) => s.id);
    for (const k of [...EDM_KITS.map((k) => k.id), ...UPGRADED_KITS]) expect(ids, k).toContain(k);
    for (const s of manifest.sounds) expect(s.kind).toBe('drums');
  });

  it('maps every General MIDI drum key (and the extras 25-83) in every kit', () => {
    for (const s of manifest.sounds) {
      const keys = new Set(s.zones.map((z) => z.root));
      for (let k = 27; k <= 83; k++) expect(keys.has(k), `${s.id} key ${k}`).toBe(true);
      expect(keys.has(25), `${s.id} key 25`).toBe(true);
    }
  });

  it('covers velocity 1-127 on every key, with three layers on kick, snare, clap and closed hi-hat', () => {
    for (const s of manifest.sounds) {
      for (const z of s.zones) {
        expect(z.lo).toBe(z.root);
        expect(z.hi).toBe(z.root);
        const layers = [...z.layers].sort((a, b) => a.vlo - b.vlo);
        expect(layers[0]!.vlo, `${s.id} ${z.root}`).toBe(1);
        expect(layers[layers.length - 1]!.vhi).toBe(127);
        for (let i = 1; i < layers.length; i++) expect(layers[i]!.vlo).toBe(layers[i - 1]!.vhi + 1);
        if ([36, 38, 39, 42].includes(z.root)) expect(layers.length, `${s.id} ${z.root}`).toBe(3);
        for (const l of layers) {
          expect(l.frames).toBeGreaterThan(100);
          expect([1, 2]).toContain(l.ch);
        }
      }
    }
  });

  it('has every file it names', () => {
    const files = new Set(manifest.sounds.flatMap((s) => s.zones.flatMap((z) => z.layers.map((l) => l.file))));
    for (const f of files) expect(existsSync(join(DIR, f)), f).toBe(true);
  });
});
