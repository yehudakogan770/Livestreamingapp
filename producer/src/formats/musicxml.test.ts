import { describe, expect, it } from 'vitest';
import { PPQ } from '../model';
import { buildSheet } from '../theory/sheet';
import { sheetToMusicXml } from './musicxml';

const Q = PPQ;
const parse = (xml: string) => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.querySelector('parsererror')).toBeNull();
  return doc;
};

describe('MusicXML', () => {
  it('writes notes, ties, beams, accidentals, chord symbols and marks', () => {
    const sheet = buildSheet({
      notes: [
        { pitch: 66, start: 0, length: Q / 2 },
        { pitch: 67, start: Q / 2, length: Q / 2 },
        { pitch: 69, start: 2 * Q, length: 4 * Q },
      ],
      bars: 2,
      beatsPerBar: 4,
      beatUnit: 4,
      staff: 'treble',
      key: { fifths: 0, minor: false },
      chords: [
        { tick: 0, name: 'Am7' },
        { tick: 4 * Q, name: 'F#m7b5' },
        { tick: 6 * Q, name: 'G/B' },
      ],
      marks: [{ bar: 0, text: 'Main A' }],
    });
    const doc = parse(sheetToMusicXml(sheet, { title: 'Song & more', part: 'Phrase 1', tempo: 124 }));
    expect(doc.querySelector('work-title')!.textContent).toBe('Song & more');
    expect(doc.querySelectorAll('measure').length).toBe(2);
    expect(doc.querySelector('divisions')!.textContent).toBe(String(Q));
    expect(doc.querySelector('rehearsal')!.textContent).toBe('Main A');
    expect(doc.querySelector('per-minute')!.textContent).toBe('124');
    const notes = [...doc.querySelectorAll('note')];
    const first = notes[0]!;
    expect(first.querySelector('step')!.textContent).toBe('F');
    expect(first.querySelector('alter')!.textContent).toBe('1');
    expect(first.querySelector('accidental')!.textContent).toBe('sharp');
    expect(first.querySelector('beam')!.textContent).toBe('begin');
    expect(notes.filter((n) => n.querySelector('tie[type="start"]')).length).toBe(1);
    expect(notes.filter((n) => n.querySelector('tie[type="stop"]')).length).toBe(1);
    const kinds = [...doc.querySelectorAll('harmony kind')].map((k) => k.textContent);
    expect(kinds).toEqual(['minor-seventh', 'half-diminished', 'major']);
    expect(doc.querySelector('harmony bass bass-step')!.textContent).toBe('B');
    // Each measure's durations add up to the bar.
    for (const m of doc.querySelectorAll('measure')) {
      const sum = [...m.querySelectorAll('note')].filter((n) => !n.querySelector('chord')).reduce((a, n) => a + Number(n.querySelector('duration')!.textContent), 0);
      expect(sum).toBe(4 * Q);
    }
  });

  it('writes a grand staff with a backup between the staves, and drums as unpitched x notes', () => {
    const grand = buildSheet({
      notes: [
        { pitch: 72, start: 0, length: Q },
        { pitch: 40, start: 0, length: Q },
      ],
      bars: 1,
      beatsPerBar: 4,
      beatUnit: 4,
      staff: 'grand',
      key: { fifths: -1, minor: true },
    });
    const g = parse(sheetToMusicXml(grand, { title: 'x', part: 'Piano' }));
    expect(g.querySelector('staves')!.textContent).toBe('2');
    expect(g.querySelectorAll('clef').length).toBe(2);
    expect(g.querySelector('backup duration')!.textContent).toBe(String(4 * Q));
    expect(g.querySelector('mode')!.textContent).toBe('minor');

    const drums = buildSheet({
      notes: [
        { pitch: 42, start: 0, length: 60 },
        { pitch: 36, start: 0, length: 60 },
      ],
      bars: 1,
      beatsPerBar: 4,
      beatUnit: 4,
      staff: 'drums',
      key: { fifths: 0, minor: false },
    });
    const d = parse(sheetToMusicXml(drums, { title: 'x', part: 'Drums' }));
    expect(d.querySelector('clef sign')!.textContent).toBe('percussion');
    expect(d.querySelectorAll('unpitched').length).toBe(2);
    expect(d.querySelector('notehead')!.textContent).toBe('x');
    expect([...d.querySelectorAll('stem')].map((s) => s.textContent)).toContain('down');
  });
});
