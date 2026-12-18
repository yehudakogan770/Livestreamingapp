import { describe, expect, it } from 'vitest';
import type { Style } from '../model';
import { EARLY, PracticeJudge, chordAt, chordKeys, leftHandFingers, leftHandVoicing, playsChord, practiceChart, typedBars } from './practice';
import { parseChord } from '../theory/chords';

function style(): Style {
  return {
    v: 1,
    id: 's',
    name: 'S',
    tempo: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [],
    sections: { mainA: { bars: 4, notes: {} }, mainB: { bars: 2, notes: {} } },
    keyboard: 'psr-sx720',
    notes: '',
    created: 1,
    updated: 1,
  };
}
const BAR = 1920;
const c = (t: string) => parseChord(t)!;

describe('Practice chart', () => {
  it('makes a chart from typed chords, joining a chord that goes on', () => {
    expect(typedBars('Am F | C G')).toEqual(['Am F', 'C G']);
    expect(typedBars('Am, F C')).toEqual(['Am', 'F', 'C']);
    const chart = practiceChart(style(), { kind: 'typed', text: 'Am Am F G', section: 'mainB', times: 2 });
    expect(chart.song).toHaveLength(1);
    expect(chart.song[0]).toMatchObject({ section: 'mainB', bars: 8 });
    expect(chart.length).toBe(8 * BAR);
    expect(chart.chords.map((x) => [x.name, x.bar, x.tick, x.end])).toEqual([
      ['Am', 0, 0, 2 * BAR],
      ['F', 2, 2 * BAR, 3 * BAR],
      ['G', 3, 3 * BAR, 4 * BAR],
      ['Am', 4, 4 * BAR, 6 * BAR],
      ['F', 6, 6 * BAR, 7 * BAR],
      ['G', 7, 7 * BAR, 8 * BAR],
    ]);
    expect(chordAt(chart, -100)).toBe(0);
    expect(chordAt(chart, 2 * BAR + 5)).toBe(1);
  });

  it('makes a chart from a progression in a key, and from the song (a chord on beat 3)', () => {
    const p = practiceChart(style(), { kind: 'progression', id: 'edm-anthem', root: 9, mode: 'minor', section: 'mainA', times: 1 });
    expect(p.chords.map((x) => x.name)).toEqual(['Am', 'F', 'C', 'G']);
    const s = { ...style(), song: [{ id: 'p', section: 'mainA' as const, bars: 2, chords: ['C G', 'Am'] }] };
    const song = practiceChart(s, { kind: 'song' });
    expect(song.chords.map((x) => [x.name, x.bar, x.beat])).toEqual([
      ['C', 0, 0],
      ['G', 0, 2],
      ['Am', 1, 0],
    ]);
  });
});

describe('The left hand', () => {
  it('voices chords close together at or below the split, moving little', () => {
    const am = leftHandVoicing(c('Am'), 54);
    expect(Math.max(...am)).toBeLessThanOrEqual(54);
    expect(Math.max(...am) - Math.min(...am)).toBeLessThanOrEqual(12);
    expect(am.map((p) => p % 12).sort((a, b) => a - b)).toEqual([0, 4, 9]);
    const f = leftHandVoicing(c('F'), 54, am);
    // From A C E to F: A C F (the nearest), not a jump.
    expect(f.map((p) => p % 12)).toEqual([9, 0, 5]);
    const big = leftHandVoicing(c('C7(9)'), 54);
    expect(big).toHaveLength(4);
    expect(big.map((p) => p % 12)).not.toContain(7);
  });

  it('gives each key a finger', () => {
    expect(leftHandFingers([48, 52, 55])).toEqual([5, 3, 1]);
    expect(leftHandFingers([43, 48, 52])).toEqual([5, 2, 1]);
    expect(leftHandFingers([48, 52, 55, 58])).toEqual([5, 3, 2, 1]);
    expect(leftHandFingers([47, 48, 52, 55])).toEqual([5, 4, 2, 1]);
  });

  it('reads the chord from the left hand (or from every key when none is below the split)', () => {
    expect(chordKeys([45, 48, 52, 72], 54, false)).toEqual([45, 48, 52]);
    expect(chordKeys([69, 72, 76], 54, false)).toEqual([69, 72, 76]);
    expect(playsChord([45, 48, 52], c('Am'), 'fingered')).toBe(true);
    expect(playsChord([48, 52, 57], c('Am'), 'fingered')).toBe(true);
    expect(playsChord([45, 48, 53], c('Am'), 'fingered')).toBe(false);
    // Single Finger: A and a black key to its left (G#) is A minor.
    expect(playsChord([44, 45], c('Am'), 'single-finger')).toBe(true);
  });
});

describe('Scoring', () => {
  const chart = () => practiceChart(style(), { kind: 'typed', text: 'Am F C G', section: 'mainA', times: 1 });
  const AM = [45, 48, 52];
  const F = [45, 48, 53];
  const C = [43, 48, 52];

  it('scores on time, late and missed', () => {
    const j = new PracticeJudge(chart(), 'fingered', 54, false);
    j.update(-EARLY, AM); // held half a beat early: on time
    j.update(BAR + 1200, F); // F a beat and a half late
    j.update(3 * BAR - 10, []); // C never held
    j.update(3 * BAR + 100, []);
    j.update(4 * BAR, C); // the end: G missed too
    expect(j.results).toEqual(['onTime', 'late', 'missed', 'missed']);
    expect(j.score()).toMatchObject({ onTime: 1, late: 1, missed: 2, judged: 4, best: 2, streak: 0, percent: 38 });
  });

  it('waits for the right chord, counting a wrong one first', () => {
    const j = new PracticeJudge(chart(), 'fingered', 54, false);
    expect(j.waitFor(0, AM)).toBe(true);
    expect(j.waitFor(1, C)).toBe(false);
    expect(j.waitFor(1, [])).toBe(false);
    expect(j.waitFor(1, F)).toBe(true);
    expect(j.results.slice(0, 2)).toEqual(['onTime', 'late']);
  });
});
