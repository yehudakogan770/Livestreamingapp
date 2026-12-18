import { describe, expect, it } from 'vitest';
import { masteringDsp } from './dsp';
import {
  bypassSettings,
  chainSettings,
  fitFile,
  masteringPreset,
  measure,
  MASTERING_PRESETS,
  processFile,
  repairMastering,
  SilentMixError,
  tonalBalance,
} from './mastering';

const RATE = 48000;

function sine(freq: number, amp: number, seconds: number, phase = 0, rate = RATE): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate + phase);
  return out;
}

/** A rough beat: a kick (falling sine) on each beat, noise hats, a sustained bass and a chord, at 128 bpm. */
function beat(seconds: number, level = 0.3): [Float32Array, Float32Array] {
  const n = Math.round(seconds * RATE);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  const beatLen = (60 / 128) * RATE;
  let seed = 1;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = (i % beatLen) / RATE;
    const kick = Math.sin(2 * Math.PI * (50 + 100 * Math.exp(-t * 30)) * t) * Math.exp(-t * 8);
    const off = ((i + beatLen / 2) % beatLen) / RATE;
    const hat = rnd() * Math.exp(-off * 60) * 0.3;
    const bass = Math.sin((2 * Math.PI * 55 * i) / RATE) * 0.3;
    const chord = (Math.sin((2 * Math.PI * 440 * i) / RATE) + Math.sin((2 * Math.PI * 554.37 * i) / RATE)) * 0.1;
    l[i] = level * (kick + hat + bass + chord);
    r[i] = level * (kick + hat * 0.6 + bass + chord * 0.7);
  }
  return [l, r];
}

describe('the loudness meter (BS.1770-4)', () => {
  it('reads a 1 kHz sine at −20 dBFS in both channels as −20 LUFS', () => {
    const s = sine(997, 0.1, 5);
    const m = measure([s, s], RATE);
    expect(m.integrated).toBeCloseTo(-20, 0);
    expect(Math.abs(m.integrated + 20)).toBeLessThan(0.15);
    expect(Math.abs(m.shortTerm + 20)).toBeLessThan(0.15);
    expect(m.range).toBeLessThan(0.5);
  });

  it('reads one channel 3 dB quieter than two, and a mono file as played on both speakers', () => {
    const s = sine(997, 0.1, 5);
    const silent = new Float32Array(s.length);
    expect(measure([s, silent], RATE).integrated).toBeCloseTo(-23.01, 0);
    expect(measure([s], RATE).integrated).toBeCloseTo(-20, 0);
  });

  it('leaves silence out of the integrated loudness (the gates), and counts the loud and the quiet in the range', () => {
    const loud = sine(997, 0.1, 4);
    const both = new Float32Array(loud.length * 3);
    both.set(loud, 0);
    both.set(loud, loud.length * 2);
    expect(Math.abs(measure([both, both], RATE).integrated + 20)).toBeLessThan(0.2);
    const quiet = sine(997, 0.01, 6);
    const varied = new Float32Array(loud.length + quiet.length + loud.length);
    varied.set(loud, 0);
    varied.set(quiet, loud.length);
    varied.set(loud, loud.length + quiet.length);
    expect(measure([varied, varied], RATE).range).toBeGreaterThan(15);
  });

  it('finds the true peak between samples', () => {
    // A quarter of the rate, 45° off: every sample at 0.707 of the wave's real top.
    const s = sine(RATE / 4, 0.5, 1, Math.PI / 4);
    const samplePeak = 20 * Math.log10(Math.max(...Array.from(s, Math.abs)));
    expect(samplePeak).toBeCloseTo(-9.03, 1);
    const tp = measure([s, s], RATE).truePeak;
    expect(tp).toBeGreaterThan(-6.4);
    expect(tp).toBeLessThan(-5.7);
  });

  it('works at 44.1 kHz too', () => {
    const s = sine(997, 0.1, 5, 0, 44100);
    expect(Math.abs(measure([s, s], 44100).integrated + 20)).toBeLessThan(0.15);
  });
});

