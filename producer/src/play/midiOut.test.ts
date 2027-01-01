import { describe, expect, it } from 'vitest';
import {
  CLOCK,
  MidiOut,
  START,
  STOP,
  VoiceLearner,
  allOffBytes,
  clockInterval,
  mixBytes,
  noteOffBytes,
  noteOnBytes,
  voiceBytes,
  type MidiAccessLike,
  type MidiOutSettings,
  type MidiOutputLike,
} from './midiOut';
import type { NoteHandle, SoundEngine } from '../audio/types';
import type { Track } from '../model';
import { keyboardVoiceId } from '../audio/keyboardVoice';

class FakeOutput implements MidiOutputLike {
  sent: { data: number[]; at: number | undefined }[] = [];
  constructor(readonly name: string) {}
  send(data: number[] | Uint8Array, at?: number) {
    this.sent.push({ data: [...data], at });
  }
}

function setup(settings: Partial<MidiOutSettings> = {}) {
  let now = 1000;
  const timers = new Set<() => void>();
  const out = new FakeOutput('Digital Keyboard');
  const saved: MidiOutSettings[] = [];
  const m = new MidiOut({
    now: () => now,
    every: (fn) => {
      timers.add(fn);
      return () => timers.delete(fn);
    },
    load: () => ({ output: 'Digital Keyboard', playThrough: false, alsoLocal: false, sendClock: false, followClock: false, ...settings }),
    save: (s) => saved.push(s),
  });
  const access: MidiAccessLike = {
    outputs: { values: () => [out as MidiOutputLike, new FakeOutput('Other')][Symbol.iterator]() },
    inputs: { values: () => [][Symbol.iterator]() },
    onstatechange: null,
  };
  m.attach(access);
  const advance = (ms: number) => {
    const end = now + ms;
    while (now < end) {
      now = Math.min(end, now + 10);
      for (const t of [...timers]) t();
    }
  };
  return { m, out, advance, saved, timers, at: () => now };
}

describe('MIDI messages', () => {
  it('note on and off', () => {
    expect(noteOnBytes(8, 36, 100)).toEqual([0x98, 36, 100]);
    expect(noteOnBytes(15, 200, 0)).toEqual([0x9f, 127, 1]);
    expect(noteOffBytes(10, 60)).toEqual([0x8a, 60, 64]);
  });

  it('bank select MSB, LSB, then program change', () => {
    expect(voiceBytes(11, { msb: 8, lsb: 0, program: 41 })).toEqual([
      [0xbb, 0, 8],
      [0xbb, 32, 0],
      [0xcb, 41],
    ]);
    expect(voiceBytes(8, { msb: 127, lsb: 0, program: 25 })[0]).toEqual([0xb8, 0, 127]);
  });

  it('mix and all notes off', () => {
    expect(mixBytes(12, { volume: 1, pan: 0, reverb: 0 })).toEqual([
      [0xbc, 7, 127],
      [0xbc, 10, 64],
      [0xbc, 91, 0],
    ]);
    expect(allOffBytes(9)).toEqual([
      [0xb9, 64, 0],
      [0xb9, 123, 0],
    ]);
    expect(allOffBytes(9, true)).toContainEqual([0xb9, 120, 0]);
  });

  it('clock interval: 24 a beat', () => {
    expect(clockInterval(120)).toBeCloseTo(500 / 24, 6);
    expect(clockInterval(60)).toBeCloseTo(1000 / 24, 6);
    expect(clockInterval(Number.NaN)).toBeCloseTo(500 / 24, 6);
  });
});

describe('Learn', () => {
  it('reads the voice chosen on the keyboard: bank MSB, LSB, program', () => {
    const l = new VoiceLearner();
    expect(l.feed([0xb0, 0, 8])).toBeNull();
    expect(l.feed([0xb0, 32, 3])).toBeNull();
    expect(l.feed([0xf8])).toBeNull();
    expect(l.feed([0x90, 60, 100])).toBeNull();
    expect(l.feed([0xc0, 41])).toEqual({ channel: 0, msb: 8, lsb: 3, program: 41 });
    // Each channel keeps its own bank; a program change alone uses the last bank of its channel.
    expect(l.feed([0xc1, 5])).toEqual({ channel: 1, msb: 0, lsb: 0, program: 5 });
    expect(l.feed([0xc0, 7])).toEqual({ channel: 0, msb: 8, lsb: 3, program: 7 });
    expect(l.feed([])).toBeNull();
  });
});

