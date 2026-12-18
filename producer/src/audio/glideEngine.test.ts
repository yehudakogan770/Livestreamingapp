import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEngine } from './engine';
import { FakeBufferSource, FakeContext, FakeGain, asContext } from './fakeAudio';
import { fakeSource } from './fakeSamples';
import { setSampleSource } from './sampler';

const BASS = 's-edm-808';
const KIT = 's-kit-standard';

beforeAll(async () => {
  setSampleSource(fakeSource());
  await createEngine(asContext(new FakeContext())).ready([BASS, KIT, 's-kit-808']);
}, 60_000);
afterAll(() => setSampleSource(null));

const sources = (ctx: FakeContext, from: number) => ctx.created.slice(from).filter((n): n is FakeBufferSource => n instanceof FakeBufferSource);

describe('engine: glide, tuning, level and layers', () => {
  it('slides a note to each bend in cents, a straight line from where it is', () => {
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    const from = ctx.created.length;
    e.play('bass', BASS, 36, 110, 0.1, 1, undefined, {
      bends: [
        { at: 0.5, semis: 7, time: 0.08 },
        { at: 0.8, semis: -5, time: 0.1 },
      ],
    });
    const src = sources(ctx, from);
    expect(src.length).toBeGreaterThan(0);
    for (const s of src) {
      const ev = s.detune.events;
      const base = s.detune.value;
      expect(ev[0]).toMatchObject({ type: 'set', time: 0.1, value: base });
      expect(ev).toContainEqual({ type: 'set', value: base, time: 0.5 });
      expect(ev).toContainEqual({ type: 'linear', value: base + 700, time: 0.58 });
      expect(ev).toContainEqual({ type: 'set', value: base + 700, time: 0.8 });
      expect(ev.find((x) => x.type === 'linear' && x.time > 0.8)?.value).toBeCloseTo(base - 500);
    }
  });

  it('tunes a note in cents and scales its level', () => {
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    // The track's channel is made with its first note: made first, so only the notes' own nodes are compared.
    e.mix('d', { volume: 0.8, pan: 0, reverb: 0, mute: false });
    let from = ctx.created.length;
    e.play('d', KIT, 38, 100, 0.1, 0.3);
    const plain = sources(ctx, from).map((s) => s.detune.value);
    const plainGain = (ctx.created.slice(from).find((n) => n instanceof FakeGain) as FakeGain).gain.value;
    from = ctx.created.length;
    e.play('d', KIT, 38, 100, 0.2, 0.3, undefined, { cents: 300, gain: 0.5 });
    const tuned = sources(ctx, from).map((s) => s.detune.value);
    expect(tuned[0]! - plain[0]!).toBeCloseTo(300);
    const gain = (ctx.created.slice(from).find((n) => n instanceof FakeGain) as FakeGain).gain.value;
    expect(gain).toBeCloseTo(plainGain * 0.5);
    // Level 0: nothing is made.
    from = ctx.created.length;
    e.play('d', KIT, 38, 100, 0.3, 0.3, undefined, { gain: 0 });
    expect(sources(ctx, from)).toHaveLength(0);
  });

  it('never lets a layer choke the hit it is layered with', () => {
    const ctx = new FakeContext();
    const e = createEngine(asContext(ctx));
    // An open hat, then a closed hat as a layer at the same moment: the open hat keeps ringing.
    e.play('d', KIT, 46, 110, 0.1, 0.5);
    expect(e.voiceCount(0.12)).toBe(1);
    e.play('d', KIT, 42, 110, 0.1, 0.5, undefined, { layer: true });
    expect(e.voiceCount(0.15)).toBe(2);
    // A plain closed hat does choke it.
    e.play('d', KIT, 42, 110, 0.3, 0.2);
    expect(e.voiceCount(0.35)).toBe(2);
  });
});
