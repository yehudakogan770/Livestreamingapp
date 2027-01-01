import { describe, expect, it } from 'vitest';
import type { Note, Style, Track } from '../model';
import { PPQ } from '../model';
import { orderNotes, repairStepOrder, stepPlan, withStepOrder, type StepOrder } from './stepOrder';
import { songNotes } from './song';
import { keyboardFileNotes, sectionNotes } from './files';
import { readSty, styleToSty } from '../formats/sty';
import { layoutSections, trackNoteEvents, type SoundLookup } from '../formats/midi';
import { repairStyle } from '../formats/project';

const BAR = 4 * PPQ;
const STEP = PPQ / 4;

/** One 16th on every step of `bars` bars, pitch 60 + step (so each step can be told apart). */
function steps(bars: number): Note[] {
  const out: Note[] = [];
  for (let b = 0; b < bars; b++)
    for (let k = 0; k < 16; k++) out.push({ id: `n${b}-${k}`, pitch: 60 + k, start: b * BAR + k * STEP + 10, length: 60, velocity: 100 });
  return out;
}
/** The pitches in play order, bar by bar. */
const heard = (notes: readonly Pick<Note, 'pitch' | 'start'>[]) => [...notes].sort((a, b) => a.start - b.start).map((n) => n.pitch - 60);
const order = (mode: StepOrder['mode'], seed = 7): StepOrder => ({ mode, rate: STEP, seed });

