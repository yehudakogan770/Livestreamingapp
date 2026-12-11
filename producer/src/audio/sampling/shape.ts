// How a note of a sound made in the Sampler is shaped: its filter (with soft
// notes darker when asked) and its envelope (attack, decay, sustain, release),
// as a hardware sampler plays a sample. Used by the engine (sampler.ts's
// playSample) and by the Sampler while editing, so both sound the same.

import type { SamplerPlay } from '../../formats/sounds/samplerDoc';
import type { Voice } from '../voice';

/** The cutoff a note of velocity `vel` (0–1) gets. */
export function noteCutoff(play: SamplerPlay, vel: number): number {
  return play.cutoff * Math.pow(2, -(1 - Math.max(0, Math.min(1, vel))) * play.velFilter * 4);
}

/** The filter's Q: in dB for low and high pass (as Web Audio has it), a plain Q for band pass. */
export function samplerQ(play: SamplerPlay): number {
  return play.filter === 'bandpass' ? 0.7 + play.res * 11 : play.res * 18;
}

/**
 * Send `src` through the note's filter and envelope into `v.out`. A sound
 * with no sustain ends by itself after its decay.
 */
export function shapeSamplerNote(v: Voice, src: AudioNode, play: SamplerPlay, vel: number) {
  let head: AudioNode = src;
  if (play.filter !== 'off') {
    const f = v.filter(play.filter, noteCutoff(play, vel), samplerQ(play));
    head.connect(f);
    head = f;
  }
  const amp = v.amp({ a: play.a, d: play.d, s: play.s, r: Math.max(0.005, play.r) });
  head.connect(amp);
  amp.connect(v.out);
}
