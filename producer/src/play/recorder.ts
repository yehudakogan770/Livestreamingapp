// Recording audio (a voice, a guitar) into the song: the microphone or an
// audio interface's input, captured sample-exactly on the song's own audio
// clock (an AudioWorklet notes the clock frame of the first sample), so a
// take lands where it was sung once the latency is taken off.
//
// Latency: what was heard at audio-clock time T left the speakers a little
// later (output latency), and a sample reaches the clock a little after it
// was sung (input latency). A sample stamped T belongs at T minus both.

/** The worklet: passes the input on in blocks of about 0.1 s, each with the clock frame of its first sample. */
const WORKLET = `
class LumoraCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false;
    this.buf = new Float32Array(4096);
    this.n = 0;
    this.first = 0;
    this.peak = 0;
    this.port.onmessage = (e) => {
      if (e.data === 'start') { this.on = true; this.n = 0; }
      else if (e.data === 'stop') { this.flush(); this.on = false; this.port.postMessage({ stopped: true }); }
    };
  }
  flush() {
    if (this.n > 0) {
      this.port.postMessage({ frame: this.first, data: this.buf.slice(0, this.n) });
      this.n = 0;
    }
  }
  process(inputs) {
    const input = inputs[0];
    const len = input && input[0] ? input[0].length : 128;
    let peak = 0;
    for (let i = 0; i < len; i++) {
      let v = 0;
      if (input && input.length) {
        for (let c = 0; c < input.length; c++) v += input[c][i] || 0;
        v /= input.length;
      }
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      if (this.on) {
        if (this.n === 0) this.first = currentFrame + i;
        this.buf[this.n++] = v;
        if (this.n === this.buf.length) this.flush();
      }
    }
    this.peak = Math.max(peak, this.peak * 0.94);
    if ((currentFrame / 128) % 8 === 0) this.port.postMessage({ peak: this.peak });
    return true;
  }
}
registerProcessor('lumora-capture', LumoraCapture);
`;

const loadedWorklet = new WeakSet<BaseAudioContext>();

async function addWorklet(ctx: AudioContext) {
  if (loadedWorklet.has(ctx)) return;
  if (!ctx.audioWorklet) throw new Error('This browser cannot record here. Use Chrome, Edge or Safari, or the desktop app.');
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
    loadedWorklet.add(ctx);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A take as captured: mono samples at the clock's rate, and the clock time of the first. */
export interface Capture {
  samples: Float32Array;
  rate: number;
  /** Audio-clock seconds the first sample reached the clock. */
  time: number;
}

/** The microphone (or interface input) open for recording, with its level and monitoring. */
export class MicInput {
  readonly ctx: AudioContext;
  private stream: MediaStream;
  private source: MediaStreamAudioSourceNode;
  private node: AudioWorkletNode;
  private monitorGain: GainNode;
  private sink: GainNode;
  private chunks: { frame: number; data: Float32Array }[] = [];
  private stopped: (() => void) | null = null;
  /** The input's level now (0–1, the peak with a short fall). */
  level = 0;
  recording = false;

  private constructor(ctx: AudioContext, stream: MediaStream, source: MediaStreamAudioSourceNode, node: AudioWorkletNode) {
    this.ctx = ctx;
    this.stream = stream;
    this.source = source;
    this.node = node;
    this.monitorGain = ctx.createGain();
    this.monitorGain.gain.value = 0;
    // The worklet runs only while connected onward: into silence.
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    source.connect(node);
    node.connect(this.sink).connect(ctx.destination);
    source.connect(this.monitorGain).connect(ctx.destination);
    node.port.onmessage = (e: MessageEvent<{ peak?: number; frame?: number; data?: Float32Array; stopped?: boolean }>) => {
      const m = e.data;
      if (m.peak !== undefined) this.level = m.peak;
      if (m.data && m.frame !== undefined) this.chunks.push({ frame: m.frame, data: m.data });
      if (m.stopped) this.stopped?.();
    };
  }

  /** Open input `deviceId` (default: the system's) on `ctx`. The browser asks for permission the first time. */
  static async open(ctx: AudioContext, deviceId?: string): Promise<MicInput> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot record. Use Chrome, Edge or Safari, or the desktop app.');
    await addWorklet(ctx);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          // A music take as it is: no phone-call processing.
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (e) {
      const name = (e as { name?: string }).name;
      if (name === 'NotAllowedError' || name === 'SecurityError') throw new Error('Recording needs the microphone. Allow it for Lumora Producer (in the browser’s address bar or the system settings) and try again.');
      if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new Error('No microphone or audio input was found. Plug one in and try again.');
      throw new Error('The microphone could not be opened.');
    }
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'lumora-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    return new MicInput(ctx, stream, source, node);
  }

  /** The input's own name ("USB Audio Interface"). */
  get label(): string {
    return this.stream.getAudioTracks()[0]?.label ?? '';
  }

  /** Hear the input through the speakers (headphones: it feeds back on speakers). */
  setMonitor(on: boolean) {
    this.monitorGain.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.01);
  }

  /**
   * The delay to take off a take, in seconds: the output's (the song
   * reached the ears late) plus the input's (the voice reached the clock
   * late), as far as the browser tells.
   */
  autoLatency(): number {
    const ctx = this.ctx as AudioContext & { outputLatency?: number };
    const settings = this.stream.getAudioTracks()[0]?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined;
    const out = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    const input = typeof settings?.latency === 'number' && Number.isFinite(settings.latency) ? settings.latency : 0;
    return Math.max(0, Math.min(0.5, out + input));
  }

  start() {
    this.chunks = [];
    this.recording = true;
    this.node.port.postMessage('start');
  }

  /** Stop capturing: the take. */
  async stop(): Promise<Capture> {
    if (!this.recording) return { samples: new Float32Array(0), rate: this.ctx.sampleRate, time: this.ctx.currentTime };
    this.recording = false;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 500);
      this.stopped = () => {
        clearTimeout(timer);
        resolve();
      };
      this.node.port.postMessage('stop');
    });
    this.stopped = null;
    return joinChunks(this.chunks, this.ctx.sampleRate);
  }

  close() {
    this.recording = false;
    try {
      this.source.disconnect();
      this.node.disconnect();
      this.monitorGain.disconnect();
      this.sink.disconnect();
    } catch {
      // Already apart.
    }
    for (const t of this.stream.getTracks()) t.stop();
  }
}

