// Putting a loop or an FX into the open style: a loop becomes notes of a part in a section (it is
// then edited like any notes), an FX becomes one note on a drum part, on a key that plays the FX
// (the way a key can play another kit's sound). Pure functions of the style, so undo takes them
// back in one step and the tests can check them.

import { PPQ, barTicks, newId, type KeySound, type Note, type SectionId, type Style, type Track } from '../model';
import { fitExact } from '../theory/follow';
import { SOURCE_CHORD } from '../theory/transpose';
import { resizeSection } from '../app/sectionLength';
import { loopTicks, type Loop } from './loops/loopCatalog';
import { FX_FIRST_KEY, fxAt, fxBeats, fxDef, fxKeySound, isFxKit } from './fx/fxSounds';

/** The track a loop goes on: the style's track of the loop's part, else one that follows the chords the same way. */
export function loopTrack(style: Pick<Style, 'tracks'>, loop: Pick<Loop, 'part' | 'follow'>): Track | undefined {
  return style.tracks.find((t) => t.part === loop.part) ?? style.tracks.find((t) => t.follow === loop.follow) ?? style.tracks[0];
}

/** True when `track` has no notes in any section (a loop's sound can be put on it without changing anything heard). */
export function trackIsEmpty(style: Pick<Style, 'sections'>, trackId: string): boolean {
  return Object.values(style.sections).every((s) => !s?.notes[trackId]?.length);
}

export interface AddLoopOptions {
  section: SectionId;
  track: string;
  /** Replace the part's notes in the section, or play the loop with them. */
  mode: 'replace' | 'merge';
  /** Give the part the loop's sound. */
  useSound: boolean;
  /** Make the section as long as the loop when it is shorter (its other parts repeat to fill it). */
  lengthen: boolean;
}

/** The loop's notes over the style's source chord (styles are written over CMaj7; one written over another chord gets them moved). */
function loopNotesFor(style: Pick<Style, 'source'>, loop: Loop, track: Pick<Track, 'follow'>): Note[] {
  const same = style.source.root === SOURCE_CHORD.root && style.source.type === SOURCE_CHORD.type;
  const out: Note[] = [];
  for (const n of loop.notes) {
    const pitch = same || track.follow === 'fixed' ? n.pitch : fitExact(n.pitch, SOURCE_CHORD, style.source, track.follow);
    if (pitch === null) continue;
    out.push({ id: newId('n'), pitch, start: n.start, length: n.length, velocity: n.velocity });
  }
  return out;
}

/** `style` with `loop` in section `opts.section` on track `opts.track` (the loop repeats to fill the section). */
export function addLoop(style: Style, loop: Loop, opts: AddLoopOptions): Style {
  const track = style.tracks.find((t) => t.id === opts.track);
  let sec = style.sections[opts.section];
  if (!track || !sec) return style;
  const bar = barTicks(style);
  if (opts.lengthen && sec.bars < loop.bars) sec = resizeSection(sec, loop.bars, bar);
  const end = sec.bars * bar;
  const once = loopNotesFor(style, loop, track);
  const len = loopTicks(loop);
  const placed: Note[] = [];
  for (let at = 0; at < end; at += len)
    for (const n of once) {
      const start = n.start + at;
      if (start >= end) continue;
      placed.push({ ...n, id: newId('n'), start, length: Math.min(n.length, end - start) });
    }
  const before = opts.mode === 'merge' ? (sec.notes[track.id] ?? []) : [];
  const notes = [...before, ...placed].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const tracks = opts.useSound ? style.tracks.map((t) => (t.id === track.id ? { ...t, voice: loop.sound } : t)) : style.tracks;
  return { ...style, tracks, sections: { ...style.sections, [opts.section]: { ...sec, notes: { ...sec.notes, [track.id]: notes } } } };
}

// ---- FX ---------------------------------------------------------------------------------------------------

/** Where an FX goes in the section: ending on its last bar line, at its start, or at the start of bar `n` (0 = the first). */
export type FxAt = 'end' | 'start' | number;

