// Standard MIDI Files (.mid): a writer, a reader, and the two helpers the app
// uses — `styleToMidi` (export a style for a DAW or a keyboard's song player)
// and `importMidi` (bring in notes from another app).
//
// The file layout follows the MIDI 1.0 "Standard MIDI Files" specification:
// a header chunk ("MThd": format, track count, ticks per quarter note) and one
// "MTrk" chunk per track, each a list of events with a variable-length delta
// time in front. The writer never uses running status (every event carries
// its own status byte), which every reader accepts. The reader accepts
// running status, system exclusive messages, any meta event, formats 0, 1
// and 2, and any ticks-per-quarter (converted to the model's PPQ on import).
// Files that count time in SMPTE frames are refused with a clear message.

import { playedNotes } from '../app/stepOrder';
import { PART_CHANNEL, PPQ, SECTIONS, SECTION_NAMES, newId, noteVelocity, barTicks, sectionTicks } from '../model';
import type { Chord, DrumKeySetup, Note, SectionId, Style, Track } from '../model';
import type { SoundInfo } from '../audio/types';
import { drumSetupEvents, readDrumSetup } from './drumNrpn';
import { xfChordEvent } from '../theory/chordSpec';

/** A sound's best keyboard match: General MIDI program 0–127 and bank MSB/LSB. */
export type SoundMatch = SoundInfo['match'];
/** Finds the keyboard match of a sound id (the sound bank provides it). */
export type SoundLookup = (soundId: string) => SoundMatch | undefined;

/** Meta event type numbers. */
export const META = {
  sequenceNumber: 0x00,
  text: 0x01,
  copyright: 0x02,
  trackName: 0x03,
  instrumentName: 0x04,
  lyric: 0x05,
  marker: 0x06,
  cuePoint: 0x07,
  channelPrefix: 0x20,
  port: 0x21,
  endOfTrack: 0x2f,
  tempo: 0x51,
  smpteOffset: 0x54,
  timeSignature: 0x58,
  keySignature: 0x59,
  sequencerSpecific: 0x7f,
} as const;

/** One event of a track. `tick` is absolute (from the start of the track), in the file's ticks. */
export type MidiEvent =
  | { tick: number; type: 'noteOn'; channel: number; note: number; velocity: number }
  | { tick: number; type: 'noteOff'; channel: number; note: number; velocity: number }
  | { tick: number; type: 'polyPressure'; channel: number; note: number; pressure: number }
  | { tick: number; type: 'controller'; channel: number; controller: number; value: number }
  | { tick: number; type: 'program'; channel: number; program: number }
  | { tick: number; type: 'channelPressure'; channel: number; pressure: number }
  /** −8192 … 8191, 0 = center. */
  | { tick: number; type: 'pitchBend'; channel: number; value: number }
  | { tick: number; type: 'meta'; meta: number; data: Uint8Array }
  /** `data` is everything after the length (for an F0 message, it normally ends with F7). `escape` marks an F7 "escape" event. */
  | { tick: number; type: 'sysex'; data: Uint8Array; escape?: boolean };

/** A chunk other than MThd / MTrk (Yamaha styles add CASM, OTSc, MnTb … after the track). */
export interface MidiChunk {
  id: string;
  data: Uint8Array;
}

export interface MidiFile {
  format: 0 | 1 | 2;
  /** Ticks a quarter note. */
  ppq: number;
  tracks: MidiEvent[][];
  /** Extra chunks, written after the tracks. */
  chunks?: MidiChunk[];
}

/** What `readMidi` gives back (extra chunks always present). */
export interface ReadMidiFile extends MidiFile {
  chunks: MidiChunk[];
}

// ---------------------------------------------------------------------------
// Small byte helpers
// ---------------------------------------------------------------------------

/** The largest number a MIDI variable-length quantity can hold (four bytes). */
export const VLQ_MAX = 0x0fffffff;

