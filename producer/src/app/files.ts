// Saving out and opening files: the style for a Yamaha keyboard (.sty), a
// MIDI file for other apps, the sound itself (.wav), and Lumora Producer's own
// project file (.lumbeat), which keeps everything.

import { shaperListens, shaperSeconds } from '../audio/shaper/settings';
import { playedFx, trackMix } from '../audio/oneKnob';
import { reorders, withStepOrder } from './stepOrder';
import type { SectionId, SongPart, Style, Track } from '../model';
import { PARTS, SECTIONS, newId, noteVelocity, PPQ, sectionTicks, soundAt, tickSeconds, trackVoices, PART_NAMES } from '../model';
import type { SoundEngine } from '../audio/types';
import { isUserSoundId } from '../audio/userBank';
import { SOUNDS, soundDef } from '../audio/bank';
import { createEngine, noteRing } from '../audio/engine';
import { setSynthTempo } from '../audio/synth/patch';
import { keyTone, toneRing } from '../audio/drumParams';
import { parseKeyboardVoice } from '../audio/keyboardVoice';
import { styleToSty, readSty } from '../formats/sty';
import { isKst, readKst } from '../formats/kst';
import { styleToMidi, importMidi, notesToMidi, type SoundMatch, type TimedNote } from '../formats/midi';
import { songChordChanges, songMarkers, songNotes, songOf, songTempoMap, songTicks, tempoSeconds } from './song';
import { encodeWav } from '../formats/wav';
import { zipBlob, zipEntry, type ZipEntry } from './zip';
import { writeProject, readProjectFile, PROJECT_EXTENSION } from '../formats/project';
import { adoptUserPatches } from '../audio/synth/userPatches';
import { withPatches } from '../store/stylePatches';
import { defaultTracks } from '../store/state';
import { failedVoices, SoundsMissingError } from '../audio/needed';
import { delayBusOf, delayRing } from '../audio/mixFx';
import { sectionName } from '../ui/sectionNames';
import { grooveTimed } from '../theory/groove';
import { automationTimeline, expressionEvents, scheduleAutomation, sectionSpans, songSpans, type AutoTimeline } from './automation';
import { layoutSections } from '../formats/midi';
import { audioFeedsOnly, audioIds, partsWithAudioSolo } from './audioTracks';
import { addBuffers, audioStemName, loadSongAudio, renderAudioTracks, type SongAudio } from './audioMix';
import { soloFeeds, vocoderAudioSources, vocoderHiddenAudio } from './vocoderRoutes';
import { sidechainBus } from '../audio/vocoder/bus';
import { encodeMp3, type Mp3Bitrate } from './mp3';
import { adoptAudio, packAudio } from '../store/audioStore';
import { bendsOf, glideTimed, keyboardGlides, plainTimed, type GlideStep } from './glide';
import { LAYER_DELAY, layersOf, playKey } from './layers';
import { withSongTracks } from './songTracks';

/** A note laid out in time, with its glide's slides when it starts one (app/glide.ts). */
type GlidedNote = TimedNote & { steps?: GlideStep[] };
import type { MasteringFx } from '../model';
import { fitInWorker } from '../audio/mastering/jobs';
import { loadDynamics } from '../audio/dynamics/node';

/** A sound's keyboard voice for saving: a voice of the keyboard itself with its exact numbers, else the bank's match. */
export const soundMatch = (id: string): SoundMatch | undefined => {
  const kv = parseKeyboardVoice(id);
  return kv ? { program: kv.program, msb: kv.msb, lsb: kv.lsb } : soundDef(id)?.match;
};
const lookup = soundMatch;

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
  download(styBytes(style), fileName(style, '.sty'), 'audio/midi');
}

/** The style for the keyboard (.sty): glides as plain notes (a keyboard style can't slide), each layered key's main sound. */
export function styBytes(style: Style): Uint8Array {
  return styleToSty(keyboardGlides(style), lookup);
}

/**
 * What a file for the keyboard (.sty, MIDI) plays differently from Lumora:
 * glides as plain notes, layered keys as their main sound; and a part's
 * step order, written as the notes play. Empty when nothing differs.
 */
export function keyboardFileNotes(style: Style): string[] {
  const out: string[] = [];
  const gliding = style.tracks.some((t) => !t.part.startsWith('rhythm') && (t.glide?.on || Object.values(style.sections).some((s) => s?.notes[t.id]?.some((n) => (n.slide ?? 0) > 0))));
  if (gliding) out.push('Glides play as plain notes, each held to the next.');
  if (style.tracks.some((t) => t.follow === 'fixed' && Object.values(t.keyLayers ?? {}).some((l) => l.length))) out.push('Layered drum keys play their main sound.');
  const ordered = style.tracks.filter((t) => reorders(t.order));
  if (ordered.length) out.push(`${ordered.map((t) => t.name).join(', ')}: the step order is written as the notes play (the keyboard plays them as a fixed pattern).`);
  return out;
}

export function saveMidi(style: Style, sections: readonly SectionId[] | 'all') {
  download(sectionsMidi(style, sections), fileName(style, '.mid'), 'audio/midi');
}

/** Sections as a MIDI file (General MIDI channels), each part's Volume lanes as Expression (CC11). */
export function sectionsMidi(style: Style, sections: readonly SectionId[] | 'all'): Uint8Array {
  const spans = layoutSections(style, sections).map((s) => ({ section: s.id, start: s.start, length: s.length }));
  const timeline = automationTimeline(style, spans);
  return styleToMidi(keyboardGlides(style), sections, lookup, { channels: 'gm', extra: (t, ch) => expressionEvents(timeline, t.id, ch, 1) });
}

/**
 * The project file (.lumbeat): the style, with a copy of each Sound Designer
 * sound it uses and the audio of its song's audio tracks and of its granular
 * sounds (what is on this device), so it opens whole on another device.
 */
