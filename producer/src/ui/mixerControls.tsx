// The Mix page's controls shared by its panels: the knob and the on/off
// (bypass) switch.

import { useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

// ---- Knobs -----------------------------------------------------------------------------

export interface KnobSpec {
  min: number;
  max: number;
  def: number;
  log?: boolean;
  fmt: (v: number) => string;
}

const toK = (s: KnobSpec, v: number) => {
  const x = s.log ? Math.log(Math.max(v, s.min) / s.min) / Math.log(s.max / s.min) : (v - s.min) / (s.max - s.min);
  return Math.max(0, Math.min(1, x));
};
const fromK = (s: KnobSpec, k: number) => {
  const x = Math.max(0, Math.min(1, k));
  return s.log ? s.min * (s.max / s.min) ** x : s.min + (s.max - s.min) * x;
};

function arc(c: number, r: number, from: number, to: number): string {
  if (to - from < 0.5) return '';
  const p = (deg: number) => `${c + r * Math.cos((deg * Math.PI) / 180)} ${c + r * Math.sin((deg * Math.PI) / 180)}`;
  return `M ${p(from)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${p(to)}`;
}

/** A knob: drag up and down (Shift: fine), the arrow keys, double-click for its default. */
export function Knob({
  label,
  value,
  spec,
  onChange,
  disabled,
  color,
}: {
  label: string;
  value: number;
  spec: KnobSpec;
  onChange: (v: number) => void;
  disabled?: boolean;
  color?: string;
}) {
  const drag = useRef<{ y: number; k: number } | null>(null);
  const k = toK(spec, value);
  const START = 135;
  const SWEEP = 270;
  const d = 40;
  const c = d / 2;
  const r = c - 4;
  const angle = START + SWEEP * k;
  const zero = spec.min < 0 && spec.max > 0 && !spec.log ? START + SWEEP * toK(spec, 0) : START;
  const set = (nk: number) => onChange(fromK(spec, nk));
  const down = (e: ReactPointerEvent) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = { y: e.clientY, k };
  };
  const move = (e: ReactPointerEvent) => {
    const s = drag.current;
    if (!s) return;
    set(s.k + (s.y - e.clientY) / (200 * (e.shiftKey ? 8 : 1)));
  };
  const key = (e: ReactKeyboardEvent) => {
    const step = e.shiftKey ? 0.005 : 0.025;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(k + step);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(k - step);
    else if (e.key === 'Home') set(0);
    else if (e.key === 'End') set(1);
    else return;
    e.preventDefault();
  };
  const shown = spec.fmt(value);
  const rad = (angle * Math.PI) / 180;
  return (
    <div className="mxr-knob" data-disabled={disabled || undefined} title={`${label}: ${shown}. Drag up or down (Shift: fine), double-click to reset.`}>
      <div
        className="mxr-knob__dial"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={spec.min}
        aria-valuemax={spec.max}
        aria-valuenow={Number(value.toFixed(3))}
        aria-valuetext={shown}
        aria-disabled={disabled || undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => !disabled && onChange(spec.def)}
        onKeyDown={key}
      >
        <svg width={d} height={d} viewBox={`0 0 ${d} ${d}`} aria-hidden="true">
          <path className="mxr-knob__track" d={arc(c, r, START, START + SWEEP)} />
          <path className="mxr-knob__value" style={color ? { stroke: color } : undefined} d={zero <= angle ? arc(c, r, zero, angle) : arc(c, r, angle, zero)} />
          <line
            className="mxr-knob__pointer"
            x1={c + (r - 8) * Math.cos(rad)}
            y1={c + (r - 8) * Math.sin(rad)}
            x2={c + (r - 1) * Math.cos(rad)}
            y2={c + (r - 1) * Math.sin(rad)}
          />
        </svg>
      </div>
      <output className="mxr-knob__value-text">{shown}</output>
      <span className="mxr-knob__label">{label}</span>
    </div>
  );
}

/** An effect's on/off switch (bypass). */
export function Power({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button
      className="mxr-power"
      aria-pressed={on}
      title={on ? `${label} is on (click to bypass)` : `${label} is bypassed (click to turn on)`}
      onClick={() => onChange(!on)}
    >
      <span className="mxr-power__lamp" aria-hidden="true" />
      {on ? 'On' : 'Bypassed'}
    </button>
  );
}
