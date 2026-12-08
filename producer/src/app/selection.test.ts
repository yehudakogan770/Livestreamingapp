import { describe, expect, it } from 'vitest';
import type { Note } from '../model';
import {
  copyNotes,
  deleteNotes,
  duplicateNotes,
  humanizeChosen,
  moveNotes,
  moveRows,
  notesInBox,
  nudgeNotes,
  pasteNotes,
  quantizeChosen,
  scaleVelocities,
  setVelocity,
  transposeNotes,
} from './selection';

const n = (id: string, pitch: number, start: number, length = 120, velocity = 100): Note => ({ id, pitch, start, length, velocity });
const NOTES: Note[] = [n('a', 60, 0), n('b', 64, 240), n('c', 67, 480, 240), n('d', 72, 1500)];
const ids = (...x: string[]) => new Set(x);
const LEN = 1920;

describe('choosing notes', () => {
  it('chooses the notes a box touches', () => {
    expect(notesInBox(NOTES, 200, 600, 60, 70)).toEqual(ids('b', 'c'));
    expect(notesInBox(NOTES, 600, 200, 70, 60)).toEqual(ids('b', 'c'));
    expect(notesInBox(NOTES, 0, 10, 61, 70).size).toBe(0);
  });
});

describe('copy, cut, paste, duplicate', () => {
  it('copies chosen notes counted from the first', () => {
    const clip = copyNotes(NOTES, ids('c', 'b'))!;
    expect(clip.span).toBe(480);
    expect(clip.notes).toEqual([
      { pitch: 64, start: 0, length: 120, velocity: 100 },
      { pitch: 67, start: 240, length: 240, velocity: 100 },
    ]);
    expect(copyNotes(NOTES, ids())).toBeNull();
  });

  it('cuts (deletes) chosen notes', () => {
    expect(deleteNotes(NOTES, ids('a', 'd')).map((x) => x.id)).toEqual(['b', 'c']);
  });

  it('pastes at a tick with new ids, never past the end and never stacking', () => {
    const clip = copyNotes(NOTES, ids('a', 'b'))!;
    const r = pasteNotes(NOTES, clip, 960, LEN);
    expect(r.notes).toHaveLength(6);
    const added = r.notes.filter((x) => r.ids.has(x.id));
    expect(added.map((x) => [x.pitch, x.start])).toEqual([
      [60, 960],
      [64, 1200],
    ]);
    expect(added.every((x) => !'abcd'.includes(x.id))).toBe(true);
    // Pasted twice in the same place: still one note on each spot.
    expect(pasteNotes(r.notes, clip, 960, LEN).notes).toHaveLength(6);
    // Near the end: a note that would start past it is left out, one that would ring past it is cut.
    const late = pasteNotes([], copyNotes(NOTES, ids('b', 'c'))!, 1700, LEN);
    expect(late.notes.map((x) => [x.start, x.length])).toEqual([[1700, 120]]);
  });

  it('duplicates right after the chosen notes, in whole beats', () => {
    const r = duplicateNotes(NOTES, ids('a', 'b'), LEN, 480);
    const added = r.notes.filter((x) => r.ids.has(x.id));
    // a and b span 360 ticks: the copy starts a beat (480) later.
    expect(added.map((x) => [x.pitch, x.start])).toEqual([
      [60, 480],
      [64, 720],
    ]);
    const bar = duplicateNotes([n('x', 36, 0), n('y', 38, 1440)], ids('x', 'y'), 2 * LEN, 480);
    expect(bar.notes.filter((x) => bar.ids.has(x.id)).map((x) => x.start)).toEqual([1920, 3360]);
  });
});

