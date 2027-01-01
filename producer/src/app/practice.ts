// Practice: learning a style's chords as it plays. A chart of chords (the
// song's, a progression in a key, or chords typed in) plays as a song; the
// screen shows the chord to play next, where the left hand plays it on the
// keys (with fingers), and scores each chord change: on time (held by the
// end of the beat it starts on, or up to half a beat early), late (held
// later while it still plays) or missed. "Wait for me" stops at each change
// until the right chord is held. Pure functions and a judge with no clock of
// its own, so the tests can check them.

import { PPQ, barTicks, newId, type Chord, type Fingering, type SectionId, type SongPart, type Style } from '../model';
import { chordName, mod12 } from '../theory/chords';
import { chordTones, exactName, sameNotes } from '../theory/chordSpec';
import { readChord } from '../theory/fingering';
import type { SmartChordSettings } from '../theory/smartChord';
import { PROGRESSIONS, progressionBars, type KeyMode } from '../theory/progressions';
import { songBars, songChordChanges, songOf } from './song';

/** Where a chart comes from. */
export type ChartSource =
  | { kind: 'song' }
  | { kind: 'progression'; id: string; root: number; mode: KeyMode; section: SectionId; times: number }
  | { kind: 'typed'; text: string; section: SectionId; times: number };

/** One chord of the chart: from `tick` to `end` (song ticks), its bar and beat (0-based). */
export interface ChartChord {
  tick: number;
  end: number;
  bar: number;
  beat: number;
  chord: Chord;
  name: string;
}

export interface PracticeChart {
  /** The song played (a song of the style's sections, with the chart's chords). */
  song: SongPart[];
  chords: ChartChord[];
  /** Song ticks in all. */
  length: number;
}

/** Bars of typed chords ("Am F | C G" or "Am F C G": one chord a bar unless bars are marked with |). */
export function typedBars(text: string): string[] {
  const t = text.trim();
  if (!t) return [];
  if (t.includes('|'))
    return t
      .split('|')
      .map((b) => b.trim().replace(/\s+/g, ' '))
      .filter(Boolean);
  return t.split(/[\s,]+/).filter(Boolean);
}

/** The first Main the style has (the one a chart plays), else its first section. */
export function practiceSection(style: Pick<Style, 'sections'>, wanted?: SectionId): SectionId | null {
  if (wanted && style.sections[wanted]) return wanted;
  const ids = Object.keys(style.sections) as SectionId[];
  return ids.find((id) => id.startsWith('main')) ?? ids[0] ?? null;
}

/** The song a chart plays: the bars (chord names) on one section, `times` over. */
function chartSong(section: SectionId, bars: readonly string[], times: number): SongPart[] {
  const all: string[] = [];
  for (let i = 0; i < Math.max(1, Math.min(16, Math.round(times))); i++) all.push(...bars);
  return all.length ? [{ id: newId('p'), section, bars: all.length, chords: all }] : [];
}

/** The chart for `source` (empty when there is nothing to play). */
export function practiceChart(style: Style, source: ChartSource): PracticeChart {
  let song: SongPart[] = [];
  if (source.kind === 'song') song = songOf(style).filter((p) => style.sections[p.section]);
  else {
    const section = practiceSection(style, source.section);
    if (section) {
      const bars =
        source.kind === 'typed'
          ? typedBars(source.text)
          : (() => {
              const prog = PROGRESSIONS.find((p) => p.id === source.id) ?? PROGRESSIONS[0]!;
              return progressionBars(prog, source.root, source.mode);
            })();
      song = chartSong(section, bars, source.times);
    }
  }
  const bar = barTicks(style);
  const length = songBars(song) * bar;
  const beat = bar / Math.max(1, style.beatsPerBar);
  const chords: ChartChord[] = [];
  for (const c of songChordChanges(style, song)) {
    if (c.tick >= length) break;
    const last = chords[chords.length - 1];
    // The same chord again goes on: one chord to play.
    if (last && sameNotes(last.chord, c.chord)) continue;
    if (last) last.end = c.tick;
    chords.push({
      tick: c.tick,
      end: length,
      bar: Math.floor(c.tick / bar),
      beat: Math.round((c.tick % bar) / beat),
      chord: c.chord,
      name: exactName(c.chord),
    });
  }
  return { song, chords, length };
}

