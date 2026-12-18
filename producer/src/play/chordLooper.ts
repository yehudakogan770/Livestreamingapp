// The Chord Looper, as on the PSR-SX720 and Genos: while the style plays,
// record the chords the left hand plays over a few bars, then they repeat by
// themselves and the left hand is free (for the Left voice, a solo, or to
// rest). One button does it all, as on the keyboard:
//
//   Off        press: waits for the next bar line (or for the style to
//              start), then records.
//   Recording  press: stops at the next bar line and starts looping (with a
//              set number of bars, it stops and loops by itself).
//   Looping    press: stops looping (the loop is kept; press again to loop
//              it from the next bar line). Clear forgets it.
//
// Chord changes are kept on the nearest beat. Section Reset starts the loop
// again from its first chord. The loop's chords go to the transport ahead of
// time (ChordSource), so notes play in their chord exactly on the beat.

import type { Chord } from '../model';
import { PPQ } from '../model';
import { sameNotes } from '../theory/chordSpec';
import type { ChordSource } from './transport';

export type LooperState = 'off' | 'armed' | 'recording' | 'ready' | 'looping';

/** Bars a recording lasts: 0 is "until the button is pressed again". */
export const LOOPER_BARS = [0, 1, 2, 4, 8] as const;

export interface LoopChord {
  /** Ticks from the start of the loop. */
  tick: number;
  chord: Chord;
}

/** What the looper needs from the transport (the real one in the app, a fake in the tests). */
export interface LooperClock {
  /** Ticks of the playing's run now (null: not playing sections). */
  runTick(): number | null;
  runId(): number;
  barTicks(): number;
  beatTicks(): number;
  chord(): Chord;
  setChord(c: Chord): void;
  setSource(s: ChordSource | null): void;
}

export class ChordLooper implements ChordSource {
  state: LooperState = 'off';
  /** Bars to record (0: until pressed again). */
  bars = 0;
  /** The recorded loop. */
  chords: LoopChord[] = [];
  /** Its length in ticks. */
  length = 0;
  /** Where in the run recording starts, and where it ends (null: not known yet). */
  private recStart = 0;
  private recEnd: number | null = null;
  /** Where in the run the loop's first bar falls (any whole number of loops later too), and in which run. */
  private anchor = 0;
  private anchorRun = -1;
  /** Looping from this tick of the run on (the next bar line after the button). */
  private loopFrom = 0;
  private listeners = new Set<() => void>();

  constructor(private clock: LooperClock) {}

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit() {
    for (const l of this.listeners) l();
  }

  /** The loop's chord at `runTick` of the playing's run, or null where the left hand plays them. */
  chordAt(runTick: number): Chord | null {
    if (!this.chords.length || this.length <= 0) return null;
    if (this.state === 'recording') {
      if (this.recEnd === null || runTick < this.recEnd) return null;
    } else if (this.state !== 'looping') return null;
    // In a new run (the style started again) the loop plays from its first bar.
    const same = this.anchorRun === this.clock.runId();
    if (!same && this.state === 'recording') return null;
    const anchor = same ? this.anchor : 0;
    if (same && this.state === 'looping' && runTick < this.loopFrom) return null;
    const pos = (((runTick - anchor) % this.length) + this.length) % this.length;
    let at = this.chords[0]!.chord;
    for (const c of this.chords) if (c.tick <= pos + 1e-6) at = c.chord;
    return at;
  }

  /** The one button: record, end the recording, stop or start looping. */
  press() {
    const now = this.clock.runTick();
    const bar = this.clock.barTicks();
    switch (this.state) {
      case 'off':
        this.chords = [];
        this.length = 0;
        this.state = 'armed';
        if (now !== null) this.beginRecording(Math.ceil(now / bar - 0.02) * bar);
        break;
      case 'armed':
        this.state = 'off';
        break;
      case 'recording': {
        if (now === null || now < this.recStart) {
          // Not started yet: nothing recorded.
          this.state = 'off';
          this.chords = [];
          break;
        }
        // Ends at the nearest bar line still to come (just past one: that one), at least one bar long.
        const end = Math.max(this.recStart + bar, Math.ceil((now - this.clock.beatTicks() / 2) / bar) * bar);
        this.finish(end);
        break;
      }
      case 'looping':
        this.state = 'ready';
        break;
      case 'ready':
        if (now !== null) {
          this.reanchor(now);
          this.loopFrom = Math.ceil(now / bar - 0.02) * bar;
        } else this.loopFrom = 0;
        this.state = 'looping';
        break;
    }
    this.sync();
    this.emit();
  }

  /** Forget the loop. */
  clear() {
    this.state = 'off';
    this.chords = [];
    this.length = 0;
    this.recEnd = null;
    this.sync();
    this.emit();
  }

  setBars(bars: number) {
    this.bars = (LOOPER_BARS as readonly number[]).includes(bars) ? bars : 0;
    if (this.state === 'recording' && this.bars) this.recEnd = this.recStart + this.bars * this.clock.barTicks();
    this.emit();
  }

  /** The bars of the loop (or recorded so far). */
  loopBars(): number {
    const bar = this.clock.barTicks();
    if (this.state === 'recording') {
      const now = this.clock.runTick();
      return now === null ? 0 : Math.max(0, Math.ceil((now - this.recStart) / bar));
    }
    return Math.round(this.length / bar);
  }

