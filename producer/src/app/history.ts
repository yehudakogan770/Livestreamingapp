// Version history, the rules: what changed between two versions of a style
// in a few words, which versions to keep, and when to keep one while working.
// Storing them is store/history.ts; the dialog is ui/History.tsx.

import type { Note, Style } from '../model';
import { SECTIONS } from '../model';
import { sectionName } from '../ui/sectionNames';

/** Why a version was kept. */
export type SnapshotReason = 'saved' | 'auto' | 'closed' | 'before-restore' | 'opened';

export const REASON_NAMES: Record<SnapshotReason | 'kept', string> = {
  saved: 'Saved',
  auto: 'While working',
  closed: 'When closed',
  'before-restore': 'Before a restore',
  opened: 'When opened',
  kept: 'While working',
};

/** Versions kept for each style. */
export const HISTORY_CAP = 50;
/** A version is kept after this much time of edits. */
export const AUTO_EVERY_MS = 3 * 60_000;

const json = (x: unknown) => JSON.stringify(x ?? null);

/** The style's content, without when it was saved (two versions that differ only in time are the same). */
export function contentOf(s: Style): string {
  const { updated: _u, created: _c, ...rest } = s;
  return json(rest);
}

export function sameContent(a: Style, b: Style): boolean {
  return contentOf(a) === contentOf(b);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function noteKey(n: Note): string {
  return `${n.pitch}|${n.start}|${n.length}|${n.velocity}|${n.slide ?? ''}`;
}

/** Each part's notes in every section, by id. */
function notesByTrack(s: Style): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const id of SECTIONS) {
    const sec = s.sections[id];
    if (!sec) continue;
    for (const [track, notes] of Object.entries(sec.notes)) {
      let m = out.get(track);
      if (!m) out.set(track, (m = new Map()));
      for (const n of notes) m.set(`${id}:${n.id}`, noteKey(n));
    }
  }
  return out;
}

/** Every change from `before` to `after`, one short phrase each, the biggest first. */
export function changeList(before: Style | null, after: Style): string[] {
  if (!before) return ['First version'];
  const out: string[] = [];
  if (before.name !== after.name) out.push(`Renamed to “${after.name || 'Untitled'}”`);
  if (before.tempo !== after.tempo) out.push(`Tempo ${before.tempo} → ${after.tempo}`);
  if (before.beatsPerBar !== after.beatsPerBar || before.beatUnit !== after.beatUnit)
    out.push(`Time ${before.beatsPerBar}/${before.beatUnit} → ${after.beatsPerBar}/${after.beatUnit}`);

  for (const id of SECTIONS) {
    const a = before.sections[id];
    const b = after.sections[id];
    if (!a && b) out.push(`${sectionName(id)} added`);
    else if (a && !b) out.push(`${sectionName(id)} removed`);
    else if (a && b && a.bars !== b.bars) out.push(`${sectionName(id)} ${a.bars} → ${plural(b.bars, 'bar')}`);
  }

  // Notes, by part, over all sections.
  const na = notesByTrack(before);
  const nb = notesByTrack(after);
  const names = new Map([...before.tracks, ...after.tracks].map((t) => [t.id, t.name]));
  const tracks = [...after.tracks, ...before.tracks.filter((x) => !after.tracks.some((y) => y.id === x.id))];
  for (const t of tracks) {
    const a = na.get(t.id) ?? new Map<string, string>();
    const b = nb.get(t.id) ?? new Map<string, string>();
    let added = 0;
    let removed = 0;
    let edited = 0;
    for (const [k, v] of b) {
      const old = a.get(k);
      if (old === undefined) added++;
      else if (old !== v) edited++;
    }
    for (const k of a.keys()) if (!b.has(k)) removed++;
    if (!added && !removed && !edited) continue;
    const bits: string[] = [];
    // Notes moved by drawing get new ids: as many in as out reads as "changed".
    if (added && added === removed && !edited) bits.push(`${plural(added, 'note')} changed`);
    else {
      if (added) bits.push(`${plural(added, 'note')} added`);
      if (removed) bits.push(`${removed} removed`);
      if (edited) bits.push(`${edited} edited`);
    }
    out.push(`${names.get(t.id) ?? 'A part'}: ${bits.join(', ')}`);
  }

  // Sounds and the mix.
  const byId = new Map(before.tracks.map((t) => [t.id, t]));
  let mix = false;
  for (const t of after.tracks) {
    const o = byId.get(t.id);
    if (!o) continue;
    if (o.voice !== t.voice) out.push(`${t.name}: new sound`);
    if (o.name !== t.name) out.push(`${o.name} renamed ${t.name}`);
    const { voice: _v1, name: _n1, ...ro } = o;
    const { voice: _v2, name: _n2, ...rt } = t;
    if (json(ro) !== json(rt)) mix = true;
  }
  if (before.tracks.length !== after.tracks.length) out.push('Parts changed');
  if (mix || json(before.mixer) !== json(after.mixer)) out.push('Mix changed');

  const automation = (s: Style) => json(SECTIONS.map((id) => s.sections[id]?.automation ?? null));
  if (automation(before) !== automation(after)) out.push('Automation changed');
  if (json(before.song) !== json(after.song)) out.push('Song changed');
  if (json(before.audioTracks) !== json(after.audioTracks)) out.push('Recordings changed');
  if (json(before.groove) !== json(after.groove)) out.push('Groove changed');
  if (json(before.tracks.map((t) => t.order ?? null)) !== json(after.tracks.map((t) => t.order ?? null))) out.push('Step order changed');
  if (json(before.scale) !== json(after.scale)) out.push('Scale lock changed');
  if (json(before.live) !== json(after.live)) out.push('Play live setup changed');
  if (json(before.pads) !== json(after.pads)) out.push('Multi Pads changed');
  if (json(before.source) !== json(after.source) || before.keyboard !== after.keyboard || before.notes !== after.notes) out.push('Settings changed');
  return out;
}

/** What changed, in one short line: "Tempo 124 → 128; Bass: 8 notes added; and 2 more". */
export function describeChange(before: Style | null, after: Style, most = 3): string {
  const list = changeList(before, after);
  if (!list.length) return 'No changes';
  const shown = list.slice(0, most).join('; ');
  const rest = list.length - most;
  return rest > 0 ? `${shown}; and ${rest} more` : shown;
}

export interface SnapshotLike {
  key: string;
  time: number;
  reason: SnapshotReason;
}

/**
 * The versions to let go so at most `cap` stay: the oldest kept while
 * working go first, then the oldest of any kind.
 */
export function overCap(list: readonly SnapshotLike[], cap = HISTORY_CAP): string[] {
  const extra = list.length - cap;
  if (extra <= 0) return [];
  const byAge = [...list].sort((a, b) => a.time - b.time);
  const auto = byAge.filter((s) => s.reason !== 'saved' && s.reason !== 'before-restore');
  const drop = auto.slice(0, extra).map((s) => s.key);
  if (drop.length < extra) {
    const rest = byAge.filter((s) => !drop.includes(s.key));
    drop.push(...rest.slice(0, extra - drop.length).map((s) => s.key));
  }
  return drop;
}

/**
 * Whether to keep a version while working: the style changed since the last
 * one, and edits have gone on for AUTO_EVERY_MS since then (time passing
 * without edits never makes one).
 */
export function autoDue(now: number, lastKept: number, firstEditSince: number | null): boolean {
  if (firstEditSince === null) return false;
  return now - Math.max(lastKept, firstEditSince) >= AUTO_EVERY_MS;
}
