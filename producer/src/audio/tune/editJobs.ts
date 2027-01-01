// Note-by-note pitch editing on a thread of its own (edit.worker.ts): the
// notes read for the editor, and the edited audio made for playback and
// export. The page does it itself where workers can't run (tests), loading
// the reader only then.

import type { PitchEditJob, PitchReading } from './pitchEdit';

export type EditRequest = { kind: 'read'; samples: Float32Array; rate: number } | ({ kind: 'render' } & PitchEditJob);
export type EditMessage = { progress: number } | { audio: Float32Array[] } | { reading: PitchReading } | { error: string };

export interface EditOptions {
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
}

function abortError(): Error {
  const e = new Error('Canceled.');
  e.name = 'AbortError';
  return e;
}

function run<T>(req: EditRequest, local: () => Promise<T>, pick: (m: EditMessage) => T | undefined, opts: EditOptions, failed: string): Promise<T> {
  const { onProgress, signal } = opts;
  if (signal?.aborted) return Promise.reject(abortError());
  const here = async () => {
    await new Promise((r) => setTimeout(r, 0));
    const out = await local();
    if (signal?.aborted) throw abortError();
    return out;
  };
  if (typeof Worker === 'undefined' || import.meta.env?.MODE === 'test') return here();
  let worker: Worker;
  try {
    worker = new Worker(new URL('./edit.worker.ts', import.meta.url), { type: 'module' });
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
    worker.onmessage = (e: MessageEvent<EditMessage>) => {
      const m = e.data;
      if ('progress' in m) return onProgress?.(m.progress);
      end();
      if ('error' in m) return reject(new Error(m.error));
      const v = pick(m);
      if (v === undefined) reject(new Error(failed));
      else resolve(v);
    };
    worker.onerror = (e) => {
      end();
      reject(new Error(e.message || failed));
    };
    // Copies go to the thread: the sound stays usable here.
    if (req.kind === 'read') {
      const samples = req.samples.slice();
      worker.postMessage({ ...req, samples }, [samples.buffer]);
    } else {
      const channels = req.channels.map((c) => c.slice());
      worker.postMessage(
        { ...req, channels },
        channels.map((c) => c.buffer),
      );
    }
  });
}

/** The audio of `job` with its notes moved (pitchEdit.ts), on its own thread. */
export function pitchEditInWorker(job: PitchEditJob, opts: EditOptions = {}): Promise<Float32Array[]> {
  return run(
    { kind: 'render', ...job },
    async () => (await import('./pitchEdit')).pitchEditAudio(job, opts.onProgress),
    (m) => ('audio' in m ? m.audio : undefined),
    opts,
    'The notes could not be moved.',
  );
}

/** The notes and pitch of a line `samples` (one channel at `rate`), on their own thread. */
export function readPitchInWorker(samples: Float32Array, rate: number, opts: EditOptions = {}): Promise<PitchReading> {
  return run(
    { kind: 'read', samples, rate },
    async () => (await import('./pitchEdit')).readPitchNotes(samples, rate),
    (m) => ('reading' in m ? m.reading : undefined),
    opts,
    'The audio could not be read.',
  );
}
