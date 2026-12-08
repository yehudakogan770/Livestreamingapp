// The parts of the Style Creator's Drum Setup window (Creator.tsx lays them
// out): the pages of per-key values as on the keyboard (Instrument,
// Volume/Pan/Effect, Pitch/Filter/EG), each value a data dial (the mouse
// wheel, a drag up or down, the ▲▼ buttons, the arrow keys, or a click to
// type it), and the key tools (copy, paste, reset the key, reset all).

import { useEffect, useRef, useState } from 'react';
import type { Track } from '../model';
import { noteVelocity, soundAt } from '../model';
import {
  DRUM_PARAM,
  DRUM_PARAMS,
  clampParam,
  drumValue,
  editedKeys,
  keyTone,
  parseDrumValue,
  showDrumValue,
  type DrumPage,
  type DrumParamId,
} from '../audio/drumParams';
import { transport } from '../play/transport';
import { copyKey, hasCopiedKey, pasteKey, resetAllKeys, resetKey, setDrumValue } from '../app/drumSetup';
import './drumSetup.css';

export const DRUM_PAGES: readonly [DrumPage, string][] = [
  ['instrument', 'Instrument'],
  ['mix', 'Volume/Pan/Effect'],
  ['tone', 'Pitch/Filter/EG'],
];

/** What the window says about the values the keyboard doesn't get. */
export const DRUM_FINE_PRINT =
  'Saved styles carry these settings to the keyboard as XG Drum Setup, except Alternate Group and Rcv Note Off, which Lumora plays. Chorus and DSP Depth reach the keyboard’s effects when the part’s Chorus and DSP are on.';

/**
 * Hear key `key` of `track` as it is set up (its sound and Drum Setup), on
 * the track's channel. Never recorded, even while recording.
 */
export async function auditionDrum(track: Track, key: number) {
  const engine = await transport.start();
  const sound = soundAt(track, key);
  const velocity = noteVelocity(track, key, 100);
  if (!velocity) return;
  // The kit's samples load on first use (from the device after that): wait for them, a little.
  await Promise.race([engine.ready([sound.voice]), new Promise((r) => setTimeout(r, 4000))]);
  engine.play(track.id, sound.voice, sound.pitch, velocity, engine.ctx.currentTime + 0.01, 0.6, keyTone(track, key));
}

/** Pixels of drag for one step. */
const DRAG_STEP = 5;

function Tri({ up }: { up: boolean }) {
  return (
    <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden="true">
      <path d={up ? 'M7 1 13 9H1Z' : 'M1 1H13L7 9Z'} fill="currentColor" />
    </svg>
  );
}

/**
 * One value: its name, the value as the keyboard shows it, and ▲▼. Turn it
 * with the mouse wheel or a drag up or down on the value, step it with ▲▼ or
 * the arrow keys (Page Up / Page Down: 10 at a time; Delete: back to the
 * default), or click the value and type it.
 */
export function DataDial({
  id,
  value,
  onChange,
  onDone,
  narrow,
}: {
  id: DrumParamId;
  value: number;
  onChange: (v: number) => void;
  /** After a change by hand has finished (release of ▲▼ or a drag, a typed value): to hear it. */
  onDone?: () => void;
  narrow?: boolean;
}) {
  const p = DRUM_PARAM[id];
  const [typing, setTyping] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const live = useRef({ value, onChange });
  live.current = { value, onChange };
  const set = (v: number) => {
    const c = clampParam(id, v);
    if (c !== live.current.value) live.current.onChange(c);
  };
  const step = (n: number) => set(live.current.value + n);

  // The wheel (a listener that may cancel the page's scroll).
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let acc = 0;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      acc += e.deltaMode === 1 ? e.deltaY * 34 : e.deltaY;
      // A mouse wheel's notch (100 px) is one step; a touchpad adds up.
      const n = Math.trunc(acc / 100);
      if (!n) return;
      acc -= n * 100;
      const v = live.current.value - n * (e.shiftKey ? 10 : 1);
      const c = clampParam(id, v);
      if (c !== live.current.value) live.current.onChange(c);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [id]);

  // Drag up or down on the value; a click without a drag types it.
  const drag = useRef<{ y: number; from: number; moved: boolean } | null>(null);
  const timer = useRef<{ t?: ReturnType<typeof setTimeout>; i?: ReturnType<typeof setInterval> }>({});
  const stopHold = () => {
    clearTimeout(timer.current.t);
    clearInterval(timer.current.i);
  };
  useEffect(() => stopHold, []);
  const hold = (n: number) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      step(n);
      stopHold();
      timer.current.t = setTimeout(() => (timer.current.i = setInterval(() => step(n), 70)), 420);
    },
    onPointerUp: () => {
      stopHold();
      onDone?.();
    },
    onPointerLeave: stopHold,
    onPointerCancel: stopHold,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        step(n);
      }
    },
  });

  const commit = () => {
    if (typing === null) return;
    const v = parseDrumValue(id, typing);
    setTyping(null);
    if (v !== null) {
      set(v);
      onDone?.();
    }
  };

  const edited = value !== p.def;
  const shown = showDrumValue(id, value);
  const name = narrow ? p.short : p.name;
  return (
    <div ref={box} className="ds__dial" data-edited={edited || undefined}>
      <span className="ds__name">{name}</span>
      {typing !== null ? (
        <input
          className="ds__val ds__val--typing"
          aria-label={`${p.name}: type a value`}
          autoFocus
          inputMode={id === 'pan' || id === 'keyOff' || id === 'group' ? 'text' : 'numeric'}
          value={typing}
          onChange={(e) => setTyping(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              e.stopPropagation();
              setTyping(null);
            }
          }}
        />
      ) : (
        <div
          className="ds__val"
          role="spinbutton"
          tabIndex={0}
          aria-label={p.name}
          aria-valuemin={p.min}
          aria-valuemax={p.max}
          aria-valuenow={value}
          aria-valuetext={shown}
          title={`${p.name}: drag, scroll or type`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            drag.current = { y: e.clientY, from: value, moved: false };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || !e.buttons) return;
            const n = Math.round((d.y - e.clientY) / DRAG_STEP);
            if (n !== 0) d.moved = true;
            if (d.moved) set(d.from + n);
          }}
          onPointerUp={() => {
            const d = drag.current;
            drag.current = null;
            if (!d) return;
            if (d.moved) onDone?.();
            else setTyping(shown);
          }}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={(e) => {
            const k = e.key;
            if (k === 'ArrowUp' || k === 'ArrowRight') step(1);
            else if (k === 'ArrowDown' || k === 'ArrowLeft') step(-1);
            else if (k === 'PageUp') step(10);
            else if (k === 'PageDown') step(-10);
            else if (k === 'Home') set(p.min);
            else if (k === 'End') set(p.max);
            else if (k === 'Delete' || k === 'Backspace') set(p.def);
            else if (k === 'Enter') setTyping(shown);
            else return;
            e.preventDefault();
          }}
        >
          {shown}
        </div>
      )}
      <span className="ds__steps">
        <button aria-label={`${p.name}: down`} disabled={value <= p.min} {...hold(-1)}>
          <Tri up={false} />
        </button>
        <button aria-label={`${p.name}: up`} disabled={value >= p.max} {...hold(1)}>
          <Tri up />
        </button>
      </span>
    </div>
  );
}