describe('step order plans', () => {
  it('plays forward, or each bar reversed', () => {
    expect(stepPlan('forward', 4, 0, 1)).toEqual([0, 1, 2, 3]);
    expect(stepPlan('reverse', 4, 3, 1)).toEqual([3, 2, 1, 0]);
  });

  it('ping-pongs across bars without repeating the ends', () => {
    expect([...stepPlan('pingpong', 4, 0, 1), ...stepPlan('pingpong', 4, 1, 1), ...stepPlan('pingpong', 4, 2, 1)]).toEqual([
      0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1,
    ]);
  });

  it('shuffles every step once', () => {
    const plan = stepPlan('shuffle', 16, 0, 5);
    expect([...plan].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(plan).not.toEqual(Array.from({ length: 16 }, (_, i) => i));
  });

  it('wanders a step at a time from the first', () => {
    const plan = stepPlan('wander', 16, 2, 9);
    expect(plan[0]).toBe(0);
    for (let k = 1; k < 16; k++) expect([1, 15]).toContain((plan[k]! - plan[k - 1]! + 16) % 16);
  });

  it('is the same for the same seed and bar, and differs for others', () => {
    for (const mode of ['shuffle', 'wander', 'random'] as const) {
      expect(stepPlan(mode, 16, 3, 42)).toEqual(stepPlan(mode, 16, 3, 42));
      const others = [stepPlan(mode, 16, 4, 42), stepPlan(mode, 16, 3, 43)];
      expect(others.some((o) => JSON.stringify(o) !== JSON.stringify(stepPlan(mode, 16, 3, 42)))).toBe(true);
    }
  });
});

describe('orderNotes', () => {
  it('moves each step’s notes, keeping their place in the step', () => {
    const out = orderNotes(steps(2), order('reverse'), BAR);
    expect(heard(out)).toEqual([...Array.from({ length: 16 }, (_, i) => 15 - i), ...Array.from({ length: 16 }, (_, i) => 15 - i)]);
    expect(out.every((n) => (n.start - 10) % STEP === 0)).toBe(true);
  });

  it('leaves forward alone', () => {
    const notes = steps(1);
    expect(orderNotes(notes, order('forward'), BAR)).toBe(notes);
    expect(orderNotes(notes, undefined, BAR)).toBe(notes);
  });

  it('gives repeated steps ids of their own (Random)', () => {
    const out = orderNotes(steps(2), order('random', 3), BAR);
    expect(out).toHaveLength(32);
    expect(new Set(out.map((n) => n.id)).size).toBe(32);
  });

  it('is reproducible: the same notes every time', () => {
    const a = orderNotes(steps(4), order('shuffle', 11), BAR).map((n) => [n.pitch, n.start]);
    const b = orderNotes(steps(4), order('shuffle', 11), BAR).map((n) => [n.pitch, n.start]);
    expect(a).toEqual(b);
  });

  it('reads back only valid orders from a file', () => {
    expect(repairStepOrder({ mode: 'shuffle', rate: STEP, seed: 12.4 })).toEqual({ mode: 'shuffle', rate: STEP, seed: 12 });
    expect(repairStepOrder({ mode: 'forward', rate: STEP, seed: 1 })).toBeUndefined();
    expect(repairStepOrder({ mode: 'sideways' })).toBeUndefined();
    expect(repairStepOrder({ mode: 'reverse', rate: 7 })).toEqual({ mode: 'reverse', rate: STEP, seed: 1 });
  });
});

function testStyle(o: StepOrder | undefined): Style {
  const track: Track = {
    id: 'dr',
    part: 'rhythm1',
    name: 'Drums',
    voice: 'kit',
    follow: 'fixed',
    volume: 0.8,
    pan: 0,
    reverb: 0,
    mute: false,
    solo: false,
    ...(o ? { order: o } : {}),
  };
  return {
    v: 1,
    id: 's',
    name: 'Order',
    tempo: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [track],
    sections: { mainA: { bars: 2, notes: { dr: steps(2) } } },
    keyboard: 'psr-sx720',
    notes: '',
    created: 0,
    updated: 0,
  };
}
const lookup: SoundLookup = () => ({ program: 0, msb: 127, lsb: 0 });

describe('what plays is what is written to files', () => {
  const o = order('shuffle', 21);
  const style = testStyle(o);
  const want = heard(orderNotes(steps(2), o, BAR));

  it('bakes the order into the style, once', () => {
    const baked = withStepOrder(style);
    expect(heard(baked.sections.mainA!.notes.dr!)).toEqual(want);
    expect(withStepOrder(style)).toBe(baked);
    expect(style.sections.mainA!.notes.dr![0]!.pitch).toBe(60);
    const plain = testStyle(undefined);
    expect(withStepOrder(plain)).toBe(plain);
  });

  it('plays the order in the song and in sound files', () => {
    const song = songNotes(style, [{ id: 'p', section: 'mainA', bars: 4, chords: [] }]);
    expect(heard(song.filter((n) => n.start < 2 * BAR))).toEqual(want);
    // The section loops: the second pass plays the same way.
    expect(heard(song.filter((n) => n.start >= 2 * BAR))).toEqual(want);
    expect(heard(sectionNotes(style, ['mainA']).notes)).toEqual(want);
  });

  it('writes the notes as they play into MIDI and .sty files', () => {
    const spans = layoutSections(style, ['mainA']);
    const ons = trackNoteEvents(style, style.tracks[0]!, spans, 9, 1).filter((e) => e.type === 'noteOn');
    expect(ons.sort((a, b) => a.tick - b.tick).map((e) => (e as { note: number }).note - 60)).toEqual(want);
    const back = readSty(styleToSty(style, lookup)).style;
    const part = back.tracks.find((t) => t.part === 'rhythm1')!;
    expect(heard(back.sections.mainA!.notes[part.id]!)).toEqual(want);
  });

  it('says what a keyboard file gets', () => {
    expect(keyboardFileNotes(style)).toEqual(['Drums: the step order is written as the notes play (the keyboard plays them as a fixed pattern).']);
    expect(keyboardFileNotes(testStyle(undefined))).toEqual([]);
  });

  it('keeps the order in the project file', () => {
    const back = repairStyle(JSON.parse(JSON.stringify(style)));
    expect(back?.tracks[0]?.order).toEqual(o);
  });
});
