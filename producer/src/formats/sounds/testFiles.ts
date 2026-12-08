// Small sound files made in tests: sine waves of a known pitch as WAV (16,
// 24-bit, float), AIFF with markers and loops, and helpers to hand them to
// the importer as chosen files.

import type { InputFile } from './types';

/** A sine of `hz` for `frames` frames, 16-bit. */
export function sine(hz: number, rate: number, frames: number, amp = 0.5, channels = 1): Int16Array {
  const out = new Int16Array(frames * channels);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * amp * 32767);
    for (let c = 0; c < channels; c++) out[i * channels + c] = v;
  }
  return out;
}

export const hzOf = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** A WAV of float or 24-bit samples (no instrument chunks). */
export function wavOf(samples: Float64Array, rate: number, kind: 'f32' | 's24' | 'u8'): Uint8Array {
  const per = kind === 'f32' ? 4 : kind === 's24' ? 3 : 1;
  const data = new Uint8Array(samples.length * per);
  const dv = new DataView(data.buffer);
  samples.forEach((x, i) => {
    if (kind === 'f32') dv.setFloat32(i * 4, x, true);
    else if (kind === 'u8') data[i] = Math.round(x * 127) + 128;
    else {
      const v = Math.round(x * 8388607);
      data[i * 3] = v & 0xff;
      data[i * 3 + 1] = (v >> 8) & 0xff;
      data[i * 3 + 2] = (v >> 16) & 0xff;
    }
  });
  const out = new Uint8Array(44 + data.length + (data.length & 1));
  const v = new DataView(out.buffer);
  const ascii = (p: number, s: string) => [...s].forEach((c, i) => (out[p + i] = c.charCodeAt(0)));
  ascii(0, 'RIFF');
  v.setUint32(4, out.length - 8, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, kind === 'f32' ? 3 : 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * per, true);
  v.setUint16(32, per, true);
  v.setUint16(34, per * 8, true);
  ascii(36, 'data');
  v.setUint32(40, data.length, true);
  out.set(data, 44);
  return out;
}

/** An 80-bit extended float (whole numbers, as sample rates are). */
function extended(x: number): Uint8Array {
  const out = new Uint8Array(10);
  if (x <= 0) return out;
  const e = Math.floor(Math.log2(x));
  const exp = e + 16383;
  out[0] = (exp >> 8) & 0x7f;
  out[1] = exp & 0xff;
  const m = BigInt(Math.round(x)) << BigInt(63 - e);
  for (let i = 0; i < 8; i++) out[2 + i] = Number((m >> BigInt(56 - i * 8)) & 0xffn);
  return out;
}

/** An AIFF (16-bit, big-endian) with a base note, key range and a sustain loop between two markers. */
export function aiffOf(pcm: Int16Array, rate: number, base: number, loop?: [number, number]): Uint8Array {
  const parts: Uint8Array[] = [];
  const chunk = (id: string, body: Uint8Array) => {
    const c = new Uint8Array(8 + body.length + (body.length & 1));
    [...id].forEach((ch, i) => (c[i] = ch.charCodeAt(0)));
    new DataView(c.buffer).setUint32(4, body.length);
    c.set(body, 8);
    parts.push(c);
  };
  const comm = new Uint8Array(18);
  const cv = new DataView(comm.buffer);
  cv.setInt16(0, 1);
  cv.setUint32(2, pcm.length);
  cv.setInt16(6, 16);
  comm.set(extended(rate), 8);
  chunk('COMM', comm);
  if (loop) {
    const mark = new Uint8Array(2 + 2 * 8);
    const mv = new DataView(mark.buffer);
    mv.setUint16(0, 2);
    // id, position, name "" (count byte 0 + pad byte)
    mv.setUint16(2, 1);
    mv.setUint32(4, loop[0]);
    mv.setUint16(10, 2);
    mv.setUint32(12, loop[1]);
    chunk('MARK', mark);
  }
  const inst = new Uint8Array(20);
  const iv = new DataView(inst.buffer);
  inst[0] = base;
  inst[2] = 0;
  inst[3] = 127;
  inst[4] = 1;
  inst[5] = 127;
  if (loop) {
    iv.setInt16(8, 1);
    iv.setUint16(10, 1);
    iv.setUint16(12, 2);
  }
  chunk('INST', inst);
  const ssnd = new Uint8Array(8 + pcm.length * 2);
  const sv = new DataView(ssnd.buffer);
  pcm.forEach((x, i) => sv.setInt16(8 + i * 2, x));
  chunk('SSND', ssnd);
  const body = parts.reduce((n, p) => n + p.length, 4);
  const out = new Uint8Array(8 + body);
  const ov = new DataView(out.buffer);
  out.set([70, 79, 82, 77]);
  ov.setUint32(4, body);
  out.set([65, 73, 70, 70], 8);
  let p = 12;
  for (const x of parts) {
    out.set(x, p);
    p += x.length;
  }
  return out;
}

export function fileOf(path: string, bytes: Uint8Array | string): InputFile {
  const b = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  return { path, size: b.length, bytes: async () => b };
}

/** Pitch of a mono signal from its zero crossings (Hz). */
export function zeroCrossingHz(data: Float32Array | Int16Array, rate: number, from = 0, to = data.length): number {
  let n = 0;
  let first = -1;
  let last = -1;
  for (let i = Math.max(1, from); i < to; i++) {
    if (data[i - 1]! < 0 && data[i]! >= 0) {
      if (first < 0) first = i;
      last = i;
      n++;
    }
  }
  return n < 2 ? 0 : ((n - 1) * rate) / (last - first);
}
