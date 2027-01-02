import { describe, expect, it } from 'vitest';
import { shaperDsp, type ShaperDspSettings } from './dsp';
import {
  DEFAULT_SHAPER,
  SHAPER_PRESETS,
  repairShaper,
  shaperCurveAt,
  shaperDspSettings,
  shaperGridQn,
  shaperMark,
  tidyPoints,
  withShaperPreset,
} from './settings';
import type { ShaperFx } from '../../model';

const SR = 48000;
const BLOCK = 128;
const DSP = shaperDsp();

type Ev = { frame: number; value: number };

/** AudioParam values for frames [f0, f0+n): each event's value from its frame on (as a browser plays setValueAtTime), float32. */
class Param {
  private i = 0;
  private v: number;
  constructor(
    private readonly events: Ev[],
    init: number,
  ) {
    this.v = Math.fround(init);
  }
  block(f0: number, n: number): Float32Array {
    const out = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      while (this.i < this.events.length && this.events[this.i]!.frame <= f0 + k) this.v = Math.fround(this.events[this.i++]!.value);
      out[k] = this.v;
    }
    return out;
  }
}

interface Run {
  L: Float32Array;
  R: Float32Array;
  ms: number;
}

/**
 * Run the Shaper over `input` (mono, both sides) at `bpm`, with a mark on
 * every beat (as the transport and a file send them) and retriggers at `trigs` (frames).
 */
function run(settings: ShaperDspSettings, input: Float32Array, bpm: number, opts: { marks?: boolean; trigs?: number[] } = {}): Run {
  const n = input.length;
  const seq: Ev[] = [];
  const mark: Ev[] = [];
  const off: Ev[] = [];
  const tempo: Ev[] = [];
  if (opts.marks !== false) {
    const beatSec = 60 / bpm;
    for (let b = 0; b * beatSec * SR < n; b++) {
      const when = b * beatSec;
      const e = shaperMark(when, when, b, bpm, settings.wrap, SR);
      seq.push({ frame: e.frame, value: b + 1 });
      mark.push({ frame: e.frame, value: e.mark });
      off.push({ frame: e.frame, value: e.off });
      tempo.push({ frame: e.frame, value: bpm });
    }
  }
  const trig = (opts.trigs ?? []).map((f, i) => ({ frame: f, value: i + 1 }));
  const P = { seq: new Param(seq, 0), mark: new Param(mark, 0), off: new Param(off, 0), tempo: new Param(tempo, bpm), trig: new Param(trig, 0) };
  const L = Float32Array.from(input);
  const R = Float32Array.from(input);
  const p = DSP.makeShaper(SR, settings);
  const t0 = performance.now();
  for (let f = 0; f < n; f += BLOCK) {
    const m = Math.min(BLOCK, n - f);
    p.process(
      L.subarray(f, f + m),
      R.subarray(f, f + m),
      m,
      f,
      P.seq.block(f, m),
      P.mark.block(f, m),
      P.off.block(f, m),
      P.tempo.block(f, m),
      P.trig.block(f, m),
    );
  }
  return { L, R, ms: performance.now() - t0 };
}

const fx = (patch: Partial<ShaperFx>): ShaperFx => ({ ...DEFAULT_SHAPER, ...patch });
const dsp = (patch: Partial<ShaperFx>) => shaperDspSettings(fx(patch), 4);
const db = (g: number) => 20 * Math.log10(Math.max(g, 0.01));

