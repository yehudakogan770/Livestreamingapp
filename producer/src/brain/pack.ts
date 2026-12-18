// The file format of Lumora's own trained models: "LBRN", a JSON header and
// the numbers. Big tables are stored as 8-bit values with a scale per row
// (a quarter of the size of plain numbers, close enough for these models).

export type Tensor = { shape: number[]; data: Float32Array };

interface Entry {
  name: string;
  shape: number[];
  /** "i8": one byte a value and a float scale per row; "f32": plain. */
  type: 'i8' | 'f32';
  offset: number;
}

const MAGIC = 0x4e52424c; // "LBRN"

/** Pack tensors and a header (`meta`) into bytes. */
export function packModel(meta: unknown, tensors: Record<string, Tensor>, int8: string[] = []): Uint8Array {
  const entries: Entry[] = [];
  const blobs: Uint8Array[] = [];
  let offset = 0;
  for (const [name, t] of Object.entries(tensors)) {
    let bytes: Uint8Array;
    if (int8.includes(name)) {
      const rows = t.shape[0]!;
      const cols = t.data.length / rows;
      const scales = new Float32Array(rows);
      const q = new Int8Array(rows * cols);
      for (let r = 0; r < rows; r++) {
        let max = 0;
        for (let c = 0; c < cols; c++) max = Math.max(max, Math.abs(t.data[r * cols + c]!));
        const s = max / 127 || 1;
        scales[r] = s;
        for (let c = 0; c < cols; c++) q[r * cols + c] = Math.round(t.data[r * cols + c]! / s);
      }
      bytes = new Uint8Array(rows * 4 + rows * cols);
      bytes.set(new Uint8Array(scales.buffer), 0);
      bytes.set(new Uint8Array(q.buffer), rows * 4);
      entries.push({ name, shape: t.shape, type: 'i8', offset });
    } else {
      bytes = new Uint8Array(t.data.slice().buffer);
      entries.push({ name, shape: t.shape, type: 'f32', offset });
    }
    blobs.push(bytes);
    offset += bytes.length;
    // Keep every block 4-byte aligned.
    const pad = (4 - (offset % 4)) % 4;
    if (pad) {
      blobs.push(new Uint8Array(pad));
      offset += pad;
    }
  }
  let head = new TextEncoder().encode(JSON.stringify({ meta, entries }));
  const headPad = (4 - ((8 + head.length) % 4)) % 4;
  if (headPad) {
    const h = new Uint8Array(head.length + headPad).fill(32);
    h.set(head);
    head = h;
  }
  const out = new Uint8Array(8 + head.length + offset);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, head.length, true);
  out.set(head, 8);
  let at = 8 + head.length;
  for (const b of blobs) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

/** Read packed bytes back into tensors (8-bit tables expanded to numbers). */
export function unpackModel<M>(bytes: Uint8Array): { meta: M; tensors: Record<string, Tensor> } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('Not a Lumora model file');
  const len = dv.getUint32(4, true);
  const { meta, entries } = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + len))) as { meta: M; entries: Entry[] };
  const base = 8 + len;
  const tensors: Record<string, Tensor> = {};
  for (const e of entries) {
    const n = e.shape.reduce((a, b) => a * b, 1);
    const start = bytes.byteOffset + base + e.offset;
    if (e.type === 'f32') {
      tensors[e.name] = { shape: e.shape, data: new Float32Array(bytes.buffer.slice(start, start + n * 4)) };
    } else {
      const rows = e.shape[0]!;
      const cols = n / rows;
      const scales = new Float32Array(bytes.buffer.slice(start, start + rows * 4));
      const q = new Int8Array(bytes.buffer.slice(start + rows * 4, start + rows * 4 + n));
      const data = new Float32Array(n);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) data[r * cols + c] = q[r * cols + c]! * scales[r]!;
      tensors[e.name] = { shape: e.shape, data };
    }
  }
  return { meta, tensors };
}
