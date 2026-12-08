import { describe, expect, it } from 'vitest';
import { PART_CHANNEL } from '../model';
import type { Style } from '../model';
import {
  MidiFormatError,
  ccToPan,
  decodeTrack,
  importMidi,
  markerEvent,
  panToCc,
  readMidi,
  readVlq,
  styleToMidi,
  tempoEvent,
  timeSignatureEvent,
  trackNameEvent,
  writeMidi,
  writeVlq,
} from './midi';
import type { MidiEvent, SoundLookup } from './midi';

const hex = (b: Uint8Array | number[]): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
const bytes = (s: string): Uint8Array =>
  Uint8Array.from(
    s
      .trim()
      .split(/\s+/)
      .map((x) => parseInt(x, 16)),
  );

function testStyle(): Style {
  return {
    v: 1,
    id: 's1',
    name: 'Test Beat',
    tempo: 100,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [
      { id: 'd', part: 'rhythm1', name: 'Drums', voice: 'kit', follow: 'fixed', volume: 1, pan: 0, reverb: 0, mute: false, solo: false },
      { id: 'b', part: 'bass', name: 'Bass', voice: 'bass', follow: 'bass', volume: 0.5, pan: -1, reverb: 0.25, mute: false, solo: false },
    ],
    sections: {
      mainA: {
        bars: 1,
        notes: {
          d: [{ id: 'n1', pitch: 36, start: 0, length: 120, velocity: 100 }],
          b: [
            { id: 'n2', pitch: 36, start: 0, length: 480, velocity: 90 },
            // Runs past the end of the section: cut at the end.
            { id: 'n3', pitch: 43, start: 1440, length: 960, velocity: 80 },
          ],
        },
      },
      introA: { bars: 2, notes: { b: [{ id: 'n4', pitch: 40, start: 960, length: 240, velocity: 70 }] } },
    },
    keyboard: 'psr-sx720',
    notes: '',
    created: 0,
    updated: 0,
  };
}

const lookup: SoundLookup = (id) => (id === 'bass' ? { program: 33, msb: 0, lsb: 112 } : id === 'kit' ? { program: 0, msb: 127, lsb: 0 } : undefined);

describe('variable-length quantities', () => {
  it('writes the edge cases exactly', () => {
    expect(writeVlq(0)).toEqual([0x00]);
    expect(writeVlq(0x40)).toEqual([0x40]);
    expect(writeVlq(127)).toEqual([0x7f]);
    expect(writeVlq(128)).toEqual([0x81, 0x00]);
    expect(writeVlq(0x2000)).toEqual([0xc0, 0x00]);
    expect(writeVlq(0x3fff)).toEqual([0xff, 0x7f]);
    expect(writeVlq(0x4000)).toEqual([0x81, 0x80, 0x00]);
    expect(writeVlq(0x1fffff)).toEqual([0xff, 0xff, 0x7f]);
    expect(writeVlq(0x200000)).toEqual([0x81, 0x80, 0x80, 0x00]);
    expect(writeVlq(0x0fffffff)).toEqual([0xff, 0xff, 0xff, 0x7f]);
  });

  it('refuses what a VLQ cannot hold', () => {
    expect(() => writeVlq(-1)).toThrow(RangeError);
    expect(() => writeVlq(0x10000000)).toThrow(RangeError);
    expect(() => writeVlq(1.5)).toThrow(RangeError);
  });

  it('reads back what it writes', () => {
    for (const v of [0, 1, 127, 128, 255, 16383, 16384, 1_000_000, 0x0fffffff]) {
      const b = Uint8Array.from([0x55, ...writeVlq(v)]);
      expect(readVlq(b, 1)).toEqual({ value: v, next: b.length });
    }
    expect(() => readVlq(bytes('ff ff ff ff 7f'), 0)).toThrow(RangeError);
    expect(() => readVlq(bytes('81'), 0)).toThrow(RangeError);
  });
});

