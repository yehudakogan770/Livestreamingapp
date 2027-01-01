import { describe, expect, it } from 'vitest';
import { MidiMap, controlName, encoderSteps, readControl, type MapSettings, type Target } from './midiLearn';
import { MidiOut } from './midiOut';

/** A map with a knob (0–1), a mute (toggle), an FX pad (while held) and a trigger, all fakes. */
function setup(initial: Partial<MapSettings> = {}) {
  const v = { knob: 0.5, mute: 0, pad: 0, pressed: 0 };
  const saved: MapSettings[] = [];
  const targets: Record<string, Target> = {
    'mix.bass.volume': { kind: 'knob', name: 'Bass volume', get: () => v.knob, set: (x) => (v.knob = x) },
    'mix.bass.mute': { kind: 'button', name: 'Bass mute', button: 'toggle', get: () => v.mute, set: (x) => (v.mute = x) },
    'fx.rep8': { kind: 'button', name: 'Repeat 1/8', button: 'momentary', get: () => v.pad, set: (x) => (v.pad = x) },
    'section.mainB': { kind: 'trigger', name: 'Main B', set: () => v.pressed++ },
  };
  let n = 0;
  const map = new MidiMap({
    target: (id) => targets[id] ?? null,
    load: () => ({ mappings: [], takeover: false, ...initial }),
    save: (s) => saved.push(s),
    newId: () => `m${n++}`,
  });
  return { map, v, saved };
}

const cc = (ch: number, n: number, val: number) => [0xb0 | ch, n, val];
const on = (ch: number, n: number, vel = 100) => [0x90 | ch, n, vel];
const off = (ch: number, n: number) => [0x80 | ch, n, 64];

