import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEngine } from './engine';
import { FakeBiquad, FakeBufferSource, FakeCompressor, FakeContext, FakeDelay, FakeGain, FakeNode, FakeShaper, asContext } from './fakeAudio';
import { fakeSource } from './fakeSamples';
import { setSampleSource } from './sampler';
import { COMP_LATENCY, DEFAULT_COMP, DEFAULT_DUCK, FLAT_EQ, duckLength, duckShape } from './mixFx';
import { setSynthTempo, synthTempo } from './synth/patch';
import { DEFAULT_VOCODER } from './vocoder/settings';
import { micStatus } from './vocoder/bus';
import type { TrackMix } from './types';
import type { TrackFx } from '../model';

const KIT = 's-kit-standard';
const PAD = 's-strings';

beforeAll(async () => {
  setSampleSource(fakeSource());
  await createEngine(asContext(new FakeContext())).ready([KIT, PAD]);
}, 60_000);
afterAll(() => setSampleSource(null));

const mix = (fx?: TrackFx, mute = false): TrackMix => ({ volume: 0.8, pan: 0, reverb: 0.1, mute, ...(fx ? { fx } : {}) });

function setup() {
  const ctx = new FakeContext();
  const e = createEngine(asContext(ctx));
  return { ctx, e };
}

/** The duck envelopes started (buffer sources playing into a shaper). */
function ducks(ctx: FakeContext): FakeBufferSource[] {
  return ctx.created.filter((n): n is FakeBufferSource => n instanceof FakeBufferSource && n.outputs.some((o) => o instanceof FakeShaper));
}

/** The nodes from `from` to `to` along the first connection of each. */
function path(from: FakeNode, to: FakeNode): FakeNode[] {
  const out: FakeNode[] = [];
  let n: FakeNode | undefined = from;
  for (let i = 0; n && n !== to && i < 40; i++) {
    out.push(n);
    n = n.outputs.find((o): o is FakeNode => o instanceof FakeNode);
  }
  return out;
}

