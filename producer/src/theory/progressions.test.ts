import { describe, expect, it } from 'vitest';
import { PROGRESSIONS, MOODS, bassPitch, progressionBars, progressionNotes, readNumeral, tonicFor, voiceChord, numeralsText, keyName } from './progressions';
import { parseChart } from './chordSpec';

const anthem = PROGRESSIONS.find((p) => p.id === 'edm-anthem')!;

describe('chord progressions', () => {
  it('reads Roman numerals', () => {
    expect(readNumeral('vi')).toEqual({ degree: 9, type: 'min' });
    expect(readNumeral('IV')).toEqual({ degree: 5, type: 'maj' });
    expect(readNumeral('bVII')).toEqual({ degree: 10, type: 'maj' });
    expect(readNumeral('bIIImaj7')).toEqual({ degree: 3, type: 'maj7' });
    expect(readNumeral('V7')).toEqual({ degree: 7, type: '7' });
    expect(readNumeral('ii7')).toEqual({ degree: 2, type: 'min7' });
    expect(readNumeral('Vsus4')).toEqual({ degree: 7, type: 'sus4' });
    expect(readNumeral('X')).toBeNull();
    expect(readNumeral('Iblah')).toBeNull();
  });

  it('every progression reads, and has a mood', () => {
    for (const p of PROGRESSIONS) {
      expect(p.moods.length).toBeGreaterThan(0);
      for (const m of p.moods) expect(MOODS).toContain(m);
      for (const bar of p.bars) for (const n of bar.split(' ')) expect(readNumeral(n), `${p.id}: ${n}`).not.toBeNull();
    }
    expect(new Set(PROGRESSIONS.map((p) => p.id)).size).toBe(PROGRESSIONS.length);
  });

  it('plays the EDM anthem in any key', () => {
    expect(progressionBars(anthem, 0, 'major')).toEqual(['Am', 'F', 'C', 'G']);
    expect(progressionBars(anthem, 7, 'major')).toEqual(['Em', 'C', 'G', 'D']);
    // In A minor: the relative major's chords.
    expect(progressionBars(anthem, 9, 'minor')).toEqual(['Am', 'F', 'C', 'G']);
    expect(progressionBars(anthem, 4, 'minor')).toEqual(['Em', 'C', 'G', 'D']);
  });

  it('plays minor progressions in minor keys and their relative majors', () => {
    const epic = PROGRESSIONS.find((p) => p.id === 'epic-minor')!;
    expect(progressionBars(epic, 9, 'minor')).toEqual(['Am', 'F', 'C', 'G']);
    expect(progressionBars(epic, 0, 'major')).toEqual(['Am', 'F', 'C', 'G']);
    expect(tonicFor(epic, 0, 'major')).toBe(9);
    expect(tonicFor(anthem, 9, 'minor')).toBe(0);
    const deep = PROGRESSIONS.find((p) => p.id === 'deep-house')!;
    expect(progressionBars(deep, 2, 'minor')).toEqual(['Dm7', 'Gm7', 'C7', 'Fmaj7']);
  });

  it('writes two chords in a bar the way Song mode reads them', () => {
    const sunrise = PROGRESSIONS.find((p) => p.id === 'sunrise')!;
    const bars = progressionBars(sunrise, 0, 'major');
    expect(bars).toEqual(['Fmaj7', 'C', 'G', 'Gsus4 G']);
    const chart = parseChart(`| ${bars.join(' | ')} |`);
    expect(chart.unread).toEqual([]);
    expect(chart.bars).toHaveLength(4);
  });

  it('every progression in every key reads back as a chord chart', () => {
    for (const p of PROGRESSIONS)
      for (let root = 0; root < 12; root++)
        for (const mode of ['major', 'minor'] as const) {
          const chart = parseChart(`| ${progressionBars(p, root, mode).join(' | ')} |`);
          expect(chart.unread, `${p.id} in ${root} ${mode}`).toEqual([]);
        }
  });

  it('voices chords smoothly from one to the next', () => {
    const c = voiceChord({ root: 0, type: 'maj' }, null);
    expect(c).toEqual([60, 64, 67]);
    const f = voiceChord({ root: 5, type: 'maj' }, c);
    // F after C: C–F–A (an inversion), not a leap up to F–A–C.
    expect(f).toEqual([60, 65, 69]);
    for (const v of [c, f, voiceChord({ root: 11, type: 'min7b5' }, f)]) {
      expect(Math.min(...v)).toBeGreaterThanOrEqual(52);
      expect(Math.max(...v)).toBeLessThanOrEqual(76);
    }
    expect(voiceChord({ root: 0, type: 'min7(11)' }, null)).toHaveLength(4);
  });

  it('writes chord and bass notes for a section, repeating the progression', () => {
    const { chords, bass } = progressionNotes(anthem, 0, 'major', { bars: 8, barTicks: 1920, beatsPerBar: 4, chordRhythm: 'hold', bassRhythm: 'hold' });
    expect(bass.map((n) => n.pitch)).toEqual([45, 41, 36, 43, 45, 41, 36, 43]);
    expect(bass.map((n) => n.start)).toEqual([0, 1920, 3840, 5760, 7680, 9600, 11520, 13440]);
    expect(bass.every((n) => n.length === 1920)).toBe(true);
    expect(
      chords
        .filter((n) => n.start === 0)
        .map((n) => n.pitch % 12)
        .sort(),
    ).toEqual([0, 4, 9]);
    expect(chords.every((n) => n.start + n.length <= 8 * 1920)).toBe(true);
    expect(bassPitch({ root: 9, type: 'min', bass: 4 })).toBe(40);
  });

  it('writes pumping 8ths and off-beat bass', () => {
    const { chords, bass } = progressionNotes(anthem, 0, 'major', { bars: 1, barTicks: 1920, beatsPerBar: 4, chordRhythm: 'eighths', bassRhythm: 'offbeat' });
    expect(bass.map((n) => n.start)).toEqual([240, 720, 1200, 1680]);
    expect(new Set(chords.map((n) => n.start)).size).toBe(8);
    expect(chords.every((n) => n.length < 240)).toBe(true);
  });

  it('splits a bar with two chords on its middle beat', () => {
    const sunrise = PROGRESSIONS.find((p) => p.id === 'sunrise')!;
    const { bass } = progressionNotes(sunrise, 0, 'major', { bars: 4, barTicks: 1920, beatsPerBar: 4, chordRhythm: 'hold', bassRhythm: 'hold' });
    expect(bass.slice(3).map((n) => [n.start, n.length])).toEqual([
      [5760, 960],
      [6720, 960],
    ]);
  });

  it('names keys and numerals', () => {
    expect(numeralsText(anthem)).toBe('vi – IV – I – V');
    expect(keyName(9, 'minor')).toBe('A minor');
  });
});