describe('writeMidi', () => {
  it('writes a small format 0 file byte for byte', () => {
    const events: MidiEvent[] = [
      tempoEvent(0, 120),
      { tick: 0, type: 'program', channel: 0, program: 5 },
      { tick: 0, type: 'noteOn', channel: 0, note: 60, velocity: 100 },
      { tick: 128, type: 'noteOff', channel: 0, note: 60, velocity: 64 },
    ];
    const out = writeMidi({ format: 0, ppq: 480, tracks: [events] });
    expect(hex(out)).toBe(
      hex(
        bytes(`
        4d 54 68 64 00 00 00 06 00 00 00 01 01 e0
        4d 54 72 6b 00 00 00 17
        00 ff 51 03 07 a1 20
        00 c0 05
        00 90 3c 64
        81 00 80 3c 40
        00 ff 2f 00`),
      ),
    );
  });

  it('writes meta events and the end of track at the latest tick', () => {
    const out = writeMidi({
      format: 1,
      ppq: 96,
      tracks: [[trackNameEvent(0, 'AB'), timeSignatureEvent(0, 6, 8), markerEvent(96, 'X'), { tick: 200, type: 'meta', meta: 0x2f, data: new Uint8Array() }]],
    });
    expect(hex(out.subarray(0, 14))).toBe('4d 54 68 64 00 00 00 06 00 01 00 01 00 60');
    expect(hex(out.subarray(22))).toBe(hex(bytes('00 ff 03 02 41 42  00 ff 58 04 06 03 18 08  60 ff 06 01 58  68 ff 2f 00')));
  });

  it('writes controllers, pitch bend and sysex', () => {
    const out = writeMidi({
      format: 0,
      ppq: 480,
      tracks: [
        [
          { tick: 0, type: 'controller', channel: 9, controller: 7, value: 100 },
          { tick: 0, type: 'pitchBend', channel: 1, value: 0 },
          { tick: 0, type: 'pitchBend', channel: 1, value: -8192 },
          { tick: 0, type: 'sysex', data: bytes('7e 7f 09 01 f7') },
        ],
      ],
    });
    expect(hex(out.subarray(22))).toBe(hex(bytes('00 b9 07 64  00 e1 00 40  00 e1 00 00  00 f0 05 7e 7f 09 01 f7  00 ff 2f 00')));
  });

  it('refuses a format 0 file with two tracks', () => {
    expect(() => writeMidi({ format: 0, ppq: 480, tracks: [[], []] })).toThrow();
  });
});

describe('readMidi', () => {
  it('reads running status, velocity-0 note-offs and sysex', () => {
    const track = bytes(`
      00 90 3c 64
      10 40 64
      10 3c 00
      00 f0 03 43 10 f7
      10 40 00
      00 ff 2f 00`);
    const events = decodeTrack(track);
    expect(events).toEqual([
      { tick: 0, type: 'noteOn', channel: 0, note: 60, velocity: 100 },
      { tick: 16, type: 'noteOn', channel: 0, note: 64, velocity: 100 },
      { tick: 32, type: 'noteOff', channel: 0, note: 60, velocity: 0 },
      { tick: 32, type: 'sysex', data: bytes('43 10 f7'), escape: false },
      { tick: 48, type: 'noteOff', channel: 0, note: 64, velocity: 0 },
      { tick: 48, type: 'meta', meta: 0x2f, data: new Uint8Array() },
    ]);
  });

  it('keeps what it read from a track cut short', () => {
    const events = decodeTrack(bytes('00 90 3c 64 10 80 3c'));
    expect(events).toHaveLength(1);
  });

  it('refuses SMPTE timing with a clear message', () => {
    const file = bytes('4d 54 68 64 00 00 00 06 00 00 00 01 e7 28 4d 54 72 6b 00 00 00 04 00 ff 2f 00');
    expect(() => readMidi(file)).toThrow(MidiFormatError);
    expect(() => readMidi(file)).toThrow(/SMPTE/);
  });

  it('refuses something that is not MIDI', () => {
    expect(() => readMidi(new TextEncoder().encode('hello there, not midi'))).toThrow(MidiFormatError);
  });

  it('keeps extra chunks and reads format 2', () => {
    const out = writeMidi({ format: 1, ppq: 480, tracks: [[]], chunks: [{ id: 'XTRA', data: bytes('01 02 03') }] });
    out[9] = 2;
    const back = readMidi(out);
    expect(back.format).toBe(2);
    expect(back.chunks).toEqual([{ id: 'XTRA', data: bytes('01 02 03') }]);
  });

  it('round-trips every event kind', () => {
    const events: MidiEvent[] = [
      { tick: 0, type: 'controller', channel: 3, controller: 91, value: 40 },
      { tick: 5, type: 'program', channel: 3, program: 127 },
      { tick: 5, type: 'channelPressure', channel: 3, pressure: 9 },
      { tick: 6, type: 'polyPressure', channel: 3, note: 61, pressure: 10 },
      { tick: 7, type: 'pitchBend', channel: 3, value: 8191 },
      { tick: 7, type: 'pitchBend', channel: 3, value: -100 },
      { tick: 300, type: 'noteOn', channel: 15, note: 127, velocity: 127 },
      { tick: 70000, type: 'noteOff', channel: 15, note: 127, velocity: 3 },
    ];
    const back = readMidi(writeMidi({ format: 0, ppq: 960, tracks: [events] }));
    expect(back.ppq).toBe(960);
    expect(back.tracks[0]?.slice(0, -1)).toEqual(events);
  });
});

