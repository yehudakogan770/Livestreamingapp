import { describe, expect, it } from 'vitest';
import { vocoderDsp, type VocoderSettings } from './dsp';
import { DEFAULT_VOCODER, VOCODER_PRESETS, VOCODER_RANGES, vocoderPresetOf, vocoderSettings, vocoderSource } from './settings';
import { envelopeCorrelation, speechLike } from './speech';
import { VOCODER_WORKLET, VOCODER_SLOT_NAMES } from './worklet';
import { repairTrackFx, renameDuckSource } from '../mixFx';
import { planForPart, readFx } from '../../app/fxWords';
import { vocoderAudioSources, vocoderHiddenAudio, vocoderSourceName, vocoderSourceOptions } from '../../app/vocoderRoutes';
import { stemStyle } from '../../app/files';
import { blankStyle } from '../../app/files';
import type { Style, Track, VocoderFx } from '../../model';

const SR = 48000;
const DSP = vocoderDsp();
const NO_NOTES = [0, 0, 0, 0, 0, 0, 0, 0];
const CHORD = [130.81, 164.81, 196.0, 246.94, 0, 0, 0, 0];

/** A band-limited saw (the "part": a synth playing a steady note) of `n` frames. */
function saw(n: number, hz = 110, level = 0.3): Float32Array {
  const out = new Float32Array(n);
  for (let k = 1; k * hz < SR / 2; k++) {
    const a = (level * 2) / (Math.PI * k);
    for (let i = 0; i < n; i++) out[i] = out[i]! + a * Math.sin((2 * Math.PI * k * hz * i) / SR) * (k % 2 ? 1 : -1);
  }
  return out;
}

/** The vocoder over whole signals, in 128-frame blocks; notes(b) gives block b's slots. Returns [L, R]. */
function run(
  s: VocoderSettings,
  mod: Float32Array,
  carrier: Float32Array | null,
  notes: (b: number) => ArrayLike<number> = () => NO_NOTES,
  at?: (b: number, v: ReturnType<typeof DSP.makeVocoder>) => void,
) {
  const v = DSP.makeVocoder(SR, s);
  const n = mod.length;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const zero = new Float32Array(128);
  for (let i = 0, b = 0; i < n; i += 128, b++) {
    at?.(b, v);
    const m = Math.min(128, n - i);
    const c = carrier ? carrier.subarray(i, i + m) : zero.subarray(0, m);
    v.process(c, c, mod.subarray(i, i + m), notes(b), L.subarray(i, i + m), R.subarray(i, i + m), m);
  }
  return [L, R] as const;
}

const mono = ([L, R]: readonly [Float32Array, Float32Array]) => L.map((x, i) => (x + R[i]!) / 2);
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
/** The best of a few small lags (the band filters' delay, up to 30 ms). */
const intelligibility = (mod: Float32Array, out: Float32Array) => Math.max(...[0, 1, 2, 3].map((lag) => envelopeCorrelation(mod, out, SR, lag)));

const preset = (id: string) => VOCODER_PRESETS.find((p) => p.id === id)!.settings;

