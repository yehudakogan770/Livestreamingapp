// Resample: a part, or the whole mix, of a section or of the whole song,
// drawn to sound in one go and put on a new audio track of the song (at the
// bar it plays from), or opened in the Sampler to make a new sound of it.
// With its effects baked in (as heard in the mix: inserts, pump, reverb and
// delay sends, automation, the master EQ and glue) or dry (the notes on
// their sounds, at their volume and pan, nothing else). Mastering is never
// baked in: it stays last on the master bus, where the new track plays too.

import type { AudioClip, AudioTrack, SectionId, Style } from '../model';
import { PART_NAMES } from '../model';
import { sectionName } from '../ui/sectionNames';
import { change } from '../store/state';
import { audioStore, newAudioId } from '../store/audioStore';
import { keepLoaded } from '../play/audioBuffers';
import { encodeWav } from '../formats/wav';
import type { Clip } from '../audio/sampling/clip';
import { MAX_CLIP_FRAMES } from '../audio/sampling/clip';
import { audioTracksOf, barSeconds, makeAudioTrack, makeClip, MAX_AUDIO_TRACKS, songTime } from './audioTracks';
import { partStarts, songOf } from './song';
import { DRAW_LEAD, drawScope, soundJob } from './files';

export type ResampleWhat = { kind: 'mix' } | { kind: 'part'; track: string };
export type ResampleRange = { kind: 'song' } | { kind: 'section'; section: SectionId };
export type ResampleFx = 'baked' | 'dry';

export interface ResampleRequest {
  what: ResampleWhat;
  range: ResampleRange;
  fx: ResampleFx;
}

/** Below this a sample counts as silence at the end (about −80 dBFS). */
const SILENT = 1e-4;

/** The style drawn for a request: the chosen part alone (or every part heard), with or without its effects. */
export function resampleStyle(style: Style, req: Pick<ResampleRequest, 'what' | 'fx'>): Style {
  let tracks = style.tracks;
  let audioTracks = style.audioTracks;
  if (req.what.kind === 'part') {
    const id = req.what.track;
    tracks = tracks.map((t) => ({ ...t, mute: t.id !== id, solo: false }));
    // Only the part: the song's audio tracks stay out.
    audioTracks = undefined;
  }
  if (req.fx === 'baked') return { ...style, tracks, audioTracks };
  // Dry: no inserts, no sends, no automation, no master section.
  const { mixer: _mixer, audioTracks: _a, ...rest } = style;
  const sections = Object.fromEntries(
    Object.entries(style.sections).map(([id, sec]) => [id, sec ? { ...sec, automation: undefined } : sec]),
  ) as Style['sections'];
  return { ...rest, ...(audioTracks ? { audioTracks } : {}), sections, tracks: tracks.map((t) => ({ ...t, fx: undefined, reverb: 0 })) };
}

/** The new sound's name: "Bass, Main A" or "Mix, song". */
export function resampleName(style: Style, req: Pick<ResampleRequest, 'what' | 'range'>): string {
  const t = req.what.kind === 'part' ? style.tracks.find((x) => x.id === (req.what as { track: string }).track) : undefined;
  const who = req.what.kind === 'mix' ? 'Mix' : t ? t.name || PART_NAMES[t.part] : 'Part';
  const where = req.range.kind === 'song' ? 'song' : sectionName(req.range.section);
  return `${who}, ${where}`;
}

/** The song bar a section first plays at (0 when the song doesn't use it). */
export function sectionBar(style: Style, section: SectionId): number {
  const song = songOf(style);
  const i = song.findIndex((p) => p.section === section);
  return i < 0 ? 0 : partStarts(song)[i]!;
}

/** `buf` from its first beat (the drawn lead taken off) to the end of its sound (the silence after it cut, a little kept). */
export function trimDrawn(channels: readonly Float32Array[], rate: number): Float32Array[] {
  const from = Math.round(DRAW_LEAD * rate);
  let end = from;
  for (const ch of channels)
    for (let i = ch.length - 1; i > end; i--)
      if (Math.abs(ch[i]!) > SILENT) {
        end = i;
        break;
      }
  const to = Math.min(channels[0]!.length, end + Math.round(0.05 * rate));
  return channels.map((c) => c.slice(from, Math.max(from + 1, to)));
}

