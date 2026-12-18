// Sheet music: notes in ticks turned into what a page of notation shows. The
// notes are quantized for reading (to a grid chosen or found), sorted onto a
// treble, bass or grand staff (or a drum staff), cut at the bar lines with
// ties, written in note values a reader expects (no note hides a beat in
// simple time, halves on the strong beats), spelled in the key with the
// accidentals a bar needs, and beamed by the beat. The drawing (ui/sheetDraw)
// and the MusicXML file (formats/musicxml.ts) both read this.
//
// Times are model ticks (PPQ to a quarter note). Pitches are MIDI numbers.

import { PPQ } from '../model';
import { mod12 } from './chords';

/** Which staff (or staves) a part is written on. */
export type StaffChoice = 'auto' | 'treble' | 'bass' | 'grand' | 'drums';
export type Clef = 'treble' | 'bass' | 'percussion';

/** Note values, longest first. */
export const VALUES = ['whole', 'half', 'quarter', 'eighth', '16th', '32nd'] as const;
export type NoteValue = (typeof VALUES)[number];
/** Ticks of each note value (undotted). */
export const VALUE_TICKS: Record<NoteValue, number> = {
  whole: PPQ * 4,
  half: PPQ * 2,
  quarter: PPQ,
  eighth: PPQ / 2,
  '16th': PPQ / 4,
  '32nd': PPQ / 8,
};

/** A key signature: sharps (above 0) or flats (below 0), and major or minor. */
export interface KeySig {
  fifths: number;
  minor: boolean;
}

/** Letter names, in order up the scale. */
export const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
export type Step = (typeof STEPS)[number];

/** One notehead. */
export interface Head {
  pitch: number;
  step: Step;
  /** −1 flat, 0 natural, 1 sharp (2/−2 double, rarely). */
  alter: number;
  octave: number;
  /** Steps up from middle C's line (C4 = 0, D4 = 1 … B4 = 6, C5 = 7). Drums: the display position. */
  diatonic: number;
  /** The accidental printed before it (none when the key and the bar already say it). */
  accidental: 'sharp' | 'flat' | 'natural' | 'double-sharp' | 'double-flat' | null;
  /** Tied to the same note in the next event of its voice. */
  tie: boolean;
  /** Drums: an x notehead (cymbals, hats, claps, rims). */
  x?: boolean;
  /** Drums: an open hi-hat (a small circle over it). */
  open?: boolean;
  /** A rhythm slash (a chords-only sheet: one a beat, no stem). */
  slash?: boolean;
}

/** A note, chord or rest in one voice. */
export interface Ev {
  /** Ticks from the bar's start. */
  start: number;
  /** Ticks it lasts (the value with its dot). */
  dur: number;
  value: NoteValue;
  dots: 0 | 1;
  /** Empty: a rest. */
  heads: Head[];
  /** A whole-bar rest (drawn in the middle of the bar, whatever the meter). */
  measureRest?: boolean;
  /** Beam: where this note sits in its beam group (none: not beamed). */
  beam?: 'begin' | 'continue' | 'end';
}

/** One voice of one staff in one bar. */
export interface Voice {
  /** 1 (stems up when two voices share a staff), 2 (stems down). */
  n: 1 | 2;
  /** 'auto': a single voice, stems by where its notes sit. */
  stem: 'auto' | 'up' | 'down';
  events: Ev[];
}

export interface StaffBar {
  clef: Clef;
  voices: Voice[];
}

export interface Bar {
  /** 0-based bar number. */
  index: number;
  /** Ticks in the bar. */
  length: number;
  staves: StaffBar[];
  /** Chord symbols, at ticks from the bar's start. */
  chords: { at: number; name: string }[];
  /** A rehearsal mark (the section starting here). */
  mark?: string;
}

export interface Sheet {
  clefs: Clef[];
  key: KeySig;
  beatsPerBar: number;
  beatUnit: number;
  /** The grid notes were quantized to (ticks). */
  grid: number;
  bars: Bar[];
}

