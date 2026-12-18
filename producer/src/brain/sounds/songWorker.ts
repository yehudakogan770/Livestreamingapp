// The Worker that reads a song (songAnalysis.ts), so the page stays smooth
// while it works. Messages: { samples } in; { progress, step } while it
// works, then { result } or { error }.

import { analyzeSong } from './songAnalysis';

self.onmessage = async (e: MessageEvent<{ samples: Float32Array }>) => {
  try {
    const result = await analyzeSong(e.data.samples, (progress, step) => self.postMessage({ progress, step }));
    self.postMessage({ result });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