describe('the vocoder', () => {
  const mod = speechLike(SR, 3, 7);
  const part = saw(mod.length);

  it('keeps the words: band levels of the result follow the voice’s (correlation ≥ 0.8)', () => {
    const cases: [string, VocoderSettings, Float32Array | null, ArrayLike<number>][] = [
      ['default, the part as carrier', DEFAULT_VOCODER, part, NO_NOTES],
      ['default, built-in chord', { ...DEFAULT_VOCODER, carrier: 3 }, null, CHORD],
      ['Robot voice (saw drone, no notes)', preset('robot-voice'), null, NO_NOTES],
      ['French house chords', preset('house-chords'), null, CHORD],
      ['Classic 16-band', preset('classic-16'), part, NO_NOTES],
      ['Gated chop', preset('gated-chop'), null, CHORD],
      ['Talk box', preset('talkbox'), null, [98, 0, 0, 0, 0, 0, 0, 0]],
    ];
    const got: string[] = [];
    for (const [name, s, car, notes] of cases) {
      const c = intelligibility(mod, mono(run(s, mod, car, () => notes)));
      got.push(`${name}: ${c.toFixed(3)}`);
      expect(c, name).toBeGreaterThanOrEqual(0.8);
    }
    // A second voice (other vowels and timing) with the default.
    const mod2 = speechLike(SR, 3, 21);
    const c2 = intelligibility(mod2, mono(run(DEFAULT_VOCODER, mod2, saw(mod2.length, 87), () => NO_NOTES)));
    expect(c2).toBeGreaterThanOrEqual(0.8);
    if (process.env.REPORT) console.log(got.join('\n'), `\nsecond voice: ${c2.toFixed(3)}`);
  });

  it('is at about the voice’s level with every preset, and silent without a voice', () => {
    for (const p of VOCODER_PRESETS) {
      const out = mono(run(p.settings, mod, part, () => CHORD));
      const db = 20 * Math.log10(rms(out) / rms(mod));
      expect(Math.abs(db), p.id).toBeLessThan(6);
      for (const v of out) expect(Number.isFinite(v)).toBe(true);
    }
    const quiet = mono(run({ ...DEFAULT_VOCODER, carrier: 3 }, new Float32Array(SR), null, () => CHORD));
    expect(Math.max(...quiet.map(Math.abs))).toBe(0);
    // Dry/wet at 0: the part as it is.
    const [L] = run({ ...DEFAULT_VOCODER, mix: 0 }, mod, part);
    for (let i = 0; i < L.length; i += 97) expect(L[i]).toBeCloseTo(part[i]!, 5);
  });

  it('never clicks: notes, knob moves and a new number of bands are all smooth', () => {
    const voice = speechLike(SR, 2, 3);
    // Chords changing every quarter second, and the notes stopping between.
    const notes = (b: number) => {
      const step = Math.floor((b * 128) / (SR / 4));
      return step % 3 === 2 ? NO_NOTES : step % 2 ? CHORD : [110, 138.6, 164.8, 0, 0, 0, 0, 0];
    };
    const moves = (b: number, v: ReturnType<typeof DSP.makeVocoder>) => {
      if (b === 200) v.set({ ...DEFAULT_VOCODER, carrier: 3, formant: 6 });
      if (b === 300) v.set({ ...DEFAULT_VOCODER, carrier: 3, formant: 6, bands: 32 });
      if (b === 450) v.set({ ...DEFAULT_VOCODER, carrier: 3, formant: -4, bands: 12, spread: 1 });
    };
    const out = mono(run({ ...DEFAULT_VOCODER, carrier: 3 }, voice, null, notes, moves));
    // A click is a jump far bigger than the sound's own sample-to-sample change: each jump against the local level.
    const clickScore = (x: Float32Array) => {
      const win = 480;
      let worst = 0;
      for (let i = win; i < x.length - win; i += 4) {
        let s = 0;
        for (let k = i - win; k < i + win; k += 2) s += (x[k + 1]! - x[k]!) ** 2;
        const local = Math.sqrt(s / win) + 1e-4;
        worst = Math.max(worst, Math.abs(x[i + 1]! - x[i]!) / local);
      }
      return worst;
    };
    const worst = clickScore(out);
    // The measure does find a click: a step twice the sound's level (a plain click).
    const step = rms(out) * 2;
    const clicked = out.slice();
    for (let i = 40001; i < clicked.length; i++) clicked[i] = clicked[i]! + step;
    if (process.env.REPORT) console.log(`click score ${worst.toFixed(2)}, with a click ${clickScore(clicked).toFixed(2)}`);
    // No sharper than the voice itself gets at its own onsets (about 8); the click scores over 12.
    expect(clickScore(clicked)).toBeGreaterThan(12);
    expect(worst).toBeLessThan(Math.min(8.5, clickScore(voice) * 1.05));
  });

  // About 30x here; a busy CI runner can be three times slower.
  it('runs 40 bands at least 5 times faster than real time', () => {
    const seconds = 6;
    const voice = speechLike(SR, seconds, 11);
    const car = saw(voice.length);
    run({ ...DEFAULT_VOCODER, bands: 40 }, voice.subarray(0, SR), car.subarray(0, SR));
    const t0 = performance.now();
    run({ ...DEFAULT_VOCODER, bands: 40, unvoiced: 1, noise: 0.5, enhance: 0.7 }, voice, car);
    const speed = (seconds * 1000) / (performance.now() - t0);
    if (process.env.REPORT) console.log(`40 bands: ${speed.toFixed(1)}x real time`);
    expect(speed).toBeGreaterThan(5);
  });

  it('lets S and T sounds through when asked', () => {
    // A burst of hiss (an S) with no voiced sound: the unvoiced part carries it.
    const n = SR;
    const s = new Float32Array(n);
    let seed = 5;
    for (let i = SR / 4; i < SR / 2; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const x = (seed / 0x7fffffff) * 2 - 1;
      s[i] = x * 0.3;
    }
    const hp = (x: Float32Array) => x.map((v, i) => (i ? v - x[i - 1]! : 0));
    const off = mono(run({ ...DEFAULT_VOCODER, carrier: 3, unvoiced: 0, enhance: 0 }, s, null, () => [55, 0, 0, 0, 0, 0, 0, 0]));
    const on = mono(run({ ...DEFAULT_VOCODER, carrier: 3, unvoiced: 1, enhance: 0 }, s, null, () => [55, 0, 0, 0, 0, 0, 0, 0]));
    expect(rms(hp(on))).toBeGreaterThan(rms(hp(off)) * 2);
  });

  it('spreads the bands across left and right', () => {
    const [L0, R0] = run({ ...DEFAULT_VOCODER, spread: 0 }, mod, part);
    let same = 0;
    for (let i = 0; i < L0.length; i++) same = Math.max(same, Math.abs(L0[i]! - R0[i]!));
    expect(same).toBeLessThan(1e-6);
    const [L, R] = run({ ...DEFAULT_VOCODER, spread: 1 }, mod, part);
    const side = L.map((x, i) => x - R[i]!);
    expect(rms(side)).toBeGreaterThan(rms(L) * 0.3);
  });

  it('on the audio thread: the worklet sounds exactly as the plain code', () => {
    type Proc = {
      process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean;
      port: { onmessage: (e: { data: unknown }) => void };
    };
    const made: Record<string, (new (o: unknown) => Proc) & { parameterDescriptors: { name: string }[] }> = {};
    class AudioWorkletProcessor {
      port = { onmessage: (_e: { data: unknown }) => {}, postMessage: () => {} };
    }
    new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'currentTime', VOCODER_WORKLET)(
      AudioWorkletProcessor,
      (name: string, c: never) => (made[name] = c),
      SR,
      0,
    );
    const P = made['lumora-vocoder']!;
    // The note slots, then the automation lanes' knobs (fxAutomation.ts).
    expect(P.parameterDescriptors.map((d) => d.name)).toEqual([...VOCODER_SLOT_NAMES, 'aMix', 'aFormant', 'aWidth', 'aAttack', 'aRelease', 'aOut']);
    const s = { ...DEFAULT_VOCODER, carrier: 3 };
    const node = new P({ processorOptions: { settings: s } });
    const params = Object.fromEntries(VOCODER_SLOT_NAMES.map((k, i) => [k, new Float32Array([CHORD[i]!])]));
    const plain = DSP.makeVocoder(SR, s);
    for (let b = 0; b < 200; b++) {
      const m = mod.subarray(b * 128, b * 128 + 128);
      const c = part.subarray(b * 128, b * 128 + 128);
      const o = [new Float32Array(128), new Float32Array(128)];
      expect(
        node.process(
          [
            [c, c],
            [m, m],
          ],
          [o],
          params,
        ),
      ).toBe(true);
      const L = new Float32Array(128);
      const R = new Float32Array(128);
      plain.process(c, c, m, CHORD.map(Math.fround), L, R, 128);
      for (let i = 0; i < 128; i += 7) expect(o[0]![i]).toBeCloseTo(L[i]!, 5);
    }
  });
});