export async function projectBytes(style: Style): Promise<Uint8Array> {
  const synths = withPatches(style).synths ?? [];
  // A granular sound's own audio (a file, clip, recording or stem) travels with it.
  const grains = synths.map((u) => u.patch.grain?.source ?? '').filter((id) => id.startsWith('au-'));
  return writeProject(style, synths, await packAudio([...new Set([...audioIds(style), ...grains])]));
}

export async function saveProject(style: Style) {
  download(await projectBytes(style), fileName(style, PROJECT_EXTENSION), 'application/json');
}

/**
 * `sections` one after another (each Main `times` times) as notes laid out in
 * time, as written over the source chord. A note is cut at its section's end
 * and one starting after it is left out (left over after Bars was lowered or
 * the time signature changed), as the .sty and MIDI files do.
 */
export function sectionNotes(written: Style, sections: readonly SectionId[], times = 1): { notes: TimedNote[]; length: number } {
  // Each part's step order, as it plays (app/stepOrder.ts).
  const style = withStepOrder(written);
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
        if (velocity > 0) notes.push({ track: t.id, pitch: n.pitch, velocity, start: at + n.start, length, ...(n.slide ? { slide: n.slide } : {}) });
      }
    at += len;
  }
  return { notes, length: at };
}

/** Where making a sound file stands: loading the sounds, then drawing it (`done` 0–1). */
export interface RenderProgress {
  phase: 'loading' | 'rendering' | 'mastering' | 'encoding';
  done: number;
}

/** What a sound file is saved as: WAV (48 kHz, 24-bit) or MP3 (192 or 320 kbps). */
export type SoundFormat = { kind: 'wav' } | { kind: 'mp3'; kbps: Mp3Bitrate };
const WAV: SoundFormat = { kind: 'wav' };

/** The file ending and media type of `format`. */
export function formatFile(format: SoundFormat): { ext: string; type: string } {
  return format.kind === 'mp3' ? { ext: '.mp3', type: 'audio/mpeg' } : { ext: '.wav', type: 'audio/wav' };
}

export interface RenderOptions {
  onProgress?: (p: RenderProgress) => void;
  /** Cancel: the promise rejects with an AbortError and nothing is saved. */
  signal?: AbortSignal;
}

/** How the sound is drawn: with the master limiter (as always), or without it, for mastering after (or measuring before) it. */
interface DrawOptions extends RenderOptions {
  limiter?: boolean;
  /** Vocoder modulators drawn beforehand (an audio track's clips, by bus key 'audio:<id>'), from the file's first frame. */
  sidechains?: ReadonlyMap<string, AudioBuffer>;
}

/** The style's mastering when it is on (none: the file is made as before, through the master limiter). */
export function masteringOn(style: Style): MasteringFx | undefined {
  const m = style.mixer?.master?.mastering;
  return m?.on ? m : undefined;
}

function bufferOf(channels: readonly Float32Array[], rate: number): AudioBuffer {
  const out = new AudioBuffer({ numberOfChannels: 2, length: Math.max(1, channels[0]!.length), sampleRate: rate });
  out.copyToChannel(channels[0]! as Float32Array<ArrayBuffer>, 0);
  out.copyToChannel((channels[1] ?? channels[0]!) as Float32Array<ArrayBuffer>, 1);
  return out;
}

/** `buf` mastered to its loudness target with `m` (on its own thread, with its progress). */
async function masterBuffer(buf: AudioBuffer, m: MasteringFx, report: (p: RenderProgress) => void, signal: AbortSignal): Promise<AudioBuffer> {
  report({ phase: 'mastering', done: 0 });
  const fit = await fitInWorker([buf.getChannelData(0), buf.getChannelData(1)], buf.sampleRate, m, m.fit ? { drive: m.fit.drive } : undefined, {
    signal,
    onProgress: (done) => report({ phase: 'mastering', done }),
  });
  return bufferOf(fit.out, buf.sampleRate);
}

/**
 * The sound of `sections` one after another (as written, over the source
 * chord), drawn without playing it (faster than real time), as a WAV file.
 */
export async function renderWav(style: Style, sections: readonly SectionId[], times = 1, opts: RenderOptions = {}): Promise<Blob> {
  const { notes, length } = sectionNotes(style, sections, times);
  return renderNotes(style, grooveTimed(style, notes), length, opts, 'Sound file', styleClock(style), WAV, undefined, automationTimeline(style, sectionSpans(style, sections, times)));
}

/** The sound of `sections` (as renderWav) as an MP3 file. */
export async function renderMp3(style: Style, sections: readonly SectionId[], times = 1, kbps: Mp3Bitrate = 320, opts: RenderOptions = {}): Promise<Blob> {
  const { notes, length } = sectionNotes(style, sections, times);
  return renderNotes(style, grooveTimed(style, notes), length, opts, 'Sound file', styleClock(style), { kind: 'mp3', kbps }, undefined, automationTimeline(style, sectionSpans(style, sections, times)));
}

/** The whole song (Song mode), every bar in its chord, with its audio tracks, as a WAV file (48 kHz, 24-bit). */
export async function renderSongWav(style: Style, song: readonly SongPart[] = songOf(style), opts: RenderOptions = {}): Promise<Blob> {
  return renderSongFile(style, song, WAV, opts);
}

/** The whole song (as renderSongWav) as an MP3 file. */
export async function renderSongMp3(style: Style, song: readonly SongPart[] = songOf(style), kbps: Mp3Bitrate = 320, opts: RenderOptions = {}): Promise<Blob> {
  return renderSongFile(style, song, { kind: 'mp3', kbps }, opts);
}

