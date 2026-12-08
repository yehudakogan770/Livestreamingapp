// A small stand-in for the Web Audio API, for tests (jsdom has none). It is
// strict where real browsers are: values must be finite, exponential ramps
// need positive values, a source starts once, times can't be negative, and
// nodes from different contexts can't be connected. It records what was made
// and scheduled so tests can check the engine's work.

type Event = { type: 'set' | 'linear' | 'exp' | 'target'; value: number; time: number; tau?: number };

function finite(n: number, what: string) {
  if (!Number.isFinite(n)) throw new TypeError(`${what} is not finite: ${n}`);
}

function time(t: number) {
  finite(t, 'time');
  if (t < 0) throw new RangeError(`negative time ${t}`);
}

export class FakeParam {
  private v: number;
  events: Event[] = [];
  inputs: FakeNode[] = [];
  constructor(
    readonly ctx: FakeContext,
    value: number,
  ) {
    this.v = value;
  }
  get value(): number {
    return this.v;
  }
  set value(x: number) {
    finite(x, 'value');
    this.v = x;
  }
  setValueAtTime(v: number, t: number) {
    finite(v, 'value');
    time(t);
    this.events.push({ type: 'set', value: v, time: t });
    return this;
  }
  linearRampToValueAtTime(v: number, t: number) {
    finite(v, 'value');
    time(t);
    this.events.push({ type: 'linear', value: v, time: t });
    return this;
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    finite(v, 'value');
    time(t);
    if (v <= 0) throw new RangeError('exponential ramp to a value that is not positive');
    this.events.push({ type: 'exp', value: v, time: t });
    return this;
  }
  setTargetAtTime(v: number, t: number, tau: number) {
    finite(v, 'value');
    time(t);
    finite(tau, 'time constant');
    if (tau < 0) throw new RangeError('negative time constant');
    this.events.push({ type: 'target', value: v, time: t, tau });
    return this;
  }
  cancelScheduledValues(t: number) {
    time(t);
    this.events = this.events.filter((e) => e.time < t);
    return this;
  }
}

export class FakeNode {
  outputs: (FakeNode | FakeParam)[] = [];
  disconnected = false;
  constructor(readonly ctx: FakeContext) {
    ctx.created.push(this);
  }
  connect<T extends FakeNode | FakeParam>(dest: T): T {
    if (dest.ctx !== this.ctx) throw new Error('InvalidAccessError: nodes from different contexts');
    this.outputs.push(dest);
    if (dest instanceof FakeParam) dest.inputs.push(this);
    return dest;
  }
  disconnect() {
    this.outputs = [];
    this.disconnected = true;
  }
}

export class FakeGain extends FakeNode {
  readonly gain = new FakeParam(this.ctx, 1);
}

export class FakeSource extends FakeNode {
  startTime: number | null = null;
  stopTime: number | null = null;
  stopCalls = 0;
  ended = false;
  onended: (() => void) | null = null;
  start(t = 0) {
    time(t);
    if (this.startTime !== null) throw new Error('InvalidStateError: started twice');
    this.startTime = t;
  }
  stop(t = 0) {
    time(t);
    if (this.startTime === null) throw new Error('InvalidStateError: stop before start');
    this.stopTime = t;
    this.stopCalls++;
  }
}

export class FakeOscillator extends FakeSource {
  private kind: string = 'sine';
  readonly frequency = new FakeParam(this.ctx, 440);
  readonly detune = new FakeParam(this.ctx, 0);
  get type(): string {
    return this.kind;
  }
  set type(t: string) {
    if (t === 'custom') throw new Error("InvalidStateError: set 'custom' with setPeriodicWave");
    this.kind = t;
  }
  setPeriodicWave(w: unknown) {
    if (!w) throw new TypeError('no wave');
    this.kind = 'custom';
  }
}

/** A constant source (the synth's envelopes and modulation offsets). */
export class FakeConstantSource extends FakeSource {
  readonly offset = new FakeParam(this.ctx, 1);
}

export class FakeBuffer {
  private readonly data: Float32Array[];
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    if (length < 1 || numberOfChannels < 1) throw new RangeError('empty buffer');
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  get duration(): number {
    return this.length / this.sampleRate;
  }
  getChannelData(ch: number): Float32Array {
    const d = this.data[ch];
    if (!d) throw new RangeError('no such channel');
    return d;
  }
}

