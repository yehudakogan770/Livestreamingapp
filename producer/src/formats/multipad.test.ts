import { describe, expect, it } from 'vitest';
import { META, encodeText, writeMidi, type MidiEvent, type SoundMatch } from './midi';
import { PadFormatError, readPadBank, repairPadLayout, writePadBank } from './multipad';
import type { MultiPadBank } from '../model';

const text = (s: string, tick = 0): MidiEvent => ({ tick, type: 'meta', meta: META.text, data: encodeText(s) });
const name = (n: number, s: string) => text(`N${n}${s.padEnd(52, ' ')}`);

/** A bank laid out as the published description says (Tyros: format 1, 1920 ticks, texts in track 0, pads 1–4 on channels 1–4). */
function keyboardBank(extra: (pad: number) => MidiEvent[] = () => []): Uint8Array {
  const tracks: MidiEvent[][] = [
    [
      { tick: 0, type: 'meta', meta: META.trackName, data: encodeText('Pads') },
      text('CM1100'),
      text('RP1010'),
      name(1, 'Up Chords'),
      name(2, 'Bass Riff'),
      name(3, 'Beat'),
      name(4, 'Hit'),
    ],
  ];
  const voices: SoundMatch[] = [
    { msb: 0, lsb: 112, program: 81 },
    { msb: 0, lsb: 112, program: 38 },
    { msb: 127, lsb: 0, program: 0 },
    { msb: 127, lsb: 0, program: 0 },
  ];
  for (let p = 0; p < 4; p++) {
    const ch = p;
    const v = voices[p]!;
    const ev: MidiEvent[] = [
      { tick: 0, type: 'controller', channel: ch, controller: 0, value: v.msb },
      { tick: 0, type: 'controller', channel: ch, controller: 32, value: v.lsb },
      { tick: 0, type: 'program', channel: ch, program: v.program },
      { tick: 0, type: 'controller', channel: ch, controller: 7, value: 100 },
      ...extra(p),
    ];
    const pitches = p === 2 ? [36, 42, 38, 42] : p === 3 ? [49] : [60 + p, 64, 67, 71];
    pitches.forEach((pitch, i) => {
      ev.push({ tick: i * 1920, type: 'noteOn', channel: ch, note: pitch, velocity: 100 });
      ev.push({ tick: i * 1920 + 960, type: 'noteOff', channel: ch, note: pitch, velocity: 0 });
    });
    ev.push({ tick: 4 * 1920, type: 'meta', meta: META.endOfTrack, data: new Uint8Array() });
    tracks.push(ev);
  }
  return writeMidi({ format: 1, ppq: 1920, tracks });
}

const voiceFor = (m: SoundMatch | null, drums: boolean) => (m ? `kv-${m.msb}-${m.lsb}-${m.program}-${drums ? 17 : 0}` : 'none');
const lookup = (id: string): SoundMatch | undefined => {
  const m = /^kv-(\d+)-(\d+)-(\d+)-/.exec(id);
  return m ? { msb: Number(m[1]), lsb: Number(m[2]), program: Number(m[3]) } : undefined;
};

