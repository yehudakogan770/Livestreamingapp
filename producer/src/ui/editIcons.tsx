// Line icons for editing notes (16 × 16, currentColor), drawn like icons.tsx.

const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const Select = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M3 2.5v9l2.6-2.4 1.8 4.1 1.7-.8-1.8-4H11z" />
  </svg>
);
export const Copy = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect {...p} x="5.5" y="5.5" width="8" height="8" rx="1.2" />
    <path {...p} d="M10.5 3.2V3a1 1 0 0 0-1-1H3.5a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.3" />
  </svg>
);
export const Cut = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle {...p} cx="4.5" cy="11.5" r="2" />
    <circle {...p} cx="11.5" cy="11.5" r="2" />
    <path {...p} d="M6 10 12 2.5M10 10 4 2.5" />
  </svg>
);
export const Paste = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M10.5 3H12a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h1.5" />
    <rect {...p} x="5.5" y="1.8" width="5" height="2.6" rx="0.8" />
  </svg>
);
export const Duplicate = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect {...p} x="2" y="4.5" width="5.5" height="7" rx="1" />
    <rect {...p} x="8.5" y="4.5" width="5.5" height="7" rx="1" />
  </svg>
);
export const Up = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M4 10l4-4 4 4" />
  </svg>
);
export const Down = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M4 6l4 4 4-4" />
  </svg>
);
export const Left = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M10 4 6 8l4 4" />
  </svg>
);
export const Right = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M6 4l4 4-4 4" />
  </svg>
);
export const Quantize = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M2.5 2.5v11M8 2.5v11M13.5 2.5v11" strokeWidth={1} />
    <rect x="2.5" y="5" width="3.5" height="2.4" rx="0.5" fill="currentColor" />
    <rect x="8" y="9" width="3.5" height="2.4" rx="0.5" fill="currentColor" />
  </svg>
);
export const Humanize = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M1.5 9.5c1.5 0 1.8-4 3.3-4s1.7 6 3.2 6 1.8-4.5 3.3-4.5 1.6 2.5 3.2 2.5" />
  </svg>
);
export const SelectAll = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect {...p} x="2" y="2.5" width="12" height="11" rx="1" strokeDasharray="2 1.6" />
    <rect x="5" y="6" width="3" height="1.8" rx="0.4" fill="currentColor" />
    <rect x="8.5" y="8.5" width="3" height="1.8" rx="0.4" fill="currentColor" />
  </svg>
);
export const Velocity = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M3 13.5V8M6.3 13.5V4M9.7 13.5V9.5M13 13.5V6" />
    <path {...p} d="M1.5 13.5h13" strokeWidth={1} />
  </svg>
);
export const Close = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M4 4l8 8M12 4l-8 8" />
  </svg>
);
/** Automation lanes: a line through points. */
export const Automation = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M1.5 12.5 5 9l3.5 1.5 6-7" />
    <rect {...p} x="3.8" y="7.8" width="2.4" height="2.4" strokeWidth={1.2} />
    <rect {...p} x="7.3" y="9.3" width="2.4" height="2.4" strokeWidth={1.2} />
  </svg>
);
export const Pencil = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M10.5 2.5l3 3-8 8H2.5v-3z M9 4l3 3" />
  </svg>
);
export const Line = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M3 13 13 3" />
    <circle {...p} cx="3" cy="13" r="1.3" />
    <circle {...p} cx="13" cy="3" r="1.3" />
  </svg>
);
export const Curve = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M2 13.5C8 13.5 11 9 14 2.5" />
  </svg>
);
/** A drum roll: hits closer and closer. */
export const Roll = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M2 12.5v-3M5.5 12.5v-5M8.5 12.5V6M11 12.5V4.5M13.5 12.5V3" />
  </svg>
);
/** A glide: one note sliding up into the next. */
export const Glide = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M1.5 11.5h4c2.5 0 3-7 5.5-7h3.5" />
  </svg>
);
export const ZoomIn = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle {...p} cx="7" cy="7" r="4.5" />
    <path {...p} d="m10.4 10.4 3.6 3.6M5 7h4M7 5v4" />
  </svg>
);
export const ZoomOut = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle {...p} cx="7" cy="7" r="4.5" />
    <path {...p} d="m10.4 10.4 3.6 3.6M5 7h4" />
  </svg>
);