/** Blocks of samples (each with the clock frame of its first) as one run; a gap (a dropped block) is filled with silence. */
export function joinChunks(chunks: readonly { frame: number; data: Float32Array }[], rate: number): Capture {
  if (!chunks.length) return { samples: new Float32Array(0), rate, time: 0 };
  const first = chunks[0]!.frame;
  const last = chunks[chunks.length - 1]!;
  const out = new Float32Array(last.frame + last.data.length - first);
  for (const c of chunks) out.set(c.data, c.frame - first);
  return { samples: out, rate, time: first / rate };
}

/**
 * The part of a capture that belongs from song second `fromSec` on: what
 * was sung before it (the count-in) is cut off. `songStart` is the audio-clock
 * time of the song's second 0; `latency` the seconds to take off.
 * Returns the samples and the song second the first of them belongs at.
 */
export function alignTake(cap: Capture, songStart: number, fromSec: number, latency: number): { samples: Float32Array; at: number } {
  // Song second of sample i: cap.time + i / rate − latency − songStart.
  const at0 = cap.time - latency - songStart;
  const skip = Math.max(0, Math.ceil((fromSec - at0) * cap.rate - 1e-6));
  return { samples: cap.samples.subarray(Math.min(skip, cap.samples.length)), at: at0 + skip / cap.rate };
}

/** The audio inputs (microphones, interfaces) the system has; names show once recording was allowed. */
export async function audioInputs(): Promise<{ id: string; label: string }[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Input ${i + 1}` }));
  } catch {
    return [];
  }
}

// ---- Settings kept on this device ----------------------------------------------------------

export interface RecordSettings {
  /** The chosen input (empty: the system's). */
  device: string;
  /** Bars of clicks before recording (0–2). */
  countIn: number;
  /** Hear the input while recording (off: no feedback on speakers). */
  monitor: boolean;
  /** Latency to take off: automatic (as the browser tells), or `ms` milliseconds. */
  latencyAuto: boolean;
  latencyMs: number;
}

const KEY = 'lumora-producer-record';
const DEFAULTS: RecordSettings = { device: '', countIn: 1, monitor: false, latencyAuto: true, latencyMs: 0 };

export function recordSettings(): RecordSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<RecordSettings>;
    return {
      device: typeof raw.device === 'string' ? raw.device : DEFAULTS.device,
      countIn: typeof raw.countIn === 'number' ? Math.max(0, Math.min(2, Math.round(raw.countIn))) : DEFAULTS.countIn,
      monitor: raw.monitor === true,
      latencyAuto: raw.latencyAuto !== false,
      latencyMs: typeof raw.latencyMs === 'number' && Number.isFinite(raw.latencyMs) ? Math.max(-500, Math.min(500, Math.round(raw.latencyMs))) : 0,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveRecordSettings(s: RecordSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Not kept (private window): the settings last this visit.
  }
}
