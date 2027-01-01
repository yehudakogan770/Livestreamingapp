// The vocoder's routes in a style, as plain data: which sources a part's
// vocoder can listen to (the other parts, the audio tracks, the live mic),
// their names, and which parts and audio tracks are heard only through a
// vocoder (their own sound left out of the mix, "Modulator heard" off).
// The engine, the song's audio playback and the exports all ask here.

import type { Style, Track } from '../model';
import { audioFeedsOnly, audioTracksOf } from './audioTracks';

export interface VocoderSourceOption {
  value: string;
  label: string;
  kind: 'part' | 'audio' | 'mic';
}

/** What `track`'s vocoder can listen to: the other parts, the audio tracks, the mic. */
export function vocoderSourceOptions(style: Pick<Style, 'tracks' | 'audioTracks'>, track: Pick<Track, 'id'>): VocoderSourceOption[] {
  return [
    ...audioTracksOf(style).map((a) => ({ value: `audio:${a.id}`, label: `Audio: ${a.name}`, kind: 'audio' as const })),
    { value: 'mic', label: 'Live mic', kind: 'mic' as const },
    ...style.tracks.filter((t) => t.id !== track.id).map((t) => ({ value: `part:${t.id}`, label: `Part: ${t.name}`, kind: 'part' as const })),
  ];
}

/** A source's name ("Audio: Lead vocal", "Live mic"), or null when it names nothing in the style. */
export function vocoderSourceName(style: Pick<Style, 'tracks' | 'audioTracks'>, source: string): string | null {
  if (source === 'mic') return 'Live mic';
  if (source.startsWith('audio:')) {
    const a = audioTracksOf(style).find((x) => x.id === source.slice(6));
    return a ? `Audio: ${a.name}` : null;
  }
  if (source.startsWith('part:')) {
    const t = style.tracks.find((x) => x.id === source.slice(5));
    return t ? `Part: ${t.name}` : null;
  }
  return null;
}

/** The sources of the vocoders that are on, with whether each leaves its modulator's own sound out. */
function routes(style: Pick<Style, 'tracks'>): { source: string; hide: boolean }[] {
  return style.tracks.flatMap((t) => (t.fx?.vocoder?.on && t.fx.vocoder.source ? [{ source: t.fx.vocoder.source, hide: !t.fx.vocoder.heard }] : []));
}

/** Audio tracks heard only through a vocoder (left out of the mix, still feeding it), and those playing only into a soloed part's vocoder. */
export function vocoderHiddenAudio(style: Pick<Style, 'tracks' | 'audioTracks'>): Set<string> {
  const out = new Set(routes(style).flatMap((r) => (r.hide && r.source.startsWith('audio:') ? [r.source.slice(6)] : [])));
  for (const a of audioTracksOf(style)) if (audioFeedsOnly(style, a)) out.add(a.id);
  return out;
}

/** Audio tracks some vocoder listens to. */
export function vocoderAudioSources(style: Pick<Style, 'tracks'>): Set<string> {
  return new Set(routes(style).flatMap((r) => (r.source.startsWith('audio:') ? [r.source.slice(6)] : [])));
}

/** True when a vocoder listens to the live mic. */
export function vocoderUsesMic(style: Pick<Style, 'tracks'>): boolean {
  return routes(style).some((r) => r.source === 'mic');
}

/**
 * Parts a soloed part's vocoder listens to: with parts soloed they still
 * play, into the vocoder only (their own fader stays closed), or the soloed
 * vocoder would have no voice.
 */
export function soloFeeds(style: Pick<Style, 'tracks'>): Set<string> {
  return new Set(
    style.tracks.flatMap((t) => (t.solo && !t.mute && t.fx?.vocoder?.on && t.fx.vocoder.source.startsWith('part:') ? [t.fx.vocoder.source.slice(5)] : [])),
  );
}
