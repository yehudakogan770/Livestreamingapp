// Dialogs and sheets: one place for how they behave. Escape closes the one on
// top, a tap on the dimmed screen around it closes it, the keyboard focus
// moves into it (and Tab stays inside), and when it closes the focus goes
// back to what had it before (the button that opened it).

import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';

/** Open dialogs, the newest last: only the one on top answers Escape. */
const open: object[] = [];

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Dialog behavior for an element already on the screen: Escape calls
 * `onClose`, focus moves in (to an element marked autoFocus, else the first
 * control, else the box itself) and returns when it closes.
 */
export function useDialog(box: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const me = {};
    open.push(me);
    const before = document.activeElement as HTMLElement | null;
    const el = box.current;
    if (el && !el.contains(document.activeElement)) {
      const first = el.querySelector<HTMLElement>('[autofocus], [data-autofocus]') ?? el.querySelector<HTMLElement>(FOCUSABLE);
      (first ?? el).focus({ preventScroll: true });
    }
    const key = (e: KeyboardEvent) => {
      if (open[open.length - 1] !== me) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key === 'Tab' && el) {
        const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
        if (!items.length) return;
        const first = items[0]!;
        const last = items[items.length - 1]!;
        if (e.shiftKey && (document.activeElement === first || !el.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      const i = open.indexOf(me);
      if (i >= 0) open.splice(i, 1);
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [box]);
}

/** A dialog in the middle of the screen (`sheet`: a sheet from the bottom). */
export function Dialog({
  label,
  onClose,
  children,
  sheet = false,
  className,
  style,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  sheet?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onClose);
  return (
    <div className={sheet ? 'scrim scrim--sheet' : 'scrim'} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className={className ?? (sheet ? 'sheet' : 'dialog')} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} style={style}>
        {children}
      </div>
    </div>
  );
}
