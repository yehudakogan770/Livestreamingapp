// Reading AIFF and AIFF-C files as instrument samples (big-endian IFF):
//
//   "COMM"  channels, frames, bits a sample, sample rate (80-bit float);
//           AIFF-C adds the compression type ("NONE", "sowt" = little-endian,
//           "fl32"/"fl64" = float).
//   "SSND"  offset, block size, then the samples.
//   "MARK"  markers: id, position (frame), name (a Pascal string, padded).
//   "INST"  base note, detune (cents), low and high key, low and high
//           velocity, gain (dB), then the sustain loop and the release loop
//           (play mode, start marker, end marker).

import { toPcm16, type SampleFormat } from './pcm';
import { MAX_AUDIO_FILE, SoundFileError } from './types';
import type { WavInfo } from './wavRead';

const id4 = (b: Uint8Array, p: number) => String.fromCharCode(b[p] ?? 0, b[p + 1] ?? 0, b[p + 2] ?? 0, b[p + 3] ?? 0);

export function isAiff(b: Uint8Array): boolean {
  return b.length >= 12 && id4(b, 0) === 'FORM' && (id4(b, 8) === 'AIFF' || id4(b, 8) === 'AIFC');
}

/** An IEEE 754 80-bit extended float (the sample rate). */
export function readExtended(v: DataView, p: number): number {
  const exp = v.getUint16(p) & 0x7fff;
  const sign = v.getUint16(p) & 0x8000 ? -1 : 1;
  const hi = v.getUint32(p + 2);
  const lo = v.getUint32(p + 6);
  if (exp === 0 && hi === 0 && lo === 0) return 0;
  if (exp === 0x7fff) return NaN;
  return sign * (hi * Math.pow(2, exp - 16383 - 31) + lo * Math.pow(2, exp - 16383 - 63));
}

export function readAiff(bytes: Uint8Array): WavInfo {
  if (bytes.length > MAX_AUDIO_FILE) throw new SoundFileError('This sound file is too big to import.');
  if (!isAiff(bytes)) throw new SoundFileError("This isn't an AIFF file.");
  const aifc = id4(bytes, 8) === 'AIFC';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let comm: { channels: number; frames: number; bits: number; rate: number; comp: string } | null = null;
  let ssnd: Uint8Array | null = null;
  const markers = new Map<number, number>();
  let inst: Uint8Array | null = null;
  let pos = 12;
  while (pos + 8 <= bytes.length) {
    const id = id4(bytes, pos);
    const size = view.getUint32(pos + 4);
    const start = pos + 8;
    const body = bytes.subarray(start, Math.min(bytes.length, start + size));
    const v = new DataView(body.buffer, body.byteOffset, body.length);
    if (id === 'COMM' && body.length >= 18) {
      comm = {
        channels: v.getInt16(0),
        frames: v.getUint32(2),
        bits: v.getInt16(6),
        rate: readExtended(v, 8),
        comp: aifc && body.length >= 22 ? id4(body, 18) : 'NONE',
      };
    } else if (id === 'SSND' && body.length >= 8) {
      ssnd = body.subarray(8 + v.getUint32(0));
    } else if (id === 'MARK' && body.length >= 2) {
      const n = v.getUint16(0);
      let p = 2;
      for (let i = 0; i < n && p + 7 <= body.length; i++) {
        markers.set(v.getUint16(p), v.getUint32(p + 2));
        const len = body[p + 6]!;
        // id (2) + position (4) + count byte + name, padded to an even length.
        p += 6 + 1 + len + ((1 + len) & 1);
      }
    } else if (id === 'INST' && body.length >= 20) {
      inst = body;
    }
    pos = start + size + (size & 1);
  }
  if (!comm) throw new SoundFileError('This AIFF file has no format chunk.');
  if (!ssnd) throw new SoundFileError('This AIFF file has no sound in it.');
  let format: SampleFormat;
  let little = false;
  const comp = comm.comp;
  if (comp === 'NONE' || comp === 'twos' || comp === 'sowt' || comp === 'raw ') {
    little = comp === 'sowt';
    const bits = comm.bits;
    if (bits < 1 || bits > 32) throw new SoundFileError(`${bits}-bit AIFF files can't be imported.`);
    format = bits <= 8 ? (comp === 'raw ' ? 'u8' : 's8') : bits <= 16 ? 's16' : bits <= 24 ? 's24' : 's32';
  } else if (comp === 'fl32' || comp === 'FL32') format = 'f32';
  else if (comp === 'fl64' || comp === 'FL64') format = 'f64';
  else throw new SoundFileError('This AIFF file is compressed in a way that can’t be imported. Save it as uncompressed AIFF or WAV.');
  const block = comm.channels * (format === 's8' || format === 'u8' ? 1 : format === 's16' ? 2 : format === 's24' ? 3 : format === 'f64' ? 8 : 4);
  const data = ssnd.subarray(0, Math.min(ssnd.length - (ssnd.length % Math.max(1, block)), comm.frames * block));
  const pcm = toPcm16(data, format, comm.channels, comm.rate, little);
  if (pcm.frames < 1) throw new SoundFileError('This AIFF file has no sound in it.');
  const out: WavInfo = { pcm };
  if (inst) {
    const v = new DataView(inst.buffer, inst.byteOffset, inst.length);
    const base = inst[0]!;
    const lo = inst[2]!;
    const hi = inst[3]!;
    const vlo = inst[4]!;
    const vhi = inst[5]!;
    if (base <= 127) {
      out.root = base - v.getInt8(1) / 100;
      if (lo <= hi && hi <= 127 && vlo <= vhi && vhi <= 127)
        out.inst = { root: base, fineTune: v.getInt8(1), gainDb: v.getInt16(6), lo, hi, vlo: Math.max(1, vlo), vhi: Math.max(1, vhi) };
    }
    // Sustain loop: play mode (0 = none), start and end marker ids.
    const mode = v.getInt16(8);
    const s = markers.get(v.getUint16(10));
    const e = markers.get(v.getUint16(12));
    if (mode !== 0 && s !== undefined && e !== undefined && s < e && e <= pcm.frames && e - s >= 8) out.loop = [s, e];
  }
  return out;
}
