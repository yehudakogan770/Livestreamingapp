// A .zip file of several files, stored as they are (no compression: WAV
// sound barely shrinks, and storing is instant). Opens in every system's own
// file manager and in any unzip tool.
//
// The format (PKWARE APPNOTE): for each file a local header and its bytes,
// then a central directory listing them all, then its end record. Names are
// UTF-8 (flag bit 11). No ZIP64: the whole file stays under 4 GB.

/** One file ready to go in a zip: its CRC-32 is worked out once, from its bytes. */
export interface ZipEntry {
  name: string;
  data: Blob;
  size: number;
  crc: number;
}

let table: Uint32Array | null = null;

/** CRC-32 (the one zip uses, polynomial 0xEDB88320) of `bytes`, carrying on from `crc`. */
export function crc32(bytes: Uint8Array, crc = 0): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

/**
 * A file for the zip. Its bytes are wrapped in a Blob at once, so a large
 * sound file can leave memory (the browser may keep a Blob on disk).
 */
export function zipEntry(name: string, bytes: Uint8Array): ZipEntry {
  return { name, data: new Blob([bytes as BlobPart]), size: bytes.length, crc: crc32(bytes) };
}

const MAX = 0xffffffff;

/** MS-DOS date and time (what zip stores), local time. */
function dosTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** The zip of `entries`, in order. Throws when it would pass 4 GB (zip without ZIP64). */
export function zipBlob(entries: readonly ZipEntry[], when = new Date()): Blob {
  const enc = new TextEncoder();
  const { time, date } = dosTime(when);
  const parts: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const names = new Set<string>();
  for (const e of entries) {
    if (names.has(e.name)) throw new Error(`Two files named "${e.name}" in one zip.`);
    names.add(e.name);
    const name = enc.encode(e.name);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); // local file header
    lv.setUint16(4, 20, true); // version needed: 2.0
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, e.crc, true);
    lv.setUint32(18, e.size, true);
    lv.setUint32(22, e.size, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);

    const dir = new Uint8Array(46 + name.length);
    const dv = new DataView(dir.buffer);
    dv.setUint32(0, 0x02014b50, true); // central directory header
    dv.setUint16(4, 20, true); // made by: 2.0, MS-DOS
    dv.setUint16(6, 20, true);
    dv.setUint16(8, 0x0800, true);
    dv.setUint16(10, 0, true);
    dv.setUint16(12, time, true);
    dv.setUint16(14, date, true);
    dv.setUint32(16, e.crc, true);
    dv.setUint32(20, e.size, true);
    dv.setUint32(24, e.size, true);
    dv.setUint16(28, name.length, true);
    // Extra, comment, disk number, internal and external attributes: none.
    dv.setUint32(42, offset, true);
    dir.set(name, 46);
    central.push(dir);

    parts.push(local, e.data);
    offset += local.length + e.size;
    if (offset > MAX) throw new Error('These files are too large for one .zip file (over 4 GB).');
  }
  const dirSize = central.reduce((n, c) => n + c.length, 0);
  if (offset + dirSize > MAX || entries.length > 0xffff) throw new Error('These files are too large for one .zip file (over 4 GB).');
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); // end of central directory
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, dirSize, true);
  ev.setUint32(16, offset, true);
  return new Blob([...parts, ...(central as BlobPart[]), end], { type: 'application/zip' });
}