describe('the vocoder’s settings', () => {
  it('has the EDM presets and the talk box set, all in range', () => {
    const edm = VOCODER_PRESETS.filter((p) => !p.talkbox);
    const talk = VOCODER_PRESETS.filter((p) => p.talkbox);
    expect(edm.length).toBeGreaterThanOrEqual(8);
    expect(talk.length).toBeGreaterThanOrEqual(3);
    expect(new Set(VOCODER_PRESETS.map((p) => p.id)).size).toBe(VOCODER_PRESETS.length);
    for (const p of VOCODER_PRESETS) {
      expect(vocoderSettings(p.settings), p.id).toEqual(p.settings);
      expect(vocoderPresetOf(p.settings)).toBe(p.id);
    }
    expect(VOCODER_RANGES.find((r) => r.key === 'bands')).toMatchObject({ min: 8, max: 40 });
    expect(VOCODER_RANGES.find((r) => r.key === 'formant')).toMatchObject({ min: -12, max: 12 });
  });

  it('repairs what files hold', () => {
    expect(vocoderSettings({ bands: 400, formant: -99, carrier: 9, drone: 3, low: 'x' })).toMatchObject({
      bands: 40,
      formant: -12,
      carrier: 3,
      drone: 0,
      low: DEFAULT_VOCODER.low,
    });
    expect(vocoderSource('mic')).toBe('mic');
    expect(vocoderSource('audio:a1')).toBe('audio:a1');
    expect(vocoderSource('elsewhere')).toBe('');
    const fx = repairTrackFx({ vocoder: { on: true, source: 'part:t2', bands: 12.4, heard: 'yes' } })!;
    expect(fx.vocoder).toMatchObject({ on: true, source: 'part:t2', bands: 12, heard: false });
    // A modulator part whose id changed is followed.
    expect(renameDuckSource(fx, new Map([['t2', 't9']]))!.vocoder!.source).toBe('part:t9');
  });
});

