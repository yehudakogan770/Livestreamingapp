// The granular engine on the audio thread: the text of two AudioWorklet
// processors, added to the app's one worklet module (dynamics/node.ts), so
// every audio context that loads it (the one that plays, and each
// OfflineAudioContext that draws a file or a keyboard sample pack) plays
// grains with the very same code as the tests (grainDsp.ts).
//
// lumora-grain-source: made once per sound and context, it keeps the sound's
// samples in the audio thread's memory (its options carry them, so they are
// there before any later note's processor runs).
// lumora-grain: one note. Its input is the note's gate (a constant source the
// voice starts and stops with the note): silent before, and done for good
// once the gate has gone (the processor then lets itself go).

import { grainDsp } from './grainDsp';

/** The parameters of a note's processor (k-rate), in the order of GrainParams. */
export const GRAIN_PARAMS = ['position', 'scan', 'spray', 'size', 'density', 'pitchSpray', 'spread', 'reverse', 'level', 'detune', 'freeze'] as const;
export type GrainParamName = (typeof GRAIN_PARAMS)[number];

export const GRAIN_WORKLET = `
const GDSP = (${grainDsp.toString()})();
const GSRC = globalThis.__lumoraGrainSources || (globalThis.__lumoraGrainSources = new Map());
const GNAMES = ${JSON.stringify(GRAIN_PARAMS)};
class LumoraGrainSource extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    if (o.id && o.ch) GSRC.set(o.id, { ch: o.ch, rate: o.rate });
  }
  process() { return false; }
}
registerProcessor('lumora-grain-source', LumoraGrainSource);
class LumoraGrain extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return GNAMES.map((name) => ({ name, defaultValue: 0, minValue: -1e6, maxValue: 1e6, automationRate: 'k-rate' }));
  }
  constructor(options) {
    super();
    this.o = (options && options.processorOptions) || {};
    this.v = null;
    this.seen = false;
    this.wait = 0;
    this.p = {};
  }
  process(inputs, outputs, params) {
    const out = outputs[0];
    if (!out || !out.length) return true;
    const L = out[0];
    const R = out[1] || out[0];
    L.fill(0);
    if (R !== L) R.fill(0);
    const inp = inputs[0];
    if (!inp || !inp.length) {
      if (this.seen) return false;
      // Never started (a note that was taken back): let go after 30 seconds.
      return ++this.wait < sampleRate * 30 / 128;
    }
    this.seen = true;
    if (!this.v) {
      const s = GSRC.get(this.o.src);
      if (!s) return true;
      this.v = GDSP.makeVoice(sampleRate, s, this.o.opts);
    }
    const p = this.p;
    for (let i = 0; i < GNAMES.length; i++) p[GNAMES[i]] = params[GNAMES[i]][0];
    this.v.process(L, R, L.length, p);
    return true;
  }
}
registerProcessor('lumora-grain', LumoraGrain);
`;