describe('Multi Pad banks', () => {
  it('reads the pads, their names, Chord Match and Repeat', () => {
    const { bank, layout } = readPadBank(keyboardBank(), 'Set', voiceFor);
    expect(bank.pads.map((p) => p?.name)).toEqual(['Up Chords', 'Bass Riff', 'Beat', 'Hit']);
    expect(bank.pads.map((p) => p?.chordMatch)).toEqual([true, true, false, false]);
    expect(bank.pads.map((p) => p?.repeat)).toEqual([true, false, true, false]);
    // A drum bank (MSB 127) plays as written.
    expect(bank.pads[2]!.follow).toBe('fixed');
    // 1920 ticks a quarter note become the app's 480; four beats long.
    expect(bank.pads[0]!.notes[1]).toMatchObject({ pitch: 64, start: 480, length: 240 });
    expect(bank.pads[0]!.length).toBe(4 * 480);
    expect(bank.pads[0]!.voice).toBe('kv-0-112-81-0');
    expect(bank.pads[0]!.volume).toBeCloseTo(100 / 127, 2);
    expect(layout).not.toBeNull();
    expect(layout!.channels).toEqual([0, 1, 2, 3]);
  });

  it('writes a bank back exactly the way the keyboard saved it', () => {
    const bytes = keyboardBank();
    const { bank, layout } = readPadBank(bytes, 'Set', voiceFor);
    const again = writePadBank(bank, layout!, lookup);
    expect([...again]).toEqual([...bytes]);
  });

  it('round-trips pads made in the app through the learned layout', () => {
    const { layout } = readPadBank(keyboardBank(), 'Set', voiceFor);
    const mine: MultiPadBank = {
      name: 'Mine',
      pads: [
        {
          name: 'Pluck',
          notes: [{ id: 'a', pitch: 72, start: 0, length: 120, velocity: 90 }],
          length: 960,
          voice: 'kv-0-0-5-0',
          follow: 'melody',
          repeat: true,
          chordMatch: true,
          volume: 0.5,
        },
        null,
        {
          name: 'Kick',
          notes: [{ id: 'b', pitch: 36, start: 0, length: 60, velocity: 127 }],
          length: 480,
          voice: 'kv-127-0-25-17',
          follow: 'fixed',
          repeat: true,
          chordMatch: true,
          volume: 1,
        },
        null,
      ],
    };
    const read = readPadBank(writePadBank(mine, layout!, lookup), 'Mine', voiceFor);
    expect(read.bank.pads[1]).toBeNull();
    expect(read.bank.pads[0]).toMatchObject({ name: 'Pluck', repeat: true, chordMatch: true, length: 960, voice: 'kv-0-0-5-0' });
    expect(read.bank.pads[0]!.notes).toMatchObject([{ pitch: 72, start: 0, length: 120, velocity: 90 }]);
    // A drum pad never has Chord Match on in the file.
    expect(read.bank.pads[2]).toMatchObject({ name: 'Kick', chordMatch: false, repeat: true, follow: 'fixed' });
    expect(read.bank.pads[0]!.volume).toBeCloseTo(0.5, 1);
    // The empty pads keep their channels (the pattern of the others).
    expect(read.layout?.channels ?? layout!.channels).toEqual([0, 1, 2, 3]);
  });

  it('keeps a layout stored on the device only when it is whole', () => {
    const { layout } = readPadBank(keyboardBank(), 'Set', voiceFor);
    expect(repairPadLayout(JSON.parse(JSON.stringify(layout)))).toEqual(layout);
    expect(repairPadLayout({ ...layout, channels: [0, 1] })).toBeNull();
    expect(repairPadLayout({ ...layout, texts: [] })).toBeNull();
    expect(repairPadLayout('nope')).toBeNull();
  });

  it('reads but does not learn from banks it could not write back exactly', () => {
    const sysex = keyboardBank((p) => (p === 1 ? [{ tick: 0, type: 'sysex', data: Uint8Array.from([0x43, 0x10, 0x4c, 0xf7]) }] : []));
    const r = readPadBank(sysex, 'S', voiceFor);
    expect(r.bank.pads[1]?.name).toBe('Bass Riff');
    expect(r.layout).toBeNull();
    expect(r.notLearned).toMatch(/System Exclusive/);
    // A block of the keyboard's own in front of the MIDI file (older models).
    const withHead = new Uint8Array([...new Uint8Array(128).fill(1), ...keyboardBank()]);
    const h = readPadBank(withHead, 'H', voiceFor);
    expect(h.bank.pads[0]?.name).toBe('Up Chords');
    expect(h.layout).toBeNull();
  });

  it('refuses files that are not pad banks', () => {
    const plain = writeMidi({ format: 1, ppq: 480, tracks: [[text('hello')], []] });
    expect(() => readPadBank(plain, 'x', voiceFor)).toThrow(PadFormatError);
    expect(() => readPadBank(new Uint8Array([1, 2, 3, 4, 5]), 'x', voiceFor)).toThrow(PadFormatError);
  });
});
