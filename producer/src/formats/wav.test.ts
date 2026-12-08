import { describe, expect, it } from 'vitest';
import { decodeWav, decodeWavHeader, encodeWav } from './wav';

describe('encodeWav', () => {
  it('writes a 16-bit stereo header byte for byte', () => {
    const wav = encodeWav([new Float32Array(10), new Float32Array(10)], 44100, 16, { dither: false });
    expect(wav.length).toBe(44 + 40);
    const text = (a: number) => String.fromCharCode(...wav.subarray(a, a + 4));
    const view = new DataView(wav.buffer);
    expect([text(0), text(8), text(12), text(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(view.getUint32(4, true)).toBe(76);
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint32(28, true)).toBe(176400);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(40);
  });

  it('reports its fields through decodeWavHeader', () => {
    const h = decodeWavHeader(encodeWav([new Float32Array(5), new Float32Array(5)], 48000, 24));
    expect(h).toEqual({ format: 1, channels: 2, sampleRate: 48000, byteRate: 288000, blockAlign: 6, bits: 24, dataOffset: 44, dataSize: 30, frames: 5 });
  });

  it('writes exact 16-bit samples without dither, clipping overs', () => {
    const wav = encodeWav([Float32Array.from([0, 1, -1, 0.5, 2, -2, NaN])], 8000, 16, { dither: false });
    const view = new DataView(wav.buffer);
    const s = [0, 1, 2, 3, 4, 5, 6].map((i) => view.getInt16(44 + i * 2, true));
    expect(s).toEqual([0, 32767, -32767, 16384, 32767, -32768, 0]);
  });

  it('writes exact little-endian 24-bit samples', () => {
    const wav = encodeWav([Float32Array.from([1, -1, 0, -1 / 8388607])], 8000, 24);
    expect([...wav.subarray(44, 56)]).toEqual([0xff, 0xff, 0x7f, 0x01, 0x00, 0x80, 0, 0, 0, 0xff, 0xff, 0xff]);
  });

  it('pads an odd data chunk and counts the pad in the RIFF size', () => {
    const wav = encodeWav([new Float32Array(3)], 8000, 24);
    expect(wav.length).toBe(44 + 9 + 1);
    const view = new DataView(wav.buffer);
    expect(view.getUint32(4, true)).toBe(46);
    expect(view.getUint32(40, true)).toBe(9);
  });

  it('dithers 16-bit by at most one step', () => {
    let i = 0;
    const seq = [0.9, 0.1, 0.1, 0.9];
    const wav = encodeWav([Float32Array.from([0, 0])], 8000, 16, { random: () => seq[i++ % seq.length] ?? 0 });
    const view = new DataView(wav.buffer);
    expect([view.getInt16(44, true), view.getInt16(46, true)]).toEqual([1, -1]);
  });

  it('round-trips through decodeWav, interleaving channels of uneven length', () => {
    const left = Float32Array.from([0.25, -0.5, 0.75]);
    const right = Float32Array.from([0.1]);
    const back = decodeWav(encodeWav([left, right], 22050, 24));
    expect(back.sampleRate).toBe(22050);
    expect([...(back.channels[0] ?? [])].map((v) => +v.toFixed(5))).toEqual([0.25, -0.5, 0.75]);
    expect([...(back.channels[1] ?? [])].map((v) => +v.toFixed(5))).toEqual([0.1, 0, 0]);
  });

  it('refuses bad input', () => {
    expect(() => encodeWav([], 44100, 16)).toThrow();
    expect(() => encodeWav([new Float32Array(1)], 0, 16)).toThrow();
    expect(() => decodeWavHeader(new Uint8Array(20))).toThrow(/not a WAV/);
  });
});
