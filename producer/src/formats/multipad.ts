// Yamaha Multi Pad banks (.pad): four short phrases a pad plays, each with
// Chord Match and Repeat on or off.
//
// WHAT IS KNOWN ABOUT THE FORMAT
//
// The one public description (Jørgen Sørensen's "Multi Pad Format" notes,
// cross-checked with Heiko Plate's, both written for Tyros-era keyboards)
// says a bank is a Standard MIDI File of format 1 with five tracks:
//
//   track 0   text events (meta 01) at tick 0:
//               "CMxxxx"  Chord Match of pads 1–4, one digit each (1 = on)
//               "RPxxxx"  Repeat of pads 1–4 (1 = on)
//               "N<n><name>" each pad's name (fixed width, padded with spaces)
//               "I<n>…"   each pad's picture
//   tracks 1–4  pad 1–4, written over C (Chord Match moves them from there)
//
// at 1920 ticks a quarter note on Tyros (96 on older PSRs), and older models
// put a block of 128 bytes of their own in front of the MIDI file.
//
// WHAT LUMORA DOES WITH IT
//
// Reading follows that description and is forgiving: the text events may sit
// in any track (the pads are the other tracks, in order), a block before
// "MThd" is skipped, any timing is read. A file without "CM" and "RP" texts
// is not read as a pad bank.
//
// Writing is never a guess. Nothing has confirmed what a PSR-SX720, SX920 or
// Genos saves, so Lumora writes a bank only in a layout it has read from a
// bank saved on the player's own keyboard (`PadLayout`): the same timing,
// track count and order, the same texts in the same order and widths, the
// same channel for each pad, and bank and program changes only when that
// file had them. A bank with anything Lumora can't write back exactly (a
// block before the MIDI file, chunks after it, System Exclusive messages or
// controllers other than bank, volume, pan and effect sends in the pad
// tracks, a track count other than five) is read but not learned from.

import { PPQ, PAD_COUNT, newId, type Follow, type MultiPad, type MultiPadBank, type Note } from '../model';
import { META, MidiFormatError, decodeText, encodeText, readId, readMidi, writeMidi, type MidiEvent, type SoundLookup, type SoundMatch } from './midi';

/** One event of the bank's text track, by what it is. */
export type PadText =
  | { kind: 'cm'; tick: number }
  | { kind: 'rp'; tick: number }
  /** Pad `pad`'s name (0-based), written as "N" + `digit` + the name padded to `width` characters. */
  | { kind: 'name'; tick: number; pad: number; digit: string; width: number }
  /** Anything else (track name, tempo, pictures…): written back as it was. */
  | { kind: 'keep'; tick: number; meta: number; data: number[] };

/** How a keyboard lays out its Multi Pad banks, read from one of its own files. */
export interface PadLayout {
  ppq: number;
  /** Tracks in the file. */
  tracks: number;
  /** The track holding the bank's texts. */
  textTrack: number;
  texts: PadText[];
  /** The tick the text track ends at. */
  textEnd: number;
  /** Pads 1–4: the track each is in, and its MIDI channel (0–15). */
  padTracks: number[];
  channels: number[];
  /** The pad tracks start with bank select and program change (the pad's voice). */
  voiceEvents: boolean;
  /** Controllers (number → value) the pad tracks set at their start, as in the file. */
  setup: { controller: number; value: number }[][];
}

export interface ReadPadBank {
  bank: MultiPadBank;
  /** Its layout, when Lumora can write banks the same way; else why not. */
  layout: PadLayout | null;
  notLearned?: string;
}

export class PadFormatError extends Error {
  override name = 'PadFormatError';
}

const FLAGS = /^(CM|RP)([01]{4})$/;
/** Controllers a pad track may set that are written back as they were. */
const SETUP_CONTROLLERS = new Set([0, 32, 7, 10, 11, 91, 93, 94]);

function textOf(e: MidiEvent): string | null {
  return e.type === 'meta' && e.meta === META.text ? decodeText(e.data) : null;
}

