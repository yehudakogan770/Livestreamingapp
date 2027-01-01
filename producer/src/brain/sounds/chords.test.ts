import { describe, expect, it } from 'vitest';
import { CHORD_BEAT_FEATURES, CHORD_KINDS, chordBeatFeatures, chordChances, chordPath, inKey, keyOfChords } from './chords';
import { songChords } from '../fromSong';
import type { BarChord } from './songAnalysis';

const K = CHORD_KINDS.length;
const S = 12 * K;
const id = (root: number, kind: string) => root * K + CHORD_KINDS.indexOf(kind as (typeof CHORD_KINDS)[number]);

/** One beat's inputs: the chord's notes in the music, its root in the bass, the notes `held` through the beat. */
function beatOf(tones: number[], bassRoot: number, held = tones): number[] {
  const x = new Array<number>(CHORD_BEAT_FEATURES).fill(0);
  for (const t of tones) x[t % 12] = 1 / tones.length;
  x[12 + bassRoot] = 1;
  for (const g of [26, 38]) for (const t of held) x[g + (t % 12)] = 1 / held.length;
  return x;
}

describe("Lumora's chord reader", () => {
  it('hears a chord from its notes and its bass', () => {
    const beats = [beatOf([9, 0, 4], 9), beatOf([5, 9, 0], 5), beatOf([7, 11, 2, 5], 7), beatOf([0, 5, 7], 0)];
    const lp = chordChances(Float32Array.from(beats.flat()), beats.length);
    const best = (i: number) => {
      let c = 0;
      for (let k = 1; k < S; k++) if (lp[i * S + k]! > lp[i * S + c]!) c = k;
      return c;
    };
    expect(best(0)).toBe(id(9, 'min'));
    expect(best(1)).toBe(id(5, 'maj'));
    expect(best(2)).toBe(id(7, '7'));
    expect(best(3)).toBe(id(0, 'sus4'));
  });

  it('hears diminished and half-diminished chords', () => {
    const beats = [beatOf([11, 2, 5], 11), beatOf([11, 2, 5, 9], 11), beatOf([1, 4, 7], 1)];
    const lp = chordChances(Float32Array.from(beats.flat()), beats.length);
    const best = (i: number) => {
      let c = 0;
      for (let k = 1; k < S; k++) if (lp[i * S + k]! > lp[i * S + c]!) c = k;
      return c;
    };
    expect(best(0)).toBe(id(11, 'dim'));
    expect(best(1)).toBe(id(11, 'm7b5'));
    expect(best(2)).toBe(id(1, 'dim'));
  });

  it('keeps a chord through a passing note and changes on the bar line', () => {
    const am = beatOf([9, 0, 4], 9);
    const f = beatOf([5, 9, 0], 5);
    // A bar of Am with a passing note that sounds like F on its third beat, then a bar of F.
    const beats = [am, am, beatOf([5, 9, 0, 4], 9, [9, 0, 4]), am, f, f, f, f];
    const lp = chordChances(Float32Array.from(beats.flat()), beats.length);
    const path = chordPath(lp, beats.length, [0, 1, 2, 3, 0, 1, 2, 3], { root: 9, scale: 'minor' });
    expect(path.slice(0, 4)).toEqual([0, 1, 2, 3].map(() => id(9, 'min')));
    expect(path.slice(4)).toEqual([0, 1, 2, 3].map(() => id(5, 'maj')));
  });

  it('reads the key from the chords', () => {
    // Am F C G, a bar each, twice.
    const bar = (c: number) => [c, c, c, c];
    const path = [id(9, 'min'), id(5, 'maj'), id(0, 'maj'), id(7, 'maj')].flatMap(bar);
    const twice = [...path, ...path];
    const key = keyOfChords(twice, [0, 16], () => 0.5);
    expect([key.root, key.scale]).toEqual([9, 'minor']);
    expect(inKey(4, CHORD_KINDS.indexOf('7'), { root: 9, scale: 'minor' })).toBe(true);
    expect(inKey(1, CHORD_KINDS.indexOf('maj'), { root: 9, scale: 'minor' })).toBe(false);
  });

  it('reads each beat between one beat and the next', () => {
    const rate = 11025 / 1024;
    const frames = 40;
    const music = new Float32Array(frames * 12);
    const bass = new Float32Array(frames * 12);
    for (let t = 0; t < frames; t++) {
      music[t * 12 + (t < 20 ? 9 : 5)] = 1;
      bass[t * 12 + (t < 20 ? 9 : 5)] = 1;
    }
    const x = chordBeatFeatures({ rate, count: frames, music, bass }, [0, 20 / rate]);
    expect(x[9]).toBeCloseTo(1);
    expect(x[CHORD_BEAT_FEATURES + 5]).toBeCloseTo(1);
    expect(x[CHORD_BEAT_FEATURES + 12 + 5]).toBeCloseTo(1);
  });

  it('writes a bar that changes chord inside it the way the Song reads it', () => {
    const c = (name: string, changes?: BarChord['changes']): BarChord => ({ root: 0, quality: 'maj', name, confidence: 0.5, ...(changes ? { changes } : {}) });
    const chords = [
      c('Am'),
      c('F', [{ beat: 2, root: 7, quality: 'maj', name: 'G' }]),
      c('C', [{ beat: 3, root: 7, quality: '7', name: 'G7' }]),
      c('Dm', [
        { beat: 1, root: 4, quality: 'min', name: 'Em' },
        { beat: 2, root: 5, quality: 'maj', name: 'F' },
      ]),
    ];
    expect(songChords({ chords })).toEqual(['Am', 'F G', 'C . . G7', 'Dm Em F .']);
  });
});
