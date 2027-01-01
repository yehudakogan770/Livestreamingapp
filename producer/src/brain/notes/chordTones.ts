// The notes of each chord kind the chord model reads, in semitones above
// the root (kept apart from the model, so writing chords needs no weights).

import type { ChordKind } from '../sounds/chords';

export const CHORD_TONES: Record<ChordKind, number[]> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dim: [0, 3, 6],
  sus4: [0, 5, 7],
  m7b5: [0, 3, 6, 10],
};
