// Capture audio's memory: the master output is always kept for the last 30,
// 60 or 120 seconds (a ring on the audio thread, 16-bit, about 11 MB for a
// minute), whether or not anything was recording, so a happy accident can
// be kept afterwards (app/retroAudio.ts trims it and lines it up with the
// bars). It rests during long silence while stopped, costing next to
// nothing; while the transport plays, silence is kept too, so the bars stay
// in place. Everything stays on this device.
//
// Where a browser has no AudioWorklet, a ScriptProcessor does the same on
// the page.

import { dynamicsDsp, type Ring } from '../audio/dynamics/dsp';
import { loadDynamics } from '../audio/dynamics/node';

export const RETRO_SECONDS = [30, 60, 120] as const;
export type RetroSeconds = (typeof RETRO_SECONDS)[number];
const KEY = 'lumora.producer.retroSeconds';

/** What the ring held when asked. */
export interface RetroSound {
  left: Float32Array;
  right: Float32Array;
  rate: number;
  /** Audio-clock seconds just after the last frame. */
  end: number;
  /** How many of the last frames follow each other with no silence left out (the bars can be found in those). */
  contiguous: number;
}

function savedSeconds(): RetroSeconds {
  try {
    const v = Number(localStorage.getItem(KEY));
    return (RETRO_SECONDS as readonly number[]).includes(v) ? (v as RetroSeconds) : 60;
  } catch {
    return 60;
  }
}

class RetroRecorder {
  private ctx: BaseAudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private fallback: { proc: ScriptProcessorNode; ring: Ring } | null = null;
  private asks = new Map<number, (s: RetroSound) => void>();
  private nextAsk = 1;
  private holding = false;
  seconds: RetroSeconds = savedSeconds();

  /** Keep what comes out of `from` on `ctx` (the master output). */
  attach(ctx: AudioContext, from: AudioNode) {
    if (this.ctx === ctx) return;
    this.ctx = ctx;
    void loadDynamics(ctx).then((ok) => {
      if (this.ctx !== ctx) return;
      if (ok) {
        const node = new AudioWorkletNode(ctx, 'lumora-ring', {
          numberOfInputs: 1,
          numberOfOutputs: 0,
          channelCount: 2,
          channelCountMode: 'explicit',
          processorOptions: { seconds: this.seconds },
        });
        node.port.onmessage = (e: MessageEvent<RetroSound & { id: number }>) => {
          const done = this.asks.get(e.data.id);
          this.asks.delete(e.data.id);
          done?.(e.data);
        };
        from.connect(node);
        this.node = node;
      } else if (typeof ctx.createScriptProcessor === 'function') {
        const proc = ctx.createScriptProcessor(4096, 2, 2);
        const ring = dynamicsDsp().makeRing(ctx.sampleRate, this.seconds);
        proc.onaudioprocess = (e) => {
          const a = e.inputBuffer.getChannelData(0);
          const b = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : a;
          ring.write(a, b, a.length, e.playbackTime);
          for (let c = 0; c < e.outputBuffer.numberOfChannels; c++) e.outputBuffer.getChannelData(c).fill(0);
        };
        from.connect(proc);
        proc.connect(ctx.destination);
        this.fallback = { proc, ring };
      }
      this.hold(this.holding, true);
    });
  }

  /** True once the sound is being kept. */
  get available(): boolean {
    return !!this.node || !!this.fallback;
  }

  /** While the transport plays, silence is kept too. */
  hold(on: boolean, force = false) {
    if (on === this.holding && !force) return;
    this.holding = on;
    this.node?.port.postMessage({ type: 'hold', on });
    this.fallback?.ring.hold(on);
  }

  /** Keep 30, 60 or 120 seconds from now on (what was kept is let go). */
  setSeconds(s: RetroSeconds) {
    if (s === this.seconds) return;
    this.seconds = s;
    try {
      localStorage.setItem(KEY, String(s));
    } catch {
      // Storage off: the choice lasts until the page closes.
    }
    this.node?.port.postMessage({ type: 'seconds', seconds: s });
    if (this.fallback && this.ctx) this.fallback.ring = dynamicsDsp().makeRing(this.ctx.sampleRate, s);
    this.hold(this.holding, true);
  }

  /** What was kept, oldest first (null: nothing is being kept in this browser, or nothing has played yet). */
  async snapshot(): Promise<RetroSound | null> {
    if (this.node) {
      const id = this.nextAsk++;
      const node = this.node;
      return new Promise<RetroSound | null>((resolve) => {
        const timer = setTimeout(() => {
          this.asks.delete(id);
          resolve(null);
        }, 3000);
        this.asks.set(id, (s) => {
          clearTimeout(timer);
          resolve(s.left.length ? s : null);
        });
        node.port.postMessage({ type: 'snapshot', id });
      });
    }
    if (this.fallback && this.ctx) {
      const s = this.fallback.ring.snapshot();
      return s.left.length ? { ...s, rate: this.ctx.sampleRate } : null;
    }
    return null;
  }
}

/** The page's recorder (the master bus attaches it; the transport tells it when it plays). */
export const retro = new RetroRecorder();
