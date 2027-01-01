// Following the keyboard: MIDI clock in. The PSR-SX720 (with MIDI Clock set
// to send) sends 24 clocks a quarter note while its style or song plays,
// Start (FA) and Stop (FC) with its START/STOP button, and Continue (FB) and
// Song Position Pointer (F2) when its song goes on from a place.
//
// ClockFollower reads those messages (nothing else here knows about the
// app, so the tests feed it by hand): the tempo from the spacing of the
// clocks (a straight line fitted through the last beat or so of them, so a
// clock arriving a few milliseconds early or late moves nothing), Start and
// Continue on the first clock after them (the beat the keyboard starts on),
// Stop at once, and where in the song each clock falls, for keeping the
// beat lined up (play/follow.ts).

/** MIDI clocks a quarter note. */
export const CLOCKS_PER_QUARTER = 24;

export const CLOCK = 0xf8;
export const START = 0xfa;
export const CONTINUE = 0xfb;
export const STOP = 0xfc;
export const SONG_POSITION = 0xf2;

/** How many clocks the tempo is read from (two beats). */
const WINDOW = 48;
/** Clocks needed before a tempo is given (a beat). */
const MIN_CLOCKS = 24;
/** A change smaller than this (BPM) is jitter: the tempo shown stays. */
const HYSTERESIS = 0.75;
/** No clock for this long (ms): the keyboard stopped sending (or was unplugged). */
const LOST_MS = 1500;

export interface ClockOutput {
  /** The keyboard's tempo (quarter notes a minute, whole numbers), when it changes. */
  tempo(bpm: number): void;
  /** Start (from the top) or Continue (from `beats`, in quarter notes): on the first clock, at `atMs`. */
  start(beats: number, atMs: number, resumed: boolean): void;
  stop(): void;
  /** Every sixteenth note while running: the keyboard was at `beats` (quarter notes from the top) at `atMs`. */
  beat?(beats: number, atMs: number): void;
  /** Clock started or stopped arriving (shown by the tempo). */
  receiving?(on: boolean): void;
}

export class ClockFollower {
  /** Arrival times (ms) of the last clocks, for the tempo. */
  private times: number[] = [];
  private bpm: number | null = null;
  /** Where the keyboard is, in clocks from the top of its song (or style run). */
  private position = 0;
  /** Song Position Pointer: where Continue goes on from (clocks). */
  private pointer = 0;
  private running = false;
  /** Start or Continue heard; playing begins on the next clock. */
  private pending: 'start' | 'continue' | null = null;
  private lastClock = -Infinity;
  private live = false;
  /** The device sending the clock now (another device's clock is left alone until this one stops). */
  source: string | null = null;

  constructor(private out: ClockOutput) {}

  /** The tempo read from the clock (null: none yet). */
  tempo(): number | null {
    return this.bpm;
  }

  /** Clock is arriving now. */
  receiving(now: number): boolean {
    return this.live && now - this.lastClock < LOST_MS;
  }

  isRunning(): boolean {
    return this.running;
  }

  /** Forget everything (following turned off). */
  reset() {
    this.times = [];
    this.bpm = null;
    this.running = false;
    this.pending = null;
    this.position = 0;
    this.pointer = 0;
    this.source = null;
    this.setLive(false);
  }

  /** Check for a clock that went quiet (called now and then; the clock itself can't say it stopped). */
  check(now: number) {
    if (this.live && now - this.lastClock >= LOST_MS) {
      this.times = [];
      this.source = null;
      this.setLive(false);
    }
  }

  /**
   * One message (its bytes) from `device`, arrived at `atMs`
   * (performance.now() time). True when it was a clock message (taken).
   */
  feed(data: ArrayLike<number>, atMs: number, device = ''): boolean {
    const status = data[0] ?? 0;
    if (status !== CLOCK && status !== START && status !== CONTINUE && status !== STOP && status !== SONG_POSITION) return false;
    this.check(atMs);
    if (this.source !== null && device !== this.source) return true;
    switch (status) {
      case CLOCK:
        this.source = device;
        this.clock(atMs);
        break;
      case START:
        this.pending = 'start';
        this.pointer = 0;
        break;
      case CONTINUE:
        this.pending = 'continue';
        break;
      case STOP:
        this.pending = null;
        if (this.running) {
          this.running = false;
          this.pointer = this.position;
          this.out.stop();
        }
        break;
      case SONG_POSITION: {
        // Sixteenth notes from the top (14 bits, low 7 first); a sixteenth is 6 clocks. Taken only while stopped, as the spec says.
        if (this.running) break;
        const sixteenths = ((data[1] ?? 0) & 0x7f) | (((data[2] ?? 0) & 0x7f) << 7);
        this.pointer = sixteenths * 6;
        break;
      }
    }
    return true;
  }

  private clock(at: number) {
    // A long gap (the keyboard paused its clock): the tempo is read afresh.
    const last = this.times[this.times.length - 1];
    if (last !== undefined && this.bpm !== null && at - last > (3 * 60000) / (this.bpm * CLOCKS_PER_QUARTER) + 50) this.times = [];
    this.times.push(at);
    if (this.times.length > WINDOW) this.times.shift();
    this.lastClock = at;
    this.setLive(true);
    this.readTempo();
    if (this.pending) {
      const resumed = this.pending === 'continue';
      this.position = resumed ? this.pointer : 0;
      this.pending = null;
      this.running = true;
      this.out.start(this.position / CLOCKS_PER_QUARTER, at, resumed);
      this.out.beat?.(this.position / CLOCKS_PER_QUARTER, at);
      this.position++;
      return;
    }
    if (!this.running) return;
    if (this.position % 6 === 0) this.out.beat?.(this.position / CLOCKS_PER_QUARTER, at);
    this.position++;
  }

  /** The tempo: the slope of a line fitted through the clocks' arrival times (least squares), so jitter averages out. */
  private readTempo() {
    const n = this.times.length;
    if (n < MIN_CLOCKS) return;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < n; i++) {
      const y = this.times[i]!;
      sx += i;
      sy += y;
      sxx += i * i;
      sxy += i * y;
    }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    if (!(slope > 0)) return;
    const bpm = 60000 / (slope * CLOCKS_PER_QUARTER);
    if (bpm < 20 || bpm > 400) return;
    const shown = Math.round(bpm);
    if (this.bpm === null || (shown !== this.bpm && Math.abs(bpm - this.bpm) >= HYSTERESIS)) {
      this.bpm = shown;
      this.out.tempo(shown);
    }
  }

  private setLive(on: boolean) {
    if (on === this.live) return;
    this.live = on;
    this.out.receiving?.(on);
  }
}
