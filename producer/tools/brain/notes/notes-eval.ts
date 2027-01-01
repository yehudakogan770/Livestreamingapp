// Scores Audio to notes (brain/notes) on make_note_clips.py's test clips,
// read exactly as the app reads a clip (read.ts), on the clip's true beat grid:
//
//   Melody (lead, solo, sung, hum, whistle): note F1 (a note is right when it
//   starts within 50 ms of a true note of the same pitch), the notes' pitch
//   (of the notes found within 50 ms of a true note, the share on its pitch)
//   and the readings' pitch (of the 10 ms readings inside true notes, the
//   share read within half a semitone of the written note: vibrato and
//   scoops count against it).
//   Chords: on every true beat, the chord read there: the whole chord, and
//   the root alone.
//   Drums: F1 per 16th for the kick, the snare or clap and the hi-hats.
//
//   node --experimental-transform-types --no-warnings \
//     --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/notes/notes-eval.ts <dir> <count per kind>
//
// VERBOSE=1 prints each clip.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src') + '/';
const { readNotes } = await import(SRC + 'brain/notes/read.ts');
const { pitchTrack, voicedReadings } = await import(SRC + 'brain/notes/melody.ts');
const { noteScore } = await import(SRC + 'brain/notes/testLines.ts');
const { decodeWav } = await import(SRC + 'formats/wav.ts');

const DIR = process.argv[2]!;
const N = Number(process.argv[3] ?? 10);
const verbose = !!process.env.VERBOSE;
const kinds = (process.env.KINDS ?? 'lead,solo,sung,hum,whistle,chords,drums').split(',');

interface Tally {
  tp: number;
  fp: number;
  fn: number;
}
const f1 = (t: Tally) => (t.tp ? (2 * t.tp) / (2 * t.tp + t.fp + t.fn) : 0);
const pct = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) + '%' : '-');

function gridOf(bpm: number, seconds: number, from = 0): number[] {
  const step = 60 / bpm / 4;
  const out: number[] = [];
  for (let t = from; t <= seconds + 1e-9; t += step) out.push(t);
  return out;
}

const started = Date.now();
let audioSeconds = 0;
for (const kind of kinds) {
  const notes: Tally = { tp: 0, fp: 0, fn: 0 };
  let onPitch = 0;
  let near = 0;
  let frames = 0;
  let framesRight = 0;
  let beats = 0;
  let whole = 0;
  let roots = 0;
  const drums: Record<string, Tally> = { kick: { tp: 0, fp: 0, fn: 0 }, backbeat: { tp: 0, fp: 0, fn: 0 }, hats: { tp: 0, fp: 0, fn: 0 } };
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    const info = JSON.parse(readFileSync(`${DIR}/${kind}-${i}.json`, 'utf8'));
    const { sampleRate, channels } = decodeWav(new Uint8Array(readFileSync(`${DIR}/${kind}-${i}.wav`)));
    const x = channels[0]!;
    const seconds = x.length / sampleRate;
    audioSeconds += seconds;
    const mode = kind === 'chords' ? 'chords' : kind === 'drums' ? 'drums' : 'melody';
    const from = kind === 'chords' ? info.lead : 0;
    const grid = gridOf(info.bpm, seconds, from);
    const found = await readNotes({ mode, samples: x, rate: sampleRate, grid, phase: kind === 'drums' ? 12 : 0, barSteps: 16, key: null });
    if (found.mode === 'melody') {
      const truth = info.notes as { start: number; end: number; pitch: number }[];
      const s = noteScore(found.notes, truth, Number(process.env.TOL ?? 0.05));
      notes.tp += s.hit;
      notes.fp += found.notes.length - s.hit;
      notes.fn += truth.length - s.hit;
      // Pitch of the notes found near a true start.
      const used = new Set<number>();
      for (const n of found.notes) {
        let best = -1;
        let gap = 0.05;
        truth.forEach((t, k) => {
          const g = Math.abs(t.start - n.start);
          if (!used.has(k) && g <= gap) [best, gap] = [k, g];
        });
        if (best < 0) continue;
        used.add(best);
        near++;
        if (truth[best]!.pitch === n.pitch) onPitch++;
      }
      const tr = pitchTrack(x, sampleRate);
      const v = voicedReadings(tr);
      for (const t of truth)
        for (let f = Math.ceil(t.start * tr.rate); f < Math.floor(t.end * tr.rate) && f < tr.pitch.length; f++) {
          frames++;
          if (v[f] && Math.abs(tr.pitch[f]! - t.pitch) < 0.5) framesRight++;
        }
      if (verbose) console.log(`${kind}-${i}`, info.sound ?? '', `F1 ${s.f1.toFixed(2)}`, `${found.notes.length} found, ${truth.length} true`);
    } else if (found.mode === 'chords') {
      const step = 60 / info.bpm;
      for (const b of info.beats as { t: number; root: number; kind: string }[]) {
        const mid = b.t + step / 2;
        const c = found.chords.find((c) => c.start <= mid && c.end > mid);
        beats++;
        if (c && c.root === b.root) {
          roots++;
          if (c.kind === b.kind) whole++;
        }
      }
      if (verbose) console.log(`${kind}-${i}`, info.sound, info.style, found.chords.map((c) => `${c.root}${c.kind}`).join(' '));
    } else if (found.mode === 'drums') {
      const group = (r: string) => (r === 'kick' ? 'kick' : r === 'snare' || r === 'clap' ? 'backbeat' : r === 'hat' || r === 'openHat' ? 'hats' : '');
      const want = new Set((info.hits as { step: number; role: string }[]).map((h) => `${group(h.role)}:${h.step}`));
      const got = new Set(found.hits.map((h) => `${group(h.role)}:${h.step}`));
      for (const g of Object.keys(drums)) {
        for (const k of got) if (k.startsWith(g + ':')) want.has(k) ? drums[g]!.tp++ : drums[g]!.fp++;
        for (const k of want) if (k.startsWith(g + ':') && !got.has(k)) drums[g]!.fn++;
      }
      if (verbose) console.log(`${kind}-${i}`, info.style, `${found.hits.length} hits, ${want.size} true`);
    }
  }
  const ms = Date.now() - t0;
  if (kind === 'chords') console.log(`chords: whole chord ${pct(whole, beats)}, root ${pct(roots, beats)} (${beats} beats) ${ms} ms`);
  else if (kind === 'drums')
    console.log(`drums: kick ${f1(drums.kick!).toFixed(3)}, snare/clap ${f1(drums.backbeat!).toFixed(3)}, hats ${f1(drums.hats!).toFixed(3)} ${ms} ms`);
  else
    console.log(
      `${kind}: note F1 ${f1(notes).toFixed(3)} (P ${(notes.tp / (notes.tp + notes.fp)).toFixed(3)}, R ${(notes.tp / (notes.tp + notes.fn)).toFixed(3)}), ` +
        `notes on pitch ${pct(onPitch, near)}, readings on pitch ${pct(framesRight, frames)} ${ms} ms`,
    );
}
console.log(`${audioSeconds.toFixed(0)} s of audio in ${((Date.now() - started) / 1000).toFixed(1)} s`);
