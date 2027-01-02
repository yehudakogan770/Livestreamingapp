// The multiband compressor and the transient shaper on the audio thread:
// an AudioWorklet made from dsp.ts's own text, loaded once per audio context
// (the one that plays, and each OfflineAudioContext that draws a file, so the
// exported sound is the very same code as the one heard). The retrospective
// recorder's ring runs here too (play/retro.ts), and so do the granular
// engine's notes (synth/grainWorklet.ts), and so does the vocoder
// (vocoder/worklet.ts).
//
// Where a browser has no AudioWorklet the effects are left out (the sound
// passes through as it is) and the recorder uses a ScriptProcessor.

import { GRAIN_WORKLET } from '../synth/grainWorklet';
import { VOCODER_WORKLET } from '../vocoder/worklet';
import { SHAPER_WORKLET } from '../shaper/worklet';
import { dynamicsDsp, type MultibandSettings, type TransientSettings } from './dsp';
import { AUTO_OFF, AUTO_WORKLET_PARAMS } from '../fxAutomation';

const WORKLET = `
const DSP = (${dynamicsDsp.toString()})();
const DAUTO = ${JSON.stringify(AUTO_WORKLET_PARAMS.dyn)};
class LumoraDyn extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    // Automation (fxAutomation.ts): a lane's value for a knob, or AUTO_OFF.
    return DAUTO.map((name) => ({ name, defaultValue: ${AUTO_OFF}, minValue: -1e6, maxValue: 1e6, automationRate: 'k-rate' }));
  }
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.p = o.kind === 'multiband' ? DSP.makeMultiband(sampleRate, o.settings) : DSP.makeTransient(sampleRate, o.settings);
    this.idle = 0;
    this.port.onmessage = (e) => this.p.set(e.data);
  }
  process(inputs, outputs, params) {
    const out = outputs[0];
    if (!out || !out.length) return true;
    const L = out[0];
    const R = out[1] || out[0];
    if (params) for (const a of DAUTO) this.p.auto(a[1].toLowerCase() + a.slice(2), params[a] ? params[a][0] : -1e5);
    const inp = inputs[0];
    let sound = false;
    if (inp && inp.length) {
      const a = inp[0];
      const b = inp[1] || inp[0];
      for (let i = 0; i < a.length; i++) if (a[i] !== 0 || b[i] !== 0) { sound = true; break; }
      if (sound) { L.set(a); R.set(b); }
    }
    // Silent for a second: nothing left ringing in the filters, nothing to work out.
    if (!sound && ++this.idle > sampleRate / 128) { L.fill(0); R.fill(0); return true; }
    if (sound) this.idle = 0;
    else { L.fill(0); R.fill(0); }
    this.p.process(L, R, L.length);
    return true;
  }
}
registerProcessor('lumora-dyn', LumoraDyn);
class LumoraRing extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.ring = DSP.makeRing(sampleRate, o.seconds || 60);
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'hold') this.ring.hold(m.on);
      else if (m.type === 'seconds') this.ring = DSP.makeRing(sampleRate, m.seconds);
      else if (m.type === 'clear') this.ring.clear();
      else if (m.type === 'snapshot') {
        const s = this.ring.snapshot();
        this.port.postMessage({ id: m.id, left: s.left, right: s.right, end: s.end, contiguous: s.contiguous, rate: sampleRate }, [s.left.buffer, s.right.buffer]);
      }
    };
  }
  process(inputs) {
    const inp = inputs[0];
    if (inp && inp.length) this.ring.write(inp[0], inp[1] || inp[0], inp[0].length, currentTime);
    return true;
  }
}
registerProcessor('lumora-ring', LumoraRing);
${GRAIN_WORKLET}
${VOCODER_WORKLET}
${SHAPER_WORKLET}`;

/** The worklet's text (exported for the test that runs it). */
export const DYNAMICS_WORKLET = WORKLET;

const loading = new WeakMap<BaseAudioContext, Promise<boolean>>();
const loaded = new WeakSet<BaseAudioContext>();

/** Load the worklet on `ctx` (once; false: this browser can't). */
export function loadDynamics(ctx: BaseAudioContext): Promise<boolean> {
  let p = loading.get(ctx);
  if (p) return p;
  p = (async () => {
    if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined' || typeof Blob === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
      loaded.add(ctx);
      return true;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  loading.set(ctx, p);
  return p;
}

/** True once the worklet runs on `ctx`. */
export function dynamicsLoaded(ctx: BaseAudioContext): boolean {
  return loaded.has(ctx);
}

export type DynKind = 'multiband' | 'transient';
type SettingsOf<K extends DynKind> = K extends 'multiband' ? MultibandSettings : TransientSettings;

/** One effect on the audio thread: sound in and out of `node`; `set` changes it in place. */
export interface DynNode<K extends DynKind = DynKind> {
  node: AudioWorkletNode;
  set(s: SettingsOf<K>): void;
}

/** The effect `kind` on `ctx` with `settings` (null until the worklet is loaded there: the caller leaves it out). */
export function makeDynNode<K extends DynKind>(ctx: BaseAudioContext, kind: K, settings: SettingsOf<K>): DynNode<K> | null {
  if (!loaded.has(ctx)) {
    void loadDynamics(ctx);
    return null;
  }
  const node = new AudioWorkletNode(ctx, 'lumora-dyn', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
    processorOptions: { kind, settings },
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
  };
}
