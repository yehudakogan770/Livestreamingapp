// MP3 files: a song or a style's sound as an MP3 (192 or 320 kbps), for
// sharing and phones. LAME (the @breezystack/lamejs port, LGPL, pure
// JavaScript: it works offline) does the encoding, on a thread of its own
// (mp3.worker.ts) so the screen stays smooth; the page itself encodes it
// where workers can't run (tests).

import { Mp3Encoder } from '@breezystack/lamejs';

export type Mp3Bitrate = 192 | 320;
export const MP3_BITRATES: readonly Mp3Bitrate[] = [192, 320];

/** Samples an MP3 frame holds (MPEG-1 Layer III). */
export const MP3_FRAME = 1152;
/** Frames encoded between progress reports (about 1.2 s at 48 kHz). */
const STEP = MP3_FRAME * 50;

/** −1 … 1 floats as 16-bit samples, with TPDF dither (LAME reads 16-bit). */
export function toPcm16(f: Float32Array, from: number, to: number, random: () => number = Math.random): Int16Array {
  const out = new Int16Array(Math.max(0, to - from));
  for (let i = 0; i < out.length; i++) {
    const s = f[from + i] ?? 0;
    let v = Math.round((Number.isFinite(s) ? s : 0) * 32767 + random() - random());
    if (v > 32767) v = 32767;
    else if (v < -32768) v = -32768;
    out[i] = v;
  }
  return out;
}

/**
 * Encode one or two channels (−1 … 1) as an MP3 file, in one go. `onProgress`
 * is told how far it is (0–1); returning false from it stops (null is returned).
 */
export function encodeMp3Sync(channels: readonly Float32Array[], sampleRate: number, kbps: Mp3Bitrate, onProgress?: (done: number) => boolean | void): Uint8Array | null {
  if (channels.length < 1 || channels.length > 2) throw new RangeError('An MP3 file holds one or two channels.');
  const stereo = channels.length === 2;
  const enc = new Mp3Encoder(channels.length, sampleRate, kbps);
  const frames = Math.max(...channels.map((c) => c.length));
  const parts: Uint8Array[] = [];
  let size = 0;
  const keep = (b: Uint8Array) => {
    if (b.length) {
      // The encoder reuses its buffer: keep a copy.
      parts.push(b.slice());
      size += b.length;
    }
  };
  for (let i = 0; i < frames; i += STEP) {
    const end = Math.min(frames, i + STEP);
    const left = toPcm16(channels[0]!, i, end);
    const right = stereo ? toPcm16(channels[1]!, i, end) : undefined;
    for (let j = 0; j < left.length; j += MP3_FRAME) {
      keep(right ? enc.encodeBuffer(left.subarray(j, j + MP3_FRAME), right.subarray(j, j + MP3_FRAME)) : enc.encodeBuffer(left.subarray(j, j + MP3_FRAME)));
    }
    if (onProgress?.(end / frames) === false) return null;
  }
  keep(enc.flush());
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** What the page sends the encoding thread, and what it sends back. */
export interface Mp3Job {
  channels: Float32Array[];
  sampleRate: number;
  kbps: Mp3Bitrate;
}
export type Mp3Message = { progress: number } | { done: Uint8Array } | { error: string };

function abortError(): Error {
  const e = new Error('Making the MP3 was canceled.');
  e.name = 'AbortError';
  return e;
}

/**
 * Encode as an MP3 file on a thread of its own (the page encodes it in steps
 * where there are no workers). `signal` cancels: the promise rejects with an
 * AbortError.
 */
export async function encodeMp3(
  channels: readonly Float32Array[],
  sampleRate: number,
  kbps: Mp3Bitrate,
  opts: { onProgress?: (done: number) => void; signal?: AbortSignal } = {},
): Promise<Uint8Array> {
  const { onProgress, signal } = opts;
  if (signal?.aborted) throw abortError();
  if (typeof Worker === 'undefined' || import.meta.env?.MODE === 'test') return encodeHere(channels, sampleRate, kbps, opts);
  let worker: Worker;
  try {
    worker = new Worker(new URL('./mp3.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return encodeHere(channels, sampleRate, kbps, opts);
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const stop = () => {
      worker.terminate();
      reject(abortError());
    };
    signal?.addEventListener('abort', stop, { once: true });
    const end = () => {
      signal?.removeEventListener('abort', stop);
      worker.terminate();
    };
    worker.onmessage = (e: MessageEvent<Mp3Message>) => {
      const m = e.data;
      if ('progress' in m) onProgress?.(m.progress);
      else if ('done' in m) {
        end();
        resolve(m.done);
      } else {
        end();
        reject(new Error(m.error));
      }
    };
    worker.onerror = (e) => {
      end();
      reject(new Error(e.message || 'The MP3 could not be made.'));
    };
    // Copies go to the thread: the rendered sound stays usable here.
    const copies = channels.map((c) => c.slice());
    const job: Mp3Job = { channels: copies, sampleRate, kbps };
    worker.postMessage(job, copies.map((c) => c.buffer));
  });
}

/** Encode on the page (where there are no workers). */
async function encodeHere(
  channels: readonly Float32Array[],
  sampleRate: number,
  kbps: Mp3Bitrate,
  opts: { onProgress?: (done: number) => void; signal?: AbortSignal },
): Promise<Uint8Array> {
  const out = encodeMp3Sync(channels, sampleRate, kbps, (d) => {
    opts.onProgress?.(d);
    return !opts.signal?.aborted;
  });
  if (!out) throw abortError();
  return out;
}

/**
 * The MPEG audio frames at the start of `bytes` (after any ID3 tag), as
 * read from their headers: what a player checks. For tests and checks.
 */
export function mp3Frames(bytes: Uint8Array): { count: number; bitrate: number; sampleRate: number; channels: number } {
  const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const RATES = [44100, 48000, 32000];
  let i = 0;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    i = 10 + ((bytes[6]! << 21) | (bytes[7]! << 14) | (bytes[8]! << 7) | bytes[9]!);
  }
  let count = 0;
  let bitrate = 0;
  let sampleRate = 0;
  let channels = 0;
  while (i + 4 <= bytes.length) {
    const b1 = bytes[i + 1]!;
    const b2 = bytes[i + 2]!;
    // Frame sync, MPEG-1, Layer III.
    if (bytes[i] !== 0xff || (b1 & 0xfe) !== 0xfa) break;
    const br = BITRATES[b2 >> 4] ?? 0;
    const sr = RATES[(b2 >> 2) & 3] ?? 0;
    if (!br || !sr) break;
    const pad = (b2 >> 1) & 1;
    const len = Math.floor((144000 * br) / sr) + pad;
    bitrate = br;
    sampleRate = sr;
    channels = bytes[i + 3]! >> 6 === 3 ? 1 : 2;
    count++;
    i += len;
  }
  return { count, bitrate, sampleRate, channels };
}
