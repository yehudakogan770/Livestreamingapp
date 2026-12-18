// The synth preset library: counts, ids and names, and every preset rendered
// (reference renderer) to check it sounds, is not broken, sits at the bank's
// level and plays in tune.

import { describe, expect, it } from 'vitest';
import { SAMPLED } from '../sampled';
import { mtof } from '../voice';
import { ARCHETYPES, GROUPS } from './archetypes';
import { CATALOG } from './catalog.gen';
import { db, faults, hitLoudness, mono, noteLoudness, peak, pitchOf, centsOff } from './meter';
import { SYNTH_PARAMS, parsePatch, renderPreview, serializePatch } from './params';
import { renderNote, type SampleProvider } from './render';
import { SYNTH_PRESETS, presetsOf, slug, subsOf, type SynthPreset } from './presets';

const MIN_PER_GROUP = 200;

/**
 * Stand-in for the recorded layers (the masters are not in the repo): a looped,
 * soft saw at A4 at about the bank's level, played at the note's speed.
 */
const FAKE_RATE = 32000;
const FAKE = (() => {
  const n = 400 * 80; // 400 cycles of 80 samples (400 Hz)
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let k = 1; k <= 12; k++) v += Math.sin((2 * Math.PI * k * i) / 80) / k;
    x[i] = v * 0.12;
  }
  return x;
})();
const fakeLayers: SampleProvider = (_sound, pitch) => ({
  channels: [FAKE, FAKE],
  rate: FAKE_RATE,
  speed: mtof(pitch) / 400,
  loop: [0, FAKE.length],
  release: 0.2,
  oneLayer: false,
});

function pitchless(p: SynthPreset): boolean {
  const q = p.patch;
  if (p.group === 'FX & Risers' || p.group === 'Chords & Stabs' || (q.chord && q.chord.length > 1)) return true;
  if (q.lfo.some((l) => l.target === 'pitch' && l.depth > 60)) return true;
  if (q.osc.some((o) => o.fm && Math.abs(o.fm.ratio * 2 - Math.round(o.fm.ratio * 2)) > 0.01)) return true;
  if (q.osc.some((o) => o.wave === 'noise' && o.level > 0.3)) return true;
  if (q.pitch && Math.abs(q.pitch.semis) > 0 && (q.pitch.rise || q.pitch.time > 0.3)) return true;
  return false;
}

