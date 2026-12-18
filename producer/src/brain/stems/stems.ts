// "Split stems": a song file split into drums, bass and the rest, on this
// device. The file is decoded by the browser, split in a Worker with
// Lumora's own model (stemModel.ts) and handed back as WAV files. Nothing is
// uploaded: the model ships with the app.

import url from '../weights/stems.bin?url';
import { SongDecodeError } from '../sounds/decode';
import { loadStemModel } from './stemModel';
import { MAX_STEM_SECONDS, SplitCancelled, splitStems, stereoWav, STEM_RATE, type SplitSignal, type StemGroup, type StemProgress } from './splitStems';

export { SplitCancelled };

/**
 * The stems the app makes. Drums and bass come out clean enough to sample
 * and remix; vocals are not split from the other instruments yet (the model
 * learned voices only from made-up singing), so they stay in "Everything
 * else" with them. See docs/PRODUCER.md for the measured numbers.
 */
export const STEM_GROUPS: StemGroup[] = [
  { name: 'Drums', parts: ['drums'] },
  { name: 'Bass', parts: ['bass'] },
  { name: 'Everything else', parts: ['vocals', 'other'] },
];

export interface StemFile {
  /** "Drums", "Bass", "Everything else". */
  name: string;
  wav: Uint8Array;
}

let modelBytes: Promise<ArrayBuffer> | null = null;

function loadModelBytes(): Promise<ArrayBuffer> {
  modelBytes ??= fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))));
  modelBytes.catch(() => (modelBytes = null));
  return modelBytes;
}

/** The song as left and right at STEM_RATE (a mono file: the same on both). */
export async function decodeStereo(file: Blob): Promise<{ left: Float32Array; right: Float32Array; seconds: number }> {
  const bytes = await file.arrayBuffer();
  const Ctx = globalThis.OfflineAudioContext;
  if (!Ctx) throw new SongDecodeError('This browser cannot read audio files.');
  let buffer: AudioBuffer;
  try {
    buffer = await new Ctx(2, 1, STEM_RATE).decodeAudioData(bytes);
  } catch {
    throw new SongDecodeError("This file isn't an audio file this browser can read. Try WAV or MP3.");
  }
  if (buffer.sampleRate !== STEM_RATE) {
    // Some browsers decode at the file's own rate: render it at STEM_RATE.
    const frames = Math.min(buffer.length, Math.ceil(buffer.sampleRate * (MAX_STEM_SECONDS + 1)));
    const off = new Ctx(2, Math.ceil((frames / buffer.sampleRate) * STEM_RATE), STEM_RATE);
    const src = off.createBufferSource();
    src.buffer = buffer;
    src.connect(off.destination);
    src.start();
    buffer = await off.startRendering();
  }
  const frames = Math.min(buffer.length, MAX_STEM_SECONDS * STEM_RATE);
  const left = buffer.getChannelData(0).slice(0, frames);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1).slice(0, frames) : left.slice();
  if (frames < STEM_RATE) throw new SongDecodeError('This file is too short to split.');
  return { left, right, seconds: frames / STEM_RATE };
}

/** A running split: its result, and how to stop it. */
export interface StemJob {
  done: Promise<StemFile[]>;
  cancel: () => void;
}

/**
 * Split `file` into `groups` (STEM_GROUPS unless said). Progress runs 0–1
 * over decoding and splitting; `cancel()` stops it at once (the result then
 * rejects with SplitCancelled).
 */
export function splitSongFile(file: Blob, progress: StemProgress = () => {}, groups: StemGroup[] = STEM_GROUPS): StemJob {
  const signal: SplitSignal = { cancelled: false };
  let worker: Worker | null = null;
  let stop = () => {};
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(new SplitCancelled());
  });
  stopped.catch(() => {});
  const run = async (): Promise<StemFile[]> => {
    progress(0, 'Opening the file');
    let [{ left, right }, model] = await Promise.all([decodeStereo(file), loadModelBytes()]);
    if (signal.cancelled) throw new SplitCancelled();
    const scaled: StemProgress = (p, step) => progress(0.08 + p * 0.92, step);
    progress(0.08, 'Listening');
    if (typeof Worker !== 'undefined') {
      try {
        return await new Promise<StemFile[]>((resolve, reject) => {
          const w = new Worker(new URL('./stemWorker.ts', import.meta.url), { type: 'module' });
          worker = w;
          w.onmessage = (e: MessageEvent<{ progress?: number; step?: string; stems?: StemFile[]; error?: string }>) => {
            const d = e.data;
            if (d.stems) {
              w.terminate();
              resolve(d.stems);
            } else if (d.error !== undefined) {
              w.terminate();
              reject(new Error(d.error));
            } else if (d.progress !== undefined) scaled(d.progress, d.step ?? '');
          };
          w.onerror = (e) => {
            w.terminate();
            reject(new Error(`worker: ${e.message || 'could not start'}`));
          };
          const copy = model.slice(0);
          w.postMessage({ model: copy, left, right, groups }, [copy, left.buffer, right.buffer]);
        });
      } catch (err) {
        // A Worker that could not start (an old browser, a strict setting): split here instead.
        if (!(err instanceof Error && /^worker:/.test(err.message)) || signal.cancelled) throw err;
        // The song went to the Worker: read it again.
        ({ left, right } = await decodeStereo(file));
      }
    }
    const m = loadStemModel(new Uint8Array(model));
    const stems = await splitStems(m, left, right, groups, scaled, signal);
    return stems.map((s) => ({ name: s.name, wav: stereoWav(s.pcm, STEM_RATE) }));
  };
  return {
    done: Promise.race([run(), stopped]),
    cancel: () => {
      signal.cancelled = true;
      worker?.terminate();
      stop();
    },
  };
}
