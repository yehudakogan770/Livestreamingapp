// The Worker that reads a song (songAnalysis.ts), so the page stays smooth
// while it works. Messages: { samples } in; { progress, step } while it
// works, then { result } or { error }. `drums` and `bass` (optional): the
// song's drums and bass alone, to read the drum groove and the bass line from.

import { analyzeSong } from './songAnalysis';

self.onmessage = async (e: MessageEvent<{ samples: Float32Array; drums?: Float32Array; bass?: Float32Array }>) => {
  try {
    const stems = { drums: e.data.drums, bass: e.data.bass };
    const result = await analyzeSong(e.data.samples, (progress, step) => self.postMessage({ progress, step }), stems);
    self.postMessage({ result });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
