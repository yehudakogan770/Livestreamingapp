// The Sound Designer's controls: knobs (drag up and down, Shift for fine
// steps, double-click to reset, the wheel, or type a value; a ring outside
// the knob shows how far modulation moves it), switches and pickers, in the
// keyboard display's look.

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { formatValue, fromKnob, parseValue, toKnob } from '../app/soundDesigner';

export interface KnobRange {
  min: number;
  max: number;
  default: number;
  unit: string;
  log?: boolean;
  type?: 'number' | 'int';
  /** Named steps instead of numbers. */
  names?: string[];
}

/** Pixels of drag for the whole range (ten times as many with Shift). */
const DRAG_PX = 220;
/** The knob's sweep: 270 degrees, from lower left to lower right. */
const START = 135;
const SWEEP = 270;

function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  if (to - from < 0.01) return '';
  const p = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    return `${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)}`;
  };
  return `M ${p(from)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${p(to)}`;
}

export interface KnobProps {
  label: string;
  value: number;
  range: KnobRange;
  /** `final` is true at the end of a drag (one undo step per drag). */
  onChange: (v: number, final: boolean) => void;
  /** Modulation reach either way (0-1 of the range): the ring. */
  ring?: { up: number; down: number };
  /** The modulation target (drop a source here). */
  target?: string;
  /** The parameter path (for tests and help). */
  path?: string;
  size?: 'small' | 'normal';
  title?: string;
  /** Show the value in place of the label. */
  disabled?: boolean;
  /** MIDI learn's id for this knob (right-click it, or pick it in Learn). */
  learn?: string;
  /** The name read out for a knob shown without a label (a macro, Randomize's amount). */
  name?: string;
}

export function Knob({ label, value, range, onChange, ring, target, path, size = 'normal', title, disabled, learn, name }: KnobProps) {
  const [typing, setTyping] = useState<string | null>(null);
  const drag = useRef<{ y: number; k: number; moved: boolean } | null>(null);
  const k = toKnob(range, value);
  const named = range.names;
  const shown = named ? (named[Math.round(value)] ?? '') : formatValue(range.unit, value, path ?? '');
  const d = size === 'small' ? 34 : 42;
  const c = d / 2;
  const r = c - 5;
  const angle = START + SWEEP * k;
  const zero = range.min < 0 && range.max > 0 && !range.log ? START + SWEEP * toKnob(range, 0) : START;

  const set = (nk: number, final: boolean) => {
    let v = fromKnob({ ...range, type: range.type === 'int' || named ? 'int' : 'number' }, nk);
    if (named) v = Math.round(v);
    onChange(v, final);
  };

  const down = (e: ReactPointerEvent) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = { y: e.clientY, k, moved: false };
  };
  const move = (e: ReactPointerEvent) => {
    const s = drag.current;
    if (!s) return;
    const dy = s.y - e.clientY;
    if (Math.abs(dy) < 1 && !s.moved) return;
    s.moved = true;
    const nk = Math.max(0, Math.min(1, s.k + dy / (DRAG_PX * (e.shiftKey ? 10 : 1))));
    set(nk, false);
  };
  const up = () => {
    const s = drag.current;
    drag.current = null;
    if (s?.moved) onChange(value, true);
  };
  const key = (e: ReactKeyboardEvent) => {
    const step = named ? 1 / Math.max(1, named.length - 1) : e.shiftKey ? 0.002 : 0.02;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') set(k + step, true);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') set(k - step, true);
    else if (e.key === 'Home') set(0, true);
    else if (e.key === 'End') set(1, true);
    else if (e.key === 'Enter') setTyping(shown);
    else return;
    e.preventDefault();
  };

  return (
    <div className="sd-knob" data-size={size} data-mod-target={target} data-path={path} data-learn={learn} title={title ?? `${label}: ${shown}. Drag up or down (Shift: fine), double-click to reset, Enter to type.`}>
      <div
        className="sd-knob__dial"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label || name}
        aria-valuemin={range.min}
        aria-valuemax={range.max}
        aria-valuenow={Number(value.toFixed(4))}
        aria-valuetext={shown}
        aria-disabled={disabled || undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={() => !disabled && onChange(range.default, true)}
        onWheel={(e) => {
          if (disabled || document.activeElement !== e.currentTarget) return;
          set(k + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.004 : 0.02), true);
        }}
        onKeyDown={key}
      >
        <svg width={d} height={d} viewBox={`0 0 ${d} ${d}`} aria-hidden="true">
          <path className="sd-knob__track" d={arc(c, c, r, START, START + SWEEP)} />
          <path className="sd-knob__value" d={zero <= angle ? arc(c, c, r, zero, angle) : arc(c, c, r, angle, zero)} />
          {ring && (ring.up > 0 || ring.down > 0) && (
            <path
              className="sd-knob__ring"
              d={arc(c, c, r + 3.5, Math.max(START, angle - SWEEP * ring.down), Math.min(START + SWEEP, angle + SWEEP * ring.up))}
            />
          )}
          <line className="sd-knob__pointer" x1={c + (r - 9) * Math.cos((angle * Math.PI) / 180)} y1={c + (r - 9) * Math.sin((angle * Math.PI) / 180)} x2={c + (r - 1) * Math.cos((angle * Math.PI) / 180)} y2={c + (r - 1) * Math.sin((angle * Math.PI) / 180)} />
        </svg>
      </div>
      {typing !== null ? (
        <input
          className="sd-knob__input"
          autoFocus
          aria-label={`${label} value`}
          value={typing}
          onChange={(e) => setTyping(e.target.value)}
          onBlur={() => setTyping(null)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setTyping(null);
            if (e.key !== 'Enter') return;
            let v: number | undefined;
            if (named) {
              const i = named.findIndex((n) => n.toLowerCase() === typing.trim().toLowerCase());
              v = i >= 0 ? i : parseValue('', typing);
            } else v = parseValue(range.unit, typing);
            if (v !== undefined) onChange(Math.max(range.min, Math.min(range.max, range.type === 'int' ? Math.round(v) : v)), true);
            setTyping(null);
          }}
        />
      ) : (
        <button className="sd-knob__value-text" tabIndex={-1} onClick={() => !disabled && setTyping(shown)} title="Type a value">
          {shown}
        </button>
      )}
      <span className="sd-knob__label">{label}</span>
    </div>
  );
}