export interface SheetNote {
  pitch: number;
  /** Ticks from the start. */
  start: number;
  length: number;
}

export interface SheetInput {
  notes: readonly SheetNote[];
  /** Bars shown (at least the bars with notes). */
  bars: number;
  beatsPerBar: number;
  beatUnit: number;
  staff: StaffChoice;
  key: KeySig;
  /** Quantize grid in ticks (0: found from the notes). */
  grid?: number;
  /** Chord symbols, at ticks from the start. */
  chords?: readonly { tick: number; name: string }[];
  /** Rehearsal marks, at bars. */
  marks?: readonly { bar: number; text: string }[];
  /** Chords only: a slash on every beat under the chord symbols (the notes are not shown). */
  slashes?: boolean;
}

// ---- Keys and spelling ----------------------------------------------------------

/** Major keys by sharps/flats: the tonic's pitch class for −7 … 7 fifths. */
const MAJOR_FIFTHS: Record<number, number> = { 0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 1: -5, 8: -4, 3: -3, 10: -2, 5: -1 };

/** The key signature of a key (F# major takes 6 sharps; Db, Ab, Eb, Bb are flats). */
export function keySignature(root: number, minor: boolean): KeySig {
  const major = minor ? mod12(root + 3) : mod12(root);
  return { fifths: MAJOR_FIFTHS[major] ?? 0, minor };
}

/** Steps (C = 0 … B = 6) the key signature sharpens or flattens, in the order written. */
export function keySteps(fifths: number): number[] {
  const sharps = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
  const flats = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F
  return fifths >= 0 ? sharps.slice(0, fifths) : flats.slice(0, -fifths);
}

const NATURAL_PC = [0, 2, 4, 5, 7, 9, 11];

/** The alteration the key gives each step (C … B). */
function keyAlters(fifths: number): number[] {
  const out = [0, 0, 0, 0, 0, 0, 0];
  for (const s of keySteps(fifths)) out[s] = fifths >= 0 ? 1 : -1;
  return out;
}

/** The key's major tonic (pitch class). */
function majorTonic(fifths: number): number {
  return mod12(fifths * 7);
}

/**
 * How pitch class `pc` is spelled in `key`: the key's own notes as the
 * signature has them; others with sharps in sharp keys and flats in flat
 * keys, except a minor key's raised 7th (the leading tone), always a sharp
 * or natural above the 6th.
 */
export function spell(pc: number, key: KeySig): { step: number; alter: number } {
  const alters = keyAlters(key.fifths);
  for (let s = 0; s < 7; s++) if (mod12(NATURAL_PC[s]! + alters[s]!) === pc) return { step: s, alter: alters[s]! };
  const tonic = key.minor ? mod12(majorTonic(key.fifths) + 9) : majorTonic(key.fifths);
  // The minor key's leading tone: the step below the tonic, raised.
  if (key.minor && mod12(tonic - 1) === pc) {
    const tonicStep = stepOfTonic(key);
    const step = (tonicStep + 6) % 7;
    return { step, alter: alterFor(step, pc) };
  }
  // A natural against the signature (B natural in F major, F natural in G major).
  for (let s = 0; s < 7; s++) if (NATURAL_PC[s] === pc) return { step: s, alter: 0 };
  // Otherwise a sharp in sharp keys (and C major), a flat in flat keys.
  const sharpSide = key.fifths >= 0;
  for (let s = 0; s < 7; s++) {
    const a = alterFor(s, pc);
    if (sharpSide ? a === alters[s]! + 1 : a === alters[s]! - 1) return { step: s, alter: a };
  }
  return { step: 0, alter: 0 };
}

/** The step (C = 0 … B = 6) of the key's tonic. */
function stepOfTonic(key: KeySig): number {
  const alters = keyAlters(key.fifths);
  const tonic = key.minor ? mod12(majorTonic(key.fifths) + 9) : majorTonic(key.fifths);
  for (let s = 0; s < 7; s++) if (mod12(NATURAL_PC[s]! + alters[s]!) === tonic) return s;
  return 0;
}

