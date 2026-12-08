// Starting points: a whole style from a kind of music, made the way an
// arranger keyboard's preset styles are (Intro A–C, Main A–D from sparse to
// full, a fill into each Main, a Break and Ending A–C, all eight parts, a
// placed and balanced mix; see arranger.ts and genres.ts), and parts made
// for a section on request. Everything is written over the source chord
// (CMaj7), the way Yamaha styles are written, so it follows every chord played.

import type { Note, PartId, SectionId, Style, Track } from '../model';
import { barTicks, newId, PPQ } from '../model';
import { basicBeat, basicBeats, snareBuildUp, autoPad, type BeatPattern } from '../theory/patterns';
import { drumNotes, seeded, STRAIGHT } from '../theory/notation';
import { atLevel, styleFromDef } from './arranger';
import { GENRE_DEFS } from './genres';
import { STARTER_LEVELS } from './starterMix';
import { blankStyle } from './files';
import { makePart } from './song';

export interface Genre {
  id: string;
  name: string;
  tempo: number;
  beat: string;
  /** Slow music gets a soft pad by itself. */
  slow: boolean;
  /** Where it is listed: "Pop & Rock", "Latin", … */
  group?: string;
}

/** Every kind of music a style can start from, grouped as the keyboard lists them. */
export const GENRES: Genre[] = GENRE_DEFS.map((d) => ({
  id: d.id,
  name: d.name,
  tempo: d.tempo,
  beat: `${d.beatsPerBar}/${d.beatUnit}`,
  slow: d.tempo < 90,
  group: d.group,
}));

/** The groups of GENRES, in order. */
export const GENRE_GROUPS: string[] = [...new Set(GENRE_DEFS.map((d) => d.group))];

/** Recorded sounds each kind of music plays, by part. */
export const GENRE_SOUNDS: Record<string, Record<PartId, string>> = Object.fromEntries(GENRE_DEFS.map((d) => [d.id, d.sounds]));

/**
 * A kind of music's Main A beat as a starter beat (for "make parts for me"
 * with a kind of music that has no beat of its own in the beat library).
 */
export function genreBeat(id: string): BeatPattern | null {
  const def = GENRE_DEFS.find((d) => d.id === id);
  const groove = def && atLevel(def.drums, 0);
  if (!def || !groove) return null;
  const barT = barTicks(def);
  const bars = Math.max(1, ...groove.map(([, b]) => (typeof b === 'string' ? 1 : b.length)));
  const notes = drumNotes(groove, { barT, beatT: (PPQ * 4) / def.beatUnit, bars, feel: STRAIGHT, rnd: seeded(id) });
  return { id: def.id, name: def.name, tempo: def.tempo, beatsPerBar: def.beatsPerBar, beatUnit: def.beatUnit, bars, swing: def.swing ? (def.swing - 0.5) * 6 : 0, notes };
}

function beatFor(id: string): BeatPattern {
  return basicBeat(id) ?? genreBeat(id) ?? basicBeats()[0]!;
}

const fresh = (ns: Note[]) => ns.map((n) => ({ ...n, id: newId('n') }));

/** The beat repeated (or cut) to fill `bars` bars. */
export function drumsFor(beat: BeatPattern, bars: number, barT: number): Note[] {
  const out: Note[] = [];
  const beatLen = beat.bars * barT;
  for (let at = 0; at < bars * barT; at += beatLen) {
    for (const n of beat.notes) if (at + n.start < bars * barT) out.push({ ...n, id: newId('n'), start: at + n.start });
  }
  return out;
}

/** A bass line on the chord's root (C, written over CMaj7) following the kick drum, with a fifth and octave now and then. */
export function bassFor(drums: Note[], bars: number, barT: number, beatsPerBar: number): Note[] {
  const kicks = drums.filter((n) => (n.pitch === 35 || n.pitch === 36) && n.start < bars * barT).map((n) => n.start);
  const beatT = barT / beatsPerBar;
  const starts = kicks.length ? [...new Set(kicks)].sort((a, b) => a - b) : Array.from({ length: bars * beatsPerBar }, (_, i) => i * beatT);
  const out: Note[] = [];
  starts.forEach((s, i) => {
    const next = starts[i + 1] ?? bars * barT;
    const length = Math.max(PPQ / 4, Math.min(next - s, beatT * 2) - PPQ / 16);
    // Mostly the root; the last note of each bar leads on with the fifth or the octave.
    const lastInBar = Math.floor(next / barT) !== Math.floor(s / barT) || next === bars * barT;
    const pitch = lastInBar && i % 2 === 1 ? 43 : lastInBar ? 48 : 36;
    out.push({ id: newId('n'), pitch, start: s, length, velocity: i % 2 ? 96 : 110 });
  });
  return out;
}