describe('synth preset library', () => {
  it('has at least 200 presets in every group, about 20 featured', () => {
    for (const g of GROUPS) {
      const list = presetsOf(g);
      expect(list.length, g).toBeGreaterThanOrEqual(MIN_PER_GROUP);
      const featured = list.filter((p) => p.featured).length;
      expect(featured, g).toBeGreaterThanOrEqual(15);
      expect(featured, g).toBeLessThanOrEqual(25);
      expect(subsOf(g).length, g).toBeGreaterThan(3);
    }
    expect(SYNTH_PRESETS.length).toBe(CATALOG.length);
  });

  it('has unique ids and names, apart from the recorded sounds', () => {
    const ids = new Set<string>();
    const names = new Set<string>();
    const sampledIds = new Set(SAMPLED.map((s) => s.id));
    const sampledNames = new Set(SAMPLED.map((s) => s.name.toLowerCase()));
    for (const p of SYNTH_PRESETS) {
      expect(p.id).toMatch(/^y-[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(p.id).toBe(`y-${slug(p.name)}`);
      expect(ids.has(p.id), p.id).toBe(false);
      expect(names.has(p.name.toLowerCase()), p.name).toBe(false);
      expect(sampledIds.has(p.id)).toBe(false);
      expect(sampledNames.has(p.name.toLowerCase()), p.name).toBe(false);
      ids.add(p.id);
      names.add(p.name.toLowerCase());
    }
  });

  it('has plain names (no emoji, no product names) and keyboard voices for export', () => {
    for (const p of SYNTH_PRESETS) {
      expect(p.name).toMatch(/^[A-Za-z0-9][A-Za-z0-9 &'.-]*$/);
      expect(p.name.length).toBeLessThanOrEqual(32);
      expect(p.match.program).toBeGreaterThanOrEqual(0);
      expect(p.match.program).toBeLessThanOrEqual(127);
      expect(p.match.msb).toBe(0);
      expect(p.level).toBeGreaterThan(0);
      for (const s of p.samples)
        expect(
          SAMPLED.some((x) => x.id === s),
          s,
        ).toBe(true);
    }
    for (const g of ['Brass', 'Strings', 'Bass'] as const) expect(presetsOf(g).every((p) => p.samples.length > 0)).toBe(true);
  });

  // Split in parts so no one test runs long; together they cover every preset.
  const SHORT_PARTS = 3;
  for (let part = 0; part < SHORT_PARTS; part++)
    it(`every preset sounds: not silent, no NaN, no DC, peak in bounds (short render, part ${part + 1} of ${SHORT_PARTS})`, () => {
      const bad: string[] = [];
      for (const p of SYNTH_PRESETS.filter((_, i) => i % SHORT_PARTS === part)) {
        const r = renderNote(p.patch, 60, 1, { sampleRate: 32000, seconds: 0.6, hold: 0.45, layers: fakeLayers });
        const f = faults(r);
        const pk = db(peak(r));
        // With the stand-in layers (steadier and louder than the real recordings) a layered preset may peak higher.
        if (f.nan || f.silent || f.dc > 0.25 || pk > (p.samples.length ? 12 : 6))
          bad.push(`${p.name}: nan ${f.nan} silent ${f.silent} dc ${f.dc.toFixed(2)} peak ${pk.toFixed(1)}`);
      }
      expect(bad).toEqual([]);
    }, 300_000);

  // Every 5th preset, split in parts so no one test runs long.
  const FULL_PARTS = 6;
  for (let part = 0; part < FULL_PARTS; part++)
    it(`presets sit at the bank level and play in tune (every 5th preset, full render, part ${part + 1} of ${FULL_PARTS})`, () => {
      const bad: string[] = [];
      const SR = 32000;
      SYNTH_PRESETS.forEach((p, i) => {
        if (i % 5 !== 0 || (i / 5) % FULL_PARTS !== part) return;
        const q = p.patch;
        const hold = Math.min(8.5, Math.max(1.4, q.amp.a + q.amp.d * (q.amp.s > 0.05 ? 0.5 : 0) + 0.8));
        // Level: at the middle of its range, where the library was leveled (-20 dB ear-weighted).
        const range = ARCHETYPES.get(p.archetype)!.range;
        const mid = Math.round((range[0] + range[1]) / 2);
        const r0 = renderNote(q, mid, 1, { sampleRate: SR, seconds: hold + 0.3, hold, layers: fakeLayers });
        const sustained = q.amp.s > 0.05;
        const from = Math.max(0, Math.round((hold - 1) * SR));
        const loud = sustained ? noteLoudness({ ...r0, left: r0.left.subarray(from), right: r0.right.subarray(from) }, false) : hitLoudness(r0);
        const l = db(loud);
        // Spiky sounds are turned down to keep their peaks under -1 dBFS (up to 8 dB). The recorded layers
        // are stand-ins here: their presets only need to be in the neighborhood.
        const [lo, hi] = p.samples.length ? [-30, -6] : [-29, -18.5];
        if (l > hi || l < lo) bad.push(`${p.name}: level ${l.toFixed(1)} dB`);
        if (db(peak(r0)) > (p.samples.length ? 6 : 0)) bad.push(`${p.name}: peak ${db(peak(r0)).toFixed(1)} dB`);
        // Pitch: at A4 (high sounds), C3 (MIDI 60, as on Yamaha keyboards) or C2 (MIDI 48, basses), inside the preset's range.
        const want =
          p.group === 'Synth Bass' || p.group === 'Bass' ? 48 : p.group === 'Synth Lead' || p.group === 'Keys & Bells' || p.group === 'Pluck' ? 69 : 60;
        const key = Math.max(range[0], Math.min(range[1], want));
        const r = key === mid ? r0 : renderNote(q, key, 1, { sampleRate: SR, seconds: hold + 0.3, hold, layers: fakeLayers });
        if (!pitchless(p)) {
          const at = Math.round(Math.min(hold * 0.6, 0.35) * SR);
          const f0 = pitchOf(mono(r, at, at + 8192), SR);
          if (f0 > 0) {
            const off = Math.min(
              Math.abs(centsOff(f0, mtof(key))),
              Math.abs(centsOff(f0, mtof(key - 7))),
              Math.abs(centsOff(f0, mtof(key - 12))),
              Math.abs(centsOff(f0, mtof(key + 12))),
            );
            if (off > 40) bad.push(`${p.name}: ${off.toFixed(0)} cents off at ${key}`);
          }
        }
      });
      expect(bad).toEqual([]);
    }, 600_000);
});

describe('synth parameters', () => {
  it('lists every parameter with a range and a default inside it', () => {
    const paths = new Set<string>();
    for (const s of SYNTH_PARAMS) {
      expect(paths.has(s.path), s.path).toBe(false);
      paths.add(s.path);
      if (s.type === 'number' || s.type === 'int') {
        expect(s.min).toBeLessThanOrEqual(s.default as number);
        expect(s.max).toBeGreaterThanOrEqual(s.default as number);
      }
      if (s.type === 'enum') expect(s.values).toContain(s.default);
    }
  });

  it('round-trips every preset through a preset file unchanged', () => {
    for (const p of SYNTH_PRESETS) {
      const file = JSON.parse(JSON.stringify(serializePatch(p.patch, p.name)));
      expect(parsePatch(file), p.name).toEqual(JSON.parse(JSON.stringify(p.patch)));
    }
  });

  it('clamps and fills a damaged preset, refuses a newer one', () => {
    const p = parsePatch({ osc: [{ wave: 'nope', level: 9, unison: 40 }], filter: { cutoff: -5 }, gain: NaN });
    expect(p.osc[0]).toMatchObject({ wave: 'saw', level: 1, unison: 16 });
    expect(p.filter.cutoff).toBe(20);
    expect(p.gain).toBe(1);
    expect(() => parsePatch({ format: 'lumora-synth', version: 99, patch: {} })).toThrow();
  });

  it('renders a preview without an AudioContext', () => {
    const p = presetsOf('Synth Lead')[0]!;
    const r = renderPreview(p.patch, 69, 300);
    expect(r.left.length).toBeGreaterThan(0.3 * 44100);
    expect(faults(r).silent).toBe(false);
  });
});