/** The alteration (−2 … 2) that makes step `s` sound pitch class `pc` (99 when it can't). */
function alterFor(s: number, pc: number): number {
  let d = mod12(pc - NATURAL_PC[s]!);
  if (d > 6) d -= 12;
  return Math.abs(d) <= 2 ? d : 99;
}

/** The head of MIDI `pitch` spelled in `key` (its accidental decided later, bar by bar). */
export function headOf(pitch: number, key: KeySig): Head {
  const { step, alter } = spell(mod12(pitch), key);
  // The octave of the written letter (B#3 sounds as C4; Cb5 sounds as B4).
  const octave = Math.floor((pitch - alter) / 12) - 1;
  return { pitch, step: STEPS[step]!, alter, octave, diatonic: (octave - 4) * 7 + step, accidental: null, tie: false };
}

// ---- Drums --------------------------------------------------------------------------

/**
 * Where each General MIDI drum key is written on the drum staff (diatonic
 * steps from middle C, as a treble staff: 3 = F4, the bottom space), its
 * notehead, and its voice (1: hands, stems up; 2: feet, stems down).
 * Following the Percussive Arts Society's drum-set key.
 */
const DRUM_MAP: Record<number, { pos: number; x?: boolean; open?: boolean; voice: 1 | 2 }> = {
  35: { pos: 3, voice: 2 }, // acoustic kick: F4
  36: { pos: 3, voice: 2 }, // kick
  37: { pos: 7, x: true, voice: 1 }, // side stick: C5 x
  38: { pos: 7, voice: 1 }, // snare: C5
  39: { pos: 7, x: true, voice: 1 }, // clap: C5 x
  40: { pos: 7, voice: 1 }, // electric snare
  41: { pos: 4, voice: 1 }, // low floor tom: G4
  43: { pos: 5, voice: 1 }, // floor tom: A4
  45: { pos: 8, voice: 1 }, // low tom: D5
  47: { pos: 8, voice: 1 }, // low-mid tom: D5
  48: { pos: 9, voice: 1 }, // high-mid tom: E5
  50: { pos: 9, voice: 1 }, // high tom: E5
  42: { pos: 11, x: true, voice: 1 }, // closed hi-hat: G5 x
  44: { pos: 1, x: true, voice: 2 }, // pedal hi-hat: D4 x
  46: { pos: 11, x: true, open: true, voice: 1 }, // open hi-hat: G5 x, open
  49: { pos: 12, x: true, voice: 1 }, // crash: A5 x
  57: { pos: 12, x: true, voice: 1 }, // crash 2
  51: { pos: 10, x: true, voice: 1 }, // ride: F5 x
  59: { pos: 10, x: true, voice: 1 }, // ride 2
  53: { pos: 10, x: true, voice: 1 }, // ride bell
  52: { pos: 12, x: true, voice: 1 }, // china
  55: { pos: 12, x: true, voice: 1 }, // splash
  54: { pos: 11, x: true, voice: 1 }, // tambourine
  56: { pos: 9, x: true, voice: 1 }, // cowbell
};

/** Where drum key `pitch` is written (other percussion: on the middle line with an x). */
export function drumPlace(pitch: number): { pos: number; x: boolean; open: boolean; voice: 1 | 2 } {
  const d = DRUM_MAP[pitch];
  return d ? { pos: d.pos, x: !!d.x, open: !!d.open, voice: d.voice } : { pos: 6, x: true, open: false, voice: 1 };
}

/** What the drum staff's positions are called (for MusicXML's display step). */
export function drumDisplay(pos: number): { step: Step; octave: number } {
  const p = pos + 28; // diatonic from C0
  return { step: STEPS[((p % 7) + 7) % 7]!, octave: Math.floor(p / 7) };
}

// ---- Quantizing ---------------------------------------------------------------------

/** Quantize grids offered (ticks): 1/4, 1/8, 1/16, 1/32 notes. */
export const GRIDS = [PPQ, PPQ / 2, PPQ / 4, PPQ / 8] as const;