async function renderSongFile(style0: Style, song: readonly SongPart[], format: SoundFormat, opts: RenderOptions): Promise<Blob> {
  // A soloed audio track silences the parts not soloed, as when the song plays; the notes played by hand are parts too.
  const style = partsWithAudioSolo(withSongTracks(style0));
  return renderNotes(style, grooveTimed(style, songNotes(style, song)), songTicks(style, song), opts, 'Song sound file', songClock(style, song), format, song, automationTimeline(style, songSpans(style, song)));
}

/**
 * When each tick of a piece is heard: seconds from its start. A song's parts
 * can each have their own tempo (songTempoMap); anything else plays at the
 * style's tempo.
 */
export type TickClock = (tick: number) => number;

export function styleClock(style: Pick<Style, 'tempo'>): TickClock {
  const t = tickSeconds(style.tempo);
  return (tick) => tick * t;
}

/** The song's clock, following each part's tempo. */
export function songClock(style: Style, song: readonly SongPart[]): TickClock {
  const map = songTempoMap(style, song);
  if (map.length <= 1) return styleClock({ tempo: map[0]?.tempo ?? style.tempo });
  return (tick) => tempoSeconds(map, tick);
}

/**
 * Each part of `sections` (as renderWav plays them) as its own WAV file, plus
 * the full mix, in one .zip. Every file has the same length and starts at the
 * same moment, so they line up when dropped into any music app.
 */
export async function renderStems(style: Style, sections: readonly SectionId[], times = 1, opts: RenderOptions = {}): Promise<Blob> {
  const { notes, length } = sectionNotes(style, sections, times);
  return renderStemsZip(style, grooveTimed(style, notes), length, opts, 'Sound files', styleClock(style), undefined, automationTimeline(style, sectionSpans(style, sections, times)));
}

/** Each part of the whole song as its own WAV file, plus the full mix, in one .zip (see renderStems). */
export async function renderSongStems(style0: Style, song: readonly SongPart[] = songOf(style0), opts: RenderOptions = {}): Promise<Blob> {
  const style = partsWithAudioSolo(withSongTracks(style0));
  return renderStemsZip(style, grooveTimed(style, songNotes(style, song)), songTicks(style, song), opts, 'Song sound files', songClock(style, song), song, automationTimeline(style, songSpans(style, song)));
}

/** The file name for the parts' .zip of `style` (song: the whole song's). */
export function stemsFileName(style: Style, song = false): string {
  return fileName(style, song ? ' (song parts).zip' : ' (parts).zip');
}

/** One part's own file: the track and its notes. */
export interface Stem {
  track: string;
  /** The file's name without ".wav": the part's number and name ("3 Bass"). */
  name: string;
  notes: TimedNote[];
}

/**
 * The parts heard in the mix that have notes, in the keyboard's order (Rhythm
 * 1 … Phrase 2): muted tracks and, with a track soloed, the others are left
 * out, as they are from the mix. A second track on the same part gets its own
 * file, named after the track.
 */
export function stemsOf(style: Style, notes: readonly TimedNote[]): Stem[] {
  const solo = style.tracks.some((t) => t.solo);
  const byTrack = new Map<string, TimedNote[]>();
  for (const n of notes) {
    if (n.velocity <= 0) continue;
    let list = byTrack.get(n.track);
    if (!list) byTrack.set(n.track, (list = []));
    list.push(n);
  }
  const heard = style.tracks.filter((t) => !t.mute && !(solo && !t.solo) && byTrack.get(t.id)?.length);
  heard.sort((a, b) => PARTS.indexOf(a.part) - PARTS.indexOf(b.part));
  const taken = new Set<string>();
  return heard.map((t) => {
    const number = PARTS.indexOf(t.part) + 1;
    // A row played by hand (a Jam) is named after itself.
    const played = style.songTracks?.some((x) => x.id === t.id);
    let name = played ? `${number} ${t.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'Played'}` : `${number} ${PART_NAMES[t.part]}`;
    if (taken.has(name)) {
      const own = t.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || PART_NAMES[t.part];
      let i = 2;
      name = `${number} ${own}`;
      while (taken.has(name)) name = `${number} ${own} ${i++}`;
    }
    taken.add(name);
    return { track: t.id, name, notes: byTrack.get(t.id)! };
  });
}

// ---- The sound file being made (shown with its progress and Cancel, RenderProgress.tsx) ----