describe('styleToMidi', () => {
  it('lays sections out in order with markers and one track per part', () => {
    const file = readMidi(styleToMidi(testStyle(), 'all', lookup));
    expect(file.format).toBe(1);
    expect(file.ppq).toBe(480);
    expect(file.tracks).toHaveLength(3);
    const markers = (file.tracks[0] ?? []).filter((e) => e.type === 'meta' && e.meta === 6);
    // Intro A (2 bars) comes first in the keyboard's order, then Main A at bar 3.
    expect(markers.map((e) => [e.tick, e.type === 'meta' ? new TextDecoder().decode(e.data) : ''])).toEqual([
      [0, 'Intro A'],
      [3840, 'Main A'],
    ]);
    const bass = file.tracks[2] ?? [];
    const ch = PART_CHANNEL.bass;
    expect(bass.filter((e) => e.type === 'controller' || e.type === 'program')).toEqual([
      { tick: 0, type: 'controller', channel: ch, controller: 0, value: 0 },
      { tick: 0, type: 'controller', channel: ch, controller: 32, value: 112 },
      { tick: 0, type: 'program', channel: ch, program: 33 },
      { tick: 0, type: 'controller', channel: ch, controller: 7, value: 64 },
      { tick: 0, type: 'controller', channel: ch, controller: 10, value: 0 },
      { tick: 0, type: 'controller', channel: ch, controller: 91, value: 32 },
    ]);
    const notes = bass
      .filter((e) => e.type === 'noteOn' || e.type === 'noteOff')
      .map((e) => [e.type, e.tick, e.type === 'noteOn' || e.type === 'noteOff' ? e.note : 0]);
    expect(notes).toEqual([
      ['noteOn', 960, 40],
      ['noteOff', 1200, 40],
      ['noteOn', 3840, 36],
      ['noteOff', 4320, 36],
      ['noteOn', 5280, 43],
      ['noteOff', 5760, 43],
    ]);
    const end = bass[bass.length - 1];
    expect(end).toMatchObject({ type: 'meta', meta: 0x2f, tick: 5760 });
  });

  it('writes only the chosen sections, in format 0, at another PPQ, on GM channels', () => {
    const file = readMidi(styleToMidi(testStyle(), ['mainA'], lookup, { format: 0, ppq: 96, channels: 'gm' }));
    expect(file.format).toBe(0);
    expect(file.tracks).toHaveLength(1);
    const ons = (file.tracks[0] ?? []).filter((e) => e.type === 'noteOn');
    expect(ons.map((e) => (e.type === 'noteOn' ? [e.tick, e.channel, e.note] : []))).toEqual([
      [0, 9, 36],
      [0, 0, 36],
      [288, 0, 43],
    ]);
  });

  it('round-trips through importMidi', () => {
    const imp = importMidi(styleToMidi(testStyle(), 'all', lookup));
    expect(imp.tempo).toBe(100);
    expect([imp.beatsPerBar, imp.beatUnit]).toEqual([4, 4]);
    expect(imp.markers).toEqual([
      { tick: 0, text: 'Intro A' },
      { tick: 3840, text: 'Main A' },
    ]);
    const bass = imp.tracks.find((t) => t.name === 'Bass');
    expect(bass).toMatchObject({ channel: PART_CHANNEL.bass, program: 33, msb: 0, lsb: 112, drums: false });
    expect(bass?.notes.map((n) => [n.pitch, n.start, n.length, n.velocity])).toEqual([
      [40, 960, 240, 70],
      [36, 3840, 480, 90],
      [43, 5280, 480, 80],
    ]);
  });
});

