// The automation lane under the note editor: one parameter of the part at a
// time (volume, pan, the filters, reverb send, a drum part's pitch, a
// Sound Designer sound's macros, the knobs of the part's Shaper, Vocoder,
// Multiband and Transient and a granular sound's engine), drawn over the
// same bars as the notes.
//
// Pencil: click to add a point, drag to draw (a point each grid step); drag
// a point to move it; double-click or right-click a point to remove it.
// Line: drag from one place to another for a straight line between them.
// Curve: drag a stretch between two points up or down to bend it.
// Every point lands on the grid. Each drag is one undo step.

import { useMemo, useRef, useState } from 'react';
import type { AutoParam, AutoPoint, Track } from '../model';
import { PART_COLOR, barTicks, newId, sectionTicks } from '../model';
import { change, useApp } from '../store/state';
import { transport } from '../play/transport';
import { context, useCanvasSize, useFrames } from './canvas';
import { usePosition } from './TopBar';
import { useTouch } from './layout';
import { defOf, drawLine, neutralOf, setLane, tidyLane, trackParams } from '../app/automation';
import { valueAt } from '../audio/automation';
import * as E from './editIcons';

type Tool = 'pencil' | 'line' | 'curve';

type Drag =
  | { kind: 'draw'; key: string; t: number; v: number }
  | { kind: 'point'; key: string; index: number }
  | { kind: 'line'; key: string; t0: number; v0: number; t1: number; v1: number; base: AutoPoint[] }
  | { kind: 'curve'; key: string; index: number; y0: number; c0: number };

/** The parameter shown last, per part kind (kept while the page is open). */
const lastParam = new Map<string, AutoParam>();

