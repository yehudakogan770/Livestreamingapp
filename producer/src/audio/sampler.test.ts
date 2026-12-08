import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEngine } from './engine';
import { FakeBiquad, FakeBufferSource, FakeContext, asContext } from './fakeAudio';
import { FAKE_DELAY, FAKE_RATE, fakeSource } from './fakeSamples';
import { SAMPLED } from './sampled';
import { type Manifest, sampleState, setSampleSource } from './sampler';

afterEach(() => setSampleSource(null));

function notes(ctx: FakeContext, from: number): FakeBufferSource[] {
  return ctx.created.slice(from).filter((n): n is FakeBufferSource => n instanceof FakeBufferSource);
}

describe('sampler', () => {
  it('loads a sound on first use, once, and plays nothing until it is in', async () => {
    const src = fakeSource({ delay: 1 });
    setSampleSource(src);
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    const from = ctx.created.length;
    e.noteOn('t', 's-grand', 60, 100, 0).stop(1);
    expect(notes(ctx, from)).toHaveLength(0);
    expect(sampleState('s-grand')).toBe('loading');
    await e.ready(['s-grand', 'piano-grand']);
    expect(sampleState('s-grand')).toBe('ready');
    const files = src.fetched.length;
    expect(files).toBe(21 * 2);
    await e.ready(['s-grand']);
    expect(src.fetched.length).toBe(files);
    e.noteOn('t', 's-grand', 60, 100, 0).stop(1);
    expect(notes(ctx, from)).toHaveLength(1);
  });

  it('picks the zone for the key and the layer for the velocity, pitched by rate', async () => {
    setSampleSource(fakeSource());
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    await e.ready(['s-guitar-nylon']);
    const play = (pitch: number, vel: number) => {
      const from = ctx.created.length;
      e.play('t', 's-guitar-nylon', pitch, vel, 1, 0.5);
      return notes(ctx, from)[0]!;
    };
    const soft = play(61, 40);
    const loud = play(61, 120);
    // Zone 60 (59-61), one semitone up.
    expect(soft.playbackRate.value).toBeCloseTo(Math.pow(2, 1 / 12), 6);
    expect(soft.buffer!.numberOfChannels).toBe(1);
    expect(loud.buffer!.numberOfChannels).toBe(2);
    // Below the lowest zone: the lowest, stretched down.
    expect(play(24, 100).playbackRate.value).toBeCloseTo(Math.pow(2, -1), 6);
    // Starts past the decoder's delay.
    expect(soft.offset).toBeGreaterThan((FAKE_DELAY - 50) / FAKE_RATE);
    expect(soft.offset).toBeLessThan((FAKE_DELAY + 5) / FAKE_RATE);
  });

  it('loops between the loop points, moved by the decoder delay', async () => {
    setSampleSource(fakeSource());
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    await e.ready(['s-strings']);
    const from = ctx.created.length;
    e.noteOn('t', 's-strings', 60, 100, 1);
    const src = notes(ctx, from)[0]!;
    expect(src.loop).toBe(true);
    expect(src.loopStart).toBeCloseTo(1 + src.offset, 9);
    expect(src.loopEnd).toBeCloseTo(2.5 + src.offset, 9);
  });

  it('darkens soft notes of a sound recorded at one strength only', async () => {
    const one = fakeSource();
    const m = await one.manifest();
    for (const s of m.sounds) for (const z of s.zones) z.layers = [{ ...z.layers[1]!, vlo: 1, vhi: 127 }];
    setSampleSource({ ...one, manifest: async () => m });
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    await e.ready(['s-flute']);
    let from = ctx.created.length;
    e.play('t', 's-flute', 72, 40, 1, 0.5);
    const filter = ctx.created.slice(from).find((n): n is FakeBiquad => n instanceof FakeBiquad);
    expect(filter?.type).toBe('lowpass');
    expect(filter!.frequency.value).toBeLessThan(8000);
    from = ctx.created.length;
    e.play('t', 's-flute', 72, 127, 1, 0.5);
    expect(ctx.created.slice(from).some((n) => n instanceof FakeBiquad)).toBe(false);
  });

  it('stays silent when the samples cannot be loaded, and tries again later', async () => {
    setSampleSource(fakeSource({ fail: true }));
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    await expect(e.ready(['s-grand'])).resolves.toBeUndefined();
    expect(sampleState('s-grand')).toBe('failed');
    const from = ctx.created.length;
    expect(() => e.noteOn('t', 's-grand', 60, 100, 0).stop(1)).not.toThrow();
    expect(notes(ctx, from)).toHaveLength(0);
    // Back online: one failed file fails the sound, the rest loads next time.
    setSampleSource(fakeSource({ fail: (p) => p === 's-grand/60-60.mp3' }));
    await e.ready(['s-grand']);
    expect(sampleState('s-grand')).toBe('failed');
    setSampleSource(fakeSource());
    await e.ready(['s-grand']);
    expect(sampleState('s-grand')).toBe('ready');
  });

  it('loads samples with the context it is given (an offline render)', async () => {
    setSampleSource(fakeSource());
    const ctx = new FakeContext(48000);
    const e = createEngine(asContext(ctx));
    e.preload(['s-kit-808', 'kit-trap', 'nope']);
    await e.ready(['s-kit-808']);
    expect(sampleState('s-kit-808')).toBe('ready');
    expect(sampleState('nope')).toBe('none');
  });
});