describe('Shaper curve', () => {
  it('draws straight lines, tension bends and steps', () => {
    const pts = [
      { x: 0, y: 0, c: 0 },
      { x: 0.5, y: 1, c: 0.8 },
      { x: 0.5, y: 0.2, c: 0 },
      { x: 1, y: 0.2, c: 0 },
    ];
    expect(shaperCurveAt(pts, 0.25)).toBeCloseTo(0.5, 6);
    expect(shaperCurveAt(pts, 0.75)).toBeCloseTo(0.2, 6);
    expect(shaperCurveAt(pts, 0.5)).toBeCloseTo(0.2, 6);
    // A bent line rises slowly first.
    const bent = [
      { x: 0, y: 0, c: 0.8 },
      { x: 1, y: 1, c: 0 },
    ];
    expect(shaperCurveAt(bent, 0.5)).toBeLessThan(0.2);
  });

  it('has 16 presets with plain names, all valid', () => {
    expect(SHAPER_PRESETS).toHaveLength(16);
    expect(SHAPER_PRESETS.map((p) => p.name)).toEqual([
      'Classic pump 1/4',
      'Hard duck',
      'Soft duck',
      'Half-time pump',
      'Trance gate 1/16',
      'Stutter gate',
      'Swing gate',
      'Rise',
      'Chop 1/8',
      'Dotted 3/16',
      'Triplet gate',
      'Reverse swell',
      'Wobble filter 1/8',
      'Dub pan',
      'Tremolo',
      'Off-beat bounce',
    ]);
    for (const p of SHAPER_PRESETS) {
      const f = withShaperPreset(undefined, p.id);
      expect(repairShaper(f)).toEqual(f);
      expect(f.points[0]!.x).toBe(0);
      expect(f.points[f.points.length - 1]!.x, p.id).toBe(1);
    }
  });

  it('repairs anything', () => {
    expect(repairShaper(null)).toBeUndefined();
    const r = repairShaper({ on: true, points: [{ x: 2, y: -1 }, 'x', { x: 0.5, y: 0.5, c: 9 }], length: '3', depth: 7, smooth: -1 })!;
    expect(r.length).toBe(DEFAULT_SHAPER.length);
    expect(r.depth).toBe(1);
    expect(r.smooth).toBe(0);
    expect(r.points[0]).toEqual({ x: 0, y: 0.5, c: 0 });
    expect(r.points.at(-1)!.x).toBe(1);
    expect(tidyPoints([])).toEqual(DEFAULT_SHAPER.points);
  });

  it('grid steps, triplets included', () => {
    expect(shaperGridQn('1/16')).toBe(0.25);
    expect(shaperGridQn('1/8t')).toBeCloseTo(1 / 3, 9);
    expect(shaperGridQn('1/32t')).toBeCloseTo(1 / 12, 9);
  });
});

