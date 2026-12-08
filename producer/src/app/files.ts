// Saving out and opening files: the style for a Yamaha keyboard (.sty), a
// MIDI file for other apps, the sound itself (.wav), and Lumora Producer's own
// project file (.lumbeat), which keeps everything.

import type { SectionId, SongPart, Style, Track } from '../model';
import { SECTIONS, SECTION_LABELS, newId, noteVelocity, PPQ, sectionTicks, soundAt, tickSeconds, trackVoices, PART_NAMES } from '../model';
import type { SoundEngine } from '../audio/types';
import { SOUNDS } from '../audio/bank';
import { createEngine } from '../audio/engine';
import { styleToSty, readSty } from '../formats/sty';
import { styleToMidi, importMidi, notesToMidi, type SoundMatch, type TimedNote } from '../formats/midi';
import { songMarkers, songNotes, songOf, songTicks } from './song';
import { encodeWav } from '../formats/wav';
import { writeProject, readProject, PROJECT_EXTENSION } from '../formats/project';
import { defaultTracks } from '../store/state';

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
 * The sound of `sections` one after another (as written, over the source
 * chord), drawn without playing it (faster than real time), as a WAV file.
 */
export async function renderWav(style: Style, sections: readonly SectionId[], times = 1): Promise<Blob> {
  const order: SectionId[] = [];
  for (const s of sections) for (let i = 0; i < (s.startsWith('main') ? times : 1); i++) order.push(s);
  const notes: TimedNote[] = [];
  let at = 0;
  for (const id of order) {
    const sec = style.sections[id]!;
    for (const t of style.tracks)
      for (const n of sec.notes[t.id] ?? []) {
        const velocity = noteVelocity(t, n.pitch, n.velocity);
        if (velocity > 0) notes.push({ track: t.id, pitch: n.pitch, velocity, start: at + n.start, length: n.length });
      }
    at += sectionTicks(style, sec);
  }
  return renderNotes(style, notes, at);
}

/** The whole song (Song mode), every bar in its chord, as a WAV file (48 kHz, 24-bit). */
export async function renderSongWav(style: Style, song: readonly SongPart[] = songOf(style)): Promise<Blob> {
  return renderNotes(style, songNotes(style, song), songTicks(style, song));
}

/** The whole song as one MIDI file (General MIDI channels, chords applied, a marker at each part). */
export function songMidi(style: Style, song: readonly SongPart[] = songOf(style)): Uint8Array {
  const markers = songMarkers(style, song).map((m) => ({ tick: m.tick, text: SECTION_LABELS[m.section] }));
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
async function renderNotes(style: Style, notes: readonly TimedNote[], length: number): Promise<Blob> {
  const buf = await renderBuffer(style, notes, length);
  const chans = [buf.getChannelData(0), buf.getChannelData(1)];
  return new Blob([encodeWav(chans, RENDER_RATE, 24) as BlobPart], { type: 'audio/wav' });
}

const RENDER_RATE = 48000;

/** The rendered sound itself (exported for checks of the sound in a browser). */
export async function renderBuffer(style: Style, notes: readonly TimedNote[], length: number): Promise<AudioBuffer> {
  const rate = RENDER_RATE;
  const tickSec = tickSeconds(style.tempo);
  const lead = 0.05;
  const tail = 2.5;
  const ctx = new OfflineAudioContext(2, Math.ceil((lead + length * tickSec + tail) * rate), rate);
  const engine = createEngine(ctx);
  // Every sound (the drum keys' own sounds too) is loaded first: a sound not in yet plays nothing.
  await engine.ready(trackVoices(style.tracks));
  playNotes(engine, style, notes, lead);
  return ctx.startRendering();
}

/**
 * Schedule `notes` on `engine` with the style's mix (muted and unsoloed tracks
 * left out, each drum key with its own sound), `lead` seconds in.
 */
export function playNotes(engine: SoundEngine, style: Style, notes: readonly TimedNote[], lead: number) {
  const tickSec = tickSeconds(style.tempo);
  const solo = style.tracks.some((t) => t.solo);
  const tracks = new Map(style.tracks.map((t) => [t.id, t]));
  for (const t of style.tracks) engine.mix(t.id, { volume: t.volume, pan: t.pan, reverb: t.reverb, mute: t.mute || (solo && !t.solo) });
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