// ---- The real sample pack, when it has been made (python3 producer/tools/make-samples.py) ----

const PACK = join(__dirname, '../../../docs/producer-samples');
/** The masters are not committed: checked only where they have been made. */
const HQ = join(__dirname, '../../tools/out/hq');
const HQ_MADE = existsSync(join(HQ, 'manifest.json'));

const PACKED = existsSync(join(PACK, 'manifest.json'));

describe.skipIf(!PACKED)('sample pack', () => {
  const read = (name: string) => JSON.parse(readFileSync(join(PACK, name), 'utf8')) as Manifest;
  const m = (PACKED ? read('manifest.json') : { sounds: [] }) as Manifest;
  // The EDM pack (make-edm.py) is a second manifest in the same format, merged by the sampler.
  if (PACKED && existsSync(join(PACK, 'edm-manifest.json'))) m.sounds = [...m.sounds, ...read('edm-manifest.json').sounds];
  // So is the Pro pack of multi-sampled recordings (make-pro.py).
  if (PACKED && existsSync(join(PACK, 'pro-manifest.json'))) m.sounds = [...m.sounds, ...read('pro-manifest.json').sounds];
  // And the Variations pack of layers and variations of those sounds (make-variations.py).
  if (PACKED && existsSync(join(PACK, 'var-manifest.json'))) m.sounds = [...m.sounds, ...read('var-manifest.json').sounds];

  it('has every sound of the bank, and only those', () => {
    expect(m.format).toBe(1);
    expect(m.sampleRate).toBe(44100);
    const ids = new Set(m.sounds.map((s) => s.id));
    for (const s of SAMPLED) expect(ids.has(s.id), s.id).toBe(true);
    for (const id of ids) expect(SAMPLED.some((s) => s.id === id), id).toBe(true);
    expect(existsSync(join(PACK, 'LICENSE.txt'))).toBe(true);
    expect(readFileSync(join(PACK, 'LICENSE.txt'), 'utf8')).toContain('MIT');
  });

  it('ships the credits the Pro pack needs (the Salamander piano is CC BY)', () => {
    if (!m.sounds.some((s) => s.id.startsWith('s-pro-'))) return;
    const credits = readFileSync(join(PACK, 'PRO-CREDITS.md'), 'utf8');
    expect(credits).toContain('Alexander Holm');
    expect(credits).toContain('CC BY 3.0');
    for (const s of m.sounds.filter((x) => x.id.startsWith('s-pro-'))) expect(credits, s.id).toContain(SAMPLED.find((x) => x.id === s.id)!.name);
  });

  it('ships the credits of the Variations pack, naming every voice and its sources', () => {
    if (!m.sounds.some((s) => s.id.startsWith('s-var-'))) return;
    const credits = readFileSync(join(PACK, 'VAR-CREDITS.md'), 'utf8');
    expect(credits).toContain('Alexander Holm');
    expect(credits).toContain('CC BY 3.0');
    expect(credits).toContain('MIT');
    for (const s of m.sounds.filter((x) => x.id.startsWith('s-var-'))) expect(credits, s.id).toContain(SAMPLED.find((x) => x.id === s.id)!.name);
  });

  it('keeps the Variations pack small: its MP3 files under 80 MB together, a kit reusing the files of other kits', () => {
    const vars = m.sounds.filter((x) => x.id.startsWith('s-var-'));
    if (!vars.length) return;
    let bytes = 0;
    for (const s of vars)
      for (const z of s.zones)
        for (const l of z.layers) {
          if (s.kind === 'drums') expect(l.file.startsWith(`${s.id}/`), l.file).toBe(false);
          else {
            expect(l.file.startsWith(`${s.id}/`), l.file).toBe(true);
            bytes += statSync(join(PACK, l.file)).size;
          }
        }
    expect(bytes).toBeLessThan(80e6);
    // Arranger-style layers and variations: many of them, each in the bank under its own name.
    expect(vars.length).toBeGreaterThanOrEqual(40);
    const names = SAMPLED.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('gives the Pro sounds several velocity layers and keeps every file under 50 MB', () => {
    for (const s of m.sounds.filter((x) => x.id.startsWith('s-pro-'))) {
      const most = Math.max(...s.zones.map((z) => z.layers.length));
      if (s.id === 's-pro-grand') expect(most, s.id).toBeGreaterThanOrEqual(5);
      if (s.id === 's-pro-kit') expect(s.zones.find((z) => z.lo === 38)!.layers.length, s.id).toBeGreaterThanOrEqual(5);
      for (const z of s.zones) for (const l of z.layers) expect(l.frames * l.ch * 2, l.file).toBeLessThan(50e6);
    }
  });

  it('covers every key and velocity, with files that exist and sane loops', () => {
    for (const s of m.sounds) {
      const drums = s.kind === 'drums';
      expect(s.zones.length, s.id).toBeGreaterThan(0);
      if (!drums) {
        expect(s.zones[0]!.lo, s.id).toBe(0);
        expect(s.zones[s.zones.length - 1]!.hi, s.id).toBe(127);
      }
      for (let i = 0; i < s.zones.length; i++) {
        const z = s.zones[i]!;
        expect(z.lo, s.id).toBeLessThanOrEqual(z.hi);
        if (!drums && i > 0) expect(z.lo, s.id).toBe(s.zones[i - 1]!.hi + 1);
        expect(z.layers[0]!.vlo, `${s.id} ${z.root}`).toBe(1);
        expect(z.layers[z.layers.length - 1]!.vhi, `${s.id} ${z.root}`).toBe(127);
        for (let j = 0; j < z.layers.length; j++) {
          const l = z.layers[j]!;
          if (j > 0) expect(l.vlo).toBe(z.layers[j - 1]!.vhi + 1);
          expect(existsSync(join(PACK, l.file)), l.file).toBe(true);
          if (HQ_MADE) expect(existsSync(join(HQ, l.master!)), l.master).toBe(true);
          expect(l.frames).toBeGreaterThan(100);
          if (l.loop) {
            expect(s.kind, s.id).toBe('sustain');
            expect(l.loop[0]).toBeGreaterThan(0);
            expect(l.loop[1] - l.loop[0], `${l.file} loop`).toBeGreaterThan(0.5 * 44100);
            expect(l.loop[1]).toBeLessThan(l.frames);
          }
        }
      }
    }
  });

  it('gives the kits the General MIDI keys and the effects keys that have a sound', () => {
    const std = m.sounds.find((s) => s.id === 's-kit-standard')!;
    const keys = new Set(std.zones.map((z) => z.lo));
    for (const k of [35, 36, 38, 42, 44, 46, 49, 51, 84, 86, 87, 88, 89, 94, 95, 96, 97, 100]) expect(keys.has(k), `key ${k}`).toBe(true);
  });
});
