// The Clips view's changes to the song (a playlist of patterns): blocks
// moved, copied, repeated and chained ("A A B A"), each track's lane in a
// block (silent, another section, only some bars), and the notes played over
// a block (a Jam) tidied. Everything is pure: the views build on these.
//
// The song is still the same row of parts the Song view shows (style.song),
// so both views, the transport and every export stay in step. Audio clips
// stay with the block they start in when blocks move (remapAudio).

import type { AudioTrack, LaneSetting, Note, SectionId, SongPart, Style } from '../model';
import { PPQ, SECTIONS, barTicks, newId } from '../model';
import { MAX_PART_BARS, MAX_SONG_PARTS, copyPart, makePart, partAt, partStarts, sectionKind, songBars } from './song';

// ---- Blocks ---------------------------------------------------------------------

/** Move blocks `from`…`to` (inclusive) so the first lands at index `at` of the song as it is now (before or after them). */
export function moveBlocks(song: readonly SongPart[], from: number, to: number, at: number): SongPart[] {
  const lo = Math.max(0, Math.min(from, to));
  const hi = Math.min(song.length - 1, Math.max(from, to));
  if (hi < lo) return [...song];
  const moving = song.slice(lo, hi + 1);
  const rest = [...song.slice(0, lo), ...song.slice(hi + 1)];
  // `at` counts places in the song with the blocks still in it: past them, take their room off.
  const where = Math.max(0, Math.min(rest.length, at > hi ? at - moving.length : Math.min(at, lo)));
  return [...rest.slice(0, where), ...moving, ...rest.slice(where)];
}

/** Copies of blocks `from`…`to` put in at index `at` (new ids; lanes and played notes copied). */
export function copyBlocks(song: readonly SongPart[], from: number, to: number, at: number): SongPart[] {
  const lo = Math.max(0, Math.min(from, to));
  const hi = Math.min(song.length - 1, Math.max(from, to));
  if (hi < lo) return [...song];
  return insertBlocks(song, song.slice(lo, hi + 1), at);
}

/** `parts` (copied, with new ids) put in at index `at`, as many as the song has room for. */
export function insertBlocks(song: readonly SongPart[], parts: readonly SongPart[], at: number): SongPart[] {
  const room = Math.max(0, MAX_SONG_PARTS - song.length);
  const adding = parts.slice(0, room).map(copyPart);
  const i = Math.max(0, Math.min(song.length, Math.round(at)));
  return [...song.slice(0, i), ...adding, ...song.slice(i)];
}

/** Blocks `from`…`to` taken out. */
export function removeBlocks(song: readonly SongPart[], from: number, to: number): SongPart[] {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  return song.filter((_, i) => i < lo || i > hi);
}

/** Blocks `from`…`to` played `times` times in a row (the copies right after them). */
export function repeatBlocks(song: readonly SongPart[], from: number, to: number, times: number): SongPart[] {
  let out = [...song];
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const n = hi - lo + 1;
  for (let k = 1; k < Math.max(1, Math.round(times)); k++) out = copyBlocks(out, lo, hi, hi + 1 + (k - 1) * n);
  return out;
}

/** Block `index` `bars` long (its chords cut or padded; lanes past the end play to it). */
export function resizeBlock(song: readonly SongPart[], index: number, bars: number): SongPart[] {
  const n = Math.max(1, Math.min(MAX_PART_BARS, Math.round(bars)));
  return song.map((p, i) => {
    if (i !== index) return p;
    const chords = p.chords.slice(0, n);
    while (chords.length < n) chords.push('');
    return { ...p, bars: n, chords };
  });
}