describe('MIDI learn', () => {
  it('reads the messages a control sends', () => {
    expect(readControl(cc(0, 21, 64))).toEqual({ kind: 'cc', channel: 0, number: 21, value: 64, release: false });
    expect(readControl(on(9, 36, 0))?.release).toBe(true);
    expect(readControl(off(9, 36))?.release).toBe(true);
    expect(readControl([0xc2, 4])).toEqual({ kind: 'pc', channel: 2, number: 4, value: 127, release: false });
    expect(readControl([0xf8])).toBeNull();
    expect(controlName({ kind: 'note', channel: 9, number: 60 })).toBe('Note C3, ch. 10');
    expect(controlName({ kind: 'pc', channel: 0, number: 0 })).toBe('Program 1, ch. 1');
  });

  it('learns the first CC moved for a knob, then drives it (absolute)', () => {
    const { map, v, saved } = setup();
    map.learn('mix.bass.volume');
    // A note pressed while waiting for a knob is not taken as its control.
    expect(map.handle(on(0, 60), 'Pad')).toBe(true);
    expect(map.mappings()).toHaveLength(0);
    expect(map.handle(cc(0, 21, 10), 'Pad')).toBe(true);
    expect(map.learning).toBeNull();
    expect(map.mappings()[0]).toMatchObject({ device: 'Pad', kind: 'cc', channel: 0, number: 21, target: 'mix.bass.volume', mode: 'absolute' });
    expect(saved.length).toBeGreaterThan(0);
    map.handle(cc(0, 21, 127), 'Pad');
    expect(v.knob).toBe(1);
    map.handle(cc(0, 21, 0), 'Pad');
    expect(v.knob).toBe(0);
  });

  it('keeps mappings per device: the same CC on another device does nothing', () => {
    const { map, v } = setup();
    map.learn('mix.bass.volume');
    map.handle(cc(0, 21, 10), 'Pad');
    expect(map.handle(cc(0, 21, 127), 'PSR-SX720')).toBe(false);
    expect(v.knob).toBe(0.5);
  });

  it('never learns the sustain pedal (CC 64 stays the sustain)', () => {
    const { map } = setup();
    map.learn('mix.bass.volume');
    expect(map.handle(cc(0, 64, 127), 'PSR-SX720')).toBe(false);
    expect(map.learning).toBe('mix.bass.volume');
    expect(map.mappings()).toHaveLength(0);
  });

  it('reads endless encoders (three ways of sending steps)', () => {
    expect(encoderSteps(1, 'relative')).toBe(1);
    expect(encoderSteps(127, 'relative')).toBe(-1);
    expect(encoderSteps(3, 'relative')).toBe(3);
    expect(encoderSteps(65, 'relative-offset')).toBe(1);
    expect(encoderSteps(63, 'relative-offset')).toBe(-1);
    expect(encoderSteps(1, 'relative-signed')).toBe(1);
    expect(encoderSteps(65, 'relative-signed')).toBe(-1);
    const { map, v } = setup();
    map.learn('mix.bass.volume');
    map.handle(cc(0, 30, 1), 'Enc');
    map.update(map.mappings()[0]!.id, { mode: 'relative' });
    for (let i = 0; i < 16; i++) map.handle(cc(0, 30, 1), 'Enc');
    expect(v.knob).toBeCloseTo(0.5 + 16 / 128);
    for (let i = 0; i < 200; i++) map.handle(cc(0, 30, 127), 'Enc');
    expect(v.knob).toBe(0);
  });

  it('soft takeover: a knob does nothing until it reaches the value shown', () => {
    const { map, v } = setup({ takeover: true });
    map.learn('mix.bass.volume');
    map.handle(cc(0, 21, 5), 'Pad');
    v.knob = 0.5;
    // The knob is at the bottom: moving it up to below 0.5 changes nothing (no jump).
    map.handle(cc(0, 21, 10), 'Pad');
    map.handle(cc(0, 21, 40), 'Pad');
    expect(v.knob).toBe(0.5);
    // Passing the value picks it up.
    map.handle(cc(0, 21, 70), 'Pad');
    expect(v.knob).toBeCloseTo(70 / 127);
    map.handle(cc(0, 21, 20), 'Pad');
    expect(v.knob).toBeCloseTo(20 / 127);
    // Changed with the mouse meanwhile: picked up again before it moves.
    v.knob = 0.9;
    map.handle(cc(0, 21, 25), 'Pad');
    expect(v.knob).toBe(0.9);
    map.handle(cc(0, 21, 115), 'Pad');
    expect(v.knob).toBeCloseTo(115 / 127);
  });

  it('buttons: toggle by default for a mute, while held for an FX pad; a note, a CC or a program', () => {
    const { map, v } = setup();
    map.learn('mix.bass.mute');
    map.handle(on(9, 36), 'Pad');
    expect(map.mappings()[0]).toMatchObject({ kind: 'note', number: 36, button: 'toggle' });
    map.handle(on(9, 36), 'Pad');
    map.handle(off(9, 36), 'Pad');
    expect(v.mute).toBe(1);
    map.handle(on(9, 36), 'Pad');
    map.handle(on(9, 36, 0), 'Pad');
    expect(v.mute).toBe(0);

    map.learn('fx.rep8');
    // The release of the press that was learned is not the control.
    map.handle(cc(0, 80, 127), 'Pad');
    expect(map.mappings()[1]).toMatchObject({ kind: 'cc', number: 80, button: 'momentary' });
    map.handle(cc(0, 80, 127), 'Pad');
    expect(v.pad).toBe(1);
    map.handle(cc(0, 80, 0), 'Pad');
    expect(v.pad).toBe(0);
    // Changed to Toggle in the Mappings panel.
    map.update(map.mappings()[1]!.id, { button: 'toggle' });
    map.handle(cc(0, 80, 127), 'Pad');
    map.handle(cc(0, 80, 0), 'Pad');
    expect(v.pad).toBe(1);

    map.learn('section.mainB');
    map.handle([0xc0, 5], 'PSR-SX720');
    map.handle([0xc0, 5], 'PSR-SX720');
    expect(v.pressed).toBe(1);
  });

  it('one control does one thing: learned again, it moves to the new target', () => {
    const { map } = setup();
    map.learn('mix.bass.volume');
    map.handle(cc(0, 21, 10), 'Pad');
    map.learn('fx.rep8');
    map.handle(cc(0, 21, 127), 'Pad');
    expect(map.mappings()).toHaveLength(1);
    expect(map.mappings()[0]!.target).toBe('fx.rep8');
  });

  it('remove, clear and undo', () => {
    const { map } = setup();
    map.learn('mix.bass.volume');
    map.handle(cc(0, 21, 10), 'Pad');
    map.learn('fx.rep8');
    map.handle(on(0, 40), 'Other');
    map.remove(map.mappings()[0]!.id);
    expect(map.mappings()).toHaveLength(1);
    map.restore();
    expect(map.mappings()).toHaveLength(2);
    map.clear('Pad');
    expect(map.mappings().map((m) => m.device)).toEqual(['Other']);
    map.clear();
    expect(map.mappings()).toHaveLength(0);
    map.restore();
    expect(map.mappings()).toHaveLength(1);
  });

  it('a mapped note does not also play; unmapped messages go on as before', () => {
    const { map } = setup();
    map.learn('section.mainB');
    map.handle(on(9, 48), 'Pad');
    expect(map.handle(on(9, 48), 'Pad')).toBe(true);
    expect(map.handle(on(0, 60), 'PSR-SX720')).toBe(false);
  });
});

