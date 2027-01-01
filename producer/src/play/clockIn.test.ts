import { describe, expect, it } from 'vitest';
import { CLOCK, CONTINUE, ClockFollower, SONG_POSITION, START, STOP, type ClockOutput } from './clockIn';

/** A follower with what it says written down. */
function setup() {
  const said: {
    tempo: number[];
    start: { beats: number; at: number; resumed: boolean }[];
    stops: number;
    beats: { beats: number; at: number }[];
    receiving: boolean[];
  } = {
    tempo: [],
    start: [],
    stops: 0,
    beats: [],
    receiving: [],
  };
  const out: ClockOutput = {
    tempo: (b) => said.tempo.push(b),
    start: (beats, at, resumed) => said.start.push({ beats, at, resumed }),
    stop: () => said.stops++,
    beat: (beats, at) => said.beats.push({ beats, at }),
    receiving: (on) => said.receiving.push(on),
  };
  return { f: new ClockFollower(out), said };
}

/** `n` clocks at `bpm` from `from` ms, each moved by jitter(i) ms. */
function clocks(f: ClockFollower, bpm: number, n: number, from = 0, jitter: (i: number) => number = () => 0, device = 'PSR-SX720'): number {
  const gap = 60000 / (bpm * 24);
  let t = from;
  for (let i = 0; i < n; i++) {
    t = from + i * gap;
    f.feed([CLOCK], t + jitter(i), device);
  }
  return t + gap;
}

describe('following the keyboard: the MIDI clock in', () => {
  it('reads the tempo from the clocks (128 BPM)', () => {
    const { f, said } = setup();
    clocks(f, 128, 48);
    expect(f.tempo()).toBe(128);
    expect(said.tempo[said.tempo.length - 1]).toBe(128);
  });

  it('is not thrown by jitter: clocks a few ms early or late keep the tempo steady', () => {
    const { f, said } = setup();
    // Up to ±3 ms of USB jitter (a pseudo-random but repeatable pattern).
    const jitter = (i: number) => ((i * 7919) % 13) / 2 - 3;
    clocks(f, 124, 24 * 16, 0, jitter);
    expect(f.tempo()).toBe(124);
    // Settled at once, not flickering between 123, 124 and 125.
    expect(said.tempo).toEqual([124]);
  });

  it('follows a tempo change on the keyboard within about a beat', () => {
    const { f, said } = setup();
    const t = clocks(f, 120, 48);
    clocks(f, 140, 48, t);
    expect(f.tempo()).toBe(140);
    expect(said.tempo).toContain(120);
  });

  it('starts on the first clock after Start, at that clock, from the top', () => {
    const { f, said } = setup();
    let t = clocks(f, 120, 24);
    f.feed([START], t - 5, 'PSR-SX720');
    expect(said.start).toHaveLength(0);
    f.feed([CLOCK], t, 'PSR-SX720');
    expect(said.start).toEqual([{ beats: 0, at: t, resumed: false }]);
    t = clocks(f, 120, 48, t + 60000 / (120 * 24));
    // A beat reported every sixteenth note while it runs.
    expect(said.beats.some((b) => b.beats === 1)).toBe(true);
    expect(said.beats.some((b) => b.beats === 0.25)).toBe(true);
    f.feed([STOP], t, 'PSR-SX720');
    expect(said.stops).toBe(1);
    expect(f.isRunning()).toBe(false);
  });

  it('goes on from the Song Position Pointer with Continue', () => {
    const { f, said } = setup();
    const t = clocks(f, 120, 24);
    // Bar 3 (8 beats = 32 sixteenths): F2, low 7 bits, high 7 bits.
    f.feed([SONG_POSITION, 32, 0], t, 'PSR-SX720');
    f.feed([CONTINUE], t + 1, 'PSR-SX720');
    f.feed([CLOCK], t + 2, 'PSR-SX720');
    expect(said.start).toEqual([{ beats: 8, at: t + 2, resumed: true }]);
    // A position far along (14 bits).
    const { f: g, said: s2 } = setup();
    g.feed([SONG_POSITION, 0, 1], 0);
    g.feed([CONTINUE], 1);
    g.feed([CLOCK], 2);
    expect(s2.start[0]!.beats).toBe(128 / 4);
  });

  it('Stop then Continue goes on from where it stopped', () => {
    const { f, said } = setup();
    f.feed([START], 0, 'k');
    const t = clocks(f, 120, 48, 1, () => 0, 'k');
    f.feed([STOP], t, 'k');
    f.feed([CONTINUE], t + 100, 'k');
    f.feed([CLOCK], t + 110, 'k');
    expect(said.start[1]).toEqual({ beats: 2, at: t + 110, resumed: true });
  });

  it('listens to one device at a time: a second clock is left alone', () => {
    const { f } = setup();
    clocks(f, 120, 36, 0, () => 0, 'A');
    clocks(f, 90, 36, 0, () => 0, 'B');
    expect(f.tempo()).toBe(120);
    expect(f.source).toBe('A');
  });

  it('notices the clock stopping (unplugged), and takes other messages as not its own', () => {
    const { f, said } = setup();
    clocks(f, 120, 30);
    expect(f.receiving(700)).toBe(true);
    f.check(5000);
    expect(f.receiving(5000)).toBe(false);
    expect(said.receiving).toEqual([true, false]);
    expect(f.feed([0x90, 60, 100], 0)).toBe(false);
    expect(f.feed([0xfe], 0)).toBe(false);
  });
});

describe('lining the beat up with the keyboard (Transport.followBeat)', () => {
  /** A transport playing Main A from `passStart`, the audio clock at `now` (only what followBeat reads). */
  async function playing(passStart: number, now: number) {
    const { Transport } = await import('./transport');
    const { blankStyle } = await import('../app/files');
    const t = new Transport();
    const style = { ...blankStyle(), tempo: 120 };
    t.setStyle(style);
    Object.assign(t, { ctx: { currentTime: now }, state: 'playing', section: 'mainA', mode: 'section', passStart });
    return t as unknown as { followBeat(b: number, at: number): number; passStart: number };
  }

  it('a big gap (the start) is closed at once; the place in the bar is what counts', async () => {
    // At 10.0 s the keyboard is on beat 0 of a bar; Lumora's bar began at 9.9 s (0.1 s ahead).
    const t = await playing(9.9, 10);
    expect(t.followBeat(0, 10)).toBeCloseTo(0.1);
    expect(t.passStart).toBeCloseTo(10);
    // A whole bar later on the keyboard's side changes nothing (2 s a bar at 120).
    expect(t.followBeat(4, 12)).toBe(0);
  });

  it('a small drift is taken up half at a time; a tiny one is left alone', async () => {
    const t = await playing(10.01, 10.5);
    // Keyboard on beat 1 (0.5 s into the bar) at 10.5: Lumora is 10 ms behind.
    expect(t.followBeat(1, 10.5)).toBeCloseTo(-0.005);
    expect(t.followBeat(1, 10.5)).toBeCloseTo(-0.0025);
    expect(t.followBeat(1, 10.5)).toBe(0);
  });

  it('does nothing while stopped', async () => {
    const t = await playing(0, 1);
    Object.assign(t, { state: 'stopped' });
    expect(t.followBeat(0, 1)).toBe(0);
  });
});
