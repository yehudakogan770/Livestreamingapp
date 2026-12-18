// The stretching thread (see jobs.ts): audio and a timeline in, the
// stretched audio out; or a clip in, its tempo and beats out.

import { stretchAudio } from './stretch';
import { readClipTempo } from './tempo';
import type { StretchMessage, StretchTask } from './jobs';

const post = (m: StretchMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<StretchTask>) => {
  const task = e.data;
  try {
    if (task.kind === 'tempo') {
      post({ tempo: await readClipTempo(task.mono, task.rate) });
      return;
    }
    let last = -1;
    const audio = stretchAudio(task.job, (d) => {
      const pct = Math.floor(d * 50);
      if (pct !== last) {
        last = pct;
        post({ progress: d });
      }
    });
    post(
      { audio },
      audio.map((c) => c.buffer),
    );
  } catch (err) {
    post({ error: err instanceof Error ? err.message : 'The audio could not be warped.' });
  }
};