/** The flags ("1001" → [true, false, false, true]). */
function flags(bits: string): boolean[] {
  return [...bits].map((c) => c === '1');
}

/** A General MIDI family's kind of sound, for a voice read from a file (only used to pick Lumora's nearest sound). */
function isDrumBank(m: SoundMatch): boolean {
  return m.msb === 127 || m.msb === 126;
}

/** The track's notes as the model's notes (ticks at PPQ), with the length the track ends at. */
function padNotes(events: MidiEvent[], ppq: number): { notes: Note[]; end: number; channel: number | null } {
  const scale = PPQ / ppq;
  const open = new Map<number, { start: number; velocity: number }[]>();
  const notes: Note[] = [];
  let end = 0;
  let channel: number | null = null;
  for (const e of events) {
    if (e.type === 'meta' && e.meta === META.endOfTrack) end = Math.max(end, e.tick);
    if (e.type !== 'noteOn' && e.type !== 'noteOff') continue;
    channel ??= e.channel;
    const key = e.channel * 128 + e.note;
    if (e.type === 'noteOn') {
      const list = open.get(key) ?? [];
      list.push({ start: e.tick, velocity: e.velocity });
      open.set(key, list);
      continue;
    }
    const on = open.get(key)?.shift();
    if (!on) continue;
    notes.push({
      id: newId('n'),
      pitch: e.note,
      start: Math.round(on.start * scale),
      length: Math.max(1, Math.round((e.tick - on.start) * scale)),
      velocity: Math.max(1, on.velocity),
    });
    end = Math.max(end, e.tick);
  }
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  return { notes, end: Math.round(end * scale), channel };
}

/** A pad's length: the track's end, at least its last note's end, in whole beats (one beat at least). */
function padLength(notes: Note[], end: number): number {
  const last = notes.reduce((m, n) => Math.max(m, n.start + n.length), 0);
  return Math.max(PPQ, Math.ceil(Math.max(end, last) / PPQ - 1e-6) * PPQ);
}

/**
 * Read a Multi Pad bank. `voiceFor` picks the app's sound for a pad's
 * bank/program (null: the file names none).
 */
