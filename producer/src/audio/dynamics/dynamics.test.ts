import { describe, expect, it } from 'vitest';
import { dynamicsDsp } from './dsp';
import { DEFAULT_MULTIBAND, MULTIBAND_PRESETS, TRANSIENT_PRESETS, multibandSettings, transientSettings } from './settings';

const RATE = 48000;
const DSP = dynamicsDsp();

/** Level (dB) of a response at `f` Hz (a plain DFT bin). */
function levelAt(x: Float32Array, f: number): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < x.length; i++) {
    const w = (2 * Math.PI * f * i) / RATE;
    re += x[i]! * Math.cos(w);
    im -= x[i]! * Math.sin(w);
  }
  return 20 * Math.log10(Math.hypot(re, im) + 1e-20);
}

const rms = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
};
const db = (x: number) => 20 * Math.log10(x + 1e-20);

function sine(f: number, amp: number, seconds: number): Float32Array {
  const n = Math.round(seconds * RATE);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin((2 * Math.PI * f * i) / RATE);
  return x;
}

/** Drum-like hits: noise bursts that die away, every `every` seconds. */
function hits(amp: number, seconds: number, every = 0.5, decay = 0.08): Float32Array {
  const n = Math.round(seconds * RATE);
  const x = new Float32Array(n);
  let s = 12345;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    const t = (i / RATE) % every;
    x[i] = amp * ((s / 4294967296) * 2 - 1) * Math.exp(-t / decay);
  }
  return x;
}

describe('multiband compressor', () => {
  it('splits into bands that add back up flat', () => {
    const s = { ...DEFAULT_MULTIBAND, depth: 0, lowGain: 0, midGain: 0, highGain: 0, outGain: 0 };
    const mb = DSP.makeMultiband(RATE, s);
    const n = 8192;
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    L[0] = 1;
    R[0] = 1;
    mb.process(L, R, n);
    for (const f of [30, 60, 88, 120, 300, 1000, 2500, 5000, 10000, 16000]) expect(Math.abs(levelAt(L, f))).toBeLessThan(0.05);
    expect(Array.from(L)).toEqual(Array.from(R));
  });

  it('the LR4 low and high halves add up to the all-pass', () => {
    // The identity the crossovers rely on: LP² + HP² = AP (same frequency, Q 1/√2).
    const run = (c: number[], x: Float32Array) => {
      const y = new Float32Array(x.length);
      let z1 = 0;
      let z2 = 0;
      for (let i = 0; i < x.length; i++) {
        const v = c[0]! * x[i]! + z1;
        z1 = c[1]! * x[i]! - c[3]! * v + z2;
        z2 = c[2]! * x[i]! - c[4]! * v;
        y[i] = v;
      }
      return y;
    };
    const x = hits(0.5, 0.1);
    const lp = DSP.coefficients('lp', 1000, RATE);
    const hp = DSP.coefficients('hp', 1000, RATE);
    const ap = DSP.coefficients('ap', 1000, RATE);
    const a = run(lp, run(lp, x));
    const b = run(hp, run(hp, x));
    const c = run(ap, x);
    for (let i = 0; i < x.length; i++) expect(a[i]! + b[i]!).toBeCloseTo(c[i]!, 5);
  });

  it('pulls loud bands down and quiet bands up', () => {
    const s = DEFAULT_MULTIBAND;
    // The static curve of the mid band.
    expect(DSP.bandCurve(1, -10, s)).toBeLessThan(-15);
    expect(DSP.bandCurve(1, -60, s)).toBeGreaterThan(10);
    expect(DSP.bandCurve(1, -36, s)).toBeCloseTo(0, 0);
    // Nothing lifted out of silence.
    expect(DSP.bandCurve(1, -100, s)).toBe(0);
    // Upward off: quiet passes as it is; downward off: loud passes as it is.
    expect(DSP.bandCurve(1, -60, { ...s, up: 0 })).toBe(0);
    expect(DSP.bandCurve(1, -10, { ...s, down: 0 })).toBe(0);
    // Depth scales it.
    expect(DSP.bandCurve(1, -10, { ...s, depth: 0.5 })).toBeCloseTo(DSP.bandCurve(1, -10, s) / 2, 6);

    const level = (amp: number, settings = s) => {
      const L = sine(1000, amp, 1);
      const R = L.slice();
      DSP.makeMultiband(RATE, { ...settings, outGain: 0, midGain: 0 }).process(L, R, L.length);
      return db(rms(L, RATE / 2)) - db(rms(sine(1000, amp, 1), RATE / 2));
    };
    expect(level(0.5)).toBeLessThan(-12);
    expect(level(0.002)).toBeGreaterThan(8);
    // Loud and quiet come out much closer together than they went in (about 48 dB apart).
    const loud = db(0.5) + level(0.5);
    const quiet = db(0.002) + level(0.002);
    expect(loud - quiet).toBeLessThan(25);
  });

  it('keeps silence silent and the presets sound', () => {
    for (const p of MULTIBAND_PRESETS) {
      const L = new Float32Array(4800);
      const R = new Float32Array(4800);
      DSP.makeMultiband(RATE, p.settings).process(L, R, 4800);
      expect(Math.max(...L.map(Math.abs))).toBe(0);
      const x = hits(0.4, 1);
      const y = x.slice();
      DSP.makeMultiband(RATE, p.settings).process(y, y.slice(), y.length);
      expect(y.every(Number.isFinite)).toBe(true);
      // Within a sensible range of the input's level.
      expect(Math.abs(db(rms(y)) - db(rms(x)))).toBeLessThan(12);
    }
  });

  it('repairs settings', () => {
    const s = multibandSettings({ depth: 7, lowX: 500, highX: 520, time: 'x' });
    expect(s.depth).toBe(1);
    expect(s.time).toBe(1);
    expect(s.highX).toBeGreaterThanOrEqual(750);
  });
});

