// The mastering thread (see jobs.ts): a whole file in, mastered or measured, back out.

import { analyzeFile, fitFile } from './mastering';
import type { MasterJob, MasterMessage } from './jobs';

const post = (m: MasterMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (e: MessageEvent<MasterJob>) => {
  const job = e.data;
  try {
    if (job.kind === 'analyze') {
      post({ analysis: analyzeFile(job.channels, job.rate) });
      return;
    }
    let last = -1;
    const fit = fitFile(job.channels, job.rate, job.mastering, job.start, (d) => {
      const pct = Math.floor(d * 100);
      if (pct !== last) {
        last = pct;
        post({ progress: d });
      }
    });
    post(
      { fit },
      fit.out.map((c) => c.buffer),
    );
  } catch (err) {
    post({ error: err instanceof Error ? err.message : 'The mix could not be measured.', ...(err instanceof Error ? { name: err.name } : {}) });
  }
};
