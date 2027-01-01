// The Worker that reads a clip's audio as notes (read.ts), or its drum hits
// for Replace drums (drumReplace.ts), so the page stays smooth. Message in: a
// NotesJob, or { replace: true, samples, rate }; out: { result } or { error }.

import { readNotes, type NotesJob } from './read';
import { readDrumHits } from './drumReplace';

type Job = NotesJob | { replace: true; samples: Float32Array; rate: number };

self.onmessage = async (e: MessageEvent<Job>) => {
  try {
    const job = e.data;
    self.postMessage({ result: 'replace' in job ? await readDrumHits(job.samples, job.rate) : await readNotes(job) });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
