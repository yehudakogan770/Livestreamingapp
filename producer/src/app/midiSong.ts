// MIDI song to style, as Yamaha's MIDI Song to Style and Korg Pa's "MIDI to
// style" do: a whole song from a Standard MIDI File becomes a style.
//
// 1. Its channels are sorted into the style's parts (drums, bass, chords,
//    pads, phrases; the tune itself is left out), and each can be moved.
// 2. The chords are read every half bar from all the pitched channels.
// 3. The song is cut into its sections: the file's markers when it has them,
//    else stretches of four-bar phrases played by the same channels at about
//    the same strength. The first quiet stretch is the intro, the last is
//    the ending, and the rest become Main A to D, quietest to loudest.
// 4. Each Main is a loop (2, 4 or 8 bars) from its stretch of the song; the
//    bar before the song moves into a Main is its fill; the intro and the
//    ending are the song's own. Every note that follows the chord is moved
//    from the song's chord to the style's source chord (CMaj7), so the style
//    plays in whatever chord the left hand holds, as the keyboard's do.
// 5. The rest (other intros and endings, missing Mains and fills, the break)
//    is made from these ("Make sections for me"), and the Song is laid out
//    like the MIDI song, with its chords bar by bar.

import type { Chord, ChordType, Follow, Note, PartId, Section, SectionId, SongPart, Style } from '../model';
import { PARTS, PART_NAMES, PPQ, newId } from '../model';
import type { ImportedMidi, ImportedTrack } from '../formats/midi';
import { CHORD_SCALES, DEFAULT_HIGH_KEY, chordRoles, rootShift, SOURCE_CHORD } from '../theory/transpose';
import { chordName, mod12, noteName } from '../theory/chords';
import { fitExact } from '../theory/follow';
import { blankStyle, soundFor } from './files';
import { makeSections } from './variations';
import { MAX_PART_BARS } from './song';

/** Where a channel goes: a part, or left out. */
export type ChannelTarget = PartId | 'skip';

export interface SongChannel {
  /** Its place in the file's list of channels. */
  index: number;
  name: string;
  channel: number;
  drums: boolean;
  program: number;
  notes: Note[];
  /** Average pitch, notes sounding together on average, average length (ticks). */
  pitch: number;
  together: number;
  length: number;
  /** The part it goes to at first (and why, in a few words). */
  guess: ChannelTarget;
  why: string;
}

export type SegmentRole = 'intro' | 'main' | 'ending';

export interface SongSegment {
  /** First bar (0-based) and length in bars. */
  start: number;
  bars: number;
  role: SegmentRole;
  /** The section it becomes (Intro A, Main A–D, Ending A). */
  section: SectionId;
  /** How strongly it plays (0–1 against the loudest). */
  energy: number;
  /** The file's marker, when the cut came from one. */
  name?: string;
}

export interface MidiSongPlan {
  name: string;
  tempo: number;
  beatsPerBar: number;
  beatUnit: number;
  bars: number;
  channels: SongChannel[];
  /** The chord of each half bar (a bar's two halves the same when it has one chord). */
  chords: (Chord | null)[];
  key: { root: number; minor: boolean };
  segments: SongSegment[];
}

const FOLLOW: Record<PartId, Follow> = {
  rhythm1: 'fixed',
  rhythm2: 'fixed',
  bass: 'bass',
  chord1: 'chord',
  chord2: 'chord',
  pad: 'chord',
  phrase1: 'melody',
  phrase2: 'melody',
};

/** The sections a segment of the song can become. */
export const SEGMENT_SECTIONS: readonly SectionId[] = ['introA', 'mainA', 'mainB', 'mainC', 'mainD', 'endingA'];

// ---- Channels to parts ---------------------------------------------------------------

function describe(t: ImportedTrack, index: number): Omit<SongChannel, 'guess' | 'why'> {
  const ns = t.notes;
  const pitch = ns.length ? ns.reduce((a, n) => a + n.pitch, 0) / ns.length : 60;
  const length = ns.length ? ns.reduce((a, n) => a + n.length, 0) / ns.length : 0;
  // Notes sounding together: the notes that start within a 32nd of each other, on average.
  let groups = 0;
  let last = -Infinity;
  for (const n of ns) {
    if (n.start - last > PPQ / 8) groups++;
    last = n.start;
  }
  const together = groups ? ns.length / groups : 0;
  return { index, name: t.name, channel: t.channel, drums: t.drums, program: t.program, notes: ns, pitch, together, length };
}