describe('engine: mixer effects', () => {
  it('lets go of the live mic once no vocoder listens to it', async () => {
    const ctx = new FakeContext();
    const live = Object.assign(ctx, { baseLatency: 0.01, createMediaStreamSource: () => new FakeNode(ctx) });
    let stopped = 0;
    const stream = { getTracks: () => [{ stop: () => void stopped++ }] };
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => Promise.resolve(stream) } });
    try {
      const e = createEngine(asContext(live));
      e.mix('voc', mix({ vocoder: { ...DEFAULT_VOCODER, on: true, source: 'mic', heard: false } }));
      await new Promise((r) => setTimeout(r, 0));
      expect(micStatus().status).toBe('on');
      e.mix('voc', mix({ vocoder: { ...DEFAULT_VOCODER, on: false, source: 'mic', heard: false } }));
      expect(stopped).toBe(1);
      expect(micStatus().status).toBe('off');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens a hidden modulator again once its vocoder part is let go (muted, no effects)', () => {
    const { ctx, e } = setup();
    const before = ctx.created.length;
    e.mix('mod', mix());
    const fader = ctx.created.slice(before)[1] as FakeGain;
    expect(fader.gain.value).toBeCloseTo(0.64);
    e.mix('voc', mix({ vocoder: { ...DEFAULT_VOCODER, on: true, source: 'part:mod', heard: false } }));
    // Heard only through the vocoder.
    expect(fader.gain.value).toBe(0);
    // The vocoder part gone from the style: the transport lets it go.
    e.mix('voc', { volume: 0, pan: 0, reverb: 0, mute: true });
    expect(fader.gain.value).toBeCloseTo(0.64);
  });

  it('leaves a track without effects as a plain channel (styles from before the mixer sound the same)', () => {
    const { ctx, e } = setup();
    const before = ctx.created.length;
    e.mix('t', mix());
    const made = ctx.created.slice(before);
    // Input, fader, pan, reverb send: nothing else.
    expect(made.map((n) => n.constructor.name).sort()).toEqual(['FakeGain', 'FakeGain', 'FakeGain', 'FakePanner']);
    const [input, fader] = made as FakeGain[];
    expect(input!.outputs).toEqual([fader]);
    // Turning effects on and off again gives the plain wire back.
    e.mix('t', mix({ eq: { ...FLAT_EQ, lowCut: 80 }, comp: DEFAULT_COMP }));
    expect(input!.outputs).not.toEqual([fader]);
    e.mix('t', mix({ eq: { ...FLAT_EQ, lowCut: 80, on: false }, comp: { ...DEFAULT_COMP, on: false } }));
    expect(input!.outputs).toEqual([fader]);
  });

  it('runs the inserts in order: EQ (with its cuts), drive, compressor with makeup, then the duck, then the fader', () => {
    const { ctx, e } = setup();
    const before = ctx.created.length;
    e.mix('t', mix({ eq: { ...FLAT_EQ, lowCut: 100, highCut: 12000, midGain: -3 }, drive: { on: true, amount: 0.4, mix: 1 }, comp: { ...DEFAULT_COMP, threshold: -20 }, duck: DEFAULT_DUCK }));
    const made = ctx.created.slice(before);
    const input = made[0] as FakeGain;
    const fader = made[1] as FakeGain;
    const kinds = path(input, fader).map((n) => (n instanceof FakeBiquad ? n.type : n.constructor.name));
    expect(kinds).toEqual(['FakeGain', 'highpass', 'highpass', 'lowshelf', 'peaking', 'highshelf', 'lowpass', 'lowpass', 'FakeGain', 'FakeShaper', 'FakeGain', 'FakeGain', 'FakeCompressor', 'FakeGain', 'FakeGain']);
    const comp = made.find((n): n is FakeCompressor => n instanceof FakeCompressor)!;
    expect(comp.threshold.value).toBe(-20);
    expect(comp.attack.value).toBeCloseTo(DEFAULT_COMP.attack / 1000);
    const hp = made.find((n): n is FakeBiquad => n instanceof FakeBiquad && n.type === 'highpass')!;
    expect(hp.frequency.value).toBe(100);
    // The drive's curve is in place.
    expect(made.find((n): n is FakeShaper => n instanceof FakeShaper && (n.curve?.length ?? 0) > 3)).toBeDefined();
  });

  it('ducks a track on every kick of a drum part, at the kick, for the duck’s length', () => {
    setSynthTempo(128);
    const { ctx, e } = setup();
    e.mix('pad', mix({ duck: { ...DEFAULT_DUCK, sync: '1/4' } }));
    e.mix('drums', mix());
    for (const t of [1, 1.46875, 1.9375]) e.play('drums', KIT, 36, 100, t, 0.1);
    // A snare and a hat: no duck.
    e.play('drums', KIT, 38, 100, 1.2, 0.1);
    e.play('drums', KIT, 42, 100, 1.3, 0.1);
    // A pad note: no duck either.
    e.play('pad', PAD, 60, 100, 1, 1);
    const d = ducks(ctx);
    expect(d.map((s) => s.startTime)).toEqual([1, 1.46875, 1.9375]);
    const shape = duckShape(DEFAULT_DUCK, synthTempo());
    expect(duckLength(shape)).toBeCloseTo(60 / 128, 9);
    const buf = d[0]!.buffer!;
    expect(buf.length).toBe(Math.ceil(duckLength(shape) * ctx.sampleRate) + 1);
    expect(buf.getChannelData(0)[Math.round(0.01 * ctx.sampleRate)]).toBe(1);
    // One envelope buffer for every kick.
    expect(new Set(d.map((s) => s.buffer)).size).toBe(1);
  });

  it('pulls the gain down by the amount: the shaper clamps overlapping ducks at full depth', () => {
    const { ctx, e } = setup();
    const before = ctx.created.length;
    e.mix('pad', mix({ duck: { ...DEFAULT_DUCK, amount: 0.6 } }));
    const shaper = ctx.created.slice(before).find((n): n is FakeShaper => n instanceof FakeShaper)!;
    expect(Array.from(shaper.curve!)).toEqual([0, 0, -1]);
    const amount = shaper.outputs[0] as FakeGain;
    expect(amount.gain.value).toBeCloseTo(0.6);
    // Into the duck's gain (resting at 1), which sits right before the fader.
    const duckGain = ctx.created.find((n): n is FakeGain => n instanceof FakeGain && n.gain.inputs.includes(amount))!;
    expect(duckGain.gain.value).toBe(1);
  });

  it('ducks from a chosen track: every note of it, kick or not', () => {
    const { ctx, e } = setup();
    e.mix('pad', mix({ duck: { ...DEFAULT_DUCK, source: 'bass' } }));
    e.play('bass', PAD, 40, 100, 2, 0.5);
    e.play('drums', KIT, 36, 100, 3, 0.1);
    expect(ducks(ctx).map((s) => s.startTime)).toEqual([2]);
  });

  it('keeps ducking from a part that is muted or not soloed (cue), and stops when the ducking track is muted', () => {
    const { ctx, e } = setup();
    e.mix('pad', mix({ duck: DEFAULT_DUCK }));
    const sources = ctx.sources().length;
    e.cue!('drums', KIT, 36, 1);
    e.cue!('drums', KIT, 38, 1.5);
    expect(ducks(ctx).map((s) => s.startTime)).toEqual([1]);
    // Only the duck was made: no sound.
    expect(ctx.sources().length).toBe(sources + 1);
    e.mix('pad', mix({ duck: DEFAULT_DUCK }, true));
    e.cue!('drums', KIT, 36, 2);
    expect(ducks(ctx)).toHaveLength(1);
  });

  it('takes back ducks of notes stopped before they start, and on silence', () => {
    const { ctx, e } = setup();
    e.mix('pad', mix({ duck: { ...DEFAULT_DUCK, source: 'lead' } }));
    const h = e.noteOn('lead', PAD, 60, 100, 2);
    const c = e.cue!('lead', PAD, 62, 3);
    ctx.currentTime = 1;
    h.stop(1);
    c.stop(1);
    const [a, b] = ducks(ctx);
    expect(a!.stopTime).toBe(1);
    expect(b!.stopTime).toBe(1);
    e.noteOn('lead', PAD, 64, 100, 4);
    e.silence();
    expect(ducks(ctx)[2]!.stopTime).toBe(1);
  });

  it('lines every channel up with a compressor’s look-ahead, and ducks when the kick gets there', () => {
    const { ctx, e } = setup();
    const before = ctx.created.length;
    e.mix('pad', mix({ duck: DEFAULT_DUCK }));
    e.mix('drums', mix());
    const padNodes = ctx.created.slice(before);
    expect(padNodes.some((n) => n instanceof FakeDelay)).toBe(false);
    e.mix('bass', mix({ comp: DEFAULT_COMP }));
    // The others are delayed to match.
    const aligns = ctx.created.filter((n): n is FakeDelay => n instanceof FakeDelay && n.delayTime.value === COMP_LATENCY);
    expect(aligns).toHaveLength(2);
    e.play('drums', KIT, 36, 100, 1, 0.1);
    expect(ducks(ctx)[0]!.startTime).toBeCloseTo(1 + COMP_LATENCY, 9);
    // The compressor gone: no delays in the way any more.
    e.mix('bass', mix({ comp: { ...DEFAULT_COMP, on: false } }));
    for (const a of aligns) expect(ctx.created.some((n) => n.outputs.includes(a))).toBe(false);
  });

  it('sends to one shared tempo delay, timed to the tempo, straight or ping-pong', () => {
    setSynthTempo(120);
    const { ctx, e } = setup();
    expect(ctx.created.some((n) => n instanceof FakeDelay)).toBe(false);
    e.mix('a', mix({ delay: 0.3 }));
    e.mix('b', mix({ delay: 0.5 }));
    const delays = ctx.created.filter((n): n is FakeDelay => n instanceof FakeDelay);
    expect(delays).toHaveLength(2);
    // The default: a dotted eighth.
    for (const d of delays) expect(d.delayTime.value).toBeCloseTo(0.375, 9);
    e.bus!({ delay: { time: '1/4', feedback: 0.5, lowCut: 300, highCut: 5000, pingPong: false } });
    for (const d of delays) expect(d.delayTime.value).toBeCloseTo(0.5, 9);
    // Each track's send feeds the one delay's input.
    const input = ctx.created.filter((n): n is FakeGain => n instanceof FakeGain && n.gain.value === 0.3)[0]!.outputs[0]!;
    const sends = ctx.created.filter((n): n is FakeGain => n instanceof FakeGain && n.outputs.includes(input));
    expect(sends.map((s) => s.gain.value).sort()).toEqual([0.3, 0.5]);
  });

  it('puts the master EQ and glue compressor between the master volume and the limiter only while on', () => {
    const { ctx, e } = setup();
    const limiter = ctx.created.find((n): n is FakeCompressor => n instanceof FakeCompressor)!;
    const feeding = () => ctx.created.filter((n) => n.outputs.includes(limiter));
    const master = feeding()[0]!;
    expect(master).toBeInstanceOf(FakeGain);
    e.bus!({ master: { glue: { ...DEFAULT_COMP, threshold: -14, ratio: 2 }, eq: { ...FLAT_EQ, highGain: 2 } } });
    const kinds = path(master, limiter).map((n) => (n instanceof FakeBiquad ? n.type : n.constructor.name));
    expect(kinds).toEqual(['FakeGain', 'lowshelf', 'peaking', 'highshelf', 'FakeCompressor', 'FakeGain']);
    e.bus!(undefined);
    expect(feeding()).toEqual([master]);
  });
});
