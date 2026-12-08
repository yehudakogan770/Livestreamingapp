// WAV files (RIFF, PCM): what an exported beat is saved as.
//
// Layout: "RIFF" <size> "WAVE", then a 16-byte "fmt " chunk (format 1 = PCM,
// channels, sample rate, bytes a second, bytes a frame, bits a sample), then
// "data" <size> and the samples, channels interleaved, little-endian. A data
// chunk of an odd size gets one pad byte, as RIFF requires.

export interface WavOptions {
  /** Add TPDF dither when writing 16-bit (default true). 24-bit is never dithered. */
  dither?: boolean;
  /** Random numbers 0 … 1 for the dither (tests pass a fixed one). */
  random?: () => number;
}

/** Interleaved PCM in a WAV file. Samples are −1 … 1; louder samples are clipped. */
export function encodeWav(channels: Float32Array[], sampleRate: number, bits: 16 | 24, options: WavOptions = {}): Uint8Array {
  const count = channels.length;
  if (count < 1 || count > 64) throw new RangeError('A WAV file needs 1 to 64 channels.');
  if (bits !== 16 && bits !== 24) throw new RangeError('WAV export writes 16 or 24 bits.');
  if (!Number.isInteger(sampleRate) || sampleRate < 1) throw new RangeError(`Bad sample rate ${sampleRate}.`);
  const frames = Math.max(...channels.map((c) => c.length));
  const bytesPer = bits / 8;
  const blockAlign = count * bytesPer;
  const dataSize = frames * blockAlign;
  const pad = dataSize & 1;
  const out = new Uint8Array(44 + dataSize + pad);
  const view = new DataView(out.buffer);
  const ascii = (pos: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[pos + i] = text.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize + pad, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, count, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bits, true);
  ascii(36, 'data');
  view.setUint32(40, dataSize, true);

  const dither = bits === 16 && options.dither !== false;
  const random = options.random ?? Math.random;
  const max = bits === 16 ? 32767 : 8388607;
  const min = -max - 1;
  let pos = 44;
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < count; c++) {
      let s = channels[c]?.[f] ?? 0;
      if (!Number.isFinite(s)) s = 0;
      // TPDF dither: the sum of two uniform randoms, ±1 least significant bit at most.
      let v = s * max + (dither ? random() - random() : 0);
      v = Math.round(v);
      if (v > max) v = max;
      else if (v < min) v = min;
      if (bits === 16) {
        view.setInt16(pos, v, true);
        pos += 2;
      } else {
        out[pos] = v & 0xff;
        out[pos + 1] = (v >> 8) & 0xff;
        out[pos + 2] = (v >> 16) & 0xff;
        pos += 3;
      }
    }
  }
  return out;
}

export interface WavHeader {
  /** 1 = PCM, 3 = float, 0xfffe = extensible. */
  format: number;
  channels: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  bits: number;
  /** Where the samples start. */
  dataOffset: number;
  /** Bytes of samples. */
  dataSize: number;
  frames: number;
}

function id(bytes: Uint8Array, pos: number): string {
  return String.fromCharCode(bytes[pos] ?? 0, bytes[pos + 1] ?? 0, bytes[pos + 2] ?? 0, bytes[pos + 3] ?? 0);
}

/** Reads a WAV file's format and where its samples are. Throws for anything that isn't a WAV file. */
export function decodeWavHeader(bytes: Uint8Array): WavHeader {
  if (bytes.length < 12 || id(bytes, 0) !== 'RIFF' || id(bytes, 8) !== 'WAVE') throw new Error('This is not a WAV file.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 12;
  let fmt: Omit<WavHeader, 'dataOffset' | 'dataSize' | 'frames'> | null = null;
  while (pos + 8 <= bytes.length) {
    const chunk = id(bytes, pos);
    const size = view.getUint32(pos + 4, true);
    if (chunk === 'fmt ' && size >= 16 && pos + 24 <= bytes.length) {
      fmt = {
        format: view.getUint16(pos + 8, true),
        channels: view.getUint16(pos + 10, true),
        sampleRate: view.getUint32(pos + 12, true),
        byteRate: view.getUint32(pos + 16, true),
        blockAlign: view.getUint16(pos + 20, true),
        bits: view.getUint16(pos + 22, true),
      };
    } else if (chunk === 'data') {
      if (!fmt) throw new Error('The WAV file has its samples before its format.');
      const dataSize = Math.min(size, bytes.length - pos - 8);
      return { ...fmt, dataOffset: pos + 8, dataSize, frames: fmt.blockAlign ? Math.floor(dataSize / fmt.blockAlign) : 0 };
    }
    pos += 8 + size + (size & 1);
  }
  throw new Error('The WAV file has no samples.');
}

/** Reads a 16- or 24-bit PCM WAV file's samples back as −1 … 1 (for tests and previews). */
export function decodeWav(bytes: Uint8Array): { sampleRate: number; channels: Float32Array[] } {
  const h = decodeWavHeader(bytes);
  if (h.format !== 1 || (h.bits !== 16 && h.bits !== 24)) throw new Error('Only 16- and 24-bit PCM WAV files can be read.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const channels = Array.from({ length: h.channels }, () => new Float32Array(h.frames));
  const per = h.bits / 8;
  for (let f = 0; f < h.frames; f++) {
    for (let c = 0; c < h.channels; c++) {
      const pos = h.dataOffset + f * h.blockAlign + c * per;
      let v: number;
      if (h.bits === 16) v = view.getInt16(pos, true) / 32768;
      else {
        let i = (bytes[pos] ?? 0) | ((bytes[pos + 1] ?? 0) << 8) | ((bytes[pos + 2] ?? 0) << 16);
        if (i & 0x800000) i -= 0x1000000;
        v = i / 8388608;
      }
      const ch = channels[c];
      if (ch) ch[f] = v;
    }
  }
  return { sampleRate: h.sampleRate, channels };
}
