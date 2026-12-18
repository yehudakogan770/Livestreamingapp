// Mastering and measuring whole files on a thread of their own
// (mastering.worker.ts), so the screen stays smooth while a song is heard
// out; the page does it itself where workers can't run (tests).

import type { MasteringFx } from '../../model';
import { analyzeFile, fitFile, type FileAnalysis, type FitResult } from './mastering';

export type MasterJob =
  | { kind: 'fit'; channels: Float32Array[]; rate: number; mastering: MasteringFx; start?: { drive: number } }
  | { kind: 'analyze'; channels: Float32Array[]; rate: number };

export type MasterMessage = { progress: number } | { fit: FitResult } | { analysis: FileAnalysis } | { error: string; name?: string };

function abortError(): Error {
  const e = new Error('Canceled.');
  e.name = 'AbortError';
  return e;
}

interface JobOptions {
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

function run<T>(job: MasterJob, pick: (m: MasterMessage) => T | undefined, opts: JobOptions): Promise<T> {
  const { onProgress, signal } = opts;
  if (signal?.aborted) return Promise.reject(abortError());
  const here = (): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      // A moment first, so the page can show that it started.
      setTimeout(() => {
        if (signal?.aborted) return reject(abortError());
        try {
          const m: MasterMessage =
            job.kind === 'fit'
              ? { fit: fitFile(job.channels, job.rate, job.mastering, job.start, onProgress) }
              : { analysis: analyzeFile(job.channels, job.rate) };
          resolve(pick(m)!);
        } catch (e) {
          reject(e);
        }
      }, 0);
    });
  if (typeof Worker === 'undefined' || import.meta.env?.MODE === 'test') return here();
  let worker: Worker;
  try {
    worker = new Worker(new URL('./mastering.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return here();
  }
  return new Promise<T>((resolve, reject) => {
    const stop = () => {
      worker.terminate();
      reject(abortError());
    };
    signal?.addEventListener('abort', stop, { once: true });
    const end = () => {
      signal?.removeEventListener('abort', stop);
      worker.terminate();
    };
    worker.onmessage = (e: MessageEvent<MasterMessage>) => {
      const m = e.data;
      if ('progress' in m) return onProgress?.(m.progress);
      end();
      if ('error' in m) {
        const err = new Error(m.error);
        if (m.name) err.name = m.name;
        reject(err);
      } else resolve(pick(m)!);
    };
    worker.onerror = (e) => {
      end();
      reject(new Error(e.message || 'The mix could not be measured.'));
    };
    // Copies go to the thread: the sound stays usable here.
    const copy = { ...job, channels: job.channels.map((c) => c.slice()) };
    worker.postMessage(
      copy,
      copy.channels.map((c) => c.buffer),
    );
  });
}

/** Master a file to its target (mastering.ts fitFile), on its own thread. */
export function fitInWorker(
  channels: readonly Float32Array[],
  rate: number,
  mastering: MasteringFx,
  start?: { drive: number },
  opts: JobOptions = {},
): Promise<FitResult> {
  return run({ kind: 'fit', channels: [...channels], rate, mastering, ...(start ? { start } : {}) }, (m) => ('fit' in m ? m.fit : undefined), opts);
}

/** A file's loudness and tonal balance, on its own thread. */
export function analyzeInWorker(channels: readonly Float32Array[], rate: number, opts: JobOptions = {}): Promise<FileAnalysis> {
  return run({ kind: 'analyze', channels: [...channels], rate }, (m) => ('analysis' in m ? m.analysis : undefined), opts);
}
