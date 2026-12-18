// Rendering the audio library's items on this device, the first time each is used, and keeping
// them: a note recipe is drawn by the same renderer as a song's sound file (app/files.ts, faster
// than real time, with the mixer's effects), an FX recipe by the FX library's own DSP. A loop is
// drawn twice through and the second pass kept, so the reverb and delay of its end ring into its
// start and it loops without a seam; it is then mastered (glue, EQ, limiter) to its loudness. A
// one-shot is trimmed at its tail and set to −1 dBFS.
//
// The result is a 24-bit WAV kept in the audio store (store/audioStore.ts) under an id made from
// the item's (libraryAudioId), like any audio of the audio tracks: a song that uses one plays it
// from there, a project file carries it, and a device that does not have it yet (a song synced
// from another one) renders it again (play/audioBuffers.ts asks registerLibraryAudio's maker).

import { tickSeconds, type MasteringFx, type Style, type Track } from '../../model';
import { blankStyle, renderBuffer } from '../../app/files';
import { encodeWav } from '../../formats/wav';
import { audioStore } from '../../store/audioStore';
import { fitFile } from '../../audio/mastering/mastering';
import { fitInWorker } from '../../audio/mastering/jobs';
import { setSynthTempo, synthTempo } from '../../audio/synth/patch';
import { fxAudio, fxDef } from '../fx/fxSounds';
import { audioItem, itemNotes, itemTicks, layerTrack, type AudioItem } from './audioCatalog';

/** Raised when a recipe changes: items rendered before are rendered again (a new id). */
export const LIBRARY_AUDIO_VERSION = 1;
const PREFIX = 'au-lib-';

/** The audio store id of an item's rendered audio. */
export function libraryAudioId(item: Pick<AudioItem, 'id'>): string {
  return `${PREFIX}${item.id}-v${LIBRARY_AUDIO_VERSION}`;
}

/** The item an audio id was rendered from (undefined for any other audio, or an older version's). */
export function itemOfAudioId(id: string): AudioItem | undefined {
  if (!id.startsWith(PREFIX)) return undefined;
  const m = /^au-lib-(.+)-v(\d+)$/.exec(id);
  if (!m || Number(m[2]) !== LIBRARY_AUDIO_VERSION) return undefined;
  return audioItem(m[1]!);
}

/** Seconds the renderer starts a piece in (app/files.ts LEAD). */
export const RENDER_LEAD = 0.05;

// ---- The style a note recipe is drawn with ---------------------------------------------------------------

const PARTS = ['rhythm1', 'rhythm2', 'bass', 'chord1', 'chord2', 'pad', 'phrase1', 'phrase2'] as const;

/** A style that plays `item`'s layers at its tempo (one track a layer; a ghost layer muted, so it only keys the ducks). */
export function recipeStyle(item: AudioItem): Style {
  const style = blankStyle(item.name);
  style.tempo = item.bpm;
  const layers = item.recipe.kind === 'notes' ? item.recipe.layers : [];
  style.tracks = layers.map(
    (l, i): Track => ({
      id: layerTrack(i),
      part: l.follow === 'fixed' ? (i ? 'rhythm2' : 'rhythm1') : (PARTS[2 + (i % 6)] ?? 'phrase1'),
      name: `Layer ${i + 1}`,
      voice: l.sound,
      follow: l.follow,
      volume: l.volume,
      pan: l.pan ?? 0,
      reverb: l.reverb ?? 0,
      mute: !!l.ghost,
      solo: false,
      ...(l.fx ? { fx: l.fx } : {}),
      ...(l.glide ? { glide: { on: true, time: l.glide } } : {}),
    }),
  );
  style.mixer = { delay: { time: '1/8d', feedback: 0.32, lowCut: 300, highCut: 6500, pingPong: true } };
  return style;
}

// ---- Finishing (plain sample math: the same in the page, its workers and the tests) -----------------------

/** The mastering a loop gets: a clean, glued chain to its loudness, peaks under −1 dBTP. */
export function loopMastering(item: Pick<AudioItem, 'loudness' | 'type'>): MasteringFx {
  const drums = item.type === 'drums' || item.type === 'top';
  return {
    on: true,
    preset: 'custom',
    target: item.loudness,
    ceiling: -1,
    lowCut: item.type === 'bass' || item.type === 'drums' ? 25 : 30,
    lowGain: 0,
    lowFreq: 100,
    midGain: 0,
    midFreq: 1000,
    highGain: drums ? 1 : 0.5,
    highFreq: 10000,
    glue: { on: true, threshold: -14, ratio: drums ? 2.5 : 2, attack: 30, release: 180 },
    width: 1,
    monoBass: true,
    clip: drums,
    release: 100,
  };
}

/** `len` frames of `channels` from frame `from` (silence past the end). */
export function cropFrames(channels: readonly Float32Array[], from: number, len: number): Float32Array[] {
  return channels.map((c) => {
    const out = new Float32Array(Math.max(0, len));
    out.set(c.subarray(Math.max(0, from), Math.min(c.length, from + len)));
    return out;
  });
}