/**
 * The grid that reads `notes` best: the coarsest of 1/8, 1/16, 1/32 that
 * keeps nearly every start where it was played (within a third of a step).
 */
export function findGrid(notes: readonly SheetNote[]): number {
  if (!notes.length) return PPQ / 4;
  for (const g of [PPQ / 2, PPQ / 4]) {
    const off = notes.filter((n) => {
      const r = n.start % g;
      return Math.min(r, g - r) > g / 6;
    }).length;
    if (off <= notes.length * 0.08) return g;
  }
  return PPQ / 8;
}

// ---- Durations ----------------------------------------------------------------------

/** Meter facts: the bar, the beat a reader counts, and compound time (6/8, 9/8, 12/8). */
export interface Meter {
  bar: number;
  beat: number;
  compound: boolean;
}

export function meterOf(beatsPerBar: number, beatUnit: number): Meter {
  const unit = (PPQ * 4) / beatUnit;
  const compound = beatUnit === 8 && beatsPerBar % 3 === 0 && beatsPerBar > 3;
  return { bar: beatsPerBar * unit, beat: compound ? unit * 3 : unit, compound };
}

interface Piece {
  start: number;
  dur: number;
  value: NoteValue;
  dots: 0 | 1;
}

/** Value and dots that last exactly `dur` ticks, or null. */
function valueFor(dur: number): { value: NoteValue; dots: 0 | 1 } | null {
  for (const v of VALUES) {
    if (VALUE_TICKS[v] === dur) return { value: v, dots: 0 };
    if (VALUE_TICKS[v] * 1.5 === dur && v !== '32nd') return { value: v, dots: 1 };
  }
  return null;
}

/**
 * Whether a value of `dur` ticks may start at `p` in a bar of `m`: in simple
 * time, a note shorter than a beat stays inside its beat; a beat or longer
 * starts on a beat and (in 4/4) a half sits on beat 1 or 3; dotted values
 * longer than a beat start the bar or end it. In compound time the same
 * rules use the dotted beat. Rests are never dotted in simple time.
 */
function fits(p: number, dur: number, dots: 0 | 1, m: Meter, rest: boolean): boolean {
  if (p + dur > m.bar) return false;
  if (rest && dots && !m.compound) return false;
  if (dur === m.bar) return p === 0;
  if (dur < m.beat) {
    // Inside one beat, on its own value's grid.
    if (Math.floor(p / m.beat) !== Math.floor((p + dur - 1) / m.beat)) return false;
    return p % (dots ? dur / 1.5 : dur) === 0;
  }
  // A dotted beat in simple time (a dotted quarter in 4/4) on a strong beat.
  if (!m.compound && dots && dur === m.beat * 1.5) return p % (m.beat * 2) === 0;
  if (p % m.beat !== 0 || dur % m.beat !== 0) return false;
  // One beat anywhere; longer values start the bar or end it (a half on beat 1 or 3 in 4/4).
  return dur === m.beat || p === 0 || p + dur === m.bar;
}

/**
 * `dur` ticks from `start` (within one bar) as note values a reader expects,
 * longest first where it fits.
 */
export function splitDuration(start: number, dur: number, m: Meter, rest = false): Piece[] {
  const out: Piece[] = [];
  let p = start;
  let left = dur;
  const options: { dur: number; value: NoteValue; dots: 0 | 1 }[] = [];
  for (const v of VALUES) {
    if (v !== '32nd') options.push({ dur: VALUE_TICKS[v] * 1.5, value: v, dots: 1 });
    options.push({ dur: VALUE_TICKS[v], value: v, dots: 0 });
  }
  options.sort((a, b) => b.dur - a.dur);
  let guard = 0;
  while (left > 0 && guard++ < 256) {
    let pick = options.find((o) => o.dur <= left && fits(p, o.dur, o.dots, m, rest));
    // Nothing fits the rules (an odd grid): the longest value that lasts no longer.
    pick ??= options.find((o) => o.dur <= left && o.dots === 0) ?? { dur: left, value: '32nd', dots: 0 };
    out.push({ start: p, dur: pick.dur, value: pick.value, dots: pick.dots });
    p += pick.dur;
    left -= pick.dur;
  }
  return out;
}

