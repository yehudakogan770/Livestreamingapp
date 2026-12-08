// The keys on the screen, shared by the Piano panel and the Style Creator's
// keyboard: as many keys as fit at the chosen key size (Small, Medium or
// Large, remembered on the device), every finger on its own key (chords),
// a finger sliding across the keys plays each key it reaches (a glissando),
// and a key is louder the further down it is pressed, as on a real one.

import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import * as I from './icons';
import { isBlack } from './canvas';

export type KeySize = 'small' | 'medium' | 'large';
export const KEY_SIZES: readonly [KeySize, string][] = [
  ['small', 'Small'],
  ['medium', 'Medium'],
  ['large', 'Large'],
];

const SIZE_KEY = 'lumora.producer.keySize';
const sizeListeners = new Set<() => void>();
let size: KeySize | null = null;

function readSize(): KeySize {
  if (size) return size;
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(SIZE_KEY);
  } catch {
    // Storage blocked: the default for this screen.
  }
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  size = saved === 'small' || saved === 'medium' || saved === 'large' ? saved : coarse ? 'medium' : 'small';
  return size;
}

export function setKeySize(s: KeySize) {
  size = s;
  try {
    localStorage.setItem(SIZE_KEY, s);
  } catch {
    // Not remembered, but used until the page closes.
  }
  for (const l of sizeListeners) l();
}

/** The chosen key size (the same for every set of keys on the screen). */
export function useKeySize(): KeySize {
  return useSyncExternalStore(
    (l) => {
      sizeListeners.add(l);
      return () => sizeListeners.delete(l);
    },
    readSize,
    () => 'small',
  );
}