/** A one-shot finished: from `from` on, cut where it has died away (−60 dB), a short fade at its end, its peak at −1 dBFS. */
export function finishShot(channels: readonly Float32Array[], rate: number, from = 0): Float32Array[] {
  const n = channels[0]?.length ?? 0;
  const floor = 0.001;
  let end = from;
  for (let i = n - 1; i >= from; i--)
    if (channels.some((c) => Math.abs(c[i]!) > floor)) {
      end = i + 1;
      break;
    }
  const len = Math.max(1, end - from + Math.round(rate * 0.01));
  const out = cropFrames(channels, from, len);
  let peak = 0;
  for (const c of out) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]!));
  const gain = peak > 0 ? Math.pow(10, -1 / 20) / peak : 1;
  const fade = Math.min(len, Math.round(rate * 0.006));
  for (const c of out)
    for (let i = 0; i < c.length; i++) {
      const f = i >= len - fade ? (len - i) / fade : 1;
      c[i] = c[i]! * gain * f;
    }
  return out;
}

/** The second of two passes (`pass` frames each, after `lead` frames): it carries the first pass's ringing at its start, so it loops without a seam. */
export function secondPass(channels: readonly Float32Array[], lead: number, pass: number): Float32Array[] {
  return cropFrames(channels, lead + pass, pass);
}

// ---- Rendering ------------------------------------------------------------------------------------------

export interface RenderedItem {
  channels: Float32Array[];
  rate: number;
}

/** Master `channels` to the item's loudness (on its own thread where there is one). */
async function master(item: AudioItem, channels: Float32Array[], rate: number, signal?: AbortSignal): Promise<Float32Array[]> {
  try {
    const fit = await fitInWorker(channels, rate, loopMastering(item), undefined, { signal });
    return fit.out;
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    // A worker that could not start: here, on the page.
    return fitFile(channels, rate, loopMastering(item)).out;
  }
}

/** An FX recipe (risers, impacts): the FX library's sound at the item's tempo, finished. */
export function renderFxItem(item: AudioItem): RenderedItem {
  const d = item.recipe.kind === 'fx' ? fxDef(item.recipe.fx) : undefined;
  if (!d) throw new Error(`No FX for ${item.id}`);
  const [l, r] = fxAudio(d, item.bpm);
  const rate = 44100;
  if (item.kind === 'shot') return { channels: finishShot([l, r], rate), rate };
  // A riser: its bars and the ring after them, as one piece (it isn't looped).
  return { channels: fitFile([l, r], rate, loopMastering(item)).out, rate };
}

/** The item rendered (in a browser: note recipes need the sound engine). */
export async function renderItem(item: AudioItem, signal?: AbortSignal): Promise<RenderedItem> {
  if (item.recipe.kind === 'fx') {
    await new Promise((r) => setTimeout(r, 0));
    return renderFxItem(item);
  }
  const style = recipeStyle(item);
  const loop = item.kind === 'loop';
  const pass = itemTicks(item);
  const notes = itemNotes(item, loop ? 2 : 1);
  // The renderer sets the synths' tempo (their delays and LFOs) to the item's: the song's afterwards.
  const tempoBefore = synthTempo();
  let buf: AudioBuffer;
  try {
    buf = await renderBuffer(style, notes, loop ? pass * 2 : pass, { signal });
  } finally {
    setSynthTempo(tempoBefore);
  }
  const rate = buf.sampleRate;
  const channels = [buf.getChannelData(0).slice(), buf.getChannelData(buf.numberOfChannels > 1 ? 1 : 0).slice()];
  const lead = Math.round(RENDER_LEAD * rate);
  if (!loop) return { channels: finishShot(channels, rate, lead), rate };
  const passFrames = Math.round(pass * tickSeconds(item.bpm) * rate);
  const mastered = await master(item, channels, rate, signal);
  return { channels: secondPass(mastered, lead, passFrames), rate };
}

/** The item as a 24-bit WAV file. */
export async function itemWav(item: AudioItem, signal?: AbortSignal): Promise<Uint8Array> {
  const r = await renderItem(item, signal);
  return encodeWav(r.channels, r.rate, 24);
}

/** Why the last render of an audio id failed (shown by the library), by id. */
export const renderErrors = new Map<string, string>();

/**
 * The maker play/audioBuffers.ts asks for audio not on this device: an item of the library is
 * rendered, kept in the audio store and handed back (null for any other id).
 */
export async function makeLibraryAudio(id: string): Promise<Uint8Array | null> {
  const item = itemOfAudioId(id);
  if (!item) return null;
  renderErrors.delete(id);
  try {
    const bytes = await itemWav(item);
    await audioStore().put({ id, name: `${item.name.replace(/[·"]/g, '').replace(/\s+/g, ' ').trim()}.wav`, type: 'audio/wav', bytes, created: Date.now() });
    return bytes;
  } catch (e) {
    renderErrors.set(id, e instanceof Error && e.message ? e.message : 'It could not be made on this device.');
    throw e;
  }
}

/** Ticks to seconds at an item's tempo (exported for the checks). */
export function itemSeconds(item: Pick<AudioItem, 'bpm' | 'bars' | 'kind'>): number {
  return itemTicks(item) * tickSeconds(item.bpm);
}
