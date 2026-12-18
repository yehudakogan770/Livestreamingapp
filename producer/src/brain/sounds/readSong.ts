// Reading a song file from start to end: decode on the page, analyze in a
// Worker (on the page when Workers aren't there), reporting progress.

import { decodeSong } from './decode';
import { analyzeSong, type Progress, type SongAnalysis } from './songAnalysis';

function inWorker(samples: Float32Array, progress: Progress): Promise<SongAnalysis> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./songWorker.ts', import.meta.url), { type: 'module' });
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
    w.postMessage({ samples }, [samples.buffer]);
  });
}

/** Everything about `file`. Progress runs 0–1 across decoding and reading. */
export async function readSong(file: Blob, progress: Progress = () => {}): Promise<SongAnalysis> {
  progress(0, 'Opening the file');
  const { samples } = await decodeSong(file);
  const scaled: Progress = (p, step) => progress(0.1 + p * 0.9, step);
  if (typeof Worker === 'undefined') return analyzeSong(samples, scaled);
  try {
    return await inWorker(samples.slice(), scaled);
  } catch (err) {
    // A Worker that could not start (an old browser, a strict setting): read here instead.
    if (err instanceof Error && /could not be read|Failed to construct|worker/i.test(err.message)) return analyzeSong(samples, scaled);
    throw err;
  }
}