describe('MidiOut', () => {
  it('connects the output chosen before, by name', () => {
    const { m } = setup();
    expect(m.connected()).toBe(true);
    expect(m.state().outputs).toEqual(['Digital Keyboard', 'Other']);
    m.choose('');
    expect(m.connected()).toBe(false);
  });

  it('times notes, sends them a little ahead, and moves an off that comes earlier', () => {
    const { m, out, advance } = setup();
    const n = m.note(8, 36, 100, 1100);
    n.stop(1300);
    expect(out.sent).toEqual([]);
    advance(70);
    expect(out.sent).toEqual([{ data: [0x98, 36, 100], at: 1100 }]);
    // Stopped earlier (Stop pressed): the planned off is dropped.
    n.stop(1200);
    advance(400);
    expect(out.sent.slice(1)).toEqual([{ data: [0x88, 36, 64], at: 1200 }]);
  });

  it('retriggers a key played again while it sounds, and lets go only after the last', () => {
    const { m, out, advance } = setup();
    m.note(11, 60, 90, 1000).stop(1500);
    m.note(11, 60, 80, 1200).stop(1300);
    advance(600);
    expect(out.sent.map((s) => [s.data, s.at])).toEqual([
      [[0x9b, 60, 90], 1000],
      [[0x8b, 60, 64], 1200],
      [[0x9b, 60, 80], 1200],
      [[0x8b, 60, 64], 1500],
    ]);
  });

  it('chooses a voice once per channel', () => {
    const { m, out } = setup();
    m.selectVoice(13, { msb: 0, lsb: 0, program: 89 }, { volume: 0.8, pan: 0, reverb: 0.2 });
    m.selectVoice(13, { msb: 0, lsb: 0, program: 89 }, { volume: 0.8, pan: 0, reverb: 0.2 });
    expect(out.sent.map((s) => s.data)).toEqual([[0xbd, 0, 0], [0xbd, 32, 0], [0xcd, 89], ...mixBytes(13, { volume: 0.8, pan: 0, reverb: 0.2 })]);
  });

  it('sends Start, then 24 clocks a beat at the tempo, then Stop', () => {
    const { m, out, advance } = setup({ sendClock: true });
    m.startClock(120, 1010);
    advance(1000);
    const clocks = out.sent.filter((s) => s.data[0] === CLOCK);
    expect(out.sent[0]!.data).toEqual([START]);
    expect(out.sent[0]!.at!).toBeLessThan(clocks[0]!.at!);
    expect(clocks[0]!.at).toBe(1010);
    // One beat (500 ms at 120) is 24 clocks.
    expect(clocks[24]!.at!).toBeCloseTo(1510, 6);
    for (let i = 1; i < clocks.length; i++) expect(clocks[i]!.at! - clocks[i - 1]!.at!).toBeCloseTo(500 / 24, 6);
    m.stopClock();
    expect(out.sent.at(-1)!.data).toEqual([STOP]);
    const count = out.sent.length;
    advance(500);
    expect(out.sent.length).toBe(count);
  });

  it('sends no clock unless asked to', () => {
    const { m, out, advance } = setup();
    m.startClock(120);
    advance(200);
    expect(out.sent).toEqual([]);
  });

  it('panic: every part channel cut, pending notes dropped', () => {
    const { m, out, advance } = setup();
    m.note(8, 36, 100, 1500);
    m.panic();
    advance(1000);
    const cc = out.sent.map((s) => s.data);
    expect(cc.filter((d) => d[1] === 123)).toHaveLength(8);
    expect(cc.filter((d) => d[1] === 120)).toHaveLength(8);
    expect(cc.some((d) => (d[0]! & 0xf0) === 0x90)).toBe(false);
  });
});

