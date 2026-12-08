// Turning the sample formats of audio files into 16-bit samples (the form
// imported sounds are kept in), with a check on every length first.

import { MAX_FRAMES, SoundFileError, type PcmSample } from './types';

export type SampleFormat = 'u8' | 's8' | 's16' | 's24' | 's32' | 'f32' | 'f64';

export function bytesPer(f: SampleFormat): number {
  return f === 'u8' || f === 's8' ? 1 : f === 's16' ? 2 : f === 's24' ? 3 : f === 'f64' ? 8 : 4;
}

/** Round a −1…1 sample to 16 bits. */
function to16(x: number): number {
  if (!Number.isFinite(x)) return 0;
  const v = Math.round(x * 32767);
  return v > 32767 ? 32767 : v < -32768 ? -32768 : v;
}

/**
 * Interleaved samples of `format` (little- or big-endian) from `bytes` as 16-bit
 * PCM. Frames past the end of `bytes` are left out (a cut-off file still plays).
 */
export function toPcm16(bytes: Uint8Array, format: SampleFormat, channels: number, rate: number, littleEndian: boolean): PcmSample {
  if (!Number.isInteger(channels) || channels < 1 || channels > 8) throw new SoundFileError(`${channels} channels is more than a sample can have.`);
  if (!Number.isFinite(rate) || rate < 1000 || rate > 384000) throw new SoundFileError(`A sample rate of ${rate} Hz can't be right.`);
  const per = bytesPer(format);
  const frames = Math.floor(bytes.length / (per * channels));
  if (frames > MAX_FRAMES) throw new SoundFileError('This sample is too long to use as an instrument.');
  const n = frames * channels;
  const out = new Int16Array(n);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = littleEndian;
  switch (format) {
    case 'u8':
      for (let i = 0; i < n; i++) out[i] = ((bytes[i] ?? 128) - 128) << 8;
      break;
    case 's8':
      for (let i = 0; i < n; i++) out[i] = view.getInt8(i) << 8;
      break;
    case 's16':
      for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, le);
      break;
    case 's24':
      for (let i = 0, p = 0; i < n; i++, p += 3) {
        const hi = le ? view.getInt8(p + 2) : view.getInt8(p);
        const mid = bytes[p + 1]!;
        const lo = le ? bytes[p]! : bytes[p + 2]!;
        // The top 16 of 24 bits, rounded.
        const v = (hi << 16) | (mid << 8) | lo;
        out[i] = Math.max(-32768, Math.min(32767, Math.round(v / 256)));
      }
      break;
    case 's32':
      for (let i = 0; i < n; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(view.getInt32(i * 4, le) / 65536)));
      break;
    case 'f32':
      for (let i = 0; i < n; i++) out[i] = to16(view.getFloat32(i * 4, le));
      break;
    case 'f64':
      for (let i = 0; i < n; i++) out[i] = to16(view.getFloat64(i * 8, le));
      break;
  }
  return { kind: 'pcm', rate: Math.round(rate), channels, frames, data: out };
}

/** Float channels of 16-bit PCM (for an AudioBuffer), with `gain` applied and mono spread by `pan`. */
export function pcmChannels(s: PcmSample, from = 0, to = s.frames, gain = 1, pan = 0): Float32Array[] {
  const a = Math.max(0, Math.min(s.frames, Math.floor(from)));
  const b = Math.max(a, Math.min(s.frames, Math.floor(to)));
  const len = Math.max(1, b - a);
  const k = gain / 32768;
  if (s.channels === 1 && pan === 0) {
    const c = new Float32Array(len);
    for (let i = 0; i < b - a; i++) c[i] = s.data[a + i]! * k;
    return [c];
  }
  // Pan law: equal power, both sides at 0.707 in the middle for mono; stereo keeps its sides and only turns one down.
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  const p = Math.max(-1, Math.min(1, pan));
  if (s.channels === 1) {
    const gl = Math.cos(((p + 1) * Math.PI) / 4);
    const gr = Math.sin(((p + 1) * Math.PI) / 4);
    for (let i = 0; i < b - a; i++) {
      const v = s.data[a + i]! * k;
      left[i] = v * gl;
      right[i] = v * gr;
    }
  } else {
    const gl = p > 0 ? 1 - p : 1;
    const gr = p < 0 ? 1 + p : 1;
    const ch = s.channels;
    for (let i = 0; i < b - a; i++) {
      left[i] = s.data[(a + i) * ch]! * k * gl;
      right[i] = s.data[(a + i) * ch + 1]! * k * gr;
    }
  }
  return [left, right];
}

/** Root-mean-square level (0–1) of the first `seconds` of a sample, all channels. */
export function rmsOf(s: PcmSample, seconds = 1): number {
  const n = Math.min(s.data.length, Math.floor(s.rate * seconds) * s.channels);
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = s.data[i]! / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / n);
}
