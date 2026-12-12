import { describe, expect, it } from 'vitest';
import { encodeMp3, encodeMp3Sync, mp3Frames, toPcm16 } from './mp3';

function tone(seconds: number, rate: number, freq = 440): Float32Array {
  const out = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) out[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

describe('MP3 export', () => {
  it('encodes a short stereo buffer as valid MPEG-1 Layer III frames at 320 kbps', () => {
    const rate = 48000;
    const l = tone(1, rate);
    const r = tone(1, rate, 660);
    const steps: number[] = [];
    const mp3 = encodeMp3Sync([l, r], rate, 320, (d) => void steps.push(d))!;
    const f = mp3Frames(mp3);
    expect(f.bitrate).toBe(320);
    expect(f.sampleRate).toBe(48000);
    expect(f.channels).toBe(2);
    // One second is 41.7 frames of 1152 samples; the encoder adds its own delay.
    expect(f.count).toBeGreaterThanOrEqual(42);
    expect(f.count).toBeLessThan(48);
    // 320 kbps: about 40 kB a second.
    expect(mp3.length).toBeGreaterThan(38_000);
    expect(mp3.length).toBeLessThan(48_000);
    expect(steps[steps.length - 1]).toBe(1);
  });

  it('encodes mono at 192 kbps, and through the async path', async () => {
    const rate = 48000;
    const mp3 = await encodeMp3([tone(0.5, rate)], rate, 192);
    const f = mp3Frames(mp3);
    expect(f.bitrate).toBe(192);
    expect(f.channels).toBe(1);
    expect(f.count).toBeGreaterThan(18);
  });

  it('stops when canceled', async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(encodeMp3([tone(0.2, 48000)], 48000, 192, { signal: ctl.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(encodeMp3Sync([tone(3, 48000)], 48000, 192, () => false)).toBeNull();
  });

  it('turns floats into 16-bit samples, clipped at full scale', () => {
    const pcm = toPcm16(new Float32Array([0, 1, -1, 2, -2, NaN, 0.5]), 0, 7, () => 0.5);
    expect([...pcm]).toEqual([0, 32767, -32767, 32767, -32768, 0, 16384]);
  });
});
