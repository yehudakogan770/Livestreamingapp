// 808 glide: a bass (or any part that isn't drums) sliding from one note into
// the next. Two ways, used together or alone:
//
// - The part's Glide (Track.glide): the part plays one note at a time, and a
//   note that overlaps the next one slides into it (mono legato, as a 303 or
//   an 808 patch does). Notes starting together keep the lowest.
// - A note's own slide (Note.slide, in ms): it holds until the next note of
//   the part starts and slides into it, overlapping or not.
//
// A slide joins the notes into one sound: the first note keeps sounding
// (never struck again) and its pitch moves to each next note in turn. Here
// the notes are worked out into those chains ("heads" with steps); the
// transport and the sound files play a head as one note with bends
// (audio/engine.ts bend()). A keyboard style can't slide: for .sty and MIDI
// files the chains become plain notes, each held to the next (plainGlides).

import type { GlideSettings, Note, Style, Track } from '../model';

/** The slide time a part starts with (ms), and the range offered. */
export const DEFAULT_GLIDE_MS = 90;
export const MIN_GLIDE_MS = 5;
export const MAX_GLIDE_MS = 1500;

/** A part's glide settings (off, at the default time, when it has none). */
export function glideOf(track: Pick<Track, 'glide'>): GlideSettings {
  return track.glide ?? { on: false, time: DEFAULT_GLIDE_MS };
}

/** A slide time kept in range (ms). */
export function glideMs(ms: number): number {
  return Math.round(Math.min(MAX_GLIDE_MS, Math.max(MIN_GLIDE_MS, Number.isFinite(ms) ? ms : DEFAULT_GLIDE_MS)));
}

/** True when `track` can glide at all (drums never do). */
export function canGlide(track: Pick<Track, 'part'>): boolean {
  return !track.part.startsWith('rhythm');
}

/** True when some note of `notes` would slide on `track`. */
export function glides(track: Pick<Track, 'part' | 'glide'>, notes: readonly Pick<Note, 'slide'>[]): boolean {
  return canGlide(track) && (!!track.glide?.on || notes.some((n) => (n.slide ?? 0) > 0));
}

/** One slide of a chain: at tick `start` the sound moves to `pitch` over `ms` milliseconds. */
export interface GlideStep {
  start: number;
  pitch: number;
  ms: number;
}

type Slidable = { start: number; length: number; pitch: number; slide?: number };

/**
 * The notes of one part with their slides worked out: a note that starts a
 * chain is given the chain's whole length and its steps; the notes it slid
 * into are left out (they are its steps). Notes not sliding come back as
 * they were. In time order.
 */
export function glideChains<N extends Slidable>(notes: readonly N[], glide: GlideSettings | undefined): (N & { steps?: GlideStep[] })[] {
  const mono = !!glide?.on;
  const partMs = glideMs(glide?.time ?? DEFAULT_GLIDE_MS);
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  if (!mono && !sorted.some((n) => (n.slide ?? 0) > 0)) return sorted;
  const taken = new Array<boolean>(sorted.length).fill(false);
  const out: (N & { steps?: GlideStep[] })[] = [];
  for (let i = 0; i < sorted.length; i++) {
    if (taken[i]) continue;
    const head = sorted[i]!;
    let cur: N = head;
    let end = head.start + head.length;
    const steps: GlideStep[] = [];
    for (let j = i + 1; j < sorted.length; j++) {
      if (taken[j]) continue;
      const next = sorted[j]!;
      // One note at a time: a note starting with the one sounding is left out (the lowest is kept).
      if (mono && next.start === cur.start) {
        taken[j] = true;
        continue;
      }
      if (next.start === cur.start) continue;
      const own = (cur.slide ?? 0) > 0 ? glideMs(cur.slide!) : 0;
      const ms = own || (mono && next.start < end ? partMs : 0);
      if (!ms) break;
      taken[j] = true;
      steps.push({ start: next.start, pitch: next.pitch, ms });
      cur = next;
      end = next.start + next.length;
    }
    if (!steps.length) {
      out.push(head);
      continue;
    }
    out.push({ ...head, length: Math.max(1, end - head.start), steps });
  }
  return out;
}

/**
 * Notes of many parts laid out in time (a sound file, the song), each
 * part's slides worked out (glideChains). Notes of parts that don't glide
 * come back as they were. In time order.
 */