describe('the mastering chain', () => {
  it('lines its output up with the input (the look-ahead taken out)', () => {
    const [l, r] = beat(2, 0.05);
    const [ol, or] = processFile([l, r], RATE, { ...bypassSettings(), ceiling: -0.1 });
    let diff = 0;
    for (let i = 0; i < l.length; i++) diff = Math.max(diff, Math.abs(ol[i]! - l[i]!), Math.abs(or[i]! - r[i]!));
    expect(diff).toBeLessThan(1e-6);
  });

  it('keeps every point, between samples too, under the ceiling however hard it is driven', () => {
    const [l, r] = beat(6, 0.5);
    const s = { ...bypassSettings(), drive: 18, ceiling: -1 };
    const out = processFile([l, r], RATE, s);
    const m = measure(out, RATE);
    expect(m.truePeak).toBeLessThan(-1 + 0.15);
    for (const ch of out) for (const v of ch) expect(Math.abs(v)).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-6);
  });

  it('narrows to mono at width 0 and keeps the lows in the middle', () => {
    const l = sine(1000, 0.2, 1);
    const r = sine(1000, 0.2, 1, Math.PI);
    const [ol, or] = processFile([l, r], RATE, { ...bypassSettings(), ceiling: -0.1, width: 0 });
    for (let i = 1000; i < ol.length; i += 97) expect(Math.abs(ol[i]! - or[i]!)).toBeLessThan(1e-4);
    // Lows out of phase: the side's low cut takes them out.
    const bl = sine(40, 0.2, 2);
    const br = sine(40, 0.2, 2, Math.PI);
    const [ml, mr] = processFile([bl, br], RATE, { ...bypassSettings(), ceiling: -0.1, monoBass: true });
    let side = 0;
    for (let i = RATE; i < ml.length; i++) side = Math.max(side, Math.abs(ml[i]! - mr[i]!));
    expect(side).toBeLessThan(0.2 * 2 * 0.2);
  });

  it('turns the low shelf up by its gain', () => {
    const s = sine(40, 0.05, 2);
    const [ol] = processFile([s, s], RATE, { ...bypassSettings(), ceiling: -0.1, lowGain: 6, lowFreq: 150 });
    const rms = (x: Float32Array) => Math.sqrt(x.slice(RATE).reduce((a, v) => a + v * v, 0) / (x.length - RATE));
    expect(20 * Math.log10(rms(ol) / rms(s))).toBeCloseTo(6, 0);
  });
});

describe('one-click mastering', () => {
  it('brings a quiet mix to each preset’s target and keeps the true peak under its ceiling', () => {
    const mix = beat(12, 0.08);
    for (const p of MASTERING_PRESETS) {
      const m = masteringPreset(p.id);
      const r = fitFile(mix, RATE, m);
      expect(Math.abs(r.after.integrated - m.target), p.id).toBeLessThan(0.3);
      expect(r.after.truePeak, p.id).toBeLessThan(m.ceiling + 0.15);
      expect(r.before.integrated).toBeLessThan(-20);
    }
  });

  it('brings a loud mix down to −14 LUFS for streaming', () => {
    const mix = beat(10, 0.9);
    const r = fitFile(mix, RATE, masteringPreset('streaming'));
    expect(Math.abs(r.after.integrated + 14)).toBeLessThan(0.3);
  });

  it('starts from the last measurement and ends at the same drive', () => {
    const mix = beat(8, 0.2);
    const m = masteringPreset('clean');
    const first = fitFile(mix, RATE, m);
    const again = fitFile(mix, RATE, m, { drive: first.drive });
    expect(Math.abs(again.drive - first.drive)).toBeLessThan(0.1);
    expect(Math.abs(again.after.integrated + 12)).toBeLessThan(0.2);
  });

  it('refuses a silent mix', () => {
    const z = new Float32Array(RATE * 2);
    expect(() => fitFile([z, z], RATE, masteringPreset('clean'))).toThrow(SilentMixError);
  });

  // Thirty seconds of a song, with a budget loose enough for slow CI machines:
  // a three-minute song takes six times as long.
  it('masters a song in a reasonable time', () => {
    const mix = beat(30, 0.2);
    const t0 = performance.now();
    const r = fitFile(mix, RATE, masteringPreset('edm-loud'));
    const ms = performance.now() - t0;
    expect(Math.abs(r.after.integrated + 8)).toBeLessThan(0.3);
    expect(ms).toBeLessThan(15_000);
  }, 60_000);
});

describe('tonal balance', () => {
  it('puts a bass note in the lows, a hi-hat-like tone in the highs', () => {
    const low = tonalBalance([sine(60, 0.3, 2)], RATE);
    expect(low.low).toBeGreaterThan(-0.5);
    expect(low.high).toBeLessThan(-40);
    const high = tonalBalance([sine(9000, 0.3, 2)], RATE);
    expect(high.high).toBeGreaterThan(-0.5);
    expect(high.low).toBeLessThan(-40);
    const mid = tonalBalance([sine(1000, 0.3, 2)], RATE);
    expect(mid.mid).toBeGreaterThan(-1);
  });
});

