import { describe, expect, it } from 'vitest';
import { PPQ } from '../model';
import { buildSheet, clefsFor, drumPlace, findGrid, headOf, keySignature, meterOf, spell, splitDuration, type Ev } from './sheet';

const Q = PPQ;
const C = { fifths: 0, minor: false };
const vals = (evs: Ev[]) => evs.map((e) => `${e.heads.length ? '' : 'r'}${e.value}${e.dots ? '.' : ''}`);

describe('key signatures and spelling', () => {
  it('finds the signature of major and minor keys', () => {
    expect(keySignature(0, false).fifths).toBe(0);
    expect(keySignature(7, false).fifths).toBe(1);
    expect(keySignature(5, false).fifths).toBe(-1);
    expect(keySignature(9, true).fifths).toBe(0); // A minor
    expect(keySignature(2, true).fifths).toBe(-1); // D minor
    expect(keySignature(6, false).fifths).toBe(6); // F# major
    expect(keySignature(3, false).fifths).toBe(-3); // Eb major
  });
  it('spells with sharps in sharp keys, flats in flat keys, and the leading tone of a minor key', () => {
    expect(spell(6, { fifths: 1, minor: false })).toEqual({ step: 3, alter: 1 }); // F#
    expect(spell(10, { fifths: -1, minor: false })).toEqual({ step: 6, alter: -1 }); // Bb
    expect(spell(1, { fifths: -1, minor: true })).toEqual({ step: 0, alter: 1 }); // C# in D minor
    expect(spell(8, C)).toEqual({ step: 4, alter: 1 }); // G# in C
    expect(spell(8, { fifths: -2, minor: false })).toEqual({ step: 5, alter: -1 }); // Ab in Bb
    expect(spell(11, { fifths: -1, minor: false })).toEqual({ step: 6, alter: 0 }); // B natural in F
  });
  it('places heads by octave and letter', () => {
    const h = headOf(60, C);
    expect([h.step, h.octave, h.diatonic]).toEqual(['C', 4, 0]);
    expect(headOf(71, C).diatonic).toBe(6);
    expect(headOf(48, C).diatonic).toBe(-7);
  });
});

describe('note values', () => {
  const m = meterOf(4, 4);
  it('writes values that show the beats', () => {
    expect(splitDuration(0, 4 * Q, m).map((p) => p.value)).toEqual(['whole']);
    expect(splitDuration(0, 3 * Q, m).map((p) => `${p.value}${p.dots ? '.' : ''}`)).toEqual(['half.']);
    expect(splitDuration(Q, 2 * Q, m).map((p) => p.value)).toEqual(['quarter', 'quarter']);
    expect(splitDuration(2 * Q, 2 * Q, m).map((p) => p.value)).toEqual(['half']);
    expect(splitDuration(Q / 2, Q, m).map((p) => p.value)).toEqual(['eighth', 'eighth']);
    expect(splitDuration(0, 1.5 * Q, m).map((p) => `${p.value}${p.dots ? '.' : ''}`)).toEqual(['quarter.']);
  });
  it('never dots rests in simple time', () => {
    expect(splitDuration(0, 3 * Q, m, true).map((p) => p.value)).toEqual(['half', 'quarter']);
  });
  it('groups compound time by the dotted quarter', () => {
    const six = meterOf(6, 8);
    expect(six.compound).toBe(true);
    expect(splitDuration(0, 1.5 * Q, six).map((p) => `${p.value}${p.dots ? '.' : ''}`)).toEqual(['quarter.']);
  });
});