export function readPadBank(bytes: Uint8Array, name: string, voiceFor: (m: SoundMatch | null, drums: boolean) => string): ReadPadBank {
  // A block of the keyboard's own in front of the MIDI file (older models): skipped.
  let at = 0;
  const limit = Math.min(bytes.length - 4, 512);
  while (at <= limit && readId(bytes, at) !== 'MThd') at++;
  if (at > limit) throw new PadFormatError('This Multi Pad file isn’t one Lumora Producer can read.');
  let file;
  try {
    file = readMidi(at ? bytes.subarray(at) : bytes);
  } catch (err) {
    if (err instanceof MidiFormatError) throw new PadFormatError('This Multi Pad file isn’t one Lumora Producer can read.');
    throw err;
  }
  const textTrack = file.tracks.findIndex((t) => t.some((e) => FLAGS.test(textOf(e) ?? '')));
  if (textTrack < 0) throw new PadFormatError('This Multi Pad file isn’t one Lumora Producer can read.');
  const events = file.tracks[textTrack]!;
  let cm = [false, false, false, false];
  let rp = [false, false, false, false];
  let sawCm = false;
  let sawRp = false;
  const names: (string | null)[] = [null, null, null, null];
  const texts: PadText[] = [];
  let textEnd = 0;
  // Pad numbers in the names: 1–4, or 0–3 when a 0 shows.
  const nameDigits = events
    .map(textOf)
    .filter((t): t is string => !!t && /^N[0-9]/.test(t))
    .map((t) => Number(t[1]));
  const zeroBased = nameDigits.includes(0);
  for (const e of events) {
    const text = textOf(e);
    const m = text ? FLAGS.exec(text) : null;
    if (m) {
      if (m[1] === 'CM') {
        cm = flags(m[2]!);
        sawCm = true;
        texts.push({ kind: 'cm', tick: e.tick });
      } else {
        rp = flags(m[2]!);
        sawRp = true;
        texts.push({ kind: 'rp', tick: e.tick });
      }
      continue;
    }
    if (text && /^N[0-9]/.test(text)) {
      const pad = Number(text[1]) - (zeroBased ? 0 : 1);
      if (pad >= 0 && pad < PAD_COUNT) {
        names[pad] = text.slice(2).trim();
        texts.push({ kind: 'name', tick: e.tick, pad, digit: text[1]!, width: text.length - 2 });
        continue;
      }
    }
    if (e.type === 'meta' && e.meta === META.endOfTrack) {
      textEnd = e.tick;
      continue;
    }
    if (e.type === 'meta') texts.push({ kind: 'keep', tick: e.tick, meta: e.meta, data: [...e.data] });
  }
  if (!sawCm || !sawRp) throw new PadFormatError('This Multi Pad file isn’t one Lumora Producer can read.');

  const padTracks = file.tracks
    .map((_, i) => i)
    .filter((i) => i !== textTrack)
    .slice(0, PAD_COUNT);
  const reasons: string[] = [];
  if (at > 0) reasons.push('it starts with data of the keyboard’s own');
  if (file.chunks.length) reasons.push('it has data after the MIDI part');
  if (file.format !== 1 || file.tracks.length !== PAD_COUNT + 1) reasons.push('its tracks aren’t laid out one pad a track');
  if (events.some((e) => e.type !== 'meta')) reasons.push('its text track has notes or messages in it');
  let voiceEvents = false;
  const channels: (number | null)[] = [];
  const setup: { controller: number; value: number }[][] = [];
  const pads: (MultiPad | null)[] = [];
  for (let p = 0; p < PAD_COUNT; p++) {
    const track = padTracks[p] !== undefined ? file.tracks[padTracks[p]!]! : [];
    let msb: number | null = null;
    let lsb = 0;
    let program: number | null = null;
    const own: { controller: number; value: number }[] = [];
    for (const e of track) {
      if (e.type === 'controller') {
        if (e.controller === 0) msb = e.value;
        else if (e.controller === 32) lsb = e.value;
        else if (e.tick === 0 && SETUP_CONTROLLERS.has(e.controller)) own.push({ controller: e.controller, value: e.value });
        else reasons.push('a pad uses controllers Lumora can’t write');
        if (e.tick > 0 && (e.controller === 0 || e.controller === 32)) reasons.push('a pad changes its voice while it plays');
      } else if (e.type === 'program') {
        program = e.program;
        if (e.tick > 0) reasons.push('a pad changes its voice while it plays');
      } else if (e.type === 'sysex') reasons.push('a pad has System Exclusive messages');
      else if (e.type === 'pitchBend' || e.type === 'channelPressure' || e.type === 'polyPressure') reasons.push('a pad bends or presses its notes');
    }
    if (program !== null) voiceEvents = true;
    setup.push(own);
    const { notes, end, channel } = padNotes(track, file.ppq);
    channels.push(channel);
    if (!notes.length) {
      pads.push(null);
      continue;
    }
    const match: SoundMatch | null = program !== null ? { program, msb: msb ?? 0, lsb } : null;
    const drums = match ? isDrumBank(match) : channel === 9;
    const follow: Follow = drums ? 'fixed' : 'melody';
    const vol = own.find((c) => c.controller === 7);
    pads.push({
      name: names[p] || `Pad ${p + 1}`,
      notes,
      length: padLength(notes, end),
      voice: voiceFor(match, drums),
      follow,
      repeat: rp[p] ?? false,
      chordMatch: drums ? false : (cm[p] ?? false),
      volume: vol ? Math.round((vol.value / 127) * 100) / 100 : 0.8,
    });
  }

  // Each pad's channel: as in the file; a pad with no notes there follows the others' pattern.
  const known = channels.map((c, i) => (c === null ? null : { c, i })).filter((x): x is { c: number; i: number } => !!x);
  const same = known.length > 0 && known.every((k) => k.c === known[0]!.c);
  const byPad = known.length > 0 && known.every((k) => k.c - k.i === known[0]!.c - known[0]!.i);
  const fill = (i: number): number | null => {
    if (channels[i] !== null && channels[i] !== undefined) return channels[i]!;
    if (byPad) return known[0]!.c - known[0]!.i + i;
    if (same) return known[0]!.c;
    return null;
  };
  const resolved = Array.from({ length: PAD_COUNT }, (_, i) => fill(i));
  if (resolved.some((c) => c === null || c < 0 || c > 15)) reasons.push('Lumora can’t tell which channel each pad plays on');
  if (voiceEvents && file.tracks.some((t, i) => i !== textTrack && t.some((e) => e.type === 'noteOn') && !t.some((e) => e.type === 'program')))
    reasons.push('some pads choose a voice and some don’t');

  const bank: MultiPadBank = { name, pads };
  if (reasons.length) return { bank, layout: null, notLearned: `Lumora can’t write banks the way this one is saved: ${[...new Set(reasons)].join('; ')}.` };
  return {
    bank,
    layout: { ppq: file.ppq, tracks: file.tracks.length, textTrack, texts, textEnd, padTracks, channels: resolved as number[], voiceEvents, setup },
  };
}