export function AutomationLane({ track, keysW, from, span }: { track: Track; keysW: number; from: number; span: number }) {
  const { style, ui } = useApp();
  const ref = useRef<HTMLCanvasElement>(null);
  const { w, h } = useCanvasSize(ref);
  const pos = usePosition();
  const touch = useTouch();
  const params = useMemo(() => trackParams(track), [track]);
  // The part's own lanes first, then each effect's under its name.
  const groups = useMemo(() => {
    const out: [string, typeof params][] = [];
    for (const p of params) {
      const g = p.group ?? '';
      const last = out[out.length - 1];
      if (last && last[0] === g) last[1].push(p);
      else out.push([g, [p]]);
    }
    return out;
  }, [params]);
  const [param, setParamState] = useState<AutoParam>(() => {
    const p = lastParam.get(track.id);
    return p && params.some((x) => x.param === p) ? p : 'volume';
  });
  const setParam = (p: AutoParam) => {
    lastParam.set(track.id, p);
    setParamState(p);
  };
  const [tool, setTool] = useState<Tool>('pencil');
  const [shown, setShown] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const [, repaint] = useState(0);
  const sec = style!.sections[ui.section]!;
  const len = sectionTicks(style!, sec);
  const bar = barTicks(style!);
  const beat = bar / style!.beatsPerBar;
  const lanes = sec.automation?.[track.id];
  const points = useMemo(() => lanes?.[param] ?? [], [lanes, param]);
  const def = defOf(param);
  const neutral = neutralOf(track, param);
  const label = params.find((p) => p.param === param)?.label ?? def.label;

  const gridW = Math.max(1, w - keysW);
  const top = 6;
  const range = Math.max(1, h - top - 6);
  const x = (t: number) => keysW + ((t - from) / span) * gridW;
  const tAt = (px: number) => from + ((px - keysW) / gridW) * span;
  const y = (v: number) => h - 6 - v * range;
  const vAt = (py: number) => Math.max(0, Math.min(1, (h - 6 - py) / range));
  const snap = (t: number) => Math.max(0, Math.min(len, ui.grid > 0 ? Math.round(t / ui.grid) * ui.grid : Math.round(t)));
  const step = ui.grid > 0 ? ui.grid : beat / 4;

  const write = (next: AutoPoint[], key: string) => change((s) => setLane(s, ui.section, track.id, param, next), key);

  useFrames(pos.state !== 'stopped' || drag.current !== null, () => {
    const g = context(ref.current, w, h);
    if (!g) return;
    g.fillStyle = '#1d1d21';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#26262b';
    g.fillRect(0, 0, keysW - 1, h);
    // Grid: bars, beats, and the grid when there is room.
    const stepT = ui.grid > 0 && (ui.grid / span) * gridW > 6 ? ui.grid : beat;
    for (let t = from; t <= from + span + 1; t += stepT) {
      g.fillStyle = t % bar === 0 ? '#4a4a52' : t % beat === 0 ? '#34343b' : '#2a2a30';
      g.fillRect(Math.round(x(t)), 0, 1, h);
    }
    // Where the sound is left as it is.
    g.fillStyle = '#3a3a42';
    g.fillRect(keysW, Math.round(y(neutral)), gridW, 1);
    g.fillStyle = '#c9c9cf';
    g.font = '11px "Inter Variable", system-ui';
    g.textBaseline = 'middle';
    g.fillText(label, 6, 12, keysW - 10);
    if (shown) {
      g.font = '600 12px "Inter Variable", system-ui';
      g.fillStyle = '#ececef';
      g.fillText(shown, 6, 30, keysW - 10);
    }
    const color = PART_COLOR[track.part];
    const d = drag.current;
    const pts = d?.kind === 'line' ? drawLine(d.base, d.t0, d.v0, d.t1, d.v1) : points;
    if (pts.length) {
      // The line as it plays, a pixel at a time, filled under it.
      g.beginPath();
      const x0 = Math.max(keysW, x(0));
      const x1 = Math.min(w, x(len));
      g.moveTo(x0, h);
      for (let px = x0; px <= x1; px++) g.lineTo(px, y(valueAt(pts, tAt(px), neutral)));
      g.lineTo(x1, h);
      g.closePath();
      g.globalAlpha = 0.16;
      g.fillStyle = color;
      g.fill();
      g.globalAlpha = 1;
      g.beginPath();
      for (let px = x0; px <= x1; px++) {
        const py = y(valueAt(pts, tAt(px), neutral));
        if (px === x0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.strokeStyle = color;
      g.lineWidth = 1.5;
      g.stroke();
      const size = touch ? 7 : 5;
      for (const p of pts) {
        if (p.tick < from || p.tick > from + span) continue;
        g.fillStyle = '#ececef';
        g.fillRect(Math.round(x(p.tick) - size / 2), Math.round(y(p.value) - size / 2), size, size);
      }
    } else {
      g.fillStyle = '#6e6e78';
      g.fillText('Draw with the pencil or the line', keysW + 8, h / 2, gridW - 16);
    }
    const p = transport.position();
    if (p.state === 'playing' && p.section === ui.section && p.tick >= from && p.tick <= from + span) {
      g.fillStyle = '#ececef';
      g.fillRect(Math.round(x(p.tick)), 0, 1, h);
    }
  });

  const local = (e: React.PointerEvent | React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  /** The point under (px, py), if any. */
  const hitPoint = (px: number, py: number): number => {
    const reach = touch ? 12 : 7;
    let best = -1;
    let bestD = reach;
    points.forEach((p, i) => {
      const d = Math.max(Math.abs(x(p.tick) - px), Math.abs(y(p.value) - py));
      if (d <= bestD) {
        best = i;
        bestD = d;
      }
    });
    return best;
  };

  const show = (v: number) => setShown(def.show(v));

  const onDown = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    const [px, py] = local(e);
    if (px < keysW) return;
    ref.current!.setPointerCapture(e.pointerId);
    const key = `auto-${newId()}`;
    const t = snap(tAt(px));
    const v = vAt(py);
    show(v);
    if (tool === 'curve') {
      // The stretch under the pointer: from the last point at or before it to the next.
      let i = -1;
      for (let k = 0; k + 1 < points.length; k++) if (points[k]!.tick <= tAt(px) && points[k + 1]!.tick > points[k]!.tick) i = k;
      if (i >= 0 && points[i + 1]!.tick >= tAt(px)) drag.current = { kind: 'curve', key, index: i, y0: py, c0: points[i]!.curve ?? 0 };
      repaint((n) => n + 1);
      return;
    }
    if (tool === 'line') {
      drag.current = { kind: 'line', key, t0: t, v0: v, t1: t, v1: v, base: points };
      repaint((n) => n + 1);
      return;
    }
    const hit = hitPoint(px, py);
    if (hit >= 0) {
      drag.current = { kind: 'point', key, index: hit };
    } else {
      drag.current = { kind: 'draw', key, t, v };
      write(drawLine(points, t, v, t, v), key);
    }
    repaint((n) => n + 1);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const [px, py] = local(e);
    const t = snap(tAt(px));
    const v = vAt(py);
    if (d.kind === 'curve') {
      const c = Math.max(-1, Math.min(1, d.c0 + (d.y0 - py) / 60));
      // Dragging up bends the stretch toward its higher end.
      const a = points[d.index];
      const b = points[d.index + 1];
      if (!a || !b) return;
      const curve = b.value >= a.value ? -c : c;
      setShown(`Bend ${Math.round(c * 100)}`);
      write(
        points.map((p, i) => (i === d.index ? { ...p, curve } : p)),
        d.key,
      );
    } else if (d.kind === 'line') {
      d.t1 = t;
      d.v1 = v;
      show(v);
    } else if (d.kind === 'point') {
      // Kept between its neighbors, so the order (and any jump) stays.
      const lo = points[d.index - 1]?.tick ?? 0;
      const hi = points[d.index + 1]?.tick ?? len;
      const tick = Math.max(lo, Math.min(hi, t));
      show(v);
      write(
        points.map((p, i) => (i === d.index ? { ...p, tick, value: v } : p)),
        d.key,
      );
    } else {
      if (t === d.t && v === d.v) return;
      show(v);
      write(drawLine(points, d.t, d.v, t, v, step), d.key);
      d.t = t;
      d.v = v;
    }
    repaint((n) => n + 1);
  };

  const onUp = () => {
    const d = drag.current;
    if (d?.kind === 'line') write(tidyLane(drawLine(d.base, d.t0, d.v0, d.t1, d.v1), len), d.key);
    drag.current = null;
    setShown(null);
    repaint((n) => n + 1);
  };

  const remove = (e: React.MouseEvent) => {
    e.preventDefault();
    const [px, py] = local(e);
    const hit = hitPoint(px, py);
    if (hit >= 0)
      write(
        points.filter((_, i) => i !== hit),
        `auto-${newId()}`,
      );
  };

  const toolBtn = (id: Tool, name: string, hint: string, icon: React.ReactNode) => (
    <button className="btn rbar__btn" aria-pressed={tool === id} aria-label={name} title={`${name}: ${hint}`} onClick={() => setTool(id)}>
      {icon}
    </button>
  );

  return (
    <div className="roll__auto">
      <div className="auto__bar" role="toolbar" aria-label="Automation">
        <select className="input auto__param" aria-label="Automation lane" value={param} onChange={(e) => setParam(e.target.value as AutoParam)}>
          {groups.map(([group, list]) => {
            const options = list.map((p) => (
              <option key={p.param} value={p.param}>
                {lanes?.[p.param]?.length ? `${p.label} (${lanes[p.param]!.length} points)` : p.label}
              </option>
            ));
            return group ? (
              <optgroup key={group} label={group}>
                {options}
              </optgroup>
            ) : (
              options
            );
          })}
        </select>
        {toolBtn('pencil', 'Pencil', 'click to add a point, drag to draw, drag a point to move it', <E.Pencil />)}
        {toolBtn('line', 'Line', 'drag for a straight line', <E.Line />)}
        {toolBtn('curve', 'Curve', 'drag between two points to bend the line', <E.Curve />)}
        <span className="bar__grow" />
        <button
          className="btn btn--ghost btn--small"
          disabled={!points.length}
          onClick={() => write([], `auto-${newId()}`)}
          title={`Remove the ${label} lane in this section`}
        >
          Clear
        </button>
      </div>
      <div className="auto__lane">
        <canvas
          ref={ref}
          aria-label={`${label} automation`}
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
