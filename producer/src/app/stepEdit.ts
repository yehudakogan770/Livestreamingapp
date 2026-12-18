// Step Rec / Edit, as on a Yamaha arranger keyboard's Style Creator: a part's
// notes as a list of events (position as Meas:Beat:Clock, the note in
// Yamaha's names, velocity and gate time in clocks), each field changed one
// step at a time like the keyboard's data dial, and notes entered step by
// step at a chosen length, velocity and gate time. All pure: each function
// takes a part's notes and returns new ones, so every action is one change
// and one undo step.

import type { Note } from '../model';
import { PPQ, newId } from '../model';
import { drumKeyName } from '../audio/drums';
import { kitKeyName } from '../audio/kits/keyNames';
import { paintRoll, type RollSettings } from '../theory/roll';

// ---- Positions and names -----------------------------------------------------

/** The measure and beat lengths of a style, in ticks (clocks). */
export interface Meter {
  /** Ticks in a measure. */
  bar: number;
  /** Ticks in a beat (a quarter note in 4/4, an eighth in 6/8). */
  beat: number;
}

export function meterOf(style: { beatsPerBar: number; beatUnit: number }): Meter {
  const beat = (PPQ * 4) / style.beatUnit;
  return { bar: beat * style.beatsPerBar, beat };
}

/** Measure (from 1), beat (from 1) and clock (from 0) of `tick`. */
export function positionParts(tick: number, m: Meter): { meas: number; beat: number; clock: number } {
  const t = Math.max(0, Math.round(tick));
  const inBar = t % m.bar;
  return { meas: Math.floor(t / m.bar) + 1, beat: Math.floor(inBar / m.beat) + 1, clock: inBar % m.beat };
}

const pad = (n: number, w: number) => String(n).padStart(w, '0');

/** "001:1:000": the position as the keyboard shows it (measure, beat, clock). */
export function formatPosition(tick: number, m: Meter): string {
  const p = positionParts(tick, m);
  return `${pad(p.meas, 3)}:${p.beat}:${pad(p.clock, 3)}`;
}

/** The tick of measure `meas`, beat `beat`, clock `clock`. */
export function tickOf(meas: number, beat: number, clock: number, m: Meter): number {
  return (meas - 1) * m.bar + (beat - 1) * m.beat + clock;
}

/** A gate time (length) in clocks, as the keyboard shows it: "0480". */
export function formatGate(length: number): string {
  return pad(Math.max(0, Math.round(length)), 4);
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** A note in Yamaha's names: middle C (MIDI 60) is C3. */
export function yamahaName(pitch: number): string {
  return `${NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 2}`;
}

/** A note typed in Yamaha's names ("C3", "f#2", "Bb-1") or as a MIDI number; null when it isn't one. */
export function parseNote(text: string): number | null {
  const s = text.trim();
  if (/^\d{1,3}$/.test(s)) {
    const n = Number(s);
    return n <= 127 ? n : null;
  }
  const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(s);
  if (!m) return null;
  const base = NAMES.indexOf(m[1]!.toUpperCase());
  const p = base + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) + 2) * 12;
  return p >= 0 && p <= 127 ? p : null;
}

/** What a drum key plays ("Kick", "Snare", "Hi Q"…), by the names of `kit` (Yamaha's for the recipe kits). */
export function drumLabel(pitch: number, kit?: string): string {
  return kit ? kitKeyName(kit, pitch) : drumKeyName(pitch);
}

// ---- The event list ----------------------------------------------------------------

