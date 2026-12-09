import { describe, expect, it } from 'vitest';
import type { Note } from '../model';
import {
  copyEvents,
  drumLabel,
  editNotes,
  enterStep,
  eventList,
  fieldText,
  formatGate,
  formatPosition,
  insertEvent,
  meterOf,
  nudgeField,
  parseNote,
  pasteEvents,
  positionParts,
  restStep,
  setField,
  stepTicks,
  tieStep,
  undoStep,
  yamahaName,
  type StepOptions,
} from './stepEdit';

const m44 = meterOf({ beatsPerBar: 4, beatUnit: 4 });
const b = { ...m44, end: m44.bar * 4 };
const note = (start: number, pitch = 60, length = 240, velocity = 100, id = `n${start}-${pitch}`): Note => ({ id, pitch, start, length, velocity });
const eighth: StepOptions = { length: 240, velocity: 95, gate: 80 };

describe('positions and names', () => {
  it('shows positions as Meas:Beat:Clock', () => {
    expect(formatPosition(0, m44)).toBe('001:1:000');
    expect(formatPosition(480 + 120, m44)).toBe('001:2:120');
    expect(formatPosition(1920 * 3 + 479, m44)).toBe('004:1:479');
    expect(formatPosition(1920 * 11, m44)).toBe('012:1:000');
  });
  it('counts beats of the meter (6/8: eighth-note beats)', () => {
    const m68 = meterOf({ beatsPerBar: 6, beatUnit: 8 });
    expect(m68).toEqual({ bar: 1440, beat: 240 });
    expect(formatPosition(1440 + 240 * 5 + 10, m68)).toBe('002:6:010');
    expect(positionParts(250, m68)).toEqual({ meas: 1, beat: 2, clock: 10 });
  });
  it('shows gate times in clocks', () => {
    expect(formatGate(384)).toBe('0384');
    expect(formatGate(7680)).toBe('7680');
  });
  it('names notes as Yamaha does (middle C is C3) and reads them back', () => {
    expect(yamahaName(60)).toBe('C3');
    expect(yamahaName(61)).toBe('C#3');
    expect(yamahaName(36)).toBe('C1');
    expect(yamahaName(0)).toBe('C-2');
    expect(yamahaName(127)).toBe('G8');
    expect(parseNote('C3')).toBe(60);
    expect(parseNote('f#2')).toBe(54);
    expect(parseNote('Bb3')).toBe(70);
    expect(parseNote('C-2')).toBe(0);
    expect(parseNote('64')).toBe(64);
    expect(parseNote('H3')).toBeNull();
    expect(parseNote('200')).toBeNull();
  });
  it('names drum keys from the kit map', () => {
    expect(drumLabel(36)).toBe('Kick');
    expect(drumLabel(38)).toBe('Snare');
    expect(drumLabel(42)).toBe('Closed hat');
    expect(fieldText(note(0, 38), 'note', m44, true)).toBe('Snare');
    expect(fieldText(note(0, 38), 'note', m44, false)).toBe('D1');
    // A key outside the drum editor's list still gets its General MIDI name.
    expect(drumLabel(81)).not.toMatch(/^Key /);
  });
  it('names every key 13-91 of a kit, with Yamaha\'s names on the recipe kits', async () => {
    const { RECIPE_KIT_LIST } = await import('../audio/kits/recipeKits.gen');
    const recipe = RECIPE_KIT_LIST[0]![0];
    for (let k = 13; k <= 91; k++) {
      expect(drumLabel(k, recipe)).not.toMatch(/^Key /);
      expect(drumLabel(k, 'kit')).not.toMatch(/^Key /);
    }
    expect(drumLabel(15, recipe)).toBe('Hi Q');
    expect(drumLabel(27, recipe)).toBe('High Q');
    expect(drumLabel(84, recipe)).toBe('Bell tree');
    expect(drumLabel(91, recipe)).toBe('Applause');
    expect(fieldText(note(0, 84), 'note', m44, true, recipe)).toBe('Bell tree');
    expect(drumLabel(84, 'kit')).toBe('Riser');
  });
});

