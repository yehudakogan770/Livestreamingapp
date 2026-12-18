// The Multi Pad maker: a style's bank of four pads, as on a Yamaha arranger
// keyboard. A pad is made from a part of a section (any bars of it), from a
// loop of the Loops & FX library, or read from a keyboard's own .pad bank;
// it plays once or over and over (Repeat), and with Chord Match on its notes
// follow the left hand's chord. Pads are written over C Maj7 (as Yamaha's
// and Lumora's loops are). Pure functions of the bank, so undo takes each
// change back in one step and the tests can check them.

import { PAD_COUNT, PPQ, barTicks, newId, type Chord, type Follow, type MultiPad, type MultiPadBank, type Note, type SectionId, type Style } from '../model';
import { fitExact } from '../theory/follow';
import { SOURCE_CHORD } from '../theory/transpose';
import { migrateVoice, soundDef } from '../audio/bank';
import type { Loop } from '../library/loops/loopCatalog';

/** The longest pad (bars of 4/4). */
export const MAX_PAD_BARS = 16;
const MAX_PAD_TICKS = MAX_PAD_BARS * PPQ * 4;
/** Notes in one pad, at most. */
const MAX_PAD_NOTES = 2000;

/** A bank with four empty pads. */
export function emptyBank(name = 'My pads'): MultiPadBank {
  return { name, pads: Array.from({ length: PAD_COUNT }, () => null) };
}

/** The style's bank (an empty one for a style that has none). */
export function padsOf(style: Pick<Style, 'pads'>): MultiPadBank {
  return style.pads ?? emptyBank();
}

/** True when the bank has a pad with notes. */
export function hasPads(bank: MultiPadBank | undefined): boolean {
  return !!bank?.pads.some((p) => p && p.notes.length > 0);
}

/** `bank` with pad `index` set (null: emptied). */
export function setPad(bank: MultiPadBank, index: number, pad: MultiPad | null): MultiPadBank {
  if (index < 0 || index >= PAD_COUNT) return bank;
  const pads = Array.from({ length: PAD_COUNT }, (_, i) => bank.pads[i] ?? null);
  pads[index] = pad;
  return { ...bank, pads };
}

/** `bank` with pad `index` changed (its name, Repeat, Chord Match, volume, sound). */
export function patchPad(bank: MultiPadBank, index: number, patch: Partial<MultiPad>): MultiPadBank {
  const pad = bank.pads[index];
  if (!pad) return bank;
  const next = { ...pad, ...patch };
  // A drum pad never follows the chord.
  if (next.follow === 'fixed') next.chordMatch = false;
  return setPad(bank, index, next);
}

/** Pads `a` and `b` swapped. */
export function swapPads(bank: MultiPadBank, a: number, b: number): MultiPadBank {
  if (a === b || a < 0 || b < 0 || a >= PAD_COUNT || b >= PAD_COUNT) return bank;
  const pads = Array.from({ length: PAD_COUNT }, (_, i) => bank.pads[i] ?? null);
  [pads[a], pads[b]] = [pads[b]!, pads[a]!];
  return { ...bank, pads };
}

