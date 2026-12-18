import { describe, expect, it } from 'vitest';
import { scaleIdFromName, inScale, isMinorScale, repairScaleLock, scaleNotes, scalePitchClasses, scaleTitle, snapToScale, SCALE_IDS, SCALE_STEPS } from './scales';

describe('scales', () => {
  it('lists every scale from its root, within an octave, rising', () => {
    for (const id of SCALE_IDS) {
      const steps = SCALE_STEPS[id];
      expect(steps[0]).toBe(0);
      for (let i = 1; i < steps.length; i++) expect(steps[i]!).toBeGreaterThan(steps[i - 1]!);
      expect(steps[steps.length - 1]!).toBeLessThan(12);
    }
  });

  it('builds a scale on any root', () => {
    expect(scalePitchClasses(9, 'minor')).toEqual([9, 11, 0, 2, 4, 5, 7]);
    expect(scalePitchClasses(2, 'dorian')).toEqual([2, 4, 5, 7, 9, 11, 0]);
    expect(scalePitchClasses(9, 'minorPentatonic')).toEqual([9, 0, 2, 4, 7]);
    expect(scalePitchClasses(0, 'blues')).toEqual([0, 3, 5, 6, 7, 10]);
    expect(scalePitchClasses(9, 'harmonicMinor')).toContain(8);
  });

  it('knows which notes are in the scale, in every octave', () => {
    expect(inScale(60, 0, 'major')).toBe(true);
    expect(inScale(61, 0, 'major')).toBe(false);
    expect(inScale(57 - 24, 9, 'minor')).toBe(true);
    expect(inScale(68, 9, 'minor')).toBe(false);
    expect(inScale(68, 9, 'harmonicMinor')).toBe(true);
  });

  it('snaps to the nearest scale note, down on a tie unless told up', () => {
    expect(snapToScale(61, 0, 'major')).toBe(60);
    expect(snapToScale(61, 0, 'major', 'up')).toBe(62);
    expect(snapToScale(62, 0, 'major')).toBe(62);
    // A minor pentatonic: A C D E G. F# (66) is nearer G (67) than E (64).
    expect(snapToScale(66, 9, 'minorPentatonic')).toBe(67);
    // B (71): A (69) and C (72): C is nearer.
    expect(snapToScale(71, 9, 'minorPentatonic')).toBe(72);
    expect(snapToScale(127, 0, 'major')).toBe(127);
    expect(snapToScale(0, 2, 'major')).toBe(1);
  });

  it('lists the notes to play when the keys fold to the scale', () => {
    expect(scaleNotes(0, 'major', 60, 72)).toEqual([60, 62, 64, 65, 67, 69, 71, 72]);
    expect(scaleNotes(0, 'chromatic', 60, 63)).toEqual([60, 61, 62, 63]);
  });

  it('names keys and tells minor scales', () => {
    expect(scaleTitle(9, 'minor')).toBe('A minor');
    expect(scaleTitle(6, 'dorian')).toBe('F# dorian');
    expect(isMinorScale('minor')).toBe(true);
    expect(isMinorScale('dorian')).toBe(true);
    expect(isMinorScale('mixolydian')).toBe(false);
  });

  it('reads scale names', () => {
    expect(scaleIdFromName('harmonic minor')).toBe('harmonicMinor');
    expect(scaleIdFromName('Dorian')).toBe('dorian');
    expect(scaleIdFromName('minor')).toBe('minor');
    expect(scaleIdFromName('klingon')).toBeNull();
  });

  it('repairs a stored Scale lock', () => {
    expect(repairScaleLock(null)).toBeUndefined();
    expect(repairScaleLock({ scale: 'nope' })).toBeUndefined();
    expect(repairScaleLock({ root: 21, scale: 'dorian', snap: true })).toEqual({ root: 9, scale: 'dorian', snap: true, fold: false });
  });
});