export interface RenderJob {
  label: string;
  /** What it says while drawing ("Listening to the mix"); default "Making the <label>". */
  action?: string;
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

/** Run `work` as a sound job (shown with its progress and Cancel), saying `action` while it draws. */
export function soundJob<T>(
  label: string,
  action: string,
  opts: RenderOptions,
  work: (report: (p: RenderProgress) => void, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  return asJob(label, opts, work, action);
}

export { abortError as canceledError };

/**
 * The whole song as one MIDI file (General MIDI channels, chords applied, a
 * marker at each part, each part's tempo, and every chord change as an XF
 * chord event, which Yamaha keyboards show while the song plays).
 */
export function songMidi(style0: Style, song: readonly SongPart[] = songOf(style0)): Uint8Array {
  // The notes played by hand (a Jam) get tracks of their own.
  const style = withSongTracks(style0);
  const markers = songMarkers(style, song).map((m) => ({ tick: m.tick, text: sectionName(m.section) }));
  const timeline = automationTimeline(style, songSpans(style, song));
  return notesToMidi(style, plainTimed(style, songNotes(style, song)), markers, songTicks(style, song), lookup, {
    channels: 'gm',
    extra: (t, ch) => expressionEvents(timeline, t.id, ch, 1),
    tempos: songTempoMap(style, song).map((t) => ({ tick: t.tick, tempo: t.tempo })),
    chords: songChordChanges(style, song),
  });
}

export function saveSongMidi(style: Style, song: readonly SongPart[] = songOf(style)) {
  download(songMidi(style, song), fileName(style, ' (song).mid'), 'audio/midi');
}

/**
 * Run `work` as the sound file being made: shown with its progress and
 * Cancel (RenderProgress.tsx), canceled by either Cancel or `opts.signal`.
 */
async function asJob<T>(
  label: string,
  opts: RenderOptions,
  work: (report: (p: RenderProgress) => void, signal: AbortSignal) => Promise<T>,
  action?: string,
): Promise<T> {
  const ctl = new AbortController();
  const outer = opts.signal;
  const onOuter = () => ctl.abort();
  if (outer?.aborted) ctl.abort();
  outer?.addEventListener('abort', onOuter);
  const cancel = () => ctl.abort();
  const report = (p: RenderProgress) => {
    opts.onProgress?.(p);
    if (job?.cancel === cancel) setJob({ ...job, progress: p });
  };
  setJob({ label, ...(action ? { action } : {}), progress: { phase: 'loading', done: 0 }, cancel });
  try {
    return await work(report, ctl.signal);
  } finally {
    outer?.removeEventListener('abort', onOuter);
    if (job?.cancel === cancel) setJob(null);
  }
}

function wavOf(buf: AudioBuffer): Uint8Array {
  return encodeWav([buf.getChannelData(0), buf.getChannelData(1)], RENDER_RATE, 24);
}

/**
 * Notes laid out in time, drawn offline with the style's mix (muted and
 * unsoloed tracks left out), plus a short tail for the reverb, as a WAV file
 * (48 kHz, 24-bit). `length` is in ticks.
 */
async function renderNotes(
  style: Style,
  notes: readonly TimedNote[],
  length: number,
  opts: RenderOptions,
  label: string,
  clock = styleClock(style),
  format: SoundFormat = WAV,
  song?: readonly SongPart[],
  timeline: AutoTimeline = new Map(),
): Promise<Blob> {
  return asJob(label, opts, async (onProgress, signal) => {
    // The song's audio tracks load first: a clip whose audio isn't here stops it before the long part.
    const audio = song ? await loadSongAudio(style, song) : null;
    // Mastering on: drawn without the master limiter (the mastering's own true-peak limiter takes its place).
    const mastering = masteringOn(style);
    const sidechains = audio ? await vocoderSidechains(style, audio) : undefined;
    let buf = await renderBuffer(style, notes, length, { onProgress, signal, limiter: !mastering, sidechains }, clock, timeline);
    if (audio) buf = await withAudio(style, buf, audio);
    if (signal.aborted) throw abortError();
    if (mastering) buf = await masterBuffer(buf, mastering, onProgress, signal);
    return soundFile(buf, format, onProgress, signal);
  });
}

/** What to draw: the whole song (with its audio tracks) or sections one after another. */
export type DrawScope = { kind: 'song' } | { kind: 'sections'; sections: readonly SectionId[]; times?: number };

/**
 * The sound of `scope` as a buffer (no file): the song with its audio tracks,
 * or sections. `limiter` false leaves the master limiter out (for measuring
 * a mix before mastering it). Call inside a sound job (soundJob).
 */
export async function drawScope(
  style0: Style,
  scope: DrawScope,
  report: (p: RenderProgress) => void,
  signal: AbortSignal,
  limiter = true,
): Promise<AudioBuffer> {
  if (scope.kind === 'song') {
    const style = partsWithAudioSolo(withSongTracks(style0));
    const song = songOf(style);
    const audio = await loadSongAudio(style, song);
    const sidechains = audio ? await vocoderSidechains(style, audio) : undefined;
    let buf = await renderBuffer(
      style,
      grooveTimed(style, songNotes(style, song)),
      songTicks(style, song),
      { onProgress: report, signal, limiter, sidechains },
      songClock(style, song),
      automationTimeline(style, songSpans(style, song)),
    );
    if (audio) buf = await withAudio(style, buf, audio);
    return buf;
  }
  const times = scope.times ?? 1;
  const { notes, length } = sectionNotes(style0, scope.sections, times);
  return renderBuffer(
    style0,
    grooveTimed(style0, notes),
    length,
    { onProgress: report, signal, limiter },
    styleClock(style0),
    automationTimeline(style0, sectionSpans(style0, scope.sections, times)),
  );
}

/** Seconds of silence the drawn sound starts with (drawScope), before the first beat. */
export const DRAW_LEAD = 0.05;

/** Frames a file must have to hold the parts' sound (`frames`) and every audio clip to its end. */
function framesWith(frames: number, audio: SongAudio | null): number {
  return audio ? Math.max(frames, Math.ceil((LEAD + audio.end + 0.05) * RENDER_RATE)) : frames;
}

/**
 * The audio tracks a vocoder listens to, drawn as they go into it (before
 * their fader and pan, as when playing), by bus key; none: undefined.
 */
async function vocoderSidechains(style: Style, audio: SongAudio): Promise<Map<string, AudioBuffer> | undefined> {
  const used = vocoderAudioSources(style);
  const tracks = audio.tracks.filter((t) => used.has(t.id));
  if (!tracks.length) return undefined;
  const frames = Math.ceil((LEAD + audio.end + 0.05) * RENDER_RATE);
  const out = new Map<string, AudioBuffer>();
  for (const t of tracks) out.set(`audio:${t.id}`, await renderAudioTracks(style, audio, frames, RENDER_RATE, LEAD, [t.id], true));
  return out;
}

/** The parts' sound with the song's audio tracks added (longer, when a clip goes on past the song); those heard only through a vocoder are left out. */
async function withAudio(style: Style, buf: AudioBuffer, audio: SongAudio): Promise<AudioBuffer> {
  const frames = framesWith(buf.length, audio);
  const hidden = vocoderHiddenAudio(style);
  const tracks = await renderAudioTracks(
    style,
    audio,
    frames,
    RENDER_RATE,
    LEAD,
    hidden.size ? audio.tracks.filter((t) => !hidden.has(t.id)).map((t) => t.id) : undefined,
  );
  return addBuffers(buf, tracks, frames, true);
}

/** The rendered sound as a file: WAV, or MP3 (encoded on its own thread, with its progress). */
async function soundFile(buf: AudioBuffer, format: SoundFormat, report: (p: RenderProgress) => void, signal: AbortSignal): Promise<Blob> {
  if (format.kind === 'wav') return new Blob([wavOf(buf) as BlobPart], { type: 'audio/wav' });
  report({ phase: 'encoding', done: 0 });
  const bytes = await encodeMp3([buf.getChannelData(0), buf.getChannelData(1)], buf.sampleRate, format.kbps, {
    signal,
    onProgress: (done) => report({ phase: 'encoding', done }),
  });
  return new Blob([bytes as BlobPart], { type: 'audio/mpeg' });
}

/**
 * `style` with only track `id` heard (the others muted, nothing soloed): one
 * part's own file. A part its vocoder listens to still plays, into the
 * vocoder only (its own sound left out).
 */
export function stemStyle(style: Style, id: string): Style {
  const own = style.tracks.find((t) => t.id === id);
  const voc = own?.fx?.vocoder?.on ? own.fx.vocoder : undefined;
  const feeds = voc?.source.startsWith('part:') ? voc.source.slice(5) : null;
  return {
    ...style,
    tracks: style.tracks.map((t) => {
      if (t.id === id && voc && feeds) return { ...t, solo: false, mute: false, fx: { ...t.fx, vocoder: { ...voc, heard: false } } };
      return { ...t, mute: t.id !== id && t.id !== feeds, solo: false };
    }),
  };
}

/** Below this peak a part's file counts as silent and is left out (about −100 dBFS). */
const SILENT_PEAK = 1e-5;

function peakOf(buf: AudioBuffer): number {
  let peak = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const v = Math.abs(d[i]!);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

/**
 * The full mix and each part (stemsOf) as WAV files in a .zip. Each part is
 * drawn on its own through the same mix (its volume, pan, effects and its
 * share of the reverb, then the master chain), over the same length.
 */
async function renderStemsZip(
  style: Style,
  notes: readonly TimedNote[],
  length: number,
  opts: RenderOptions,
  label: string,
  clock = styleClock(style),
  song?: readonly SongPart[],
  timeline: AutoTimeline = new Map(),
): Promise<Blob> {
  const stems = stemsOf(style, notes);
  return asJob(label, opts, async (report, signal) => {
    // The song's audio tracks: added to the full mix, and each its own file after the parts'.
    const audio = song ? await loadSongAudio(style, song) : null;
    const sidechains = audio ? await vocoderSidechains(style, audio) : undefined;
    // With a part ducking from another, each part is drawn with every note in
    // place and the other parts muted: muted parts still make it duck (playNotes).
    // The same for a vocoder listening to another part.
    const ducking = style.tracks.some(
      (t) => playedFx(t)?.duck?.on || shaperListens(playedFx(t)) || (t.fx?.vocoder?.on && t.fx.vocoder.source.startsWith('part:')),
    );
    const runs: { name: string; notes: readonly TimedNote[]; style: Style }[] = [
      { name: 'Full mix', notes, style },
      ...stems.map((s) => (ducking ? { name: s.name, notes, style: stemStyle(style, s.track) } : { name: s.name, notes: s.notes, style })),
    ];
    const count = runs.length + (audio?.tracks.length ?? 0);
    const entries: ZipEntry[] = [];
    let frames = 0;
    for (let i = 0; i < runs.length; i++) {
      const run = runs[i]!;
      const buf = await renderBuffer(
        run.style,
        run.notes,
        length,
        {
          signal,
          sidechains,
          // Loading (only the first time: the sounds are in after that), then the share of each file.
          onProgress: (p) => report(p.phase === 'loading' && i === 0 ? p : { phase: 'rendering', done: (i + (p.phase === 'loading' ? 0 : p.done)) / count }),
        },
        clock,
        timeline,
      );
      if (i > 0 && peakOf(buf) < SILENT_PEAK) continue;
      // Every file as long as the longest (an audio clip may go on past the song's end).
      frames ||= framesWith(buf.length, audio);
      const out = i === 0 && audio ? await withAudio(style, buf, audio) : frames > buf.length ? addBuffers(buf, null, frames, false) : buf;
      entries.push(zipEntry(`${run.name}.wav`, wavOf(out)));
    }
    if (audio) {
      const taken = new Set(runs.map((r) => r.name));
      for (let k = 0; k < audio.tracks.length; k++) {
        if (signal.aborted) throw abortError();
        const track = audio.tracks[k]!;
        // Not heard (only a soloed vocoder listens to it): no file of its own.
        if (audioFeedsOnly(style, track)) continue;
        const buf = await renderAudioTracks(style, audio, frames, RENDER_RATE, LEAD, [track.id]);
        report({ phase: 'rendering', done: (runs.length + k + 1) / count });
        if (peakOf(buf) < SILENT_PEAK) continue;
        entries.push(zipEntry(`${audioStemName(track, k, taken)}.wav`, wavOf(buf)));
      }
    }
    if (signal.aborted) throw abortError();
    report({ phase: 'rendering', done: 1 });
    return zipBlob(entries);
  });
}

const RENDER_RATE = 48000;
/** Seconds of silence before the first note, and of reverb after the last bar. */
const LEAD = 0.05;
const TAIL = 2.5;
/** The browser draws sound in blocks of this many frames. */
const QUANTUM = 128;

/** A stretch of the file drawn on its own: frames [from, to) drawn, [keep, to) kept (the rest lets the sound settle). */
export interface RenderPiece {
  from: number;
  keep: number;
  to: number;
}

/** When a note can still be heard, at the latest: the sound's own tail, then the reverb's. */
export interface NoteSpan {
  /** Seconds into the file the note starts. */
  at: number;
  /** Seconds into the file after which it (and its reverb) is surely silent. */
  until: number;
}

/** Seconds drawn before a piece's first kept frame at least, for the master limiter to settle. */
const SETTLE = 2;
/** Longest a drum hit rings (the longest drum sample is about 9.2 s; most are under a second), and a note after its key is let go. */
const DRUM_RING = 10;
const RELEASE_RING = 2;
/** Longest reverb tail (the shared reverb is 2.5 s, a kit's room under 1 s). */
const REVERB_RING = 3;
/** Longest the file goes on after the last bar for the delay's echoes. */
const MAX_ECHO_TAIL = 8;

/** How long the shared delay's echoes ring (0: no track sends to it), and the tracks that send to it. */
function echoRing(style: Style): { ring: number; tracks: Set<string> } {
  const tracks = new Set(style.tracks.filter((t) => (playedFx(t)?.delay ?? 0) > 0).map((t) => t.id));
  return { ring: tracks.size ? delayRing(delayBusOf(style.mixer), style.tempo) : 0, tracks };
}

/**
 * How a file of `frames` frames is split into `count` pieces drawn at once
 * (each in its own context, on its own thread): each kept stretch starts on a
 * block boundary, and each piece starts early enough to include every note
 * that can still be heard (or still rings in the reverb) where its kept
 * stretch begins, so the pieces join with no seam.
 */
export function renderPieces(frames: number, rate: number, spans: readonly NoteSpan[], count: number): RenderPiece[] {
  const n = Math.max(1, Math.min(Math.floor(count), Math.floor(frames / (QUANTUM * 8)) || 1));
  if (n <= 1) return [{ from: 0, keep: 0, to: frames }];
  // Sorted by start: the first note found still heard at a boundary is the earliest.
  const sorted = [...spans].sort((a, b) => a.at - b.at);
  const bounds: number[] = [0];
  for (let i = 1; i < n; i++) bounds.push(Math.round((i * frames) / n / QUANTUM) * QUANTUM);
  bounds.push(frames);
  const pieces: RenderPiece[] = [];
  for (let i = 0; i < n; i++) {
    const keep = bounds[i]!;
    const to = bounds[i + 1]!;
    // Back far enough for the limiter to settle, and to the start of every note still heard at the boundary.
    const edge = keep / rate;
    let from = edge - SETTLE;
    for (const s of sorted) {
      if (s.at >= from) break;
      if (s.until > edge) from = s.at;
    }
    const start = Math.max(0, Math.floor((from * rate) / QUANTUM) * QUANTUM);
    pieces.push({ from: Math.min(start, keep), keep, to });
  }
  return pieces;
}

/** How many pieces to draw at once: one per spare processor core (up to 6), each at least 20 s long. */
function pieceCount(seconds: number): number {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  const spare = Math.max(1, Math.min(6, cores - 1));
  return Math.max(1, Math.min(spare, Math.floor(seconds / 20)));
}

/**
 * The rendered sound itself (exported for checks of the sound in a browser).
 * Every sound must load first: with one missing (no internet, never kept on
 * this device) it throws SoundsMissingError instead of drawing silence.
 *
 * A long piece is drawn as several pieces at once, each on its own audio
 * thread (renderPieces), and joined: the same sound, several times faster.
 */
export async function renderBuffer(
  style: Style,
  notes: readonly TimedNote[],
  length: number,
  opts: DrawOptions = {},
  clock: TickClock = styleClock(style),
  timeline: AutoTimeline = new Map(),
): Promise<AudioBuffer> {
  const { onProgress, signal, limiter = true, sidechains } = opts;
  // A gliding part's slides become one note with bends (app/glide.ts).
  notes = glideTimed(style, notes);
  const rate = RENDER_RATE;
  const dur = (n: Pick<TimedNote, 'start' | 'length'>) => clock(n.start + n.length) - clock(n.start);
  // Synth presets' tempo delays and synced LFOs at the style's tempo.
  setSynthTempo(style.tempo);
  // Every sound (the drum keys' own sounds too) is loaded first: a sound not in yet plays nothing.
  onProgress?.({ phase: 'loading', done: 0 });
  // The shared delay's echoes ring on after the notes that send to it.
  const echo = echoRing(style);
  const seconds = LEAD + clock(length) + Math.max(TAIL, Math.min(MAX_ECHO_TAIL, echo.ring));
  const frames = Math.ceil(seconds * rate);
  const used = new Set(notes.map((n) => n.track));
  const voices = trackVoices(style.tracks.filter((t) => used.has(t.id) && !t.mute));
  await createEngine(new OfflineAudioContext(2, QUANTUM, rate)).ready(voices);
  if (signal?.aborted) throw abortError();
  // Never a silent (or partly silent) file: say what is needed instead.
  const missing = failedVoices(voices);
  if (missing.length) throw new SoundsMissingError(missing);
  onProgress?.({ phase: 'rendering', done: 0 });

  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const tracks = new Map(style.tracks.map((t) => [t.id, t]));
  // How long each drum hit rings (its sample's length), worked out once per key and strength.
  const rings = new Map<string, number>();
  const probe = new OfflineAudioContext(1, QUANTUM, rate);
  // Shapers started again by a part's notes (Retrigger: on a part's notes): how long each trigger part's notes shape the sound.
  const shaperHold = new Map<string, number>();
  for (const t of style.tracks) {
    const sh = playedFx(t)?.shaper;
    if (!sh || !shaperListens(playedFx(t))) continue;
    // As long as the curve runs, or a bar if shorter (with no note for a bar it restarts with the bar).
    const barQn = (style.beatsPerBar * 4) / style.beatUnit;
    const secs = Math.max(shaperSeconds(sh, barQn, style.tempo), (barQn * 60) / Math.max(1, style.tempo)) + 0.1;
    for (const src of style.tracks) {
      if (sh.source === 'kick' ? src.part.startsWith('rhythm') : sh.source === src.id) shaperHold.set(src.id, Math.max(shaperHold.get(src.id) ?? 0, secs));
    }
  }
  const spans: NoteSpan[] = sorted.map((n) => {
    const at = LEAD + clock(n.start);
    const t = tracks.get(n.track);
    const sound = t ? soundAt(t, n.pitch) : null;
    const echoes = echo.tracks.has(n.track) ? echo.ring : 0;
    // A layered key's later layers start up to LAYER_DELAY ms after it.
    const late = t && layersOf(t, n.pitch).length ? LAYER_DELAY / 1000 : 0;
    // A note a Shaper starts again on: the piece that holds it reaches back to it for as long as the curve runs.
    const held = shaperHold.get(n.track) ?? 0;
    if (!sound || !soundDef(sound.voice)?.drums) return { at, until: at + Math.max(held, dur(n) + RELEASE_RING + Math.max(REVERB_RING, echoes)) };
    const key = `${sound.voice} ${sound.pitch} ${n.velocity}`;
    let ring = rings.get(key);
    if (ring === undefined) rings.set(key, (ring = Math.min(DRUM_RING, (noteRing(probe, sound.voice, sound.pitch, n.velocity) ?? DRUM_RING) + 0.05)));
    // Drum Setup: a key pitched down rings longer (its echo, the DSP, rings on too: counted with the reverb's tail).
    const tone = t ? keyTone(t, n.pitch) : undefined;
    return { at, until: at + Math.max(held, late + toneRing(tone, ring) + Math.max(REVERB_RING, echoes) + (tone?.variation ? 2 : 0)) };
  });
  const pieces =
    typeof OfflineAudioContext.prototype.suspend === 'function' ? renderPieces(frames, rate, spans, pieceCount(seconds)) : [{ from: 0, keep: 0, to: frames }];
  const done = pieces.map(() => 0);
  const report = () => onProgress?.({ phase: 'rendering', done: done.reduce((s, d, i) => s + d * (pieces[i]!.to - pieces[i]!.keep), 0) / frames });
  const bufs = await Promise.all(
    pieces.map((p, i) => {
      const first = sorted.findIndex((n) => LEAD + clock(n.start) >= p.from / rate);
      const last = sorted.findIndex((n) => LEAD + clock(n.start) >= p.to / rate);
      const mine = first < 0 ? [] : sorted.slice(first, last < 0 ? sorted.length : last);
      return renderPiece(
        style,
        mine,
        p,
        limiter,
        signal,
        (d) => {
          done[i] = d;
          report();
        },
        clock,
        timeline,
        sidechains,
      );
    }),
  );
  if (signal?.aborted) throw abortError();
  onProgress?.({ phase: 'rendering', done: 1 });
  if (bufs.length === 1) return bufs[0]!;
  const out = new AudioBuffer({ numberOfChannels: 2, length: frames, sampleRate: rate });
  pieces.forEach((p, i) => {
    for (let c = 0; c < 2; c++) out.copyToChannel(bufs[i]!.getChannelData(c).subarray(p.keep - p.from, p.to - p.from), c, p.keep);
  });
  return out;
}

/**
 * Draw one piece of the file: frames [from, to) of it, with `notes` (sorted,
 * those starting in it) in place. `onDone` is told how far it is (0–1).
 */
async function renderPiece(
  style: Style,
  notes: readonly TimedNote[],
  piece: RenderPiece,
  limiter: boolean,
  signal: AbortSignal | undefined,
  onDone: (d: number) => void,
  clock: TickClock,
  timeline: AutoTimeline,
  sidechains?: ReadonlyMap<string, AudioBuffer>,
): Promise<AudioBuffer> {
  const rate = RENDER_RATE;
  const offset = piece.from / rate;
  const lead = LEAD - offset;
  const seconds = (piece.to - piece.from) / rate;
  const ctx = new OfflineAudioContext(2, piece.to - piece.from, rate);
  // The multiband compressor and transient shaper: the same audio-thread code as when playing.
  await loadDynamics(ctx);
  const engine = createEngine(ctx, undefined, { origin: offset, limiter });
  // The audio tracks a vocoder listens to, from this piece's first frame.
  for (const [key, buf] of sidechains ?? []) {
    if (piece.from >= buf.length) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(sidechainBus(ctx, key));
    src.start(0, offset);
  }
  // Automation from the piece's first frame on (what came before it sets where each lane starts).
  if (timeline.size) {
    // The mix (and its inserts' alignment delay, which the automation follows) first.
    playNotes(engine, style, [], lead, true, clock);
    scheduleAutomation(engine, style, timeline, (tick) => lead + clock(tick), 0);
  }
  // The Shapers: the song's place on every beat, the same as when playing.
  const marks = shaperMarks(engine, style, clock, lead);
  if (typeof ctx.suspend !== 'function') {
    playNotes(engine, style, notes, lead, true, clock);
    marks(seconds);
    return ctx.startRendering();
  }
  // Drawn a step at a time: the browser stops (suspend) at the end of each
  // step, which tells how far it is, lets Cancel stop it there, and is when
  // the next step's notes are put in. Only the notes about to sound are in
  // the audio graph at once (a scheduled note costs time on every block
  // even before it starts), which keeps drawing fast however long the song.
  let next = 0;
  let mixed = false;
  const schedule = (until: number) => {
    const from = next;
    while (next < notes.length && lead + clock(notes[next]!.start) < until) next++;
    playNotes(engine, style, notes.slice(from, next), lead, !mixed, clock);
    mixed = true;
    marks(until);
  };
  // Steps of about a 200th of the piece (a quarter second at least), on the browser's 128-frame blocks.
  const quantum = QUANTUM / rate;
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
        onDone(at / seconds);
        schedule(at + 2 * step);
        pause(at + step);
        return ctx.resume();
      })
      .catch(() => undefined);
  };
  if (signal?.aborted) throw abortError();
  schedule(2 * step);
  pause(step);
  const buf = await Promise.race([ctx.startRendering(), canceled]);
  onDone(1);
  return buf;
}

