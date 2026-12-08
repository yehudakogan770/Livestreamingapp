// Drawing helpers shared by the lanes and the editor.

import { useEffect, useRef, useState, type RefObject } from 'react';

/** The canvas's size in CSS pixels, kept up to date; it is drawn at the screen's pixel density. */
export function useCanvasSize(ref: RefObject<HTMLCanvasElement | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ro = new ResizeObserver(() => {
      const r = c.getBoundingClientRect();
      setSize({ w: Math.round(r.width), h: Math.round(r.height) });
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** A 2D context scaled for the screen (null before the canvas has a size). */
export function context(c: HTMLCanvasElement | null, w: number, h: number): CanvasRenderingContext2D | null {
  if (!c || w <= 0 || h <= 0) return null;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const g = c.getContext('2d');
  if (!g) return null;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return g;
}

/** Redraw on every frame while `on` (the playhead). */
export function useFrames(on: boolean, draw: () => void) {
  const fn = useRef(draw);
  fn.current = draw;
  // Still: drawn after every change (its size, its notes).
  useEffect(() => {
    if (!on) fn.current();
  });
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    const loop = () => {
      fn.current();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [on]);
}

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** "C4" for 60 (Yamaha calls it C3; the screen says which). */
export function pitchName(p: number): string {
  return `${NOTE_NAMES[p % 12]}${Math.floor(p / 12) - 1}`;
}
export const isBlack = (p: number) => [1, 3, 6, 8, 10].includes(p % 12);