const MELODY_WORDS = /\b(melody|vocal|vox|voice|sing|singer|tune|lead vocal|lyric)/i;
const BASS_WORDS = /\bbass\b/i;
const PAD_WORDS = /\b(pad|strings?|choir|warm)\b/i;

/** The part each channel goes to: drums to the rhythm parts, the low line to the bass, held chords to the pad, the rest by how they play. */
export function guessParts(channels: Omit<SongChannel, 'guess' | 'why'>[]): SongChannel[] {
  const out: SongChannel[] = channels.map((c) => ({ ...c, guess: 'skip', why: 'Nothing to play' }));
  const free = new Set<PartId>(PARTS);
  const give = (c: SongChannel, part: PartId, why: string) => {
    c.guess = part;
    c.why = why;
    free.delete(part);
  };
  const busy = (c: SongChannel) => c.notes.length;
  // Drums: the busiest drum channel is Rhythm 1, another Rhythm 2.
  for (const c of out.filter((x) => x.drums && x.notes.length).sort((a, b) => busy(b) - busy(a))) {
    if (free.has('rhythm1')) give(c, 'rhythm1', 'Drums');
    else if (free.has('rhythm2')) give(c, 'rhythm2', 'Percussion');
  }
  const pitched = out.filter((x) => !x.drums && x.notes.length >= 4);
  // The bass: the lowest line (named bass, or low and mostly one note at a time).
  const bass = [...pitched].sort((a, b) => (BASS_WORDS.test(b.name) ? 1 : 0) - (BASS_WORDS.test(a.name) ? 1 : 0) || a.pitch - b.pitch)[0];
  if (bass && (BASS_WORDS.test(bass.name) || (bass.pitch < 55 && bass.together < 1.6) || (bass.program >= 32 && bass.program <= 39)))
    give(bass, 'bass', 'Lowest line');
  // The tune: named so, or the busiest high single line. Left out: a style plays under it.
  const singles = pitched.filter((c) => c.guess === 'skip' && c.together < 1.3 && c.pitch >= 60);
  const tune = singles.find((c) => MELODY_WORDS.test(c.name)) ?? [...singles].sort((a, b) => busy(b) - busy(a) || b.pitch - a.pitch)[0];
  if (tune && singles.length >= 1 && (MELODY_WORDS.test(tune.name) || pitched.length >= 4)) {
    tune.guess = 'skip';
    tune.why = 'The tune (left out)';
  }
  const rest = pitched.filter((c) => c.guess === 'skip' && c !== tune);
  // Held chords to the pad.
  for (const c of [...rest].sort((a, b) => b.length - a.length)) {
    if (c.guess !== 'skip') continue;
    const held = c.length >= PPQ * 2 && c.together >= 1.8;
    if ((held || PAD_WORDS.test(c.name)) && free.has('pad')) give(c, 'pad', 'Held chords');
  }
  // Chords, then phrases.
  for (const c of rest.filter((x) => x.guess === 'skip').sort((a, b) => b.together - a.together)) {
    const part: PartId | undefined =
      c.together >= 1.8
        ? (['chord1', 'chord2', 'pad', 'phrase1', 'phrase2'] as const).find((p) => free.has(p))
        : (['phrase1', 'phrase2', 'chord2', 'chord1', 'pad'] as const).find((p) => free.has(p));
    if (part) give(c, part, c.together >= 1.8 ? 'Chords' : 'Riff or line');
  }
  return out;
}

// ---- Chords --------------------------------------------------------------------------

const TEMPLATES: readonly [ChordType, readonly number[]][] = [
  ['maj', [0, 4, 7]],
  ['min', [0, 3, 7]],
  ['7', [0, 4, 7, 10]],
  ['maj7', [0, 4, 7, 11]],
  ['min7', [0, 3, 7, 10]],
  ['sus4', [0, 5, 7]],
  ['dim', [0, 3, 6]],
  ['min7b5', [0, 3, 6, 10]],
];

