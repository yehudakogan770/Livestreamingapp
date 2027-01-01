// The vocoder's AudioWorklet processor as text, added to the app's one
// worklet module (dynamics/node.ts). Kept apart from node.ts so the worklet
// module can include it without importing back.

import { vocoderDsp } from './dsp';

export const VOCODER_SLOTS = 8;
const NAMES = Array.from({ length: VOCODER_SLOTS }, (_, i) => `n${i}`);

export const VOCODER_WORKLET = `
const VDSP = (${vocoderDsp.toString()})();
const VNAMES = ${JSON.stringify(NAMES)};
class LumoraVocoder extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return VNAMES.map((name) => ({ name, defaultValue: 0, minValue: 0, maxValue: 20000, automationRate: 'k-rate' }));
  }
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.v = VDSP.makeVocoder(sampleRate, o.settings);
    this.notes = new Float64Array(VNAMES.length);
    this.mod = new Float32Array(128);
    this.zero = new Float32Array(128);
    this.port.onmessage = (e) => this.v.set(e.data);
  }
  process(inputs, outputs, params) {
    const out = outputs[0];
    if (!out || !out.length) return true;
    const L = out[0];
    const R = out[1] || out[0];
    const n = L.length;
    if (this.mod.length < n) { this.mod = new Float32Array(n); this.zero = new Float32Array(n); }
    const c = inputs[0];
    const cL = c && c.length ? c[0] : this.zero;
    const cR = c && c.length ? (c[1] || c[0]) : this.zero;
    const m = inputs[1];
    const mod = this.mod;
    if (m && m.length) {
      const a = m[0];
      const b = m[1] || m[0];
      for (let i = 0; i < n; i++) mod[i] = (a[i] + b[i]) * 0.5;
    } else mod.fill(0);
    for (let k = 0; k < VNAMES.length; k++) this.notes[k] = params[VNAMES[k]][0];
    this.v.process(cL, cR, mod, this.notes, L, R, n);
    return true;
  }
}
registerProcessor('lumora-vocoder', LumoraVocoder);
`;

/** The slots' parameter names. */
export const VOCODER_SLOT_NAMES = NAMES;
