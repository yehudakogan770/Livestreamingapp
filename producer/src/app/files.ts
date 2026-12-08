// Saving out and opening files: the style for a Yamaha keyboard (.sty), a
// MIDI file for other apps, the sound itself (.wav), and Lumora Producer's own
// project file (.lumbeat), which keeps everything.

import type { SectionId, SongPart, Style, Track } from '../model';
import { SECTIONS, newId, noteVelocity, PPQ, sectionTicks, soundAt, tickSeconds, trackVoices, PART_NAMES } from '../model';
import type { SoundEngine } from '../audio/types';
import { SOUNDS } from '../audio/bank';
import { createEngine } from '../audio/engine';
import { styleToSty, readSty } from '../formats/sty';
import { styleToMidi, importMidi, notesToMidi, type SoundMatch, type TimedNote } from '../formats/midi';
import { songMarkers, songNotes, songOf, songTicks } from './song';
import { encodeWav } from '../formats/wav';
import { writeProject, readProject, PROJECT_EXTENSION } from '../formats/project';
import { defaultTracks } from '../store/state';
import { failedVoices, SoundsMissingError } from '../audio/needed';
import { sectionName } from '../ui/sectionNames';

const lookup = (id: string): SoundMatch | undefined => SOUNDS.find((s) => s.id === id)?.match;

/** The file name for `style` with `ext` (letters, digits, spaces, dashes). */
export function fileName(style: Style, ext: string): string {
  const base = style.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'Lumora style';
  return `${base}${ext}`;
}

