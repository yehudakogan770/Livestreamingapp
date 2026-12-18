// Changing a section's length. Making it longer repeats what is already
// there: a one-bar beat stretched to 2, 4 or 8 bars plays the same bar in
// every new bar (a 3-bar beat stretched to 8 bars repeats bars 1–3 and then
// bars 1–2), so nothing has to be built again. Making it shorter drops the
// notes that start after the new end (undo brings them back).

import type { Note, Section } from '../model';
import { newId } from '../model';
import { resizeAutomation } from './automation';

/** The notes of one track for a section going from `from` to `to` bars, `bar` ticks each. */
export function resizeNotes(notes: Note[], from: number, to: number, bar: number): Note[] {
  const oldEnd = from * bar;
  const newEnd = to * bar;
  const kept = notes.filter((n) => n.start < Math.min(oldEnd, newEnd));
  if (to <= from || from < 1) return kept;
  const out = [...kept];
  for (let offset = oldEnd; offset < newEnd; offset += oldEnd) {
    for (const n of kept) {
      const start = n.start + offset;
      if (start >= newEnd) continue;
      out.push({ ...n, id: newId(), start, length: Math.min(n.length, newEnd - start) });
    }
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** `sec` at `bars` bars long, its notes repeated to fill new bars. */
export function resizeSection(sec: Section, bars: number, bar: number): Section {
  if (bars === sec.bars) return sec;
  const notes: Record<string, Note[]> = {};
  for (const [track, ns] of Object.entries(sec.notes)) notes[track] = resizeNotes(ns, sec.bars, bars, bar);
  const automation = resizeAutomation(sec.automation, sec.bars, bars, bar);
  const { automation: _old, ...rest } = sec;
  return automation ? { ...rest, bars, notes, automation } : { ...rest, bars, notes };
}
