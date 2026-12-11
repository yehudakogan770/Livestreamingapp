// Getting sound into the Sampler: an audio file (WAV and AIFF read here at
// their own rate and resolution; MP3, Ogg, FLAC, M4A and the rest decoded by
// the browser), or a recording from a microphone or line input, with a level
// meter and an optional count-in. Nothing leaves the device.

import { isAiff, readAiff } from '../../formats/sounds/aiff';
import { isWav, readWav } from '../../formats/sounds/wavRead';
import { MAX_AUDIO_FILE } from '../../formats/sounds/types';
import { makeClip, pcmToClip, type Clip } from './clip';

/** File types the Sampler opens (for the file chooser). */
export const AUDIO_ACCEPT = 'audio/*,.wav,.wave,.aif,.aiff,.mp3,.ogg,.oga,.opus,.flac,.m4a,.aac,.webm';

/** A recording read from a file's bytes. `decode` is the browser's decoder (for compressed files). */
export async function clipFromBytes(bytes: Uint8Array, decode: (b: ArrayBuffer) => Promise<AudioBuffer>): Promise<Clip> {
  if (bytes.length > MAX_AUDIO_FILE) throw new Error('This file is too big to open in the Sampler.');
  if (isWav(bytes)) {
    try {
      return pcmToClip(readWav(bytes).pcm);
    } catch {
      // A WAV kind the reader doesn't take (ADPCM...): the browser may.
    }
  }
  if (isAiff(bytes)) return pcmToClip(readAiff(bytes).pcm);
  let b: AudioBuffer;
  try {
    b = await decode(bytes.slice().buffer);
  } catch {
    throw new Error('This file could not be read as audio. Try a WAV, MP3, Ogg or FLAC file.');
  }
  return clipFromBuffer(b);
}

export function clipFromBuffer(b: AudioBuffer): Clip {
  const chans: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, b.numberOfChannels); c++) chans.push(b.getChannelData(c).slice());
  return makeClip(chans, b.sampleRate);
}

// ---- Recording ---------------------------------------------------------------------------------

export interface InputDevice {
  id: string;
  label: string;
}

