// The pitch editing thread (see editJobs.ts): a line read as notes, or
// audio with its notes moved.

import { pitchEditAudio, readPitchNotes } from './pitchEdit';
import type { EditMessage, EditRequest } from './editJobs';

const post = (m: EditMessage, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = (e: MessageEvent<EditRequest>) => {
  const req = e.data;
  try {
    if (req.kind === 'read') {
      const reading = readPitchNotes(req.samples, req.rate);
      post({ reading }, [reading.curve.buffer]);
      return;
    }
    let last = -1;
    const audio = pitchEditAudio(req, (d) => {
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
    post({ error: err instanceof Error ? err.message : 'The notes could not be moved.' });
  }
};