/**
 * The key of drum track `track` that plays FX `id`: a key already set to it, else the first key from
 * C7 (96) up that no section plays and no other sound is set on. Undefined when every one is taken.
 */
export function fxTrackKey(style: Pick<Style, 'sections'>, track: Pick<Track, 'id' | 'keySounds'>, id: string): number | undefined {
  const ks = fxKeySound(id);
  if (!ks) return undefined;
  for (const [k, s] of Object.entries(track.keySounds ?? {})) if (s.voice === ks.voice && s.pitch === ks.pitch) return Number(k);
  const used = new Set<number>(Object.keys(track.keySounds ?? {}).map(Number));
  for (const sec of Object.values(style.sections)) for (const n of sec?.notes[track.id] ?? []) used.add(n.pitch);
  for (let k = FX_FIRST_KEY; k <= 127; k++) if (!used.has(k)) return k;
  for (let k = FX_FIRST_KEY - 1; k >= 92; k--) if (!used.has(k)) return k;
  return undefined;
}

/** The ticks FX `id` lasts at the style's tempo (its tail left out: what lines up with the bars). */
export function fxTicks(style: Pick<Style, 'tempo'>, id: string): number {
  const d = fxDef(id);
  if (!d) return 0;
  const beats = d.beats ?? fxBeats(id, style.tempo) - ((d.tail ?? 0) * style.tempo) / 60;
  return Math.max(1, Math.round(beats * PPQ));
}

export interface AddFxOptions {
  section: SectionId;
  /** A drum part (it plays the FX on one of its keys). */
  track: string;
  at: FxAt;
  velocity?: number;
}

export interface AddFxResult {
  style: Style;
  /** False when the FX could not be added (no drum part, no free key, no such section). */
  ok: boolean;
  /** The FX starts before the section does and is cut at its start (a riser longer than the section). */
  clipped: boolean;
  key?: number;
}

/** `style` with FX `id` added as one note on drum track `opts.track` of section `opts.section`. */
export function addFx(style: Style, id: string, opts: AddFxOptions): AddFxResult {
  const ks: KeySound | undefined = fxKeySound(id);
  const track = style.tracks.find((t) => t.id === opts.track);
  const sec = style.sections[opts.section];
  if (!ks || !track || !sec || track.follow !== 'fixed') return { style, ok: false, clipped: false };
  const key = fxTrackKey(style, track, id);
  if (key === undefined) return { style, ok: false, clipped: false };
  const bar = barTicks(style);
  const end = sec.bars * bar;
  const len = fxTicks(style, id);
  let start = opts.at === 'end' ? end - len : opts.at === 'start' ? 0 : Math.max(0, Math.min(sec.bars - 1, opts.at)) * bar;
  const clipped = start < 0;
  start = Math.max(0, start);
  const note: Note = { id: newId('n'), pitch: key, start, length: Math.max(1, Math.min(len, end - start)), velocity: opts.velocity ?? 110 };
  const notes = [...(sec.notes[track.id] ?? []), note].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const keySounds = { ...(track.keySounds ?? {}), [key]: { voice: ks.voice, pitch: ks.pitch } };
  return {
    style: {
      ...style,
      tracks: style.tracks.map((t) => (t.id === track.id ? { ...t, keySounds } : t)),
      sections: { ...style.sections, [opts.section]: { ...sec, notes: { ...sec.notes, [track.id]: notes } } },
    },
    ok: true,
    clipped,
    key,
  };
}

/** The FX ids `style` plays (on drum keys set to an FX, or an FX kit as a part's sound): what to make ahead of time. */
export function styleFxIds(style: Pick<Style, 'tracks' | 'sections'>): string[] {
  const out = new Set<string>();
  for (const t of style.tracks) {
    for (const s of Object.values(t.keySounds ?? {})) {
      const d = fxAt(s.voice, s.pitch);
      if (d) out.add(d.id);
    }
    if (isFxKit(t.voice))
      for (const sec of Object.values(style.sections))
        for (const n of sec?.notes[t.id] ?? []) {
          const d = fxAt(t.voice, n.pitch);
          if (d) out.add(d.id);
        }
  }
  return [...out];
}
