// The chord a group of notes makes, named for the note editor's header: the
// chosen notes, or the notes sounding under the playhead. It reads the notes
// the way the keyboard's Fingered On Bass does (theory/chords.ts), so an
// inversion shows its bass as a slash chord (C/E), and a chord over another
// bass note does too (D/C). Names follow the key's spelling: with Scale lock
// in a sharp key, sharps (F#, C#m); in a flat key, flats (Bb, Eb); with no
// key, the spelling chord charts use (Db Eb F# Ab Bb).

import type { Chord, Note } from '../model';
import { CHORD_SUFFIX, detectChord, mod12, noteName } from './chords';
import { keySignature, spell, STEPS, type KeySig } from './sheet';
import { isMinorScale, type ScaleId } from './scales';

/** The key a name is spelled in: its signature, tonic (pitch class and letter) and mode. */
export interface NameKey {
  sig: KeySig;
  tonic: number;
  /** The tonic's letter (C = 0 … B = 6). */
  step: number;
  minor: boolean;
}

/** The key a name is spelled in: Scale lock's key, or none (chart spelling). */
export function nameKey(scale: { root: number; scale: ScaleId } | null | undefined): NameKey | null {
  if (!scale) return null;
  const minor = isMinorScale(scale.scale);
  const sig = keySignature(scale.root, minor);
  return { sig, tonic: mod12(scale.root), step: spell(mod12(scale.root), sig).step, minor };
}

const NATURAL_PC = [0, 2, 4, 5, 7, 9, 11];

/** The alteration that makes letter `step` sound `pc` (−1 … 1), or null when it takes more. */
function alterOf(step: number, pc: number): number | null {
  let d = mod12(pc - NATURAL_PC[step]!);
  if (d > 6) d -= 12;
  return Math.abs(d) <= 1 ? d : null;
}

const letter = (step: number, alter: number) => `${STEPS[step] ?? 'C'}${alter > 0 ? '#' : alter < 0 ? 'b' : ''}`;

/**
 * The letter (steps above the tonic) of the notes outside the key that
 * chords are usually built on: in major the borrowed bII, bIII, bVI and bVII
 * and the #IV; in minor the bII, the major III, #IV, #VI and the raised 7th.
 */
const CHROMATIC_MAJOR: Record<number, number> = { 1: 1, 3: 2, 6: 3, 8: 5, 10: 6 };
const CHROMATIC_MINOR: Record<number, number> = { 1: 1, 4: 2, 6: 3, 9: 5, 11: 6 };

/**
 * Pitch class `pc` as a chord root spelled in `key`: the key's own notes as
 * its signature has them, the usual borrowed chords as their degrees are
 * written (Bb in D major is the bVI, not A#); with no key, as chord charts
 * spell it.
 */
export function spellNote(pc: number, key: NameKey | null): string {
  if (!key) return noteName(pc);
  const i = mod12(pc - key.tonic);
  const degree = (key.minor ? CHROMATIC_MINOR : CHROMATIC_MAJOR)[i];
  if (degree !== undefined) {
    const step = (key.step + degree) % 7;
    const alter = alterOf(step, mod12(pc));
    if (alter !== null) return letter(step, alter);
  }
  const { step, alter } = spell(mod12(pc), key.sig);
  return Math.abs(alter) <= 1 ? letter(step, alter) : noteName(pc);
}

/** Letters above a chord's root of each interval (a 3rd two letters up, a 5th four, a 7th six). */
const INTERVAL_STEPS = [0, 1, 1, 2, 2, 3, 4, 4, 4, 5, 6, 6];

/** A chord's name spelled in `key`: "C#m7", "Bb/D", "E/G#" (a slash bass spelled from the chord's root). */
export function spelledChordName(chord: Chord, key: NameKey | null): string {
  const root = spellNote(chord.root, key);
  // A power chord reads as charts write it: C5.
  const name = root + (chord.type === '1+5' ? '5' : CHORD_SUFFIX[chord.type]);
  if (chord.bass === undefined || mod12(chord.bass) === mod12(chord.root)) return name;
  let bass = spellNote(chord.bass, key);
  if (key) {
    const rootStep = STEPS.indexOf(root[0] as (typeof STEPS)[number]);
    const step = (rootStep + INTERVAL_STEPS[mod12(chord.bass - chord.root)]!) % 7;
    const alter = alterOf(step, mod12(chord.bass));
    if (alter !== null) bass = letter(step, alter);
  }
  return `${name}/${bass}`;
}

/** The chord `pitches` make (the lowest as the bass), or null when they make none (one note, octaves, or notes no chord has). */
export function chordOfPitches(pitches: readonly number[]): Chord | null {
  const pcs = new Set(pitches.map(mod12));
  if (pcs.size < 2) return null;
  const c = detectChord([...pitches], 'fingered-on-bass');
  // Octaves alone are not a chord.
  return c && c.type !== '1+8' ? c : null;
}

/** The pitches of `notes` sounding at `tick` (started at or before it, not yet ended). */
export function pitchesAt(notes: readonly Note[], tick: number): number[] {
  return notes.filter((n) => n.start <= tick && n.start + n.length > tick).map((n) => n.pitch);
}

/** The name of the chord `pitches` make, spelled in `key`; null when they make none. */
export function nameOfPitches(pitches: readonly number[], key: NameKey | null): string | null {
  const c = chordOfPitches(pitches);
  return c ? spelledChordName(c, key) : null;
}
