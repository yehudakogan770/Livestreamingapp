// The vocoder on the audio thread: one AudioWorkletNode per part that has
// it on (the processor itself is in worklet.ts, part of the app's one
// worklet module), in every audio context that loads it: the one that plays,
// and each OfflineAudioContext that draws a file (the same code as the tests).
//
// Input 0 is the carrier (the part's own sound), input 1 the modulator (the
// sidechain: a part, an audio track or the mic, bus.ts). The built-in
// carrier's notes come in as eight k-rate parameters (Hz, 0: silent), set
// on the audio clock by the engine, so a file's notes land on the same
// samples as when playing.

import { dynamicsLoaded, loadDynamics } from '../dynamics/node';
import type { VocoderSettings } from './dsp';
import { VOCODER_SLOT_NAMES as NAMES } from './worklet';

export { VOCODER_SLOTS } from './worklet';

/** One vocoder on the audio thread: the carrier into `node`'s input 0, the modulator into input 1. */
export interface VocoderNode {
  node: AudioWorkletNode;
  set(s: VocoderSettings): void;
  /** The built-in carrier's slot `i` (Hz, 0: silent). */
  slot(i: number): AudioParam;
}

/** A vocoder on `ctx` (null until the worklet is loaded there: the caller puts it in later). */
export function makeVocoderNode(ctx: BaseAudioContext, settings: VocoderSettings): VocoderNode | null {
  if (!dynamicsLoaded(ctx)) {
    void loadDynamics(ctx);
    return null;
  }
  const node = new AudioWorkletNode(ctx, 'lumora-vocoder', {
    numberOfInputs: 2,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
    processorOptions: { settings },
  });
  let last = JSON.stringify(settings);
  return {
    node,
    set(s) {
      const j = JSON.stringify(s);
      if (j === last) return;
      last = j;
      node.port.postMessage(s);
    },
    slot(i) {
      return node.parameters.get(NAMES[i]!)!;
    },
  };
}
