// Playing the Multi Pads (app/multiPad.ts), as on the keyboard: a pad starts
// when pressed (on the next beat while the style plays, so it lands in
// time), plays once or over and over (Repeat), and with Chord Match on its
// notes follow the chord heard now. Pressing a repeating pad again stops it;
// a pad that plays once starts again from the top. Notes are scheduled a
// little ahead on the audio clock, as the transport schedules the style.

import { PPQ, type Chord, type MultiPad } from '../model';
import { padPitch } from '../app/multiPad';
import type { TrackMix } from '../audio/types';

/** What the player needs from the app (the transport, in the app; stand-ins in the tests). */
export interface PadOut {
  /** The audio clock now (null: the audio hasn't started). */
  now(): number | null;
  /** Start the audio (from a tap). */
  start(): Promise<void>;
  note(channel: string, voice: string, pitch: number, velocity: number, when: number, dur: number): void;
  mix(channel: string, mix: TrackMix): void;
  /** The style's beat while it plays (when tick 0 is heard, a tick's length); null when stopped. */
  clock(): { origin: number; tickSec: number } | null;
  /** A tick's length at the style's tempo. */
  tickSec(): number;
  /** The chord heard now. */
  chord(): Chord;
}

/** The mixer channel of pad `i` (a name no track uses). */
export const PAD_CHANNEL = ['__pad-1', '__pad-2', '__pad-3', '__pad-4'] as const;

/** Seconds of notes scheduled ahead. */
const AHEAD = 0.12;
const TICK_MS = 25;

interface Running {
  pad: MultiPad;
  /** Audio time of the pad's tick 0 in this pass. */
  start: number;
  tickSec: number;
  /** Ticks of this pass already scheduled. */
  to: number;
  /** Audio time the last note scheduled ends (a pad that plays once is over then). */
  end: number;
}

export class PadPlayer {
  private running = new Map<number, Running>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private listeners = new Set<() => void>();

  constructor(private out: PadOut) {}

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit() {
    for (const l of this.listeners) l();
  }

  /** The pads playing now (0–3). */
  playing(): number[] {
    return [...this.running.keys()].sort();
  }

  isPlaying(i: number): boolean {
    return this.running.has(i);
  }

  /** Pad `i` pressed: starts it (a repeating pad playing stops; a pad that plays once starts again). */
  async press(i: number, pad: MultiPad | null) {
    if (!pad || !pad.notes.length) return;
    if (this.running.has(i) && pad.repeat) {
      this.stop(i);
      return;
    }
    await this.out.start();
    const now = this.out.now();
    if (now === null) return;
    this.begin(i, pad, now);
  }

  /** Start pad `i` at audio time `now` (the next beat while the style plays). */
  begin(i: number, pad: MultiPad, now: number) {
    const clock = this.out.clock();
    const tickSec = clock?.tickSec ?? this.out.tickSec();
    let start = now + 0.02;
    if (clock) {
      const beat = PPQ * clock.tickSec;
      const beats = Math.ceil((now + 0.01 - clock.origin) / beat);
      start = Math.max(start, clock.origin + beats * beat);
    }
    this.out.mix(PAD_CHANNEL[i] ?? `__pad-${i + 1}`, { volume: pad.volume, pan: 0, reverb: 0.15, mute: false });
    this.running.set(i, { pad, start, tickSec, to: 0, end: start });
    if (!this.timer) this.timer = setInterval(() => this.pump(), TICK_MS);
    this.pump();
    this.emit();
  }

  /** Stop pad `i` (its notes already sounding ring out). */
  stop(i: number) {
    if (!this.running.delete(i)) return;
    if (!this.running.size) this.halt();
    this.emit();
  }

  /** Stop every pad (the pads' Stop button, the style's Stop). */
  stopAll() {
    if (!this.running.size) return;
    this.running.clear();
    this.halt();
    this.emit();
  }

  private halt() {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Schedule what is due; pads that played once and are over are let go. */
  pump(nowArg?: number) {
    const now = nowArg ?? this.out.now();
    if (now === null) return;
    const until = now + AHEAD;
    let changed = false;
    for (const [i, r] of this.running) {
      const channel = PAD_CHANNEL[i] ?? `__pad-${i + 1}`;
      for (let guard = 0; guard < 64; guard++) {
        const toTick = Math.min(r.pad.length, (until - r.start) / r.tickSec);
        if (toTick > r.to) {
          const chord = this.out.chord();
          for (const n of r.pad.notes) {
            if (n.start < r.to || n.start >= toTick) continue;
            const pitch = padPitch(r.pad, n.pitch, chord);
            if (pitch === null) continue;
            const when = r.start + n.start * r.tickSec;
            const dur = Math.max(0.02, Math.min(n.length, r.pad.length - n.start) * r.tickSec);
            this.out.note(channel, r.pad.voice, pitch, n.velocity, when, dur);
            r.end = Math.max(r.end, when + dur);
          }
          r.to = toTick;
        }
        if (r.to < r.pad.length) break;
        if (!r.pad.repeat) break;
        // The next pass.
        r.start += r.pad.length * r.tickSec;
        r.to = 0;
      }
      if (!r.pad.repeat && r.to >= r.pad.length && now >= r.start + r.pad.length * r.tickSec) {
        this.running.delete(i);
        changed = true;
      }
    }
    if (!this.running.size) this.halt();
    if (changed) this.emit();
  }
}
