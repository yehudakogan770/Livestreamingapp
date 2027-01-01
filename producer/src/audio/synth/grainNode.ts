// The granular engine's notes on an audio context (main thread side): puts a
// source's samples on the audio thread once per context and makes one
// worklet node per note (grainWorklet.ts). A note can only be made once the
// app's worklet module is loaded on the context and its source is loaded;
// until then the note is left out and the loading starts (as a recorded
// sound's first note is), and a file render waits for both first.

import { dynamicsLoaded, loadDynamics } from '../dynamics/node';
import { GRAIN_PARAMS, type GrainParamName } from './grainWorklet';
import { grainSource, loadGrainSource, type GrainSource } from './grainSources';
import type { GrainOptions } from './grainDsp';

const installed = new WeakMap<BaseAudioContext, Set<string>>();

function install(ctx: BaseAudioContext, id: string, s: GrainSource) {
  let set = installed.get(ctx);
  if (!set) installed.set(ctx, (set = new Set()));
  if (set.has(id)) return;
  // Not connected: its processor only keeps the samples and lets itself go.
  new AudioWorkletNode(ctx, 'lumora-grain-source', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    processorOptions: { id, ch: s.ch, rate: s.rate },
  });
  set.add(id);
}

/** Get `ctx` ready for notes of source `id` (the worklet loaded, the sound loaded and put on the audio thread). */
export async function prepareGrain(ctx: BaseAudioContext, id: string): Promise<boolean> {
  const [ok, s] = await Promise.all([loadDynamics(ctx), loadGrainSource(id)]);
  if (!ok || !s) return false;
  install(ctx, id, s);
  return true;
}

/** True when a note of source `id` can be made on `ctx` now. */
export function grainReady(ctx: BaseAudioContext, id: string): boolean {
  return dynamicsLoaded(ctx) && !!grainSource(id);
}

export interface GrainNote {
  node: AudioWorkletNode;
  param(name: GrainParamName): AudioParam;
}

/**
 * A note's node for source `id` (null, and the loading started, when the
 * context or the sound isn't ready). Its input is the note's gate; its
 * parameters start at `values`.
 */
export function makeGrainNote(ctx: BaseAudioContext, id: string, opts: GrainOptions, values: Record<GrainParamName, number>): GrainNote | null {
  const s = dynamicsLoaded(ctx) ? grainSource(id) : undefined;
  if (!s) {
    void prepareGrain(ctx, id);
    return null;
  }
  install(ctx, id, s);
  const node = new AudioWorkletNode(ctx, 'lumora-grain', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 1,
    channelCountMode: 'explicit',
    processorOptions: { src: id, opts },
  });
  for (const k of GRAIN_PARAMS) node.parameters.get(k)!.value = values[k];
  return { node, param: (name) => node.parameters.get(name)! };
}
