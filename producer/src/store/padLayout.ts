// How the player's keyboard saves its Multi Pad banks (formats/multipad.ts),
// learned from one of its own .pad files and kept on this device, so pads
// made in Lumora are saved for it the same way.

import { repairPadLayout, type PadLayout } from '../formats/multipad';

const KEY = 'lumora.producer.padLayout';

export interface LearnedLayout {
  layout: PadLayout;
  /** The file it was learned from. */
  from: string;
}

const listeners = new Set<() => void>();
let cached: LearnedLayout | null | undefined;

export function learnedPadLayout(): LearnedLayout | null {
  if (cached !== undefined) return cached;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { layout?: unknown; from?: unknown } | null;
    const layout = raw ? repairPadLayout(raw.layout) : null;
    cached = layout ? { layout, from: typeof raw?.from === 'string' ? raw.from.slice(0, 200) : 'a pad bank' } : null;
  } catch {
    cached = null;
  }
  return cached;
}

export function learnPadLayout(layout: PadLayout, from: string) {
  cached = { layout, from };
  try {
    localStorage.setItem(KEY, JSON.stringify(cached));
  } catch {
    // Kept until the page closes.
  }
  for (const l of listeners) l();
}

export function forgetPadLayout() {
  cached = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing kept.
  }
  for (const l of listeners) l();
}

export function onPadLayout(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
