// Pitch correction on a thread of its own (tune.worker.ts), so the screen
// and the music stay smooth while a long vocal is tuned; the page does it
// itself where workers can't run (tests).

import { tuneAudio, type TuneJob } from './tune';

export type TuneMessage = { progress: number } | { audio: Float32Array[] } | { error: string };

export interface TuneOptions {
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

function abortError(): Error {
  const e = new Error('Canceled.');
  e.name = 'AbortError';
  return e;
}

/** The audio of `job` pitch-corrected (tune.ts), on its own thread. */
export function tuneInWorker(job: TuneJob, opts: TuneOptions = {}): Promise<Float32Array[]> {
  const { onProgress, signal } = opts;
  if (signal?.aborted) return Promise.reject(abortError());
  const local = async () => {
    // A moment first, so the page can show that it started.
    await new Promise((r) => setTimeout(r, 0));
    const out = tuneAudio(job, onProgress);
    if (signal?.aborted) throw abortError();
    return out;
  };
  if (typeof Worker === 'undefined' || import.meta.env?.MODE === 'test') return local();
  let worker: Worker;
  try {
    worker = new Worker(new URL('./tune.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return local();
  }
  return new Promise<Float32Array[]>((resolve, reject) => {
    const stop = () => {
      worker.terminate();
      reject(abortError());
    };
    signal?.addEventListener('abort', stop, { once: true });
    const end = () => {
      signal?.removeEventListener('abort', stop);
      worker.terminate();
    };
    worker.onmessage = (e: MessageEvent<TuneMessage>) => {
      const m = e.data;
      if ('progress' in m) return onProgress?.(m.progress);
      end();
      if ('error' in m) reject(new Error(m.error));
      else resolve(m.audio);
    };
    worker.onerror = (e) => {
      end();
      reject(new Error(e.message || 'The audio could not be tuned.'));
    };
    // Copies go to the thread: the sound stays usable here.
    const channels = job.channels.map((c) => c.slice());
    worker.postMessage(
      { ...job, channels },
      channels.map((c) => c.buffer),
    );
  });
}
