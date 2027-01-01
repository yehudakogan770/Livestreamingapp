// The Worker that reads a song (songAnalysis.ts), so the page stays smooth
// while it works. Messages: { samples } in; { progress, step } while it
// works, then { result } or { error }. `drumsWav` and `bassWav` (optional):
// the song's drums and bass alone (the stem splitter's WAV files), to read
// the drum groove, the bass line and the chords from.

import { analyzeSong } from './songAnalysis';
import { stemMono } from './decode';

self.onmessage = async (e: MessageEvent<{ samples: Float32Array; drumsWav?: Uint8Array; bassWav?: Uint8Array }>) => {
  try {
    const { samples, drumsWav, bassWav } = e.data;
    const stems = drumsWav && bassWav ? { drums: stemMono(drumsWav, samples.length), bass: stemMono(bassWav, samples.length) } : {};
    const result = await analyzeSong(samples, (progress, step) => self.postMessage({ progress, step }), stems);
    self.postMessage({ result });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