  /** Section Reset: the loop (or the recording) starts again from here. */
  reset(runTick: number) {
    if (this.state === 'recording') {
      this.chords = [];
      this.recStart = runTick;
      this.recEnd = this.bars ? runTick + this.bars * this.clock.barTicks() : null;
      this.record(this.clock.chord(), runTick);
    } else if (this.state === 'looping') {
      this.anchor = runTick;
      this.anchorRun = this.clock.runId();
      this.loopFrom = runTick;
    }
    this.emit();
  }

  /** The style stopped: a recording keeps the whole bars it has (or is forgotten); a loop waits for the next start. */
  stopped() {
    if (this.state === 'recording') {
      // Stopped before the recording ended: the whole bars played make the loop.
      const bars = Math.floor(((this.lastTick ?? this.recStart) - this.recStart) / this.clock.barTicks() + 1e-6);
      if (bars >= 1 && this.chords.length) this.finish(this.recStart + bars * this.clock.barTicks());
      else {
        this.state = 'off';
        this.chords = [];
        this.length = 0;
      }
    }
    if (this.state === 'armed') this.recStart = 0;
    this.sync();
    this.emit();
  }

  /** Leaving Play live: nothing waits or records, and the loop stops (it is kept, ready to loop again). */
  leave() {
    if (this.state === 'recording') this.stopped();
    if (this.state === 'armed') this.state = 'off';
    if (this.state === 'looping') this.state = 'ready';
    this.sync();
    this.emit();
  }

  /** Each moment while active (about 50 times a second): record chord changes, end a recording, play the loop's chords. */
  tick() {
    const now = this.clock.runTick();
    if (now === null) return;
    // A new run (the style started again): recording starts at its start, a loop plays from its first bar.
    if (this.state === 'armed') {
      this.beginRecording(Math.ceil(now / this.clock.barTicks() - 0.02) * this.clock.barTicks());
      this.emit();
    }
    if (this.state === 'looping' && this.anchorRun !== this.clock.runId()) {
      this.anchor = 0;
      this.anchorRun = this.clock.runId();
      this.loopFrom = 0;
    }
    if (this.state === 'recording') {
      if (now >= this.recStart) {
        this.lastTick = now;
        const last = this.chords[this.chords.length - 1];
        if (!last || !sameNotes(last.chord, this.clock.chord())) this.record(this.clock.chord(), now);
      }
      if (this.recEnd !== null && now >= this.recEnd) {
        this.finish(this.recEnd);
        this.emit();
      }
    }
    // Looping: the chord heard is the loop's (notes already went out in it; this moves held notes and the chord shown).
    const c = this.chordAt(now);
    if (c && !sameNotes(c, this.clock.chord())) this.clock.setChord(c);
  }
  private lastTick: number | null = null;

  private beginRecording(at: number) {
    this.state = 'recording';
    this.recStart = at;
    this.recEnd = this.bars ? at + this.bars * this.clock.barTicks() : null;
    this.anchor = at;
    this.anchorRun = this.clock.runId();
    this.chords = [{ tick: 0, chord: this.clock.chord() }];
    this.length = this.bars ? this.bars * this.clock.barTicks() : 0;
    this.lastTick = null;
  }

  /** A chord played at `runTick`: kept on the nearest beat (a chord just before the loop starts counts as its first). */
  private record(chord: Chord, runTick: number) {
    const beat = this.clock.beatTicks();
    const tick = Math.max(0, Math.round((runTick - this.recStart) / beat) * beat);
    if (this.recEnd !== null && this.recStart + tick >= this.recEnd) return;
    // A later chord on the same beat takes its place.
    this.chords = this.chords.filter((c) => c.tick < tick);
    const prev = this.chords[this.chords.length - 1];
    if (!prev || !sameNotes(prev.chord, chord)) this.chords.push({ tick, chord });
    if (!this.chords.length) this.chords.push({ tick: 0, chord });
  }

  private finish(end: number) {
    this.recEnd = end;
    this.length = Math.max(this.clock.barTicks(), end - this.recStart);
    this.chords = this.chords.filter((c) => c.tick < this.length);
    if (!this.chords.length || this.chords[0]!.tick > 0) this.chords.unshift({ tick: 0, chord: this.chords[0]?.chord ?? this.clock.chord() });
    this.anchor = this.recStart;
    this.loopFrom = end;
    this.state = 'looping';
  }

  private reanchor(now: number) {
    // Start the loop from its first bar at the next bar line.
    const bar = this.clock.barTicks();
    this.anchor = Math.ceil(now / bar - 0.02) * bar;
    this.anchorRun = this.clock.runId();
  }

  /** The transport takes the loop's chords while recording (after its end) and looping. */
  private sync() {
    this.clock.setSource(this.state === 'recording' || this.state === 'looping' ? this : null);
  }

  /** What the button says. */
  label(): string {
    switch (this.state) {
      case 'off':
        return 'Chord Looper';
      case 'armed':
        return 'Waiting to record';
      case 'recording':
        return 'Recording chords';
      case 'looping':
        return 'Looping chords';
      case 'ready':
        return 'Loop ready';
    }
  }
}

/** A beat in ticks for a meter (quarter-note beats in 4/4, eighths in 6/8). */
export function beatTicksOf(beatUnit: number): number {
  return (PPQ * 4) / beatUnit;
}
