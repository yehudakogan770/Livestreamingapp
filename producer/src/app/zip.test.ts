import { describe, expect, it } from 'vitest';
import { crc32, zipBlob, zipEntry } from './zip';

/** Read a stored zip back: the central directory, and each file's bytes from its local header. */
async function unzip(blob: Blob): Promise<{ name: string; data: Uint8Array; crc: number; flags: number }[]> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const v = new DataView(buf.buffer);
  const end = buf.length - 22;
  expect(v.getUint32(end, true)).toBe(0x06054b50);
  const count = v.getUint16(end + 10, true);
  const dirSize = v.getUint32(end + 12, true);
  let p = v.getUint32(end + 16, true);
  expect(p + dirSize).toBe(end);
  const out = [];
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50);
    const crc = v.getUint32(p + 16, true);
    const size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    const at = v.getUint32(p + 42, true);
    expect(v.getUint32(at, true)).toBe(0x04034b50);
    expect(v.getUint16(at + 8, true)).toBe(0); // stored
    expect(v.getUint32(at + 14, true)).toBe(crc);
    const flags = v.getUint16(at + 6, true);
    const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    out.push({ name, data: buf.subarray(start, start + size), crc, flags });
    p += 46 + nameLen;
  }
  return out;
}

describe('zip', () => {
  it('works out CRC-32 as zip does', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
    // In pieces: the same as all at once.
    const all = new TextEncoder().encode('The quick brown fox jumps over the lazy dog');
    expect(crc32(all)).toBe(0x414fa339);
    expect(crc32(all.subarray(10), crc32(all.subarray(0, 10)))).toBe(0x414fa339);
  });

  it('stores files that read back exactly, names in UTF-8', async () => {
    const a = new Uint8Array(1000).map((_, i) => (i * 7) & 255);
    const b = new TextEncoder().encode('hello');
    const blob = zipBlob([zipEntry('Song/1 Rhythm 1.wav', a), zipEntry('Song/Café mix.wav', b), zipEntry('empty.txt', new Uint8Array())], new Date(2026, 11, 8, 14, 30, 10));
    expect(blob.type).toBe('application/zip');
    const files = await unzip(blob);
    expect(files.map((f) => f.name)).toEqual(['Song/1 Rhythm 1.wav', 'Song/Café mix.wav', 'empty.txt']);
    expect([...files[0]!.data]).toEqual([...a]);
    expect(new TextDecoder().decode(files[1]!.data)).toBe('hello');
    expect(files[2]!.data.length).toBe(0);
    for (const f of files) {
      expect(f.crc).toBe(crc32(f.data));
      expect(f.flags & 0x0800).toBe(0x0800);
    }
    // Size: headers plus the bytes themselves (nothing compressed).
    const names = files.reduce((n, f) => n + new TextEncoder().encode(f.name).length, 0);
    expect(blob.size).toBe(1005 + 3 * (30 + 46) + 2 * names + 22);
  });

  it('writes the date and time', async () => {
    const blob = zipBlob([zipEntry('a', new Uint8Array([1]))], new Date(2026, 11, 8, 14, 30, 10));
    const v = new DataView(await blob.arrayBuffer());
    expect(v.getUint16(10, true)).toBe((14 << 11) | (30 << 5) | 5);
    expect(v.getUint16(12, true)).toBe(((2026 - 1980) << 9) | (12 << 5) | 8);
  });

  it('makes an empty zip, and refuses two files of one name', async () => {
    const empty = zipBlob([]);
    expect(empty.size).toBe(22);
    expect(await unzip(empty)).toEqual([]);
    expect(() => zipBlob([zipEntry('a', new Uint8Array(1)), zipEntry('a', new Uint8Array(1))])).toThrow(/Two files/);
  });
});
