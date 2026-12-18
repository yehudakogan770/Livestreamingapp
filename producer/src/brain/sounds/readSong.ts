// Reading a song file from start to end: decode on the page, split off the
// drums (the stem splitter, brain/stems), analyze in a Worker (on the page
// when Workers aren't there), reporting progress.

import { decodeSong } from './decode';
import { resample } from './fft';
import { analyzeSong, ANALYSIS_RATE, type Progress, type SongAnalysis, type SongStems } from './songAnalysis';
import { decodeWav } from '../../formats/wav';
import { splitSongFile } from '../stems/stems';
import { MAX_STEM_SECONDS } from '../stems/splitStems';

/**
 * The song's drums alone, mono at ANALYSIS_RATE (the drum groove reads
 * cleaner from them: measured in docs/PRODUCER.md). Null when they could not
 * be split; the song is then read as it is.
 */
async function drumsOf(file: Blob, frames: number, progress: Progress): Promise<Float32Array | null> {
  if (frames > MAX_STEM_SECONDS * ANALYSIS_RATE) return null;
  try {
    const [d] = await splitSongFile(file, progress, [{ name: 'Drums', parts: ['drums'] }]).done;
    if (!d) return null;
    const { sampleRate, channels } = decodeWav(d.wav);
    const n = channels[0]!.length;
    const mono = new Float32Array(n);
    for (const c of channels) for (let i = 0; i < n; i++) mono[i]! += c[i]! / channels.length;
    const out = resample(mono, sampleRate, ANALYSIS_RATE);
    // The same length as the song as read (the stems end where it does).
    const fit = new Float32Array(frames);
    fit.set(out.subarray(0, frames));
    return fit;
  } catch {
    return null;
  }
}

function inWorker(samples: Float32Array, stems: SongStems, progress: Progress): Promise<SongAnalysis> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./songWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ progress?: number; step?: string; result?: SongAnalysis; error?: string }>) => {
      const d = e.data;
      if (d.result) {
        w.terminate();
        resolve(d.result);
      } else if (d.error !== undefined) {
        w.terminate();
        reject(new Error(d.error));
      } else if (d.progress !== undefined) progress(d.progress, d.step ?? '');
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(e.message || 'The song could not be read.'));
    };
    w.postMessage({ samples, drums: stems.drums }, [samples.buffer, ...(stems.drums ? [stems.drums.buffer] : [])]);
  });
}

/** Everything about `file`. Progress runs 0–1 across decoding and reading. */
export async function readSong(file: Blob, progress: Progress = () => {}): Promise<SongAnalysis> {
  progress(0, 'Opening the file');
  const { samples } = await decodeSong(file);
  const drums = await drumsOf(file, samples.length, (p) => progress(0.05 + p * 0.55, 'Hearing the drums apart'));
  const stems: SongStems = drums ? { drums } : {};
  const scaled: Progress = (p, step) => progress(0.6 + p * 0.4, step);
  if (typeof Worker === 'undefined') return analyzeSong(samples, scaled, stems);
  try {
    return await inWorker(samples.slice(), drums ? { drums: drums.slice() } : {}, scaled);
  } catch (err) {
    // A Worker that could not start (an old browser, a strict setting): read here instead.
    if (err instanceof Error && /could not be read|Failed to construct|worker/i.test(err.message)) return analyzeSong(samples, scaled, stems);
    throw err;
  }
}