// ---- Building the sheet ---------------------------------------------------------------

/** The staves a part is written on. */
export function clefsFor(choice: StaffChoice, notes: readonly SheetNote[]): Clef[] {
  if (choice === 'drums') return ['percussion'];
  if (choice === 'treble') return ['treble'];
  if (choice === 'bass') return ['bass'];
  if (choice === 'grand') return ['treble', 'bass'];
  if (!notes.length) return ['treble'];
  const sorted = notes.map((n) => n.pitch).sort((a, b) => a - b);
  const low = sorted[Math.floor(sorted.length * 0.1)]!;
  const high = sorted[Math.floor(sorted.length * 0.9)]!;
  // Wide parts (both hands of a piano part): a grand staff.
  if (low < 53 && high > 67) return ['treble', 'bass'];
  const mid = sorted[Math.floor(sorted.length / 2)]!;
  return mid < 57 ? ['bass'] : ['treble'];
}

interface Onset {
  start: number;
  end: number;
  pitches: number[];
}

/** Quantized notes as one voice: notes starting together are one chord, each lasting until the next starts. */
function voiceOnsets(notes: readonly SheetNote[], grid: number, total: number, drums: boolean): Onset[] {
  const byStart = new Map<number, { end: number; pitches: Set<number> }>();
  for (const n of notes) {
    const s = Math.round(n.start / grid) * grid;
    if (s >= total || s < 0) continue;
    let e = Math.round((n.start + n.length) / grid) * grid;
    if (e <= s) e = s + grid;
    const o = byStart.get(s) ?? { end: 0, pitches: new Set<number>() };
    o.end = Math.max(o.end, Math.min(total, e));
    o.pitches.add(n.pitch);
    byStart.set(s, o);
  }
  const starts = [...byStart.keys()].sort((a, b) => a - b);
  return starts.map((s, i) => {
    const o = byStart.get(s)!;
    const next = starts[i + 1] ?? total;
    // Drum hits ring to the next hit (as drum parts are written); notes keep their length.
    const end = drums ? next : Math.min(o.end, next);
    return { start: s, end, pitches: [...o.pitches].sort((a, b) => a - b) };
  });
}

/** One voice over every bar: events cut at the bar lines (tied), rests between. */
function voiceBars(onsets: readonly Onset[], m: Meter, bars: number, heads: (pitch: number) => Head, drums: boolean): Ev[][] {
  const out: Ev[][] = Array.from({ length: bars }, () => []);
  const rests = (b: number, from: number, to: number) => {
    if (to <= from) return;
    if (from === 0 && to === m.bar) {
      out[b]!.push({ start: 0, dur: m.bar, value: 'whole', dots: 0, heads: [], measureRest: true });
      return;
    }
    for (const r of splitDuration(from, to - from, m, true)) out[b]!.push({ start: r.start, dur: r.dur, value: r.value, dots: r.dots, heads: [] });
  };
  const cursor = new Array<number>(bars).fill(0);
  for (const o of onsets) {
    let s = o.start;
    let last: Ev | null = null;
    while (s < o.end) {
      const b = Math.floor(s / m.bar);
      if (b >= bars) break;
      const barStart = b * m.bar;
      const e = Math.min(o.end, barStart + m.bar);
      rests(b, cursor[b]!, s - barStart);
      const pieces = splitDuration(s - barStart, e - s, m, false);
      for (const pc of pieces) {
        // Drums: the hit is the first piece; the rest of its length is rest.
        if (drums && last) {
          rests(b, pc.start, pc.start + pc.dur);
          continue;
        }
        const ev: Ev = { start: pc.start, dur: pc.dur, value: pc.value, dots: pc.dots, heads: o.pitches.map(heads) };
        if (last) for (const h of last.heads) h.tie = true;
        out[b]!.push(ev);
        last = ev;
      }
      cursor[b] = e - barStart;
      s = e;
    }
  }
  for (let b = 0; b < bars; b++) rests(b, cursor[b]!, m.bar);
  return out;
}