describe('transient shaper', () => {
  const shaped = (attack: number, sustain: number, amp = 0.5) => {
    const L = hits(amp, 2);
    const R = L.slice();
    DSP.makeTransient(RATE, { attack, sustain, out: 0 }).process(L, R, L.length);
    return L;
  };
  // Measured on the hit at 1 s: its first 5 ms (the attack) and 60-250 ms after it (the ring).
  const head = (x: Float32Array) => db(rms(x, RATE, RATE + 240));
  const ring = (x: Float32Array) => db(rms(x, RATE + 2880, RATE + 12000));
  const dry = shaped(0, 0);

  it('Attack makes the start of each hit harder or softer', () => {
    expect(head(shaped(1, 0)) - head(dry)).toBeGreaterThan(3);
    expect(head(shaped(-1, 0)) - head(dry)).toBeLessThan(-3);
    // The ring after it much less changed than the start.
    expect(Math.abs(ring(shaped(1, 0)) - ring(dry))).toBeLessThan(Math.abs(head(shaped(1, 0)) - head(dry)));
  });

  it('Sustain makes the ring longer or shorter', () => {
    expect(ring(shaped(0, 1)) - ring(dry)).toBeGreaterThan(3);
    expect(ring(shaped(0, -1)) - ring(dry)).toBeLessThan(-3);
    expect(Math.abs(head(shaped(0, 1)) - head(dry))).toBeLessThan(1.5);
  });

  it('shapes the same whatever the level', () => {
    const a = shaped(0.8, -0.5, 0.5);
    const b = shaped(0.8, -0.5, 0.05);
    for (let i = 0; i < a.length; i += 97) expect(b[i]! * 10).toBeCloseTo(a[i]!, 4);
  });

  it('presets and repair', () => {
    for (const p of TRANSIENT_PRESETS) {
      const L = hits(0.5, 0.6);
      DSP.makeTransient(RATE, p.settings).process(L, L.slice(), L.length);
      expect(L.every(Number.isFinite)).toBe(true);
    }
    expect(transientSettings({ attack: 3, sustain: -0.5 })).toEqual({ attack: 1, sustain: -0.5, out: 0 });
  });
});