describe('the event list', () => {
  it('sorts by position, then low to high', () => {
    const list = eventList([note(480, 64), note(0, 67), note(0, 60)]);
    expect(list.map((n) => [n.start, n.pitch])).toEqual([
      [0, 60],
      [0, 67],
      [480, 64],
    ]);
  });
  it('shows each field', () => {
    const n = note(1920 + 480 + 7, 62, 456, 87);
    expect(['meas', 'beat', 'clock', 'note', 'vel', 'gate'].map((f) => fieldText(n, f as never, m44))).toEqual(['002', '2', '007', 'D3', '087', '0456']);
  });
  it('moves fields one step at a time, within the section', () => {
    const n = note(480, 60, 240, 100);
    expect(nudgeField(n, 'meas', 1, b).start).toBe(480 + 1920);
    expect(nudgeField(n, 'beat', -1, b).start).toBe(0);
    expect(nudgeField(n, 'beat', -2, b).start).toBe(0);
    expect(nudgeField(n, 'clock', 5, b).start).toBe(485);
    expect(nudgeField(n, 'note', 12, b).pitch).toBe(72);
    expect(nudgeField(n, 'vel', 40, b).velocity).toBe(127);
    expect(nudgeField(n, 'vel', -200, b).velocity).toBe(1);
    expect(nudgeField(n, 'gate', -500, b).length).toBe(1);
    // Moved to the last measure: the length shortened to fit.
    const long = note(0, 60, 1920);
    const moved = nudgeField(long, 'meas', 10, b);
    expect(moved.start).toBe(b.end - 1);
    expect(moved.length).toBe(1);
  });
  it('sets fields to typed values', () => {
    const n = note(1920 + 480 + 7, 62, 456, 87);
    expect(setField(n, 'meas', '1', b)!.start).toBe(480 + 7);
    expect(setField(n, 'beat', '4', b)!.start).toBe(1920 + 1440 + 7);
    expect(setField(n, 'clock', '0', b)!.start).toBe(1920 + 480);
    expect(setField(n, 'note', 'E3', b)!.pitch).toBe(64);
    expect(setField(n, 'vel', '64', b)!.velocity).toBe(64);
    expect(setField(n, 'gate', '960', b)!.length).toBe(960);
    expect(setField(n, 'meas', '5', b)).toBeNull();
    expect(setField(n, 'beat', '5', b)).toBeNull();
    expect(setField(n, 'clock', '480', b)).toBeNull();
    expect(setField(n, 'vel', '0', b)).toBeNull();
    expect(setField(n, 'vel', 'loud', b)).toBeNull();
  });
  it('edits only the chosen notes', () => {
    const ns = [note(0, 60), note(240, 62)];
    const out = editNotes(ns, new Set([ns[1]!.id]), (n) => nudgeField(n, 'vel', -10, b));
    expect(out.map((n) => n.velocity)).toEqual([100, 90]);
  });
  it('inserts, copies and pastes events', () => {
    const r = insertEvent([], { pitch: 60, start: 960, length: 192, velocity: 95 }, b);
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]!.id).toBe(r.id);
    const ns = [note(480, 60), note(720, 64)];
    const clip = copyEvents(ns, new Set(ns.map((n) => n.id)));
    expect(clip.map((c) => c.start)).toEqual([0, 240]);
    const p = pasteEvents(ns, clip, 1920, b);
    expect(p.ids).toHaveLength(2);
    expect(p.notes.slice(2).map((n) => n.start)).toEqual([1920, 2160]);
    // Past the end: left out.
    expect(pasteEvents(ns, clip, b.end - 100, b).ids).toHaveLength(1);
  });
});

