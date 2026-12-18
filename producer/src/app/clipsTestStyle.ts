// A small style for the Clips, Jam and template tests.

import type { SongPart, Style } from '../model';
import { PPQ } from '../model';

export const BAR = 4 * PPQ;

export function clipStyle(): Style {
  return {
    v: 1,
    id: 's1',
    name: 'Clips test',
    tempo: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [
      { id: 'd', part: 'rhythm1', name: 'Drums', voice: 's-pro-kit', follow: 'fixed', volume: 1, pan: 0, reverb: 0, mute: false, solo: false },
      { id: 'b', part: 'bass', name: 'Bass', voice: 's-pro-bass-finger', follow: 'bass', volume: 1, pan: 0, reverb: 0, mute: false, solo: false },
      { id: 'p', part: 'phrase1', name: 'Lead', voice: 's-lead-saw', follow: 'melody', volume: 1, pan: 0, reverb: 0, mute: false, solo: false },
    ],
    sections: {
      introA: { bars: 1, notes: { d: [{ id: 'i1', pitch: 49, start: 0, length: 120, velocity: 100 }] } },
      mainA: {
        bars: 2,
        notes: {
          d: [
            { id: 'k', pitch: 36, start: 0, length: 120, velocity: 100 },
            { id: 'k2', pitch: 36, start: BAR, length: 120, velocity: 100 },
          ],
          b: [{ id: 'b1', pitch: 36, start: 0, length: 480, velocity: 90 }],
        },
      },
      mainB: {
        bars: 1,
        notes: {
          d: [
            { id: 'kb1', pitch: 38, start: 0, length: 120, velocity: 100 },
            { id: 'kb2', pitch: 38, start: PPQ, length: 120, velocity: 100 },
            { id: 'kb3', pitch: 38, start: 2 * PPQ, length: 120, velocity: 100 },
          ],
          b: [{ id: 'bb', pitch: 43, start: 0, length: 480, velocity: 90 }],
          p: [{ id: 'pb', pitch: 72, start: 0, length: 480, velocity: 90 }],
        },
      },
      fillA: { bars: 1, notes: { d: [{ id: 'f', pitch: 40, start: 0, length: 120, velocity: 100 }] } },
      endingA: { bars: 2, notes: { d: [{ id: 'e', pitch: 49, start: 0, length: 120, velocity: 100 }] } },
    },
    keyboard: 'psr-sx720',
    notes: '',
    created: 0,
    updated: 0,
  };
}

export const block = (section: SongPart['section'], bars: number, chords: string[] = [], id = `${section}${bars}`): SongPart => ({
  id,
  section,
  bars,
  chords: [...chords, ...new Array<string>(Math.max(0, bars - chords.length)).fill('')].slice(0, bars),
});
