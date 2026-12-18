// Yamaha Registration Memory banks (.rgt): the container, read and written
// byte for byte. Not used by the app's screens yet (see below).
//
// THE LAYOUT (confirmed)
//
// Every chunk is a three-letter id, one type byte, a 16-bit big-endian
// length and its data:
//
//   "SpfF" 00 10   the file header, 16 bytes: two bytes, "RGST", four
//                  bytes, the whole file's length (32-bit big-endian), two
//                  bytes. The bytes around "RGST" differ from model to model
//                  and with the firmware (0C 12 … 00 02 00 02 …, 0B 75 …
//                  00 02 00 01 …), so they are kept as read.
//   "BHd" 01       the Registration Sequence, 36 bytes (all FF: off).
//   "BHd" 00 × 8   Registration Memory 1–8; an empty one has length 0.
//                  Its data is a run of "GPm" chunks, one per group of
//                  settings: type 01 is the registration's name (text),
//                  the others hold the voices, the style and the rest of
//                  the panel, in a layout of each model's own.
//   "FEnd" 00 00   the end.
//
// This was checked against 670 banks saved by Tyros keyboards (from Dominic
// Plein's Tyros Registration Manager research, with Heiko Plate's notes on
// the chunks): every one reads, and writes back to exactly the same bytes.
//
// WHAT IS NOT CONFIRMED (and so not offered on the screen)
//
// What the "GPm" groups hold on a PSR-SX720, SX920 or Genos (which byte is
// the style's path, the tempo, each voice), and the bytes of the header for
// those models. Writing a bank the keyboard would accept needs one saved by
// it. The Playlist (.upl) files of those models have no published layout at
// all, and the PSR-SX720's are said to differ from the PSR-SX900's. Until a
// bank and a playlist saved on the PSR-SX720 have been checked, Lumora only
// reads the container (the names of a bank's registrations) and keeps the
// registrations of a style in the style itself (Play live's Registration
// Memory, model.ts `live`).

export class RgtFormatError extends Error {
  override name = 'RgtFormatError';
}

/** One group of settings of a registration ("GPm" + type). */
export interface RgtGroup {
  type: number;
  data: Uint8Array;
}

export interface RgtBank {
  /** The 16 header bytes after "SpfF" (the length inside is set again when written). */
  header: Uint8Array;
  /** The Registration Sequence's data. */
  sequence: Uint8Array;
  /** Registration Memory 1–8 (null: empty). */
  registrations: (RgtGroup[] | null)[];
}

const id = (b: Uint8Array, p: number, n: number) => String.fromCharCode(...b.subarray(p, p + n));
const u16 = (b: Uint8Array, p: number) => ((b[p] ?? 0) << 8) | (b[p + 1] ?? 0);
const u32 = (b: Uint8Array, p: number) => (((b[p] ?? 0) << 24) | ((b[p + 1] ?? 0) << 16) | ((b[p + 2] ?? 0) << 8) | (b[p + 3] ?? 0)) >>> 0;

/** The chunk at `p`: its three-letter id, type, data and where the next begins. */
function chunkAt(b: Uint8Array, p: number): { id: string; type: number; data: Uint8Array; next: number } {
  if (p + 6 > b.length) throw new RgtFormatError('This registration file is cut short.');
  const len = u16(b, p + 4);
  if (p + 6 + len > b.length) throw new RgtFormatError('This registration file is cut short.');
  return { id: id(b, p, 3), type: b[p + 3]!, data: b.slice(p + 6, p + 6 + len), next: p + 6 + len };
}

/** Read a Registration Memory bank's container. Throws RgtFormatError for anything else. */
export function readRgt(bytes: Uint8Array): RgtBank {
  if (bytes.length < 22 || id(bytes, 0, 4) !== 'SpfF' || u16(bytes, 4) !== 16 || id(bytes, 8, 4) !== 'RGST')
    throw new RgtFormatError('This isn’t a Yamaha registration file.');
  const header = bytes.slice(6, 22);
  if (u32(header, 10) !== bytes.length) throw new RgtFormatError('This registration file is cut short or has extra data.');
  let p = 22;
  const first = chunkAt(bytes, p);
  if (first.id !== 'BHd' || first.type !== 1) throw new RgtFormatError('This registration file has no registration sequence.');
  p = first.next;
  const registrations: (RgtGroup[] | null)[] = [];
  for (;;) {
    const c = chunkAt(bytes, p);
    p = c.next;
    if (c.id === 'FEn' && c.type === 0x64) break;
    if (c.id !== 'BHd' || c.type !== 0) throw new RgtFormatError('This registration file has a part Lumora doesn’t know.');
    if (!c.data.length) {
      registrations.push(null);
      continue;
    }
    const groups: RgtGroup[] = [];
    let q = 0;
    while (q < c.data.length) {
      const g = chunkAt(c.data, q);
      if (g.id !== 'GPm') throw new RgtFormatError('A registration in this file has a part Lumora doesn’t know.');
      groups.push({ type: g.type, data: g.data });
      q = g.next;
    }
    registrations.push(groups);
  }
  if (p !== bytes.length) throw new RgtFormatError('This registration file has extra data after its end.');
  return { header, sequence: first.data, registrations };
}

/** Write a bank's container (the reverse of readRgt: a bank read and written again is the same bytes). */
export function writeRgt(bank: RgtBank): Uint8Array {
  if (bank.header.length !== 16) throw new RangeError('A registration file header is 16 bytes.');
  const parts: number[][] = [];
  const chunk = (cid: string, type: number, data: ArrayLike<number>) => {
    if (data.length > 0xffff) throw new RangeError('A registration is too big for the file.');
    parts.push([...cid].map((c) => c.charCodeAt(0)).concat([type, data.length >> 8, data.length & 0xff], Array.from(data)));
  };
  chunk('BHd', 1, bank.sequence);
  for (const r of bank.registrations) {
    const body: number[] = [];
    for (const g of r ?? []) {
      if (g.data.length > 0xffff) throw new RangeError('A registration setting is too big for the file.');
      body.push(0x47, 0x50, 0x6d, g.type & 0xff, g.data.length >> 8, g.data.length & 0xff, ...g.data);
    }
    chunk('BHd', 0, body);
  }
  chunk('FEn', 0x64, []);
  const total = 22 + parts.reduce((n, x) => n + x.length, 0);
  const out = new Uint8Array(total);
  out.set([0x53, 0x70, 0x66, 0x46, 0x00, 0x10], 0);
  const header = bank.header.slice();
  header.set([(total >>> 24) & 0xff, (total >>> 16) & 0xff, (total >>> 8) & 0xff, total & 0xff], 10);
  out.set(header, 6);
  let p = 22;
  for (const x of parts) {
    out.set(x, p);
    p += x.length;
  }
  return out;
}

/** A registration's name (its "GPm" 01 group), or null when it has none. */
export function registrationName(groups: readonly RgtGroup[] | null): string | null {
  const g = groups?.find((x) => x.type === 1);
  if (!g) return null;
  // Latin-1, as the keyboards write names.
  return (
    String.fromCharCode(...g.data)
      .replace(/\0+$/, '')
      .trim() || null
  );
}
