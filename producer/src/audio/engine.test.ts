import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SOUNDS } from './bank';
import { DRUM_NOTE_NAMES } from './drums';
import { MASTER_LIMITER, MASTER_TRIM, MAX_VOICES, createEngine, migrateVoice, noteRing } from './engine';
import { FakeBufferSource, FakeCompressor, FakeContext, FakeDelay, FakeGain, FakeNode, FakeOscillator, FakeParam, FakeSource, asContext } from './fakeAudio';
import { fakeSource } from './fakeSamples';
import { setSampleSource } from './sampler';

function engineOn(ctx: FakeContext) {
  return createEngine(asContext(ctx));
}

/** Sources made after `from` (the nodes of the notes played since). */
function newSources(ctx: FakeContext, from: number): FakeSource[] {
  return ctx.created.slice(from).filter((n): n is FakeSource => n instanceof FakeSource);
}

/** Note sources only (not the chorus's LFOs). */
function notes(ctx: FakeContext, from: number): FakeBufferSource[] {
  return ctx.created.slice(from).filter((n): n is FakeBufferSource => n instanceof FakeBufferSource);
}

beforeAll(async () => {
  setSampleSource(fakeSource());
  await engineOn(new FakeContext()).ready(SOUNDS.map((s) => s.id));
  // Every sound of the bank, the 200 recipe kits included
}, 60_000);

afterAll(() => setSampleSource(null));

