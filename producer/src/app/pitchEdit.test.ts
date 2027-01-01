import { describe, expect, it } from 'vitest';
import type { AudioClip, ClipPitchEdit } from '../model';
import {
  centsOff,
  editFromReading,
  isPitchEdited,
  joinNotes,
  moveEdge,
  notePitch,
  pitchName,
  repairPitchEdit,
  resetNotes,
  setNotes,
  shiftNotes,
  snapToScale,
  splitNote,
  straightenDrift,
} from './pitchEdit';
import { clipRender, repairAudioTracks, songTime } from './audioTracks';
import { needsRender } from './warp';

const clip = (patch: Partial<AudioClip> = {}): AudioClip => ({
  id: 'c1',
  name: 'Vocal',
  audio: 'a1',
  bar: 0,
  offset: 0,
  in: 0,
  length: 4,
  gain: 0,
  fadeIn: 0,
  fadeOut: 0,
  mute: false,
  ...patch,
});
const time = songTime({ beatsPerBar: 4, beatUnit: 4, tempo: 120 }, [{ id: 'p', section: 'mainA', bars: 8, chords: [] }]);

/** Three notes read from a clip that starts 1 s into its audio. */
const read = (): ClipPitchEdit =>
  editFromReading(
    {
      notes: [
        { start: 0.1, end: 0.5, pitch: 60.2 },
        { start: 0.5, end: 1.0, pitch: 62.4 },
        { start: 1.2, end: 1.6, pitch: 65 },
      ],
    },
    'a1',
    1,
  );
const ids = (e: ClipPitchEdit, ...k: number[]) => k.map((i) => e.notes[i]!.id);

