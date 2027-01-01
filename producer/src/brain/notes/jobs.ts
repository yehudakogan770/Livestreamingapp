// Audio to notes on a thread of its own (worker.ts); on the page itself
// where Workers can't run (tests). Nothing leaves the device.

import type { NotesFound, NotesJob } from './read';

/** On the page itself (no Worker). */
async function here(job: NotesJob): Promise<NotesFound> {
  const { readNotes } = await import('./read');
  return readNotes(job);
}

/** Thrown when the reading is stopped. */
export class NotesCancelled extends Error {
  constructor() {
    super('Stopped');
  }
}

/** Read `job` (its samples are handed over to the Worker). Aborting `signal` stops it. */
export function readNotesInWorker(job: NotesJob, signal?: AbortSignal): Promise<NotesFound> {
  if (typeof Worker === 'undefined') return here(job);
  return new Promise((resolve, reject) => {
    let w: Worker;
    try {
      w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(here(job));
      return;
    }
    signal?.addEventListener(
      'abort',
      () => {
        w.terminate();
        reject(new NotesCancelled());
      },
      { once: true },
    );
    w.onmessage = (e: MessageEvent<{ result?: NotesFound; error?: string }>) => {
      w.terminate();
      if (e.data.result) resolve(e.data.result);
      else reject(new Error(e.data.error ?? 'The audio could not be read.'));
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(e.message || 'The audio could not be read.'));
    };
    w.postMessage(job, [job.samples.buffer]);
  });
}
