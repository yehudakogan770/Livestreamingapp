// Note-by-note pitch editing (Edit pitch on an audio clip), as Melodyne,
// Logic's Flex Pitch and FL Studio's NewTone do: a sung or played line is
// read as notes, and each note can be moved to another pitch, pulled to the
// middle of its semitone (Center), and have its slow drift and its vibrato
// made smaller or larger.
//
// The pitch is read with tune.ts's YIN every 10 ms. For each note the
// pitch it is heard at (the median of its middle readings) is compared with
// where it should go; inside the note the readings are split into the slow
// drift (a moving average over about 190 ms) and the vibrato (what is left),
// each scaled by its amount. The correction, in semitones at every reading,
// moves from one note's to the next over 20 ms and the drift and vibrato
// changes fade in and out over 30 ms at a note's ends, so nothing jumps. The
// voice is then moved with the same TD-PSOLA as Tune (formants kept, or
// moved with the pitch when asked). Pure and synchronous; jobs run it on a
// thread of its own.

import { READING_SECONDS, detectPitch, psola, samplesPerReading } from './tune';
import { melodyNotes } from '../../brain/notes/melody';
import { estimateKey } from '../../brain/sounds/songAnalysis';
import { editCorrections, heardPitch, noteChanged, readingNotes, type EditNote } from './pitchCurve';

export * from './pitchCurve';

export interface PitchEditJob {
  channels: Float32Array[];
  rate: number;
  /** The changed notes (the others are left as they are). */
  notes: EditNote[];
  /** Keep the voice's formants (true) or move them with the pitch. */
  formants: boolean;
}

/** Every channel of `job` with its notes moved. `onProgress` gets 0–1. */
export function pitchEditAudio(job: PitchEditJob, onProgress?: (done: number) => void): Float32Array[] {
  const { channels, rate } = job;
  if (!channels.length || !channels[0]!.length || !job.notes.some(noteChanged)) return channels.map((c) => c.slice());
  const len = channels[0]!.length;
  const mono = new Float32Array(len);
  for (const c of channels) for (let i = 0; i < len; i++) mono[i]! += c[i]! / channels.length;
  onProgress?.(0.05);
  const f0 = detectPitch(mono, rate);
  onProgress?.(0.55);
  const corr = editCorrections(f0, READING_SECONDS, job.notes);
  const out = psola(channels, mono, rate, f0, corr, samplesPerReading(rate), job.formants);
  onProgress?.(1);
  return out;
}

/** A line read for editing: its notes (seconds from the audio's start) and its pitch at every reading. */
export interface PitchReading {
  notes: { start: number; end: number; pitch: number }[];
  /** MIDI pitch (fractional) every `hop` seconds, NaN where there is none. */
  curve: Float32Array;
  hop: number;
  /** The key the notes fit best (each counted by its length), or null for too few notes. */
  key: { root: number; scale: 'major' | 'minor' } | null;
}

/**
 * The notes of a one-note-at-a-time line `mono` (at `rate`): where they
 * start and end from the melody reader (brain/notes/melody.ts: YIN, Viterbi
 * and the onset model), their pitch from the readings the render moves
 * them by (so a note drawn at a pitch is heard there).
 */
export function readPitchNotes(mono: Float32Array, rate: number): PitchReading {
  const f0 = detectPitch(mono, rate);
  const curve = readingNotes(f0);
  const hop = READING_SECONDS;
  const notes: PitchReading['notes'] = [];
  for (const n of melodyNotes(mono, rate)) {
    const heard = heardPitch(curve, Math.round(n.start / hop), Math.round(n.end / hop));
    // Within a semitone of what the reader heard (an octave slip in the readings is not taken).
    const pitch = Number.isFinite(heard) && Math.abs(heard - n.pitch) < 1 ? heard : n.pitch;
    notes.push({ start: n.start, end: n.end, pitch });
  }
  let key: PitchReading['key'] = null;
  if (notes.length >= 4) {
    const chroma = new Float64Array(12);
    for (const n of notes) chroma[((Math.round(n.pitch) % 12) + 12) % 12]! += n.end - n.start;
    const k = estimateKey(chroma, true);
    key = { root: k.root, scale: k.scale };
  }
  return { notes, curve, hop, key };
}