/** A number as a MIDI variable-length quantity: 7 bits a byte, high bit set on every byte but the last. */
export function writeVlq(value: number): number[] {
  if (!Number.isInteger(value) || value < 0 || value > VLQ_MAX) {
    throw new RangeError(`A MIDI length or time must be a whole number from 0 to ${VLQ_MAX}, not ${value}.`);
  }
  const bytes = [value & 0x7f];
  let rest = value >>> 7;
  while (rest > 0) {
    bytes.unshift((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  return bytes;
}

/** Reads a variable-length quantity at `pos`. Throws past the end of the data or after four bytes. */
export function readVlq(data: Uint8Array, pos: number): { value: number; next: number } {
  let value = 0;
  for (let i = 0; i < 4; i++) {
    const b = data[pos + i];
    if (b === undefined) throw new RangeError('The MIDI data ends in the middle of a number.');
    value = (value << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) return { value: value >>> 0, next: pos + i + 1 };
  }
  throw new RangeError('A MIDI number is longer than four bytes.');
}

/** A byte list that grows as it is written. */
export class ByteWriter {
  private buf = new Uint8Array(1024);
  private len = 0;

  get length(): number {
    return this.len;
  }

  private room(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + extra) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  byte(b: number): this {
    this.room(1);
    this.buf[this.len++] = b & 0xff;
    return this;
  }

  bytes(list: ArrayLike<number>): this {
    this.room(list.length);
    for (let i = 0; i < list.length; i++) this.buf[this.len++] = (list[i] ?? 0) & 0xff;
    return this;
  }

  u16(v: number): this {
    return this.byte(v >>> 8).byte(v);
  }

  u32(v: number): this {
    return this.byte(v >>> 24)
      .byte(v >>> 16)
      .byte(v >>> 8)
      .byte(v);
  }

  /** Four ASCII letters (a chunk id). */
  id(text: string): this {
    if (text.length !== 4) throw new Error(`A chunk id has four letters, not "${text}".`);
    for (let i = 0; i < 4; i++) this.byte(text.charCodeAt(i));
    return this;
  }

  vlq(v: number): this {
    return this.bytes(writeVlq(v));
  }

  /** A chunk: its id, its length (32-bit, big-endian) and its data. */
  chunk(id: string, data: Uint8Array): this {
    return this.id(id).u32(data.length).bytes(data);
  }

  done(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

/** Four bytes at `pos` as text (a chunk id). */
export function readId(data: Uint8Array, pos: number): string {
  let s = '';
  for (let i = 0; i < 4; i++) s += String.fromCharCode(data[pos + i] ?? 0);
  return s;
}

/** A 32-bit big-endian number at `pos` (0 past the end). */
export function readU32(data: Uint8Array, pos: number): number {
  return (((data[pos] ?? 0) << 24) | ((data[pos + 1] ?? 0) << 16) | ((data[pos + 2] ?? 0) << 8) | (data[pos + 3] ?? 0)) >>> 0;
}

/** Text for a meta event (UTF-8, which is plain ASCII for ordinary names). */
export function encodeText(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** Text from a meta event: UTF-8 when it is valid UTF-8, otherwise Latin-1 (older files). */
export function decodeText(data: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    let s = '';
    for (const b of data) s += String.fromCharCode(b);
    return s;
  }
}

// ---------------------------------------------------------------------------
// Event makers
// ---------------------------------------------------------------------------

export function metaEvent(tick: number, meta: number, data: Uint8Array | number[]): MidiEvent {
  return { tick, type: 'meta', meta, data: data instanceof Uint8Array ? data : Uint8Array.from(data) };
}

export function textEvent(tick: number, meta: number, text: string): MidiEvent {
  return metaEvent(tick, meta, encodeText(text));
}

export function trackNameEvent(tick: number, name: string): MidiEvent {
  return textEvent(tick, META.trackName, name);
}

export function markerEvent(tick: number, text: string): MidiEvent {
  return textEvent(tick, META.marker, text);
}

/** Microseconds a quarter note at `bpm` quarter-note beats a minute. */
export function tempoToMicroseconds(bpm: number): number {
  const us = Math.round(60_000_000 / bpm);
  return Math.min(0xffffff, Math.max(1, us));
}

/** Beats a minute from microseconds a quarter note, rounded to 1/100. */
export function microsecondsToTempo(us: number): number {
  return Math.round((60_000_000 / us) * 100) / 100;
}

export function tempoEvent(tick: number, bpm: number): MidiEvent {
  const us = tempoToMicroseconds(bpm);
  return metaEvent(tick, META.tempo, [(us >>> 16) & 0xff, (us >>> 8) & 0xff, us & 0xff]);
}

/** A time signature, e.g. 6/8. `denominator` must be a power of two. */
export function timeSignatureEvent(tick: number, numerator: number, denominator: number): MidiEvent {
  const power = Math.max(0, Math.round(Math.log2(denominator)));
  // 24 MIDI clocks a metronome click and 8 32nd notes a quarter: the usual values.
  return metaEvent(tick, META.timeSignature, [numerator & 0xff, power, 24, 8]);
}

export function endOfTrackEvent(tick: number): MidiEvent {
  return metaEvent(tick, META.endOfTrack, []);
}

export function controllerEvent(tick: number, channel: number, controller: number, value: number): MidiEvent {
  return { tick, type: 'controller', channel, controller, value };
}

/** Controller numbers the app writes. */
export const CC = {
  bankMsb: 0,
  volume: 7,
  pan: 10,
  expression: 11,
  bankLsb: 32,
  reverb: 91,
} as const;

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

function tickOf(e: MidiEvent): number {
  const t = Math.round(e.tick);
  return Number.isFinite(t) && t > 0 ? t : 0;
}

function data7(v: number): number {
  return Math.min(127, Math.max(0, Math.round(v))) & 0x7f;
}

function writeEvent(w: ByteWriter, e: MidiEvent): void {
  switch (e.type) {
    case 'noteOn':
      w.byte(0x90 | (e.channel & 0x0f))
        .byte(data7(e.note))
        .byte(data7(e.velocity));
      break;
    case 'noteOff':
      w.byte(0x80 | (e.channel & 0x0f))
        .byte(data7(e.note))
        .byte(data7(e.velocity));
      break;
    case 'polyPressure':
      w.byte(0xa0 | (e.channel & 0x0f))
        .byte(data7(e.note))
        .byte(data7(e.pressure));
      break;
    case 'controller':
      w.byte(0xb0 | (e.channel & 0x0f))
        .byte(data7(e.controller))
        .byte(data7(e.value));
      break;
    case 'program':
      w.byte(0xc0 | (e.channel & 0x0f)).byte(data7(e.program));
      break;
    case 'channelPressure':
      w.byte(0xd0 | (e.channel & 0x0f)).byte(data7(e.pressure));
      break;
    case 'pitchBend': {
      const v = Math.min(16383, Math.max(0, Math.round(e.value) + 8192));
      w.byte(0xe0 | (e.channel & 0x0f))
        .byte(v & 0x7f)
        .byte(v >> 7);
      break;
    }
    case 'meta':
      w.byte(0xff)
        .byte(e.meta & 0x7f)
        .vlq(e.data.length)
        .bytes(e.data);
      break;
    case 'sysex':
      w.byte(e.escape ? 0xf7 : 0xf0)
        .vlq(e.data.length)
        .bytes(e.data);
      break;
  }
}

/** One track's data (without the "MTrk" header). Events are put in tick order; an end-of-track event closes it. */
export function encodeTrack(events: MidiEvent[]): Uint8Array {
  let end = 0;
  const body: MidiEvent[] = [];
  for (const e of events) {
    const t = tickOf(e);
    if (t > end) end = t;
    if (e.type === 'meta' && e.meta === META.endOfTrack) continue;
    body.push(e);
  }
  // A stable sort keeps the caller's order for events at the same tick.
  const sorted = body.map((e, i) => ({ e, t: tickOf(e), i })).sort((a, b) => a.t - b.t || a.i - b.i);
  const w = new ByteWriter();
  let last = 0;
  for (const { e, t } of sorted) {
    w.vlq(t - last);
    last = t;
    writeEvent(w, e);
  }
  w.vlq(end - last);
  writeEvent(w, endOfTrackEvent(end));
  return w.done();
}

/** A whole Standard MIDI File. */
export function writeMidi(file: MidiFile): Uint8Array {
  if (file.format === 0 && file.tracks.length !== 1) throw new Error('A format 0 MIDI file has exactly one track.');
  if (!Number.isInteger(file.ppq) || file.ppq < 1 || file.ppq > 0x7fff) throw new RangeError(`Ticks a quarter note must be 1–32767, not ${file.ppq}.`);
  if (file.tracks.length > 0xffff) throw new RangeError('Too many tracks for a MIDI file.');
  const w = new ByteWriter();
  w.id('MThd').u32(6).u16(file.format).u16(file.tracks.length).u16(file.ppq);
  for (const track of file.tracks) w.chunk('MTrk', encodeTrack(track));
  for (const c of file.chunks ?? []) w.chunk(c.id, c.data);
  return w.done();
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

/** Thrown for files that are not MIDI files or use a timing the app can't read. */
export class MidiFormatError extends Error {
  override name = 'MidiFormatError';
}

/** A MIDI file inside a RIFF "RMID" wrapper gives its inner file; anything else is returned as is. */
function unwrapRmid(bytes: Uint8Array): Uint8Array {
  if (readId(bytes, 0) !== 'RIFF' || readId(bytes, 8) !== 'RMID') return bytes;
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const id = readId(bytes, pos);
    // RIFF lengths are little-endian.
    const len = ((bytes[pos + 4] ?? 0) | ((bytes[pos + 5] ?? 0) << 8) | ((bytes[pos + 6] ?? 0) << 16) | ((bytes[pos + 7] ?? 0) << 24)) >>> 0;
    if (id === 'data') return bytes.subarray(pos + 8, Math.min(bytes.length, pos + 8 + len));
    pos += 8 + len + (len & 1);
  }
  return bytes;
}

/** Reads one track's events. A track cut short keeps the events read before the cut. */
export function decodeTrack(data: Uint8Array): MidiEvent[] {
  const events: MidiEvent[] = [];
  let pos = 0;
  let tick = 0;
  let running = 0;
  const next = (): number => {
    const b = data[pos++];
    if (b === undefined) throw new RangeError('end');
    return b;
  };
  const slice = (len: number): Uint8Array => {
    if (pos + len > data.length) throw new RangeError('end');
    const out = data.slice(pos, pos + len);
    pos += len;
    return out;
  };
  try {
    while (pos < data.length) {
      const delta = readVlq(data, pos);
      pos = delta.next;
      tick += delta.value;
      let status = data[pos];
      if (status === undefined) break;
      if (status < 0x80) {
        // Running status: this data byte belongs to the last channel message's status.
        if (running === 0) break; // corrupt: no status to repeat
        status = running;
      } else {
        pos++;
        if (status < 0xf0) running = status;
      }
      if (status === 0xff) {
        const meta = next() & 0x7f;
        const len = readVlq(data, pos);
        pos = len.next;
        const body = slice(len.value);
        events.push({ tick, type: 'meta', meta, data: body });
        if (meta === META.endOfTrack) break;
        // Running status is kept across meta and sysex events: the specification says they
        // cancel it, but a file that relies on either reading is read correctly this way.
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const len = readVlq(data, pos);
        pos = len.next;
        events.push({ tick, type: 'sysex', data: slice(len.value), escape: status === 0xf7 });
        continue;
      }
      if (status > 0xf0) {
        // System common / real-time bytes don't belong in a file; skip them with their data.
        if (status === 0xf2) pos += 2;
        else if (status === 0xf1 || status === 0xf3) pos += 1;
        continue;
      }
      const channel = status & 0x0f;
      const a = next() & 0x7f;
      switch (status & 0xf0) {
        case 0x80:
          events.push({ tick, type: 'noteOff', channel, note: a, velocity: next() & 0x7f });
          break;
        case 0x90: {
          const v = next() & 0x7f;
          // A note-on at velocity 0 is a note-off (the common shorthand).
          events.push(v === 0 ? { tick, type: 'noteOff', channel, note: a, velocity: 0 } : { tick, type: 'noteOn', channel, note: a, velocity: v });
          break;
        }
        case 0xa0:
          events.push({ tick, type: 'polyPressure', channel, note: a, pressure: next() & 0x7f });
          break;
        case 0xb0:
          events.push({ tick, type: 'controller', channel, controller: a, value: next() & 0x7f });
          break;
        case 0xc0:
          events.push({ tick, type: 'program', channel, program: a });
          break;
        case 0xd0:
          events.push({ tick, type: 'channelPressure', channel, pressure: a });
          break;
        case 0xe0:
          events.push({ tick, type: 'pitchBend', channel, value: ((next() & 0x7f) << 7) + a - 8192 });
          break;
      }
    }
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    // Cut short: keep what was read.
  }
  return events;
}

/** Reads a Standard MIDI File (also inside an RMID wrapper). Throws `MidiFormatError` for files it can't read. */
export function readMidi(input: Uint8Array): ReadMidiFile {
  const bytes = unwrapRmid(input);
  if (bytes.length < 14 || readId(bytes, 0) !== 'MThd') throw new MidiFormatError("This file isn't a style or MIDI file Lumora can read.");
  const headerLen = readU32(bytes, 4);
  if (headerLen < 6) throw new MidiFormatError('The MIDI file header is too short.');
  const format = ((bytes[8] ?? 0) << 8) | (bytes[9] ?? 0);
  const division = ((bytes[12] ?? 0) << 8) | (bytes[13] ?? 0);
  if (division & 0x8000) {
    throw new MidiFormatError(
      'This MIDI file counts time in SMPTE frames instead of beats, which Lumora Producer can’t read. Save it again from your other app with beat-based (PPQ) timing.',
    );
  }
  if (division === 0) throw new MidiFormatError('The MIDI file says a quarter note lasts 0 ticks.');
  if (format > 2) throw new MidiFormatError(`Unknown MIDI file format ${format}.`);
  const file: ReadMidiFile = { format: format as 0 | 1 | 2, ppq: division, tracks: [], chunks: [] };
  let pos = 8 + headerLen;
  while (pos + 8 <= bytes.length) {
    const id = readId(bytes, pos);
    const len = readU32(bytes, pos + 4);
    const start = pos + 8;
    const end = Math.min(bytes.length, start + len);
    const body = bytes.subarray(start, end);
    if (id === 'MTrk') file.tracks.push(decodeTrack(body));
    else file.chunks.push({ id, data: body.slice() });
    pos = end;
  }
  return file;
}

// ---------------------------------------------------------------------------
// Style → MIDI
// ---------------------------------------------------------------------------

/** Where a section sits when sections are laid out one after another (model ticks). */
export interface SectionSpan {
  id: SectionId;
  start: number;
  length: number;
}

/** The chosen sections (in the keyboard's order) laid out one after another, starting at `offset` model ticks. */
export function layoutSections(style: Style, which: readonly SectionId[] | 'all', offset = 0): SectionSpan[] {
  const out: SectionSpan[] = [];
  let at = offset;
  for (const id of SECTIONS) {
    if (which !== 'all' && !which.includes(id)) continue;
    const section = style.sections[id];
    if (!section || !(section.bars > 0)) continue;
    const length = sectionTicks(style, section);
    out.push({ id, start: at, length });
    at += length;
  }
  return out;
}

/** CC10 value of a −1 … 1 pan (64 is center, 0 hard left, 127 hard right). */
export function panToCc(pan: number): number {
  const p = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
  return data7(64 + p * (p < 0 ? 64 : 63));
}

/** −1 … 1 pan of a CC10 value (the inverse of `panToCc`, to 1/100). */
export function ccToPan(v: number): number {
  const p = v >= 64 ? (v - 64) / 63 : (v - 64) / 64;
  return Math.round(Math.max(-1, Math.min(1, p)) * 100) / 100;
}

/** 0 … 1 level as a 0 … 127 controller value. */
export function levelToCc(v: number): number {
  return data7((Number.isFinite(v) ? v : 0) * 127);
}

/** Default keyboard match when the sound bank doesn't know a sound: piano, or a standard drum kit for drums. */
export function fallbackMatch(track: Track): SoundMatch {
  // MSB 127 is the XG / Yamaha drum kit bank; program 0 there is the Standard Kit.
  return track.follow === 'fixed' ? { program: 0, msb: 127, lsb: 0 } : { program: 0, msb: 0, lsb: 0 };
}

/** Bank select, program, volume, pan and reverb send for a track, then a drum part's Drum Setup (XG NRPNs). */
export function trackSetupEvents(track: Track, channel: number, lookup: SoundLookup, tick = 0): MidiEvent[] {
  const m = lookup(track.voice) ?? fallbackMatch(track);
  return [
    controllerEvent(tick, channel, CC.bankMsb, m.msb),
    controllerEvent(tick, channel, CC.bankLsb, m.lsb),
    { tick, type: 'program', channel, program: data7(m.program) },
    controllerEvent(tick, channel, CC.volume, levelToCc(track.volume)),
    controllerEvent(tick, channel, CC.pan, panToCc(track.pan)),
    controllerEvent(tick, channel, CC.reverb, levelToCc(track.reverb)),
    ...drumSetupEvents(track, channel, tick),
  ];
}

/**
 * Note-on / note-off events for one track's notes in the laid-out sections.
 * `scale` turns model ticks into file ticks. A note is cut at its section's end
 * so it never runs into the next section.
 */
export function trackNoteEvents(style: Style, track: Track, spans: SectionSpan[], channel: number, scale: number): MidiEvent[] {
  const out: MidiEvent[] = [];
  for (const span of spans) {
    // A step order is written as it plays (the keyboard can't play one).
    const notes = playedNotes(style, track, style.sections[span.id]?.notes[track.id] ?? []);
    for (const n of notes) {
      if (!(n.start >= 0) || n.start >= span.length) continue;
      // A key whose Drum Setup level is 0 is left out (other levels are written in the setup).
      const velocity = noteVelocity(track, n.pitch, n.velocity);
      if (velocity === 0) continue;
      const end = Math.min(n.start + Math.max(1, n.length), span.length);
      const on = Math.round((span.start + n.start) * scale);
      const off = Math.max(on + 1, Math.round((span.start + end) * scale));
      out.push({ tick: on, type: 'noteOn', channel, note: data7(n.pitch), velocity: Math.max(1, data7(velocity)) });
      out.push({ tick: off, type: 'noteOff', channel, note: data7(n.pitch), velocity: 64 });
    }
  }
  return out;
}

function eventRank(e: MidiEvent): number {
  switch (e.type) {
    case 'meta':
      return 0;
    case 'sysex':
      return 1;
    case 'noteOff':
      return 3;
    case 'noteOn':
      return 4;
    default:
      return 2;
  }
}

/** Sorts events by tick; at the same tick: meta, sysex, setup messages, note-offs, then note-ons (keeping the given order within each). */
export function sortEvents(events: MidiEvent[]): MidiEvent[] {
  return events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.tick - b.e.tick || eventRank(a.e) - eventRank(b.e) || a.i - b.i)
    .map((x) => x.e);
}

export interface StyleToMidiOptions {
  /** 1 (default): a tempo track plus one track per part. 0: everything in one track. */
  format?: 0 | 1;
  /** Ticks a quarter note in the file (default 480, the model's). */
  ppq?: number;
  /**
   * 'style' (default): each part on its keyboard style channel (9–16), as a Yamaha keyboard expects.
   * 'gm': drum parts on channel 10 and the others on 1, 2, 3 … — what a General MIDI player or DAW expects.
   */
  channels?: 'style' | 'gm';
  /** Tempo changes (model ticks; the first, at tick 0, replaces the style's tempo). */
  tempos?: readonly { tick: number; tempo: number }[];
  /** Chord changes (model ticks), written as XF chord events in the conductor track. */
  chords?: readonly { tick: number; chord: Chord }[];
  /** More events for a part (file ticks): Lumora's automation written as controllers. */
  extra?: (track: Track, channel: number) => MidiEvent[];
}

/** Each track's MIDI channel (0-based) for `styleToMidi`. */
export function midiChannels(style: Style, mode: 'style' | 'gm'): Map<string, number> {
  const out = new Map<string, number>();
  if (mode === 'style') {
    for (const t of style.tracks) out.set(t.id, PART_CHANNEL[t.part]);
    return out;
  }
  let nextChannel = 0;
  for (const t of style.tracks) {
    if (t.follow === 'fixed') {
      out.set(t.id, 9);
      continue;
    }
    if (nextChannel === 9) nextChannel++;
    out.set(t.id, Math.min(15, nextChannel++));
  }
  return out;
}

/**
 * A style as an ordinary MIDI file: the chosen sections one after another, a
 * marker with the section's name at the start of each, and one track per part
 * (format 1) or one track for all (format 0).
 */
export function styleToMidi(style: Style, sections: readonly SectionId[] | 'all', lookup: SoundLookup, options: StyleToMidiOptions = {}): Uint8Array {
  const scale = (options.ppq ?? PPQ) / PPQ;
  const spans = layoutSections(style, sections);
  const end = spans.length ? (spans[spans.length - 1]?.start ?? 0) + (spans[spans.length - 1]?.length ?? 0) : barTicks(style);
  return writeStyleMidi(
    style,
    spans.map((s) => ({ tick: s.start, text: SECTION_NAMES[s.id] })),
    end,
    (t, ch) => trackNoteEvents(style, t, spans, ch, scale),
    lookup,
    options,
  );
}

/** A note at a time of its own (model ticks from the start of the file), already in its final pitch. */
export interface TimedNote {
  track: string;
  pitch: number;
  velocity: number;
  start: number;
  length: number;
  /** 808 glide: ms it slides into the next note of its part (Note.slide). */
  slide?: number;
}

/**
 * Notes laid out in time (a whole song, chords already applied) as a MIDI
 * file, with the style's sounds, tempo and a marker for each `markers` entry.
 * `end` is the length of the file in model ticks.
 */
export function notesToMidi(
  style: Style,
  notes: readonly TimedNote[],
  markers: readonly { tick: number; text: string }[],
  end: number,
  lookup: SoundLookup,
  options: StyleToMidiOptions = {},
): Uint8Array {
  const scale = (options.ppq ?? PPQ) / PPQ;
  const byTrack = new Map<string, TimedNote[]>();
  for (const n of notes) {
    const list = byTrack.get(n.track);
    if (list) list.push(n);
    else byTrack.set(n.track, [n]);
  }
  return writeStyleMidi(
    style,
    markers,
    end,
    (t, channel) => {
      const out: MidiEvent[] = [];
      for (const n of byTrack.get(t.id) ?? []) {
        const on = Math.round(n.start * scale);
        const off = Math.max(on + 1, Math.round((n.start + Math.max(1, n.length)) * scale));
        out.push({ tick: on, type: 'noteOn', channel, note: data7(n.pitch), velocity: Math.max(1, data7(n.velocity)) });
        out.push({ tick: off, type: 'noteOff', channel, note: data7(n.pitch), velocity: 64 });
      }
      return out;
    },
    lookup,
    options,
  );
}

/**
 * The part both writers share: a conductor track (name, tempo, time
 * signature, markers) and each part's setup and notes, in format 1 or 0.
 * `markers` and `end` are in model ticks; `noteEvents` gives file ticks.
 */
function writeStyleMidi(
  style: Style,
  markers: readonly { tick: number; text: string }[],
  endTicks: number,
  noteEvents: (track: Track, channel: number) => MidiEvent[],
  lookup: SoundLookup,
  options: StyleToMidiOptions,
): Uint8Array {
  const format = options.format ?? 1;
  const ppq = options.ppq ?? PPQ;
  const scale = ppq / PPQ;
  const end = Math.round(endTicks * scale);
  const channels = midiChannels(style, options.channels ?? 'style');

  const tempos = options.tempos?.length ? options.tempos : [{ tick: 0, tempo: style.tempo }];
  const conductor: MidiEvent[] = [
    trackNameEvent(0, style.name || 'Lumora Producer'),
    ...(tempos[0]!.tick > 0 ? [tempoEvent(0, style.tempo)] : []),
    ...tempos.map((t) => tempoEvent(Math.round(t.tick * scale), t.tempo)),
    timeSignatureEvent(0, style.beatsPerBar, style.beatUnit),
    ...markers.map((m) => markerEvent(Math.round(m.tick * scale), m.text)),
    // XF chord events (FF 7F 07 43 7B 01 …): the chord name a Yamaha keyboard shows while the song plays.
    ...(options.chords ?? []).map((c) => metaEvent(Math.round(c.tick * scale), META.sequencerSpecific, xfChordEvent(c.chord).slice(3))),
  ];

  const partTracks = style.tracks.map((t) => {
    const ch = channels.get(t.id) ?? 0;
    return { track: t, events: [...trackSetupEvents(t, ch, lookup), ...(options.extra?.(t, ch) ?? []), ...noteEvents(t, ch)] };
  });

  if (format === 0) {
    const all = sortEvents([...conductor, ...partTracks.flatMap((p) => p.events), endOfTrackEvent(end)]);
    return writeMidi({ format: 0, ppq, tracks: [all] });
  }
  const tracks = [
    sortEvents([...conductor, endOfTrackEvent(end)]),
    ...partTracks.map((p) => sortEvents([trackNameEvent(0, p.track.name), ...p.events, endOfTrackEvent(end)])),
  ];
  return writeMidi({ format: 1, ppq, tracks });
}

// ---------------------------------------------------------------------------
// MIDI → notes (import from other apps)
// ---------------------------------------------------------------------------

export interface ImportedTrack {
  /** The track's name, or "Channel n" when it has none. */
  name: string;
  /** 0-based MIDI channel (9 is General MIDI drums). */
  channel: number;
  /** First program change on the channel (0 when none). */
  program: number;
  /** Bank select before that program change (0 when none). */
  msb: number;
  lsb: number;
  /** True on channel 10, where General MIDI plays drums. */
  drums: boolean;
  /** Notes in model ticks (PPQ 480) from the start of the file, sorted by start. */
  notes: Note[];
  /** The channel's XG Drum Setup (NRPNs), when it has one. */
  drumLevel?: Record<string, number>;
  drumSetup?: Record<string, DrumKeySetup>;
}

export interface ImportedMidi {
  /** First tempo (120 when the file has none). */
  tempo: number;
  beatsPerBar: number;
  beatUnit: number;
  /** The file's own ticks a quarter note (before conversion). */
  ppq: number;
  /** Where the last event is, in model ticks. */
  lengthTicks: number;
  tracks: ImportedTrack[];
  /** Markers in model ticks, sorted. */
  markers: { tick: number; text: string }[];
}

/** Ticks of a file with `ppq` turned into model ticks. */
export function toModelTicks(tick: number, ppq: number): number {
  return Math.round((tick * PPQ) / ppq);
}

/**
 * Reads a MIDI file from another app: tempo, time signature, markers, and the
 * notes of each track split by channel (format 0 files keep every channel in
 * one track). Format 2 files are read like format 1.
 */
export function importMidi(bytes: Uint8Array): ImportedMidi {
  const file = readMidi(bytes);
  const conv = (t: number): number => toModelTicks(t, file.ppq);
  let tempo: number | undefined;
  let tempoTick = Infinity;
  let sig: { n: number; d: number; tick: number } | undefined;
  const markers: { tick: number; text: string }[] = [];
  let lengthTicks = 0;
  const tracks: ImportedTrack[] = [];

  // Programs seen anywhere in the file, per channel (used when a track has none of its own).
  const filePrograms = new Map<number, { program: number; msb: number; lsb: number }>();
  for (const events of file.tracks) {
    const bank = new Map<number, { msb: number; lsb: number }>();
    for (const e of events) {
      if (e.type === 'controller' && (e.controller === CC.bankMsb || e.controller === CC.bankLsb)) {
        const b = bank.get(e.channel) ?? { msb: 0, lsb: 0 };
        if (e.controller === CC.bankMsb) b.msb = e.value;
        else b.lsb = e.value;
        bank.set(e.channel, b);
      } else if (e.type === 'program' && !filePrograms.has(e.channel)) {
        const b = bank.get(e.channel) ?? { msb: 0, lsb: 0 };
        filePrograms.set(e.channel, { program: e.program, msb: b.msb, lsb: b.lsb });
      }
    }
  }

  file.tracks.forEach((events) => {
    const drumSetups = readDrumSetup(events);
    let trackName = '';
    let instrumentName = '';
    const perChannel = new Map<
      number,
      { notes: Note[]; open: Map<number, { start: number; velocity: number }[]>; program?: { program: number; msb: number; lsb: number } }
    >();
    const bank = new Map<number, { msb: number; lsb: number }>();
    let lastTick = 0;
    const channelData = (ch: number) => {
      let c = perChannel.get(ch);
      if (!c) {
        c = { notes: [], open: new Map() };
        perChannel.set(ch, c);
      }
      return c;
    };
    for (const e of events) {
      if (e.tick > lastTick) lastTick = e.tick;
      switch (e.type) {
        case 'meta':
          if (e.meta === META.tempo && e.data.length >= 3 && e.tick < tempoTick) {
            const us = ((e.data[0] ?? 0) << 16) | ((e.data[1] ?? 0) << 8) | (e.data[2] ?? 0);
            if (us > 0) {
              tempo = microsecondsToTempo(us);
              tempoTick = e.tick;
            }
          } else if (e.meta === META.timeSignature && e.data.length >= 2 && (!sig || e.tick < sig.tick)) {
            sig = { n: e.data[0] ?? 4, d: 2 ** (e.data[1] ?? 2), tick: e.tick };
          } else if (e.meta === META.trackName && !trackName) {
            trackName = decodeText(e.data).trim();
          } else if (e.meta === META.instrumentName && !instrumentName) {
            instrumentName = decodeText(e.data).trim();
          } else if (e.meta === META.marker) {
            markers.push({ tick: conv(e.tick), text: decodeText(e.data).trim() });
          }
          break;
        case 'controller':
          if (e.controller === CC.bankMsb || e.controller === CC.bankLsb) {
            const b = bank.get(e.channel) ?? { msb: 0, lsb: 0 };
            if (e.controller === CC.bankMsb) b.msb = e.value;
            else b.lsb = e.value;
            bank.set(e.channel, b);
          }
          break;
        case 'program': {
          const c = channelData(e.channel);
          if (!c.program) {
            const b = bank.get(e.channel) ?? { msb: 0, lsb: 0 };
            c.program = { program: e.program, msb: b.msb, lsb: b.lsb };
          }
          break;
        }
        case 'noteOn': {
          const c = channelData(e.channel);
          const stack = c.open.get(e.note) ?? [];
          stack.push({ start: e.tick, velocity: e.velocity });
          c.open.set(e.note, stack);
          break;
        }
        case 'noteOff': {
          const c = perChannel.get(e.channel);
          // The earliest open note of that pitch ends first (how most DAWs pair overlapping notes).
          const n = c?.open.get(e.note)?.shift();
          if (c && n) c.notes.push(makeNote(e.note, conv(n.start), conv(e.tick), n.velocity));
          break;
        }
        default:
          break;
      }
    }
    const endTick = conv(lastTick);
    if (endTick > lengthTicks) lengthTicks = endTick;
    const used = [...perChannel.entries()].filter(([, c]) => c.notes.length > 0 || [...c.open.values()].some((s) => s.length > 0));
    for (const [channel, c] of used) {
      // Notes still sounding when the track ends stop at its end.
      for (const [pitch, stack] of c.open) for (const n of stack) c.notes.push(makeNote(pitch, conv(n.start), endTick, n.velocity));
      c.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
      const base = trackName || instrumentName;
      const name = base ? (used.length > 1 ? `${base} (channel ${channel + 1})` : base) : `Channel ${channel + 1}`;
      const prog = c.program ?? filePrograms.get(channel) ?? { program: 0, msb: 0, lsb: 0 };
      tracks.push({ name, channel, program: prog.program, msb: prog.msb, lsb: prog.lsb, drums: channel === 9, notes: c.notes, ...drumSetups.get(channel) });
    }
  });

  markers.sort((a, b) => a.tick - b.tick);
  const beatUnit = sig && [1, 2, 4, 8, 16, 32].includes(sig.d) ? sig.d : 4;
  const beatsPerBar = sig && sig.n >= 1 ? sig.n : 4;
  return { tempo: tempo ?? 120, beatsPerBar, beatUnit, ppq: file.ppq, lengthTicks, tracks, markers };
}

function makeNote(pitch: number, start: number, end: number, velocity: number): Note {
  return { id: newId('n'), pitch, start, length: Math.max(1, end - start), velocity: Math.max(1, velocity) };
}
