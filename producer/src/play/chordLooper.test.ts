import { describe, expect, it } from 'vitest';
import type { Chord } from '../model';
import { PPQ } from '../model';
import type { ChordSource } from './transport';
import { ChordLooper, beatTicksOf, type LooperClock } from './chordLooper';

const BAR = PPQ * 4;
const BEAT = PPQ;
const C: Chord = { root: 0, type: 'maj' };
const Am: Chord = { root: 9, type: 'min' };
const F: Chord = { root: 5, type: 'maj' };
const G: Chord = { root: 7, type: 'maj' };

/** A transport stand-in: the run's position, the chord held and the chord source. */
class FakeClock implements LooperClock {
  at: number | null = 0;
  run = 1;
  held: Chord = C;
  heard: Chord = C;
  source: ChordSource | null = null;
  runTick() {
    return this.at;
  }
  runId() {
    return this.run;
  }
  barTicks() {
    return BAR;
  }
  beatTicks() {
    return BEAT;
  }
  chord() {
    return this.heard;
  }
  setChord(c: Chord) {
    this.heard = c;
  }
  setSource(s: ChordSource | null) {
    this.source = s;
  }
  /** The left hand plays a chord. */
  play(c: Chord) {
    this.held = c;
    if (!this.source || !this.source.chordAt(this.at ?? 0)) this.heard = c;
  }
}

function setup(bars = 0) {
  const clock = new FakeClock();
  const looper = new ChordLooper(clock);
  looper.setBars(bars);
  /** Moves the run on to `tick`, ticking the looper every 1/8 beat as the app's interval does. */
  const go = (tick: number) => {
    for (let t = clock.at ?? 0; t <= tick; t += BEAT / 8) {
      clock.at = t;
      looper.tick();
    }
    clock.at = tick;
    looper.tick();
  };
  return { clock, looper, go };
}

describe('the Chord Looper', () => {
  it('records chords from the next bar line and loops them after a set number of bars', () => {
    const { clock, looper, go } = setup(2);
    go(BEAT * 2);
    looper.press();
    expect(looper.state).toBe('recording');
    expect(clock.source).toBe(looper);
    go(BAR); // The recording starts on bar 2.
    clock.play(Am);
    go(BAR + BEAT * 2 - 10); // Just before beat 3: kept on beat 3.
    clock.play(F);
    go(BAR * 2);
    clock.play(G);
    go(BAR * 3 - 1);
    expect(looper.state).toBe('recording');
    go(BAR * 3);
    expect(looper.state).toBe('looping');
    expect(looper.length).toBe(BAR * 2);
    expect(looper.loopBars()).toBe(2);
    expect(looper.chords.map((c) => [c.tick, c.chord.root])).toEqual([
      [0, 9],
      [BEAT * 2, 5],
      [BAR, 7],
    ]);
    // It plays back: whatever the left hand does now.
    clock.play(C);
    expect(looper.chordAt(BAR * 3)).toEqual(Am);
    expect(looper.chordAt(BAR * 3 + BEAT * 2)).toEqual(F);
    expect(looper.chordAt(BAR * 4)).toEqual(G);
    expect(looper.chordAt(BAR * 5 + 1)).toEqual(Am);
    go(BAR * 4 + 1);
    expect(clock.heard).toEqual(G);
  });

  it('ends an open recording at the bar line nearest the press and keeps whole bars', () => {
    const { clock, looper, go } = setup(0);
    looper.press(); // At the start: recording from bar 1.
    clock.play(Am);
    go(BAR);
    clock.play(F);
    go(BAR * 3 - BEAT / 4); // A moment early: it ends at that bar line.
    looper.press();
    expect(looper.state).toBe('looping');
    expect(looper.chordAt(BAR * 3 - BEAT / 4)).toBeNull(); // The hand still plays up to the bar line.
    go(BAR * 3);
    expect(looper.loopBars()).toBe(3);
    expect(looper.chordAt(BAR * 3)).toEqual(Am);
    expect(looper.chordAt(BAR * 4)).toEqual(F);
  });

  it('stops and starts looping from the next bar line, and Clear forgets the loop', () => {
    const { clock, looper, go } = setup(1);
    looper.press();
    clock.play(F);
    go(BAR);
    expect(looper.state).toBe('looping');
    looper.press();
    expect(looper.state).toBe('ready');
    expect(clock.source).toBeNull();
    expect(looper.chordAt(BAR * 2)).toBeNull();
    go(BAR * 2 + BEAT);
    looper.press();
    expect(looper.state).toBe('looping');
    expect(looper.chordAt(BAR * 2 + BEAT * 2)).toBeNull(); // Until the next bar line the hand still plays.
    expect(looper.chordAt(BAR * 3)).toEqual(F);
    looper.clear();
    expect(looper.state).toBe('off');
    expect(looper.chords).toEqual([]);
    expect(clock.source).toBeNull();
  });

  it('Section Reset starts the loop again from its first chord', () => {
    const { clock, looper, go } = setup(2);
    looper.press();
    clock.play(Am);
    go(BAR);
    clock.play(G);
    go(BAR * 2);
    expect(looper.state).toBe('looping');
    go(BAR * 3 + BEAT); // Bar 2 of the loop (G).
    expect(looper.chordAt(BAR * 3 + BEAT)).toEqual(G);
    looper.reset(BAR * 3 + BEAT);
    expect(looper.chordAt(BAR * 3 + BEAT)).toEqual(Am);
    expect(looper.chordAt(BAR * 4 + BEAT)).toEqual(G);
  });

  it('plays a loop from its first bar when the style starts again, and keeps whole bars when stopped mid-recording', () => {
    const { clock, looper, go } = setup(2);
    looper.press();
    clock.play(Am);
    go(BAR);
    clock.play(G);
    go(BAR * 2);
    // A new run of the style.
    clock.run = 2;
    clock.at = 0;
    looper.tick();
    expect(looper.chordAt(0)).toEqual(Am);
    expect(looper.chordAt(BAR)).toEqual(G);

    const b = setup(0);
    b.looper.press();
    b.clock.play(F);
    b.go(BAR + BEAT * 2); // A bar and a half.
    b.clock.at = null;
    b.looper.stopped();
    expect(b.looper.state).toBe('looping');
    expect(b.looper.loopBars()).toBe(1);

    const c = setup(0);
    c.looper.press();
    c.go(BEAT * 2); // Less than a bar: nothing kept.
    c.looper.stopped();
    expect(c.looper.state).toBe('off');
  });

  it('waits for the style to start, and leaving Play live stops the loop but keeps it', () => {
    const { clock, looper, go } = setup(1);
    clock.at = null;
    looper.press();
    expect(looper.state).toBe('armed');
    looper.tick();
    expect(looper.state).toBe('armed');
    clock.at = 0;
    clock.play(Am);
    go(BAR);
    expect(looper.state).toBe('looping');
    looper.leave();
    expect(looper.state).toBe('ready');
    expect(looper.chords.length).toBe(1);
    expect(beatTicksOf(8)).toBe(PPQ / 2);
  });
});