/** The request drawn to sound (shown as a sound job with progress and Cancel). Null: silent, nothing to keep. */
export async function renderResample(style: Style, req: ResampleRequest): Promise<Resampled | null> {
  const drawn = resampleStyle(style, req);
  const scope = req.range.kind === 'song' ? ({ kind: 'song' } as const) : ({ kind: 'sections', sections: [req.range.section] } as const);
  // Without the master limiter: the new track is heard at exactly the level of what it came from.
  const buf = await soundJob('Resample', 'Resampling', {}, (report, signal) => drawScope(drawn, scope, report, signal, false));
  const channels = trimDrawn([buf.getChannelData(0), buf.getChannelData(1)], buf.sampleRate);
  let peak = 0;
  for (const c of channels) for (const v of c) peak = Math.max(peak, Math.abs(v));
  if (peak <= SILENT) return null;
  // Over full scale: kept a little under it, the clip's gain making up the difference.
  let gain = 0;
  if (peak > HEADROOM) {
    const g = HEADROOM / peak;
    for (const c of channels) for (let i = 0; i < c.length; i++) c[i]! *= g;
    gain = Math.min(12, -20 * Math.log10(g));
  }
  return { channels, rate: buf.sampleRate, name: resampleName(style, req), gain };
}

/** Resampled sound: its channels, rate, name, and the gain (dB) its clip plays at to sound as it did. */
export interface Resampled {
  channels: Float32Array[];
  rate: number;
  name: string;
  gain: number;
}

/** The highest sample kept in the file (−0.3 dBFS). */
const HEADROOM = 10 ** (-0.3 / 20);

/**
 * Put resampled sound on a new audio track at `bar`, kept on this device.
 * `mute`: the parts it came from (or, for the whole mix, every part and the
 * other audio tracks) muted in the same step, so it isn't heard twice.
 * Returns the new track's id.
 */
export async function addResampledTrack(style: Style, sound: Resampled, bar: number, mute: ResampleWhat | null): Promise<string> {
  if (audioTracksOf(style).length >= MAX_AUDIO_TRACKS) throw new Error(`A song has up to ${MAX_AUDIO_TRACKS} audio tracks.`);
  const bytes = encodeWav(sound.channels, sound.rate, 24);
  const id = newAudioId();
  await audioStore().put({ id, name: `${sound.name}.wav`, type: 'audio/wav', bytes, created: Date.now() });
  const buffer = new AudioBuffer({ numberOfChannels: sound.channels.length, length: sound.channels[0]!.length, sampleRate: sound.rate });
  sound.channels.forEach((c, i) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  keepLoaded(id, buffer);
  const time = songTime(style, songOf(style));
  const track: AudioTrack = makeAudioTrack(audioTracksOf(style), sound.name);
  const clip: AudioClip = { ...makeClip(time, id, sound.name, buffer.duration, barSeconds(time, bar)), gain: Math.round(sound.gain * 100) / 100 };
  change((s) => {
    const tracks =
      mute?.kind === 'mix'
        ? s.tracks.map((t) => ({ ...t, mute: true, solo: false }))
        : mute?.kind === 'part'
          ? s.tracks.map((t) => (t.id === (mute as { track: string }).track ? { ...t, mute: true, solo: false } : t))
          : s.tracks;
    const others = audioTracksOf(s).map((t) => (mute?.kind === 'mix' ? { ...t, mute: true, solo: false } : t));
    // At unity on its fader: heard as loud as what it came from.
    return { ...s, tracks, audioTracks: [...others, { ...track, volume: 1, clips: [clip] }] };
  });
  return track.id;
}

/** Resampled sound as a recording for the Sampler (cut at its longest). */
export function samplerClip(sound: { channels: Float32Array[]; rate: number }): Clip {
  const n = Math.min(sound.channels[0]!.length, MAX_CLIP_FRAMES);
  return { rate: sound.rate, channels: sound.channels.map((c) => c.slice(0, n)) };
}