describe('Shaper sound', () => {
  it('follows the drawn curve within 0.5 dB at 1/32 resolution after smoothing (every preset, 128 and 174 BPM)', () => {
    let worst = 0;
    for (const bpm of [128, 174]) {
      for (const p of SHAPER_PRESETS) {
        const f = { ...withShaperPreset(undefined, p.id), smooth: 1, depth: 1, filter: 0, pan: 0, band: 'full' as const };
        const s = shaperDspSettings(f, 4);
        const len = s.length;
        const frames = Math.ceil(((len * 60) / bpm) * SR * 2) + SR;
        const out = run(s, new Float32Array(frames).fill(1), bpm);
        // The second time round, at the middle of each 1/32 note.
        const qnFrames = (60 / bpm) * SR;
        const steps = Math.round(len * 8);
        for (let k = 0; k < steps; k++) {
          const x = (k + 0.5) / steps;
          const at = Math.round((len + x * len) * qnFrames);
          const want = shaperCurveAt(f.points, x);
          const got = out.L[at]!;
          worst = Math.max(worst, Math.abs(db(got) - db(want)));
        }
      }
    }
    expect(worst).toBeLessThan(0.5);
  });

  it('does not click: with 1 ms smoothing a sine never jumps more than a set bound, a hard gate does', () => {
    const bpm = 128;
    const frames = SR * 4;
    const sine = Float32Array.from({ length: frames }, (_, i) => Math.sin((2 * Math.PI * 220 * i) / SR));
    const maxJump = (a: Float32Array) => {
      let m = 0;
      for (let i = 1; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - a[i - 1]!));
      return m;
    };
    const sineStep = maxJump(sine);
    // The bound: the sine's own largest step plus the gain's largest step in 1 ms (1/48) and a little over.
    const bound = sineStep + 1.1 / (SR / 1000);
    const gate = withShaperPreset(undefined, 'trance-gate');
    const smooth = run(shaperDspSettings({ ...gate, smooth: 1 }, 4), sine, bpm);
    expect(maxJump(smooth.L)).toBeLessThan(bound);
    // Retriggered by notes (jumps the table can't see) also stays under it.
    const pump = withShaperPreset(undefined, 'hard-duck');
    const trigs = Array.from({ length: 7 }, (_, i) => Math.round((0.3 + i * 0.41) * SR));
    const noted = run(shaperDspSettings({ ...pump, retrigger: 'note', smooth: 1 }, 4), sine, bpm, { trigs });
    expect(maxJump(noted.L)).toBeLessThan(bound);
    // Without smoothing the gate cuts hard.
    const hard = run(shaperDspSettings({ ...gate, smooth: 0 }, 4), sine, bpm);
    expect(maxJump(hard.L)).toBeGreaterThan(3 * bound);
  });

  it('stays in sync: 0 samples of drift over 64 bars at 128 and 174 BPM', () => {
    for (const bpm of [128, 174]) {
      // A ramp over a bar that drops back at each bar line.
      const s = dsp({
        points: [
          { x: 0, y: 0, c: 0 },
          { x: 1, y: 1, c: 0 },
        ],
        length: '1',
        smooth: 0,
        depth: 1,
      });
      const barFrames = ((4 * 60) / bpm) * SR;
      const frames = Math.ceil(64 * barFrames) + BLOCK;
      for (const marks of [true, false]) {
        const out = run(s, new Float32Array(frames).fill(1), bpm, { marks });
        const drops: number[] = [];
        for (let i = 1; i < frames; i++) if (out.L[i]! < out.L[i - 1]! - 0.5) drops.push(i);
        expect(drops).toHaveLength(64);
        const drift = drops.map((f, k) => f - Math.ceil((k + 1) * barFrames - 1e-6));
        expect(Math.max(...drift.map(Math.abs))).toBe(0);
      }
    }
  });

  it('retriggers on notes: the curve starts at each note and holds its end after', () => {
    const s = dsp({
      points: [
        { x: 0, y: 0, c: 0 },
        { x: 1, y: 1, c: 0 },
      ],
      retrigger: 'note',
      length: '1/4',
      smooth: 0,
      depth: 1,
    });
    const out = run(s, new Float32Array(SR * 2).fill(1), 120, { trigs: [12000, 60000] });
    // Before the first note it follows the bar (half a beat in: half way up).
    expect(out.L[11999]).toBeCloseTo(0.5, 2);
    expect(out.L[12000]).toBeCloseTo(0, 5);
    // Half a beat (0.25 s) in: half way up.
    expect(out.L[12000 + 12000]).toBeCloseTo(0.5, 2);
    // After the beat: held at the top until the next note.
    expect(out.L[50000]).toBeCloseTo(1, 5);
    expect(out.L[60000]).toBeCloseTo(0, 5);
  });

  it('restarts with the bar when no note of the trigger part comes (Reverse swell never goes silent)', () => {
    const swell = withShaperPreset(fx({}), 'reverse-swell');
    const s = shaperDspSettings({ ...swell, retrigger: 'note' }, 4);
    const loud = (o: Run, from: number, to: number) => o.L.subarray(from, to).reduce((m, v) => Math.max(m, v), 0);
    // No note at all (the part is gone, or plays nothing here): it swells up into each beat, as with Restart: bar.
    const none = run(s, new Float32Array(SR * 4).fill(1), 120);
    const bar = run(shaperDspSettings({ ...swell, retrigger: 'bar' }, 4), new Float32Array(SR * 4).fill(1), 120);
    for (let b = 0; b < 8; b++) expect(loud(none, b * 24000, (b + 1) * 24000)).toBeGreaterThan(0.9);
    // The same but for the smoothing at the curve's ends (held there, not round the loop).
    expect(none.L.reduce((m, v, i) => Math.max(m, Math.abs(v - bar.L[i]!)), 0)).toBeLessThan(0.02);
    // Notes, then none: it holds the curve's end (silent) for at most a bar, then restarts with the bar again.
    const gap = run(s, new Float32Array(SR * 6).fill(1), 120, { trigs: [0, 24000] });
    expect(loud(gap, 48000, 120000)).toBeLessThan(0.01);
    expect(loud(gap, 150000, 174000)).toBeGreaterThan(0.9);
  });

  it('low band mode shapes only the lows; the bands add back up to the same level', () => {
    const bpm = 120;
    const frames = SR;
    const lo = Float32Array.from({ length: frames }, (_, i) => Math.sin((2 * Math.PI * 50 * i) / SR));
    const hi = Float32Array.from({ length: frames }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 3000 * i) / SR));
    const mix = lo.map((v, i) => v + hi[i]!);
    // A flat curve at full (no change) passes the sound exactly.
    const flat = run(
      dsp({
        points: [
          { x: 0, y: 1, c: 0 },
          { x: 1, y: 1, c: 0 },
        ],
        band: 'low',
        depth: 1,
      }),
      mix,
      bpm,
    );
    const rms = (a: Float32Array, from: number) => Math.sqrt(a.subarray(from).reduce((s, v) => s + v * v, 0) / (a.length - from));
    for (const tone of [lo, hi]) {
      const t = run(
        dsp({
          points: [
            { x: 0, y: 1, c: 0 },
            { x: 1, y: 1, c: 0 },
          ],
          band: 'low',
          depth: 1,
        }),
        tone,
        bpm,
      );
      expect(Math.abs(db(rms(t.L, SR / 2)) - db(rms(tone, SR / 2)))).toBeLessThan(0.05);
    }
    expect(Math.abs(db(rms(flat.L, SR / 2)) - db(rms(mix, SR / 2)))).toBeLessThan(0.1);
    // All the way down: the lows go, the highs stay.
    const down = {
      points: [
        { x: 0, y: 0, c: 0 },
        { x: 1, y: 0, c: 0 },
      ],
      depth: 1,
    };
    const lows = run(dsp({ ...down, band: 'low' }), mix, bpm);
    expect(rms(lows.L, SR / 2)).toBeGreaterThan(0.33);
    expect(rms(lows.L, SR / 2)).toBeLessThan(0.37);
    const highs = run(dsp({ ...down, band: 'high' }), mix, bpm);
    expect(rms(highs.L, SR / 2)).toBeGreaterThan(0.66);
  });

  it('moves the filter and the left-right place', () => {
    const bpm = 120;
    const noise = Float32Array.from({ length: SR }, (_, i) => Math.sin(i * 12.9898) * 0.5);
    const closed = run(
      dsp({
        points: [
          { x: 0, y: 0, c: 0 },
          { x: 1, y: 0, c: 0 },
        ],
        depth: 0,
        filter: 1,
        cutoff: 200,
      }),
      noise,
      bpm,
    );
    const e = (a: Float32Array) => a.reduce((s, v) => s + v * v, 0);
    expect(e(closed.L)).toBeLessThan(e(noise) * 0.2);
    const left = run(
      dsp({
        points: [
          { x: 0, y: 0, c: 0 },
          { x: 1, y: 0, c: 0 },
        ],
        depth: 0,
        pan: 1,
      }),
      noise,
      bpm,
    );
    expect(e(left.R)).toBeLessThan(1e-6);
    expect(e(left.L)).toBeCloseTo(e(noise), 0);
  });

  // 90x here and about 30x on a busy CI runner; 15x still leaves a live set plenty of room.
  it('runs at least 15 times faster than real time', () => {
    const f = { ...withShaperPreset(undefined, 'wobble'), depth: 1, band: 'low' as const };
    const seconds = 20;
    const input = Float32Array.from({ length: SR * seconds }, (_, i) => Math.sin(i * 0.05));
    run(shaperDspSettings(f, 4), input.subarray(0, SR), 128);
    const out = run(shaperDspSettings(f, 4), input, 128);
    const speed = (seconds * 1000) / out.ms;
    expect(speed).toBeGreaterThan(15);
  });
});