/** The index of the chord playing at `tick` (−1 before the first; the first during a count-in). */
export function chordAt(chart: Pick<PracticeChart, 'chords'>, tick: number): number {
  const list = chart.chords;
  if (!list.length) return -1;
  if (tick < list[0]!.tick) return 0;
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid]!.tick <= tick) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// ---- The left hand -----------------------------------------------------------------

/** The notes the left hand plays for `chord` (at most four: a fifth is left out first, as the keyboard allows). */
export function leftHandTones(chord: Chord): number[] {
  const pcs: number[] = [];
  const tones = chordTones(chord);
  for (const i of tones) {
    const pc = mod12(chord.root + i);
    if (!pcs.includes(pc)) pcs.push(pc);
  }
  while (pcs.length > 4) {
    const fifth = pcs.indexOf(mod12(chord.root + 7));
    pcs.splice(fifth > 0 ? fifth : pcs.length - 1, 1);
  }
  return pcs;
}

/**
 * Where the left hand plays `chord`: its notes close together (within an
 * octave) at or below `split`, the shape that moves least from `prev` (the
 * chord before), else the one nearest the middle of the left hand.
 */
export function leftHandVoicing(chord: Chord, split: number, prev: readonly number[] | null = null): number[] {
  // In key order, so each turn of the list stacks up as one close shape.
  const pcs = leftHandTones(chord).sort((a, b) => a - b);
  if (!pcs.length) return [];
  const top = Math.max(24, Math.min(96, Math.round(split)));
  const candidates: number[][] = [];
  for (let r = 0; r < pcs.length; r++) {
    const order = [...pcs.slice(r), ...pcs.slice(0, r)];
    const notes: number[] = [];
    // The lowest note: the highest one of its name that leaves room for the rest below the split.
    let p = top - 24 + mod12(order[0]! - (top - 24));
    notes.push(p);
    for (const pc of order.slice(1)) {
      p = p + 1 + mod12(pc - (p + 1));
      notes.push(p);
    }
    while (notes[notes.length - 1]! > top) for (let i = 0; i < notes.length; i++) notes[i]! -= 12;
    for (const shift of [12, 0, -12]) {
      const v = notes.map((n) => n + shift);
      if (v[0]! >= top - 22 && v[v.length - 1]! <= top && v[v.length - 1]! - v[0]! <= 12) candidates.push(v);
    }
  }
  if (!candidates.length) return [];
  const center = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const aim = prev && prev.length ? center(prev) : top - 7;
  const cost = (v: number[]) => {
    const moved = prev && prev.length ? v.reduce((a, n) => a + Math.min(...prev.map((q) => Math.abs(q - n))), 0) : 0;
    return moved * 2 + Math.abs(center(v) - aim);
  };
  return candidates.sort((a, b) => cost(a) - cost(b) || a[0]! - b[0]!)[0]!;
}

/** Left-hand fingers (5 = little finger … 1 = thumb) for notes played together, lowest first. */
export function leftHandFingers(notes: readonly number[]): number[] {
  const n = notes.length;
  if (n === 0) return [];
  if (n === 1) return [3];
  const gap = (i: number) => notes[i + 1]! - notes[i]!;
  if (n === 2) return gap(0) <= 2 ? [2, 1] : [5, 1];
  // A fourth or more under the middle note: the 2nd finger reaches it (5-2-1).
  if (n === 3) return gap(0) >= 5 ? [5, 2, 1] : [5, 3, 1];
  if (n === 4) return gap(0) <= 2 ? [5, 4, 2, 1] : [5, 3, 2, 1];
  return [5, 4, 3, 2, 1].slice(0, n);
}

/** The keys held that make the chord: those up to the split when any are, else all of them. */
export function chordKeys(held: readonly number[], split: number, fullKeyboard: boolean): number[] {
  if (fullKeyboard) return [...held];
  const left = held.filter((p) => p <= split);
  return left.length ? left : [...held];
}

