// Reading WAV files as instrument samples: the samples (8/16/24/32-bit PCM,
// 32/64-bit float, also in WAVE_FORMAT_EXTENSIBLE) and the two chunks that
// samplers, Yamaha Expansion Manager and Lumora's own keyboard packs write:
//
//   "smpl"  manufacturer, product, sample period, MIDI unity note (the root
//           key), pitch fraction, SMPTE format and offset, loop count,
//           sampler data, then 24 bytes a loop: id, type, start, end (the
//           last frame of the loop, so the end is inclusive), fraction, count.
//   "inst"  unshifted note, fine tune (cents), gain (dB), low and high key,
//           low and high velocity: 7 bytes (padded to 8).

import { toPcm16, type SampleFormat } from './pcm';
import { MAX_AUDIO_FILE, SoundFileError, type PcmSample } from './types';

export interface WavInfo {
  pcm: PcmSample;
  /** From "smpl": the root key, with the pitch fraction (60.5 = a quarter tone above 60). */
  root?: number;
  /** From "smpl": the first forward loop, frames (end exclusive). */
  loop?: [number, number];
  /** From "inst". */
  inst?: { root: number; fineTune: number; gainDb: number; lo: number; hi: number; vlo: number; vhi: number };
}

const id4 = (b: Uint8Array, p: number) => String.fromCharCode(b[p] ?? 0, b[p + 1] ?? 0, b[p + 2] ?? 0, b[p + 3] ?? 0);

export function isWav(b: Uint8Array): boolean {
  return b.length >= 12 && (id4(b, 0) === 'RIFF' || id4(b, 0) === 'RF64') && id4(b, 8) === 'WAVE';
}

