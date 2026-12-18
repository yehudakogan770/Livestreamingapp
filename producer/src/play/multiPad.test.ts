import { describe, expect, it } from 'vitest';
import type { Chord, MultiPad } from '../model';
import { PadPlayer, type PadOut } from './multiPad';

function setup(clock: { origin: number; tickSec: number } | null = null) {
  const notes: { channel: string; pitch: number; when: number; dur: number }[] = [];
  let now = 1;
  let chord: Chord = { root: 0, type: 'maj7' };
  const out: PadOut = {
    now: () => now,
    start: async () => {},
    note: (channel, _voice, pitch, _v, when, dur) => notes.push({ channel, pitch, when, dur }),
    mix: () => {},
    clock: () => clock,
    // 120 beats a minute.
    tickSec: () => 0.5 / 480,
    chord: () => chord,
  };
  const player = new PadPlayer(out);
  return {
    player,
    notes,
    at: (t: number) => {
      now = t;
      player.pump(t);
    },
    setChord: (c: Chord) => (chord = c),
  };
}

const pad = (over: Partial<MultiPad> = {}): MultiPad => ({
  name: 'P',
  notes: [
    { id: 'a', pitch: 64, start: 0, length: 240, velocity: 100 },
    { id: 'b', pitch: 67, start: 480, length: 240, velocity: 100 },
  ],
  length: 960,
  voice: 's-pro-grand',
  follow: 'chord',
  repeat: false,
  chordMatch: false,
  volume: 0.8,
  ...over,
});

describe('Multi Pad player', () => {
  it('plays a pad once, then lets it go', () => {
    const t = setup();
    t.player.begin(0, pad(), 1);
    for (let x = 1; x < 3; x += 0.05) t.at(x);
    expect(t.notes.map((n) => n.pitch)).toEqual([64, 67]);
    expect(t.notes[1]!.when - t.notes[0]!.when).toBeCloseTo(0.5, 5);
    expect(t.notes[0]!.channel).toBe('__pad-1');
    expect(t.player.playing()).toEqual([]);
  });

  it('repeats until stopped, and follows the chord with Chord Match', () => {
    const t = setup();
    t.setChord({ root: 9, type: 'min' });
    t.player.begin(2, pad({ repeat: true, chordMatch: true }), 1);
    for (let x = 1; x < 3.05; x += 0.05) t.at(x);
    // Four passes of a second each fit in two seconds plus the look-ahead.
    expect(t.notes.length).toBeGreaterThanOrEqual(4);
    expect(t.notes.every((n) => n.pitch % 12 === 0 || n.pitch % 12 === 4 || n.pitch % 12 === 9)).toBe(true);
    expect(t.player.isPlaying(2)).toBe(true);
    t.player.stop(2);
    const count = t.notes.length;
    t.at(4);
    expect(t.notes.length).toBe(count);
  });

  it('starts on the next beat while the style plays', () => {
    const t = setup({ origin: 0, tickSec: 0.5 / 480 });
    t.player.begin(0, pad(), 1.1);
    t.at(1.45);
    expect(t.notes[0]!.when).toBeCloseTo(1.5, 5);
  });

  it('pressing a repeating pad again stops it', async () => {
    const t = setup();
    await t.player.press(1, pad({ repeat: true }));
    expect(t.player.isPlaying(1)).toBe(true);
    await t.player.press(1, pad({ repeat: true }));
    expect(t.player.isPlaying(1)).toBe(false);
    t.player.stopAll();
  });
});