/** Beam groups: notes shorter than a quarter inside one beat (or two in 4/4 eighths? one beat keeps it plain). */
function beamBar(events: Ev[], m: Meter) {
  let group: Ev[] = [];
  let groupBeat = -1;
  const flush = () => {
    if (group.length >= 2) group.forEach((e, i) => (e.beam = i === 0 ? 'begin' : i === group.length - 1 ? 'end' : 'continue'));
    group = [];
  };
  for (const e of events) {
    const beat = Math.floor(e.start / m.beat);
    const beamable = e.heads.length > 0 && VALUE_TICKS[e.value] < PPQ && !e.measureRest;
    if (!beamable || beat !== groupBeat) flush();
    groupBeat = beat;
    if (beamable) group.push(e);
  }
  flush();
}

/** Accidentals bar by bar: shown when the bar (or the key) says otherwise; tied-on notes show none. */
function markAccidentals(bars: Ev[][][], key: KeySig) {
  const ka = keyAlters(key.fifths);
  // One state per staff, reset each bar; shared by the staff's voices.
  for (let b = 0; b < (bars[0]?.length ?? 0); b++) {
    const state = new Map<string, number>();
    const tiedIn = new Set<Head>();
    // Heads tied from the previous bar's last event.
    const prev = bars.flatMap((voice) => voice[b - 1]?.slice(-1) ?? []);
    const evs = bars
      .flatMap((voice) => voice[b] ?? [])
      .slice()
      .sort((x, y) => x.start - y.start);
    for (const e of prev) for (const h of e.heads) if (h.tie) {
      const first = evs.find((x) => x.start === 0 && x.heads.some((y) => y.pitch === h.pitch));
      const head = first?.heads.find((y) => y.pitch === h.pitch);
      if (head) tiedIn.add(head);
    }
    // Within the bar, the event before a tie.
    const byStart = evs;
    for (let i = 0; i < byStart.length; i++) {
      const e = byStart[i]!;
      for (const h of e.heads) {
        const k = `${h.step}${h.octave}`;
        const now = state.get(k) ?? ka[STEPS.indexOf(h.step)]!;
        if (tiedIn.has(h)) {
          state.set(k, h.alter);
          continue;
        }
        if (h.alter !== now) h.accidental = h.alter === 1 ? 'sharp' : h.alter === -1 ? 'flat' : h.alter === 0 ? 'natural' : h.alter === 2 ? 'double-sharp' : 'double-flat';
        state.set(k, h.alter);
        if (h.tie) {
          // The next piece of this note carries no accidental.
          const next = byStart.slice(i + 1).find((x) => x.start >= e.start + e.dur && x.heads.some((y) => y.pitch === h.pitch));
          const nh = next?.heads.find((y) => y.pitch === h.pitch);
          if (nh) tiedIn.add(nh);
        }
      }
    }
  }
}

