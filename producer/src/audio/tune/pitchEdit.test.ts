import { describe, expect, it } from 'vitest';
import { READING_SECONDS, detectPitch, hzToNote } from './tune';
import { editCorrections, editedPitch, noteChanged, pitchEditAudio, readPitchNotes, type EditNote } from './pitchEdit';
import { pitchEditInWorker } from './editJobs';
import { pitchTrack } from '../../brain/notes/melody';

const RATE = 44100;

const hzOf = (m: number) => 440 * 2 ** ((m - 69) / 12);

/**
 * A sung-like line: a pulse train through two fixed resonances (formants),
 * each note [start s, seconds, MIDI pitch] with a soft attack and release,
 * vibrato `vib` semitones deep at 5.5 Hz, and `drift` semitones of slow
 * rise over each note.
 */
function line(notes: [number, number, number][], vib = 0, drift = 0, glide = 0): Float32Array {
  const end = Math.max(...notes.map(([s, d]) => s + d)) + 0.2;
  const n = Math.round(end * RATE);
  const x = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const k = notes.findIndex(([s, d]) => t >= s && t < s + d);
    if (k < 0) continue;
    const [s, d, p] = notes[k]!;
    const u = t - s;
    let m = p + vib * Math.sin(2 * Math.PI * 5.5 * u) + drift * (u / d - 0.5);
    // A glide from the note before (legato lines).
    if (glide > 0 && k > 0 && u < glide) m += (notes[k - 1]![2] - p) * (1 - u / glide);
    const f = hzOf(m);
    phase += f / RATE;
    let v = 0;
    for (let h = 1; h * f < 5000; h++) {
      const fh = f * h;
      const env = Math.exp(-(((fh - 700) / 400) ** 2)) + 0.6 * Math.exp(-(((fh - 1800) / 500) ** 2)) + 0.05;
      v += (env * Math.sin(2 * Math.PI * h * phase)) / h;
    }
    const legato = glide > 0;
    const env = legato ? Math.min(1, t / 0.03, (end - 0.2 - t) / 0.05) : Math.min(1, u / 0.02, (d - u) / 0.04);
    x[i] = 0.3 * v * env;
  }
  return x;
}

/** The pitch (MIDI) heard between seconds `a` and `b` of `x`: the median of the readings. */
function heardAt(x: Float32Array, a: number, b: number): number {
  const f0 = detectPitch(x, RATE);
  const r: number[] = [];
  for (let i = Math.round(a / READING_SECONDS); i < Math.round(b / READING_SECONDS); i++) if (f0[i]! > 0) r.push(hzToNote(f0[i]!));
  r.sort((p, q) => p - q);
  return r[r.length >> 1]!;
}

/** The same, read by the melody reader's own YIN (another reading than the one the edit moves by). */
function heardByMelody(x: Float32Array, a: number, b: number): number {
  const t = pitchTrack(x, RATE);
  const r: number[] = [];
  for (let i = Math.round(a * t.rate); i < Math.round(b * t.rate); i++) if (Number.isFinite(t.pitch[i]!)) r.push(t.pitch[i]!);
  r.sort((p, q) => p - q);
  return r[r.length >> 1]!;
}

/** How far (semitones, peak to peak / 2) the readings move between `a` and `b`. */
function swing(x: Float32Array, a: number, b: number): number {
  const f0 = detectPitch(x, RATE);
  const r: number[] = [];
  for (let i = Math.round(a / READING_SECONDS); i < Math.round(b / READING_SECONDS); i++) if (f0[i]! > 0) r.push(hzToNote(f0[i]!));
  r.sort((p, q) => p - q);
  return (r[Math.floor(r.length * 0.95)]! - r[Math.floor(r.length * 0.05)]!) / 2;
}

/** The largest sample-to-sample step of `x` between seconds `a` and `b`. */
function biggestStep(x: Float32Array, a: number, b: number): number {
  let most = 0;
  for (let i = Math.max(1, Math.round(a * RATE)); i < Math.min(x.length, Math.round(b * RATE)); i++) most = Math.max(most, Math.abs(x[i]! - x[i - 1]!));
  return most;
}

const note = (start: number, end: number, pitch: number, patch: Partial<EditNote> = {}): EditNote => ({
  start,
  end,
  pitch,
  shift: 0,
  center: 0,
  drift: 1,
  vibrato: 1,
  ...patch,
});