describe('importMidi', () => {
  it('converts any PPQ to 480 and splits a format 0 file by channel', () => {
    const events: MidiEvent[] = [
      trackNameEvent(0, 'Song'),
      tempoEvent(0, 90),
      timeSignatureEvent(0, 3, 4),
      { tick: 0, type: 'program', channel: 2, program: 40 },
      { tick: 0, type: 'noteOn', channel: 2, note: 60, velocity: 90 },
      { tick: 0, type: 'noteOn', channel: 9, note: 36, velocity: 110 },
      { tick: 48, type: 'noteOff', channel: 9, note: 36, velocity: 0 },
      { tick: 96, type: 'noteOff', channel: 2, note: 60, velocity: 0 },
      // Never closed: stops at the end of the track.
      { tick: 144, type: 'noteOn', channel: 2, note: 62, velocity: 80 },
      { tick: 192, type: 'meta', meta: 0x2f, data: new Uint8Array() },
    ];
    const imp = importMidi(writeMidi({ format: 0, ppq: 96, tracks: [events] }));
    expect(imp.ppq).toBe(96);
    expect(imp.tempo).toBe(90);
    expect(imp.beatsPerBar).toBe(3);
    expect(imp.lengthTicks).toBe(960);
    expect(imp.tracks.map((t) => [t.name, t.channel, t.program, t.drums])).toEqual([
      ['Song (channel 3)', 2, 40, false],
      ['Song (channel 10)', 9, 0, true],
    ]);
    expect(imp.tracks[0]?.notes.map((n) => [n.pitch, n.start, n.length])).toEqual([
      [60, 0, 480],
      [62, 720, 240],
    ]);
    expect(imp.tracks[1]?.notes.map((n) => [n.pitch, n.start, n.length])).toEqual([[36, 0, 240]]);
  });

  it('pairs overlapping notes of one pitch first-in, first-out', () => {
    const events: MidiEvent[] = [
      { tick: 0, type: 'noteOn', channel: 0, note: 60, velocity: 10 },
      { tick: 10, type: 'noteOn', channel: 0, note: 60, velocity: 20 },
      { tick: 20, type: 'noteOff', channel: 0, note: 60, velocity: 0 },
      { tick: 40, type: 'noteOff', channel: 0, note: 60, velocity: 0 },
    ];
    const imp = importMidi(writeMidi({ format: 0, ppq: 480, tracks: [events] }));
    expect(imp.tracks[0]?.notes.map((n) => [n.start, n.length, n.velocity])).toEqual([
      [0, 20, 10],
      [10, 30, 20],
    ]);
    expect(imp.tempo).toBe(120);
  });
});

describe('pan', () => {
  it('maps the ends and center exactly both ways', () => {
    expect([panToCc(-1), panToCc(0), panToCc(1)]).toEqual([0, 64, 127]);
    expect([ccToPan(0), ccToPan(64), ccToPan(127)]).toEqual([-1, 0, 1]);
    expect(ccToPan(panToCc(0.5))).toBeCloseTo(0.5, 1);
  });
});