/** The sheet for `input`. */
export function buildSheet(input: SheetInput): Sheet {
  const m = meterOf(input.beatsPerBar, input.beatUnit);
  const notes = input.notes.filter((n) => n.length > 0 && n.start >= 0);
  const lastEnd = notes.reduce((x, n) => Math.max(x, n.start), 0);
  const bars = Math.max(1, input.bars, Math.ceil((lastEnd + 1) / m.bar));
  const total = bars * m.bar;
  const grid = input.grid && input.grid > 0 ? input.grid : findGrid(notes);
  const clefs = clefsFor(input.staff, notes);
  const drums = !input.slashes && clefs[0] === 'percussion';

  // Each staff's voices (bars of events).
  const staffVoices: { clef: Clef; voices: { n: 1 | 2; stem: Voice['stem']; bars: Ev[][] }[] }[] = [];
  if (drums) {
    const hands = notes.filter((n) => drumPlace(n.pitch).voice === 1);
    const feet = notes.filter((n) => drumPlace(n.pitch).voice === 2);
    const head = (pitch: number): Head => {
      const d = drumPlace(pitch);
      const disp = drumDisplay(d.pos);
      return { pitch, step: disp.step, alter: 0, octave: disp.octave, diatonic: d.pos, accidental: null, tie: false, x: d.x, ...(d.open ? { open: true } : {}) };
    };
    const voices: { n: 1 | 2; stem: Voice['stem']; bars: Ev[][] }[] = [];
    const both = hands.length > 0 && feet.length > 0;
    if (hands.length || !feet.length) voices.push({ n: 1, stem: 'up', bars: voiceBars(voiceOnsets(hands, grid, total, true), m, bars, head, true) });
    if (feet.length) voices.push({ n: both ? 2 : 1, stem: both ? 'down' : 'up', bars: voiceBars(voiceOnsets(feet, grid, total, true), m, bars, head, true) });
    staffVoices.push({ clef: 'percussion', voices });
  } else if (input.slashes) {
    const beat = valueFor(m.beat)!;
    const slashBars: Ev[][] = Array.from({ length: bars }, () =>
      Array.from({ length: Math.round(m.bar / m.beat) }, (_, i) => ({
        start: i * m.beat,
        dur: m.beat,
        value: beat.value,
        dots: beat.dots,
        heads: [{ pitch: 71, step: 'B' as Step, alter: 0, octave: 4, diatonic: 6, accidental: null, tie: false, slash: true }],
      })),
    );
    staffVoices.push({ clef: 'treble', voices: [{ n: 1, stem: 'up', bars: slashBars }] });
  } else {
    const head = (pitch: number) => headOf(pitch, input.key);
    clefs.forEach((clef, i) => {
      const mine = clefs.length === 1 ? notes : notes.filter((n) => (i === 0 ? n.pitch >= 60 : n.pitch < 60));
      staffVoices.push({ clef, voices: [{ n: 1, stem: 'auto', bars: voiceBars(voiceOnsets(mine, grid, total, false), m, bars, head, false) }] });
    });
    for (const st of staffVoices)
      markAccidentals(
        st.voices.map((v) => v.bars),
        input.key,
      );
  }
  if (!input.slashes) for (const st of staffVoices) for (const v of st.voices) for (const evs of v.bars) beamBar(evs, m);

  // Chord symbols where the chord changes; marks where the section changes.
  const changes: { tick: number; name: string }[] = [];
  for (const c of [...(input.chords ?? [])].sort((a, b) => a.tick - b.tick)) if (changes[changes.length - 1]?.name !== c.name) changes.push(c);
  const marks: { bar: number; text: string }[] = [];
  for (const k of [...(input.marks ?? [])].sort((a, b) => a.bar - b.bar)) if (marks[marks.length - 1]?.text !== k.text && k.bar < bars) marks.push(k);
  // Voice 2 rests only in bars where voice 2 plays (an empty foot voice shows nothing).
  const out: Bar[] = [];
  for (let b = 0; b < bars; b++) {
    const chords = changes
      .filter((c) => c.tick >= b * m.bar && c.tick < (b + 1) * m.bar)
      .map((c) => ({ at: c.tick - b * m.bar, name: c.name }));
    const mark = marks.find((x) => x.bar === b)?.text;
    out.push({
      index: b,
      length: m.bar,
      chords,
      ...(mark ? { mark } : {}),
      staves: staffVoices.map((st) => ({
        clef: st.clef,
        voices: st.voices
          .filter((v) => v.n === 1 || v.bars[b]!.some((e) => e.heads.length))
          .map((v) => ({ n: v.n, stem: v.stem, events: v.bars[b]! })),
      })),
    });
  }
  return { clefs: staffVoices.map((s) => s.clef), key: input.key, beatsPerBar: input.beatsPerBar, beatUnit: input.beatUnit, grid, bars: out };
}

/** The value and dots of exactly `dur` ticks (for checks and the MusicXML writer). */
export function exactValue(dur: number) {
  return valueFor(dur);
}
