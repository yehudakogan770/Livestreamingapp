// Play live's clip launching grid, as in Ableton Live's Session view: a
// column for each part of the style and a row (a scene) for each section.
// A clip is one part's notes in one section; launching it plays that part's
// notes of that section from their first bar, over and over, from the next
// bar line. Launching a scene launches its whole row (and the transport
// follows that section); a column can be stopped on its own, and every clip
// of a row that has none of that part's notes stops it, as an empty slot
// does in Live.
//
// Everything is counted in ticks of the run (play/transport.ts runTick: from
// when Play was pressed), so clips of different lengths each keep their own
// loop while the others change. The transport asks the grid what each column
// plays in the ticks it schedules (segments) and promotes a launch once its
// bar line has been scheduled; the grid never touches the audio itself.
//
// While "Record to song" is on, the state of every column at each bar line
// and the chord heard there are kept (BarSnap), and app/clipRecord.ts turns
// them into song parts with their lanes for the Song and Clips views.

import type { SectionId } from '../model';

/** A playing clip: section `section`'s notes of its column, its first bar at run tick `start`. */
export interface GridClip {
  section: SectionId;
  start: number;
}

interface Lane {
  cur: GridClip | null;
  /** A launch (or a stop: null) waiting for its bar line, at run tick `at`. */
  next?: { at: number; clip: GridClip | null };
}

/** A stretch of the run in which a column plays `clip` (null: nothing). */
export interface GridSegment {
  from: number;
  to: number;
  clip: GridClip | null;
}

/** One bar of a recording: what each column played (its section and the bar of it), the scene, the chord. */
export interface BarSnap {
  /** Run tick of the bar line. */
  at: number;
  scene: SectionId | null;
  clips: Record<string, { section: SectionId; phase: number } | null>;
  /** The chord's name ("Am"; '' when none is held). */
  chord: string;
}

export class ClipGrid {
  /** The grid is playing the style (the transport asks it what each column plays). */
  on = false;
  private lanes = new Map<string, Lane>();
  /** The scene launched last, and one waiting for its bar line (the transport's section follows it). */
  scene: SectionId | null = null;
  private sceneNext: { section: SectionId; at: number } | null = null;
  /** Recording into the song: the bars so far (null: not recording). */
  private rec: BarSnap[] | null = null;
  private listeners = new Set<() => void>();
  private version = 0;

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  /** A number that changes whenever the grid does (for the screen). */
  get changed(): number {
    return this.version;
  }
  private emit() {
    this.version++;
    for (const l of this.listeners) l();
  }

  private lane(id: string): Lane {
    let l = this.lanes.get(id);
    if (!l) {
      l = { cur: null };
      this.lanes.set(id, l);
    }
    return l;
  }

  /** What column `id` plays now (before any launch waiting). */
  playing(id: string): GridClip | null {
    return this.lanes.get(id)?.cur ?? null;
  }

  /** A launch waiting in column `id`: the section (null: a stop) and its run tick. */
  queued(id: string): { at: number; section: SectionId | null } | null {
    const n = this.lanes.get(id)?.next;
    return n ? { at: n.at, section: n.clip?.section ?? null } : null;
  }

  /** A scene waiting for its bar line. */
  queuedScene(): SectionId | null {
    return this.sceneNext?.section ?? null;
  }

  /** What column `id` plays at run tick `t` (a launch waiting counts from its bar line). */
  clipAt(id: string, t: number): GridClip | null {
    const l = this.lanes.get(id);
    if (!l) return null;
    return l.next && t >= l.next.at ? l.next.clip : l.cur;
  }

  /**
   * Launch section `section` in column `id` (null: stop the column) at run
   * tick `at`, or at once when `at` is null (nothing playing: it is ready for
   * Play). Launching the clip that is already waiting again does nothing.
   */
  launch(id: string, section: SectionId | null, at: number | null) {
    const l = this.lane(id);
    if (at === null) {
      l.cur = section ? { section, start: 0 } : null;
      delete l.next;
    } else l.next = { at, clip: section ? { section, start: at } : null };
    this.emit();
  }

