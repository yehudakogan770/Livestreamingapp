// Luma wipes: each pattern is a gray picture (0 black – 1 white); the new
// source shows first where the pattern is darkest, spreading to the lightest.
// The masks are made here once and used by the screens and the recorder.

import type { TransitionKind } from './types/TransitionKind';

export type LumaPattern = 'lumaClock' | 'lumaCircle' | 'lumaBlinds' | 'lumaDiagonal' | 'lumaSparkle' | 'lumaHeart';

export const isLuma = (k: TransitionKind): k is LumaPattern => k.startsWith('luma');

/** The pattern's gray value at (u, v), both 0 – 1 across the frame. */
export function lumaValue(p: LumaPattern, u: number, v: number): number {
  const x = (u - 0.5) * (16 / 9);
  const y = v - 0.5;
  switch (p) {
    case 'lumaClock':
      // Round like a clock hand, from twelve o'clock.
      return (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1;
    case 'lumaCircle':
      return Math.min(1, Math.hypot(x, y) / 1.02);
    case 'lumaBlinds':
      return (u * 8) % 1;
    case 'lumaDiagonal':
      return (u + v) / 2;
    case 'lumaSparkle': {
      // A fixed scatter of small squares.
      const cx = Math.floor(u * 64);
      const cy = Math.floor(v * 36);
      const a = Math.sin(cx * 12.9898 + cy * 78.233) * 43758.5453;
      return a - Math.floor(a);
    }
    case 'lumaHeart': {
      // A heart growing from the middle: the size of the heart shape that just reaches this point.
      const hx = x * 2.2;
      const hy = -y * 2.2 + 0.15;
      const inside = (k: number) => {
        const X = hx / k;
        const Y = hy / k;
        const a = X * X + Y * Y - 1;
        return a * a * a - X * X * Y * Y * Y <= 0;
      };
      let lo = 0.001;
      let hi = 4;
      for (let n = 0; n < 24; n++) {
        const mid = (lo + hi) / 2;
        if (inside(mid)) hi = mid;
        else lo = mid;
      }
      return Math.min(1, hi / 2.9);
    }
  }
}

/** How soft the edge is (0 hard – 1 very soft). */
const SOFT = 0.08;

/** How much of the new source shows at a point: 0 – 1. */
export const lumaAlpha = (luma: number, p: number) => Math.min(1, Math.max(0, (p * (1 + SOFT) - luma) / SOFT));

const W = 192;
const H = 108;
const STEPS = 30;
const grids = new Map<LumaPattern, Float32Array>();
/** A mask: its picture, and (made only when a screen view asks) the same as a PNG address. */
export interface LumaMask {
  canvas: HTMLCanvasElement;
  readonly url: string;
}
const masks = new Map<string, LumaMask>();

function grid(p: LumaPattern): Float32Array {
  let g = grids.get(p);
  if (!g) {
    g = new Float32Array(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) g[j * W + i] = lumaValue(p, (i + 0.5) / W, (j + 0.5) / H);
    grids.set(p, g);
  }
  return g;
}

/** The mask at progress `p` (made once for each of 30 steps): white where the new source shows. */
export function lumaMask(pattern: LumaPattern, p: number): LumaMask | null {
  if (typeof document === 'undefined') return null;
  const step = Math.round(Math.min(1, Math.max(0, p)) * STEPS);
  const key = `${pattern}:${step}`;
  let m = masks.get(key);
  if (!m) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(W, H);
    const g = grid(pattern);
    const t = step / STEPS;
    for (let i = 0; i < W * H; i++) {
      img.data[i * 4] = 255;
      img.data[i * 4 + 1] = 255;
      img.data[i * 4 + 2] = 255;
      img.data[i * 4 + 3] = Math.round(lumaAlpha(g[i]!, t) * 255);
    }
    ctx.putImageData(img, 0, 0);
    // Making the PNG takes time; the program picture never needs it, so it is
    // made only when a screen view asks (once).
    let url: string | null = null;
    m = {
      canvas,
      get url() {
        return (url ??= canvas.toDataURL('image/png'));
      },
    };
    masks.set(key, m);
  }
  return m;
}

/** Decoded mask pictures, kept so the screens never decode one during a wipe. */
const decoded: HTMLImageElement[] = [];

/**
 * Makes every pattern's masks, and their pictures for the screens, in quiet
 * moments, so a luma wipe never has to make one while it runs (each new mask
 * picture during a wipe cost the screens a frame or two).
 */
let warmed = false;
export function warmLuma(): void {
  if (typeof window === 'undefined' || warmed) return;
  warmed = true;
  const all: LumaPattern[] = ['lumaHeart', 'lumaClock', 'lumaCircle', 'lumaSparkle', 'lumaBlinds', 'lumaDiagonal'];
  const jobs: (() => void)[] = [];
  for (const p of all) {
    jobs.push(() => void grid(p));
    // A few steps at a time, so no quiet moment runs long.
    for (let s = 0; s <= STEPS; s += 4)
      jobs.push(() => {
        for (let k = s; k < Math.min(s + 4, STEPS + 1); k++) {
          const m = lumaMask(p, k / STEPS);
          if (!m || typeof Image === 'undefined') continue;
          const img = new Image();
          img.src = m.url;
          img.decode?.().catch(() => undefined);
          decoded.push(img);
        }
      });
  }
  const idle = (f: () => void) => ('requestIdleCallback' in window ? window.requestIdleCallback(f, { timeout: 5000 }) : setTimeout(f, 200));
  const next = () => {
    // The page can be gone by the time a quiet moment comes (tests tear it down).
    if (typeof window === 'undefined') return;
    const job = jobs.shift();
    if (!job) return;
    job();
    idle(next);
  };
  idle(next);
}