describe('wrapEngine', () => {
  const track = (part: Track['part'], voice: string): Track =>
    ({
      id: part,
      part,
      name: part,
      voice,
      follow: part.startsWith('rhythm') ? 'fixed' : 'chord',
      volume: 0.8,
      pan: 0,
      reverb: 0.2,
      mute: false,
      solo: false,
    }) as Track;

  function fakeEngine() {
    const played: string[] = [];
    const engine: SoundEngine = {
      ctx: { currentTime: 0 } as BaseAudioContext,
      sounds: () => [],
      sound: () => undefined,
      noteOn: (t, s, p): NoteHandle => {
        played.push(`${t}:${s}:${p}`);
        return { stop() {} };
      },
      play: () => undefined,
      mix: () => undefined,
      master: () => undefined,
      silence: () => undefined,
      preload: () => undefined,
      ready: async () => undefined,
    };
    return { engine, played };
  }

  it('plays a part set to a keyboard voice on the keyboard, with its exact bank and program', () => {
    const { m, out, advance } = setup();
    const kv = keyboardVoiceId({ msb: 8, lsb: 2, program: 48, kind: 'Strings' });
    const tracks = [track('pad', kv), track('bass', 's-bass-finger')];
    const { engine, played } = fakeEngine();
    const e = m.wrapEngine(engine, (id) => tracks.find((t) => t.id === id));
    e.noteOn('pad', kv, 60, 100, 0.05).stop(0.5);
    e.noteOn('bass', 's-bass-finger', 36, 100, 0.05).stop(0.5);
    advance(700);
    const data = out.sent.map((s) => s.data);
    // Pad: channel 14 (0-based 13), bank 8/2, program 48; Lumora's own sound off.
    expect(data.slice(0, 3)).toEqual([
      [0xbd, 0, 8],
      [0xbd, 32, 2],
      [0xcd, 48],
    ]);
    expect(data).toContainEqual([0x9d, 60, 100]);
    expect(data).toContainEqual([0x8d, 60, 64]);
    expect(played).toEqual(['bass:s-bass-finger:36']);
    // The bass is not sent (Play through the keyboard is off).
    expect(data.some((d) => (d[0]! & 15) === 10)).toBe(false);
  });

  it("play through the keyboard: a glide plays each pitch it reaches, and a drum key's layer is not sent", () => {
    const { m, out, advance } = setup({ playThrough: true });
    const tracks = [track('bass', 's-edm-808'), track('rhythm1', 's-kit-standard')];
    const { engine, played } = fakeEngine();
    const e = m.wrapEngine(engine, (id) => tracks.find((t) => t.id === id));
    e.play('bass', 's-edm-808', 36, 100, 0.1, 0.8, undefined, { bends: [{ at: 0.4, semis: 7, time: 0.1 }] });
    e.play('rhythm1', 's-kit-standard', 38, 110, 0.1, 0.1);
    e.play('rhythm1', 's-kit-808', 39, 110, 0.11, 0.1, undefined, { layer: true, gain: 0.5 });
    advance(1200);
    const data = out.sent.map((s) => s.data);
    // The bass: 36 until the slide, then 43 to the end.
    expect(data).toContainEqual([0x9a, 36, 100]);
    expect(data).toContainEqual([0x8a, 36, 64]);
    expect(data).toContainEqual([0x9a, 43, 100]);
    expect(data).toContainEqual([0x8a, 43, 64]);
    const on36 = out.sent.find((s) => s.data[0] === 0x9a && s.data[1] === 36)!;
    const off36 = out.sent.find((s) => s.data[0] === 0x8a && s.data[1] === 36)!;
    const on43 = out.sent.find((s) => s.data[0] === 0x9a && s.data[1] === 43)!;
    expect(off36.at).toBeLessThanOrEqual(on43.at!);
    expect(on43.at! - on36.at!).toBeCloseTo(300, -1);
    // The snare once (its layer only in Lumora's own sound, which is off here).
    expect(data.filter((d) => d[0] === 0x98)).toEqual([[0x98, 38, 110]]);
    expect(played).toEqual([]);
  });

  it('plays the nearest built-in sound when no keyboard is connected', () => {
    const { m, out } = setup({ output: '' });
    const kv = keyboardVoiceId({ msb: 8, lsb: 2, program: 48, kind: 'Strings' });
    const tracks = [track('pad', kv)];
    const { engine, played } = fakeEngine();
    const e = m.wrapEngine(engine, (id) => tracks.find((t) => t.id === id));
    e.noteOn('pad', kv, 60, 100, 0.05);
    expect(out.sent).toEqual([]);
    // The engine is given the keyboard voice's id; the bank plays its nearest sound for it.
    expect(played).toEqual([`pad:${kv}:60`]);
  });

  it("play through the keyboard: every part, with its sound's keyboard match; Lumora's sound too when asked", () => {
    const { m, out, advance } = setup({ playThrough: true, alsoLocal: true });
    const tracks = [track('rhythm1', 's-kit-standard')];
    const { engine, played } = fakeEngine();
    const e = m.wrapEngine(engine, (id) => tracks.find((t) => t.id === id));
    e.play('rhythm1', 's-kit-standard', 36, 110, 0.1, 0.1);
    advance(300);
    const data = out.sent.map((s) => s.data);
    expect(data[0]).toEqual([0xb8, 0, 127]);
    expect(data).toContainEqual([0x98, 36, 110]);
    expect(played).toEqual(['rhythm1:s-kit-standard:36']);
    e.silence();
    expect(out.sent.map((s) => s.data)).toContainEqual([0xb8, 123, 0]);
  });

  it("play through the keyboard: sends the drum part's Drum Setup once after its kit, and again on a new start", () => {
    const { m, out, advance } = setup({ playThrough: true });
    const drums = { ...track('rhythm1', 's-kit-standard'), drumLevel: { 38: 100 }, drumSetup: { 38: { coarse: -3 } } } as Track;
    const tracks = [drums];
    const { engine } = fakeEngine();
    const e = m.wrapEngine(engine, (id) => tracks.find((t) => t.id === id));
    m.started(0);
    e.play('rhythm1', 's-kit-standard', 38, 110, 0.1, 0.1);
    e.play('rhythm1', 's-kit-standard', 38, 110, 0.3, 0.1);
    advance(600);
    const data = out.sent.map((x) => x.data);
    // Kit first (bank 127/0, program), then the NRPNs on channel 9 (0-based 8): level 0x1A key 38 = 100, pitch coarse 0x18 key 38 = 64 - 3.
    const nrpn = data.filter((d) => d[0] === 0xb8 && (d[1] === 99 || d[1] === 98 || d[1] === 6));
    expect(nrpn).toEqual([
      [0xb8, 99, 0x1a],
      [0xb8, 98, 38],
      [0xb8, 6, 100],
      [0xb8, 99, 0x18],
      [0xb8, 98, 38],
      [0xb8, 6, 61],
    ]);
    const firstNrpn = data.findIndex((d) => d[0] === 0xb8 && d[1] === 99);
    expect(data.findIndex((d) => d[0] === 0xc8)).toBeLessThan(firstNrpn);
    expect(data.findIndex((d) => d[0] === 0x98)).toBeGreaterThan(firstNrpn);
    // Played again: sent once more, before its first note.
    m.started(1);
    e.play('rhythm1', 's-kit-standard', 38, 110, 1.1, 0.1);
    advance(600);
    expect(out.sent.map((x) => x.data).filter((d) => d[0] === 0xb8 && d[1] === 99)).toHaveLength(4);
  });

  it('sends nothing for a drum part with no Drum Setup, or with no keyboard', () => {
    const { m, out, advance } = setup({ playThrough: true });
    const tracks = [track('rhythm1', 's-kit-standard')];
    const { engine } = fakeEngine();
    const e = m.wrapEngine(engine, (id) => tracks.find((t) => t.id === id));
    e.play('rhythm1', 's-kit-standard', 36, 110, 0.1, 0.1);
    advance(300);
    expect(out.sent.some((x) => x.data[1] === 99)).toBe(false);
  });
});