/** The inputs to record from (names show once the browser has been allowed to use one). */
export async function inputDevices(): Promise<InputDevice[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Input ${i + 1}` }));
  } catch {
    return [];
  }
}

export function canRecord(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

/** Why recording could not start, in words. */
export function recordError(e: unknown): string {
  const name = (e as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Lumora Producer is not allowed to use the microphone. Allow it in the browser’s site settings (or Windows privacy settings) and try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone or line input was found.';
  if (name === 'NotReadableError') return 'The input is in use by another app.';
  return e instanceof Error ? e.message : 'Recording could not start.';
}

const WORKLET = `
class LumoraTake extends AudioWorkletProcessor {
  process(inputs) {
    const ins = inputs[0];
    if (ins && ins.length) this.port.postMessage({ t: currentTime, ch: ins.map((c) => c.slice()) });
    return true;
  }
}
registerProcessor('lumora-take', LumoraTake);
`;

/**
 * An open input: its level, and taking what comes in. Open it, watch `level()`,
 * `start()` to record (after an optional count-in), `stop()` for the clip,
 * `close()` when done.
 */
export class Recorder {
  private chunks: { t: number; ch: Float32Array[] }[] = [];
  private taking = false;
  private from = 0;
  private analyser: AnalyserNode;
  private buf: Float32Array<ArrayBuffer>;
  private node: AudioNode | null = null;
  private source: MediaStreamAudioSourceNode;
  private sink: GainNode;
  private held = 0;
  private heldAt = 0;
  clipped = false;

  private constructor(
    readonly ctx: AudioContext,
    private readonly stream: MediaStream,
  ) {
    this.source = ctx.createMediaStreamSource(stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.buf = new Float32Array(this.analyser.fftSize);
    this.source.connect(this.analyser);
    // The taking node must reach the output to run; silent.
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.sink.connect(ctx.destination);
  }

  static async open(ctx: AudioContext, deviceId?: string): Promise<Recorder> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        // A sampler wants the sound as it is: no voice-call processing.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: { ideal: 2 },
      },
    });
    const r = new Recorder(ctx, stream);
    await r.connect();
    return r;
  }

  private take(t: number, ch: Float32Array[]) {
    if (this.taking) this.chunks.push({ t, ch });
  }

  private async connect() {
    const ctx = this.ctx;
    try {
      if (!ctx.audioWorklet) throw new Error('no worklet');
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      const n = new AudioWorkletNode(ctx, 'lumora-take', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit' });
      n.port.onmessage = (e: MessageEvent<{ t: number; ch: Float32Array[] }>) => this.take(e.data.t, e.data.ch);
      this.node = n;
    } catch {
      // Older browsers: a script processor.
      const n = ctx.createScriptProcessor(4096, 2, 2);
      n.onaudioprocess = (e) => {
        const ch: Float32Array[] = [];
        for (let c = 0; c < e.inputBuffer.numberOfChannels; c++) ch.push(e.inputBuffer.getChannelData(c).slice());
        this.take(e.playbackTime, ch);
      };
      this.node = n;
    }
    this.source.connect(this.node);
    this.node.connect(this.sink);
  }

  /** The input's peak level now (0–1, held a moment so a meter can show it), and whether it clipped. */
  level(): number {
    this.analyser.getFloatTimeDomainData(this.buf);
    let p = 0;
    for (let i = 0; i < this.buf.length; i++) p = Math.max(p, Math.abs(this.buf[i]!));
    if (p >= 0.999) this.clipped = true;
    const now = this.ctx.currentTime;
    if (p >= this.held || now - this.heldAt > 0.8) {
      this.held = p;
      this.heldAt = now;
    }
    return p;
  }

  /** The held peak (for the meter's peak line). */
  peakHold(): number {
    return this.held;
  }

  /** Start taking; what comes in before `at` (seconds on the context's clock: after a count-in) is left out. */
  start(at = this.ctx.currentTime) {
    this.chunks = [];
    this.from = at;
    this.clipped = false;
    this.taking = true;
  }

  get recording(): boolean {
    return this.taking;
  }

  /** Seconds taken so far (from the start point). */
  seconds(): number {
    return Math.max(0, this.ctx.currentTime - this.from);
  }

  /** Stop taking and give the clip. */
  stop(): Clip {
    this.taking = false;
    const rate = this.ctx.sampleRate;
    const nCh = Math.max(1, ...this.chunks.map((c) => c.ch.length));
    // Mono inputs arrive as two equal channels on some systems: keep one then.
    const stereo = nCh > 1 && this.chunks.some((c) => c.ch[1] && c.ch[0] && c.ch[1].some((v, i) => Math.abs(v - c.ch[0]![i]!) > 1e-6));
    const parts: Float32Array[][] = [[], []];
    let total = 0;
    for (const c of this.chunks) {
      const skip = Math.max(0, Math.round((this.from - c.t) * rate));
      const n = (c.ch[0]?.length ?? 0) - skip;
      if (n <= 0) continue;
      parts[0]!.push(c.ch[0]!.subarray(skip));
      if (stereo) parts[1]!.push((c.ch[1] ?? c.ch[0]!).subarray(skip));
      total += n;
    }
    const join = (list: Float32Array[]) => {
      const out = new Float32Array(total);
      let at = 0;
      for (const p of list) {
        out.set(p, at);
        at += p.length;
      }
      return out;
    };
    this.chunks = [];
    return makeClip(stereo ? [join(parts[0]!), join(parts[1]!)] : [join(parts[0]!)], rate);
  }

  close() {
    this.taking = false;
    try {
      this.source.disconnect();
      this.node?.disconnect();
      this.sink.disconnect();
    } catch {
      // Already apart.
    }
    for (const t of this.stream.getTracks()) t.stop();
  }
}

/** Schedule a count-in of `beats` clicks at `bpm` from `at`; returns when it ends (the downbeat). */
export function countIn(ctx: BaseAudioContext, out: AudioNode, bpm: number, beats: number, at = ctx.currentTime + 0.1): number {
  const beat = 60 / Math.max(30, Math.min(300, bpm));
  for (let i = 0; i < beats; i++) {
    const t = at + i * beat;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = i === 0 ? 1760 : 1320;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.35, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + 0.08);
  }
  return at + beats * beat;
}