export class FakeBufferSource extends FakeSource {
  buffer: FakeBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  offset = 0;
  readonly playbackRate = new FakeParam(this.ctx, 1);
  readonly detune = new FakeParam(this.ctx, 0);
  override start(t = 0, offset = 0) {
    super.start(t);
    finite(offset, 'offset');
    if (!this.buffer) throw new Error('no buffer');
    this.offset = offset;
  }
}

export class FakeBiquad extends FakeNode {
  type = 'lowpass';
  readonly frequency = new FakeParam(this.ctx, 350);
  readonly Q = new FakeParam(this.ctx, 1);
  readonly gain = new FakeParam(this.ctx, 0);
  readonly detune = new FakeParam(this.ctx, 0);
}

export class FakePanner extends FakeNode {
  readonly pan = new FakeParam(this.ctx, 0);
}

export class FakeConvolver extends FakeNode {
  private b: FakeBuffer | null = null;
  normalize = true;
  get buffer(): FakeBuffer | null {
    return this.b;
  }
  set buffer(b: FakeBuffer | null) {
    if (b && b.sampleRate !== this.ctx.sampleRate) throw new Error('NotSupportedError: sample rate');
    this.b = b;
  }
}

export class FakeDelay extends FakeNode {
  readonly delayTime: FakeParam;
  constructor(
    ctx: FakeContext,
    readonly maxDelayTime: number,
  ) {
    super(ctx);
    this.delayTime = new FakeParam(ctx, 0);
  }
}

export class FakeCompressor extends FakeNode {
  readonly threshold = new FakeParam(this.ctx, -24);
  readonly knee = new FakeParam(this.ctx, 30);
  readonly ratio = new FakeParam(this.ctx, 12);
  readonly attack = new FakeParam(this.ctx, 0.003);
  readonly release = new FakeParam(this.ctx, 0.25);
}

export class FakeShaper extends FakeNode {
  curve: Float32Array | null = null;
  oversample = 'none';
}

/** The parts of BaseAudioContext the engine may use (what an OfflineAudioContext has). */
export class FakeContext {
  currentTime = 0;
  readonly created: FakeNode[] = [];
  readonly destination: FakeNode;
  /** Missing (undefined) on a context made with `panner: false`. */
  readonly createStereoPanner: (() => FakePanner) | undefined;
  constructor(
    readonly sampleRate = 48000,
    panner = true,
  ) {
    this.destination = new FakeNode(this);
    this.createStereoPanner = panner ? () => new FakePanner(this) : undefined;
  }
  createGain() {
    return new FakeGain(this);
  }
  createOscillator() {
    return new FakeOscillator(this);
  }
  createBufferSource() {
    return new FakeBufferSource(this);
  }
  createConstantSource() {
    return new FakeConstantSource(this);
  }
  createChannelMerger(inputs = 6) {
    if (inputs < 1 || inputs > 32) throw new Error('IndexSizeError: channel merger inputs');
    return new FakeNode(this);
  }
  createChannelSplitter(outputs = 6) {
    if (outputs < 1 || outputs > 32) throw new Error('IndexSizeError: channel splitter outputs');
    return new FakeNode(this);
  }
  createBiquadFilter() {
    return new FakeBiquad(this);
  }
  createConvolver() {
    return new FakeConvolver(this);
  }
  createDelay(max = 1) {
    finite(max, 'max delay');
    if (max <= 0 || max >= 180) throw new Error('NotSupportedError: max delay');
    return new FakeDelay(this, max);
  }
  createDynamicsCompressor() {
    return new FakeCompressor(this);
  }
  createWaveShaper() {
    return new FakeShaper(this);
  }
  createBuffer(channels: number, length: number, sampleRate: number) {
    return new FakeBuffer(channels, length, sampleRate);
  }
  createPeriodicWave(real: Float32Array, imag: Float32Array) {
    if (real.length !== imag.length || real.length < 2) throw new Error('IndexSizeError');
    for (const x of real) finite(x, 'wave');
    for (const x of imag) finite(x, 'wave');
    return { real, imag };
  }

  /** Every source made so far. */
  sources(): FakeSource[] {
    return this.created.filter((n): n is FakeSource => n instanceof FakeSource);
  }

  /** Pretend the audio has played up to `t`: sources stopped by then end. */
  runUntil(t: number) {
    this.currentTime = t;
    for (const s of this.sources()) {
      if (!s.ended && s.stopTime !== null && s.stopTime <= t) {
        s.ended = true;
        s.onended?.();
      }
    }
  }
}

/** The fake as the type the engine takes. */
export function asContext(c: FakeContext): BaseAudioContext {
  return c as unknown as BaseAudioContext;
}
