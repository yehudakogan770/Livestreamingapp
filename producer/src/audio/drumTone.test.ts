import { describe, expect, it } from 'vitest';
import { keyTone } from './drumParams';
import { CHOKE_FADE, shapeHit, type HitRoute } from './drumTone';
import { FakeBiquad, FakeBufferSource, FakeContext, FakeGain, FakeNode, FakePanner, asContext } from './fakeAudio';
import { Voice } from './voice';
import type { DrumKeySetup } from '../model';

/** A fake engine strip and buses, and a way to make a hit of a one-second sample at `t`. */
function rig() {
  const fake = new FakeContext();
  const ctx = asContext(fake);
  const master = ctx.createGain();
  const reverbIn = ctx.createGain();
  const into = ctx.createGain();
  const fader = ctx.createGain();
  fader.gain.value = 0.64;
  const pan = ctx.createStereoPanner();
  pan.pan.value = 0.5;
  const route: HitRoute = { into, fader, pan, master, reverbIn, track: 'drums' };
  const hit = (setup: DrumKeySetup, key = 38, t = 0, track = 'drums') => {
    const tone = keyTone({ follow: 'fixed', drumSetup: { [key]: setup } }, key)!;
    const gain = ctx.createGain();
    const voice = new Voice(ctx, gain, t);
    const src = voice.buffer(asContext(fake).createBuffer(1, 48000, 48000), 1.5);
    src.connect(gain);
    voice.oneShotEnd = t + 1;
    const shaped = shapeHit(voice, gain, tone, { ...route, track });
    return { voice, gain, src: src as unknown as FakeBufferSource, shaped, tone };
  };
  return { fake, ctx, route, hit, into: into as unknown as FakeGain, master: master as unknown as FakeGain, reverbIn: reverbIn as unknown as FakeGain };
}

/** Every node reachable from `from`. */
function reach(from: FakeNode): Set<FakeNode> {
  const seen = new Set<FakeNode>();
  const go = (n: FakeNode) => {
    if (seen.has(n)) return;
    seen.add(n);
    for (const o of n.outputs) if (o instanceof FakeNode) go(o);
  };
  go(from);
  return seen;
}

