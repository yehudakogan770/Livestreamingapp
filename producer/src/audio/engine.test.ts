import { describe, expect, it } from 'vitest';
import { SOUNDS } from './bank';
import { DRUM_NOTE_NAMES } from './drums';
import { MAX_VOICES, createEngine } from './engine';
import { FakeBufferSource, FakeContext, FakeGain, FakeNode, FakeParam, FakeSource, asContext } from './fakeAudio';

function engineOn(ctx: FakeContext) {
  return createEngine(asContext(ctx));
}

/** Sources made after `from` (the nodes of the notes played since). */
function newSources(ctx: FakeContext, from: number): FakeSource[] {
  return ctx.created.slice(from).filter((n): n is FakeSource => n instanceof FakeSource);
}

describe('engine', () => {
  it('builds the master chain once: limiter to the output, reverb in', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    expect(e.sounds()).toBe(SOUNDS);
    expect(e.sound('kit-edm')?.name).toBe('EDM Kit');
    expect(e.sound('nope')).toBeUndefined();
    const toDest = ctx.created.filter((n) => n.outputs.includes(ctx.destination));
    expect(toDest).toHaveLength(1);
    expect(toDest[0]?.constructor.name).toBe('FakeCompressor');
  });

  it('plays every sound at many pitches and velocities without errors', () => {
    for (const panner of [true, false]) {
      const ctx = new FakeContext(panner ? 48000 : 44100, panner);
      const e = engineOn(ctx);
      let t = 0.1;
      for (const s of SOUNDS) {
        const pitches = s.drums ? Object.keys(DRUM_NOTE_NAMES).map(Number) : [21, 36, 48, 60, 72, 84, 96, 108];
        for (const p of pitches) {
          for (const vel of [1, 64, 127]) {
            const from = ctx.created.length;
            const h = e.noteOn('t1', s.id, p, vel, t);
            h.stop(t + 0.3);
            e.play('t2', s.id, p, vel, t + 0.01, 0.2);
            expect(newSources(ctx, from).length, `${s.id} ${p}`).toBeGreaterThan(0);
            t += 0.001;
          }
        }
        ctx.runUntil(t + 30);
        t += 31;
      }
    }
  });

  it('releases with a fade, never a cut', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    for (const id of ['pad-soft', 'lead-supersaw', 'brass-saw', 'organ-drawbar', 'vocal-nah', 'keys-ep']) {
      const from = ctx.created.length;
      const h = e.noteOn('t', id, 60, 100, 1);
      h.stop(2);
      const sources = newSources(ctx, from);
      for (const s of sources) {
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

  it('releases from the exact level during a slow attack', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const from = ctx.created.length;
    // Soft Pad's attack is 0.8 s; let go halfway.
    e.noteOn('t', 'pad-soft', 60, 100, 1).stop(1.4);
    const gains = ctx.created.slice(from).filter((n): n is FakeGain => n instanceof FakeGain);
    const amp = gains.find((g) => g.gain.events.some((ev) => ev.type === 'set' && ev.time === 1.4));
    expect(amp).toBeDefined();
    const at = amp!.gain.events.find((ev) => ev.type === 'set' && ev.time === 1.4)!;
    // Partway up: not zero (a cut) and not the peak (a jump).
    expect(at.value).toBeGreaterThan(0.3);
    expect(at.value).toBeLessThan(1);
  });

  it('can bring a scheduled release earlier (stopping the transport)', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const from = ctx.created.length;
    const h = e.noteOn('t', 'strings-ensemble', 60, 100, 1);
    h.stop(5);
    h.stop(2);
    for (const s of newSources(ctx, from)) expect(s.stopTime!).toBeLessThan(4);
  });

  it('lets drum hits ring out after the note ends', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const from = ctx.created.length;
    const h = e.noteOn('d', 'kit-edm', 49, 120, 1);
    h.stop(1.05);
    const src = newSources(ctx, from).find((s): s is FakeBufferSource => s instanceof FakeBufferSource)!;
    expect(src.stopTime!).toBeGreaterThan(2.5);
  });

  it('chokes an open hat with a closed hat on the same track only', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    let from = ctx.created.length;
    e.noteOn('d', 'kit-house', 46, 100, 1);
    const open = newSources(ctx, from)[0]!;
    from = ctx.created.length;
    e.noteOn('other', 'kit-house', 46, 100, 1);
    const otherOpen = newSources(ctx, from)[0]!;
    e.noteOn('d', 'kit-house', 42, 100, 1.1);
    expect(open.stopTime!).toBeLessThan(1.13);
    expect(open.stopTime!).toBeGreaterThan(1.1);
    expect(otherOpen.stopTime!).toBeGreaterThan(1.3);
    // The fade is a ramp on the note's own gain.
    const noteGain = open.outputs.flatMap((n) => (n instanceof FakeNode ? [n, ...n.outputs] : [])).find((n): n is FakeGain => n instanceof FakeGain);
    expect(noteGain?.gain.events.some((ev) => ev.type === 'linear' && ev.value === 0 && Math.abs(ev.time - 1.115) < 1e-9)).toBe(true);
  });

  it('caps the voices, fading the oldest', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const firstFrom = ctx.created.length;
    e.noteOn('t', 'organ-drawbar', 40, 100, 0.5);
    const first = newSources(ctx, firstFrom);
    for (let i = 0; i < 200; i++) e.noteOn('t', 'organ-drawbar', 40 + (i % 40), 100, 1 + i * 0.001);
    expect(e.voiceCount(1.5)).toBeLessThanOrEqual(MAX_VOICES);
    expect(e.voiceCount(1.5)).toBeGreaterThan(MAX_VOICES - 5);
    for (const s of first) expect(s.stopTime!).toBeLessThan(1.12);
  });

  it('counts overlapping notes, not all scheduled notes (offline rendering)', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    // A long song scheduled up front, as when rendering a WAV: one note at a time.
    const sources: FakeSource[] = [];
    for (let i = 0; i < 500; i++) {
      const from = ctx.created.length;
      e.play('t', 'lead-saw', 60, 100, i * 0.5, 0.25);
      sources.push(...newSources(ctx, from));
    }
    // None were stolen: each stops after its own release.
    for (const s of sources) expect(s.stopTime! - s.startTime!).toBeGreaterThan(0.25);
  });

  it('cleans up nodes once a note has finished', () => {
    const ctx = new FakeContext();
    const e = engineOn(ctx);
    const from = ctx.created.length;
    e.play('t', 'keys-ep', 60, 100, 0.1, 0.5);
    e.play('d', 'kit-trap', 36, 100, 0.1, 0.5);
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
    e.noteOn('a', 'pad-warm', 60, 100, 2);
    e.noteOn('b', 'kit-edm', 84, 100, 2);
    e.noteOn('c', 'fx-siren', 72, 100, 2.5);
    ctx.currentTime = 3;
    e.silence();
    for (const s of newSources(ctx, from)) expect(s.stopTime!).toBeLessThanOrEqual(3.05);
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
    expect(() => e.noteOn('t', 'pad-soft', Number.NaN, 100, Number.NaN).stop(Number.NaN)).not.toThrow();
    expect(() => e.play('t', 'pad-soft', 200, 300, -1, -1)).not.toThrow();
    expect(() => e.noteOn('t', 'kit-edm', 10, 100, 0).stop(1)).not.toThrow();
  });
});