describe('sending the clock and following one never go together (no loop)', () => {
  it('turning one on turns the other off, and no clock is sent while following', () => {
    const sent: number[][] = [];
    const m = new MidiOut({
      now: () => 0,
      every: () => () => {},
      load: () => ({ output: 'K', playThrough: false, alsoLocal: false, sendClock: true, followClock: false }),
      save: () => {},
    });
    m.attach({
      outputs: { values: () => [{ name: 'K', send: (d: number[] | Uint8Array) => void sent.push([...d]) }][Symbol.iterator]() },
      inputs: { values: () => [][Symbol.iterator]() },
    } as never);
    m.update({ followClock: true });
    expect(m.state().settings).toMatchObject({ followClock: true, sendClock: false });
    m.startClock(120);
    expect(sent.filter((d) => d[0] === 0xf8 || d[0] === 0xfa)).toHaveLength(0);
    m.update({ sendClock: true });
    expect(m.state().settings).toMatchObject({ followClock: false, sendClock: true });
  });
});

describe('messages from a keyboard plugged in (play/input.ts)', () => {
  it('clock goes to the follower only while "Follow the keyboard" is on', async () => {
    const { onMessage } = await import('./input');
    const { clockIn, setFollowing } = await import('./follow');
    const feed = (n: number, from: number) => {
      for (let i = 0; i < n; i++) onMessage({ data: new Uint8Array([0xf8]), timeStamp: from + i * (60000 / (125 * 24)) }, 'PSR-SX720');
    };
    setFollowing(false);
    feed(48, 0);
    expect(clockIn.tempo()).toBeNull();
    setFollowing(true);
    feed(48, 5000);
    expect(clockIn.tempo()).toBe(125);
    setFollowing(false);
    expect(clockIn.tempo()).toBeNull();
  });

  it('a learned control is taken before it plays; the sustain pedal still holds the right hand', async () => {
    const { onMessage, hands } = await import('./input');
    const { midiMap } = await import('./learnTargets');
    midiMap.learn('transport.stop');
    onMessage({ data: new Uint8Array([0xb0, 64, 127]), timeStamp: 0 }, 'PSR-SX720');
    expect(hands.sustaining()).toBe(true);
    onMessage({ data: new Uint8Array([0xb0, 64, 0]), timeStamp: 0 }, 'PSR-SX720');
    expect(midiMap.learning).toBe('transport.stop');
    onMessage({ data: new Uint8Array([0x99, 40, 100]), timeStamp: 0 }, 'Pads');
    expect(midiMap.mappings().some((m) => m.device === 'Pads' && m.kind === 'note' && m.number === 40 && m.target === 'transport.stop')).toBe(true);
    midiMap.clear();
  });
});
