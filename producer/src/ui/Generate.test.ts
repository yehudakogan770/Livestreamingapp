import { describe, expect, it } from 'vitest';
import { defaultBeat } from './Generate';
import { GENRES } from '../app/starter';
import { styleFromGenre } from '../app/starter';

describe('the beat Make parts for me starts on', () => {
  it("is the style's own kind of music", () => {
    for (const g of GENRES) expect(defaultBeat(styleFromGenre(g.id))).toBe(g.id);
  });
  it('else the nearest tempo in the same time signature', () => {
    expect(defaultBeat({ name: 'My song', tempo: 140, beatsPerBar: 3, beatUnit: 4 })).toBe('waltz');
    expect(defaultBeat({ name: 'Slow one', tempo: 72, beatsPerBar: 6, beatUnit: 8 })).toBe('six-eight');
    expect(defaultBeat({ name: 'Untitled', tempo: 112, beatsPerBar: 4, beatUnit: 4 })).toBe('pop');
  });
  it('never House for a 3/4 style just because it is first', () => {
    expect(defaultBeat({ name: 'House (four on the floor)', tempo: 150, beatsPerBar: 3, beatUnit: 4 })).toBe('waltz');
  });
});
