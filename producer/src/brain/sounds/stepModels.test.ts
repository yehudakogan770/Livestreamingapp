import { describe, expect, it } from 'vitest';
import { BASS_STEP_FEATURES } from './bassSteps';
import { BASS_STEP_WEIGHTS } from './bassStepsWeights';
import { DRUM_STEP_FEATURES, DRUM_STEP_OUTPUTS, stepModelChances, type StepWeights } from './drumSteps';
import { DRUM_STEP_WEIGHTS } from './drumStepsWeights';
import { PHASE_FEATURES, TEMPO_FEATURES, hasMeter } from './meter';
import { METER_WEIGHTS } from './meterWeights';
import { analyzeSong } from './songAnalysis';
import { chordTone, mixAt, testSong } from './testAudio';

const hits = (row: number[]) => row.map((v) => (v ? 'x' : '.')).join('');

describe('the drum-step and bass-step models', () => {
  it('fit the inputs the app reads', () => {
    const fits = (w: StepWeights, inputs: number, outputs: number) => {
      expect(w.mean.length).toBe(inputs);
      expect(w.std.length).toBe(inputs);
      let ins = inputs;
      for (const l of w.layers) {
        expect(l.w.length).toBe(ins * l.b.length);
        ins = l.b.length;
      }
      expect(ins).toBe(outputs);
    };
    fits(DRUM_STEP_WEIGHTS, DRUM_STEP_FEATURES, DRUM_STEP_OUTPUTS.length);
    fits(BASS_STEP_WEIGHTS, BASS_STEP_FEATURES, 1);
    expect(METER_WEIGHTS.tempo.length).toBe(TEMPO_FEATURES);
    expect(METER_WEIGHTS.phase.length).toBe(PHASE_FEATURES);
    expect(hasMeter()).toBe(true);
  });

  it('read where the bars start and a swung groove from the drums alone', async () => {
    const bpm = 96;
    const beat = 60 / bpm;
    const pattern = { kick: 'x.....x...x.....', clap: '....x.......x...', hat: 'x.xxx.xxx.xxx.xx' };
    // The song starts a beat and a half into a bar, its 16ths swung.
    const opts = { bpm, bars: 12, pattern, swing: 0.62, lead: -1.5 * beat };
    const song = testSong(opts);
    const drums = testSong({ ...opts, chords: false });
    const a = await analyzeSong(song.audio, () => {}, { drums: drums.audio });
    expect(Math.abs(a.bpm - bpm)).toBeLessThanOrEqual(1);
    // The first bar line read is a true one (they fall every bar from 2.5 beats in).
    const bar = 4 * beat;
    const off = (((a.beats[a.barStarts[0]!]! - 2.5 * beat) % bar) + bar) % bar;
    expect(Math.min(off, bar - off)).toBeLessThan(0.03);
    expect(hits(a.drums.steps.kick)).toBe(pattern.kick);
    expect(hits(a.drums.steps.clap.map((v, i) => v || a.drums.steps.snare[i]!))).toBe(pattern.clap);
    expect(Math.abs(a.drums.swing - 0.62)).toBeLessThanOrEqual(0.03);
  });

  it('answer chances between 0 and 1', () => {
    const x = new Float32Array(3 * DRUM_STEP_FEATURES).map((_, i) => (i % 7) / 3);
    const p = stepModelChances(DRUM_STEP_WEIGHTS, x, 3, DRUM_STEP_FEATURES);
    expect(p.length).toBe(3 * DRUM_STEP_OUTPUTS.length);
    for (const v of p) expect(v >= 0 && v <= 1).toBe(true);
  });

  it('read the bass line from the bass alone', async () => {
    const bpm = 124;
    const bars = 12;
    const pattern = { kick: 'x.......x.......', clap: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' };
    const song = testSong({ bpm, bars, pattern });
    const drums = testSong({ bpm, bars, pattern, chords: false });
    // A bass line on its own: notes starting on these steps, each held to the next.
    const line = 'x..x..x...x.....';
    const starts = [...line].flatMap((c, s) => (c === 'x' ? [s] : []));
    const step = 60 / bpm / 4;
    const bass = new Float32Array(song.audio.length);
    for (let b = 0; b < bars; b++)
      for (const [j, s] of starts.entries()) {
        const len = ((starts[j + 1] ?? 16) - s) * step - 0.02;
        mixAt(bass, chordTone([[33, 36, 31, 28][j]!], len, 0.25), 0.25 + b * 16 * step + s * step);
      }
    for (let i = 0; i < bass.length; i++) song.audio[i]! += bass[i]!;
    const a = await analyzeSong(song.audio, () => {}, { drums: drums.audio, bass });
    expect(Math.abs(a.bpm - bpm)).toBeLessThanOrEqual(1);
    expect(hits(a.drums.steps.kick)).toBe('x.......x.......');
    expect(hits(a.bass.steps.map((v) => (v === 1 ? 1 : 0)))).toBe(line);
  });
});
