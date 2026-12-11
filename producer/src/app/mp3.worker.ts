// The MP3 encoder's own thread (see mp3.ts): the rendered sound comes in,
// the MP3 file goes back, with progress on the way.

import { encodeMp3Sync, type Mp3Job, type Mp3Message } from './mp3';

const post = (m: Mp3Message, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (e: MessageEvent<Mp3Job>) => {
  try {
    const { channels, sampleRate, kbps } = e.data;
    let last = -1;
    const out = encodeMp3Sync(channels, sampleRate, kbps, (d) => {
      // A report a percent at most.
      const pct = Math.floor(d * 100);
      if (pct !== last) {
        last = pct;
        post({ progress: d });
      }
    })!;
    post({ done: out }, [out.buffer]);
  } catch (err) {
    post({ error: err instanceof Error ? err.message : 'The MP3 could not be made.' });
  }
};