describe('engine', () => {
  it('builds the master chain once: limiter and trim to the output, reverb in', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    expect(e.sounds()).toBe(SOUNDS);
    expect(e.sound('s-kit-standard')?.name).toBe('Standard Kit');
    expect(e.sound('nope')).toBeUndefined();
    const toDest = ctx.created.filter((n) => n.outputs.includes(ctx.destination));
    expect(toDest).toHaveLength(1);
    expect(toDest[0]).toBeInstanceOf(FakeGain);
    expect((toDest[0] as FakeGain).gain.value).toBeCloseTo(MASTER_TRIM);
    expect(ctx.created.filter((n) => n.outputs.includes(toDest[0]!))[0]?.constructor.name).toBe('FakeCompressor');
  });

  it('ends in a gentle soft-knee limiter and a trim, right after the master volume, so peaks stay under −1 dBFS', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const trim = ctx.created.find((n) => n.outputs.includes(ctx.destination))!;
    const lim = ctx.created.find((n): n is FakeCompressor => n instanceof FakeCompressor && n.outputs.includes(trim))!;
    expect(lim.threshold.value).toBe(MASTER_LIMITER.threshold);
    expect(lim.knee.value).toBe(MASTER_LIMITER.knee);
    expect(lim.knee.value).toBeGreaterThan(0);
    expect(lim.ratio.value).toBeGreaterThanOrEqual(12);
    expect(lim.attack.value).toBeLessThanOrEqual(0.002);
    expect(lim.release.value).toBeGreaterThan(0.05);
    // Soft knee: it starts working at threshold − knee/2, well below full scale.
    expect(MASTER_LIMITER.threshold - MASTER_LIMITER.knee / 2).toBeLessThanOrEqual(-8);
    // Only the master volume feeds it (and the master volume still works).
    const into = ctx.created.filter((n) => n.outputs.includes(lim));
    expect(into).toHaveLength(1);
    expect(into[0]).toBeInstanceOf(FakeGain);
    expect((into[0] as FakeGain).gain.value).toBe(1);
    e.master(0.5);
    ctx.runUntil(1);
    expect((into[0] as FakeGain).gain.value).toBeLessThan(0.64);
    // The trim after it keeps drum hits the limiter cannot catch in time under −1 dBFS.
    expect(20 * Math.log10(MASTER_TRIM)).toBeCloseTo(-1.5, 5);
  });

  it('plays every sound at many pitches and velocities without errors', () => {
    for (const panner of [true, false]) {
      const ctx = new FakeContext(panner ? 48000 : 44100, panner);
      const e = engineOn(ctx);
      let t = 0.1;
      for (const s of SOUNDS.filter((x) => !x.id.startsWith('y-'))) {
        const pitches = s.drums
          ? Object.keys(DRUM_NOTE_NAMES)
              .map(Number)
              .filter((k) => k >= 27 && k <= 87 && k !== 30)
          : [21, 36, 48, 60, 72, 84, 96, 108];
        for (const p of pitches) {
          for (const vel of [1, 64, 127]) {
            const from = ctx.created.length;
            const h = e.noteOn('t1', s.id, p, vel, t);
            h.stop(t + 0.3);
            e.play('t2', s.id, p, vel, t + 0.01, 0.2);
            // A Mega Voice guitar's noise keys (C6 up) are several short hits each (a strum's strings).
            if (s.id.startsWith('mg-') && p >= 84) expect(notes(ctx, from).length, `${s.id} ${p}`).toBeGreaterThanOrEqual(2);
            else expect(notes(ctx, from).length, `${s.id} ${p}`).toBe(2);
            t += 0.001;
          }
        }
        ctx.runUntil(t + 30);
        t += 31;
      }
    }
  });

  it('plays synth presets (every 4th) across the keyboard, with and without a stereo panner, and frees their voices', () => {
    const presets = SOUNDS.filter((s) => s.id.startsWith('y-')).filter((_, i) => i % 4 === 0);
    expect(presets.length).toBeGreaterThan(500);
    for (const panner of [true, false]) {
      const ctx = new FakeContext(panner ? 48000 : 44100, panner);
      const e = engineOn(ctx);
      let t = 0.1;
      for (const s of presets) {
        for (const p of [24, 48, 60, 72, 96]) {
          const from = ctx.created.length;
          const h = e.noteOn('t1', s.id, p, 100, t);
          h.stop(t + 0.3);
          e.play('t2', s.id, p, 40, t + 0.01, 0.2);
          const made = ctx.created.slice(from).filter((n) => n instanceof FakeSource);
          expect(made.length, `${s.id} ${p}`).toBeGreaterThan(1);
          t += 0.001;
        }
        ctx.runUntil(t + 30);
        t += 31;
        // Every source of the notes is stopped once they are over (only the channel effects' slow LFOs run on).
        const running = ctx.sources().filter((x) => x.startTime !== null && x.stopTime === null && !(x instanceof FakeOscillator && x.frequency.value < 5));
        expect(running.length, s.id).toBe(0);
      }
    }
  });

  it('plays the sampled sound that took the place of a sound of an earlier version', () => {
    expect(migrateVoice('kit-edm')).toBe('s-kit-edm');
    expect(migrateVoice('s-grand')).toBe('s-grand');
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const from = ctx.created.length;
    e.play('t', 'keys-piano-synth', 60, 100, 0.1, 0.5);
    const src = notes(ctx, from)[0]!;
    expect((src.buffer as unknown as { length: number }).length).toBeGreaterThan(0);
  });

  it('releases with a fade, never a cut', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    for (const id of ['s-pad-warm', 's-lead-saw', 's-synth-brass1', 's-organ-drawbar', 's-choir-aah', 's-ep-tine', 's-grand']) {
      const from = ctx.created.length;
      const h = e.noteOn('t', id, 60, 100, 1);
      h.stop(2);
      for (const s of notes(ctx, from)) {
        expect(s.stopTime, id).not.toBeNull();
        expect(s.stopTime!, id).toBeGreaterThan(2.02);
      }
      // Some gain falls away smoothly from the release.
      const gains = ctx.created.slice(from).filter((n): n is FakeGain => n instanceof FakeGain);
      const released = gains.some((g) => g.gain.events.some((ev) => ev.type === 'target' && ev.value === 0 && ev.time >= 2 && (ev.tau ?? 0) > 0.002));
      expect(released, id).toBe(true);
      ctx.runUntil(ctx.currentTime + 10);
    }
  });

  it('loops sustained sounds and lets decaying ones end by themselves', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    let from = ctx.created.length;
    e.noteOn('t', 's-strings', 60, 100, 1);
    const held = notes(ctx, from)[0]!;
    expect(held.loop).toBe(true);
    expect(held.loopEnd).toBeGreaterThan(held.loopStart);
    expect(held.stopTime).toBeNull();
    from = ctx.created.length;
    e.noteOn('t', 's-grand', 60, 100, 1);
    const piano = notes(ctx, from)[0]!;
    expect(piano.loop).toBe(false);
    // Ends when the recording ends (3 s at the root key, plus the decoder's delay skipped).
    expect(piano.stopTime!).toBeGreaterThan(3.9);
    expect(piano.stopTime!).toBeLessThan(4.1);
  });

  it('can bring a scheduled release earlier (stopping the transport)', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const from = ctx.created.length;
    const h = e.noteOn('t', 's-strings', 60, 100, 1);
    h.stop(5);
    h.stop(2);
    for (const s of notes(ctx, from)) expect(s.stopTime!).toBeLessThan(4);
  });

  it('lets drum hits ring out after the note ends', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const from = ctx.created.length;
    const h = e.noteOn('d', 's-kit-standard', 49, 120, 1);
    h.stop(1.05);
    const src = notes(ctx, from)[0]!;
    expect(src.stopTime!).toBeGreaterThan(3.9);
  });

  it('plays nothing on a drum key the kit has no sound for', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const from = ctx.created.length;
    e.noteOn('d', 's-kit-standard', 30, 120, 1).stop(2);
    e.noteOn('d', 's-kit-standard', 120, 120, 1).stop(2);
    expect(notes(ctx, from)).toHaveLength(0);
  });

  it('chokes an open hat with a closed hat on the same track only', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    let from = ctx.created.length;
    e.noteOn('d', 's-kit-room', 46, 100, 1);
    const open = notes(ctx, from)[0]!;
    from = ctx.created.length;
    e.noteOn('other', 's-kit-room', 46, 100, 1);
    const otherOpen = notes(ctx, from)[0]!;
    e.noteOn('d', 's-kit-room', 42, 100, 1.1);
    expect(open.stopTime!).toBeLessThan(1.13);
    expect(open.stopTime!).toBeGreaterThan(1.1);
    expect(otherOpen.stopTime!).toBeGreaterThan(1.3);
    // The fade is a ramp on the note's own gain.
    const noteGain = open.outputs.flatMap((n) => (n instanceof FakeNode ? [n, ...n.outputs] : [])).find((n): n is FakeGain => n instanceof FakeGain);
    expect(noteGain?.gain.events.some((ev) => ev.type === 'linear' && ev.value === 0 && Math.abs(ev.time - 1.115) < 1e-9)).toBe(true);
  });

  it('puts a chorus on electric pianos and a room on drum kits, once per track', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const from = ctx.created.length;
    e.play('keys', 's-ep-tine', 60, 100, 0.1, 0.5);
    e.play('keys', 's-ep-tine', 64, 100, 0.1, 0.5);
    const delays = ctx.created.slice(from).filter((n): n is FakeDelay => n instanceof FakeDelay);
    expect(delays).toHaveLength(2);
    // Each delay time moves (an LFO is connected to it).
    for (const d of delays) expect(d.delayTime.inputs.length).toBe(1);
    const before = ctx.created.filter((n) => n.constructor.name === 'FakeConvolver').length;
    e.play('drums', 's-kit-standard', 38, 100, 0.1, 0.1);
    e.play('drums', 's-kit-standard', 36, 100, 0.2, 0.1);
    expect(ctx.created.filter((n) => n.constructor.name === 'FakeConvolver').length).toBe(before + 1);
    // No effect on a piano.
    const n = ctx.created.length;
    e.play('piano', 's-grand', 60, 100, 0.1, 0.5);
    expect(ctx.created.slice(n).some((x) => x instanceof FakeDelay || x.constructor.name === 'FakeConvolver')).toBe(false);
  });

  it('caps the voices, fading the oldest', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const firstFrom = ctx.created.length;
    e.noteOn('t', 's-organ-drawbar', 40, 100, 0.5);
    const first = notes(ctx, firstFrom);
    for (let i = 0; i < 200; i++) e.noteOn('t', 's-organ-drawbar', 40 + (i % 40), 100, 1 + i * 0.001);
    expect(e.voiceCount(1.5)).toBeLessThanOrEqual(MAX_VOICES);
    expect(e.voiceCount(1.5)).toBeGreaterThan(MAX_VOICES - 5);
    for (const s of first) expect(s.stopTime!).toBeLessThan(1.12);
  });

  it('counts overlapping notes, not all scheduled notes (offline rendering)', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const sources: FakeSource[] = [];
    for (let i = 0; i < 500; i++) {
      const from = ctx.created.length;
      e.play('t', 's-lead-saw', 60, 100, i * 0.5, 0.25);
      sources.push(...newSources(ctx, from));
    }
    for (const s of sources) expect(s.stopTime! - s.startTime!).toBeGreaterThan(0.25);
  });

  it('cleans up nodes once a note has finished', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const from = ctx.created.length;
    e.play('t', 's-grand', 60, 100, 0.1, 0.5);
    e.play('d', 's-bass-finger', 36, 100, 0.1, 0.5);
    const made = ctx.created.slice(from);
    expect(e.voiceCount(0.2)).toBe(2);
    ctx.runUntil(20);
    expect(e.voiceCount(20)).toBe(0);
    // Only the two tracks' channel strips (input, fader, pan, send) stay connected.
    expect(made.filter((n) => !n.disconnected)).toHaveLength(8);
  });

  it('silences everything with a short fade', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    ctx.currentTime = 2;
    const from = ctx.created.length;
    e.noteOn('a', 's-pad-warm', 60, 100, 2);
    e.noteOn('b', 's-kit-standard', 49, 100, 2);
    e.noteOn('c', 's-strings', 72, 100, 2.5);
    ctx.currentTime = 3;
    e.silence();
    for (const s of notes(ctx, from)) expect(s.stopTime!).toBeLessThanOrEqual(3.05);
    expect(e.voiceCount(3.1)).toBe(0);
  });

  it('mixes tracks: volume, mute, pan and reverb', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const before = ctx.created.length;
    e.mix('t', { volume: 0.5, pan: -0.5, reverb: 0.3, mute: false });
    const strip = ctx.created.slice(before);
    const gains = strip.filter((n): n is FakeGain => n instanceof FakeGain);
    expect(gains.some((g) => g.gain.value === 0.25)).toBe(true);
    expect(gains.some((g) => g.gain.value === 0.3)).toBe(true);
    const pan = strip.find((n) => n.constructor.name === 'FakePanner') as unknown as { pan: FakeParam };
    expect(pan.pan.value).toBe(-0.5);
    ctx.currentTime = 1;
    e.mix('t', { volume: 0.5, pan: 0, reverb: 0.3, mute: true });
    expect(gains.some((g) => g.gain.events.some((ev) => ev.type === 'target' && ev.value === 0 && ev.time === 1))).toBe(true);
    e.master(0.5);
  });

  it('ignores bad input rather than breaking', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    expect(() => e.noteOn('t', 'no-such-sound', 60, 100, 0)).not.toThrow();
    expect(() => e.noteOn('t', 's-pad-warm', Number.NaN, 100, Number.NaN).stop(Number.NaN)).not.toThrow();
    expect(() => e.play('t', 's-pad-warm', 200, 300, -1, -1)).not.toThrow();
    expect(() => e.noteOn('t', 's-kit-standard', 10, 100, 0).stop(1)).not.toThrow();
  });

  it('forgets finished notes while a long song is scheduled in pieces (rendering a file)', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    // Ten minutes of eighth notes, scheduled a second ahead of the clock; the
    // clock moves on but no note's end is reported (as between suspends).
    let most = 0;
    for (let i = 0; i < 4800; i++) {
      const at = i * 0.125;
      ctx.currentTime = Math.max(0, at - 1);
      e.play('t', 's-grand', 48 + (i % 24), 100, at, 0.1);
      e.play('d', 's-kit-standard', 36, 100, at, 0.1);
      most = Math.max(most, e.heldCount());
    }
    // Only the notes still sounding or just behind the clock are held: never thousands.
    expect(most).toBeLessThan(160);
    expect(e.voiceCount(ctx.currentTime + 0.95)).toBeGreaterThan(0);
  });

  it('still caps the voices after pruning, fading the oldest', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    for (let i = 0; i < 400; i++) e.play('t', 's-grand', 60, 100, i * 0.01, 0.005);
    ctx.currentTime = 10;
    const from = ctx.created.length;
    for (let i = 0; i < 150; i++) e.noteOn('t', 's-organ-drawbar', 30 + (i % 60), 100, 10 + i * 0.001);
    expect(e.voiceCount(10.5)).toBeLessThanOrEqual(MAX_VOICES);
    expect(e.voiceCount(10.5)).toBeGreaterThan(MAX_VOICES - 5);
    // The first ones made room (faded out right after the later notes came in).
    const first = notes(ctx, from)[0]!;
    expect(first.stopTime!).toBeLessThan(10.2);
  });

  it('starts the chorus at the point of its cycle the piece is at (a song drawn in pieces)', () => {
    const waves = (origin: number, at: number) => {
      const ctx = new FakeContext();
      const made: number[][] = [];
      const make = ctx.createPeriodicWave.bind(ctx);
      ctx.createPeriodicWave = (real: Float32Array, imag: Float32Array) => {
        made.push([real[1]!, imag[1]!]);
        return make(real, imag);
      };
      const e = createEngine(asContext(ctx), undefined, { origin });
      ctx.currentTime = at;
      const from = ctx.created.length;
      e.play('ep', 's-ep-tine', 60, 100, at + 0.1, 0.5);
      const oscs = ctx.created.slice(from).filter((n): n is FakeOscillator => n instanceof FakeOscillator);
      return { types: oscs.map((o) => o.type), starts: oscs.map((o) => o.startTime), made };
    };
    // At the very start: plain sines.
    expect(waves(0, 0).types).toEqual(['sine', 'sine']);
    // Later on: a sine moved on to the point of its cycle, the same whether the context began at 0 or later.
    const a = waves(0, 12.5);
    const b = waves(10, 2.5);
    expect(a.types).toEqual(['custom', 'custom']);
    expect(a.starts).toEqual([12.5, 12.5]);
    expect(b.starts).toEqual([2.5, 2.5]);
    expect(b.made.length).toBe(2);
    b.made.forEach(([re, im], i) => {
      expect(re).toBeCloseTo(a.made[i]![0]!, 4);
      expect(im).toBeCloseTo(a.made[i]![1]!, 4);
      // Still a unit sine (sin² + cos² = 1).
      expect(re! * re! + im! * im!).toBeCloseTo(1, 5);
    });
  });

  it('tells how long a drum hit rings by itself (to split a long render), not a held sound', () => {
    const ctx = asContext(new FakeContext());
    const kick = noteRing(ctx, 's-kit-standard', 36, 100);
    expect(kick).toBeGreaterThan(0);
    expect(kick).toBeLessThan(10);
    expect(noteRing(ctx, 's-pad-warm', 60, 100)).toBeUndefined();
  });
});