describe('Edit pitch on an audio clip', () => {
  it('keeps the notes read, in seconds of the audio, unchanged at first', () => {
    const e = read();
    expect(e.notes.map((n) => [n.start, n.end])).toEqual([
      [1.1, 1.5],
      [1.5, 2],
      [2.2, 2.6],
    ]);
    expect(isPitchEdited(clip({ pitchEdit: e }))).toBe(false);
    expect(needsRender(clip({ pitchEdit: e }))).toBe(false);
    expect(pitchName(60)).toBe('C4');
    expect(centsOff(62.9)).toBe(-10);
    expect(centsOff(62.4)).toBe(40);
  });

  it('moves notes by semitones, or by cents with Alt', () => {
    const e = read();
    const up = shiftNotes(e, ids(e, 0), 2);
    expect(up.notes[0]!.shift).toBe(2);
    expect(notePitch(up.notes[0]!)).toBeCloseTo(62.2, 6);
    expect(up.notes[1]).toBe(e.notes[1]);
    const cents = shiftNotes(up, ids(e, 0), 0.137, false);
    expect(cents.notes[0]!.shift).toBeCloseTo(2.14, 6);
    // A whole-semitone move rounds a cents move off.
    expect(shiftNotes(cents, ids(e, 0), 1).notes[0]!.shift).toBe(3);
    expect(shiftNotes(e, ids(e, 0), 99).notes[0]!.shift).toBe(24);
  });

  it('snaps to the scale, centers, straightens and resets', () => {
    const e = read();
    // C major: 60.2 → C, 62.4 (D, 40 cents sharp) → D centered, 65 → F.
    const s = snapToScale(e, ids(e, 0, 1, 2), 0, 'major');
    expect(s.notes.map((n) => notePitch(n))).toEqual([60, 62, 65]);
    // E major: F moves to E.
    const emaj = snapToScale(e, ids(e, 2), 4, 'major');
    expect(notePitch(emaj.notes[2]!)).toBe(64);
    const st = straightenDrift(e, ids(e, 1));
    expect(st.notes[1]!.drift).toBe(0);
    const amounts = setNotes(e, ids(e, 0), { center: 3, vibrato: 2.5, drift: -1 });
    expect(amounts.notes[0]).toMatchObject({ center: 1, vibrato: 2, drift: 0 });
    expect(resetNotes(amounts, ids(e, 0)).notes[0]).toMatchObject({ shift: 0, center: 0, drift: 1, vibrato: 1 });
  });

  it('splits a note, and joins notes that follow one another', () => {
    const e = read();
    const s = splitNote(e, e.notes[0]!.id, 1.3)!;
    expect(s.notes.length).toBe(4);
    expect(s.notes[0]!.end).toBe(1.3);
    expect(s.notes[1]!.start).toBe(1.3);
    expect(s.notes[1]!.id).not.toBe(s.notes[0]!.id);
    // Too near an end: no split.
    expect(splitNote(e, e.notes[0]!.id, 1.11)).toBeNull();
    const j = joinNotes(e, ids(e, 0, 1))!;
    expect(j.notes.length).toBe(2);
    expect(j.notes[0]).toMatchObject({ start: 1.1, end: 2 });
    // Weighted by length: 0.4 s at 60.2, 0.5 s at 62.4.
    expect(j.notes[0]!.pitch).toBeCloseTo((60.2 * 0.4 + 62.4 * 0.5) / 0.9, 3);
    // Notes with another between them don't join.
    expect(joinNotes(e, ids(e, 0, 2))).toBeNull();
  });

  it('moves a note’s ends, a touching neighbor giving way', () => {
    const e = read();
    const a = moveEdge(e, e.notes[0]!.id, 'end', 1.7);
    expect(a.notes[0]!.end).toBe(1.7);
    expect(a.notes[1]!.start).toBe(1.7);
    // Never past the neighbor's own end.
    const b = moveEdge(e, e.notes[0]!.id, 'end', 5);
    expect(b.notes[1]!.end - b.notes[0]!.end).toBeGreaterThanOrEqual(0.03 - 1e-9);
    const c = moveEdge(e, e.notes[2]!.id, 'start', 2.1);
    expect(c.notes[2]!.start).toBe(2.1);
    expect(c.notes[1]!.end).toBe(2);
  });

  it('is made through the renderer only while on and changed, the edits in its key', () => {
    const base = read();
    const moved = shiftNotes(base, ids(base, 0), 2);
    const c = clip({ pitchEdit: moved });
    expect(isPitchEdited(c)).toBe(true);
    const r = clipRender(time, c)!;
    expect(r.edit?.notes.length).toBe(1);
    expect(r.edit?.formants).toBe(true);
    expect(r.key).toContain('|edit:1:');
    // Bypass: heard as recorded, the edits kept.
    expect(clipRender(time, clip({ pitchEdit: { ...moved, on: false } }))).toBeNull();
    // Another take heard: the edits wait.
    expect(clipRender(time, clip({ pitchEdit: moved, audio: 'a2' }))).toBeNull();
    // Another edit is other audio.
    const other = clipRender(time, clip({ pitchEdit: { ...moved, formants: false } }))!;
    expect(other.key).not.toBe(r.key);
  });

  it('is kept through saving and opening, and broken values are mended', () => {
    const e = read();
    const [track] = repairAudioTracks([
      {
        id: 't',
        name: 'Vox',
        clips: [
          clip({
            pitchEdit: {
              audio: 'a1',
              on: true,
              formants: false,
              notes: [
                { ...e.notes[1]!, start: 1.5, end: 2.5, shift: 40, drift: 9 },
                { ...e.notes[0]!, id: e.notes[1]!.id, center: -1 },
                { junk: true } as never,
              ],
            },
          }),
        ],
      },
    ])!;
    const p = track!.clips[0]!.pitchEdit!;
    expect(p.formants).toBe(false);
    expect(p.notes.length).toBe(2);
    // Sorted, no overlap, ids unique, amounts in range.
    expect(p.notes[0]!.end).toBeLessThanOrEqual(p.notes[1]!.start);
    expect(new Set(p.notes.map((n) => n.id)).size).toBe(2);
    expect(p.notes[1]).toMatchObject({ shift: 24, drift: 2 });
    expect(p.notes[0]!.center).toBe(0);
    expect(repairPitchEdit('x')).toBeUndefined();
    expect(repairPitchEdit({ notes: [] })).toBeUndefined();
  });
});