describe('Shaper worklet', () => {
  it('runs the same code on the audio thread', async () => {
    const { SHAPER_WORKLET } = await import('./worklet');
    let Made: (new (o: unknown) => { process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean }) | null = null;
    class AudioWorkletProcessor {
      port = { onmessage: (_e: unknown) => {}, postMessage: (_m: unknown) => {} };
    }
    new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', SHAPER_WORKLET)(
      AudioWorkletProcessor,
      (_n: string, c: typeof Made) => (Made = c),
      SR,
    );
    const s = dsp({
      points: [
        { x: 0, y: 0, c: 0 },
        { x: 1, y: 1, c: 0 },
      ],
      smooth: 0,
    });
    const proc = new Made!({ processorOptions: { settings: s } });
    const one = (v: number) => Float32Array.of(v);
    const params = { seq: one(0), mark: one(0), off: one(0), tempo: one(120), trig: one(0) };
    const outs: number[] = [];
    for (let b = 0; b < 200; b++) {
      const o = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]];
      proc.process([[new Float32Array(BLOCK).fill(1), new Float32Array(BLOCK).fill(1)]], o, params);
      outs.push(o[0]![0]![0]!);
    }
    const plain = run(s, new Float32Array(200 * BLOCK).fill(1), 120, { marks: false });
    outs.forEach((v, b) => expect(v).toBeCloseTo(plain.L[b * BLOCK]!, 6));
  });
});

describe('Describe an effect and the Shaper', () => {
  it('understands gate, trance gate, chop, tremolo, pump and duck', async () => {
    const { planForPart, readFx } = await import('../../app/fxWords');
    const part = { fx: undefined, reverb: 0.1 };
    const preset = (text: string) => planForPart(text, part).fx?.shaper;
    const named = (id: string) => SHAPER_PRESETS.find((p) => p.id === id)!.fx.points;
    expect(preset('trance gate on the pad')?.points).toEqual(named('trance-gate'));
    expect(preset('gate the chords')?.points).toEqual(named('trance-gate'));
    expect(preset('choppy lead')?.points).toEqual(named('chop'));
    expect(preset('tremolo')?.points).toEqual(named('tremolo'));
    expect(preset('half time pump')?.points).toEqual(named('half-time'));
    expect(preset('wobble bass')?.points).toEqual(named('wobble'));
    expect(planForPart('trance gate', part).lines).toContain('Shaper: Trance gate 1/16');
    // Plain pump and duck stay the sidechain pump.
    expect(planForPart('pumping pad', part).fx?.duck?.on).toBe(true);
    expect(planForPart('ducking', part).fx?.duck?.on).toBe(true);
    // "no gate" turns it off.
    const gated = planForPart('trance gate', part);
    expect(planForPart('no gate', { fx: gated.fx, reverb: 0.1 }).fx?.shaper?.on).toBe(false);
    expect(readFx('stutter gate').shaper).toBe('stutter');
  });
});