/** The text of a name, padded with spaces (or cut) to `width` characters of plain ASCII. */
function fixedName(name: string, width: number): string {
  // eslint-disable-next-line no-control-regex
  const ascii = name.replace(/[^\x20-\x7e]/g, '').slice(0, width);
  return ascii.padEnd(width, ' ');
}

/** Write `bank` in a keyboard's own `layout` (read from one of its banks). `lookup` gives each pad's voice numbers. */
export function writePadBank(bank: MultiPadBank, layout: PadLayout, lookup: SoundLookup): Uint8Array {
  const scale = layout.ppq / PPQ;
  const pads = Array.from({ length: PAD_COUNT }, (_, i) => bank.pads[i] ?? null);
  const bits = (f: (p: MultiPad) => boolean) => pads.map((p) => (p && f(p) ? '1' : '0')).join('');
  const tracks: MidiEvent[][] = Array.from({ length: layout.tracks }, () => []);
  const text = (tick: number, s: string): MidiEvent => ({ tick, type: 'meta', meta: META.text, data: encodeText(s) });
  tracks[layout.textTrack] = layout.texts.map((t): MidiEvent => {
    switch (t.kind) {
      case 'cm':
        return text(t.tick, `CM${bits((p) => p.chordMatch && p.follow !== 'fixed')}`);
      case 'rp':
        return text(t.tick, `RP${bits((p) => p.repeat)}`);
      case 'name':
        return text(t.tick, `N${t.digit}${fixedName(pads[t.pad]?.name ?? '', t.width)}`);
      case 'keep':
        return { tick: t.tick, type: 'meta', meta: t.meta, data: Uint8Array.from(t.data) };
    }
  });
  tracks[layout.textTrack]!.push({ tick: layout.textEnd, type: 'meta', meta: META.endOfTrack, data: new Uint8Array() });
  pads.forEach((pad, i) => {
    const track = layout.padTracks[i];
    const channel = layout.channels[i] ?? i;
    if (track === undefined) return;
    if (!pad) {
      tracks[track] = [];
      return;
    }
    const out: MidiEvent[] = [];
    if (layout.voiceEvents) {
      const m = lookup(pad.voice) ?? (pad.follow === 'fixed' ? { program: 0, msb: 127, lsb: 0 } : { program: 0, msb: 0, lsb: 0 });
      out.push({ tick: 0, type: 'controller', channel, controller: 0, value: m.msb & 0x7f });
      out.push({ tick: 0, type: 'controller', channel, controller: 32, value: m.lsb & 0x7f });
      out.push({ tick: 0, type: 'program', channel, program: m.program & 0x7f });
    }
    for (const c of layout.setup[i] ?? []) {
      const value = c.controller === 7 ? Math.round(Math.max(0, Math.min(1, pad.volume)) * 127) : c.value;
      out.push({ tick: 0, type: 'controller', channel, controller: c.controller, value });
    }
    const end = Math.round(pad.length * scale);
    for (const n of pad.notes) {
      const start = Math.round(n.start * scale);
      if (start >= end) continue;
      const stop = Math.min(end, Math.max(start + 1, Math.round((n.start + n.length) * scale)));
      const pitch = Math.max(0, Math.min(127, Math.round(n.pitch)));
      const velocity = Math.max(1, Math.min(127, Math.round(n.velocity)));
      out.push({ tick: start, type: 'noteOn', channel, note: pitch, velocity });
      out.push({ tick: stop, type: 'noteOff', channel, note: pitch, velocity: 0 });
    }
    // Note-offs before note-ons at the same tick (a repeated note is let go, then struck again).
    out.sort((a, b) => a.tick - b.tick || rank(a) - rank(b));
    out.push({ tick: end, type: 'meta', meta: META.endOfTrack, data: new Uint8Array() });
    tracks[track] = out;
  });
  return writeMidi({ format: 1, ppq: layout.ppq, tracks });
}