describe('routes and words', () => {
  const voc = (x: Partial<VocoderFx>): VocoderFx => ({ ...DEFAULT_VOCODER, on: true, source: '', heard: false, ...x });
  const style = (): Style => {
    const s = blankStyle('Test');
    const tracks: Track[] = s.tracks.slice(0, 3).map((t, i) => ({ ...t, id: `t${i}`, name: `P${i}` }));
    tracks[1] = { ...tracks[1]!, fx: { vocoder: voc({ source: 'audio:a1' }) } };
    tracks[2] = { ...tracks[2]!, fx: { vocoder: voc({ source: 'part:t0' }) } };
    return { ...s, tracks, audioTracks: [{ id: 'a1', name: 'Lead vocal', volume: 0.8, pan: 0, mute: false, solo: false, clips: [] }] };
  };

  it('lists and names the sources, and knows which are heard only through a vocoder', () => {
    const s = style();
    const opts = vocoderSourceOptions(s, s.tracks[1]!).map((o) => o.label);
    expect(opts).toEqual(['Audio: Lead vocal', 'Live mic', 'Part: P0', 'Part: P2']);
    expect(vocoderSourceName(s, 'audio:a1')).toBe('Audio: Lead vocal');
    expect(vocoderSourceName(s, 'part:gone')).toBeNull();
    expect([...vocoderHiddenAudio(s)]).toEqual(['a1']);
    expect([...vocoderAudioSources(s)]).toEqual(['a1']);
    const heard = { ...s, tracks: s.tracks.map((t) => (t.fx?.vocoder ? { ...t, fx: { vocoder: { ...t.fx.vocoder, heard: true } } } : t)) };
    expect(vocoderHiddenAudio(heard).size).toBe(0);
  });

  it('a part’s own file keeps its vocoder’s modulator part playing into it, unheard', () => {
    const s = stemStyle(style(), 't2');
    expect(s.tracks.map((t) => t.mute)).toEqual([false, true, false]);
    expect(s.tracks[2]!.fx!.vocoder!.heard).toBe(false);
  });

  it('Describe an effect understands vocoder, robot voice and talk box', () => {
    expect(readFx('robot voice').vocoder).toBe('robot-voice');
    expect(readFx('vocoder').vocoder).toBe('classic-16');
    expect(readFx('talk box').vocoder).toBe('talkbox');
    expect(readFx('talkbox chords').vocoder).toBe('talkbox-chords');
    expect(readFx('daft punk style vocoder chords').vocoder).toBe('house-chords');
    expect(readFx('whisper vocoder with reverb').vocoder).toBe('whisper-pad');
    expect(readFx('whisper vocoder with reverb').traits.space).toBeGreaterThan(0);
    expect(readFx('wide shimmering reverb').vocoder).toBeUndefined();
    const s = style();
    const plan = planForPart('robot voice', s.tracks[1]!);
    expect(plan.fx?.vocoder).toMatchObject({ on: true, source: 'audio:a1', carrier: 1, drone: 48 });
    expect(plan.lines).toContain('Vocoder: Robot voice');
    expect(planForPart('talk box', s.tracks[0]!).lines[0]).toMatch(/^Vocoder: Talk box \(choose its modulator/);
  });
});
