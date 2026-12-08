// Reading .zip files (sound and style stores deliver their packs as zips),
// in the browser: the central directory at the end lists every file; each
// file is stored as is (method 0) or deflated (method 8, unpacked with the
// browser's own DecompressionStream). Encrypted entries and Zip64 archives
// (over 4 GB) are reported, not read.

import { MAX_SOUNDFONT, MAX_TOTAL, SoundFileError, type InputFile } from './types';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function isZip(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5) && (b[3] === 4 || b[3] === 6);
}

export interface ZipEntry extends InputFile {
  /** Password-protected: can't be read. */
  encrypted: boolean;
}

function decodeName(b: Uint8Array, utf8: boolean): string {
  if (utf8 || b.every((c) => c < 0x80)) return new TextDecoder('utf-8').decode(b);
  // Code page 437 for the letters above 127 is rare in packs; a lenient UTF-8 read keeps the ASCII parts readable.
  return new TextDecoder('utf-8', { fatal: false }).decode(b);
}

/** Unpack deflated bytes, stopping with an error past `limit` bytes. */
export async function inflateRaw(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const DS = (globalThis as { DecompressionStream?: typeof DecompressionStream }).DecompressionStream;
  if (!DS) throw new SoundFileError('This browser cannot unpack zip files. Unzip the pack first, then choose its folder.');
  const ds = new DS('deflate-raw');
  const writer = ds.writable.getWriter();
  // Not awaited: the reader below drains it (awaiting would stall on a full pipe).
  writer.write(data as Uint8Array<ArrayBuffer>).catch(() => undefined);
  writer.close().catch(() => undefined);
  const reader = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let res: ReadableStreamReadResult<Uint8Array>;
    try {
      res = await reader.read();
    } catch {
      throw new SoundFileError('A file in this zip is damaged.');
    }
    const { done, value } = res;
    if (done) break;
    total += value.length;
    if (total > limit) {
      void reader.cancel().catch(() => undefined);
      void writer.abort().catch(() => undefined);
      throw new SoundFileError('A file in this zip is bigger than it says.');
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let p = 0;
  for (const x of parts) {
    out.set(x, p);
    p += x.length;
  }
  return out;
}

/** The files in a zip (folders and macOS's "__MACOSX" extras left out); `prefix` goes before each path. */
export function readZip(bytes: Uint8Array, prefix = ''): ZipEntry[] {
  if (!isZip(bytes)) throw new SoundFileError("This isn't a zip file.");
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 22 - 65535); p--) {
    if (v.getUint32(p, true) === EOCD) {
      eocd = p;
      break;
    }
  }
  if (eocd < 0) throw new SoundFileError('This zip file is damaged or cut off (its list of files is missing).');
  const count = v.getUint16(eocd + 10, true);
  const cdSize = v.getUint32(eocd + 12, true);
  const cdOffset = v.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff)
    throw new SoundFileError('This zip file is too big to open here (Zip64). Unzip it first, then choose its folder.');
  if (cdOffset + cdSize > bytes.length) throw new SoundFileError('This zip file is damaged or cut off.');
  const out: ZipEntry[] = [];
  let p = cdOffset;
  let declared = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || v.getUint32(p, true) !== CENTRAL) throw new SoundFileError('This zip file’s list of files is damaged.');
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const compSize = v.getUint32(p + 20, true);
    const size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = decodeName(bytes.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0).replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || name.startsWith('__MACOSX/') || /(^|\/)\._/.test(name) || /(^|\/)\.DS_Store$/.test(name)) continue;
    if (compSize === 0xffffffff || size === 0xffffffff)
      throw new SoundFileError('This zip file is too big to open here (Zip64). Unzip it first, then choose its folder.');
    declared += size;
    if (declared > MAX_TOTAL) throw new SoundFileError('This zip file holds more than can be imported at once.');
    const encrypted = (flags & 1) !== 0;
    out.push({
      path: prefix + name,
      size,
      encrypted,
      async bytes() {
        if (encrypted) throw new SoundFileError('This file in the zip is password-protected.');
        if (local + 30 > bytes.length || v.getUint32(local, true) !== LOCAL) throw new SoundFileError('This zip file is damaged.');
        const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
        if (start + compSize > bytes.length) throw new SoundFileError('This zip file is cut off.');
        const data = bytes.subarray(start, start + compSize);
        if (method === 0) return data;
        if (method === 8) {
          const res = await inflateRaw(data, Math.min(size, MAX_SOUNDFONT));
          if (res.length !== size) throw new SoundFileError('A file in this zip is damaged.');
          return res;
        }
        throw new SoundFileError('This zip file is packed in a way that can’t be opened here. Unzip it first, then choose its folder.');
      },
    });
  }
  return out;
}

// ---- Writing a zip (tests) -------------------------------------------------------

/** A zip of stored (not deflated) files; CRCs are written as the format asks. */
export function writeZip(files: { path: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.path);
    const crc = crc32(f.data);
    const l = new Uint8Array(30 + name.length + f.data.length);
    const lv = new DataView(l.buffer);
    lv.setUint32(0, LOCAL, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x800, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, f.data.length, true);
    lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, name.length, true);
    l.set(name, 30);
    l.set(f.data, 30 + name.length);
    const c = new Uint8Array(46 + name.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, CENTRAL, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, f.data.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    c.set(name, 46);
    locals.push(l);
    centrals.push(c);
    offset += l.length;
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, EOCD, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let p = 0;
  for (const x of [...locals, ...centrals, end]) {
    out.set(x, p);
    p += x.length;
  }
  return out;
}

let table: Uint32Array | null = null;
function crc32(b: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
