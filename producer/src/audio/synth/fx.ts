// The synth presets' own effects, made once per track in front of its channel
// (as the engine's chorus and room): a tempo delay (dotted eighth, ping-pong),
// a hall, chorus with hall ("wide") and delay with hall ("space"). The engine
// keeps the input it gets back and sends every note of the preset into it.

import { onSynthTempo, synthTempo, type SynthFx } from './patch';

/** Delays made so far, retimed when the tempo changes (per context, dropped with it). */
const delays = new Map<DelayNode, BaseAudioContext>();
let listening = false;

function delayTime(bpm: number): number {
  // A dotted eighth: the classic dance-music echo.
  return Math.min(1.9, (60 / bpm) * 0.75);
}

function retime(bpm: number) {
  for (const [d, ctx] of delays) {
    try {
      d.delayTime.setTargetAtTime(delayTime(bpm), ctx.currentTime, 0.05);
    } catch {
      delays.delete(d);
    }
  }
}

/** A stereo ping-pong delay from `input` into `out`, mixed in at `wet`. */
function pingPong(ctx: BaseAudioContext, input: AudioNode, out: AudioNode, wet: number) {
  const time = delayTime(synthTempo());
  const left = ctx.createDelay(2);
  const right = ctx.createDelay(2);
  left.delayTime.value = time;
  right.delayTime.value = time;
  // Only a live context follows tempo changes (a render is made at one tempo, and is not kept).
  if ('baseLatency' in ctx) {
    delays.set(left, ctx);
    delays.set(right, ctx);
    if (!listening) {
      listening = true;
      onSynthTempo(retime);
    }
  }
  const fb = ctx.createGain();
  fb.gain.value = 0.38;
  // The echoes get darker and thinner as they repeat, so they stay behind the sound.
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 4200;
  const thin = ctx.createBiquadFilter();
  thin.type = 'highpass';
  thin.frequency.value = 250;
  const send = ctx.createGain();
  send.gain.value = wet;
  const merger = ctx.createChannelMerger(2);
  input.connect(send);
  send.connect(thin);
  thin.connect(left);
  left.connect(right);
  right.connect(tone);
  tone.connect(fb);
  fb.connect(left);
  left.connect(merger, 0, 0);
  right.connect(merger, 0, 1);
  merger.connect(out);
}

/** A short burst of decaying noise (per context): diffuses the sound going into the hall's combs. */
const diffusers = new WeakMap<BaseAudioContext, AudioBuffer>();
function diffuser(ctx: BaseAudioContext): AudioBuffer {
  let b = diffusers.get(ctx);
  if (!b) {
    const sr = ctx.sampleRate;
    const n = Math.round(0.07 * sr);
    b = ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let x = 0x9e3779b9 ^ (c * 0x85ebca6b);
      let sum = 0;
      for (let i = 0; i < n; i++) {
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        d[i] = ((x >>> 0) / 4294967296 - 0.5) * Math.exp((-5 * i) / n);
        sum += d[i]! * d[i]!;
      }
      const k = 1 / Math.sqrt(sum);
      for (let i = 0; i < n; i++) d[i]! *= k;
    }
    diffusers.set(ctx, b);
  }
  return b;
}

/** Comb delays of the hall (seconds), left and right; mutually prime in samples at any common rate. */
const HALL_COMBS = [
  [0.0437, 0.0511, 0.0593, 0.0671],
  [0.0461, 0.0539, 0.0617, 0.0697],
];
/** The hall's decay to -60 dB (seconds). */
const HALL_RT60 = 2.6;

/**
 * A hall mixed in at `wet`: the sound diffused by a 70 ms noise burst, then
 * four damped feedback combs per side (darker as it decays). Made of delays,
 * so a dozen of them cost less than one long convolution.
 */
function hall(ctx: BaseAudioContext, input: AudioNode, out: AudioNode, wet: number) {
  const lowCut = ctx.createBiquadFilter();
  lowCut.type = 'highpass';
  lowCut.frequency.value = 280;
  const diffuse = ctx.createConvolver();
  diffuse.normalize = false;
  diffuse.buffer = diffuser(ctx);
  const split = ctx.createChannelSplitter(2);
  const merge = ctx.createChannelMerger(2);
  input.connect(lowCut);
  lowCut.connect(diffuse);
  diffuse.connect(split);
  HALL_COMBS.forEach((side, ch) => {
    const sum = ctx.createGain();
    sum.gain.value = wet / Math.sqrt(side.length);
    for (const t of side) {
      const d = ctx.createDelay(0.1);
      d.delayTime.value = t;
      const damp = ctx.createBiquadFilter();
      damp.type = 'lowpass';
      damp.frequency.value = 5200;
      // Butterworth (no peak at the cutoff): the loop gain stays under 1 at every frequency.
      damp.Q.value = -3.0103;
      const fb = ctx.createGain();
      fb.gain.value = Math.pow(10, (-3 * t) / HALL_RT60);
      split.connect(d, ch);
      d.connect(damp);
      damp.connect(fb);
      fb.connect(d);
      damp.connect(sum);
    }
    sum.connect(merge, 0, ch);
  });
  merge.connect(out);
}

/** A stereo chorus (two slowly moving short delays, one each side). */
function chorus(ctx: BaseAudioContext, input: AudioNode, out: AudioNode, lfo: (hz: number) => OscillatorNode) {
  [-1, 1].forEach((side, i) => {
    const delay = ctx.createDelay(0.05);
    delay.delayTime.value = 0.012 + i * 0.005;
    const depth = ctx.createGain();
    depth.gain.value = 0.0025;
    lfo(0.45 + i * 0.21).connect(depth);
    depth.connect(delay.delayTime);
    const wet = ctx.createGain();
    wet.gain.value = 0.45;
    input.connect(delay);
    delay.connect(wet);
    if (typeof ctx.createStereoPanner === 'function') {
      const pan = ctx.createStereoPanner();
      pan.pan.value = side * 0.9;
      wet.connect(pan);
      pan.connect(out);
    } else wet.connect(out);
  });
}

/**
 * The input of effect `kind` in front of `out` (a track's channel): the dry
 * sound passes straight through, the effect is mixed in. `lfo` makes a
 * running sine (the engine's, so a split render stays in step). Returns
 * undefined for the engine's own effects (chorus, room).
 */
export function synthFxInput(ctx: BaseAudioContext, kind: SynthFx, out: AudioNode, lfo: (hz: number) => OscillatorNode): AudioNode | undefined {
  if (kind === 'chorus' || kind === 'room') return undefined;
  const input = ctx.createGain();
  input.connect(out);
  if (kind === 'delay') pingPong(ctx, input, out, 0.32);
  else if (kind === 'hall') hall(ctx, input, out, 0.32);
  else if (kind === 'wide') {
    chorus(ctx, input, out, lfo);
    hall(ctx, input, out, 0.22);
  } else {
    pingPong(ctx, input, out, 0.24);
    hall(ctx, input, out, 0.26);
  }
  return input;
}