export function download(bytes: Uint8Array | Blob, name: string, type = 'application/octet-stream') {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function saveSty(style: Style) {
  download(styleToSty(style, lookup), fileName(style, '.sty'), 'audio/midi');
}

export function saveMidi(style: Style, sections: readonly SectionId[] | 'all') {
  download(styleToMidi(style, sections, lookup, { channels: 'gm' }), fileName(style, '.mid'), 'audio/midi');
}

export function saveProject(style: Style) {
  download(writeProject(style), fileName(style, PROJECT_EXTENSION), 'application/json');
}

/**
 * `sections` one after another (each Main `times` times) as notes laid out in
 * time, as written over the source chord. A note is cut at its section's end
 * and one starting after it is left out (left over after Bars was lowered or
 * the time signature changed), as the .sty and MIDI files do.
 */
export function sectionNotes(style: Style, sections: readonly SectionId[], times = 1): { notes: TimedNote[]; length: number } {
  const order: SectionId[] = [];
  for (const s of sections) for (let i = 0; i < (s.startsWith('main') ? times : 1); i++) order.push(s);
  const notes: TimedNote[] = [];
  let at = 0;
  for (const id of order) {
    const sec = style.sections[id];
    if (!sec) continue;
    const len = sectionTicks(style, sec);
    for (const t of style.tracks)
      for (const n of sec.notes[t.id] ?? []) {
        if (!(n.start >= 0) || n.start >= len) continue;
        const velocity = noteVelocity(t, n.pitch, n.velocity);
        const length = Math.min(Math.max(1, n.length), len - n.start);
        if (velocity > 0) notes.push({ track: t.id, pitch: n.pitch, velocity, start: at + n.start, length });
      }
    at += len;
  }
  return { notes, length: at };
}

/** Where making a sound file stands: loading the sounds, then drawing it (`done` 0–1). */
export interface RenderProgress {
  phase: 'loading' | 'rendering';
  done: number;
}

export interface RenderOptions {
  onProgress?: (p: RenderProgress) => void;
  /** Cancel: the promise rejects with an AbortError and nothing is saved. */
  signal?: AbortSignal;
}

/**
 * The sound of `sections` one after another (as written, over the source
 * chord), drawn without playing it (faster than real time), as a WAV file.
 */
export async function renderWav(style: Style, sections: readonly SectionId[], times = 1, opts: RenderOptions = {}): Promise<Blob> {
  const { notes, length } = sectionNotes(style, sections, times);
  return renderNotes(style, notes, length, opts, 'Sound file');
}

/** The whole song (Song mode), every bar in its chord, as a WAV file (48 kHz, 24-bit). */
export async function renderSongWav(style: Style, song: readonly SongPart[] = songOf(style), opts: RenderOptions = {}): Promise<Blob> {
  return renderNotes(style, songNotes(style, song), songTicks(style, song), opts, 'Song sound file');
}

// ---- The sound file being made (shown with its progress and Cancel, RenderProgress.tsx) ----

export interface RenderJob {
  label: string;
  progress: RenderProgress;
  cancel: () => void;
}
let job: RenderJob | null = null;
const jobListeners = new Set<() => void>();
function setJob(j: RenderJob | null) {
  job = j;
  for (const l of jobListeners) l();
}
/** The sound file being made now (null: none). */
export function renderJob(): RenderJob | null {
  return job;
}
export function onRenderJob(l: () => void): () => void {
  jobListeners.add(l);
  return () => jobListeners.delete(l);
}

function abortError(): Error {
  const e = new Error('Making the sound file was canceled.');
  e.name = 'AbortError';
  return e;
}

/** The whole song as one MIDI file (General MIDI channels, chords applied, a marker at each part). */
export function songMidi(style: Style, song: readonly SongPart[] = songOf(style)): Uint8Array {
  const markers = songMarkers(style, song).map((m) => ({ tick: m.tick, text: sectionName(m.section) }));
  return notesToMidi(style, songNotes(style, song), markers, songTicks(style, song), lookup, { channels: 'gm' });
}

export function saveSongMidi(style: Style, song: readonly SongPart[] = songOf(style)) {
  download(songMidi(style, song), fileName(style, ' (song).mid'), 'audio/midi');
}

/**
 * Notes laid out in time, drawn offline with the style's mix (muted and
 * unsoloed tracks left out), plus a short tail for the reverb, as a WAV file
 * (48 kHz, 24-bit). `length` is in ticks.
 */
async function renderNotes(style: Style, notes: readonly TimedNote[], length: number, opts: RenderOptions, label: string): Promise<Blob> {
  const ctl = new AbortController();
  const outer = opts.signal;
  const onOuter = () => ctl.abort();
  if (outer?.aborted) ctl.abort();
  outer?.addEventListener('abort', onOuter);
  const report = (p: RenderProgress) => {
    opts.onProgress?.(p);
    if (job?.cancel === cancel) setJob({ ...job, progress: p });
  };
  const cancel = () => ctl.abort();
  setJob({ label, progress: { phase: 'loading', done: 0 }, cancel });
  let buf: AudioBuffer;
  try {
    buf = await renderBuffer(style, notes, length, { onProgress: report, signal: ctl.signal });
  } finally {
    outer?.removeEventListener('abort', onOuter);
    if (job?.cancel === cancel) setJob(null);
  }
  const chans = [buf.getChannelData(0), buf.getChannelData(1)];
  return new Blob([encodeWav(chans, RENDER_RATE, 24) as BlobPart], { type: 'audio/wav' });
}

const RENDER_RATE = 48000;

/**
 * The rendered sound itself (exported for checks of the sound in a browser).
 * Every sound must load first: with one missing (no internet, never kept on
 * this device) it throws SoundsMissingError instead of drawing silence.
 */
export async function renderBuffer(style: Style, notes: readonly TimedNote[], length: number, opts: RenderOptions = {}): Promise<AudioBuffer> {
  const { onProgress, signal } = opts;
  const rate = RENDER_RATE;
  const tickSec = tickSeconds(style.tempo);
  const lead = 0.05;
  const tail = 2.5;
  // Every sound (the drum keys' own sounds too) is loaded first: a sound not in yet plays nothing.
  onProgress?.({ phase: 'loading', done: 0 });
  const seconds = lead + length * tickSec + tail;
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
  const engine = createEngine(ctx);
  const used = new Set(notes.map((n) => n.track));
  const voices = trackVoices(style.tracks.filter((t) => used.has(t.id) && !t.mute));
  await engine.ready(voices);
  if (signal?.aborted) throw abortError();
  // Never a silent (or partly silent) file: say what is needed instead.
  const missing = failedVoices(voices);
  if (missing.length) throw new SoundsMissingError(missing);
  onProgress?.({ phase: 'rendering', done: 0 });
  if (typeof ctx.suspend !== 'function') {
    playNotes(engine, style, notes, lead);
    return ctx.startRendering();
  }
  // Drawn a piece at a time: the browser stops (suspend) at the end of each
  // piece, which tells how far it is, lets Cancel stop it there, and is when
  // the next piece's notes are put in. Only the notes about to sound are in
  // the audio graph at once, which keeps drawing fast however long the song.
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  let next = 0;
  let mixed = false;
  const schedule = (until: number) => {
    const from = next;
    while (next < sorted.length && lead + sorted[next]!.start * tickSec < until) next++;
    playNotes(engine, style, sorted.slice(from, next), lead, !mixed);
    mixed = true;
  };
  // Pieces of about a 200th of the whole (a quarter second at least), on the browser's 128-frame blocks.
  const quantum = 128 / rate;
  const step = Math.max(1, Math.round(Math.max(0.25, seconds / 200) / quantum)) * quantum;
  let rejectCancel: (e: Error) => void = () => undefined;
  const canceled = new Promise<never>((_, reject) => (rejectCancel = reject));
  canceled.catch(() => undefined);
  const pause = (at: number) => {
    if (at >= seconds - quantum) return;
    ctx
      .suspend(at)
      .then(() => {
        if (signal?.aborted) {
          // Left suspended: it stops drawing and is let go.
          rejectCancel(abortError());
          return;
        }
        onProgress?.({ phase: 'rendering', done: at / seconds });
        schedule(at + 2 * step);
        pause(at + step);
        return ctx.resume();
      })
      .catch(() => undefined);
  };
  schedule(2 * step);
  pause(step);
  const done = await Promise.race([ctx.startRendering(), canceled]);
  if (signal?.aborted) throw abortError();
  onProgress?.({ phase: 'rendering', done: 1 });
  return done;
}

/**
 * Schedule `notes` on `engine` with the style's mix (muted and unsoloed tracks
 * left out, each drum key with its own sound), `lead` seconds in.
 */
export function playNotes(engine: SoundEngine, style: Style, notes: readonly TimedNote[], lead: number, mix = true) {
  const tickSec = tickSeconds(style.tempo);
  const solo = style.tracks.some((t) => t.solo);
  const tracks = new Map(style.tracks.map((t) => [t.id, t]));
  if (mix) for (const t of style.tracks) engine.mix(t.id, { volume: t.volume, pan: t.pan, reverb: t.reverb, mute: t.mute || (solo && !t.solo) });
  for (const n of notes) {
    const t = tracks.get(n.track);
    if (!t || t.mute || (solo && !t.solo)) continue;
    const sound = soundAt(t, n.pitch);
    engine.play(t.id, sound.voice, sound.pitch, n.velocity, lead + n.start * tickSec, Math.max(0.02, n.length * tickSec));
  }
}

/** The sound of the bank closest to a keyboard voice (General MIDI program), for files from elsewhere. */
export function soundFor(match: SoundMatch, drums: boolean): string {
  const same = SOUNDS.filter((s) => s.drums === drums);
  const exact = same.find((s) => s.match.program === match.program && s.match.msb === match.msb);
  if (exact) return exact.id;
  // Nearest program in the same family of eight (General MIDI groups instruments by eights).
  const family = same.filter((s) => Math.floor(s.match.program / 8) === Math.floor(match.program / 8));
  return (family[0] ?? same[0] ?? SOUNDS[0])!.id;
}

export interface Opened {
  style: Style;
  /** Things worth knowing about how it was read. */
  notes: string[];
}

/** Open a file from elsewhere: a .lumbeat project, a Yamaha style or a MIDI file. */
export async function openFile(file: File): Promise<Opened> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const lower = file.name.toLowerCase();
  const name = file.name.replace(/\.[^.]+$/, '');
  if (lower.endsWith(PROJECT_EXTENSION) || lower.endsWith('.json')) {
    const style = readProject(bytes);
    if (!style) throw new Error('This file is not a Lumora Producer project, or it is damaged.');
    // A copy: opening the same file twice never overwrites the first.
    return { style: { ...style, id: newId('s'), updated: Date.now() }, notes: [] };
  }
  if (/\.(sty|prs|bcs|sst|fps)$/.test(lower)) {
    const res = readSty(bytes, { voiceFor: (m, part) => soundFor(m, part.startsWith('rhythm')) });
    const style = { ...res.style, id: newId('s'), name: res.style.name || name, created: Date.now(), updated: Date.now() };
    for (const t of style.tracks) if (!t.voice) t.voice = soundFor({ program: 0, msb: 0, lsb: 0 }, t.part.startsWith('rhythm'));
    return { style, notes: res.warnings };
  }
  if (/\.(mid|midi|kar)$/.test(lower)) return { style: midiToStyle(importMidi(bytes), name), notes: [] };
  throw new Error('Lumora Producer opens its own projects (.lumbeat), Yamaha styles (.sty) and MIDI files (.mid).');
}