/** Block `index` split at `bar` bars into it: two blocks of the same section, the chords, lanes and played notes shared out. */
export function splitBlock(song: readonly SongPart[], index: number, bar: number, barLen: number): SongPart[] {
  const p = song[index];
  const at = Math.round(bar);
  if (!p || at <= 0 || at >= p.bars || song.length >= MAX_SONG_PARTS) return [...song];
  const first: SongPart = { ...p, bars: at, chords: p.chords.slice(0, at) };
  const second: SongPart = { ...copyPart(p), bars: p.bars - at, chords: p.chords.slice(at) };
  // The second keeps the chord sounding where it starts.
  if (!second.chords[0]) second.chords[0] = [...p.chords.slice(0, at)].reverse().find(Boolean) ?? '';
  const cut = at * barLen;
  if (p.lanes) {
    first.lanes = {};
    second.lanes = {};
    for (const [k, l] of Object.entries(p.lanes)) {
      const from = l.from ?? 0;
      const to = l.to ?? p.bars;
      const a = tidyLane({ ...l, from, to: Math.min(to, at) }, at);
      // A lane already partway through its loop (a clip launched earlier) is further on in the second.
      const b = tidyLane({ ...l, from: Math.max(0, from - at), to: to - at, ...(l.start ? { start: l.start + at } : {}) }, p.bars - at);
      if (a) first.lanes[k] = a;
      if (b) second.lanes[k] = b;
    }
  }
  if (p.played) {
    first.played = {};
    second.played = {};
    for (const [k, ns] of Object.entries(p.played)) {
      first.played[k] = ns.filter((n) => n.start < cut);
      second.played[k] = ns.filter((n) => n.start >= cut).map((n) => ({ ...n, id: newId('n'), start: n.start - cut }));
    }
  }
  return [...song.slice(0, index), first, second, ...song.slice(index + 1)];
}

// ---- Chains ("A A B A") -------------------------------------------------------------

const TOKENS: Record<string, SectionId | 'intro' | 'fill' | 'ending'> = {
  A: 'mainA',
  B: 'mainB',
  C: 'mainC',
  D: 'mainD',
  I: 'intro',
  I1: 'introA',
  I2: 'introB',
  I3: 'introC',
  F: 'fill',
  FA: 'fillA',
  FB: 'fillB',
  FC: 'fillC',
  FD: 'fillD',
  BR: 'break',
  BREAK: 'break',
  E: 'ending',
  E1: 'endingA',
  E2: 'endingB',
  E3: 'endingC',
};

/** One step of a chain: a section and how many times its pattern plays in a row. */
export interface ChainStep {
  section: SectionId;
  times: number;
}

/**
 * A chain typed as letters, read into sections: A–D the Mains, I (or I1–I3)
 * an Intro, F the fill of the Main before it (or FA–FD), BR the Break, E (or
 * E1–E3) an Ending. "A x4", "A*4" or "4A" plays a pattern four times; names
 * written out ("Main A", "Intro 1", "Fill B", "Ending 2") read too. Sections
 * the style doesn't have, and words that can't be read, come back in `unread`.
 */
export function parseChain(text: string, has: (s: SectionId) => boolean): { steps: ChainStep[]; unread: string[] } {
  const words = text
    .replace(/\b(main|intro|fill|ending|end)\s+([a-d1-3])\b/gi, '$1$2')
    .replace(/\b(\d+)\s*[x×*]\s*/gi, '$1x')
    .replace(/\s*[x×*]\s*(\d+)\b/gi, 'x$1')
    .split(/[\s,;|>\-–]+/)
    .filter(Boolean);
  const steps: ChainStep[] = [];
  const unread: string[] = [];
  let lastMain: SectionId | null = null;
  for (const raw of words) {
    const m = /^(?:(\d+)x)?([a-z0-9]+?)(?:x(\d+))?$/i.exec(raw);
    if (!m) {
      unread.push(raw);
      continue;
    }
    const times = Math.max(1, Math.min(64, Number(m[1] ?? m[3] ?? 1)));
    const word = m[2]!
      .toUpperCase()
      .replace(/^MAIN([A-D])$/, '$1')
      .replace(/^INTRO([1-3])$/, 'I$1')
      .replace(/^FILL([A-D])$/, 'F$1')
      .replace(/^(?:ENDING|END)([1-3])$/, 'E$1');
    const t = TOKENS[word];
    let section: SectionId | null = null;
    if (t === 'intro') section = (['introA', 'introB', 'introC'] as const).find(has) ?? null;
    else if (t === 'ending') section = (['endingA', 'endingB', 'endingC'] as const).find(has) ?? null;
    else if (t === 'fill') {
      const own: SectionId | null = lastMain ? (`fill${lastMain.slice(4)}` as SectionId) : null;
      section = own && has(own) ? own : ((['fillA', 'fillB', 'fillC', 'fillD'] as const).find(has) ?? null);
    } else if (t) section = has(t) ? t : null;
    if (!section) {
      unread.push(raw);
      continue;
    }
    if (sectionKind(section) === 'main') lastMain = section;
    steps.push({ section, times });
  }
  return { steps, unread };
}