/** Notes cut to `length` ticks (a note running past the end is shortened), sorted. */
function cutTo(notes: readonly Note[], length: number): Note[] {
  return notes
    .filter((n) => n.start >= 0 && n.start < length)
    .slice(0, MAX_PAD_NOTES)
    .map((n) => ({ ...n, id: newId('n'), length: Math.max(1, Math.min(n.length, length - n.start)) }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** Notes written over `from` moved to C Maj7, the way a part that follows the chord moves them. */
function toSource(notes: readonly Note[], from: Chord, follow: Follow): Note[] {
  if (follow === 'fixed' || (from.root === SOURCE_CHORD.root && from.type === SOURCE_CHORD.type)) return notes.map((n) => ({ ...n }));
  const out: Note[] = [];
  for (const n of notes) {
    const pitch = fitExact(n.pitch, from, SOURCE_CHORD, follow);
    if (pitch !== null) out.push({ ...n, pitch });
  }
  return out;
}

export interface FromPartOptions {
  section: SectionId;
  track: string;
  /** The first bar (0-based) and how many bars. */
  fromBar: number;
  bars: number;
}

/** A pad from bars of a part of a section (null when there are no notes there). */
export function padFromPart(style: Style, o: FromPartOptions): MultiPad | null {
  const sec = style.sections[o.section];
  const track = style.tracks.find((t) => t.id === o.track);
  if (!sec || !track) return null;
  const bar = barTicks(style);
  const from = Math.max(0, Math.min(sec.bars - 1, Math.floor(o.fromBar)));
  const bars = Math.max(1, Math.min(sec.bars - from, Math.floor(o.bars), Math.floor(MAX_PAD_TICKS / bar)));
  const start = from * bar;
  const length = bars * bar;
  const picked = (sec.notes[track.id] ?? []).filter((n) => n.start >= start && n.start < start + length).map((n) => ({ ...n, start: n.start - start }));
  const notes = cutTo(toSource(picked, style.source, track.follow), length);
  if (!notes.length) return null;
  const drums = track.follow === 'fixed';
  return {
    name: track.name,
    notes,
    length,
    voice: track.voice,
    follow: track.follow,
    repeat: drums,
    chordMatch: !drums,
    volume: 0.8,
  };
}

/** A pad from a loop of the library (written over C Maj7 already). */
export function padFromLoop(loop: Loop): MultiPad {
  const length = Math.min(MAX_PAD_TICKS, loop.bars * PPQ * 4);
  const notes = cutTo(
    loop.notes.map((n) => ({ id: '', ...n })),
    length,
  );
  const drums = loop.follow === 'fixed';
  return {
    name: loop.name,
    notes,
    length,
    voice: loop.sound,
    follow: loop.follow,
    repeat: true,
    chordMatch: !drums,
    volume: 0.8,
  };
}

/** The pitch a pad's note sounds at over `chord` (null: left out, as a part leaves a note that fits nowhere). */
export function padPitch(pad: Pick<MultiPad, 'follow' | 'chordMatch'>, pitch: number, chord: Chord): number | null {
  if (!pad.chordMatch || pad.follow === 'fixed') return pitch;
  return fitExact(pitch, SOURCE_CHORD, chord, pad.follow);
}

/** "1 bar", "2 beats". */
export function padLengthText(pad: Pick<MultiPad, 'length'>, beatsPerBar = 4): string {
  const beats = Math.round(pad.length / PPQ);
  if (beats % beatsPerBar === 0) {
    const bars = beats / beatsPerBar;
    return `${bars} bar${bars === 1 ? '' : 's'}`;
  }
  return `${beats} beat${beats === 1 ? '' : 's'}`;
}

// ---- Saved with the style (formats/project.ts) ------------------------------------

const num = (x: unknown, d: number, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d);
const FOLLOWS: readonly Follow[] = ['fixed', 'bass', 'chord', 'melody'];

function repairPad(x: unknown): MultiPad | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const length = Math.round(num(o.length, PPQ * 4, PPQ, MAX_PAD_TICKS) / PPQ) * PPQ;
  const notes: Note[] = [];
  for (const n of Array.isArray(o.notes) ? o.notes.slice(0, MAX_PAD_NOTES) : []) {
    if (!n || typeof n !== 'object') continue;
    const e = n as Record<string, unknown>;
    if (typeof e.pitch !== 'number' || typeof e.start !== 'number' || !Number.isFinite(e.pitch) || !Number.isFinite(e.start)) continue;
    const start = Math.round(e.start);
    if (start < 0 || start >= length) continue;
    notes.push({
      id: typeof e.id === 'string' && e.id ? e.id.slice(0, 40) : newId('n'),
      pitch: Math.round(num(e.pitch, 60, 0, 127)),
      start,
      length: Math.max(1, Math.min(length - start, Math.round(num(e.length, PPQ / 2, 1, length)))),
      velocity: Math.round(num(e.velocity, 100, 1, 127)),
    });
  }
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const follow = FOLLOWS.includes(o.follow as Follow) ? (o.follow as Follow) : 'melody';
  const raw = typeof o.voice === 'string' ? migrateVoice(o.voice.trim().slice(0, 100)) : '';
  const voice = raw && soundDef(raw) ? raw : follow === 'fixed' ? 's-pro-kit' : 's-pro-grand';
  return {
    name: (typeof o.name === 'string' ? o.name : '').trim().slice(0, 40) || 'Pad',
    notes,
    length,
    voice,
    follow,
    repeat: o.repeat === true,
    chordMatch: follow !== 'fixed' && o.chordMatch === true,
    volume: num(o.volume, 0.8, 0, 1),
  };
}

/** A style's bank as saved (undefined when it has none or nothing in it can be used). */
export function repairPads(x: unknown): MultiPadBank | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  const list = Array.isArray(o.pads) ? o.pads : [];
  const pads = Array.from({ length: PAD_COUNT }, (_, i) => repairPad(list[i]));
  const name = (typeof o.name === 'string' ? o.name : '').trim().slice(0, 40) || 'My pads';
  if (pads.every((p) => !p)) return undefined;
  return { name, pads };
}