export function glideTimed<N extends Slidable & { track: string }>(style: Pick<Style, 'tracks'>, notes: readonly N[]): (N & { steps?: GlideStep[] })[] {
  const gliding = style.tracks.filter((t) => canGlide(t) && (t.glide?.on || notes.some((n) => n.track === t.id && (n.slide ?? 0) > 0)));
  if (!gliding.length) return notes as N[];
  const ids = new Set(gliding.map((t) => t.id));
  const out: (N & { steps?: GlideStep[] })[] = notes.filter((n) => !ids.has(n.track));
  for (const t of gliding)
    out.push(
      ...glideChains(
        notes.filter((n) => n.track === t.id),
        t.glide,
      ),
    );
  return out.sort((a, b) => a.start - b.start);
}

/**
 * A chain's slides on the audio clock: each step's time (`at`), its pitch
 * from the head's (`semis`) and how long it takes (s), no longer than the
 * time to the next step or the chain's end. Steps whose pitch is null (no
 * place in the chord) are left out: the sound stays where it is.
 */
export function bendsOf(
  head: number,
  steps: readonly { at: number; pitch: number | null; ms: number }[],
  end: number,
): { at: number; semis: number; time: number }[] {
  const out: { at: number; semis: number; time: number }[] = [];
  steps.forEach((s, i) => {
    if (s.pitch === null) return;
    const until = Math.min(end, steps[i + 1]?.at ?? end);
    const time = Math.max(0.001, Math.min(s.ms / 1000, until - s.at));
    out.push({ at: s.at, semis: s.pitch - head, time });
  });
  return out;
}

/**
 * The keyboard's version of a part's notes (a style or MIDI file can't
 * slide): a gliding part plays one note at a time, and each note that
 * slides is held until the next one starts. The slides themselves are
 * dropped. Notes of a part that doesn't glide come back as they were.
 */
export function plainGlides<N extends Slidable>(notes: readonly N[], glide: GlideSettings | undefined): N[] {
  if (!glide?.on && !notes.some((n) => (n.slide ?? 0) > 0)) return notes as N[];
  const chains = glideChains(notes, glide);
  const out: N[] = [];
  for (const c of chains) {
    const { steps, ...rest } = c;
    const head = rest as unknown as N;
    if (!steps?.length) {
      out.push(stripSlide(head));
      continue;
    }
    // The chain as notes again, each held to the next (the last to the chain's end).
    const end = head.start + head.length;
    const points = [{ start: head.start, pitch: head.pitch }, ...steps];
    points.forEach((p, i) => {
      const to = points[i + 1]?.start ?? end;
      const src = i === 0 ? head : (notes.find((n) => n.start === p.start && n.pitch === p.pitch) ?? head);
      out.push(stripSlide({ ...src, start: p.start, pitch: p.pitch, length: Math.max(1, to - p.start) }));
    });
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

function stripSlide<N extends Slidable>(n: N): N {
  if (n.slide === undefined) return n;
  const { slide: _s, ...rest } = n;
  return rest as N;
}

/** `style` as the keyboard plays it: every gliding part's notes as plain notes (plainGlides), in every section. */
export function keyboardGlides(style: Style): Style {
  const gliding = style.tracks.filter(
    (t) => canGlide(t) && (t.glide?.on || Object.values(style.sections).some((s) => s?.notes[t.id]?.some((n) => (n.slide ?? 0) > 0))),
  );
  if (!gliding.length) return style;
  const sections: Style['sections'] = {};
  for (const [id, sec] of Object.entries(style.sections) as [keyof Style['sections'], NonNullable<Style['sections'][keyof Style['sections']]>][]) {
    if (!sec) continue;
    const notes = { ...sec.notes };
    for (const t of gliding) if (notes[t.id]) notes[t.id] = plainGlides(notes[t.id]!, t.glide);
    sections[id] = { ...sec, notes };
  }
  return { ...style, sections };
}

/** Timed notes (a song's) as the keyboard plays them: each gliding part's as plain notes (plainGlides). */
export function plainTimed<N extends Slidable & { track: string }>(style: Pick<Style, 'tracks'>, notes: readonly N[]): N[] {
  const gliding = style.tracks.filter((t) => canGlide(t) && (t.glide?.on || notes.some((n) => n.track === t.id && (n.slide ?? 0) > 0)));
  if (!gliding.length) return notes as N[];
  const ids = new Set(gliding.map((t) => t.id));
  const out: N[] = notes.filter((n) => !ids.has(n.track));
  for (const t of gliding)
    out.push(
      ...plainGlides(
        notes.filter((n) => n.track === t.id),
        t.glide,
      ),
    );
  return out.sort((a, b) => a.start - b.start);
}