describe('building a sheet', () => {
  it('ties a note across the bar line and fills rests', () => {
    const sheet = buildSheet({
      notes: [{ pitch: 64, start: 2 * Q, length: 4 * Q }],
      bars: 2,
      beatsPerBar: 4,
      beatUnit: 4,
      staff: 'treble',
      key: C,
    });
    const [b0, b1] = sheet.bars.map((b) => b.staves[0]!.voices[0]!.events);
    expect(vals(b0!)).toEqual(['rhalf', 'half']);
    expect(b0![1]!.heads[0]!.tie).toBe(true);
    expect(vals(b1!)).toEqual(['half', 'rhalf']);
    expect(b1![0]!.heads[0]!.tie).toBe(false);
  });

  it('beams eighths by the beat and shows a whole-bar rest', () => {
    const notes = [0, 1, 2, 3].map((i) => ({ pitch: 67, start: (i * Q) / 2, length: Q / 2 }));
    const sheet = buildSheet({ notes, bars: 2, beatsPerBar: 4, beatUnit: 4, staff: 'treble', key: C, grid: Q / 2 });
    const evs = sheet.bars[0]!.staves[0]!.voices[0]!.events;
    expect(evs.slice(0, 4).map((e) => e.beam)).toEqual(['begin', 'end', 'begin', 'end']);
    expect(sheet.bars[1]!.staves[0]!.voices[0]!.events[0]!.measureRest).toBe(true);
  });

  it('shows an accidental once a bar and again after the bar line', () => {
    const notes = [0, 1, 4].map((i) => ({ pitch: 66, start: i * Q, length: Q }));
    const sheet = buildSheet({ notes, bars: 2, beatsPerBar: 4, beatUnit: 4, staff: 'treble', key: C });
    const heads = sheet.bars.flatMap((b) => b.staves[0]!.voices[0]!.events.filter((e) => e.heads.length).map((e) => e.heads[0]!.accidental));
    expect(heads).toEqual(['sharp', null, 'sharp']);
  });

  it('shows a natural against the key', () => {
    const sheet = buildSheet({ notes: [{ pitch: 65, start: 0, length: Q }], bars: 1, beatsPerBar: 4, beatUnit: 4, staff: 'treble', key: { fifths: 1, minor: false } });
    expect(sheet.bars[0]!.staves[0]!.voices[0]!.events[0]!.heads[0]!.accidental).toBe('natural');
  });

  it('splits a wide part onto a grand staff at middle C', () => {
    const notes = [
      { pitch: 40, start: 0, length: Q },
      { pitch: 76, start: 0, length: Q },
      { pitch: 45, start: Q, length: Q },
      { pitch: 72, start: Q, length: Q },
    ];
    expect(clefsFor('auto', notes)).toEqual(['treble', 'bass']);
    const sheet = buildSheet({ notes, bars: 1, beatsPerBar: 4, beatUnit: 4, staff: 'auto', key: C });
    const [treble, bass] = sheet.bars[0]!.staves;
    expect(treble!.voices[0]!.events.filter((e) => e.heads.length).flatMap((e) => e.heads.map((h) => h.pitch))).toEqual([76, 72]);
    expect(bass!.voices[0]!.events.filter((e) => e.heads.length).flatMap((e) => e.heads.map((h) => h.pitch))).toEqual([40, 45]);
  });

  it('writes drums in two voices: hands up, feet down', () => {
    const notes = [
      ...[0, 1, 2, 3].map((i) => ({ pitch: 36, start: i * Q, length: 60 })),
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ pitch: 42, start: (i * Q) / 2, length: 60 })),
      { pitch: 38, start: Q, length: 60 },
    ];
    const sheet = buildSheet({ notes, bars: 1, beatsPerBar: 4, beatUnit: 4, staff: 'drums', key: C });
    const [hands, feet] = sheet.bars[0]!.staves[0]!.voices;
    expect(hands!.stem).toBe('up');
    expect(feet!.stem).toBe('down');
    expect(vals(feet!.events)).toEqual(['quarter', 'quarter', 'quarter', 'quarter']);
    expect(hands!.events.length).toBe(8);
    expect(hands!.events[2]!.heads.map((h) => h.pitch).sort()).toEqual([38, 42]);
    expect(drumPlace(42).x).toBe(true);
  });

  it('places chord symbols and marks in their bars', () => {
    const sheet = buildSheet({
      notes: [],
      bars: 2,
      beatsPerBar: 4,
      beatUnit: 4,
      staff: 'treble',
      key: C,
      chords: [
        { tick: 0, name: 'Am' },
        { tick: 4 * Q + 2 * Q, name: 'F' },
      ],
      marks: [{ bar: 1, text: 'Main B' }],
    });
    expect(sheet.bars[1]!.chords).toEqual([{ at: 2 * Q, name: 'F' }]);
    expect(sheet.bars[1]!.mark).toBe('Main B');
  });

  it('finds a reading grid', () => {
    expect(findGrid([0, 240, 480].map((s) => ({ pitch: 60, start: s, length: 100 })))).toBe(Q / 2);
    expect(findGrid([0, 120, 360].map((s) => ({ pitch: 60, start: s, length: 100 })))).toBe(Q / 4);
  });
});
