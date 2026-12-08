// The note editor: a piano roll for instruments, a grid of named rows for
// drums. Click an empty spot to add a note (drag to make it longer), drag a
// note to move it, drag its right edge to change its length, double-click or
// right-click it to remove it (a drum hit: click it once), Delete removes the chosen notes. The mouse
// wheel scrolls up and down; Ctrl + wheel zooms. With fingers: tap to add,
// tap a note to remove it, drag a note to move it, drag the names or keys on
// the left to scroll. On a narrow screen it shows a bar or two at a time.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Note, Track } from '../model';
import { PART_COLOR, newId, sectionTicks, barTicks } from '../model';
import { getState, setNotes, useApp } from '../store/state';
import { transport } from '../play/transport';
import { context, isBlack, pitchName, useCanvasSize, useFrames } from './canvas';
import { DRUM_KEYS, drumName } from './drums';
import { usePosition } from './TopBar';
import { useTouch } from './layout';
import * as I from './icons';

const KEYS_W = 64;

/** The undo key of a note's drawing and sizing (one undo step together). */
export const noteMerge = (id: string) => `edit-${id}`;
const EDGE = 6;

type Drag =
  | { kind: 'move'; ids: Set<string>; fromTick: number; fromRow: number; orig: Note[] }
  | { kind: 'size'; id: string; orig: Note }
  | { kind: 'new'; id: string; start: number }
  | { kind: 'box'; x0: number; y0: number; x1: number; y1: number };