describe('Drum Setup in the sound engine', () => {
  it('pitches a hit by detuning its samples, and moves its end', () => {
    const { hit } = rig();
    const { src, voice } = hit({ coarse: -12, fine: 0 });
    expect(src.detune.value).toBe(-1200);
    expect(src.playbackRate.value).toBe(1.5);
    // An octave down rings twice as long.
    expect(voice.oneShotEnd).toBeCloseTo(2);
  });

  it('filters: a low-pass for a lowered cutoff (with the resonance), a high shelf for a raised one', () => {
    const { fake, hit } = rig();
    const before = fake.created.length;
    hit({ cutoff: -16, resonance: 16 });
    const lp = fake.created.slice(before).find((n): n is FakeBiquad => n instanceof FakeBiquad)!;
    expect(lp.type).toBe('lowpass');
    expect(lp.frequency.value).toBeCloseTo(4500);
    expect(lp.Q.value).toBeCloseTo(Math.SQRT2);
    const mid = fake.created.length;
    hit({ cutoff: 40 });
    const hs = fake.created.slice(mid).find((n): n is FakeBiquad => n instanceof FakeBiquad)!;
    expect(hs.type).toBe('highshelf');
    expect(hs.gain.value).toBeGreaterThan(5);
  });

  it('shapes the level with the attack and the decay, ending the hit sooner', () => {
    const { fake, hit } = rig();
    const before = fake.created.length;
    const { voice } = hit({ attack: 21, decay: -16 }, 38, 1);
    const env = fake.created
      .slice(before)
      .filter((n): n is FakeGain => n instanceof FakeGain)
      .find((g) => g.gain.events.some((e) => e.type === 'linear'))!;
    expect(env.gain.events[0]).toMatchObject({ type: 'set', value: 0, time: 1 });
    expect(env.gain.events[1]).toMatchObject({ type: 'linear', value: 1, time: 1 + 0.008 });
    expect(env.gain.events[2]).toMatchObject({ type: 'target', value: 0, time: 1.008 });
    expect(voice.oneShotEnd).toBeCloseTo(1 + 0.008 + 0.5);
  });

  it('pans the key, Random differently from hit to hit (but the same every render)', () => {
    const { fake, hit } = rig();
    const pans = () => fake.created.filter((n): n is FakePanner => n instanceof FakePanner).map((p) => p.pan.value);
    const n0 = pans().length;
    hit({ pan: 1 });
    expect(pans().slice(n0)).toEqual([-1]);
    const n1 = pans().length;
    hit({ pan: 0 }, 38, 0.5);
    hit({ pan: 0 }, 38, 0.75);
    const [a, b] = pans().slice(n1);
    expect(a).not.toBe(b);
    const again = rig();
    const m = again.fake.created.length;
    again.hit({ pan: 0 }, 38, 0.5);
    expect(again.fake.created.slice(m).filter((n): n is FakePanner => n instanceof FakePanner)[0]!.pan.value).toBe(a);
  });

  it('sends only its share to the part (and so the reverb); the rest past it, with the part fader and pan', () => {
    const { fake, hit, into, master } = rig();
    const before = fake.created.length;
    const { gain } = hit({ reverb: 0 });
    // Nothing goes through the part's channel input (where its reverb send is).
    expect(reach(gain as unknown as FakeNode).has(into)).toBe(false);
    expect(reach(gain as unknown as FakeNode).has(master)).toBe(true);
    const made = fake.created.slice(before);
    expect(made.some((n) => n instanceof FakeGain && n.gain.value === 0.64)).toBe(true);
    expect(made.some((n) => n instanceof FakePanner && n.pan.value === 0.5)).toBe(true);
    // As the kit has it, all of it goes through the part.
    const full = hit({ coarse: 1 });
    expect([...reach(full.gain as unknown as FakeNode)].filter((n) => n === master)).toHaveLength(0);
    expect(reach(full.gain as unknown as FakeNode).has(into)).toBe(true);
  });

  it('sends to a shared chorus and DSP, made once per engine', () => {
    const { fake, hit, master } = rig();
    const one = hit({ chorus: 100, variation: 100 });
    const delays = () => fake.created.filter((n) => n.constructor.name === 'FakeDelay').length;
    expect(delays()).toBe(4);
    hit({ chorus: 50, variation: 50 }, 40);
    expect(delays()).toBe(4);
    expect(reach(one.gain as unknown as FakeNode).has(master)).toBe(true);
  });

  it('chokes: a new hit in the alternate group cuts the ringing one of another key, with a short fade', () => {
    const { hit } = rig();
    const open = hit({ group: 1 }, 46, 0);
    const other = hit({ group: 2 }, 49, 0);
    const otherPart = hit({ group: 1 }, 46, 0, 'perc');
    const same = hit({ group: 1 }, 46, 0.1);
    // The same key again does not cut itself (it may ring on, as on the keyboard).
    expect(open.src.stopTime).toBeNull();
    hit({ group: 1 }, 42, 0.3);
    expect(open.src.stopTime).toBeCloseTo(0.3 + CHOKE_FADE * 3 + 0.005);
    expect(same.src.stopTime).toBeCloseTo(0.3 + CHOKE_FADE * 3 + 0.005);
    // Another group, and the same group on another part, ring on.
    expect(other.src.stopTime).toBeNull();
    expect(otherPart.src.stopTime).toBeNull();
  });

  it('lets go of the hit at note-off only when the key receives note-off', () => {
    const { hit } = rig();
    const off = hit({ keyOff: 1 });
    off.shaped.keyOff(0.2);
    expect(off.src.stopTime).toBeLessThan(0.4);
    const on = hit({ keyOff: 0, coarse: 1 });
    on.shaped.keyOff(0.2);
    expect(on.src.stopTime).toBeNull();
  });

  it('disconnects its nodes with the hit', () => {
    const { fake, hit } = rig();
    const before = fake.created.length;
    const { voice, src } = hit({ cutoff: -10, pan: 20, reverb: 30 });
    voice.onDone(() => {});
    src.onended?.();
    const mine = fake.created.slice(before).filter((n) => n instanceof FakeBiquad || n instanceof FakePanner);
    expect(mine.length).toBeGreaterThan(1);
    expect(mine.every((n) => n.disconnected)).toBe(true);
  });
});
