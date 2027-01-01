// Audio to notes: what a clip's audio is read as, in one place for the
// Worker (worker.ts) and the page (jobs.ts, where Workers can't run).

import { melodyNotes, type FoundNote } from './melody';
import { drumHits, type FoundHit } from './drums';
import { chordsOf, type FoundChord } from './harmony';
import { estimateKey } from '../sounds/songAnalysis';
import { soundKind, type SoundKind } from './soundKind';

export type NotesMode = 'melody' | 'chords' | 'drums';

export interface NotesJob {
  mode: NotesMode;
  /** The audio, one channel. */
  samples: Float32Array;
  rate: number;
  /** The song's 16ths over the audio (seconds of the audio), the first on a beat. */
  grid: number[];
  /** The 16th of its bar the grid's first one is. */
  phase: number;
  /** 16ths in a bar. */
  barSteps: number;
  /** The song's key, or null. */
  key: { root: number; scale: 'major' | 'minor' } | null;
}

export type NotesFound =
  | { mode: 'melody'; notes: FoundNote[]; key: { root: number; scale: 'major' | 'minor' } | null; sound: SoundKind }
  | { mode: 'drums'; hits: FoundHit[]; sound: SoundKind }
  | { mode: 'chords'; chords: FoundChord[]; sound: SoundKind };

/** Read `job`'s audio as notes, hits or chords. */
export async function readNotes(job: NotesJob): Promise<NotesFound> {
  // Drums or notes? So the dialog can say when the mode doesn't suit the clip.
  const sound = soundKind(job.samples, job.rate);
  if (job.mode === 'melody') {
    const notes = melodyNotes(job.samples, job.rate);
    return { mode: 'melody', notes, key: job.key ?? keyOfNotes(notes), sound };
  }
  if (job.mode === 'drums') return { mode: 'drums', hits: await drumHits(job.samples, job.rate, job.grid), sound };
  // Chords: on the beats (every 4th 16th), with the last beat's end.
  const beats: number[] = [];
  const place: number[] = [];
  const beatsPerBar = Math.max(1, Math.round(job.barSteps / 4));
  for (let i = 0; i < job.grid.length; i += 4) {
    beats.push(job.grid[i]!);
    place.push(Math.floor(((job.phase + i) % job.barSteps) / 4) % beatsPerBar);
  }
  const g = job.grid;
  if (g.length > 1) beats.push(beats[beats.length - 1]! + 4 * (g[1]! - g[0]!));
  return { mode: 'chords', chords: await chordsOf(job.samples, job.rate, beats, place, job.key), sound };
}

/** The key a line's notes fit best (each note counted by its length), or null for too few notes. */
export function keyOfNotes(notes: readonly FoundNote[]): { root: number; scale: 'major' | 'minor' } | null {
  if (notes.length < 4) return null;
  const chroma = new Float64Array(12);
  for (const n of notes) chroma[n.pitch % 12]! += n.end - n.start;
  const k = estimateKey(chroma, true);
  return { root: k.root, scale: k.scale };
}

export type { FoundNote, FoundHit, FoundChord, SoundKind };
