import { describe, expect, it } from 'vitest';
import type { MultiPad, Style } from '../model';
import { emptyBank, hasPads, padFromLoop, padFromPart, padPitch, patchPad, repairPads, setPad, swapPads } from './multiPad';
import { readProject, writeProject } from '../formats/project';
import { allLoops } from '../library/loops/loopCatalog';

function style(): Style {
  return {
    v: 1,
    id: 's1',
    name: 'Drop',
    tempo: 128,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [
      { id: 'd', part: 'rhythm1', name: 'Drums', voice: 's-pro-kit', follow: 'fixed', volume: 1, pan: 0, reverb: 0, mute: false, solo: false },
      { id: 'c', part: 'chord1', name: 'Stabs', voice: 's-pro-grand', follow: 'chord', volume: 1, pan: 0, reverb: 0, mute: false, solo: false },
    ],
    sections: {
      mainA: {
        bars: 4,
        notes: {
          d: [
            { id: 'k1', pitch: 36, start: 0, length: 120, velocity: 120 },
            { id: 'k2', pitch: 36, start: 1920, length: 120, velocity: 120 },
            { id: 'k3', pitch: 38, start: 1920 + 480, length: 120, velocity: 100 },
          ],
          c: [
            { id: 'c1', pitch: 64, start: 1920, length: 3000, velocity: 90 },
            { id: 'c2', pitch: 67, start: 1920, length: 400, velocity: 90 },
          ],
        },
      },
    },
    keyboard: 'psr-sx720',
    notes: '',
    created: 1,
    updated: 1,
  };
}

describe('Multi Pad maker', () => {
  it('makes a pad from bars of a part (from its own start, cut at its end)', () => {
    const pad = padFromPart(style(), { section: 'mainA', track: 'c', fromBar: 1, bars: 1 })!;
    expect(pad.length).toBe(1920);
    expect(pad.notes.map((n) => [n.pitch, n.start, n.length])).toEqual([
      [64, 0, 1920],
      [67, 0, 400],
    ]);
    expect(pad).toMatchObject({ name: 'Stabs', voice: 's-pro-grand', follow: 'chord', chordMatch: true, repeat: false });
    const drums = padFromPart(style(), { section: 'mainA', track: 'd', fromBar: 1, bars: 2 })!;
    expect(drums).toMatchObject({ follow: 'fixed', chordMatch: false, repeat: true, length: 3840 });
    expect(drums.notes.map((n) => n.start)).toEqual([0, 480]);
    expect(padFromPart(style(), { section: 'mainA', track: 'c', fromBar: 3, bars: 1 })).toBeNull();
  });

  it('moves notes written over another chord to C Maj7', () => {
    const s = { ...style(), source: { root: 9, type: 'min7' as const } };
    const pad = padFromPart(s, { section: 'mainA', track: 'c', fromBar: 1, bars: 1 })!;
    // E and G over A minor 7 (the fifth and the seventh) become G and B over C Maj7.
    expect(pad.notes.map((n) => n.pitch % 12).sort((a, b) => a - b)).toEqual([7, 11]);
  });

  it('makes a pad from a loop of the library', () => {
    const loop = allLoops().find((l) => l.follow !== 'fixed')!;
    const pad = padFromLoop(loop);
    expect(pad.name).toBe(loop.name);
    expect(pad.length).toBe(loop.bars * 1920);
    expect(pad.notes.length).toBeGreaterThan(0);
    expect(pad.chordMatch).toBe(true);
  });

  it('follows the chord only with Chord Match on', () => {
    const pad: Pick<MultiPad, 'follow' | 'chordMatch'> = { follow: 'chord', chordMatch: true };
    expect(padPitch(pad, 64, { root: 9, type: 'min' })! % 12).toBe(0); // E over C Maj7 → C, the third of A minor
    expect(padPitch({ ...pad, chordMatch: false }, 64, { root: 9, type: 'min' })).toBe(64);
    expect(padPitch({ follow: 'fixed', chordMatch: true }, 36, { root: 2, type: 'maj' })).toBe(36);
  });

  it('changes, swaps and clears pads', () => {
    const pad = padFromPart(style(), { section: 'mainA', track: 'd', fromBar: 0, bars: 1 })!;
    let bank = setPad(emptyBank(), 2, pad);
    expect(hasPads(bank)).toBe(true);
    bank = patchPad(bank, 2, { chordMatch: true, name: 'Beat' });
    expect(bank.pads[2]).toMatchObject({ name: 'Beat', chordMatch: false });
    bank = swapPads(bank, 2, 0);
    expect(bank.pads[0]?.name).toBe('Beat');
    expect(bank.pads[2]).toBeNull();
    expect(hasPads(setPad(bank, 0, null))).toBe(false);
  });

  it('is saved with the style, and damaged pads are repaired', () => {
    const s = style();
    s.pads = setPad(emptyBank('Live set'), 1, padFromPart(s, { section: 'mainA', track: 'c', fromBar: 1, bars: 1 })!);
    const back = readProject(writeProject(s))!;
    expect(back.pads?.name).toBe('Live set');
    expect(back.pads?.pads[1]).toMatchObject({ name: 'Stabs', length: 1920, chordMatch: true });
    expect(back.pads?.pads[0]).toBeNull();
    const fixed = repairPads({
      name: 7,
      pads: [
        {
          notes: [
            { pitch: 300, start: -5 },
            { pitch: 60, start: 10, length: 99999 },
          ],
          length: 1000,
          follow: 'fixed',
          chordMatch: true,
          voice: 'nope',
        },
      ],
    })!;
    expect(fixed.pads[0]).toMatchObject({ name: 'Pad', length: 960, chordMatch: false, voice: 's-pro-kit' });
    expect(fixed.pads[0]!.notes).toMatchObject([{ pitch: 60, start: 10, length: 950 }]);
    expect(repairPads({ pads: [] })).toBeUndefined();
  });
});
