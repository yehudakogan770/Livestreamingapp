// The pitch correction thread (see jobs.ts): audio and a key in, the tuned
// audio out.

import { tuneAudio, type TuneJob } from './tune';
import type { TuneMessage } from './jobs';

const post = (m: TuneMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (e: MessageEvent<TuneJob>) => {
  try {
    let last = -1;
    const audio = tuneAudio(e.data, (d) => {
      const pct = Math.floor(d * 20);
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
    post({ error: err instanceof Error ? err.message : 'The audio could not be tuned.' });
  }
};
