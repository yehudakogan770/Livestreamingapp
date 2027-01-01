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
//
// Follow actions (as in Ableton Live): a clip or a scene can say what comes
// after it has played its time (a number of bars, or its section's length),
// counted from the bar line it was launched on: stop, play again, the next,
// previous, first or last clip of its column (scene of the grid), any, or
// another picked at random, with a chance between two actions (A and B).
// The transport asks the grid for them (follow) as it schedules, so they are
// launched at their bar line exactly as a tap would be, and recorded the same.

import { FOLLOW_KINDS, SECTIONS, type FollowAction, type FollowKind, type SectionId, type Style, type Track } from '../model';

/** A playing clip: section `section`'s notes of its column, its first bar at run tick `start`. */
export interface GridClip {
  section: SectionId;
  start: number;
}

interface Lane {
  cur: GridClip | null;
  /** Run tick the clip playing was launched on (its follow action counts from here). */
  since: number;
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
  /** Run tick the scene playing was launched on (null: its follow action has stopped everything). */
  private sceneSince: number | null = 0;
  /** Picks the random follow actions (tests give a seeded one). */
  rand: () => number = Math.random;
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
      l = { cur: null, since: 0 };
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
      l.since = 0;
      delete l.next;
    } else l.next = { at, clip: section ? { section, start: at } : null };
    this.emit();
  }

  /** Launch a whole row: `section` in every column of `clips` (null: that column stops), the transport following it. At once (`at` null), its clips count from run tick `start`. */
  launchScene(section: SectionId, clips: Record<string, SectionId | null>, at: number | null, start = 0, legato = false) {
    for (const [id, s] of Object.entries(clips)) {
      const l = this.lane(id);
      if (at === null) {
        l.cur = s ? { section: s, start } : null;
        l.since = start;
        delete l.next;
      } else l.next = { at, clip: s ? { section: s, start: legato && l.cur ? l.cur.start : at } : null };
    }
    if (at === null) {
      this.scene = section;
      this.sceneSince = start;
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
    this.sceneSince = this.sceneNext.at;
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
        l.since = l.next.at;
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
      l.since = at;
    }
    if (this.sceneNext) this.scene = this.sceneNext.section;
    this.sceneNext = null;
    this.sceneSince = at;
    this.emit();
  }

  /** Forget every column (another style, or the grid closed). */
  clear() {
    this.lanes.clear();
    this.scene = null;
    this.sceneNext = null;
    this.sceneSince = 0;
    this.rec = null;
    this.emit();
  }

  // ---- Follow actions -----------------------------------------------------------------------

  /** Run tick column `id`'s follow action is due at (null: none, or a launch is already waiting). */
  followAt(id: string, ctx: FollowContext): number | null {
    const l = this.lanes.get(id);
    if (!l?.cur || l.next) return null;
    const f = ctx.clipFollow(id, l.cur.section);
    return f ? dueAt(f, l.since, ctx.bars(l.cur.section), ctx.barT) : null;
  }

  /** Run tick the playing scene's follow action is due at (null: none, or a scene is already waiting). */
  sceneFollowAt(ctx: FollowContext): number | null {
    if (!this.scene || this.sceneNext || this.sceneSince === null) return null;
    const f = ctx.sceneFollow(this.scene);
    return f ? dueAt(f, this.sceneSince, ctx.bars(this.scene), ctx.barT) : null;
  }

  /**
   * Launch the follow actions due before run tick `upTo` at their bar lines
   * (none before the first bar line from `floor`, the first run tick not yet
   * scheduled). A launch already waiting in a column (a tap) wins over its
   * clip's follow action, and a scene's follow action over its clips'.
   */
  follow(upTo: number, floor: number, ctx: FollowContext) {
    const first = nextBarLine(floor, ctx.barT);
    const when = (due: number | null) => (due === null ? null : Math.max(due, first) < upTo ? Math.max(due, first) : null);
    let changed = false;
    for (const [id, l] of this.lanes) {
      const at = when(this.followAt(id, ctx));
      if (at === null || !l.cur) continue;
      const f = ctx.clipFollow(id, l.cur.section)!;
      const to = followTarget(
        pickKind(f, this.rand),
        ctx.scenes.filter((s) => ctx.filled(id, s)),
        l.cur.section,
        this.rand,
      );
      l.next = { at, clip: to ? { section: to, start: f.legato ? l.cur.start : at } : null };
      changed = true;
    }
    const at = when(this.sceneFollowAt(ctx));
    if (at !== null && this.scene) {
      const f = ctx.sceneFollow(this.scene)!;
      const to = followTarget(pickKind(f, this.rand), ctx.scenes, this.scene, this.rand);
      if (to) {
        this.launchScene(to, ctx.sceneClips(to), at, 0, !!f.legato);
        return;
      }
      for (const l of this.lanes.values()) l.next = { at, clip: null };
      this.sceneSince = null;
      changed = true;
    }
    if (changed) this.emit();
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

// ---- Follow actions ---------------------------------------------------------------------------

/** What the grid needs to know of the style for follow actions (followContext makes it). */
export interface FollowContext {
  /** A bar's ticks. */
  barT: number;
  /** The rows of the grid, top to bottom. */
  scenes: readonly SectionId[];
  /** A section's length in bars. */
  bars(section: SectionId): number;
  /** Whether column `id` has a clip in `section`. */
  filled(id: string, section: SectionId): boolean;
  clipFollow(id: string, section: SectionId): FollowAction | undefined;
  sceneFollow(section: SectionId): FollowAction | undefined;
  /** Every column's clip of scene `section` (null: an empty slot, which stops it). */
  sceneClips(section: SectionId): Record<string, SectionId | null>;
}

/** The scenes of `style`: its sections that have bars, in the keyboard's order. */
export function gridScenes(style: Style): SectionId[] {
  return SECTIONS.filter((s) => style.sections[s]);
}

/** Whether part `track` has notes in `section` (a clip in that slot). */
export function hasClip(style: Style, section: SectionId, track: Pick<Track, 'id'>): boolean {
  return (style.sections[section]?.notes[track.id]?.length ?? 0) > 0;
}

/** Every column's clip in scene `section` (null: an empty slot, which stops the column). */
export function sceneClips(style: Style, section: SectionId): Record<string, SectionId | null> {
  return Object.fromEntries(style.tracks.map((t) => [t.id, hasClip(style, section, t) ? section : null]));
}

/** The grid's view of `style`, with `barT` ticks to a bar. */
export function followContext(style: Style, barT: number): FollowContext {
  const scenes = gridScenes(style);
  return {
    barT,
    scenes,
    bars: (s) => style.sections[s]?.bars ?? 1,
    filled: (id, s) => hasClip(style, s, { id }),
    clipFollow: (id, s) => style.sections[s]?.clipFollow?.[id],
    sceneFollow: (s) => style.sections[s]?.follow,
    sceneClips: (s) => sceneClips(style, s),
  };
}

/** Run tick a follow action launched at `since` is due at (`sectionBars`: its section's length). */
export function dueAt(f: FollowAction, since: number, sectionBars: number, barT: number): number {
  return since + Math.max(1, f.bars > 0 ? f.bars : sectionBars) * barT;
}

/** Action A or B, by the chance. */
export function pickKind(f: FollowAction, rand: () => number): FollowKind {
  if (f.chance >= 100) return f.a;
  if (f.chance <= 0) return f.b;
  return rand() * 100 < f.chance ? f.a : f.b;
}

/** The clip (section) action `kind` launches from `cur`, among `list` (the column's clips, or the scenes); null: stop. */
export function followTarget(kind: FollowKind, list: readonly SectionId[], cur: SectionId, rand: () => number): SectionId | null {
  const n = list.length;
  if (kind === 'stop') return null;
  if (kind === 'again' || n === 0) return cur;
  const i = list.indexOf(cur);
  switch (kind) {
    case 'next':
      return list[(i + 1) % n]!;
    case 'previous':
      return list[i <= 0 ? n - 1 : i - 1]!;
    case 'first':
      return list[0]!;
    case 'last':
      return list[n - 1]!;
    case 'any':
      return list[Math.min(n - 1, Math.floor(rand() * n))]!;
    case 'other': {
      const others = list.filter((s) => s !== cur);
      return others.length ? others[Math.min(others.length - 1, Math.floor(rand() * others.length))]! : cur;
    }
  }
}

/** A follow action read from a file (null: none, or nothing usable). */
export function cleanFollow(x: unknown): FollowAction | null {
  if (typeof x !== 'object' || x === null) return null;
  const o = x as Record<string, unknown>;
  const kind = (k: unknown): FollowKind | null => (typeof k === 'string' && (FOLLOW_KINDS as readonly string[]).includes(k) ? (k as FollowKind) : null);
  const a = kind(o.a);
  if (!a) return null;
  const bars = typeof o.bars === 'number' && Number.isFinite(o.bars) ? Math.max(0, Math.min(256, Math.round(o.bars))) : 0;
  const chance = typeof o.chance === 'number' && Number.isFinite(o.chance) ? Math.max(0, Math.min(100, Math.round(o.chance))) : 100;
  const out: FollowAction = { bars, a, b: kind(o.b) ?? 'again', chance };
  if (o.legato === true) out.legato = true;
  return out;
}

/** `style` with the follow action of scene `section` (`trackId` null) or of that part's clip in it set (null: taken away). */
export function withFollow(style: Style, section: SectionId, trackId: string | null, f: FollowAction | null): Style {
  const sec = style.sections[section];
  if (!sec) return style;
  const next = { ...sec };
  if (trackId === null) {
    if (f) next.follow = f;
    else delete next.follow;
  } else {
    const clipFollow = { ...sec.clipFollow };
    if (f) clipFollow[trackId] = f;
    else delete clipFollow[trackId];
    if (Object.keys(clipFollow).length) next.clipFollow = clipFollow;
    else delete next.clipFollow;
  }
  return { ...style, sections: { ...style.sections, [section]: next } };
}
