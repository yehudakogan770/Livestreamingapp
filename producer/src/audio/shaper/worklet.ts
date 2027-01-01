// The Shaper's AudioWorklet processor as text (node.ts and the dynamics
// worklet, audio/dynamics/node.ts, which loads it with its own).

import { shaperDsp } from './dsp';

export const SHAPER_WORKLET = `
const SHAPER = (${shaperDsp.toString()})();
class LumoraShaper extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'seq', defaultValue: 0 },
      { name: 'mark', defaultValue: 0 },
      { name: 'off', defaultValue: 0 },
      { name: 'tempo', defaultValue: 120, minValue: 1, maxValue: 1000 },
      { name: 'trig', defaultValue: 0 },
    ];
  }
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.p = SHAPER.makeShaper(sampleRate, o.settings);
    this.report = !!o.report;
    this.frame = 0;
    this.told = 0;
    this.port.onmessage = (e) => this.p.set(e.data);
  }
  process(inputs, outputs, params) {
    const out = outputs[0];
    if (!out || !out.length) return true;
    const L = out[0];
    const R = out[1] || out[0];
    const inp = inputs[0];
    if (inp && inp.length) { L.set(inp[0]); R.set(inp[1] || inp[0]); } else { L.fill(0); R.fill(0); }
    const frame = typeof currentFrame === 'number' ? currentFrame : this.frame;
    this.p.process(L, R, L.length, frame, params.seq, params.mark, params.off, params.tempo, params.trig);
    this.frame = frame + L.length;
    if (this.report && frame - this.told >= 1024) {
      this.told = frame;
      this.port.postMessage({ phase: this.p.phase(), value: this.p.value(), frame });
    }
    return true;
  }
}
registerProcessor('lumora-shaper', LumoraShaper);
`;