/** A row of choices (the display's tabs), one chosen. */
export function Choice<T extends string | number>({ label, value, options, onChange, names }: { label: string; value: T; options: readonly T[]; onChange: (v: T) => void; names?: Partial<Record<string, string>> }) {
  return (
    <label className="sd-choice">
      <span className="sd-choice__label">{label}</span>
      <select className="input sd-choice__select" value={String(value)} onChange={(e) => onChange(options.find((o) => String(o) === e.target.value) ?? options[0]!)}>
        {options.map((o) => (
          <option key={String(o)} value={String(o)}>
            {names?.[String(o)] ?? String(o)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Switch({ label, on, onChange, title }: { label: string; on: boolean; onChange: (on: boolean) => void; title?: string }) {
  return (
    <button className="sd-switch" aria-pressed={on} title={title} onClick={() => onChange(!on)}>
      <span className="sd-switch__lamp" aria-hidden="true" />
      {label}
    </button>
  );
}

/** A titled panel of the display. */
export function Panel({ title, tools, children, className }: { title: ReactNode; tools?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`sd-panel ${className ?? ''}`}>
      <header className="sd-panel__head">
        <h3>{title}</h3>
        {tools && <div className="sd-panel__tools">{tools}</div>}
      </header>
      <div className="sd-panel__body">{children}</div>
    </section>
  );
}

/** Tabs along a panel's top. */
export function Tabs<T extends string>({ value, items, onChange, label, extra }: { value: T; items: { id: T; label: string; title?: string }[]; onChange: (v: T) => void; label: string; extra?: (id: T) => ReactNode }) {
  return (
    <div className="sd-tabs" role="tablist" aria-label={label}>
      {items.map((t) => (
        <button key={t.id} role="tab" className="sd-tab" aria-selected={t.id === value} title={t.title} onClick={() => onChange(t.id)}>
          {t.label}
          {extra?.(t.id)}
        </button>
      ))}
    </div>
  );
}

/** The size of an element, kept up to date (for the canvases). */
export function useSize<T extends HTMLElement>(): [React.RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}
