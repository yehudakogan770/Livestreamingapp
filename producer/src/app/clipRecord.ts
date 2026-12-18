// A clip grid performance (play/clipGrid.ts) as song parts: the bars
// recorded become blocks of the song, a new block wherever a column changed,
// each block on the section most of it plays (the scene launched), with a
// lane for every part that played another section, came in partway through
// its loop, or was stopped (the Clips view shows and edits them), and the
// chord heard in each bar. Played back, the song sounds as the grid did.

import type { LaneSetting, SectionId, SongPart, Style } from '../model';
import { SECTIONS, newId } from '../model';
import type { BarSnap } from '../play/clipGrid';
import { MAX_PART_BARS, MAX_SONG_PARTS } from './song';

type ClipAt = BarSnap['clips'][string];

/** Whether bar `b` carries on bar `a` in column `id` (the same clip, one bar further; or silent both times). */
function carriesOn(a: ClipAt, b: ClipAt, bars: number): boolean {
  if (!a || !b) return !a && !b;
  return a.section === b.section && b.phase === (a.phase + 1) % Math.max(1, bars);
}

/** The section a block is on: the scene launched, else the one most of its columns play, else any the style has. */
function blockSection(style: Pick<Style, 'sections'>, snap: BarSnap): SectionId {
  if (snap.scene && style.sections[snap.scene]) return snap.scene;
  const count = new Map<SectionId, number>();
  for (const c of Object.values(snap.clips)) if (c) count.set(c.section, (count.get(c.section) ?? 0) + 1);
  const best = [...count.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
  return best ?? SECTIONS.find((s) => style.sections[s]) ?? 'mainA';
}

/** The song parts for recorded bars `snaps` of `style` (in order, one a bar). */
export function snapsToParts(style: Pick<Style, 'sections' | 'tracks'>, snaps: readonly BarSnap[]): SongPart[] {
  const parts: SongPart[] = [];
  const bars = (s: SectionId) => style.sections[s]?.bars ?? 1;
  let open: { first: BarSnap; chords: string[]; last: BarSnap } | null = null;
  const close = () => {
    if (!open) return;
    const section = blockSection(style, open.first);
    const lanes: Record<string, LaneSetting> = {};
    for (const t of style.tracks) {
      const c = open.first.clips[t.id] ?? null;
      const lane: LaneSetting = {};
      if (!c) lane.off = true;
      else {
        if (c.section !== section) lane.section = c.section;
        if (c.phase > 0) lane.start = c.phase;
      }
      if (Object.keys(lane).length) lanes[t.id] = lane;
    }
    // A chord a bar; one that stays the same is written once.
    const chords = open.chords.map((c, i) => (i > 0 && c === open!.chords[i - 1] ? '' : c));
    parts.push({ id: newId('p'), section, bars: open.chords.length, chords, ...(Object.keys(lanes).length ? { lanes } : {}) });
    open = null;
  };
  for (const snap of snaps) {
    if (open) {
      const prev: BarSnap = open.last;
      const same =
        open.chords.length < MAX_PART_BARS &&
        snap.scene === prev.scene &&
        style.tracks.every((t) => {
          const a = prev.clips[t.id] ?? null;
          const b = snap.clips[t.id] ?? null;
          return carriesOn(a, b, a ? bars(a.section) : 1);
        });
      if (!same) close();
    }
    if (!open) open = { first: snap, chords: [], last: snap };
    open.chords.push(snap.chord);
    open.last = snap;
  }
  close();
  // Bars where nothing at all played at the very end are left out.
  while (parts.length && parts[parts.length - 1]!.lanes && style.tracks.every((t) => parts[parts.length - 1]!.lanes?.[t.id]?.off)) parts.pop();
  return parts;
}

/** `style` with recorded bars `snaps` added to the end of its song (they are its song when it has none). Null when nothing was played. */
export function recordIntoSong(style: Style, snaps: readonly BarSnap[]): { style: Style; parts: number; bars: number; first: number } | null {
  const add = snapsToParts(style, snaps);
  if (!add.length) return null;
  // A style with no song yet: the performance is its song.
  const before = style.song ?? [];
  const room = Math.max(0, MAX_SONG_PARTS - before.length);
  const kept = add.slice(0, room);
  if (!kept.length) return null;
  return {
    style: { ...style, song: [...before, ...kept] },
    parts: kept.length,
    bars: kept.reduce((n, p) => n + p.bars, 0),
    first: before.length,
  };
}
