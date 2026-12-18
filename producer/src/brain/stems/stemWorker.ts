// The Worker that splits a song into stems (splitStems.ts), so the page
// stays smooth while it works. Messages: { model, left, right, groups } in;
// { progress, step } while it works, then { stems } or { error }. To stop
// it, the page ends the Worker.

import { loadStemModel } from './stemModel';
import { splitStems, stereoWav, STEM_RATE, type StemGroup } from './splitStems';

self.onmessage = async (e: MessageEvent<{ model: ArrayBuffer; left: Float32Array; right: Float32Array; groups: StemGroup[] }>) => {
  try {
    const m = loadStemModel(new Uint8Array(e.data.model));
    const stems = await splitStems(m, e.data.left, e.data.right, e.data.groups, (progress, step) => self.postMessage({ progress, step }));
    const out = stems.map((s) => ({ name: s.name, wav: stereoWav(s.pcm, STEM_RATE) }));
    (self as unknown as Worker).postMessage(
      { stems: out },
      out.map((s) => s.wav.buffer as ArrayBuffer),
    );
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
