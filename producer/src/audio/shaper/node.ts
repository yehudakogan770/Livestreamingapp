// The Shaper on the audio thread: its processor joins the dynamics worklet
// (audio/dynamics/node.ts loads them together on every audio context, the
// one that plays and each one that draws a file), so the exported sound is
// the same code as the one heard.
//
// The song's place and the retriggers reach it as AudioParam events (see
// dsp.ts), which land on the exact frame both live and in a file. While it
// plays live it tells the page where in the curve it is (the moving line on
// the curve), a few dozen times a second.

import { dynamicsLoaded, loadDynamics } from '../dynamics/node';
import type { ShaperDspSettings } from './dsp';
import { shaperMark } from './settings';

/** One Shaper on the audio thread: sound in and out of `node`. */
export interface ShaperNode {
  node: AudioWorkletNode;
  set(s: ShaperDspSettings): void;
  /** At audio-clock time `when` the song is at quarter note `qn` (counted modulo `wrap`), at `tempo`. */
  mark(when: number, qn: number, tempo: number, wrap: number): void;
  /** Start the curve again at `when` (Retrigger: on a part's notes). */
  trigger(when: number): void;
  /** Take back marks and retriggers after `when` (the transport stopped or jumped). */
  cancel(when: number): void;
  /** Where in the curve it was when it last told (live only; null before). */
  phase(): { phase: number; value: number } | null;
}

/** A Shaper on `ctx` (null until the worklet is loaded there: the caller leaves it out and tries again). */
export function makeShaperNode(ctx: BaseAudioContext, settings: ShaperDspSettings, tempo: number): ShaperNode | null {
  if (!dynamicsLoaded(ctx)) {
    void loadDynamics(ctx);
    return null;
  }
  const live = 'baseLatency' in ctx;
  const node = new AudioWorkletNode(ctx, 'lumora-shaper', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
    processorOptions: { settings, report: live },
  });
  const p = (name: string) => node.parameters.get(name)!;
  const seq = p('seq');
  const mark = p('mark');
  const off = p('off');
  const tempoP = p('tempo');
  const trig = p('trig');
  tempoP.value = tempo;
  let seqN = 0;
  let trigN = 0;
  let last = JSON.stringify(settings);
  let told: { phase: number; value: number } | null = null;
  if (live) node.port.onmessage = (e: MessageEvent<{ phase: number; value: number }>) => (told = e.data);
  const sr = ctx.sampleRate;
  return {
    node,
    set(s) {
      const j = JSON.stringify(s);
      if (j === last) return;
      last = j;
      node.port.postMessage(s);
    },
    mark(when, qn, bpm, wrap) {
      const e = shaperMark(Math.max(when, ctx.currentTime), when, qn, bpm, wrap, sr);
      seqN = (seqN + 1) % 1_000_000;
      tempoP.setValueAtTime(bpm, e.time);
      mark.setValueAtTime(e.mark, e.time);
      off.setValueAtTime(e.off, e.time);
      seq.setValueAtTime(seqN + 1, e.time);
    },
    trigger(when) {
      trigN = (trigN + 1) % 1_000_000;
      trig.setValueAtTime(trigN + 1, Math.max(when, ctx.currentTime));
    },
    cancel(when) {
      for (const x of [seq, mark, off, tempoP, trig]) x.cancelScheduledValues(Math.max(when, ctx.currentTime));
    },
    phase: () => told,
  };
}
