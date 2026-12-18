// Line icons (16 × 16, currentColor).

const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const Play = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4.5 3v10l8.5-5z" fill="currentColor" />
  </svg>
);
export const Stop = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor" />
  </svg>
);
export const Rec = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="4.5" fill="currentColor" />
  </svg>
);
export const Undo = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M5 4 2.5 6.5 5 9M2.8 6.5H10a3.5 3.5 0 0 1 0 7H7" />
  </svg>
);
export const Redo = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M11 4l2.5 2.5L11 9M13.2 6.5H6a3.5 3.5 0 0 0 0 7h3" />
  </svg>
);
export const Back = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M10 3 5 8l5 5" />
  </svg>
);
export const Metronome = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M6 2h4l2.5 12h-9zM8 11l4-7" />
  </svg>
);
export const Download = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10" />
  </svg>
);
export const Plus = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M8 3v10M3 8h10" />
  </svg>
);
export const Trash = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" />
  </svg>
);
export const Keyboard = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect {...p} x="1.5" y="4" width="13" height="8" rx="1" />
    <path {...p} d="M5 4v5M8 4v5M11 4v5" />
  </svg>
);
/** A phone held upright, with an arrow turning it onto its side. */
export const Rotate = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect {...p} x="1.5" y="5.5" width="6" height="9" rx="1" />
    <path {...p} d="M3.8 12.6h1.4M4.5 2.5a8 8 0 0 1 9 6.8M11.4 8.1l2.1 1.4 1.2-2.2" />
  </svg>
);
export const Panic = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M3 6v4h2.5L9 13V3L5.5 6zM11.5 6l3 4M14.5 6l-3 4" />
  </svg>
);
export const More = () => (
  <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <circle cx="3.5" cy="8" r="1.4" />
    <circle cx="8" cy="8" r="1.4" />
    <circle cx="12.5" cy="8" r="1.4" />
  </svg>
);
export const ChevronLeft = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M10 3 5 8l5 5" />
  </svg>
);
export const ChevronRight = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="m6 3 5 5-5 5" />
  </svg>
);
/** Filled when `on` (a favorite). */
export const Star = ({ on = false }: { on?: boolean }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} fill={on ? 'currentColor' : 'none'} d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" />
  </svg>
);
export const Close = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
  </svg>
);
/** The keyboard display's solid arrows (◄ ►). */
export const ArrowLeft = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M11 3.5v9L4 8z" fill="currentColor" />
  </svg>
);
export const ArrowRight = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M5 3.5v9L12 8z" fill="currentColor" />
  </svg>
);
export const Search = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle {...p} cx="7" cy="7" r="4.5" />
    <path {...p} d="m10.4 10.4 3.6 3.6" />
  </svg>
);
export const History = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9" />
    <path {...p} d="M2.3 2.2v2.6h2.6M8 5v3.2l2.2 1.4" />
  </svg>
);