/** CMaj7 chord hits on the off-beats (a keyboard "chord" part). */
export function chordsFor(bars: number, barT: number, beatsPerBar: number, slow: boolean): Note[] {
  const voicing = [64, 67, 71, 72];
  const beatT = barT / beatsPerBar;
  const out: Note[] = [];
  for (let b = 0; b < bars * beatsPerBar; b++) {
    if (slow) {
      if (b % beatsPerBar !== 0) continue;
      for (const p of voicing) out.push({ id: newId('n'), pitch: p, start: b * beatT, length: barT - PPQ / 8, velocity: 72 });
    } else {
      for (const p of voicing) out.push({ id: newId('n'), pitch: p, start: b * beatT + beatT / 2, length: beatT / 2 - PPQ / 16, velocity: 84 });
    }
  }
  return out;
}

/** A soft pad held across the section, a new chord each bar (written over CMaj7). */
export function padFor(bars: number, barT: number): Note[] {
  const out: Note[] = [];
  for (let b = 0; b < bars; b++) out.push(...autoPad({ root: 0, type: 'maj7' }, b * barT, barT, 64));
  return out;
}

/** A short riff for the phrase part: chord tones in eighths. */
export function phraseFor(bars: number, barT: number): Note[] {
  const line = [72, 76, 79, 76, 83, 79, 76, 72];
  const out: Note[] = [];
  for (let b = 0; b < bars; b += 2) {
    line.forEach((p, i) => {
      const start = b * barT + i * (PPQ / 2);
      if (start < bars * barT) out.push({ id: newId('n'), pitch: p, start, length: PPQ / 2 - PPQ / 16, velocity: 92 - (i % 2) * 12 });
    });
  }
  return out;
}

/** A one-bar fill: the beat's first half, then a snare build-up, and a crash to land on. */
export function fillFor(beat: BeatPattern, barT: number, beatsPerBar: number, beatUnit: number): Note[] {
  const half = barT / 2;
  const groove = drumsFor(beat, 1, barT).filter((n) => n.start < half);
  const roll = snareBuildUp({ bars: 1, beatsPerBar, beatUnit, pitch: 38, startVelocity: 70, endVelocity: 124 }).notes.filter((n) => n.start >= half);
  return [...groove, ...fresh(roll)];
}

/** A whole style from a kind of music (an unknown id gives the first one). */
export function styleFromGenre(id: string): Style {
  const def = GENRE_DEFS.find((d) => d.id === id) ?? GENRE_DEFS[0]!;
  const style = styleFromDef(def, blankStyle(def.name), STARTER_LEVELS[def.id]);
  style.song = DEMO_SONG.map((s) => makePart(style, s));
  return style;
}

/** The song a new style opens with (Song mode): every section in a row, building from Main A to Main D, as a preset's demo does. */
const DEMO_SONG: readonly SectionId[] = ['introB', 'mainA', 'fillA', 'mainB', 'fillB', 'mainC', 'fillC', 'mainD', 'break', 'mainD', 'endingC'];

/** What "Make parts for me" can make for a section. */
export interface MakeChoice {
  beat: string;
  drums: boolean;
  bass: boolean;
  chords: boolean;
  pad: boolean;
  phrase: boolean;
  buildUp: boolean;
}

/** Fill the chosen parts of `section` (replacing what they had). */
export function makeParts(style: Style, section: SectionId, c: MakeChoice): Style {
  const sec = style.sections[section];
  if (!sec) return style;
  const beat = beatFor(c.beat);
  const barT = barTicks(style);
  const bpb = style.beatsPerBar;
  const bars = sec.bars;
  const slow = style.tempo < 90;
  let drums = drumsFor(beat, bars, barT);
  if (c.buildUp) {
    const roll = snareBuildUp({ bars: Math.min(bars, 2), beatsPerBar: bpb, beatUnit: style.beatUnit, pitch: 38, startVelocity: 64, endVelocity: 126 }).notes;
    const from = (bars - Math.min(bars, 2)) * barT;
    drums = [...drums.filter((n) => n.start < from || n.pitch === 36), ...roll.map((n) => ({ ...n, id: newId('n'), start: n.start + from }))];
  }
  const notes = { ...sec.notes };
  const set = (part: Track['part'], ns: Note[]) => {
    const t = style.tracks.find((x) => x.part === part);
    if (t) notes[t.id] = ns;
  };
  if (c.drums) set('rhythm1', drums);
  if (c.bass) set('bass', bassFor(drums, bars, barT, bpb));
  if (c.chords) set('chord1', chordsFor(bars, barT, bpb, slow));
  if (c.pad) set('pad', padFor(bars, barT));
  if (c.phrase) set('phrase1', phraseFor(bars, barT));
  return { ...style, sections: { ...style.sections, [section]: { ...sec, notes } } };
}
