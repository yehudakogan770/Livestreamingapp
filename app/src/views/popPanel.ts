import { useEffect, useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

/**
 * A card's full controls, opened over the page at full size just under (or
 * over) its one-line row: squeezed into the room under the switcher they
 * were tiny and scrolled. Closes on a click outside or Escape (a dialog
 * opened from the panel keeps it open behind it).
 */
export function usePopPanel(
  open: boolean,
  setOpen: (v: boolean) => void,
  row: RefObject<HTMLElement | null>,
  pop: RefObject<HTMLElement | null>,
  has: boolean,
) {
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' });
  useLayoutEffect(() => {
    if (!open || !has) return;
    const put = () => {
      const box = row.current?.getBoundingClientRect();
      const h = pop.current?.offsetHeight ?? 0;
      if (!box) return;
      // The window's text size zooms the page: measure in its own pixels.
      const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      const r = { left: box.left / z, top: box.top / z, bottom: box.bottom / z, width: box.width / z };
      const vw = window.innerWidth / z;
      const vh = window.innerHeight / z;
      const width = Math.max(r.width, 340);
      const left = Math.min(Math.max(8, r.left), vw - width - 8);
      const below = vh - r.bottom - 12;
      const top = h <= below || below >= r.top ? r.bottom + 4 : Math.max(8, r.top - 4 - h);
      setPlace({ top, left, width, maxHeight: vh - top - 8 });
    };
    put();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(put);
    if (pop.current) ro?.observe(pop.current);
    window.addEventListener('resize', put);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', put);
    };
  }, [open, has, row, pop]);
  useEffect(() => {
    if (!open) return;
    const dialogUp = () => !!document.querySelector('.modal');
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (dialogUp() || pop.current?.contains(t) || row.current?.contains(t)) return;
      setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !dialogUp() && setOpen(false);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
    };
  }, [open, setOpen, row, pop]);
  return place;
}
