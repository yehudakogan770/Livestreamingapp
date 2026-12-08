// The engine with Drum Setup (audio/drumTone.ts): a drum key's settings reach its hits.
// Needs the small engine.ts change that calls shapeHit (see the Drum Setup hand-off).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SOUNDS } from './bank';
import { keyTone } from './drumParams';
import { createEngine } from './engine';
import { FakeBiquad, FakeBufferSource, FakeContext, asContext } from './fakeAudio';
import { fakeSource } from './fakeSamples';
import { setSampleSource } from './sampler';

beforeAll(async () => {
  setSampleSource(fakeSource());
  await createEngine(asContext(new FakeContext())).ready(SOUNDS.filter((s) => s.drums).map((s) => s.id));
});
afterAll(() => setSampleSource(null));

const kit = 's-kit-standard';
const sources = (ctx: FakeContext, from: number) => ctx.created.slice(from).filter((n): n is FakeBufferSource => n instanceof FakeBufferSource);

describe('engine with Drum Setup', () => {
  it('plays a key as before when it has no Drum Setup', () => {
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    const from = ctx.created.length;
    e.play('d', kit, 38, 100, 0, 0.1, keyTone({ follow: 'fixed' }, 38));
    expect(sources(ctx, from).every((s) => s.detune.value === 0)).toBe(true);
    expect(ctx.created.slice(from).some((n) => n instanceof FakeBiquad)).toBe(false);
  });

  it('pitches and filters the snare, and plays it longer pitched down', () => {
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    const plain = ctx.created.length;
    e.play('d', kit, 38, 100, 0, 0.1);
    const end = Math.max(...sources(ctx, plain).map((s) => s.stopTime ?? 0));
    const from = ctx.created.length;
    e.play('d', kit, 38, 100, 0, 0.1, keyTone({ follow: 'fixed', drumSetup: { 38: { coarse: -12, cutoff: -24 } } }, 38));
    const src = sources(ctx, from);
    expect(src.length).toBeGreaterThan(0);
    expect(src.every((s) => s.detune.value === -1200)).toBe(true);
    expect(ctx.created.slice(from).some((n) => n instanceof FakeBiquad && n.type === 'lowpass' && Math.abs(n.frequency.value - 2250) < 1)).toBe(true);
    expect(Math.max(...src.map((s) => s.stopTime ?? 0))).toBeGreaterThan(end * 1.5);
  });

  it('chokes across keys of an alternate group, and lets go at note-off when asked', () => {
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    const track = { follow: 'fixed' as const, drumSetup: { 49: { group: 4 }, 57: { group: 4 }, 51: { keyOff: 1 } } };
    const crash = ctx.created.length;
    e.play('d', kit, 49, 100, 0, 0.05, keyTone(track, 49));
    const crashSrc = sources(ctx, crash);
    e.play('d', kit, 57, 100, 0.5, 0.05, keyTone(track, 57));
    expect(Math.max(...crashSrc.map((s) => s.stopTime ?? 0))).toBeLessThan(0.6);
    const ride = ctx.created.length;
    e.play('d', kit, 51, 100, 1, 0.2, keyTone(track, 51));
    expect(Math.max(...sources(ctx, ride).map((s) => s.stopTime ?? 0))).toBeLessThan(1.4);
  });
});