describe('step recording', () => {
  it('gives step lengths, dotted and triplet', () => {
    expect(stepTicks('1/4', false, false)).toBe(480);
    expect(stepTicks('1/8', true, false)).toBe(360);
    expect(stepTicks('1/8', false, true)).toBe(160);
    expect(stepTicks('1/1', false, false)).toBe(1920);
    expect(stepTicks('1/32', false, false)).toBe(60);
  });
  it('enters a note at the step position and moves on one step', () => {
    const r = enterStep([], 0, [{ pitch: 60, velocity: 40 }], eighth, b.end)!;
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]).toMatchObject({ pitch: 60, start: 0, length: 192, velocity: 95 });
    expect(r.step.to).toBe(240);
    const r2 = enterStep(r.notes, r.step.to, [{ pitch: 62, velocity: 40 }], eighth, b.end)!;
    expect(r2.notes.map((n) => n.start)).toEqual([0, 240]);
    expect(r2.step.to).toBe(480);
  });
  it('keeps the velocity played with Kbd', () => {
    const r = enterStep([], 0, [{ pitch: 60, velocity: 41 }], { ...eighth, velocity: null }, b.end)!;
    expect(r.notes[0]!.velocity).toBe(41);
  });
  it('enters a chord as one step', () => {
    const played = [60, 64, 67].map((pitch) => ({ pitch, velocity: 100 }));
    const r = enterStep([], 480, played, eighth, b.end)!;
    expect(r.notes.map((n) => n.pitch)).toEqual([60, 64, 67]);
    expect(new Set(r.notes.map((n) => n.start))).toEqual(new Set([480]));
    expect(r.step.added).toHaveLength(3);
    expect(r.step.to).toBe(720);
  });
  it('replaces the same key at the same place', () => {
    const r = enterStep([note(0, 60)], 0, [{ pitch: 60, velocity: 100 }], eighth, b.end)!;
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]!.velocity).toBe(95);
  });
  it('rests, and stops at the end of the section', () => {
    expect(restStep(0, eighth, b.end)!.to).toBe(240);
    expect(restStep(b.end, eighth, b.end)).toBeNull();
    expect(enterStep([], b.end, [{ pitch: 60, velocity: 1 }], eighth, b.end)).toBeNull();
    // The last step is cut to the end.
    const r = enterStep([], b.end - 100, [{ pitch: 60, velocity: 1 }], { ...eighth, gate: 100 }, b.end)!;
    expect(r.notes[0]!.length).toBe(100);
    expect(r.step.to).toBe(b.end);
  });
  it('ties the notes of the step before through the next step', () => {
    const r = enterStep([], 0, [{ pitch: 60, velocity: 100 }], eighth, b.end)!;
    const t = tieStep(r.notes, r.step, r.step.to, eighth, b.end)!;
    expect(t.notes[0]!.length).toBe(240 + 192);
    expect(t.step.to).toBe(480);
    // A second tie holds on further.
    const t2 = tieStep(t.notes, t.step, t.step.to, eighth, b.end)!;
    expect(t2.notes[0]!.length).toBe(480 + 192);
    // After a rest, a tie is a rest.
    const rest = restStep(t2.step.to, eighth, b.end)!;
    const t3 = tieStep(t2.notes, rest, rest.to, eighth, b.end)!;
    expect(t3.notes).toEqual(t2.notes);
    expect(t3.step.to).toBe(rest.to + 240);
  });
  it('takes steps back (Backspace)', () => {
    const r = enterStep([note(1920, 50)], 0, [{ pitch: 60, velocity: 100 }], eighth, b.end)!;
    const t = tieStep(r.notes, r.step, r.step.to, eighth, b.end)!;
    const back1 = undoStep(t.notes, t.step);
    expect(back1.pos).toBe(240);
    expect(back1.notes.find((n) => n.pitch === 60)!.length).toBe(192);
    const back2 = undoStep(back1.notes, r.step);
    expect(back2.pos).toBe(0);
    expect(back2.notes.map((n) => n.pitch)).toEqual([50]);
  });
});
