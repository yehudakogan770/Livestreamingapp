// Opening a song for reading: any file the browser can decode (WAV, MP3, OGG,
// FLAC, M4A/AAC…), mixed to one channel at the analysis rate. All on the
// device: the file is read from the disk and never sent anywhere.

import { ANALYSIS_RATE } from './songAnalysis';
import { resample } from './fft';
import { decodeWav } from '../../formats/wav';

/** File types offered in the open dialog (the browser decides in the end). */
export const SONG_ACCEPT = 'audio/*,.wav,.mp3,.ogg,.oga,.opus,.flac,.m4a,.aac,.mp4,.webm,.aif,.aiff';

/** Longest song read (longer ones are read from the start up to this). */
export const MAX_SONG_SECONDS = 12 * 60;

export class SongDecodeError extends Error {}

/** The song as one channel at ANALYSIS_RATE. */
export async function decodeSong(file: Blob): Promise<{ samples: Float32Array; seconds: number }> {
  const bytes = await file.arrayBuffer();
  const Ctx = globalThis.OfflineAudioContext;
  if (!Ctx) throw new SongDecodeError('This browser cannot read audio files.');
  // decodeAudioData needs a context; a tiny offline one at the analysis rate
  // decodes straight to that rate (the browser resamples well).
  let buffer: AudioBuffer;
  try {
    buffer = await new Ctx(1, 1, ANALYSIS_RATE).decodeAudioData(bytes);
  } catch {
    throw new SongDecodeError("This file isn't an audio file this browser can read. Try WAV or MP3.");
  }
  const frames = Math.min(buffer.length, Math.round(MAX_SONG_SECONDS * buffer.sampleRate));
  let mono = new Float32Array(frames);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < frames; i++) mono[i]! += data[i]! / buffer.numberOfChannels;
  }
  if (buffer.sampleRate !== ANALYSIS_RATE) {
    // Some browsers decode at the file's own rate: render it down.
    const off = new Ctx(1, Math.ceil((frames / buffer.sampleRate) * ANALYSIS_RATE), ANALYSIS_RATE);
    const src = off.createBufferSource();
    const b = off.createBuffer(1, frames, buffer.sampleRate);
    b.copyToChannel(mono, 0);
    src.buffer = b;
    src.connect(off.destination);
    src.start();
    mono = (await off.startRendering()).getChannelData(0).slice();
  }
  if (mono.length < ANALYSIS_RATE * 4) throw new SongDecodeError('This file is too short to read a beat from (it needs a few bars).');
  let peak = 0;
  for (let i = 0; i < mono.length; i++) peak = Math.max(peak, Math.abs(mono[i]!));
  if (peak < 1e-3) throw new SongDecodeError('This file is silent, so there is nothing to read. Try another song.');
  return { samples: mono, seconds: mono.length / ANALYSIS_RATE };
}

/**
 * A stem from the splitter (a WAV file) as one channel at ANALYSIS_RATE,
 * `frames` long like the song as read (the stems end where it does).
 */
export function stemMono(wav: Uint8Array, frames: number): Float32Array {
  const { sampleRate, channels } = decodeWav(wav);
  const n = channels[0]!.length;
  const m = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) m[i]! += c[i]! / channels.length;
  const out = resample(m, sampleRate, ANALYSIS_RATE);
  const fit = new Float32Array(frames);
  fit.set(out.subarray(0, frames));
  return fit;
}