/**
 * A MIDI file from another app as a style: its tracks go to the eight parts
 * (drums to the rhythm parts, the lowest line to the bass, the rest in order),
 * the whole file in Main A, played as written.
 */
function midiToStyle(m: ReturnType<typeof importMidi>, name: string): Style {
  const style = blankStyle(name);
  style.tempo = Math.round(m.tempo);
  style.beatsPerBar = m.beatsPerBar;
  style.beatUnit = m.beatUnit;
  const barT = (m.beatsPerBar * PPQ * 4) / m.beatUnit;
  let end = 0;
  for (const t of m.tracks) for (const n of t.notes) end = Math.max(end, n.start + n.length);
  const bars = Math.max(1, Math.min(255, Math.ceil(end / barT)));
  const notes: Record<string, (typeof m.tracks)[number]['notes']> = {};
  const free = [...style.tracks];
  const take = (pred: (t: Track) => boolean) => {
    const i = free.findIndex(pred);
    return i < 0 ? null : free.splice(i, 1)[0]!;
  };
  const melodic = m.tracks.filter((t) => !t.drums && t.notes.length);
  const avg = (t: (typeof melodic)[number]) => t.notes.reduce((s, n) => s + n.pitch, 0) / t.notes.length;
  const bassLine = [...melodic].sort((a, b) => avg(a) - avg(b))[0];
  for (const t of m.tracks.filter((x) => x.notes.length)) {
    const slot = t.drums
      ? take((x) => x.part.startsWith('rhythm'))
      : t === bassLine && avg(t) < 52
        ? take((x) => x.part === 'bass')
        : take((x) => !x.part.startsWith('rhythm') && x.part !== 'bass');
    if (!slot) continue;
    slot.name = t.name || PART_NAMES[slot.part];
    slot.voice = soundFor({ program: t.program, msb: t.msb, lsb: t.lsb }, t.drums);
    // Played as written: a song from another app is not over a source chord.
    slot.follow = 'fixed';
    notes[slot.id] = t.notes.map((n) => ({ ...n, id: newId('n') }));
  }
  style.sections = { mainA: { bars, notes } };
  return style;
}

export function blankStyle(name = 'New style'): Style {
  const now = Date.now();
  return {
    v: 1,
    id: newId('s'),
    name,
    tempo: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: defaultTracks(),
    sections: {},
    keyboard: 'psr-sx720',
    notes: '',
    created: now,
    updated: now,
  };
}

/** Every section the style has, in the keyboard's order. */
export function sectionsOf(style: Style): SectionId[] {
  return SECTIONS.filter((s) => style.sections[s]);
}