/** Small / Medium / Large (a list on a phone, where the width is needed for the keys). */
export function KeySizeChoice({ compact = false }: { compact?: boolean }) {
  const s = useKeySize();
  if (compact)
    return (
      <select className="input keysize" aria-label="Key size" value={s} onChange={(e) => setKeySize(e.target.value as KeySize)}>
        {KEY_SIZES.map(([id, label]) => (
          <option key={id} value={id}>
            {`${label} keys`}
          </option>
        ))}
      </select>
    );
  return (
    <div className="seg" role="radiogroup" aria-label="Key size">
      {KEY_SIZES.map(([id, label]) => (
        <button key={id} className="seg__btn" role="radio" aria-checked={s === id} onClick={() => setKeySize(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** The octave buttons and the range of keys shown (C3–C4). */
export function OctaveShift({
  range,
  onLower,
  onHigher,
  canLower,
  canHigher,
}: {
  range: string;
  onLower: () => void;
  onHigher: () => void;
  canLower: boolean;
  canHigher: boolean;
}) {
  return (
    <span className="octs">
      <button className="btn btn--small keys__oct" onClick={onLower} aria-label="Lower octave" disabled={!canLower}>
        <I.ChevronLeft />
      </button>
      <span className="keys__range" aria-live="polite">
        {range}
      </span>
      <button className="btn btn--small keys__oct" onClick={onHigher} aria-label="Higher octave" disabled={!canHigher}>
        <I.ChevronRight />
      </button>
    </span>
  );
}

/**
 * How many white keys fit in `width` at `minWidth` each, between `least` and
 * `most` (keys grow to fill the width once `most` fit).
 */
export function whitesThatFit(width: number, minWidth: number, least: number, most: number): number {
  if (width <= 0) return most;
  return Math.max(least, Math.min(most, Math.floor(width / minWidth)));
}

/** The keys from white key `low`, `whites` white keys long (and the black keys between them). */
export function keysFrom(low: number, whites: number): number[] {
  const out: number[] = [];
  let w = 0;
  for (let p = low; p <= 127 && w < whites; p++) {
    if (isBlack(p)) {
      out.push(p);
      continue;
    }
    out.push(p);
    w++;
  }
  // No black key hanging past the last white one.
  while (out.length && isBlack(out[out.length - 1]!)) out.pop();
  return out;
}

/** The white key `n` white keys above (or below) white key `p`. */
export function shiftWhites(p: number, n: number): number {
  let q = p;
  const step = n < 0 ? -1 : 1;
  for (let left = Math.abs(n); left > 0; ) {
    q += step;
    if (!isBlack(q)) left--;
  }
  return q;
}

/** Velocity from where on the key it is pressed: lower is louder (40–127). */
export function velocityFrom(y: number, top: number, height: number): number {
  const f = height > 0 ? Math.max(0, Math.min(1, (y - top) / height)) : 0.5;
  return Math.round(40 + f * 87);
}

export interface KeyBedProps {
  /** The keys shown, lowest first (from keysFrom). */
  keys: number[];
  /** A key's name, shown on each C. */
  name: (p: number) => string;
  isDown: (p: number) => boolean;
  /** Keys that make the chords (the left hand), drawn darker. */
  isLeft?: (p: number) => boolean;
  /** A mark on this white key (the split point). */
  mark?: number | null;
  onDown: (p: number, velocity: number) => void;
  onUp: (p: number) => void;
  className: string;
  boxRef?: React.Ref<HTMLDivElement>;
  children?: ReactNode;
}

/**
 * The keys themselves. Each finger (pointer) is followed on its own: the bed
 * takes the pointer, and the key under it is found where it is now, so a
 * finger sliding off one key onto the next plays the next.
 */
export function KeyBed({ keys, name, isDown, isLeft, mark, onDown, onUp, className, boxRef, children }: KeyBedProps) {
  const fingers = useRef(new Map<number, number | null>());
  const held = (p: number, except: number) => {
    for (const [id, q] of fingers.current) if (id !== except && q === p) return true;
    return false;
  };
  const keyAt = (e: React.PointerEvent): { p: number; el: HTMLElement } | null => {
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const el = hit instanceof HTMLElement ? hit.closest<HTMLElement>('[data-pitch]') : null;
    if (!el || !e.currentTarget.contains(el)) return null;
    return { p: Number(el.dataset.pitch), el };
  };
  const press = (id: number, k: { p: number; el: HTMLElement } | null, y: number) => {
    fingers.current.set(id, k ? k.p : null);
    if (!k || held(k.p, id)) return;
    const r = k.el.getBoundingClientRect();
    onDown(k.p, velocityFrom(y, r.top, r.height));
  };
  const lift = (id: number) => {
    const p = fingers.current.get(id);
    fingers.current.delete(id);
    if (p !== null && p !== undefined && !held(p, id)) onUp(p);
  };
  const whites = keys.filter((p) => !isBlack(p));
  const last = keys[keys.length - 1];
  return (
    <div
      ref={boxRef}
      className={className}
      onPointerDown={(e) => {
        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // A synthetic pointer: followed without capture.
        }
        press(e.pointerId, keyAt(e), e.clientY);
      }}
      onPointerMove={(e) => {
        if (!fingers.current.has(e.pointerId)) return;
        const k = keyAt(e);
        const now = fingers.current.get(e.pointerId);
        if ((k?.p ?? null) === now) return;
        // Onto another key (a glissando), or off the keys.
        lift(e.pointerId);
        press(e.pointerId, k, e.clientY);
      }}
      onPointerUp={(e) => lift(e.pointerId)}
      onPointerCancel={(e) => lift(e.pointerId)}
      onLostPointerCapture={(e) => fingers.current.has(e.pointerId) && lift(e.pointerId)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {whites.map((p) => {
        const black = p + 1;
        const hasBlack = isBlack(black) && last !== undefined && black < last;
        return (
          <div key={p} className="key" data-pitch={p} data-down={isDown(p)} data-left={!!isLeft?.(p)} aria-label={name(p)}>
            {p % 12 === 0 && <span className="key__label">{name(p)}</span>}
            {mark === p && <span className="kb__split" title="Split point" />}
            {hasBlack && <div className="key key--black" data-pitch={black} data-down={isDown(black)} data-left={!!isLeft?.(black)} aria-label={name(black)} />}
          </div>
        );
      })}
      {children}
    </div>
  );
}
