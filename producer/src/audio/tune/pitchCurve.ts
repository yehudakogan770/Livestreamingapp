// Note-by-note pitch editing, the pitch part (see pitchEdit.ts): where each
// edited note's pitch goes, as a correction in semitones at every reading.
// Kept apart from the audio work so the editor can draw the edited pitch
// without loading the melody reader.

/** MIDI note number (fractional) of `hz`. */
function hzToNote(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

/** A note as the render reads it (seconds from the audio's start). */
export interface EditNote {
  start: number;
  end: number;
  /** The pitch the note was read at (MIDI, fractional). */
  pitch: number;
  /** Semitones it is moved (cents as hundredths). */
  shift: number;
  /** 0–1: how far its pitch is pulled to the middle of its semitone. */
  center: number;
  /** 0–2: its slow drift (1: as sung, 0: straight). */
  drift: number;
  /** 0–2: its vibrato (1: as sung, 0: none). */
  vibrato: number;
}

/** Readings the drift is averaged over on each side (about 95 ms). */
const DRIFT_SIDE = 9;
/** Readings a move between two notes' corrections takes on each side. */
const GLIDE_SIDE = 2;
/** Seconds the drift and vibrato changes fade in and out at a note's ends. */
const EDGE = 0.03;

/** Whether `n` is changed at all (an unchanged note is left exactly as recorded). */
export function noteChanged(n: Pick<EditNote, 'shift' | 'center' | 'drift' | 'vibrato'>): boolean {
  return Math.abs(n.shift) > 0.0005 || n.center > 0.0005 || Math.abs(n.drift - 1) > 0.0005 || Math.abs(n.vibrato - 1) > 0.0005;
}

/** The pitch note `n` is heard at after its edits (its middle, MIDI). */
export function editedPitch(n: Pick<EditNote, 'pitch' | 'shift' | 'center'>): number {
  return n.pitch + n.center * (Math.round(n.pitch) - n.pitch) + n.shift;
}

/** The median of `xs` (NaN with none). */
function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** The pitch (MIDI) of each reading of `f0` (NaN where there is none). */
export function readingNotes(f0: Float32Array): Float32Array {
  const m = new Float32Array(f0.length);
  for (let i = 0; i < f0.length; i++) m[i] = f0[i]! > 0 ? hzToNote(f0[i]!) : NaN;
  return m;
}

/** The pitch note readings `a` … `b` (exclusive) are heard at: the median of their middle. */
export function heardPitch(m: Float32Array, a: number, b: number): number {
  const all: number[] = [];
  for (let i = Math.max(0, a); i < Math.min(m.length, b); i++) if (Number.isFinite(m[i]!)) all.push(m[i]!);
  if (all.length < 5) return median(all);
  // The middle: a scoop into the note and a fall at its end left out.
  const cut = Math.floor(all.length * 0.15);
  return median(all.slice(cut, all.length - cut));
}

/**
 * The correction (semitones) at each reading of `f0` (readings every `hop`
 * seconds) that puts `notes` where their edits say; 0 where no edited note is.
 */
export function editCorrections(f0: Float32Array, hop: number, notes: readonly EditNote[]): Float32Array {
  const n = f0.length;
  const m = readingNotes(f0);
  // Each reading's step (the note's move) and its drift and vibrato change.
  const step = new Float32Array(n).fill(NaN);
  const wobble = new Float32Array(n);
  const sorted = notes.filter(noteChanged).sort((x, y) => x.start - y.start);
  for (const note of sorted) {
    const a = Math.max(0, Math.round(note.start / hop));
    const b = Math.min(n, Math.round(note.end / hop));
    if (b <= a) continue;
    const heard = heardPitch(m, a, b);
    if (!Number.isFinite(heard)) continue;
    // Where its middle goes: the read pitch pulled to its semitone by Center, then moved.
    const target = heard + note.center * (Math.round(note.pitch) - heard) + note.shift;
    const off = target - heard;
    for (let i = a; i < b; i++) step[i] = off;
    if (Math.abs(note.drift - 1) < 1e-4 && Math.abs(note.vibrato - 1) < 1e-4) continue;
    // Drift: the moving average of how far each reading is from the middle; vibrato: the rest.
    const dev = new Float32Array(b - a);
    const has = new Uint8Array(b - a);
    for (let i = a; i < b; i++) {
      if (!Number.isFinite(m[i]!)) continue;
      dev[i - a] = m[i]! - heard;
      has[i - a] = 1;
    }
    const edge = Math.max(1, Math.round(EDGE / hop));
    for (let i = a; i < b; i++) {
      if (!has[i - a]) continue;
      let s = 0;
      let c = 0;
      for (let k = Math.max(a, i - DRIFT_SIDE); k <= Math.min(b - 1, i + DRIFT_SIDE); k++) {
        if (!has[k - a]) continue;
        s += dev[k - a]!;
        c++;
      }
      const slow = s / c;
      const fast = dev[i - a]! - slow;
      const fade = Math.min(1, (i - a + 1) / edge, (b - i) / edge);
      wobble[i] = fade * ((note.drift - 1) * slow + (note.vibrato - 1) * fast);
    }
  }
  // Between notes: a short gap takes the two notes' moves in turn; a long one goes back to none.
  const filled = new Float32Array(n);
  const gapMax = Math.round(0.25 / hop);
  for (let i = 0; i < n;) {
    if (Number.isFinite(step[i]!)) {
      filled[i] = step[i]!;
      i++;
      continue;
    }
    let j = i;
    while (j < n && !Number.isFinite(step[j]!)) j++;
    const before = i > 0 ? step[i - 1]! : NaN;
    const after = j < n ? step[j]! : NaN;
    const len = j - i;
    for (let k = i; k < j; k++) {
      if (len <= gapMax && Number.isFinite(before) && Number.isFinite(after)) filled[k] = k - i < len / 2 ? before : after;
      else {
        // Held for 50 ms past a note's end (its release), then none.
        const hold = Math.round(0.05 / hop);
        if (Number.isFinite(before) && k - i < hold) filled[k] = before;
        else if (Number.isFinite(after) && j - k <= hold) filled[k] = after;
        else filled[k] = 0;
      }
    }
    i = j;
  }
  // A move from one note's step to the next takes GLIDE_SIDE readings each side (a triangle-weighted average).
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    let w = 0;
    for (let k = -GLIDE_SIDE; k <= GLIDE_SIDE; k++) {
      const j = Math.max(0, Math.min(n - 1, i + k));
      const wk = GLIDE_SIDE + 1 - Math.abs(k);
      s += filled[j]! * wk;
      w += wk;
    }
    out[i] = s / w + wobble[i]!;
  }
  return out;
}