describe('note-by-note pitch editing', () => {
  it('reads the notes of a sung line with their pitch', () => {
    const x = line(
      [
        [0.1, 0.5, 57],
        [0.7, 0.5, 60],
        [1.3, 0.6, 64.3],
      ],
      0.15,
    );
    const r = readPitchNotes(x, RATE);
    expect(r.notes.length).toBe(3);
    expect(r.notes.map((n) => Math.round(n.pitch * 10) / 10)).toEqual([57, 60, 64.3]);
    expect(Math.abs(r.notes[0]!.start - 0.1)).toBeLessThan(0.05);
    expect(r.curve.length).toBeGreaterThan(150);
  });

  it('moves a note +2 semitones to within 10 cents, leaving the others as they were', () => {
    for (const [vib, glide] of [
      [0, 0],
      [0.2, 0],
      [0.15, 0.06],
    ] as const) {
      const x = line(
        [
          [0.1, 0.5, 57],
          [0.6, 0.5, 60],
          [1.1, 0.5, 62],
        ],
        vib,
        0,
        glide,
      );
      const before = heardAt(x, 0.75, 1.0);
      const out = pitchEditAudio({ channels: [x], rate: RATE, notes: [note(0.6, 1.1, before, { shift: 2 })], formants: true })[0]!;
      const cents = (heardAt(out, 0.75, 1.0) - (before + 2)) * 100;
      console.log(
        `+2: ${cents.toFixed(1)} cents off (vibrato ${vib}, glide ${glide}); steps ${[0.6, 1.1].map((e) => biggestStep(out, e - 0.05, e + 0.05).toFixed(4))} vs ${biggestStep(x, 0.1, 1.6).toFixed(4)}`,
      );
      expect(Math.abs(cents)).toBeLessThan(10);
      const other = (heardByMelody(out, 0.75, 1.0) - (heardByMelody(x, 0.75, 1.0) + 2)) * 100;
      console.log(`  read by the melody reader: ${other.toFixed(1)} cents off`);
      expect(Math.abs(other)).toBeLessThan(10);
      // The notes either side are heard where they were.
      expect(Math.abs(heardAt(out, 0.2, 0.5) - 57) * 100).toBeLessThan(5);
      expect(Math.abs(heardAt(out, 1.25, 1.5) - 62) * 100).toBeLessThan(5);
      // No clicks: no sample-to-sample step at the moved note's ends bigger than the recording's own.
      for (const edge of [0.6, 1.1]) expect(biggestStep(out, edge - 0.05, edge + 0.05)).toBeLessThan(biggestStep(x, 0.1, 1.6) * 1.1);
    }
  });

  it('moves a note between breaths and "s" sounds with no click', () => {
    const x = line(
      [
        [0.1, 0.45, 55],
        [0.7, 0.45, 59],
        [1.3, 0.45, 62],
      ],
      0.15,
    );
    // Noise (an "s", a breath) in the gaps, and a little under everything (the room).
    let seed = 3;
    const noise = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 1073741824 - 1) * 0.5;
    for (let i = 0; i < x.length; i++) {
      const t = i / RATE;
      const gap = (t > 0.56 && t < 0.69) || (t > 1.16 && t < 1.29);
      x[i]! += noise() * (gap ? 0.08 : 0.004);
    }
    const out = pitchEditAudio({ channels: [x], rate: RATE, notes: [note(0.7, 1.15, 59, { shift: 2 })], formants: true })[0]!;
    expect(Math.abs(heardAt(out, 0.8, 1.05) - 61) * 100).toBeLessThan(10);
    // The noise is kept as it was.
    for (let i = Math.round(0.58 * RATE); i < Math.round(0.67 * RATE); i++) expect(out[i]).toBe(x[i]);
    for (const edge of [0.7, 1.15]) expect(biggestStep(out, edge - 0.05, edge + 0.05)).toBeLessThan(biggestStep(x, 0.1, 1.8) * 1.1);
  });

  it('moves a note down too, and by cents', () => {
    const x = line([[0.1, 0.8, 64]], 0.1);
    const down = pitchEditAudio({ channels: [x], rate: RATE, notes: [note(0.1, 0.9, 64, { shift: -3 })], formants: true })[0]!;
    expect(Math.abs(heardAt(down, 0.3, 0.7) - 61) * 100).toBeLessThan(10);
    const cents = pitchEditAudio({ channels: [x], rate: RATE, notes: [note(0.1, 0.9, 64, { shift: 0.25 })], formants: true })[0]!;
    expect(Math.abs(heardAt(cents, 0.3, 0.7) - 64.25) * 100).toBeLessThan(8);
  });

  it('pulls a sharp note to the middle of its semitone with Center', () => {
    const x = line([[0.1, 0.8, 60.35]]);
    const out = pitchEditAudio({ channels: [x], rate: RATE, notes: [note(0.1, 0.9, 60.35, { center: 1 })], formants: true })[0]!;
    expect(Math.abs(heardAt(out, 0.3, 0.7) - 60) * 100).toBeLessThan(8);
    expect(editedPitch({ pitch: 60.35, center: 1, shift: 0 })).toBeCloseTo(60, 6);
    expect(editedPitch({ pitch: 60.35, center: 0.5, shift: 2 })).toBeCloseTo(62.175, 6);
  });

  it('straightens the drift and takes the vibrato down or up', () => {
    const drifting = line([[0.1, 1, 62]], 0, 0.8);
    const before = swing(drifting, 0.2, 1.0);
    const straight = pitchEditAudio({ channels: [drifting], rate: RATE, notes: [note(0.1, 1.1, 62, { drift: 0 })], formants: true })[0]!;
    expect(swing(straight, 0.2, 1.0)).toBeLessThan(before * 0.4);
    const wavy = line([[0.1, 1, 62]], 0.3);
    const vib = swing(wavy, 0.2, 1.0);
    const less = pitchEditAudio({ channels: [wavy], rate: RATE, notes: [note(0.1, 1.1, 62, { vibrato: 0 })], formants: true })[0]!;
    expect(swing(less, 0.2, 1.0)).toBeLessThan(vib * 0.4);
    const more = pitchEditAudio({ channels: [wavy], rate: RATE, notes: [note(0.1, 1.1, 62, { vibrato: 2 })], formants: true })[0]!;
    expect(swing(more, 0.2, 1.0)).toBeGreaterThan(vib * 1.5);
  });

  it('keeps the formants, or moves them with the pitch when asked', () => {
    const x = line([[0.1, 0.8, 57]]);
    const moved = (formants: boolean) => pitchEditAudio({ channels: [x], rate: RATE, notes: [note(0.1, 0.9, 57, { shift: 5 })], formants })[0]!;
    const kept = moved(true);
    const chip = moved(false);
    // Both land on the new pitch.
    expect(Math.abs(heardAt(kept, 0.3, 0.7) - 62) * 100).toBeLessThan(10);
    expect(Math.abs(heardAt(chip, 0.3, 0.7) - 62) * 100).toBeLessThan(10);
    // The spectrum's center of weight stays with the formants kept and rises with them moved.
    const centroid = (y: Float32Array) => {
      let num = 0;
      let den = 0;
      const a = Math.round(0.3 * RATE);
      const N = 4096;
      for (let k = 1; k < N / 2; k += 2) {
        let re = 0;
        let im = 0;
        for (let i = 0; i < N; i += 1) {
          const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
          re += y[a + i]! * w * Math.cos((2 * Math.PI * k * i) / N);
          im -= y[a + i]! * w * Math.sin((2 * Math.PI * k * i) / N);
        }
        const mag = Math.hypot(re, im);
        num += mag * k;
        den += mag;
      }
      return ((num / den) * RATE) / N;
    };
    const c0 = centroid(x);
    expect(Math.abs(centroid(kept) - c0) / c0).toBeLessThan(0.12);
    expect(centroid(chip) / c0).toBeGreaterThan(1.2);
  });

  it('leaves unchanged notes exactly as recorded', () => {
    const x = line([[0.1, 0.5, 60]], 0.1);
    expect(noteChanged(note(0, 1, 60))).toBe(false);
    const out = pitchEditAudio({ channels: [x], rate: RATE, notes: [note(0.1, 0.6, 60)], formants: true })[0]!;
    expect(out).toEqual(x);
    const corr = editCorrections(detectPitch(x, RATE), READING_SECONDS, [note(0.1, 0.6, 60)]);
    expect(corr.every((v) => v === 0)).toBe(true);
  });

  it('moves between two notes’ corrections smoothly', () => {
    const f0 = new Float32Array(100).fill(hzOf(60));
    const corr = editCorrections(f0, 0.01, [note(0, 0.5, 60, { shift: 2 }), note(0.5, 1, 60, { shift: -1 })]);
    expect(corr[20]).toBeCloseTo(2, 4);
    expect(corr[80]).toBeCloseTo(-1, 4);
    for (let i = 1; i < 100; i++) expect(Math.abs(corr[i]! - corr[i - 1]!)).toBeLessThan(1.1);
  });

  it('works on its own thread’s stand-in, and reports the time for 10 seconds', async () => {
    const notes: [number, number, number][] = [];
    for (let i = 0; i < 20; i++) notes.push([0.1 + i * 0.49, 0.45, 55 + ((i * 5) % 12)]);
    const x = line(notes, 0.15);
    const edits = notes.map(([s, d, p]) => note(s, s + d, p, { shift: 2, center: 1, drift: 0.5 }));
    const t0 = performance.now();
    const out = await pitchEditInWorker({ channels: [x, x], rate: RATE, notes: edits, formants: true });
    const ms = performance.now() - t0;
    expect(out.length).toBe(2);
    const per10 = (ms / (x.length / RATE)) * 10;
    console.log(`pitch edit: ${per10.toFixed(0)} ms per 10 s of stereo audio`);
    expect(per10).toBeLessThan(5000);
  });
});