/** The blocks a chain makes: one a step, its pattern played `times` times (a section's own length each). */
export function chainBlocks(style: Pick<Style, 'source' | 'sections'>, steps: readonly ChainStep[]): SongPart[] {
  return steps.map((s) => makePart(style, s.section, (style.sections[s.section]?.bars ?? 4) * s.times));
}

/** The letters a section is typed as in a chain ("A", "I1", "FB", "BR", "E2"). */
export function chainToken(id: SectionId): string {
  for (const [k, v] of Object.entries(TOKENS)) if (v === id && k !== 'BREAK') return k;
  return id;
}

// ---- Lanes ------------------------------------------------------------------------

/** A lane setting with nothing to say left out (full bars, the part's section): undefined then. */
function tidyLane(l: LaneSetting, bars: number, section?: SectionId): LaneSetting | undefined {
  const out: LaneSetting = {};
  if (l.off) out.off = true;
  if (l.section && l.section !== section) out.section = l.section;
  if (l.start && l.start > 0) out.start = Math.floor(l.start);
  const from = Math.max(0, Math.min(bars, Math.floor(l.from ?? 0)));
  const to = Math.max(from, Math.min(bars, Math.ceil(l.to ?? bars)));
  if (to <= from) out.off = true;
  else {
    if (from > 0) out.from = from;
    if (to < bars) out.to = to;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Change track `track`'s lane in block `index` (`fn` gets the lane as it is, {} for a plain one). */
export function setLane(song: readonly SongPart[], index: number, track: string, fn: (l: LaneSetting) => LaneSetting): SongPart[] {
  return song.map((p, i) => {
    if (i !== index) return p;
    const next = tidyLane(fn({ ...(p.lanes?.[track] ?? {}) }), p.bars, p.section);
    const lanes = { ...(p.lanes ?? {}) };
    if (next) lanes[track] = next;
    else delete lanes[track];
    const { lanes: _old, ...rest } = p;
    return Object.keys(lanes).length ? { ...rest, lanes } : rest;
  });
}

/** Every lane of block `index` as plain (each track plays the block's section for all its bars). */
export function resetLanes(song: readonly SongPart[], index: number): SongPart[] {
  return song.map((p, i) => {
    if (i !== index || !p.lanes) return p;
    const { lanes: _old, ...rest } = p;
    return rest;
  });
}

/** Track `track`'s lane of block `index` copied onto every block playing `section`. */
export function laneToAll(song: readonly SongPart[], index: number, track: string): SongPart[] {
  const src = song[index];
  if (!src) return [...song];
  const lane = src.lanes?.[track];
  let out = [...song];
  out.forEach((p, i) => {
    if (i === index || p.section !== src.section) return;
    out = setLane(out, i, track, () => ({ ...(lane ?? {}) }));
  });
  return out;
}

// ---- Notes played over a block (a Jam) -------------------------------------------

/** Change the notes played on song track `track` over block `index`. */
export function setPlayed(song: readonly SongPart[], index: number, track: string, fn: (notes: Note[]) => Note[]): SongPart[] {
  return song.map((p, i) => {
    if (i !== index) return p;
    const played = { ...(p.played ?? {}) };
    const notes = fn([...(played[track] ?? [])]);
    if (notes.length) played[track] = notes;
    else delete played[track];
    const { played: _old, ...rest } = p;
    return Object.keys(played).length ? { ...rest, played } : rest;
  });
}

/** Notes moved toward the grid (`grid` ticks): `strength` 1 right onto it, 0.5 halfway. Lengths keep their ends where they can. */
export function quantizeNotes(notes: readonly Note[], grid: number, strength = 1): Note[] {
  if (!(grid > 0)) return [...notes];
  const k = Math.max(0, Math.min(1, strength));
  return notes
    .map((n) => {
      const target = Math.round(n.start / grid) * grid;
      const start = Math.max(0, Math.round(n.start + (target - n.start) * k));
      return { ...n, start };
    })
    .sort((a, b) => a.start - b.start);
}

/** Notes moved up or down by `semitones` (kept on the keyboard's 0–127). */
export function transposeNotes(notes: readonly Note[], semitones: number): Note[] {
  return notes.map((n) => ({ ...n, pitch: Math.max(0, Math.min(127, n.pitch + Math.round(semitones))) }));
}

/** Played notes of every song track over the song, as tick ranges (for drawing): [start, end, pitch] from the song's start. */
export function playedSpans(style: Pick<Style, 'beatsPerBar' | 'beatUnit'>, song: readonly SongPart[], track: string): [number, number, number][] {
  const bar = barTicks(style);
  const starts = partStarts(song);
  const out: [number, number, number][] = [];
  song.forEach((p, i) => {
    for (const n of p.played?.[track] ?? []) if (n.start < p.bars * bar) out.push([starts[i]! * bar + n.start, starts[i]! * bar + n.start + n.length, n.pitch]);
  });
  return out;
}

/** The grids Quantize offers, in ticks. */
export const QUANTIZE_GRIDS: readonly { ticks: number; name: string }[] = [
  { ticks: PPQ, name: '1/4' },
  { ticks: PPQ / 2, name: '1/8' },
  { ticks: PPQ / 4, name: '1/16' },
  { ticks: PPQ / 8, name: '1/32' },
  { ticks: PPQ / 3, name: '1/8 triplet' },
  { ticks: PPQ / 6, name: '1/16 triplet' },
];

// ---- Audio stays with its block ----------------------------------------------------

/**
 * The audio tracks after the song changed from `before` to `after`: a clip
 * that starts in a block keeps its place in that block wherever the block
 * now is (found by id); one past the end moves with the end; one in a block
 * taken out stays where it was.
 */
export function remapAudio(tracks: readonly AudioTrack[] | undefined, before: readonly SongPart[], after: readonly SongPart[]): AudioTrack[] | undefined {
  if (!tracks?.length) return tracks as AudioTrack[] | undefined;
  const oldStarts = partStarts(before);
  const newStart = new Map<string, number>();
  partStarts(after).forEach((s, i) => newStart.set(after[i]!.id, s));
  const oldEnd = songBars(before);
  const newEnd = songBars(after);
  let changed = false;
  const out = tracks.map((t) => {
    let any = false;
    const clips = t.clips.map((c) => {
      let bar = c.bar;
      const at = partAt(before, c.bar);
      if (at) {
        const s = newStart.get(before[at.index]!.id);
        if (s !== undefined) bar = s + (c.bar - oldStarts[at.index]!);
      } else if (c.bar >= oldEnd) bar = Math.max(0, c.bar + newEnd - oldEnd);
      if (bar === c.bar) return c;
      any = true;
      return { ...c, bar };
    });
    if (!any) return t;
    changed = true;
    return { ...t, clips };
  });
  return changed ? out : (tracks as AudioTrack[]);
}

/** The style with its song changed by `fn` and its audio clips kept with their blocks. */
export function withSong(style: Style, song: readonly SongPart[], next: SongPart[]): Style {
  const audioTracks = remapAudio(style.audioTracks, song, next);
  return { ...style, song: next, ...(audioTracks ? { audioTracks } : {}) };
}

/** Sections in the keyboard's order that have notes or bars (what can be placed as a block). */
export function placeable(style: Pick<Style, 'sections'>): SectionId[] {
  return SECTIONS.filter((s) => style.sections[s]);
}