/** Do the keys held play `target` (read with the keyboard's fingering type)? */
export function playsChord(keys: readonly number[], target: Chord, fingering: Fingering, smart?: SmartChordSettings): boolean {
  if (!keys.length) return false;
  const read = readChord(keys, fingering, null, smart) ?? (fingering === 'fingered' ? null : readChord(keys, 'fingered'));
  if (!read) return false;
  const t: Chord = { root: target.root, type: target.type };
  const r: Chord = { root: read.root, type: read.type };
  if (fingering === 'fingered-on-bass' && target.bass !== undefined && read.bass !== target.bass) return false;
  if (r.root === t.root && r.type === t.type) return true;
  // The same notes under another name (C6 held for Am7).
  const held = new Set(keys.map(mod12));
  const want = new Set(leftHandTones(target));
  return held.size === want.size && [...want].every((pc) => held.has(pc));
}

// ---- Scoring -------------------------------------------------------------------------

export type ChordResult = 'onTime' | 'late' | 'missed';

/** How early a chord may be held and still count (ticks), and how late it is still on time. */
export const EARLY = PPQ / 2;
export const ON_TIME = PPQ;

export interface PracticeScore {
  onTime: number;
  late: number;
  missed: number;
  /** Chords judged so far, and in the chart. */
  judged: number;
  total: number;
  /** Right in a row now, and the most in a row. */
  streak: number;
  best: number;
  /** 0–100: on time counts in full, late half. */
  percent: number;
}

/**
 * Judges a run through a chart. `update` is told the song tick heard and
 * the keys held, as often as the screen draws; each chord is judged once.
 */
export class PracticeJudge {
  readonly results: (ChordResult | null)[];
  /** In "Wait for me": chords that waited for a wrong chord before the right one count as late. */
  private tried = new Set<number>();

  constructor(
    readonly chart: Pick<PracticeChart, 'chords'>,
    private fingering: Fingering,
    private split: number,
    private fullKeyboard: boolean,
    private smart?: SmartChordSettings,
  ) {
    this.results = chart.chords.map(() => null);
  }

  /** The chord `i` is held now. */
  holds(i: number, held: readonly number[]): boolean {
    const c = this.chart.chords[i];
    return !!c && playsChord(chordKeys(held, this.split, this.fullKeyboard), c.chord, this.fingering, this.smart);
  }

  /** Playing on: judge what is due at song tick `tick` with `held` down. */
  update(tick: number, held: readonly number[]) {
    this.chart.chords.forEach((c, i) => {
      if (this.results[i] !== null) return;
      if (tick < c.tick - EARLY) return;
      if (tick < c.end && this.holds(i, held)) {
        this.results[i] = tick <= c.tick + ON_TIME && !this.tried.has(i) ? 'onTime' : 'late';
        return;
      }
      if (tick >= c.end) this.results[i] = 'missed';
    });
  }

  /** "Wait for me" is waiting on chord `i`: a wrong chord held makes it late; the right one ends the wait (true). */
  waitFor(i: number, held: readonly number[]): boolean {
    if (this.results[i] !== null) return true;
    if (this.holds(i, held)) {
      this.results[i] = this.tried.has(i) ? 'late' : 'onTime';
      return true;
    }
    const keys = chordKeys(held, this.split, this.fullKeyboard);
    if (keys.length >= 2 && readChord(keys, this.fingering, null, this.smart)) this.tried.add(i);
    return false;
  }

  score(): PracticeScore {
    let onTime = 0;
    let late = 0;
    let missed = 0;
    let streak = 0;
    let best = 0;
    for (const r of this.results) {
      if (r === null) continue;
      if (r === 'onTime') onTime++;
      else if (r === 'late') late++;
      else missed++;
      streak = r === 'missed' ? 0 : streak + 1;
      best = Math.max(best, streak);
    }
    const judged = onTime + late + missed;
    return { onTime, late, missed, judged, total: this.results.length, streak, best, percent: judged ? Math.round(((onTime + late / 2) / judged) * 100) : 0 };
  }
}

/** "C – Am – F – G" for a short chart summary. */
export function chartText(chart: Pick<PracticeChart, 'chords'>, most = 8): string {
  const names = chart.chords.slice(0, most).map((c) => c.name || chordName(c.chord));
  return names.join(' – ') + (chart.chords.length > most ? ' …' : '');
}
