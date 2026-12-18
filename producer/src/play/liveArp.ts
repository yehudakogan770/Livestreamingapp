// The arpeggiator played live: keys held on the on-screen piano, a keyboard
// plugged in or the computer's keys become steps at the arpeggiator's rate.
// While the style plays, the steps lock to its beat (and are recorded with
// it); stopped, they run free from the first key at the style's tempo.
//
// Steps are scheduled a little ahead on the audio clock, as the transport
// schedules the style's notes, so they stay exact while the screen is busy.

import { ArpStepper, rateTicks, stepTime, type ArpSettings, type HeldKey } from '../theory/arp';

/** How far ahead steps are scheduled (seconds), how often (ms), and how late a first step may still start at once (seconds). */
const AHEAD = 0.1;
const TICK_MS = 20;
const LATE = 0.04;

/** A beat grid: when tick 0 is heard (audio clock seconds) and how long a tick lasts. */
export interface ArpClock {
  origin: number;
  tickSec: number;
}

export interface ArpOutput {
  /** The audio clock now (seconds); null before there is one. */
  now(): number | null;
  /** The settings now (null: the arpeggiator was turned off, so it stops). */
  settings(): ArpSettings | null;
  /** The style's beat while it plays; null when stopped. */
  clock(): ArpClock | null;
  /** Seconds a tick lasts at the style's tempo (running free). */
  tickSec(): number;
  /** Sound a step's note at `when` for `dur` seconds. */
  play(pitch: number, velocity: number, when: number, dur: number): void;
}

/** Step `k` of a grid (any whole number, also below 0): ticks from tick 0. */
function stepAt(k: number, step: number, swing: number): number {
  const pair = Math.floor(k / 2);
  return pair * 2 * step + stepTime(((k % 2) + 2) % 2, step, swing);
}

export class LiveArp {
  /** Keys held down now. */
  private pressed = new Map<number, HeldKey>();
  /** With Latch: the keys that keep playing after they are let go. */
  private latched = new Map<number, HeldKey>();
  private order = 0;
  private stepper = new ArpStepper(Date.now() % 100000);
  private timer: ReturnType<typeof setInterval> | undefined;
  /** When the last step was heard (audio clock); null before the first. */
  private lastAt: number | null = null;
  /** The grid while running free. */
  private free: ArpClock | null = null;
  private listeners = new Set<() => void>();

  constructor(private out: ArpOutput) {}

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit() {
    for (const l of this.listeners) l();
  }

  /** The keys being arpeggiated (held, or latched). */
  keys(): number[] {
    return this.active()
      .map((k) => k.pitch)
      .sort((a, b) => a - b);
  }

  /** True while it plays (keys held or latched). */
  running(): boolean {
    return this.timer !== undefined;
  }

  private active(): HeldKey[] {
    return [...(this.out.settings()?.latch ? this.latched : this.pressed).values()];
  }

  down(pitch: number, velocity: number) {
    const s = this.out.settings();
    if (!s) return;
    // With Latch, a new chord after every key was let go takes the place of the one playing.
    if (this.pressed.size === 0) this.latched.clear();
    const key = { pitch, velocity, order: this.order++ };
    this.pressed.set(pitch, key);
    this.latched.set(pitch, key);
    this.start();
    this.emit();
  }

  up(pitch: number) {
    this.pressed.delete(pitch);
    if (!this.out.settings()?.latch) this.latched.delete(pitch);
    this.emit();
  }

  /** Latch was turned off: what is no longer held stops. */
  unlatch() {
    this.latched = new Map(this.pressed);
    this.emit();
  }

  /** Stop everything (the arpeggiator turned off, the part changed, the panic button). */
  allOff() {
    this.pressed.clear();
    this.latched.clear();
    this.halt();
    this.emit();
  }

  private halt() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.lastAt = null;
    this.free = null;
    this.stepper.reset();
  }

  private start() {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => this.pump(), TICK_MS);
    this.pump();
  }

  /** The grid the steps follow now: the style's beat, else the free one (started at the first step). */
  private grid(now: number): ArpClock {
    const c = this.out.clock();
    if (c) return c;
    if (!this.free) this.free = { origin: now, tickSec: this.out.tickSec() };
    return this.free;
  }

  private pump() {
    const s = this.out.settings();
    const now = this.out.now();
    if (now === null) return;
    if (!s) {
      this.allOff();
      return;
    }
    const step = rateTicks(s.rate);
    for (let guard = 0; guard < 64; guard++) {
      const held = this.active();
      if (!held.length) {
        // Every key let go: stop; the next key starts the pattern over.
        this.halt();
        return;
      }
      const g = this.grid(now);
      // The next step of the grid after the last one heard (the first: the step now, or the next).
      const after = this.lastAt === null ? now - LATE : this.lastAt + 0.001;
      const tick = (after - g.origin) / g.tickSec;
      let k = Math.floor(tick / step) - 2;
      while (stepAt(k, step, s.swing) < tick) k++;
      const at = Math.max(now, g.origin + stepAt(k, step, s.swing) * g.tickSec);
      if (at > now + AHEAD) return;
      const span = (stepAt(k + 1, step, s.swing) - stepAt(k, step, s.swing)) * g.tickSec;
      const dur = Math.max(0.01, span * Math.min(1, Math.max(0.05, s.gate)));
      for (const key of this.stepper.next(held, s.mode, s.octaves)) this.out.play(key.pitch, key.velocity, at, dur);
      this.lastAt = at;
    }
  }
}