export function PianoRoll({ track }: { track: Track }) {
  const { style, ui } = useApp();
  const ref = useRef<HTMLCanvasElement>(null);
  const { w, h } = useCanvasSize(ref);
  const pos = usePosition();
  const drums = track.part.startsWith('rhythm');
  const sec = style!.sections[ui.section]!;
  const notes = useMemo(() => sec.notes[track.id] ?? [], [sec, track.id]);
  const len = sectionTicks(style!, sec);
  const bar = barTicks(style!);
  const beat = bar / style!.beatsPerBar;
  const [sel, setSel] = useState<Set<string>>(new Set());
  const touch = useTouch();
  const [rowH, setRowH] = useState(drums ? (touch ? 28 : 20) : touch ? 20 : 12);
  const [lastLen, setLastLen] = useState(drums ? 60 : 240);
  const drag = useRef<Drag | null>(null);
  const [, repaint] = useState(0);

  // Rows: drums by name (the kit's keys plus any used), instruments by pitch (high at the top).
  const rows = useMemo(() => {
    if (!drums) return Array.from({ length: 88 }, (_, i) => 108 - i);
    const used = new Set(notes.map((n) => n.pitch));
    const list = DRUM_KEYS.map((k) => k.pitch);
    for (const p of used) if (!list.includes(p)) list.push(p);
    return list;
  }, [drums, notes]);
  const rowOf = (p: number) => rows.indexOf(p);

  // Scroll to the notes (or around middle C) when opened.
  const [scroll, setScroll] = useState(() => {
    if (drums) return 0;
    const ps = notes.map((n) => n.pitch);
    const mid = ps.length ? Math.round((Math.min(...ps) + Math.max(...ps)) / 2) : 60;
    return Math.max(0, (108 - mid) * 12 - 120);
  });

  const gridW = Math.max(1, w - KEYS_W);
  // The bars shown: all of them when there is room, otherwise a page at a time.
  const shown = gridW / sec.bars >= 160 ? sec.bars : Math.max(1, Math.min(sec.bars, Math.floor(gridW / 200)));
  const [page, setPage] = useState(0);
  const first = Math.min(page, Math.max(0, sec.bars - shown));
  const from = first * bar;
  const span = shown * bar;
  const x = (t: number) => KEYS_W + ((t - from) / span) * gridW;
  const tAt = (px: number) => from + ((px - KEYS_W) / gridW) * span;
  const y = (row: number) => row * rowH - scroll;
  const rowAt = (py: number) => Math.floor((py + scroll) / rowH);
  const snap = (t: number) => (ui.grid > 0 ? Math.round(t / ui.grid) * ui.grid : Math.round(t));
  const snapDown = (t: number) => (ui.grid > 0 ? Math.floor(t / ui.grid) * ui.grid : Math.round(t));

  const write = (fn: (ns: Note[]) => Note[], merge?: string) => setNotes(getState().ui.section, track.id, fn, merge);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel.size) {
        e.preventDefault();
        write((ns) => ns.filter((n) => !sel.has(n.id)));
        setSel(new Set());
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSel(new Set(notes.map((n) => n.id)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useFrames(pos.state !== 'stopped' || drag.current !== null, () => {
    const g = context(ref.current, w, h);
    if (!g) return;
    g.fillStyle = '#1d1d21';
    g.fillRect(0, 0, w, h);
    const firstRow = Math.max(0, Math.floor(scroll / rowH));
    const last = Math.min(rows.length - 1, Math.ceil((scroll + h) / rowH));
    // Rows.
    for (let r = firstRow; r <= last; r++) {
      const p = rows[r]!;
      const ry = y(r);
      g.fillStyle = !drums && isBlack(p) ? '#1a1a1d' : r % 2 && drums ? '#212126' : '#232328';
      g.fillRect(KEYS_W, ry, gridW, rowH);
      g.fillStyle = '#2b2b31';
      g.fillRect(KEYS_W, ry + rowH - 1, gridW, 1);
      // Keys / names.
      g.fillStyle = drums ? '#2a2a2f' : isBlack(p) ? '#2a2a2f' : '#d9d9dc';
      g.fillRect(0, ry, KEYS_W - 1, rowH - 1);
      if (drums || p % 12 === 0 || rowH >= 16) {
        g.fillStyle = drums || isBlack(p) ? '#c9c9cf' : '#38383e';
        g.font = '11px "Inter Variable", system-ui';
        g.textBaseline = 'middle';
        g.fillText(drums ? drumName(p) : pitchName(p), 6, ry + rowH / 2, KEYS_W - 10);
      }
    }
    // Beats and bars.
    const step = ui.grid > 0 && (ui.grid / span) * gridW > 6 ? ui.grid : beat;
    for (let t = from; t <= from + span + 1; t += step) {
      g.fillStyle = t % bar === 0 ? '#4a4a52' : t % beat === 0 ? '#34343b' : '#2a2a30';
      g.fillRect(Math.round(x(t)), 0, 1, h);
    }
    // Notes.
    const color = PART_COLOR[track.part];
    for (const n of notes) {
      const r = rowOf(n.pitch);
      if (r < firstRow - 1 || r > last + 1 || n.start + n.length < from || n.start > from + span) continue;
      const nx = x(n.start);
      const nw = Math.max(3, x(n.start + n.length) - nx);
      const ny = y(r) + 1;
      g.globalAlpha = 0.45 + (n.velocity / 127) * 0.55;
      g.fillStyle = color;
      g.fillRect(nx, ny, nw - 1, rowH - 3);
      g.globalAlpha = 1;
      if (sel.has(n.id)) {
        g.strokeStyle = '#ffffff';
        g.lineWidth = 1.5;
        g.strokeRect(nx + 0.75, ny + 0.75, nw - 2.5, rowH - 4.5);
      }
    }
    const d = drag.current;
    if (d?.kind === 'box') {
      g.strokeStyle = '#de6aa8';
      g.lineWidth = 1;
      g.strokeRect(Math.min(d.x0, d.x1) + 0.5, Math.min(d.y0, d.y1) + 0.5, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
    }
    // More rows than fit: a scroll bar on the right shows where the view is.
    const total = rows.length * rowH;
    if (total > h + 4) {
      const thumb = Math.max(24, (h / total) * h);
      const top = (scroll / Math.max(1, total - h)) * (h - thumb);
      g.fillStyle = 'rgba(236, 236, 239, 0.28)';
      g.fillRect(w - 5, Math.min(h - thumb, Math.max(0, top)), 4, thumb);
    }
    // Playhead.
    const p = transport.position();
    if (p.state === 'playing' && p.section === ui.section) {
      // A page at a time: turn the page with the music (not while editing).
      if (shown < sec.bars && !drag.current) {
        const playing = Math.floor(p.tick / bar);
        if (playing < first || playing >= first + shown) setPage(Math.min(playing, sec.bars - shown));
      }
      if (p.tick >= from && p.tick <= from + span) {
        g.fillStyle = '#ececef';
        g.fillRect(Math.round(x(p.tick)), 0, 1, h);
      }
    }
  });

  const hitNote = (px: number, py: number): { note: Note; edge: boolean } | null => {
    const r = rowAt(py);
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i]!;
      if (rowOf(n.pitch) !== r) continue;
      const nx = x(n.start);
      // A drum hit counts as its whole grid square (it is drawn short, as it sounds).
      const nx2 = Math.max(nx + 3, x(n.start + (drums ? Math.max(n.length, ui.grid || 120) : n.length)), drums ? nx + 14 : 0);
      if (px >= nx && px <= nx2) return { note: n, edge: !drums && px >= nx2 - EDGE };
    }
    return null;
  };

  const local = (e: React.PointerEvent | React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  const preview = (pitch: number, velocity: number) => {
    void transport.start().then((engine) => {
      const ctx = transport.ctx!;
      engine.play(track.id, track.voice, pitch, velocity, ctx.currentTime, 0.25);
    });
  };

  // A finger on the names or keys: scroll when it moves, play the row when it taps.
  const scrolling = useRef<{ y: number; from: number; moved: boolean } | null>(null);
  // A finger on a note: a tap (no move) removes it.
  const tapped = useRef<{ id: string; x: number; y: number } | null>(null);
  const maxScroll = Math.max(0, rows.length * rowH - h + 4);

  const onDown = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    const [px, py] = local(e);
    ref.current!.setPointerCapture(e.pointerId);
    const finger = e.pointerType !== 'mouse';
    if (px < KEYS_W) {
      if (finger) {
        scrolling.current = { y: py, from: scroll, moved: false };
        return;
      }
      const p = rows[rowAt(py)];
      if (p !== undefined) preview(p, 100);
      return;
    }
    tapped.current = null;
    const hit = hitNote(px, py);
    // A tap (or, for drums, a click) on a note that does not move removes it.
    if (hit && !hit.edge && (finger || drums) && !e.shiftKey) tapped.current = { id: hit.note.id, x: px, y: py };
    if (hit) {
      if (hit.edge) {
        drag.current = { kind: 'size', id: hit.note.id, orig: hit.note };
        setSel(new Set([hit.note.id]));
      } else {
        const ids = sel.has(hit.note.id) ? new Set(sel) : e.shiftKey ? new Set([...sel, hit.note.id]) : new Set([hit.note.id]);
        setSel(ids);
        drag.current = { kind: 'move', ids, fromTick: tAt(px), fromRow: rowAt(py), orig: notes.filter((n) => ids.has(n.id)) };
        preview(hit.note.pitch, hit.note.velocity);
      }
      repaint((n) => n + 1);
      return;
    }
    if (e.shiftKey) {
      drag.current = { kind: 'box', x0: px, y0: py, x1: px, y1: py };
      return;
    }
    const pitch = rows[rowAt(py)];
    if (pitch === undefined) return;
    const start = snapDown(Math.max(0, Math.min(len - 1, tAt(px))));
    // Never two drum hits on the same spot.
    if (drums && notes.some((n) => n.pitch === pitch && n.start === start)) return;
    const note: Note = { id: newId('n'), pitch, start, length: Math.min(lastLen, len - start), velocity: 100 };
    // The new note and the drag that sizes it are one undo step.
    write((ns) => [...ns, note], noteMerge(note.id));
    setSel(new Set([note.id]));
    drag.current = { kind: 'new', id: note.id, start };
    preview(pitch, 100);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const [px, py] = local(e);
    const sc = scrolling.current;
    if (sc) {
      if (Math.abs(py - sc.y) > 6) sc.moved = true;
      if (sc.moved) setScroll(Math.max(0, Math.min(maxScroll, sc.from - (py - sc.y))));
      return;
    }
    const tp = tapped.current;
    if (tp && Math.hypot(px - tp.x, py - tp.y) < 8) return;
    tapped.current = null;
    if (!d) {
      const hit = px > KEYS_W ? hitNote(px, py) : null;
      ref.current!.style.cursor = hit?.edge ? 'ew-resize' : hit ? 'grab' : 'default';
      return;
    }
    if (d.kind === 'box') {
      d.x1 = px;
      d.y1 = py;
      const t0 = tAt(Math.min(d.x0, d.x1));
      const t1 = tAt(Math.max(d.x0, d.x1));
      const r0 = rowAt(Math.min(d.y0, d.y1));
      const r1 = rowAt(Math.max(d.y0, d.y1));
      setSel(new Set(notes.filter((n) => n.start + n.length > t0 && n.start < t1 && rowOf(n.pitch) >= r0 && rowOf(n.pitch) <= r1).map((n) => n.id)));
      return;
    }
    if (d.kind === 'new' || d.kind === 'size') {
      const start = d.kind === 'new' ? d.start : d.orig.start;
      const id = d.kind === 'new' ? d.id : d.orig.id;
      const end = Math.max(start + Math.max(1, ui.grid || 30), snap(tAt(px)));
      const length = Math.min(len - start, end - start);
      setLastLen(length);
      write((ns) => ns.map((n) => (n.id === id ? { ...n, length } : n)), noteMerge(id));
      return;
    }
    const dt = snap(tAt(px) - d.fromTick);
    const dr = rowAt(py) - d.fromRow;
    write(
      (ns) =>
        ns.map((n) => {
          const o = d.orig.find((m) => m.id === n.id);
          if (!o) return n;
          const r = Math.max(0, Math.min(rows.length - 1, rowOf(o.pitch) + dr));
          return { ...n, start: Math.max(0, Math.min(len - 1, o.start + dt)), pitch: rows[r] ?? o.pitch };
        }),
      'move',
    );
  };

  const onUp = (e: React.PointerEvent) => {
    const sc = scrolling.current;
    scrolling.current = null;
    if (sc && !sc.moved && e.type === 'pointerup') {
      const p = rows[rowAt(sc.y)];
      if (p !== undefined) preview(p, 100);
    }
    const tp = tapped.current;
    tapped.current = null;
    if (tp && e.type === 'pointerup') {
      write((ns) => ns.filter((n) => n.id !== tp.id));
      setSel(new Set());
    }
    drag.current = null;
    repaint((n) => n + 1);
  };

  const remove = (e: React.MouseEvent) => {
    e.preventDefault();
    const [px, py] = local(e);
    const hit = hitNote(px, py);
    if (hit) write((ns) => ns.filter((n) => n.id !== hit.note.id));
  };

  return (
    <div
      className="roll"
      onWheel={(e) => {
        if (e.ctrlKey) {
          setRowH((v) => Math.max(8, Math.min(32, v + (e.deltaY < 0 ? 2 : -2))));
          return;
        }
        if (shown < sec.bars && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          if (Math.abs(e.deltaX) > 20) setPage(Math.max(0, Math.min(sec.bars - shown, first + Math.sign(e.deltaX))));
          return;
        }
        setScroll((s) => Math.max(0, Math.min(maxScroll, s + e.deltaY)));
      }}
    >
      {shown < sec.bars && (
        <div className="roll__pages">
          <button className="btn" aria-label="Earlier bars" disabled={first === 0} onClick={() => setPage(Math.max(0, first - shown))}>
            <I.ChevronLeft />
          </button>
          <span>{shown === 1 ? `Bar ${first + 1} of ${sec.bars}` : `Bars ${first + 1}–${first + shown} of ${sec.bars}`}</span>
          <button
            className="btn"
            aria-label="Later bars"
            disabled={first + shown >= sec.bars}
            onClick={() => setPage(Math.min(sec.bars - shown, first + shown))}
          >
            <I.ChevronRight />
          </button>
        </div>
      )}
      <div className="roll__area">
        <canvas
          ref={ref}
          tabIndex={0}
          aria-label={drums ? 'Drum editor' : 'Note editor'}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onDoubleClick={remove}
          onContextMenu={remove}
        />
      </div>
    </div>
  );
}
