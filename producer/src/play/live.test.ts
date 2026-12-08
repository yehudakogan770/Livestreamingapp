import { describe, expect, it } from 'vitest';
import { HAND_CHANNEL, Hands, canSyncStop, handOf, yamahaName, type HandsOutput } from './live';
import { defaultLivePanel, type Chord, type LivePanel } from '../model';
import { chordName } from '../theory/chords';

/** Fake output: notes played and stopped, the chord, the style starting and stopping. */
function setup(patch: Partial<LivePanel> = {}) {
  const log = {
    on: [] as { channel: string; voice: string; pitch: number; id: number }[],
    off: [] as number[],
    chord: { root: 0, type: 'maj' } as Chord,
    playing: false,
    starts: 0,
    stops: 0,
    mixes: new Map<string, { mute: boolean; volume: number }>(),
  };
  let n = 0;
  const out: HandsOutput = {
    note(channel, voice, pitch) {
      const id = ++n;
      log.on.push({ channel, voice, pitch, id });
      return { stop: () => log.off.push(id) };
    },
    now: () => 0,
    mix: (ch, m) => log.mixes.set(ch, m),
    chord: () => log.chord,
    setChord: (c) => (log.chord = c),
    playing: () => log.playing,
    start: () => {
      log.starts++;
      log.playing = true;
    },
    stop: () => {
      log.stops++;
      log.playing = false;
    },
  };
  const h = new Hands(out);
  h.setPanel({ ...defaultLivePanel(), ...patch });
  return { h, log };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('split routing', () => {
  it('puts the split key (F#2, MIDI 54) and below in the left hand', () => {
    const p = defaultLivePanel();
    expect(p.split).toBe(54);
    expect(yamahaName(54)).toBe('F#2');
    expect(yamahaName(60)).toBe('C3');
    expect(handOf(54, p)).toBe('left');
    expect(handOf(55, p)).toBe('right');
    expect(handOf(30, { ...p, fullKeyboard: true })).toBe('right');
  });

  it('plays Right 1 and Right 2 layered above the split, with their octaves', () => {
    const { h, log } = setup({
      right1: { on: true, voice: 'piano', volume: 0.8, octave: 0 },
      right2: { on: true, voice: 'strings', volume: 0.5, octave: 1 },
    });
    h.down(72, 100);
    expect(log.on.map((x) => [x.channel, x.voice, x.pitch])).toEqual([
      [HAND_CHANNEL.right1, 'piano', 72],
      [HAND_CHANNEL.right2, 'strings', 84],
    ]);
    // The chord does not change from the right hand.
    expect(chordName(log.chord)).toBe('C');
  });

  it('reads the chord from the left hand and plays the Left voice when on', () => {
    const { h, log } = setup({ left: { on: true, voice: 'pad', volume: 0.6, octave: 0 } });
    h.down(43, 90); // G
    h.down(47, 90); // B
    h.down(50, 90); // D
    expect(chordName(log.chord)).toBe('G');
    expect(log.on.every((x) => x.channel === HAND_CHANNEL.left)).toBe(true);
    expect(log.on).toHaveLength(3);
  });

  it('plays nothing on a voice that is off (and mixes it muted)', () => {
    const { h, log } = setup();
    h.down(40, 90);
    expect(log.on).toHaveLength(0);
    expect(log.mixes.get(HAND_CHANNEL.left)?.mute).toBe(true);
    expect(log.mixes.get(HAND_CHANNEL.right1)?.mute).toBe(false);
  });

  it('with Full Keyboard, every key plays the right voices and makes no chord', () => {
    const { h, log } = setup({ fullKeyboard: true });
    h.down(40, 90);
    h.down(43, 90);
    h.down(47, 90);
    expect(log.on.every((x) => x.channel === HAND_CHANNEL.right1)).toBe(true);
    expect(chordName(log.chord)).toBe('C');
  });

  it('with AI Full Keyboard, reads the chord from both hands', () => {
    const { h, log } = setup({ fingering: 'ai-full-keyboard' });
    h.down(45, 90); // A in the left hand
    h.down(60, 90);
    h.down(64, 90);
    h.down(69, 90);
    expect(chordName(log.chord)).toBe('Am');
  });

  it('follows the fingering type (Single Finger)', () => {
    const { h, log } = setup({ fingering: 'single-finger' });
    h.down(46, 90); // Bb, black, left of C
    h.down(48, 90); // C
    expect(chordName(log.chord)).toBe('Cm');
  });
});

describe('sustain', () => {
  it('the pedal holds right-hand notes until it comes up', async () => {
    const { h, log } = setup();
    h.setPedal(true);
    h.down(72, 100);
    h.up(72);
    await flush();
    expect(log.off).toHaveLength(0);
    h.setPedal(false);
    await flush();
    expect(log.off).toEqual([1]);
  });

  it('does not hold the left hand', async () => {
    const { h, log } = setup({ left: { on: true, voice: 'pad', volume: 0.6, octave: 0 } });
    h.setPedal(true);
    h.down(40, 100);
    h.up(40);
    await flush();
    expect(log.off).toEqual([1]);
  });

  it('a key played again while held gives way to the new note', async () => {
    const { h, log } = setup();
    h.setSustainButton(true);
    h.down(72, 100);
    h.up(72);
    h.down(72, 100);
    await flush();
    expect(log.off).toEqual([1]);
    h.up(72);
    h.setSustainButton(false);
    await flush();
    expect(log.off).toEqual([1, 2]);
  });

  it('the screen button works like the pedal', async () => {
    const { h, log } = setup();
    h.setSustainButton(true);
    expect(h.sustaining()).toBe(true);
    h.down(80, 100);
    h.up(80);
    await flush();
    expect(log.off).toHaveLength(0);
    h.setSustainButton(false);
    await flush();
    expect(log.off).toHaveLength(1);
  });
});

describe('Sync Start and Sync Stop', () => {
  it('Sync Start starts the style on the first left-hand chord, once', () => {
    const { h, log } = setup();
    h.setSyncStart(true);
    h.down(72, 100); // the right hand does not start it
    expect(log.starts).toBe(0);
    h.down(48, 90);
    h.down(52, 90);
    h.down(43, 90);
    expect(chordName(log.chord)).toBe('C');
    expect(log.starts).toBe(1);
    expect(h.syncStart).toBe(false);
  });

  it('with no split, any key starts it', () => {
    const { h, log } = setup({ fullKeyboard: true });
    h.setSyncStart(true);
    h.down(72, 100);
    expect(log.starts).toBe(1);
  });

  it('Sync Stop stops when the left hand lets go, and the next chord starts it again', () => {
    const { h, log } = setup();
    h.setSyncStop(true);
    h.down(41, 90);
    h.down(45, 90);
    h.down(48, 90);
    expect(log.starts).toBe(1);
    expect(chordName(log.chord)).toBe('F');
    h.up(41);
    h.up(45);
    expect(log.stops).toBe(0);
    h.up(48);
    expect(log.stops).toBe(1);
    h.down(43, 90);
    h.down(47, 90);
    h.down(50, 90);
    expect(log.starts).toBe(2);
    expect(chordName(log.chord)).toBe('G');
  });

  it('Sync Stop is not available with Full Keyboard or AI Full Keyboard', () => {
    expect(canSyncStop({ fullKeyboard: true, fingering: 'fingered' })).toBe(false);
    expect(canSyncStop({ fullKeyboard: false, fingering: 'ai-full-keyboard' })).toBe(false);
    const { h } = setup({ fingering: 'ai-full-keyboard' });
    h.setSyncStop(true);
    expect(h.syncStop).toBe(false);
  });

  it('a chord button starts a style waiting for Sync Start', () => {
    const { h, log } = setup();
    h.setSyncStart(true);
    h.chordButton({ root: 7, type: '7' });
    expect(log.starts).toBe(1);
    expect(chordName(log.chord)).toBe('G7');
  });
});
