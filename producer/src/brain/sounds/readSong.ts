// Reading a song file from start to end: decode on the page, split off the
// drums and bass (the stem splitter, brain/stems), analyze in a Worker (on the page
// when Workers aren't there), reporting progress. Everything heavy runs in a
// Worker, so the page stays smooth even on a long song.

import { decodeSong, stemMono } from './decode';
import { analyzeSong, ANALYSIS_RATE, type Progress, type SongAnalysis } from './songAnalysis';
import { splitSongFile, SplitCancelled } from '../stems/stems';
import { MAX_STEM_SECONDS } from '../stems/splitStems';

/** Thrown when the reading was stopped (readSong's `signal`). */
export class SongCancelled extends Error {
  constructor() {
    super('Stopped');
  }
}

/** The stem splitter's drums and bass (WAV files), or nothing when they could not be split. */
interface StemWavs {
  drums?: Uint8Array;
  bass?: Uint8Array;
}

/**
 * The song's drums and bass alone (the drum groove and the bass line read
 * cleaner from them: measured in docs/PRODUCER.md). Empty when they could
 * not be split; the song is then read as it is.
 */
async function stemsOf(file: Blob, frames: number, progress: Progress, signal?: AbortSignal): Promise<StemWavs> {
  if (frames > MAX_STEM_SECONDS * ANALYSIS_RATE) return {};
  const job = splitSongFile(file, progress, [
    { name: 'Drums', parts: ['drums'] },
    { name: 'Bass', parts: ['bass'] },
  ]);
  const stop = () => job.cancel();
  signal?.addEventListener('abort', stop);
  try {
    const [d, b] = await job.done;
    return d && b ? { drums: d.wav, bass: b.wav } : {};
  } catch (err) {
    if (err instanceof SplitCancelled || signal?.aborted) throw new SongCancelled();
    return {};
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

function inWorker(samples: Float32Array, stems: StemWavs, progress: Progress, signal?: AbortSignal): Promise<SongAnalysis> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./songWorker.ts', import.meta.url), { type: 'module' });
    signal?.addEventListener(
      'abort',
      () => {
        w.terminate();
        reject(new SongCancelled());
      },
      { once: true },
    );
    w.onmessage = (e: MessageEvent<{ progress?: number; step?: string; result?: SongAnalysis; error?: string }>) => {
      const d = e.data;
      if (d.result) {
        w.terminate();
        resolve(d.result);
      } else if (d.error !== undefined) {
        w.terminate();
        reject(new Error(d.error));
      } else if (d.progress !== undefined) progress(d.progress, d.step ?? '');
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(e.message || 'The song could not be read.'));
    };
    const moved = [samples.buffer, ...[stems.drums, stems.bass].filter((x) => x).map((x) => x!.buffer)];
    w.postMessage({ samples, drumsWav: stems.drums, bassWav: stems.bass }, moved);
  });
}

/**
 * Everything about `file`. Progress runs 0–1 across decoding and reading.
 * Aborting `signal` stops the reading (SongCancelled).
 */
export async function readSong(file: Blob, progress: Progress = () => {}, signal?: AbortSignal): Promise<SongAnalysis> {
  const check = () => {
    if (signal?.aborted) throw new SongCancelled();
  };
  progress(0, 'Opening the file');
  const { samples } = await decodeSong(file);
  check();
  const stems = await stemsOf(file, samples.length, (p) => progress(0.05 + p * 0.55, 'Hearing the drums and bass apart'), signal);
  check();
  const scaled: Progress = (p, step) => progress(0.6 + p * 0.4, step);
  const here = () => {
    const n = samples.length;
    return analyzeSong(samples, scaled, stems.drums && stems.bass ? { drums: stemMono(stems.drums, n), bass: stemMono(stems.bass, n) } : {});
  };
  if (typeof Worker === 'undefined') return here();
  try {
    return await inWorker(samples.slice(), { drums: stems.drums?.slice(), bass: stems.bass?.slice() }, scaled, signal);
  } catch (err) {
    if (err instanceof SongCancelled) throw err;
    // A Worker that could not start (an old browser, a strict setting): read here instead.
    if (err instanceof Error && /could not be read|Failed to construct|worker/i.test(err.message)) return here();
    throw err;
  }
}