export function readWav(bytes: Uint8Array): WavInfo {
  if (bytes.length > MAX_AUDIO_FILE) throw new SoundFileError('This sound file is too big to import.');
  if (!isWav(bytes)) throw new SoundFileError("This isn't a WAV file.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fmt: { format: SampleFormat; channels: number; rate: number; block: number } | null = null;
  let data: Uint8Array | null = null;
  let smpl: Uint8Array | null = null;
  let inst: Uint8Array | null = null;
  let pos = 12;
  // RF64 keeps the real data size in "ds64"; read it when present.
  let ds64Data: number | null = null;
  while (pos + 8 <= bytes.length) {
    const id = id4(bytes, pos);
    let size = view.getUint32(pos + 4, true);
    const start = pos + 8;
    if (id === 'data' && size === 0xffffffff && ds64Data !== null) size = ds64Data;
    const end = Math.min(bytes.length, start + size);
    const body = bytes.subarray(start, end);
    if (id === 'ds64' && body.length >= 16) ds64Data = Number(new DataView(body.buffer, body.byteOffset, body.length).getBigUint64(8, true));
    else if (id === 'fmt ') fmt = readFmt(body);
    else if (id === 'data') data = body;
    else if (id === 'smpl') smpl = body;
    else if (id === 'inst') inst = body;
    pos = start + size + (size & 1);
  }
  if (!fmt) throw new SoundFileError('This WAV file has no format chunk.');
  if (!data) throw new SoundFileError('This WAV file has no sound in it.');
  const usable = data.subarray(0, data.length - (data.length % fmt.block));
  const pcm = toPcm16(usable, fmt.format, fmt.channels, fmt.rate, true);
  if (pcm.frames < 1) throw new SoundFileError('This WAV file has no sound in it.');
  const out: WavInfo = { pcm };
  if (smpl && smpl.length >= 36) {
    const v = new DataView(smpl.buffer, smpl.byteOffset, smpl.length);
    const unity = v.getUint32(12, true);
    const fraction = v.getUint32(16, true);
    if (unity <= 127) out.root = unity + fraction / 4294967296;
    const loops = v.getUint32(28, true);
    for (let i = 0; i < Math.min(loops, 16); i++) {
      const p = 36 + i * 24;
      if (p + 24 > smpl.length) break;
      const type = v.getUint32(p + 4, true);
      const s = v.getUint32(p + 8, true);
      const e = v.getUint32(p + 12, true) + 1;
      // Type 0 is forward; the others (alternating, backward) are played forward too, as most samplers do without support.
      if (type <= 2 && s < e && e <= pcm.frames && e - s >= 8) {
        out.loop = [s, e];
        break;
      }
    }
  }
  if (inst && inst.length >= 7) {
    const v = new DataView(inst.buffer, inst.byteOffset, inst.length);
    const root = inst[0]!;
    const lo = inst[3]!;
    const hi = inst[4]!;
    const vlo = inst[5]!;
    const vhi = inst[6]!;
    if (root <= 127 && lo <= hi && hi <= 127 && vlo <= vhi && vhi <= 127) {
      out.inst = { root, fineTune: v.getInt8(1), gainDb: v.getInt8(2), lo, hi, vlo: Math.max(1, vlo), vhi: Math.max(1, vhi) };
    }
  }
  return out;
}

function readFmt(b: Uint8Array): { format: SampleFormat; channels: number; rate: number; block: number } {
  if (b.length < 16) throw new SoundFileError('This WAV file’s format chunk is too short.');
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  let tag = v.getUint16(0, true);
  const channels = v.getUint16(2, true);
  const rate = v.getUint32(4, true);
  const block = v.getUint16(12, true);
  const bits = v.getUint16(14, true);
  // WAVE_FORMAT_EXTENSIBLE: the real format is the first two bytes of the sub-format GUID.
  if (tag === 0xfffe && b.length >= 26) tag = v.getUint16(24, true);
  let format: SampleFormat;
  if (tag === 1) {
    if (bits === 8) format = 'u8';
    else if (bits === 16) format = 's16';
    else if (bits === 24) format = 's24';
    else if (bits === 32) format = 's32';
    else throw new SoundFileError(`${bits}-bit WAV files can't be imported.`);
  } else if (tag === 3) {
    if (bits === 32) format = 'f32';
    else if (bits === 64) format = 'f64';
    else throw new SoundFileError(`${bits}-bit float WAV files can't be imported.`);
  } else {
    throw new SoundFileError('This WAV file is compressed in a way that can’t be imported. Save it as PCM WAV.');
  }
  if (channels < 1 || channels > 8) throw new SoundFileError('This WAV file has too many channels.');
  if (block !== channels * (bits / 8)) throw new SoundFileError('This WAV file’s format chunk does not add up.');
  return { format, channels, rate, block };
}

/** A WAV file with "smpl" and "inst" chunks (for tests and round trips; the same layout Lumora's keyboard packs write). */
export function writeInstrumentWav(
  pcm: Int16Array,
  channels: number,
  rate: number,
  meta?: { root: number; lo: number; hi: number; vlo: number; vhi: number; loop?: [number, number] },
): Uint8Array {
  const data = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const chunks: Uint8Array[] = [];
  const chunk = (id: string, body: Uint8Array) => {
    const c = new Uint8Array(8 + body.length + (body.length & 1));
    for (let i = 0; i < 4; i++) c[i] = id.charCodeAt(i);
    new DataView(c.buffer).setUint32(4, body.length, true);
    c.set(body, 8);
    chunks.push(c);
  };
  const fmt = new DataView(new ArrayBuffer(16));
  fmt.setUint16(0, 1, true);
  fmt.setUint16(2, channels, true);
  fmt.setUint32(4, rate, true);
  fmt.setUint32(8, rate * channels * 2, true);
  fmt.setUint16(12, channels * 2, true);
  fmt.setUint16(14, 16, true);
  chunk('fmt ', new Uint8Array(fmt.buffer));
  chunk('data', data);
  if (meta) {
    const loops = meta.loop ? 1 : 0;
    const s = new DataView(new ArrayBuffer(36 + loops * 24));
    s.setUint32(8, Math.round(1e9 / rate), true);
    s.setUint32(12, meta.root, true);
    s.setUint32(28, loops, true);
    if (meta.loop) {
      s.setUint32(44, meta.loop[0], true);
      s.setUint32(48, meta.loop[1] - 1, true);
    }
    chunk('smpl', new Uint8Array(s.buffer));
    chunk('inst', new Uint8Array([meta.root, 0, 0, meta.lo, meta.hi, meta.vlo, meta.vhi]));
  }
  const body = chunks.reduce((n, c) => n + c.length, 4);
  const out = new Uint8Array(8 + body);
  out.set([82, 73, 70, 70]);
  new DataView(out.buffer).setUint32(4, body, true);
  out.set([87, 65, 86, 69], 8);
  let p = 12;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}
