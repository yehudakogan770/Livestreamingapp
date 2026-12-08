// Lumora Producer's desktop icons from its mark (producer/app/public/icon.svg,
// the web app's icon): the 1024 px picture the desktop app's icons are made
// from (`npx tauri icon producer/src-tauri/app-icon.png -o
// producer/src-tauri/icons`), and the installer's pictures (the NSIS header
// and sidebar, laid out like Photo's and Titler's). Run: node scripts/producer-icons.mjs
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const svg = readFileSync('producer/app/public/icon.svg', 'utf8');
const img = await loadImage(Buffer.from(svg.replace('width="64" height="64"', 'width="1024" height="1024"')));

function png(size, file, pad = 0) {
  const c = createCanvas(size, size);
  const ctx = c.getContext('2d');
  const p = Math.round(size * pad);
  ctx.drawImage(img, p, p, size - 2 * p, size - 2 * p);
  writeFileSync(file, c.encodeSync('png'));
}

mkdirSync('producer/src-tauri/icons', { recursive: true });
png(1024, 'producer/src-tauri/app-icon.png', 0.04);
/** A 24-bit Windows bitmap (what NSIS shows) of a canvas. */
function bmp(c, file) {
  const { width: w, height: h } = c;
  const px = c.getContext('2d').getImageData(0, 0, w, h).data;
  const row = Math.ceil((w * 3) / 4) * 4;
  const out = Buffer.alloc(54 + row * h);
  out.write('BM', 0);
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(w, 18);
  out.writeInt32LE(h, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(row * h, 34);
  out.writeInt32LE(2835, 38);
  out.writeInt32LE(2835, 42);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const o = 54 + (h - 1 - y) * row + x * 3;
      out[o] = px[i + 2];
      out[o + 1] = px[i + 1];
      out[o + 2] = px[i];
    }
  writeFileSync(file, out);
}

// The installer: the sidebar (welcome and finish pages) dark with the mark,
// the header (the other pages) white with the mark at the right.
const sidebar = createCanvas(164, 314);
{
  const ctx = sidebar.getContext('2d');
  ctx.fillStyle = '#16171a';
  ctx.fillRect(0, 0, 164, 314);
  ctx.drawImage(img, 36, 75, 92, 92);
}
bmp(sidebar, 'producer/src-tauri/icons/nsis-sidebar.bmp');
const header = createCanvas(150, 56);
{
  const ctx = header.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 150, 56);
  ctx.drawImage(img, 99, 6, 44, 44);
}
bmp(header, 'producer/src-tauri/icons/nsis-header.bmp');
console.log('Producer icons written.');
