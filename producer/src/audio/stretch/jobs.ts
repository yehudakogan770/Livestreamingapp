// Stretching and tempo reading on a thread of their own (stretch.worker.ts),
// so the screen and the music stay smooth while a long clip is warped; the
// page does it itself where workers can't run (tests).

import { stretchAudio, type StretchJob } from './stretch';
import { readClipTempo, type ClipTempo } from './tempo';

export type StretchTask = { kind: 'stretch'; job: StretchJob } | { kind: 'tempo'; mono: Float32Array; rate: number };

export type StretchMessage = { progress: number } | { audio: Float32Array[] } | { tempo: ClipTempo | null } | { error: string };

function abortError(): Error {
  const e = new Error('Canceled.');
  e.name = 'AbortError';
  return e;
}

export interface StretchOptions {
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

/** Run a task here (no worker). */
async function here(task: StretchTask, onProgress?: (d: number) => void): Promise<StretchMessage> {
  // A moment first, so the page can show that it started.
  await new Promise((r) => setTimeout(r, 0));
  if (task.kind === 'tempo') return { tempo: await readClipTempo(task.mono, task.rate) };
  return { audio: stretchAudio(task.job, onProgress) };
}

function run<T>(task: StretchTask, pick: (m: StretchMessage) => T | undefined, opts: StretchOptions): Promise<T> {
  const { onProgress, signal } = opts;
  if (signal?.aborted) return Promise.reject(abortError());
  const local = () =>
    here(task, onProgress).then((m) => {
      if (signal?.aborted) throw abortError();
      return pick(m)!;
    });
  if (typeof Worker === 'undefined' || import.meta.env?.MODE === 'test') return local();
  let worker: Worker;
  try {
    worker = new Worker(new URL('./stretch.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return local();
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
    worker.onmessage = (e: MessageEvent<StretchMessage>) => {
      const m = e.data;
      if ('progress' in m) return onProgress?.(m.progress);
      end();
      if ('error' in m) reject(new Error(m.error));
      else resolve(pick(m)!);
    };
    worker.onerror = (e) => {
      end();
      reject(new Error(e.message || 'The audio could not be warped.'));
    };
    // Copies go to the thread: the sound stays usable here.
    if (task.kind === 'stretch') {
      const channels = task.job.channels.map((c) => c.slice());
      worker.postMessage(
        { kind: 'stretch', job: { ...task.job, channels } },
        channels.map((c) => c.buffer),
      );
    } else {
      const mono = task.mono.slice();
      worker.postMessage({ kind: 'tempo', mono, rate: task.rate }, [mono.buffer]);
    }
  });
}

/** The audio stretched and shifted (stretch.ts), on its own thread. */
export function stretchInWorker(job: StretchJob, opts: StretchOptions = {}): Promise<Float32Array[]> {
  return run({ kind: 'stretch', job }, (m) => ('audio' in m ? m.audio : undefined), opts);
}

/** A clip's tempo and beats (tempo.ts), on its own thread. */
export function readTempoInWorker(mono: Float32Array, rate: number, opts: StretchOptions = {}): Promise<ClipTempo | null> {
  return run({ kind: 'tempo', mono, rate }, (m) => ('tempo' in m ? m.tempo : undefined), opts);
}
