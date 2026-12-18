// Capture MIDI's memory: every note played on the keys, the pads, a MIDI
// keyboard or Play live's hands is kept here, recording or not (the last
// few minutes; app/capture.ts turns the last take into notes). The
// transport tells it each note with its place on the bar grid of the
// playing (the bars since Play was pressed), or, while stopped, with the
// time it was played (the first note then starts the first bar).
//
// A take ends where the playing stopped or started again, or after a long
// rest: a new note after it begins the next take.

import type { SectionId } from '../model';
import type { TakeNote } from '../app/capture';

/** A note as the transport tells it. */
export interface HeardNote {
  source: string;
  pitch: number;
  velocity: number;
  /**
   * The playing's run (a new one each time Play starts) and the note's
   * place in ticks on its bar grid; null while stopped (`at` is used).
   */
  run: number | null;
  tick: number;
  ticks: number;
  /** Audio-clock seconds it was played, and how long it was held. */
  at: number;
  held: number;
  /** Seconds a tick lasts (the tempo). */
  tickSec: number;
  /** The section playing (null while stopped). */
  section: SectionId | null;
}

export interface Take {
  notes: TakeNote[];
  /** The section played last in the take (null: played while stopped). */
  section: SectionId | null;
  /** Played while stopped: placed from its first note. */
  free: boolean;
}

/** A rest this long (bars while playing, seconds while stopped) ends a take. */
const REST_BARS = 4;
const REST_SECONDS = 4;
/** Notes kept at most. */
const MAX_NOTES = 4000;

export class CaptureMemory {
  private notes: HeardNote[] = [];
  private listeners = new Set<() => void>();

  add(n: HeardNote) {
    this.notes.push(n);
    if (this.notes.length > MAX_NOTES) this.notes.splice(0, this.notes.length - MAX_NOTES);
    for (const l of this.listeners) l();
  }

  clear() {
    this.notes = [];
    for (const l of this.listeners) l();
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Notes heard in all. */
  get size(): number {
    return this.notes.length;
  }

  /** The last take (null: nothing played yet). `barTicks`: a bar's ticks, for the rest between takes. */
  take(barTicks: number): Take | null {
    const all = this.notes;
    const last = all[all.length - 1];
    if (!last) return null;
    const free = last.run === null;
    // The notes of the same playing as the last (the same run, or stopped at the same tempo), in the order they were played.
    let i = all.length - 1;
    while (i > 0 && all[i - 1]!.run === last.run && Math.abs(all[i - 1]!.tickSec - last.tickSec) < 1e-9) i--;
    const pos = (n: HeardNote) => (free ? n.at : n.tick);
    const end = (n: HeardNote) => (free ? n.at + n.held : n.tick + n.ticks);
    const same = all.slice(i).sort((a, b) => pos(a) - pos(b));
    // Back from the last note until a long rest.
    const rest = free ? REST_SECONDS : REST_BARS * barTicks;
    let j = same.length - 1;
    let groupStart = pos(same[j]!);
    while (j > 0) {
      const a = same[j - 1]!;
      if (groupStart - end(a) > rest) break;
      groupStart = pos(a);
      j--;
    }
    const part = same.slice(j);
    const t0 = part[0]!.at;
    const notes: TakeNote[] = part.map((n) => ({
      source: n.source,
      pitch: n.pitch,
      velocity: n.velocity,
      start: free ? (n.at - t0) / n.tickSec : n.tick,
      length: free ? n.held / n.tickSec : n.ticks,
    }));
    const section = [...part].reverse().find((n) => n.section)?.section ?? null;
    return { notes, section, free };
  }
}

/** The page's capture memory (the transport fills it). */
export const captureMemory = new CaptureMemory();