/** The chord pitch classes weighted `w` (and the lowest note `bass`) sound most like, or null for silence. */
export function chordFromWeights(w: readonly number[], bass: number | null): Chord | null {
  const total = w.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  const top = Math.max(...w);
  let best: { chord: Chord; score: number } | null = null;
  for (let root = 0; root < 12; root++) {
    for (const [type, tones] of TEMPLATES) {
      let inside = 0;
      let missing = 0;
      for (const t of tones) {
        const v = w[mod12(root + t)]!;
        inside += t === 0 ? v * 1.15 : v;
        if (v < top * 0.12) missing++;
      }
      const outside = total - tones.reduce((a, t) => a + w[mod12(root + t)]!, 0);
      let score = inside - 0.75 * outside - missing * (total / tones.length) * 0.55;
      // A plain triad unless the 7th really sounds.
      if (tones.length === 4) score -= total * 0.06;
      if (bass !== null && mod12(bass) === root) score += total * 0.18;
      if (!best || score > best.score + 1e-9) best = { chord: { root, type }, score };
    }
  }
  return best?.chord ?? null;
}

/** The chord of each half bar (or bar, in an odd meter) from the pitched notes. */
export function readChords(notes: readonly Note[], bars: number, barT: number, halves = 2): (Chord | null)[] {
  const win = barT / halves;
  const n = bars * halves;
  const weights = Array.from({ length: n }, () => new Array<number>(12).fill(0));
  const lowest: { pitch: number; weight: number }[][] = Array.from({ length: n }, () => []);
  for (const note of notes) {
    const end = note.start + note.length;
    for (let i = Math.max(0, Math.floor(note.start / win)); i < n && i * win < end; i++) {
      const overlap = Math.min(end, (i + 1) * win) - Math.max(note.start, i * win);
      if (overlap <= 0) continue;
      const v = (overlap / win) * (0.4 + note.velocity / 127);
      weights[i]![mod12(note.pitch)]! += v;
      lowest[i]!.push({ pitch: note.pitch, weight: v });
    }
  }
  const out: (Chord | null)[] = [];
  for (let i = 0; i < n; i++) {
    const lows = lowest[i]!;
    // The bass: the lowest note heard for at least a fifth of the window.
    const heard = lows.filter((l) => l.weight > 0.2).sort((a, b) => a.pitch - b.pitch)[0];
    const w = weights[i]!;
    if (heard) w[mod12(heard.pitch)]! += 0.35;
    out.push(chordFromWeights(w, heard ? heard.pitch : null));
  }
  // A window with no notes keeps the chord before it (and the first ones take the first chord heard).
  for (let i = 1; i < n; i++) if (!out[i]) out[i] = out[i - 1]!;
  const first = out.find(Boolean) ?? null;
  for (let i = 0; i < n && !out[i]; i++) out[i] = first;
  return out;
}

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** The song's key (Krumhansl's key profiles). */
export function readKey(notes: readonly Note[], firstRoot: number | null = null): { root: number; minor: boolean } {
  const w = new Array<number>(12).fill(0);
  for (const n of notes) w[mod12(n.pitch)]! += n.length;
  let best = { root: 0, minor: false, r: -Infinity };
  const mean = (a: readonly number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const corr = (a: readonly number[], b: readonly number[]) => {
    const ma = mean(a);
    const mb = mean(b);
    let num = 0;
    let da = 0;
    let db = 0;
    for (let i = 0; i < 12; i++) {
      num += (a[i]! - ma) * (b[i]! - mb);
      da += (a[i]! - ma) ** 2;
      db += (b[i]! - mb) ** 2;
    }
    return da && db ? num / Math.sqrt(da * db) : 0;
  };
  const score = (root: number, minor: boolean) => {
    const base = minor ? MINOR_PROFILE : MAJOR_PROFILE;
    return corr(
      w,
      base.map((_, i) => base[mod12(i - root)]!),
    );
  };
  for (let root = 0; root < 12; root++)
    for (const minor of [false, true]) {
      const r = score(root, minor);
      if (r > best.r) best = { root, minor, r };
    }
  // A major key and its relative minor share their notes: the song's first chord settles it.
  const rel = best.minor ? { root: mod12(best.root + 3), minor: false } : { root: mod12(best.root + 9), minor: true };
  if (firstRoot !== null && mod12(firstRoot) === rel.root && mod12(firstRoot) !== best.root && score(rel.root, rel.minor) > best.r - 0.15) return rel;
  return { root: best.root, minor: best.minor };
}

// ---- To the source chord ---------------------------------------------------------------

/**
 * A note heard over `chord`, written over the style's source chord (CMaj7)
 * so that following `chord` plays it again where it was: chord tones keep
 * their job (the 3rd of Am, C, becomes E), other notes keep their scale
 * degree, and the note moves by the root's interval (with the keyboard's High
 * Key: roots above F# play an octave down).
 */
export function toSource(pitch: number, chord: Chord, follow: Follow, source: Chord = SOURCE_CHORD): number {
  if (follow === 'fixed') return pitch;
  const shift = rootShift(source.root, chord.root, DEFAULT_HIGH_KEY);
  const rel = mod12(pitch - chord.root);
  const roles = chordRoles(chord.type);
  const srcRoles = chordRoles(source.type);
  let out: number | null = null;
  for (const role of ['root', 'third', 'fifth', 'seventh'] as const) if (roles[role] === rel && srcRoles[role] !== undefined) out = srcRoles[role]!;
  if (out === null) {
    const from = CHORD_SCALES[chord.type];
    const to = CHORD_SCALES[source.type];
    let d = 0;
    for (let i = 0; i < from.length; i++) if (from[i]! <= rel) d = i;
    out = to[d]! + rel - from[d]!;
  }
  // The same octave as the note, moved back by the root's interval.
  const near = pitch - shift;
  const pc = mod12(source.root + out);
  const up = near + mod12(pc - near);
  const down = up - 12;
  const guess = up - near <= near - down ? up : down;
  // Check it with the keyboard's own fitting: when that plays a different note, a nearby source note that plays back exactly wins.
  if (follow === 'chord') return guess;
  const opts = follow === 'bass' ? { lowLimit: 0, highLimit: 127 } : {};
  const plays = (src: number) => fitExact(src, source, chord, follow, opts);
  if (plays(guess) === pitch) return guess;
  for (const d of [1, -1, 2, -2]) if (plays(guess + d) === pitch) return guess + d;
  return guess;
}

// ---- Sections -----------------------------------------------------------------------

/** How a bar plays: which channels and how strongly. */
interface BarFeel {
  channels: Set<number>;
  energy: number;
}

function barFeels(channels: readonly SongChannel[], bars: number, barT: number): BarFeel[] {
  const feels: BarFeel[] = Array.from({ length: bars }, () => ({ channels: new Set<number>(), energy: 0 }));
  for (const c of channels) {
    if (c.guess === 'skip' && !c.drums) continue;
    const perBar = new Array<number>(bars).fill(0);
    for (const n of c.notes) {
      const b = Math.floor(n.start / barT);
      if (b >= 0 && b < bars) perBar[b]! += (0.3 + n.velocity / 127) * (c.drums ? 0.6 : 1);
    }
    perBar.forEach((v, b) => {
      if (v <= 0) return;
      feels[b]!.channels.add(c.index);
      feels[b]!.energy += Math.min(v, 32);
    });
  }
  return feels;
}

const ROLE_WORDS: [RegExp, SegmentRole][] = [
  [/intro/i, 'intro'],
  [/(outro|ending|end\b|coda|fade)/i, 'ending'],
];

/** Cut the song into stretches: by the file's markers, else by four-bar phrases that play alike. */
export function findSegments(feels: readonly BarFeel[], markers: readonly { bar: number; text: string }[]): SongSegment[] {
  const bars = feels.length;
  let cuts: { start: number; name?: string }[] = [];
  const marks = markers.filter((m) => m.bar > 0 && m.bar < bars);
  if (marks.length >= 1 && markers.length >= 2) {
    cuts = [{ start: 0, name: markers.find((m) => m.bar === 0)?.text }, ...marks.map((m) => ({ start: m.bar, name: m.text }))];
    cuts = cuts.filter((c, i) => i === 0 || c.start > cuts[i - 1]!.start);
  } else {
    // Four-bar phrases; a phrase starts a new stretch when other channels play or the strength changes by a third.
    const P = 4;
    const phrase = (s: number) => {
      const fs = feels.slice(s, Math.min(bars, s + P));
      const ch = new Set<number>();
      for (const f of fs) for (const c of f.channels) ch.add(c);
      return { ch, e: fs.reduce((a, f) => a + f.energy, 0) / Math.max(1, fs.length) };
    };
    let prev: { ch: Set<number>; e: number } | null = null;
    for (let s = 0; s < bars; s += P) {
      const cur = phrase(s);
      const same =
        prev && cur.ch.size === prev.ch.size && [...cur.ch].every((c) => prev!.ch.has(c)) && Math.abs(cur.e - prev.e) <= 0.2 * Math.max(cur.e, prev.e, 1e-9);
      if (!prev || !same) cuts.push({ start: s });
      prev = cur;
    }
  }
  const segs: SongSegment[] = cuts.map((c, i) => {
    const end = cuts[i + 1]?.start ?? bars;
    const e = feels.slice(c.start, end).reduce((a, f) => a + f.energy, 0) / Math.max(1, end - c.start);
    return { start: c.start, bars: end - c.start, role: 'main', section: 'mainA', energy: e, ...(c.name ? { name: c.name } : {}) };
  });
  const top = Math.max(1e-9, ...segs.map((s) => s.energy));
  for (const s of segs) s.energy = Math.round((s.energy / top) * 100) / 100;
  // The intro and the ending: named so, or a quiet first or last stretch of a song with more in it.
  const loudest = (but: SongSegment) => Math.max(0, ...segs.filter((x) => x !== but).map((x) => x.energy));
  segs.forEach((s, i) => {
    const named = ROLE_WORDS.find(([re]) => s.name && re.test(s.name))?.[1];
    if (named) s.role = named;
    else if (segs.length >= 3 && i === 0 && s.energy < loudest(s) * 0.7) s.role = 'intro';
    else if (segs.length >= 3 && i === segs.length - 1 && s.energy < loudest(s) * 0.7) s.role = 'ending';
  });
  assignMains(segs);
  return segs;
}

/** Main A to D for the stretches that are neither intro nor ending: alike in strength, the same Main; quietest first. */
function assignMains(segs: SongSegment[]) {
  const mains = segs.filter((s) => s.role === 'main');
  for (const s of segs) if (s.role === 'intro') s.section = 'introA';
  for (const s of segs) if (s.role === 'ending') s.section = 'endingA';
  if (!mains.length) return;
  const levels = [...new Set(mains.map((s) => s.energy))].sort((a, b) => a - b);
  // Group strengths within 12% of the loudest, then join the closest groups until there are four.
  let groups: number[][] = [];
  for (const e of levels) {
    const g = groups[groups.length - 1];
    if (g && e - g[g.length - 1]! <= 0.12) g.push(e);
    else groups.push([e]);
  }
  while (groups.length > 4) {
    let bestI = 0;
    let gap = Infinity;
    for (let i = 0; i < groups.length - 1; i++) {
      const d = groups[i + 1]![0]! - groups[i]![groups[i]!.length - 1]!;
      if (d < gap) {
        gap = d;
        bestI = i;
      }
    }
    groups = [...groups.slice(0, bestI), [...groups[bestI]!, ...groups[bestI + 1]!], ...groups.slice(bestI + 2)];
  }
  const ids: SectionId[] = ['mainA', 'mainB', 'mainC', 'mainD'];
  for (const s of mains) s.section = ids[groups.findIndex((g) => g.includes(s.energy))]!;
}

// ---- The plan ------------------------------------------------------------------------

/** Read a MIDI song: its channels and the parts they go to, its chords, key and sections. */
export function planMidiSong(m: ImportedMidi, name: string): MidiSongPlan {
  const barT = (m.beatsPerBar * PPQ * 4) / m.beatUnit;
  let end = 0;
  for (const t of m.tracks) for (const n of t.notes) end = Math.max(end, n.start + n.length);
  const bars = Math.max(1, Math.min(999, Math.ceil(end / barT - 1e-6)));
  const channels = guessParts(m.tracks.filter((t) => t.notes.length).map((t, i) => describe(t, i)));
  const pitched = channels
    .filter((c) => !c.drums)
    .flatMap((c) => (c.guess === 'skip' ? c.notes.map((n) => ({ ...n, velocity: Math.round(n.velocity * 0.4) })) : c.notes));
  const halves = m.beatsPerBar % 2 === 0 ? 2 : 1;
  const chords = readChords(pitched, bars, barT, halves);
  if (halves === 1) for (let i = chords.length - 1; i >= 0; i--) chords.splice(i, 0, chords[i]!);
  const markers = m.markers.map((x) => ({ bar: Math.round(x.tick / barT), text: x.text })).filter((x) => x.text);
  const segments = findSegments(barFeels(channels, bars, barT), markers);
  return {
    name,
    tempo: Math.max(30, Math.min(300, Math.round(m.tempo))),
    beatsPerBar: m.beatsPerBar,
    beatUnit: m.beatUnit,
    bars,
    channels,
    chords,
    key: readKey(pitched, chords.find(Boolean)?.root ?? null),
    segments,
  };
}

/** Bars of the song turned into a section's notes: each note moved from its chord to the source chord. */
function cut(plan: MidiSongPlan, parts: Map<PartId, SongChannel[]>, trackOf: Map<PartId, string>, from: number, bars: number, barT: number): Section {
  const notes: Record<string, Note[]> = {};
  const lo = from * barT;
  const hi = (from + bars) * barT;
  const halfT = barT / 2;
  for (const [part, chans] of parts) {
    const id = trackOf.get(part)!;
    const out: Note[] = [];
    for (const c of chans) {
      const moved: { note: Note; win: number }[] = [];
      for (const n of c.notes) {
        if (n.start < lo || n.start >= hi) continue;
        const win = Math.min(plan.chords.length - 1, Math.floor(n.start / halfT));
        const chord = plan.chords[win] ?? SOURCE_CHORD;
        const pitch = toSource(n.pitch, chord, FOLLOW[part]);
        moved.push({ win, note: { id: newId('n'), pitch, start: n.start - lo, length: Math.max(1, Math.min(n.length, hi - n.start)), velocity: n.velocity } });
      }
      // Chords keep one register: each chord's notes go to the octave nearest the channel's own (the keyboard moves them to the nearest chord tones).
      if (FOLLOW[part] === 'chord') {
        const wins = new Map<number, Note[]>();
        for (const m of moved) wins.set(m.win, [...(wins.get(m.win) ?? []), m.note]);
        for (const ns of wins.values()) {
          const avg = ns.reduce((a, n) => a + n.pitch, 0) / ns.length;
          const by = 12 * Math.round((c.pitch - avg) / 12);
          for (const n of ns) n.pitch += by;
        }
      }
      for (const m of moved) out.push({ ...m.note, pitch: Math.max(0, Math.min(127, m.note.pitch)) });
    }
    // Two notes on one key at once (two channels, or a chord tone met twice): one.
    const seen = new Set<string>();
    notes[id] = out
      .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
      .filter((n) => {
        const k = `${n.pitch}:${n.start}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
  }
  return { bars, notes };
}

/** How alike two cuts are (0–1): the notes they share, at the same place in the bar. */
function alikeNotes(a: Section, b: Section, barT: number, fixed: ReadonlySet<string>): number {
  const key = (t: string, n: Note) => `${t}:${fixed.has(t) ? n.pitch : mod12(n.pitch)}:${Math.round(n.start / (barT / 16))}`;
  const keys = (s: Section) => new Set(Object.entries(s.notes).flatMap(([t, ns]) => ns.map((n) => key(t, n))));
  const x = keys(a);
  const y = keys(b);
  if (!x.size && !y.size) return 1;
  let both = 0;
  for (const k of x) if (y.has(k)) both++;
  return both / (x.size + y.size - both);
}

/** The loop a Main plays: 2, 4 or 8 bars from its stretch of the song, as short as repeats allow. */
function mainLoop(plan: MidiSongPlan, parts: Map<PartId, SongChannel[]>, trackOf: Map<PartId, string>, seg: SongSegment, barT: number): Section {
  const len = seg.bars >= 4 ? 4 : seg.bars >= 2 ? 2 : 1;
  const four = cut(plan, parts, trackOf, seg.start, len, barT);
  const fixed = new Set([...trackOf].filter(([p]) => FOLLOW[p] === 'fixed').map(([, id]) => id));
  const alike = (x: Section, y: Section) => alikeNotes(x, y, barT, fixed);
  if (len === 4) {
    const a = cut(plan, parts, trackOf, seg.start, 2, barT);
    const b = cut(plan, parts, trackOf, seg.start + 2, 2, barT);
    if (alike(a, b) >= 0.85) return a;
    if (seg.bars >= 8) {
      const next = cut(plan, parts, trackOf, seg.start + 4, 4, barT);
      if (alike(four, next) < 0.5) return cut(plan, parts, trackOf, seg.start, 8, barT);
    }
  }
  return four;
}

/** The chord names of bars `from` … `from + bars` ("C G" for a bar with two). */
export function barChords(plan: Pick<MidiSongPlan, 'chords'>, from: number, bars: number): string[] {
  const out: string[] = [];
  for (let b = from; b < from + bars; b++) {
    const x = plan.chords[b * 2] ?? null;
    const y = plan.chords[b * 2 + 1] ?? null;
    if (!x) out.push('');
    else if (y && (y.root !== x.root || y.type !== x.type)) out.push(`${chordName(x)} ${chordName(y)}`);
    else out.push(chordName(x));
  }
  return out;
}

export interface SongStyleResult {
  style: Style;
  /** The sections taken from the song (the rest were made from them). */
  fromSong: SectionId[];
  made: SectionId[];
}

/**
 * The style from a plan, with the channels sent to `targets` (by channel
 * index; the plan's guesses otherwise) and the segments as given.
 */
export function styleFromMidiSong(
  plan: MidiSongPlan,
  targets: Partial<Record<number, ChannelTarget>> = {},
  segments: readonly SongSegment[] = plan.segments,
): SongStyleResult {
  const style = blankStyle(plan.name || 'From a MIDI song');
  style.tempo = plan.tempo;
  style.beatsPerBar = plan.beatsPerBar;
  style.beatUnit = plan.beatUnit;
  const barT = (plan.beatsPerBar * PPQ * 4) / plan.beatUnit;
  const parts = new Map<PartId, SongChannel[]>();
  for (const c of plan.channels) {
    const to = targets[c.index] ?? c.guess;
    if (to === 'skip') continue;
    parts.set(to, [...(parts.get(to) ?? []), c]);
  }
  const trackOf = new Map<PartId, string>();
  style.tracks = style.tracks.map((t) => {
    trackOf.set(t.part, t.id);
    const chans = parts.get(t.part);
    const first = chans?.[0];
    if (!first) return t;
    const drums = t.part.startsWith('rhythm');
    return {
      ...t,
      name: chans.length === 1 && first.name && !/^Channel \d+$/.test(first.name) ? first.name.slice(0, 40) : PART_NAMES[t.part],
      voice: soundFor({ program: first.program, msb: 0, lsb: 0 }, drums),
      follow: FOLLOW[t.part],
    };
  });

  const segs = segments.filter((s) => s.bars > 0 && s.start < plan.bars);
  const sections: Partial<Record<SectionId, Section>> = {};
  const fromSong: SectionId[] = [];
  // Each Main from its longest stretch of the song.
  for (const id of ['mainA', 'mainB', 'mainC', 'mainD'] as const) {
    const seg = segs.filter((s) => s.section === id).sort((a, b) => b.bars - a.bars || a.start - b.start)[0];
    if (!seg) continue;
    sections[id] = mainLoop(plan, parts, trackOf, seg, barT);
    fromSong.push(id);
  }
  // Each Main's fill: the bar before the song moves into it from another section.
  for (const [i, s] of segs.entries()) {
    const prev = segs[i - 1];
    if (!prev || !s.section.startsWith('main') || prev.section === s.section || prev.bars < 2) continue;
    const fill = `fill${s.section.slice(4)}` as SectionId;
    if (sections[fill]) continue;
    sections[fill] = cut(plan, parts, trackOf, s.start - 1, 1, barT);
    fromSong.push(fill);
  }
  // The intro and the ending, as the song plays them (up to 8 and 4 bars).
  const intro = segs.find((s) => s.section === 'introA');
  if (intro) {
    const n = Math.min(8, intro.bars);
    sections.introA = cut(plan, parts, trackOf, intro.start + intro.bars - n, n, barT);
    fromSong.push('introA');
  }
  const ending = [...segs].reverse().find((s) => s.section === 'endingA');
  const last = segs[segs.length - 1];
  const endFrom = ending ?? (last && last.section.startsWith('main') ? last : null);
  if (endFrom) {
    const n = Math.min(4, Math.max(1, ending ? endFrom.bars : Math.min(2, endFrom.bars)));
    sections.endingA = cut(plan, parts, trackOf, endFrom.start + endFrom.bars - n, n, barT);
    fromSong.push('endingA');
  }
  // No Main at all (a song of only intro and ending): the middle of the song is Main A.
  if (!fromSong.some((id) => id.startsWith('main'))) {
    sections.mainA = cut(plan, parts, trackOf, Math.max(0, Math.floor(plan.bars / 2) - 2), Math.min(4, plan.bars), barT);
    fromSong.push('mainA');
  }
  style.sections = sections;
  // The rest made from these, as "Make sections for me" does.
  const missing = (['mainB', 'mainC', 'mainD', 'fillA', 'fillB', 'fillC', 'fillD', 'break', 'introB', 'introC', 'endingB', 'endingC'] as const).filter(
    (id) => !sections[id] && (!id.startsWith('main') || sections.mainA),
  );
  const { style: full, made } = makeSections(style, missing);
  full.song = songLayout(plan, segs, full);
  const key = `${noteName(plan.key.root)}${plan.key.minor ? ' minor' : ' major'}`;
  full.notes = `Made from a MIDI song: ${plan.tempo} BPM, ${key}, ${plan.bars} bars in ${segs.length} ${segs.length === 1 ? 'section' : 'sections'}.`;
  return { style: full, fromSong, made };
}

/** The Song laid out like the MIDI song: each stretch played by its section, with the song's chords; the bar before a new Main is its fill. */
function songLayout(plan: MidiSongPlan, segs: readonly SongSegment[], style: Style): SongPart[] {
  const parts: SongPart[] = [];
  const push = (section: SectionId, from: number, bars: number) => {
    if (bars <= 0 || !style.sections[section]) return;
    for (let b = from; b < from + bars; b += MAX_PART_BARS) {
      const n = Math.min(MAX_PART_BARS, from + bars - b);
      const chords = barChords(plan, b, n);
      if (!chords[0]) chords[0] = chordName(plan.chords.find(Boolean) ?? { root: plan.key.root, type: plan.key.minor ? 'min' : 'maj' });
      parts.push({ id: newId('p'), section, bars: n, chords });
    }
  };
  segs.forEach((s, i) => {
    const next = segs[i + 1];
    if (s.section === 'introA' || s.section === 'endingA') {
      // The section plays its own length; a longer stretch plays Main A before it (intro) or after it (ending).
      const own = Math.min(s.bars, style.sections[s.section]?.bars ?? s.bars);
      if (s.section === 'introA') {
        push('mainA', s.start, s.bars - own);
        push('introA', s.start + s.bars - own, own);
      } else {
        push(segs[i - 1]?.section.startsWith('main') ? segs[i - 1]!.section : 'mainA', s.start, s.bars - own);
        push('endingA', s.start + s.bars - own, own);
      }
      return;
    }
    const fill = next && next.section.startsWith('main') && next.section !== s.section ? (`fill${next.section.slice(4)}` as SectionId) : null;
    // The last stretch ends with the ending (when there is no ending stretch of its own).
    const endsSong = !next && !segs.some((x) => x.section === 'endingA') && style.sections.endingA;
    const tail = endsSong ? Math.min(style.sections.endingA!.bars, Math.max(0, s.bars - 1)) : 0;
    if (fill && style.sections[fill] && s.bars > 1) {
      push(s.section, s.start, s.bars - 1);
      push(fill, s.start + s.bars - 1, 1);
    } else {
      push(s.section, s.start, s.bars - tail);
      if (tail) push('endingA', s.start + s.bars - tail, tail);
    }
  });
  return parts.length ? parts : [{ id: newId('p'), section: 'mainA', bars: 4, chords: barChords(plan, 0, 4) }];
}
