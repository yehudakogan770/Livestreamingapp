import { afterEach, describe, expect, it } from 'vitest';
import { createEngine } from './engine';
import { FakeBiquad, FakeBufferSource, FakeContext, FakeGain, FakeOscillator, asContext } from './fakeAudio';
import { fakeSource } from './fakeSamples';
import { setSampleSource } from './sampler';
import { SOUNDS, soundDef } from './bank';
import { MEGA_GUITARS, megaVelocity } from '../theory/megaVoice';

afterEach(() => setSampleSource(null));

async function engine() {
  setSampleSource(fakeSource());
  const ctx = new FakeContext();
  const e = createEngine(asContext(ctx));
  await e.ready(['mg-steel']);
  /** The nodes one note makes. */
  const note = (pitch: number, velocity: number) => {
    const from = ctx.created.length;
    e.play('t', 'mg-steel', pitch, velocity, 1, 0.5);
    return ctx.created.slice(from);
  };
  return { ctx, note };
}

const sources = (ns: unknown[]) => ns.filter((n): n is FakeBufferSource => n instanceof FakeBufferSource);

describe('Mega guitar sounds', () => {
  it('are in the bank as guitars of the Mega bank, loading the recorded guitars they play', () => {
    for (const g of MEGA_GUITARS) {
      const info = SOUNDS.find((s) => s.id === g.id)!;
      expect(info.category).toBe('Guitar');
      expect(info.match).toEqual({ program: g.program, msb: 8, lsb: 0 });
      expect(soundDef(g.id)!.samples).toEqual(expect.arrayContaining([g.sample, g.muted, 's-guitar-harmonics']));
    }
  });

  it('play each velocity range its own way, at its own level rather than louder with velocity', async () => {
    const { note } = await engine();
    // Open notes: one recorded note, no filter.
    const open = note(60, megaVelocity('openMedium'));
    expect(sources(open)).toHaveLength(1);
    // A slide comes in from two frets below.
    const slide = note(60, megaVelocity('slide'));
    const ev = sources(slide)[0]!.detune.events;
    expect(ev[0]).toMatchObject({ type: 'set', value: -200 });
    expect(ev[1]).toMatchObject({ type: 'linear', value: 0 });
    // Dead notes are dark and short; hammer-ons swell in; harmonics are an octave up.
    expect(open.some((n) => n instanceof FakeBiquad)).toBe(false);
    const dead = note(60, megaVelocity('dead'));
    expect(dead.some((n) => n instanceof FakeBiquad && n.type === 'lowpass' && n.frequency.value < 1000)).toBe(true);
    const hammer = note(60, megaVelocity('hammer'));
    expect(hammer.some((n) => n instanceof FakeGain && n.gain.events.some((e) => e.type === 'linear' && e.value === 1))).toBe(true);
    const harm = sources(note(60, megaVelocity('harmonics')))[0]!;
    const plain = sources(note(72, megaVelocity('openMedium')))[0]!;
    expect(harm.playbackRate.value).toBeCloseTo(plain.playbackRate.value, 6);
  });

  it('plays noises on the keys above B5: strums, fret squeaks and a knock on the body', async () => {
    const { note } = await engine();
    const strum = note(84, 80);
    expect(sources(strum).length).toBe(6);
    const up = note(90, 80);
    expect(sources(up).length).toBe(4);
    const fret = note(96, 80);
    expect(fret.some((n) => n instanceof FakeBiquad && n.type === 'bandpass')).toBe(true);
    const body = note(108, 80);
    expect(body.some((n) => n instanceof FakeOscillator)).toBe(true);
  });
});