/** The values of one page for key `note` of `track`. */
export function DrumDials({ track, note, page, onDone, narrow }: { track: Track; note: number; page: DrumPage; onDone?: () => void; narrow?: boolean }) {
  const params = DRUM_PARAMS.filter((p) => p.page === page);
  const dial = (id: DrumParamId, short?: boolean) => (
    <DataDial
      key={id}
      id={id}
      value={drumValue(track, note, id)}
      onChange={(v) => setDrumValue(track.id, note, id, v)}
      onDone={onDone}
      narrow={narrow || short}
    />
  );
  const groups = [...new Set(params.map((p) => p.group).filter((g): g is string => !!g))];
  if (groups.length) {
    // Pitch, Filter and EG, each a heading over its two values (as on the keyboard).
    return (
      <div className="ds__groups" style={{ ['--ds-cols' as string]: groups.length }}>
        {groups.map((g) => (
          <section key={g} className="ds__group" aria-label={g}>
            <h3 className="ds__ghead">{g}</h3>
            <div className="ds__dials" style={{ ['--ds-cols' as string]: 2 }}>
              {params.filter((p) => p.group === g).map((p) => dial(p.id, true))}
            </div>
          </section>
        ))}
      </div>
    );
  }
  return (
    <div className="ds__dials" data-page={page} style={{ ['--ds-cols' as string]: params.length }}>
      {params.map((p) => dial(p.id))}
    </div>
  );
}

/**
 * Copy, Paste, Reset Key and Reset All for key `note` of `track`. Reset All
 * asks first (through `confirm`).
 */
export function DrumKeyTools({
  track,
  note,
  noteName,
  confirm,
  toast,
}: {
  track: Track;
  note: number;
  noteName: string;
  confirm: (text: string, yes: string, onYes: () => void) => void;
  toast: (text: string) => void;
}) {
  const [copied, setCopied] = useState(hasCopiedKey());
  const edited = editedKeys(track);
  return (
    <div className="ds__tools" role="group" aria-label="Key settings">
      <button
        className="sc__btn"
        onClick={() => {
          copyKey(track, note);
          setCopied(true);
          toast(`${noteName} settings copied`);
        }}
      >
        Copy
      </button>
      <button
        className="sc__btn"
        disabled={!copied}
        onClick={() => {
          if (pasteKey(track.id, note)) toast(`Pasted onto ${noteName}`);
        }}
      >
        Paste
      </button>
      <button className="sc__btn" disabled={!edited.includes(note)} onClick={() => resetKey(track.id, note)}>
        Reset Key
      </button>
      <button
        className="sc__btn"
        disabled={!edited.length}
        onClick={() =>
          confirm(`Set all ${edited.length === 1 ? 'the edited key' : `${edited.length} edited keys`} back to the kit's own settings?`, 'Reset All', () =>
            resetAllKeys(track.id),
          )
        }
      >
        Reset All
      </button>
    </div>
  );
}
