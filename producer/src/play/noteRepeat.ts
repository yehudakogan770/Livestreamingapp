// Note repeat on the drum pads (as on an MPC): while a pad or drum key is
// held, it strikes again and again at the chosen rate (1/8 to 1/32,
// straight or triplet). The first hit sounds the moment it is pressed; the
// next ones fall on the beat's grid, locked to the style while it plays (and
// recorded with it while recording), running free from the first press at
// the style's tempo while it is stopped. Several held pads repeat together.
//
// Hits are scheduled a little ahead on the audio clock, as the transport
// and the arpeggiator schedule theirs.

import type { Track } from '../model';
import { ROLL_RATES, rollTicks, type RollRate } from '../theory/roll';
import { transport } from './transport';

const AHEAD = 0.1;
const TICK_MS = 20;

export interface RepeatSettings {
  on: boolean;
  rate: RollRate;
}

const KEY = 'producer.noteRepeat';

function readSettings(): RepeatSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<RepeatSettings> | null;
    const rate = v && (ROLL_RATES as readonly string[]).includes(v.rate as string) ? (v.rate as RollRate) : '1/16';
    // Always off when the page opens: a pad held by habit should strike once.
    return { on: false, rate };
  } catch {
    return { on: false, rate: '1/16' };
  }
}

let settings: RepeatSettings = typeof localStorage === 'undefined' ? { on: false, rate: '1/16' } : readSettings();
const listeners = new Set<() => void>();

export function repeatSettings(): RepeatSettings {
  return settings;
}

/** Turn note repeat on or off, or choose its rate. Turned off, held pads stop repeating. */
export function setRepeat(patch: Partial<RepeatSettings>) {
  settings = { ...settings, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify({ rate: settings.rate }));
  } catch {
    // Not kept (private window): it still works for this visit.
  }
  if (!settings.on) padRepeat.allOff();
  for (const l of listeners) l();
}

export function onRepeatChange(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Where the repeats go: the audio clock, the beat to lock to, and the hits themselves. */
export interface RepeatOutput {
  /** The audio clock now (null before there is one). */
  now(): number | null;
  /** Resolves once the audio clock runs (the first press starts it). */
  ready(): Promise<unknown>;
  /** The style's beat while it plays (when tick 0 is heard, a tick's length); null when stopped. */
  clock(): { origin: number; tickSec: number } | null;
  /** Seconds a tick lasts at the style's tempo (running free). */
  tickSec(): number;
  /** The first hit, played by hand now (recorded as played). */
  first(track: Track, pitch: number, velocity: number): void;
  /** A repeat at `when` lasting `dur` seconds (recorded exactly where it falls). */
  hit(track: Track, pitch: number, velocity: number, when: number, dur: number): void;
}

interface Held {
  track: Track;
  velocity: number;
  /** The earliest time its next repeat may sound (audio clock). */
  next: number;
}

export class NoteRepeat {
  private held = new Map<number, Held>();
  /** Pressed while the audio was still starting. */
  private pending = new Set<number>();
  private timer: ReturnType<typeof setInterval> | undefined;
  /** The grid while running free (set at the first press). */
  private free: { origin: number; tickSec: number } | null = null;

  constructor(
    private out: RepeatOutput,
    private rate: () => RollRate,
  ) {}

  /** Keys held now. */
  keys(): number[] {
    return [...this.held.keys()];
  }

  /** A pad or key pressed: it sounds now, then repeats until let go. */
  down(track: Track, pitch: number, velocity: number) {
    this.out.first(track, pitch, velocity);
    const now = this.out.now();
    if (now === null) {
      this.pending.add(pitch);
      void this.out.ready().then(() => {
        const at = this.out.now();
        if (this.pending.delete(pitch) && at !== null) this.hold(track, pitch, velocity, at);
      });
      return;
    }
    this.hold(track, pitch, velocity, now);
  }

  private hold(track: Track, pitch: number, velocity: number, now: number) {
    const g = this.grid(now);
    // The next repeat no sooner than half a step after the press (no double hit on a press just before the grid).
    this.held.set(pitch, { track, velocity, next: now + (rollTicks(this.rate()) * g.tickSec) / 2 });
    if (this.timer === undefined) this.timer = setInterval(() => this.pump(), TICK_MS);
    this.pump();
  }

  up(pitch: number) {
    this.pending.delete(pitch);
    this.held.delete(pitch);
    if (!this.held.size) this.halt();
  }

  /** Stop every repeat (note repeat turned off, the panic button). */
  allOff() {
    this.pending.clear();
    this.held.clear();
    this.halt();
  }

  private halt() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.free = null;
  }

  private grid(now: number) {
    const c = this.out.clock();
    if (c) return c;
    if (!this.free) this.free = { origin: now, tickSec: this.out.tickSec() };
    return this.free;
  }

  /** Schedule the repeats of the next AHEAD seconds. */
  pump() {
    const now = this.out.now();
    if (now === null || !this.held.size) return;
    const g = this.grid(now);
    const step = rollTicks(this.rate());
    const stepSec = step * g.tickSec;
    for (const [pitch, h] of this.held) {
      const from = Math.max(h.next, now);
      let k = Math.ceil(((from - g.origin) / g.tickSec - 1e-6) / step);
      for (let guard = 0; guard < 64; guard++, k++) {
        const at = g.origin + k * stepSec;
        if (at > now + AHEAD) break;
        this.out.hit(h.track, pitch, h.velocity, at, Math.max(0.01, stepSec / 2));
        h.next = at + stepSec / 2;
      }
    }
  }
}

/** The pads' and drum keys' note repeat (one for the page). */
export const padRepeat = new NoteRepeat(
  {
    now: () => (transport.ctx?.state === 'running' ? transport.ctx.currentTime : null),
    ready: () => transport.start(),
    clock: () => transport.arpClock(),
    tickSec: () => transport.styleTickSec(),
    first: (track, pitch, velocity) => void transport.hit(track, pitch, velocity),
    hit: (track, pitch, velocity, when, dur) => void transport.arpNote(track, pitch, velocity, when, dur),
  },
  () => settings.rate,
);

/** True when a drum part's pads and keys repeat while held. */
export function repeating(track: Pick<Track, 'part'> | null | undefined): boolean {
  return settings.on && !!track && track.part.startsWith('rhythm');
}
