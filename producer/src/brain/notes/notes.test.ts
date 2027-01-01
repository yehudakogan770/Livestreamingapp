import { describe, expect, it } from 'vitest';
import { melodyNotes, pitchTrack } from './melody';
import { keyOfNotes, readNotes } from './read';
import { noteScore, randomLine, sungLine, synthLine } from './testLines';
import { chordTone, mixAt, testSong } from '../sounds/testAudio';
import { ANALYSIS_RATE } from '../sounds/songAnalysis';
import { betterMode, harmonicShare, soundKind } from './soundKind';

const R = 44100;

function sine(hz: number, seconds: number, rate = R): Float32Array {
  return Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / rate));
}

/** The 16ths at `bpm` from 0 to `seconds`. */
function grid(bpm: number, seconds: number): number[] {
  const out: number[] = [];
  for (let t = 0; t <= seconds; t += 60 / bpm / 4) out.push(t);
  return out;
}

describe('pitch', () => {
  it('reads low and high notes on their pitch', () => {
    for (const hz of [82.41, 220, 440, 1046.5, 1760]) {
      const t = pitchTrack(sine(hz, 0.5), R);
      const mid = t.pitch[Math.floor(t.pitch.length / 2)]!;
      expect(mid).toBeCloseTo(69 + 12 * Math.log2(hz / 440), 1);
    }
  });

  it('hears silence as no pitch', () => {
    const t = pitchTrack(new Float32Array(R), R);
    expect(Array.from(t.pitch).every((p) => Number.isNaN(p))).toBe(true);
  });
});

describe('melody', () => {
  it('reads a lead synth line note for note', () => {
    const line = randomLine(3, 14, 70);
    const s = noteScore(melodyNotes(synthLine(line, R, 0.3), R), line);
    expect(s.f1).toBeGreaterThan(0.9);
  });

  it('reads a sung line (vibrato, scoops, an "s" between notes)', () => {
    const line = randomLine(5, 14, 58);
    const s = noteScore(melodyNotes(sungLine(line, R, 5), R), line);
    expect(s.f1).toBeGreaterThan(0.9);
  });

  it('splits a note played twice on the same pitch', () => {
    const line = [
      { start: 0.2, end: 0.6, pitch: 64 },
      { start: 0.65, end: 1.0, pitch: 64 },
      { start: 1.1, end: 1.5, pitch: 67 },
    ];
    const found = melodyNotes(synthLine(line, R), R);
    expect(found.map((n) => n.pitch)).toEqual([64, 64, 67]);
  });

  it('finds the key the notes fit', () => {
    const notes = [57, 60, 64, 62, 60, 59, 57, 64, 65, 64, 62, 60].map((pitch, i) => ({ start: i * 0.25, end: i * 0.25 + 0.2, pitch, velocity: 90 }));
    expect(keyOfNotes(notes)).toEqual({ root: 9, scale: 'minor' });
    expect(keyOfNotes(notes.slice(0, 2))).toBeNull();
  });
});

describe('drums and chords', () => {
  it('reads a drum loop with the drum-step model', async () => {
    const song = testSong({ bpm: 120, bars: 4, chords: false, lead: 0 });
    const found = await readNotes({ mode: 'drums', samples: song.audio, rate: ANALYSIS_RATE, grid: grid(120, 8), phase: 0, barSteps: 16, key: null });
    if (found.mode !== 'drums') throw new Error('drums');
    const kicks = found.hits.filter((h) => h.role === 'kick').map((h) => h.step);
    expect(kicks.filter((s) => s % 4 === 0).length).toBeGreaterThanOrEqual(14);
    const claps = found.hits.filter((h) => h.role === 'clap' || h.role === 'snare').map((h) => h.step % 16);
    expect(claps.filter((s) => s === 4 || s === 12).length).toBeGreaterThanOrEqual(6);
    expect(found.hits.every((h) => Math.abs(h.start - grid(120, 8)[h.step]!) < 0.05)).toBe(true);
  });

  it('reads chords on the beats with the chord model', async () => {
    const bpm = 120;
    const bar = 2;
    const chords = [
      [57, 60, 64, 69],
      [53, 57, 60, 65],
      [48, 52, 55, 60],
      [55, 59, 62, 67],
    ];
    const audio = new Float32Array(Math.ceil((4 * bar + 0.5) * ANALYSIS_RATE));
    chords.forEach((c, i) => mixAt(audio, chordTone(c, bar - 0.02, 0.15), i * bar));
    const found = await readNotes({ mode: 'chords', samples: audio, rate: ANALYSIS_RATE, grid: grid(bpm, 4 * bar - 0.01), phase: 0, barSteps: 16, key: null });
    if (found.mode !== 'chords') throw new Error('chords');
    const at = (t: number) => found.chords.find((c) => c.start <= t && c.end > t);
    expect([1, 3, 5, 7].map((t) => `${at(t)?.root}${at(t)?.kind}`)).toEqual(['9min', '5maj', '0maj', '7maj']);
  });
});

describe('drums or notes', () => {
  const drums = testSong({ bpm: 124, bars: 4, chords: false, lead: 0, boom: true }).audio;
  const line = synthLine(randomLine(2, 14, 64), R, 0.3);

  it('tells a drum loop from a melody and from a sung line', () => {
    expect(soundKind(drums, ANALYSIS_RATE)).toBe('drums');
    expect(soundKind(line, R)).toBe('tonal');
    expect(soundKind(sungLine(randomLine(4, 14, 58), R, 4), R)).toBe('tonal');
    // Drums under loud chords are both: no advice either way.
    const mix = testSong({ bpm: 124, bars: 4, lead: 0 }).audio;
    expect(harmonicShare(mix, ANALYSIS_RATE)).toBeGreaterThan(harmonicShare(drums, ANALYSIS_RATE));
    expect(soundKind(mix, ANALYSIS_RATE)).toBe('mixed');
  });

  it('suggests Melody for a melody read as drums, and Drums for drums read as a melody', async () => {
    const asDrums = await readNotes({ mode: 'drums', samples: line, rate: R, grid: grid(120, 7), phase: 0, barSteps: 16, key: null });
    expect(asDrums.sound).toBe('tonal');
    expect(betterMode('drums', asDrums.sound)).toBe('melody');
    const asMelody = await readNotes({ mode: 'melody', samples: drums, rate: ANALYSIS_RATE, grid: grid(124, 7), phase: 0, barSteps: 16, key: null });
    expect(asMelody.sound).toBe('drums');
    expect(betterMode('melody', asMelody.sound)).toBe('drums');
    expect(betterMode('chords', 'drums')).toBe('drums');
    // The right mode, or a clip that is both: nothing to suggest.
    expect(betterMode('melody', 'tonal')).toBeNull();
    expect(betterMode('drums', 'drums')).toBeNull();
    expect(betterMode('drums', 'mixed')).toBeNull();
  });
});