  /** Launch a whole row: `section` in every column of `clips` (null: that column stops), the transport following it. At once (`at` null), its clips count from run tick `start`. */
  launchScene(section: SectionId, clips: Record<string, SectionId | null>, at: number | null, start = 0) {
    for (const [id, s] of Object.entries(clips)) {
      const l = this.lane(id);
      if (at === null) {
        l.cur = s ? { section: s, start } : null;
        delete l.next;
      } else l.next = { at, clip: s ? { section: s, start: at } : null };
    }
    if (at === null) {
      this.scene = section;
      this.sceneNext = null;
    } else this.sceneNext = { section, at };
    this.emit();
  }

  /** Stop every column at `at` (null: at once). */
  stopAll(at: number | null) {
    for (const id of this.lanes.keys()) this.launch(id, null, at);
  }

  /** The scene waiting, if its bar line is at or before run tick `upTo` (it is taken). */
  takeScene(upTo: number): SectionId | null {
    if (!this.sceneNext || this.sceneNext.at > upTo) return null;
    const s = this.sceneNext.section;
    this.sceneNext = null;
    this.scene = s;
    this.emit();
    return s;
  }

  /** Run tick of the scene waiting (null: none). */
  sceneAt(): number | null {
    return this.sceneNext?.at ?? null;
  }

  /** Launches whose bar line is at or before `upTo` take over their columns. Returns the columns that changed. */
  promote(upTo: number): string[] {
    const out: string[] = [];
    for (const [id, l] of this.lanes) {
      if (l.next && l.next.at <= upTo) {
        l.cur = l.next.clip;
        delete l.next;
        out.push(id);
      }
    }
    if (out.length) this.emit();
    return out;
  }

  /** The stretches of run ticks `from`…`to` and what column `id` plays in each. */
  segments(id: string, from: number, to: number): GridSegment[] {
    const l = this.lanes.get(id);
    if (!l || to <= from) return [];
    if (l.next && l.next.at > from && l.next.at < to)
      return [
        { from, to: l.next.at, clip: l.cur },
        { from: l.next.at, to, clip: l.next.clip },
      ];
    return [{ from, to, clip: this.clipAt(id, from) }];
  }

  /** Playing starts again (a new run from tick `at`): what waits takes over, and every clip starts from its first bar there. */
  restart(at = 0) {
    for (const l of this.lanes.values()) {
      if (l.next) l.cur = l.next.clip;
      delete l.next;
      if (l.cur) l.cur = { ...l.cur, start: at };
    }
    if (this.sceneNext) this.scene = this.sceneNext.section;
    this.sceneNext = null;
    this.emit();
  }

  /** Forget every column (another style, or the grid closed). */
  clear() {
    this.lanes.clear();
    this.scene = null;
    this.sceneNext = null;
    this.rec = null;
    this.emit();
  }

  // ---- Recording into the song ------------------------------------------------------------

  get recording(): boolean {
    return this.rec !== null;
  }

  /** Start keeping the bars played (from the next bar line the transport reaches). */
  startRecording() {
    this.rec = [];
    this.emit();
  }

  /** Bars recorded so far. */
  recordedBars(): number {
    return this.rec?.length ?? 0;
  }

  /** Stop recording; the bars recorded (none when nothing was). */
  stopRecording(): BarSnap[] {
    const out = this.rec ?? [];
    this.rec = null;
    this.emit();
    return out;
  }

  /**
   * The transport reached the bar line at run tick `at` (scheduling it):
   * while recording, keep what each column plays there. `barT` is a bar's
   * ticks, `bars(section)` a section's length in bars.
   */
  bar(at: number, chord: string, ids: readonly string[], barT: number, bars: (s: SectionId) => number) {
    if (!this.rec) return;
    if (this.rec.length && this.rec[this.rec.length - 1]!.at >= at) return;
    const clips: BarSnap['clips'] = {};
    for (const id of ids) {
      const c = this.clipAt(id, at);
      const n = c ? Math.max(1, bars(c.section)) : 1;
      clips[id] = c ? { section: c.section, phase: ((Math.round((at - c.start) / barT) % n) + n) % n } : null;
    }
    const scene = this.sceneNext && at >= this.sceneNext.at ? this.sceneNext.section : this.scene;
    this.rec.push({ at, scene, clips, chord });
    this.emit();
  }
}

/** The grid of Play live. */
export const clipGrid = new ClipGrid();

/** The bar line a launch waits for: the first one not yet scheduled (`scheduled`: run ticks scheduled so far). */
export function nextBarLine(scheduled: number, barT: number): number {
  return Math.max(0, Math.ceil(scheduled / barT - 1e-9)) * barT;
}