describe('moving', () => {
  it('moves as a block, kept inside the part and on the keyboard', () => {
    expect(
      moveNotes(NOTES, ids('a', 'b'), 120, 2, LEN)
        .slice(0, 2)
        .map((x) => [x.pitch, x.start]),
    ).toEqual([
      [62, 120],
      [66, 360],
    ]);
    // Can't go before 0: the block stops at the edge, keeping its shape.
    expect(
      moveNotes(NOTES, ids('a', 'b'), -500, 0, LEN)
        .slice(0, 2)
        .map((x) => x.start),
    ).toEqual([0, 240]);
    expect(nudgeNotes(NOTES, ids('d'), 1000, LEN).find((x) => x.id === 'd')!.start).toBe(LEN - 1);
  });

  it('transposes by semitones and octaves, never off the keyboard', () => {
    expect(transposeNotes(NOTES, ids('a'), 1)[0]!.pitch).toBe(61);
    expect(transposeNotes(NOTES, ids('a', 'd'), -12).map((x) => x.pitch)).toEqual([48, 64, 67, 60]);
    expect(transposeNotes([n('t', 120, 0)], ids('t'), 12)[0]!.pitch).toBe(127);
    expect(transposeNotes(NOTES, ids('c'), 0)).toEqual(NOTES);
  });

  it('moves drum hits from key to key', () => {
    const rows = [36, 38, 42, 46];
    const hits = [n('k', 36, 0), n('s', 38, 480)];
    expect(moveRows(hits, ids('k'), 2, rows)[0]!.pitch).toBe(42);
    expect(moveRows(hits, ids('k', 's'), 5, rows).map((x) => x.pitch)).toEqual([42, 46]);
  });
});

describe('timing and velocity', () => {
  it('quantizes only the chosen notes', () => {
    const loose = [n('a', 60, 10), n('b', 62, 250)];
    expect(quantizeChosen(loose, ids('a'), 120).map((x) => x.start)).toEqual([0, 250]);
    expect(quantizeChosen(loose, ids('a', 'b'), 120, 0.5).map((x) => x.start)).toEqual([5, 245]);
  });

  it('humanizes only the chosen notes, the same every time for a seed', () => {
    const tight = [n('a', 60, 480), n('b', 62, 960)];
    const one = humanizeChosen(tight, ids('a'), 20, 10, LEN, 7);
    expect(one[1]).toEqual(tight[1]);
    expect(Math.abs(one[0]!.start - 480)).toBeLessThanOrEqual(20);
    expect(Math.abs(one[0]!.velocity - 100)).toBeLessThanOrEqual(10);
    expect(humanizeChosen(tight, ids('a'), 20, 10, LEN, 7)).toEqual(one);
  });

  it('sets and scales velocities, kept to 1–127', () => {
    expect(setVelocity(NOTES, ids('a'), 200)[0]!.velocity).toBe(127);
    expect(setVelocity(NOTES, ids('a'), 0)[0]!.velocity).toBe(1);
    const accents = [n('a', 60, 0, 120, 100), n('b', 60, 240, 120, 50)];
    expect(scaleVelocities(accents, accents, ids('a', 'b'), 0.5).map((x) => x.velocity)).toEqual([50, 25]);
    expect(scaleVelocities(accents, accents, ids('a', 'b'), 2).map((x) => x.velocity)).toEqual([127, 100]);
  });
});

describe('quantize to the keyboard sizes', () => {
  it('snaps chosen notes to triplets and swing', async () => {
    const { quantizeChosenTo } = await import('./selection');
    const loose = [n('a', 60, 170), n('b', 62, 300), n('c', 64, 1910)];
    expect(quantizeChosenTo(loose, ids('a', 'b'), '8t', 100, LEN).map((x) => x.start)).toEqual([160, 320, 1910]);
    expect(quantizeChosenTo(loose, ids('b'), '8sw', 100, LEN).map((x) => x.start)).toEqual([170, 320, 1910]);
    // Snapped onto the end of the part: to its start.
    expect(quantizeChosenTo(loose, ids('c'), '4', 100, LEN)[2]!.start).toBe(0);
  });
});