/**
 * The Shapers' beat marks for a piece drawn `lead` seconds in: call it with
 * a time (the piece's seconds) to tell the engine every beat up to then not
 * told yet. Nothing when no part has a Shaper on.
 */
function shaperMarks(engine: SoundEngine, style: Style, clock: TickClock, lead: number): (until: number) => void {
  if (!engine.beat || !style.tracks.some((t) => playedFx(t)?.shaper?.on)) return () => undefined;
  const barQn = (style.beatsPerBar * 4) / style.beatUnit;
  // From the last beat before the piece starts (a piece drawn from the middle of the song).
  let qn = 0;
  while (lead + clock((qn + 1) * PPQ) <= 0) qn++;
  return (until) => {
    for (;;) {
      const at = lead + clock(qn * PPQ);
      if (at >= until) return;
      const next = lead + clock((qn + 1) * PPQ);
      engine.beat!(at, qn, 60 / Math.max(1e-6, next - at), barQn);
      qn++;
    }
  };
}

/**
 * Schedule `notes` on `engine` with the style's mix (muted and unsoloed tracks
 * left out, each drum key with its own sound), `lead` seconds in.
 */
export function playNotes(engine: SoundEngine, style: Style, notes: readonly TimedNote[], lead: number, mix = true, clock: TickClock = styleClock(style)) {
  const solo = style.tracks.some((t) => t.solo);
  const tracks = new Map(style.tracks.map((t) => [t.id, t]));
  if (mix) {
    for (const t of style.tracks) engine.mix(t.id, { volume: t.volume, pan: t.pan, ...trackMix(t), mute: t.mute || (solo && !t.solo) });
    engine.bus?.(style.mixer);
  }
  const ducking = !!engine.cue && style.tracks.some((t) => playedFx(t)?.duck?.on || shaperListens(playedFx(t)));
  const feeds = solo ? soloFeeds(style) : null;
  for (const n of notes) {
    const t = tracks.get(n.track);
    if (!t) continue;
    if (t.mute || (solo && !t.solo && !feeds?.has(t.id))) {
      // Not heard, but the parts ducking from it still duck (as when playing).
      if (ducking) {
        const sound = soundAt(t, n.pitch);
        engine.cue!(t.id, sound.voice, sound.pitch, lead + clock(n.start));
      }
      continue;
    }
    const at = clock(n.start);
    const dur = Math.max(0.02, clock(n.start + n.length) - at);
    const steps = (n as GlidedNote).steps;
    const extra = steps?.length ? { bends: bendsOf(n.pitch, steps.map((st) => ({ at: lead + clock(st.start), pitch: st.pitch, ms: st.ms })), lead + at + dur) } : undefined;
    // A drum key plays its layers too (app/layers.ts).
    playKey(engine, t, n.pitch, n.velocity, lead + at, dur, extra);
  }
}