/** The notes in the keyboard's list order: by position, then low to high. */
export function eventList(notes: readonly Note[]): Note[] {
  return [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** The fields of an event that can be changed, left to right. */
export const FIELDS = ['meas', 'beat', 'clock', 'note', 'vel', 'gate'] as const;
export type Field = (typeof FIELDS)[number];

export const FIELD_NAMES: Record<Field, string> = {
  meas: 'Measure',
  beat: 'Beat',
  clock: 'Clock',
  note: 'Note',
  vel: 'Velocity',
  gate: 'Gate time',
};

/** Where an event may be: inside the section (`end` ticks long). */
export interface Bounds extends Meter {
  end: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A field's value as shown in the list. */
export function fieldText(n: Note, f: Field, m: Meter, drums = false, kit?: string): string {
  const p = positionParts(n.start, m);
  switch (f) {
    case 'meas':
      return pad(p.meas, 3);
    case 'beat':
      return String(p.beat);
    case 'clock':
      return pad(p.clock, 3);
    case 'note':
      return drums ? drumLabel(n.pitch, kit) : yamahaName(n.pitch);
    case 'vel':
      return pad(n.velocity, 3);
    case 'gate':
      return formatGate(n.length);
  }
}

function withStart(n: Note, start: number, b: Bounds): Note {
  const s = clamp(Math.round(start), 0, b.end - 1);
  return { ...n, start: s, length: clamp(n.length, 1, b.end - s) };
}

/** One field moved `delta` steps (the data dial, ▲ ▼, the mouse wheel). */
export function nudgeField(n: Note, f: Field, delta: number, b: Bounds): Note {
  switch (f) {
    case 'meas':
      return withStart(n, n.start + delta * b.bar, b);
    case 'beat':
      return withStart(n, n.start + delta * b.beat, b);
    case 'clock':
      return withStart(n, n.start + delta, b);
    case 'note':
      return { ...n, pitch: clamp(n.pitch + delta, 0, 127) };
    case 'vel':
      return { ...n, velocity: clamp(n.velocity + delta, 1, 127) };
    case 'gate':
      return { ...n, length: clamp(n.length + delta, 1, b.end - n.start) };
  }
}

/** One field set to what was typed; null when it can't be that. */
export function setField(n: Note, f: Field, text: string, b: Bounds): Note | null {
  if (f === 'note') {
    const p = parseNote(text);
    return p === null ? null : { ...n, pitch: p };
  }
  if (!/^\d+$/.test(text.trim())) return null;
  const v = Number(text.trim());
  const p = positionParts(n.start, b);
  const beats = b.bar / b.beat;
  switch (f) {
    case 'meas': {
      if (v < 1 || (v - 1) * b.bar >= b.end) return null;
      return withStart(n, tickOf(v, p.beat, p.clock, b), b);
    }
    case 'beat':
      if (v < 1 || v > beats) return null;
      return withStart(n, tickOf(p.meas, v, p.clock, b), b);
    case 'clock':
      if (v >= b.beat) return null;
      return withStart(n, tickOf(p.meas, p.beat, v, b), b);
    case 'vel':
      if (v < 1 || v > 127) return null;
      return { ...n, velocity: v };
    case 'gate':
      if (v < 1) return null;
      return { ...n, length: Math.min(v, b.end - n.start) };
  }
}

/** Notes `ids` with `fn` applied to each (one change for all of them). */
export function editNotes(notes: readonly Note[], ids: ReadonlySet<string>, fn: (n: Note) => Note | null): Note[] {
  return notes.map((n) => (ids.has(n.id) ? (fn(n) ?? n) : n));
}

/** A new note at `start`; returns the notes and its id. */
export function insertEvent(notes: readonly Note[], note: Omit<Note, 'id'>, b: Bounds): { notes: Note[]; id: string } {
  const id = newId('n');
  const start = clamp(Math.round(note.start), 0, b.end - 1);
  return { notes: [...notes, { ...note, id, start, length: clamp(note.length, 1, b.end - start) }], id };
}

/** Notes copied to paste somewhere else: starts counted from the first of them. */
export type EventClip = Omit<Note, 'id'>[];

export function copyEvents(notes: readonly Note[], ids: ReadonlySet<string>): EventClip {
  const sel = eventList(notes.filter((n) => ids.has(n.id)));
  const first = sel[0]?.start ?? 0;
  return sel.map(({ id: _id, ...n }) => ({ ...n, start: n.start - first }));
}

/** The clip pasted at `at` (notes falling past the end are left out). */
export function pasteEvents(notes: readonly Note[], clip: EventClip, at: number, b: Bounds): { notes: Note[]; ids: string[] } {
  const ids: string[] = [];
  const added: Note[] = [];
  for (const c of clip) {
    const start = at + c.start;
    if (start < 0 || start >= b.end) continue;
    const id = newId('n');
    ids.push(id);
    added.push({ ...c, id, start, length: Math.min(c.length, b.end - start) });
  }
  return { notes: [...notes, ...added], ids };
}

// ---- Step recording --------------------------------------------------------------

/** Step lengths, as the keyboard offers them (ticks of the plain note). */
export const STEP_LENGTHS = [
  { id: '1/1', ticks: PPQ * 4 },
  { id: '1/2', ticks: PPQ * 2 },
  { id: '1/4', ticks: PPQ },
  { id: '1/8', ticks: PPQ / 2 },
  { id: '1/16', ticks: PPQ / 4 },
  { id: '1/32', ticks: PPQ / 8 },
] as const;
export type StepLength = (typeof STEP_LENGTHS)[number]['id'];

/** The length of a step: dotted adds half, a triplet is two thirds. */
export function stepTicks(base: StepLength, dotted: boolean, triplet: boolean): number {
  let t: number = STEP_LENGTHS.find((s) => s.id === base)!.ticks;
  if (dotted) t *= 1.5;
  if (triplet) t = (t * 2) / 3;
  return Math.round(t);
}

/** The keyboard's step-record velocities (null: as the key is played). */
export const VELOCITIES: { id: string; value: number | null }[] = [
  { id: 'Kbd', value: null },
  { id: 'fff', value: 127 },
  { id: 'ff', value: 111 },
  { id: 'f', value: 95 },
  { id: 'mf', value: 79 },
  { id: 'mp', value: 63 },
  { id: 'p', value: 47 },
  { id: 'pp', value: 31 },
  { id: 'ppp', value: 15 },
];

/** The keyboard's gate times: how much of the step the note sounds. */
export const GATES: { id: string; percent: number }[] = [
  { id: 'Normal', percent: 80 },
  { id: 'Tenuto', percent: 99 },
  { id: 'Slur', percent: 100 },
  { id: 'Staccato', percent: 40 },
  { id: 'Staccatissimo', percent: 20 },
];

export interface StepOptions {
  /** The step, in ticks. */
  length: number;
  /** 1–127, or null to keep the velocity played. */
  velocity: number | null;
  /** Percent of the step the note sounds. */
  gate: number;
}

/** One step, kept so Backspace can take it back. */
export interface Step {
  /** Where it began and where the next one goes. */
  from: number;
  to: number;
  /** Notes it made. */
  added: string[];
  /** Notes it lengthened (a tie), with the length they had. */
  tied: { id: string; length: number }[];
  /** The notes sounding in this step (what a tie after it holds on). */
  ids: string[];
}

const gateOf = (o: StepOptions, room: number) => clamp(Math.round((o.length * o.gate) / 100), 1, room);

/**
 * Notes `played` (one, or a chord) entered at `pos`; the next step goes one
 * step later. Null at the end of the section (no room left).
 */
export function enterStep(
  notes: readonly Note[],
  pos: number,
  played: readonly { pitch: number; velocity: number }[],
  o: StepOptions,
  end: number,
): { notes: Note[]; step: Step } | null {
  if (pos >= end || played.length === 0) return null;
  const length = gateOf(o, end - pos);
  const pitches = new Set(played.map((p) => p.pitch));
  // The same key at the same place is played again: the new one replaces it.
  const kept = notes.filter((n) => !(n.start === pos && pitches.has(n.pitch)));
  const added: Note[] = [];
  for (const p of played) {
    if (added.some((a) => a.pitch === p.pitch)) continue;
    added.push({ id: newId('n'), pitch: p.pitch, start: pos, length, velocity: clamp(o.velocity ?? p.velocity, 1, 127) });
  }
  const ids = added.map((n) => n.id);
  return { notes: [...kept, ...added], step: { from: pos, to: Math.min(end, pos + o.length), added: ids, tied: [], ids } };
}

/**
 * Drums played with a roll on: each key played rolls through the whole
 * step (its hits at the roll's rate, with its velocity ramp), replacing
 * that key's hits there. The next step goes one step later.
 */
export function rollStep(
  notes: readonly Note[],
  pos: number,
  played: readonly { pitch: number }[],
  o: Pick<StepOptions, 'length'>,
  end: number,
  roll: RollSettings,
): { notes: Note[]; step: Step } | null {
  if (pos >= end || played.length === 0) return null;
  const to = Math.min(end, pos + o.length);
  let out: Note[] = [...notes];
  const added: string[] = [];
  for (const pitch of new Set(played.map((p) => p.pitch))) {
    const r = paintRoll(out, pitch, pos, to, roll, end);
    out = r.notes;
    added.push(...r.ids);
  }
  return { notes: out, step: { from: pos, to, added, tied: [], ids: [] } };
}

/** A rest: nothing entered, the next step goes one step later. */
export function restStep(pos: number, o: StepOptions, end: number): Step | null {
  if (pos >= end) return null;
  return { from: pos, to: Math.min(end, pos + o.length), added: [], tied: [], ids: [] };
}

/**
 * A tie: the notes of the step before (`prev`) hold on through this step.
 * After a rest (nothing sounding) it is a rest.
 */
export function tieStep(notes: readonly Note[], prev: Step | undefined, pos: number, o: StepOptions, end: number): { notes: Note[]; step: Step } | null {
  if (pos >= end) return null;
  const ids = new Set(prev?.ids ?? []);
  const holding = notes.filter((n) => ids.has(n.id) && n.start < pos);
  const to = Math.min(end, pos + o.length);
  const tied = holding.map((n) => ({ id: n.id, length: n.length }));
  const until = pos + gateOf(o, end - pos);
  const out = notes.map((n) => (ids.has(n.id) && n.start < pos ? { ...n, length: until - n.start } : n));
  return { notes: out, step: { from: pos, to, added: [], tied, ids: holding.map((n) => n.id) } };
}

/** Step `s` taken back (Backspace): its notes gone, tied notes their old length, the position where it began. */
export function undoStep(notes: readonly Note[], s: Step): { notes: Note[]; pos: number } {
  const added = new Set(s.added);
  const tied = new Map(s.tied.map((t) => [t.id, t.length]));
  const out = notes.filter((n) => !added.has(n.id)).map((n) => (tied.has(n.id) ? { ...n, length: tied.get(n.id)! } : n));
  return { notes: out, pos: s.from };
}
