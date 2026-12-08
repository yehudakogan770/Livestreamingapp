// Starting points: a whole style from a kind of music (Intro, Main A and B,
// fills with a snare build-up, an Ending), and parts made for a section on
// request. Everything is written over the source chord (CMaj7), the way
// Yamaha styles are written, so it follows every chord played.

import type { Note, SectionId, Style, Track } from '../model';
import { barTicks, newId, PPQ } from '../model';
import { basicBeat, basicBeats, snareBuildUp, autoPad, type BeatPattern } from '../theory/patterns';
import { blankStyle } from './files';

export interface Genre {
  id: string;
  name: string;
  tempo: number;
  beat: string;
  /** Slow music gets a soft pad by itself. */
  slow: boolean;
}

export const GENRES: Genre[] = basicBeats().map((b) => ({
  id: b.id,
  name: b.name,
  tempo: b.tempo,
  beat: `${b.beatsPerBar}/${b.beatUnit}`,
  slow: b.tempo < 90,
}));

/** Recorded sounds that suit each kind of music (parts not listed keep the defaults). */
const GENRE_SOUNDS: Record<string, Partial<Record<Track['part'], string>>> = {
  house: { rhythm1: 's-kit-edm', rhythm2: 's-kit-edm', bass: 's-edm-dark-bass', chord1: 's-edm-house-piano', chord2: 's-edm-pluck', pad: 's-edm-warm-pad', phrase1: 's-edm-saw-brass', phrase2: 's-edm-supersaw' },
  trap: { rhythm1: 's-kit-trap', rhythm2: 's-kit-trap', bass: 's-edm-808', chord1: 's-ep-tine', chord2: 's-edm-pluck', pad: 's-edm-airy-pad', phrase1: 's-edm-future-stab', phrase2: 's-lead-square' },
  pop: {},
  reggaeton: { rhythm1: 's-kit-trap', rhythm2: 's-kit-trap', bass: 's-edm-808', chord1: 's-guitar-nylon', pad: 's-pad-warm', phrase1: 's-synth-brass1' },
  'boom-bap': { rhythm1: 's-kit-808', rhythm2: 's-kit-808', bass: 's-bass-finger', chord1: 's-ep-tine', pad: 's-strings', phrase1: 's-sax-alto' },
  dnb: { rhythm1: 's-kit-edm', rhythm2: 's-kit-edm', bass: 's-edm-reese', chord1: 's-ep-fm', pad: 's-edm-airy-pad', phrase1: 's-edm-supersaw' },
  hora: { chord1: 's-accordion', chord2: 's-guitar-nylon', phrase1: 's-clarinet', phrase2: 's-violin' },
  'six-eight': { chord1: 's-grand', chord2: 's-guitar-nylon', pad: 's-strings-slow', phrase1: 's-flute' },
  waltz: { rhythm1: 's-kit-brush', rhythm2: 's-kit-brush', bass: 's-bass-acoustic', chord1: 's-grand', pad: 's-strings', phrase1: 's-violin' },
};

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

type Parts = Partial<Record<Track['part'], Note[]>>;

function put(style: Style, id: SectionId, bars: number, parts: Parts) {
  const notes: Record<string, Note[]> = {};
  for (const t of style.tracks) {
    const ns = parts[t.part];
    if (ns?.length) notes[t.id] = ns;
  }
  style.sections[id] = { bars, notes };
}

/** A whole style from a kind of music. */
export function styleFromGenre(id: string): Style {
  const beat = basicBeat(id) ?? basicBeats()[0]!;
  const genre = GENRES.find((g) => g.id === beat.id)!;
  const style = blankStyle(beat.name);
  const sounds = GENRE_SOUNDS[beat.id] ?? {};
  style.tracks = style.tracks.map((t) => ({ ...t, voice: sounds[t.part] ?? t.voice }));
  style.tempo = beat.tempo;
  style.beatsPerBar = beat.beatsPerBar;
  style.beatUnit = beat.beatUnit;
  const barT = barTicks(style);
  const bpb = beat.beatsPerBar;
  const slow = genre.slow;

  const mainBars = 4;
  const drumsA = drumsFor(beat, mainBars, barT);
  // Main B: the same groove with the open hat and a crash at the top (busier).
  const drumsB = [
    ...drumsFor(beat, mainBars, barT),
    { id: newId('n'), pitch: 49, start: 0, length: PPQ, velocity: 110 },
    ...Array.from({ length: mainBars * bpb }, (_, i) => ({
      id: newId('n'),
      pitch: 46,
      start: i * (barT / bpb) + barT / bpb / 2,
      length: PPQ / 4,
      velocity: 80,
    })),
  ];
  put(style, 'mainA', mainBars, {
    rhythm1: drumsA,
    bass: bassFor(drumsA, mainBars, barT, bpb),
    chord1: chordsFor(mainBars, barT, bpb, slow),
    pad: slow ? padFor(mainBars, barT) : [],
  });
  put(style, 'mainB', mainBars, {
    rhythm1: drumsB,
    bass: bassFor(drumsA, mainBars, barT, bpb),
    chord1: chordsFor(mainBars, barT, bpb, slow),
    pad: padFor(mainBars, barT),
    phrase1: phraseFor(mainBars, barT),
  });
  put(style, 'fillA', 1, { rhythm1: fillFor(beat, barT, bpb, beat.beatUnit), bass: bassFor(drumsA, 1, barT, bpb).filter((n) => n.start < barT / 2) });
  put(style, 'fillB', 1, { rhythm1: fillFor(beat, barT, bpb, beat.beatUnit), bass: bassFor(drumsA, 1, barT, bpb).filter((n) => n.start < barT / 2) });
  put(style, 'introA', 2, {
    rhythm1: drumsFor(beat, 2, barT).filter((n) => n.pitch !== 36 && n.pitch !== 35),
    pad: padFor(2, barT),
    chord1: chordsFor(2, barT, bpb, true),
  });
  put(style, 'endingA', 2, {
    rhythm1: [
      ...drumsFor(beat, 1, barT),
      { id: newId('n'), pitch: 36, start: barT, length: PPQ, velocity: 120 },
      { id: newId('n'), pitch: 49, start: barT, length: PPQ * 2, velocity: 120 },
    ],
    bass: [...bassFor(drumsA, 1, barT, bpb), { id: newId('n'), pitch: 36, start: barT, length: barT - PPQ / 4, velocity: 110 }],
    chord1: [64, 67, 71, 72].map((p) => ({ id: newId('n'), pitch: p, start: barT, length: barT - PPQ / 4, velocity: 90 })),
    pad: padFor(2, barT),
  });
  return style;
}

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
  const beat = basicBeat(c.beat) ?? basicBeats()[0]!;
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
