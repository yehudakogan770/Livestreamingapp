// Using an item of the audio library in the app: its audio (rendered the first time, then read
// from the device), heard at the song's tempo and key (stretched on its own thread), put on the
// song's audio tracks as warped clips, or handed to the Sampler.

import { forgetAudio, loadAudio } from '../../play/audioBuffers';
import { stretchInWorker } from '../../audio/stretch/jobs';
import { makeClip, type Clip } from '../../audio/sampling/clip';
import { songOf } from '../../app/song';
import { audioTracksOf, songTime } from '../../app/audioTracks';
import { change, getState } from '../../store/state';
import type { AudioItem } from './audioCatalog';
import { libraryAudioId, renderErrors } from './audioRender';
import { placeItem, stretchJob, type Hearing, type PlaceOptions, type Placed } from './audioPlace';

/** Thrown when an item could not be made (its message says why). */
export class ItemAudioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ItemAudioError';
  }
}

/** The item's audio at its own tempo and key: from the device, or rendered now (a few seconds the first time). */
export async function itemBuffer(item: AudioItem): Promise<AudioBuffer> {
  const id = libraryAudioId(item);
  const a = await loadAudio(id);
  if (a) return a.buffer;
  const why = renderErrors.get(id);
  // Next time it is tried afresh.
  forgetAudio(id);
  throw new ItemAudioError(why ?? 'This one could not be made on this device.');
}

function channelsOf(buf: AudioBuffer): Float32Array[] {
  return Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c));
}

function toBuffer(channels: Float32Array[], rate: number): AudioBuffer {
  const out = new AudioBuffer({ numberOfChannels: 2, length: Math.max(1, channels[0]!.length), sampleRate: rate });
  out.copyToChannel(channels[0]! as Float32Array<ArrayBuffer>, 0);
  out.copyToChannel((channels[1] ?? channels[0]!) as Float32Array<ArrayBuffer>, 1);
  return out;
}

/** Stretched audio kept for the last few items heard (moving between two of them doesn't stretch again). */
const heard = new Map<string, Promise<AudioBuffer>>();
const KEEP = 8;

/** The item's audio at `h` (the song's tempo and key): stretched and shifted, or as it is when nothing changes. */
export function heardBuffer(item: AudioItem, h: Hearing): Promise<AudioBuffer> {
  const key = `${libraryAudioId(item)} ${h.bpm} ${h.pitch}`;
  let p = heard.get(key);
  if (p) {
    heard.delete(key);
    heard.set(key, p);
    return p;
  }
  p = (async () => {
    const buf = await itemBuffer(item);
    const job = stretchJob(item, channelsOf(buf), buf.sampleRate, h);
    if (!job) return buf;
    return toBuffer(await stretchInWorker(job), buf.sampleRate);
  })();
  p.catch(() => heard.delete(key));
  heard.set(key, p);
  while (heard.size > KEEP) heard.delete(heard.keys().next().value!);
  return p;
}

/** The item as the Sampler's recording, at `h`. */
export async function samplerClip(item: AudioItem, h: Hearing): Promise<Clip> {
  const buf = await heardBuffer(item, h);
  return makeClip(
    channelsOf(buf).map((c) => c.slice()),
    buf.sampleRate,
  );
}

/** Put the item on the song's audio tracks (one undo step). Null when it couldn't be (no room for a track, no style). */
export async function addItemToSong(item: AudioItem, opts: PlaceOptions): Promise<Placed | null> {
  const buf = await itemBuffer(item);
  const style = getState().style;
  if (!style) return null;
  const t = songTime(style, songOf(style));
  const placed = placeItem(audioTracksOf(style), t, item, libraryAudioId(item), buf.duration, opts);
  if (!placed) return null;
  change((s) => ({ ...s, audioTracks: placed.tracks }));
  return placed;
}
