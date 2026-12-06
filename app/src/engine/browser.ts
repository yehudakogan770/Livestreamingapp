import type { BrowserInput } from './types/BrowserInput';

/** Mirrors BrowserInput::default. */
export function defaultBrowser(): BrowserInput {
  return { url: 'https://', width: 1280, height: 720, zoom: 100, transparent: false, refreshMin: 0, viewOnly: false, reload: 0 };
}

/** Mirrors browser::clean_url: `example.com` → `https://example.com`; null if not a web address. */
export function cleanUrl(url: string): string | null {
  const t = url.trim();
  if (!t || t.length > 2000 || /\s/.test(t)) return null;
  const lower = t.toLowerCase();
  if (lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('file:///')) return t.slice(t.indexOf('://') + 3) ? t : null;
  if (lower.includes('://') || lower.startsWith('javascript:') || lower.startsWith('data:')) return null;
  return `https://${t}`;
}

/** Where the app serves web pages' and stream inputs' pictures and sound (on this computer only), and the key it asks for. */
export interface BrowserInfo {
  port: number | null;
  captured: boolean;
  /** Only Lumora's own windows know it, so other programs and web pages can't watch or listen. */
  key?: string;
}

/** A picture or sound the app serves: `path` like `stream/<id>`. */
export function servedUrl(info: BrowserInfo, path: string, query = ''): string | null {
  if (!info.port) return null;
  return `http://127.0.0.1:${info.port}/${path}?k=${encodeURIComponent(info.key ?? '')}${query ? `&${query}` : ''}`;
}

let info: Promise<BrowserInfo> | null = null;
/** Where frames come from (asked once per window). */
export function browserInfo(get: () => Promise<BrowserInfo>) {
  info ??= get().catch(() => ({ port: null, captured: false }));
  return info;
}

/**
 * Where a point on a web page's picture falls on the page (0 – 1 across and
 * down), for a picture of `pageW` × `pageH` drawn in `box` with `fit`.
 * Null when the point is outside the page (the bars around it).
 */
export function pageSpot(
  box: { left: number; top: number; width: number; height: number },
  pageW: number,
  pageH: number,
  fit: 'cover' | 'contain',
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  if (box.width <= 0 || box.height <= 0 || pageW <= 0 || pageH <= 0) return null;
  const scale = (fit === 'contain' ? Math.min : Math.max)(box.width / pageW, box.height / pageH);
  const w = pageW * scale;
  const h = pageH * scale;
  const x = (clientX - box.left - (box.width - w) / 2) / w;
  const y = (clientY - box.top - (box.height - h) / 2) / h;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}
