// Saving out and opening files: the style for a Yamaha keyboard (.sty), a
// MIDI file for other apps, the sound itself (.wav), and Lumora Producer's own
// project file (.lumbeat), which keeps everything.

import type { SectionId, Style, Track } from '../model';
import { SECTIONS, newId, PPQ, sectionTicks, tickSeconds, PART_NAMES } from '../model';
import { SOUNDS } from '../audio/bank';
import { createEngine } from '../audio/engine';
import { styleToSty, readSty } from '../formats/sty';
import { styleToMidi, importMidi, type SoundMatch } from '../formats/midi';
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
  const rate = 48000;
  const order: SectionId[] = [];
  for (const s of sections) for (let i = 0; i < (s.startsWith('main') ? times : 1); i++) order.push(s);
  const tickSec = tickSeconds(style.tempo);
  const total = order.reduce((sum, id) => sum + sectionTicks(style, style.sections[id]!), 0) * tickSec;
  const tail = 2.5;
  const ctx = new OfflineAudioContext(2, Math.ceil((total + tail) * rate), rate);
  const engine = createEngine(ctx);
  const solo = style.tracks.some((t) => t.solo);
  for (const t of style.tracks) engine.mix(t.id, { volume: t.volume, pan: t.pan, reverb: t.reverb, mute: t.mute || (solo && !t.solo) });
  let at = 0.05;
  for (const id of order) {
    const sec = style.sections[id]!;
    for (const t of style.tracks) {
      if (t.mute || (solo && !t.solo)) continue;
      for (const n of sec.notes[t.id] ?? []) engine.play(t.id, t.voice, n.pitch, n.velocity, at + n.start * tickSec, Math.max(0.02, n.length * tickSec));
    }
    at += sectionTicks(style, sec) * tickSec;
  }
  const buf = await ctx.startRendering();
  const chans = [buf.getChannelData(0), buf.getChannelData(1)];
  return new Blob([encodeWav(chans, rate, 24) as BlobPart], { type: 'audio/wav' });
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