describe('the recorder ring', () => {
  const block = (v: number, n = 128) => new Float32Array(n).fill(v);

  it('keeps the last seconds, oldest first, across the wrap', () => {
    const ring = DSP.makeRing(1000, 1);
    let t = 0;
    for (let b = 0; b < 20; b++) {
      const x = new Float32Array(128).map((_, i) => ((b * 128 + i) % 1000) / 2000 + 0.01);
      ring.write(x, x, 128, t);
      t += 0.128;
    }
    const s = ring.snapshot();
    expect(s.left.length).toBe(1000);
    // The last frame written is frame 2559; the first kept is 1560.
    expect(s.left[999]).toBeCloseTo((2559 % 1000) / 2000 + 0.01, 3);
    expect(s.left[0]).toBeCloseTo((1560 % 1000) / 2000 + 0.01, 3);
    expect(s.end).toBeCloseTo(t, 9);
    expect(s.contiguous).toBe(1000);
  });

  it('rests during long silence unless held, and clips at full scale', () => {
    const ring = DSP.makeRing(1000, 10);
    ring.write(block(0.5), block(-2), 128, 0);
    for (let i = 0; i < 30; i++) ring.write(block(0), block(0), 128, 0.128 * (i + 1));
    // About one second of silence kept after the sound, then it rests.
    expect(ring.frames()).toBeLessThan(128 + 1000 + 256);
    expect(ring.snapshot().contiguous).toBe(0);
    const s = ring.snapshot();
    expect(s.right[0]).toBeCloseTo(-1, 4);
    ring.hold(true);
    const before = ring.frames();
    ring.write(block(0), block(0), 128, 5);
    expect(ring.frames()).toBe(before + 128);
    ring.clear();
    expect(ring.frames()).toBe(0);
  });
});

describe('on the audio thread', () => {
  type Proc = { port: { onmessage: (e: { data: unknown }) => void }; process: (i: Float32Array[][], o: Float32Array[][]) => boolean };
  async function load() {
    const { DYNAMICS_WORKLET } = await import('./node');
    const made: Record<string, new (o: unknown) => Proc> = {};
    const posted: unknown[] = [];
    class AudioWorkletProcessor {
      port = { onmessage: (_e: { data: unknown }) => {}, postMessage: (m: unknown) => posted.push(m) };
    }
    new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'currentTime', DYNAMICS_WORKLET)(
      AudioWorkletProcessor,
      (name: string, c: new (o: unknown) => Proc) => (made[name] = c),
      RATE,
      0,
    );
    return { made, posted };
  }

  it('sounds exactly as the plain code, block by block (playing and drawing a file are the same)', async () => {
    const { made } = await load();
    const x = hits(0.4, 1);
    for (const [kind, settings] of [
      ['multiband', DEFAULT_MULTIBAND],
      ['transient', TRANSIENT_PRESETS[0]!.settings],
    ] as const) {
      const p = new made['lumora-dyn']!({ processorOptions: { kind, settings } });
      const out = new Float32Array(x.length);
      for (let at = 0; at + 128 <= x.length; at += 128) {
        const o = [new Float32Array(128), new Float32Array(128)];
        expect(p.process([[x.subarray(at, at + 128), x.subarray(at, at + 128)]], [o])).toBe(true);
        out.set(o[0]!, at);
      }
      const L = x.slice();
      const R = x.slice();
      if (kind === 'multiband') DSP.makeMultiband(RATE, settings as typeof DEFAULT_MULTIBAND).process(L, R, L.length);
      else DSP.makeTransient(RATE, settings as (typeof TRANSIENT_PRESETS)[0]['settings']).process(L, R, L.length);
      const n = Math.floor(x.length / 128) * 128;
      for (let i = 0; i < n; i += 13) expect(out[i]).toBe(L[i]);
    }
  });

  it('the recorder keeps what it hears and hands it over', async () => {
    const { made, posted } = await load();
    const p = new made['lumora-ring']!({ processorOptions: { seconds: 2 } });
    const x = hits(0.4, 1);
    for (let at = 0; at + 128 <= x.length; at += 128) p.process([[x.subarray(at, at + 128), x.subarray(at, at + 128)]], []);
    p.port.onmessage({ data: { type: 'snapshot', id: 7 } });
    const m = posted[0] as { id: number; left: Float32Array; rate: number };
    expect(m.id).toBe(7);
    expect(m.rate).toBe(RATE);
    expect(m.left.length).toBe(Math.floor(x.length / 128) * 128);
    expect(m.left[1000]).toBeCloseTo(x[1000]!, 4);
  });
});