function rank(e: MidiEvent): number {
  if (e.type === 'controller' || e.type === 'program') return 0;
  return e.type === 'noteOff' ? 1 : 2;
}

/** A layout as stored on the device (JSON), checked; null when it isn't one. */
export function repairPadLayout(x: unknown): PadLayout | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
  if (!int(o.ppq, 1, 0x7fff) || !int(o.tracks, 1, 64) || !int(o.textTrack, 0, 63)) return null;
  const tracks = o.tracks as number;
  if ((o.textTrack as number) >= tracks) return null;
  if (!Array.isArray(o.padTracks) || o.padTracks.length !== PAD_COUNT || !o.padTracks.every((t) => int(t, 0, tracks - 1) && t !== o.textTrack)) return null;
  if (!Array.isArray(o.channels) || o.channels.length !== PAD_COUNT || !o.channels.every((c) => int(c, 0, 15))) return null;
  if (!Array.isArray(o.texts) || !Array.isArray(o.setup) || o.setup.length !== PAD_COUNT) return null;
  const texts: PadText[] = [];
  let cm = false;
  let rp = false;
  for (const t of o.texts as unknown[]) {
    if (!t || typeof t !== 'object') return null;
    const e = t as Record<string, unknown>;
    if (!int(e.tick, 0, 0x0fffffff)) return null;
    const tick = e.tick as number;
    if (e.kind === 'cm') (texts.push({ kind: 'cm', tick }), (cm = true));
    else if (e.kind === 'rp') (texts.push({ kind: 'rp', tick }), (rp = true));
    else if (e.kind === 'name' && int(e.pad, 0, PAD_COUNT - 1) && typeof e.digit === 'string' && /^[0-9]$/.test(e.digit) && int(e.width, 0, 255))
      texts.push({ kind: 'name', tick, pad: e.pad as number, digit: e.digit, width: e.width as number });
    else if (e.kind === 'keep' && int(e.meta, 0, 127) && Array.isArray(e.data) && e.data.every((b) => int(b, 0, 255)) && e.meta !== META.endOfTrack)
      texts.push({ kind: 'keep', tick, meta: e.meta as number, data: e.data as number[] });
    else return null;
  }
  if (!cm || !rp) return null;
  const setup: { controller: number; value: number }[][] = [];
  for (const list of o.setup as unknown[]) {
    if (!Array.isArray(list)) return null;
    const own: { controller: number; value: number }[] = [];
    for (const c of list) {
      const e = c as Record<string, unknown>;
      if (!c || typeof c !== 'object' || !int(e.controller, 0, 127) || !SETUP_CONTROLLERS.has(e.controller as number) || !int(e.value, 0, 127)) return null;
      own.push({ controller: e.controller as number, value: e.value as number });
    }
    setup.push(own);
  }
  return {
    ppq: o.ppq as number,
    tracks,
    textTrack: o.textTrack as number,
    texts,
    textEnd: int(o.textEnd, 0, 0x0fffffff) ? (o.textEnd as number) : 0,
    padTracks: o.padTracks as number[],
    channels: o.channels as number[],
    voiceEvents: o.voiceEvents === true,
    setup,
  };
}