/** The sound of the bank closest to a keyboard voice (General MIDI program), for files from elsewhere. */
export function soundFor(match: SoundMatch, drums: boolean): string {
  // Built-in sounds only: a file from elsewhere opens the same on every device.
  const same = SOUNDS.filter((s) => s.drums === drums && !isUserSoundId(s.id));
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
    const read = readProjectFile(bytes);
    if (!read) throw new Error('This file is not a Lumora Producer project, or it is damaged.');
    const { style } = read;
    // The Sound Designer sounds it brought join "My sounds" on this device (a newer copy here wins).
    if (read.synths.length) await adoptUserPatches(read.synths).catch(() => 0);
    // The song's audio tracks' recordings and files are kept on this device.
    if (read.audio.length) await adoptAudio(read.audio);
    // A copy: opening the same file twice never overwrites the first.
    return { style: { ...style, id: newId('s'), updated: Date.now() }, notes: [] };
  }
  // Ketron styles: by name, or a MIDI file with Ketron's section markers.
  if (lower.endsWith('.kst') || (/\.(mid|midi)$/.test(lower) && isKst(bytes))) {
    const res = readKst(bytes, name, { voiceFor: (m, part) => soundFor(m, part.startsWith('rhythm')) });
    for (const t of res.style.tracks) if (!t.voice) t.voice = soundFor({ program: 0, msb: 0, lsb: 0 }, t.part.startsWith('rhythm'));
    const n = Object.keys(res.style.sections).length;
    return { style: res.style, notes: [`Opened the Ketron style: ${n} ${n === 1 ? 'section' : 'sections'}, ${res.style.tracks.length} parts, written over C.`, ...res.warnings] };
  }
  if (/\.(sty|prs|bcs|sst|fps|pst|pcs)$/.test(lower)) {
    const res = readSty(bytes, { voiceFor: (m, part) => soundFor(m, part.startsWith('rhythm')) });
    const style = { ...res.style, id: newId('s'), name: res.style.name || name, created: Date.now(), updated: Date.now() };
    for (const t of style.tracks) if (!t.voice) t.voice = soundFor({ program: 0, msb: 0, lsb: 0 }, t.part.startsWith('rhythm'));
    return { style, notes: res.warnings };
  }
  if (/\.(mid|midi|kar)$/.test(lower)) return { style: midiToStyle(importMidi(bytes), name), notes: [] };
  throw new Error('Lumora Producer opens its own projects (.lumbeat), Yamaha styles (.sty), Ketron styles (.kst) and MIDI files (.mid).');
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
    // The drum channel's XG Drum Setup (NRPNs), when the file has one.
    if (t.drums && t.drumLevel) slot.drumLevel = t.drumLevel;
    if (t.drums && t.drumSetup) slot.drumSetup = t.drumSetup;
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