describe('settings', () => {
  it('repairs anything into valid settings and keeps a measurement', () => {
    expect(repairMastering(null)).toBeUndefined();
    const m = repairMastering({
      preset: 'nonsense',
      target: -99,
      ceiling: 4,
      width: 'x',
      glue: { ratio: 100 },
      fit: { trim: 3, drive: 5, before: -20, after: -14, peak: -1, key: 'abc' },
    })!;
    expect(m.preset).toBe('custom');
    expect(m.target).toBe(-20);
    expect(m.ceiling).toBe(-0.1);
    expect(m.glue.ratio).toBe(8);
    expect(m.fit).toEqual({ trim: 3, drive: 5, before: -20, after: -14, peak: -1, range: 0, key: 'abc' });
    expect(repairMastering(masteringPreset('warm'))).toEqual(masteringPreset('warm'));
  });

  it('runs a chain without a measurement from a guess at the drive', () => {
    const m = masteringPreset('streaming');
    expect(chainSettings(m).drive).toBe(-14 + 18);
    expect(chainSettings({ ...m, fit: { trim: 2, drive: 7, before: -20, after: -14, peak: -1, range: 4, key: '' } }).drive).toBe(7);
  });

  it('is one function with nothing from outside it (its text runs on the audio thread)', () => {
    const run = new Function(`return (${masteringDsp.toString()})();`) as () => ReturnType<typeof masteringDsp>;
    const d = run();
    const chain = d.makeChain(RATE, bypassSettings());
    const l = new Float32Array(128).fill(0.1);
    const r = new Float32Array(128).fill(0.1);
    chain.process(l, r, 128);
    expect(Number.isFinite(l[127]!)).toBe(true);
  });
});

describe('the clipper', () => {
  it('reaches a loud target on a peaky mix and still keeps the true peak under the ceiling', () => {
    // Kicks much louder than the rest: the limiter alone runs out of room.
    const mix = beat(12, 0.08);
    const [l, r] = mix;
    const beatLen = Math.round((60 / 128) * RATE);
    for (let i = 0; i < l.length; i += beatLen)
      for (let j = 0; j < 200 && i + j < l.length; j++) {
        l[i + j] = l[i + j]! * 4;
        r[i + j] = r[i + j]! * 4;
      }
    const m = masteringPreset('edm-loud');
    expect(m.clip).toBe(true);
    const fit = fitFile(mix, RATE, m);
    expect(Math.abs(fit.after.integrated - m.target)).toBeLessThan(0.3);
    expect(fit.after.truePeak).toBeLessThan(m.ceiling + 0.15);
  });

  it('is off in the gentler presets and kept by the repair', () => {
    expect(masteringPreset('clean').clip).toBe(false);
    expect(masteringPreset('streaming').clip).toBe(false);
    expect(repairMastering({ ...masteringPreset('clean'), clip: true })!.clip).toBe(true);
    expect(repairMastering({ ...masteringPreset('clean'), clip: 'yes' })!.clip).toBe(false);
    expect(chainSettings(masteringPreset('edm-loud')).clip).toBe(true);
    expect(bypassSettings().clip).toBe(false);
  });
});

describe('the live worklet', () => {
  it('registers, masters a block, fades across a switch and reports its readings', async () => {
    const { MASTER_WORKLET } = await import('./live');
    const posted: Record<string, number>[] = [];
    let Proc: new () => { port: { onmessage: (e: { data: unknown }) => void }; process: (i: Float32Array[][], o: Float32Array[][]) => boolean } = null!;
    class AudioWorkletProcessor {
      port = { onmessage: (_e: { data: unknown }) => {}, postMessage: (m: Record<string, number>) => posted.push(m) };
    }
    new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', MASTER_WORKLET)(
      AudioWorkletProcessor,
      (name: string, c: typeof Proc) => {
        expect(name).toBe('lumora-master');
        Proc = c;
      },
      RATE,
    );
    const p = new Proc();
    p.port.onmessage({ data: { type: 'set', settings: chainSettings(masteringPreset('streaming')), fade: false } });
    const [l, r] = beat(1, 0.3);
    let peak = 0;
    for (let at = 0; at + 128 <= l.length; at += 128) {
      if (at === 128 * 100) p.port.onmessage({ data: { type: 'set', settings: bypassSettings(), fade: true } });
      const out = [new Float32Array(128), new Float32Array(128)];
      expect(p.process([[l.subarray(at, at + 128), r.subarray(at, at + 128)]], [out])).toBe(true);
      for (const ch of out) for (const v of ch) peak = Math.max(peak, Math.abs(v));
    }
    expect(Number.isFinite(peak)).toBe(true);
    expect(peak).toBeLessThan(1);
    expect(posted.length).toBeGreaterThanOrEqual(9);
    expect(Number.isFinite(posted.at(-1)!.momentary)).toBe(true);
  });
});
