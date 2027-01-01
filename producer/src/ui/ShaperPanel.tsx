// The Mix page's Shaper panel (audio/shaper): the curve to draw (points to
// drag, a tension handle in the middle of each line, steps painted on the
// grid), with a line that moves along it while the song plays; its presets,
// length, grid, retrigger and band; and its knobs (each can be MIDI-learned).

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { SectionId, ShaperFx, ShaperPoint, Style, Track } from '../model';
import { PART_NAMES } from '../model';
import { transport } from '../play/transport';
import { useApp } from '../store/state';
import { KICK_KEYS, KICK_SOURCE } from '../audio/mixFx';
import {
  SHAPER_BANDS,
  SHAPER_BAND_NAMES,
  SHAPER_GRIDS,
  SHAPER_GRID_NAMES,
  SHAPER_LENGTHS,
  SHAPER_LENGTH_NAMES,
  SHAPER_PRESETS,
  SHAPER_RANGES,
  SHAPER_RETRIGGERS,
  SHAPER_RETRIGGER_NAMES,
  DEFAULT_SHAPER,
  shaperCurveAt,
  shaperGridQn,
  shaperLengthQn,
  tidyPoints,
  withShaperPreset,
} from '../audio/shaper/settings';
import { useSize } from './sdControls';
import { Knob, Power, type KnobSpec } from './mixerControls';
import './shaper.css';

type OnFx = (v: ShaperFx, merge?: string) => void;

/** True when the trigger part plays a note in `section` (with none, the Shaper restarts with the bar instead). */
function triggerPlays(style: Style, source: string, section: SectionId): boolean {
  const notes = style.sections[section]?.notes ?? {};
  if (source !== KICK_SOURCE) return (notes[source] ?? []).length > 0;
  return style.tracks.some((t) => t.part.startsWith('rhythm') && (notes[t.id] ?? []).some((n) => KICK_KEYS.has(n.pitch)));
}

const NO_NOTES = ' (no notes here — restarts each bar)';

const trimNum = (x: number, d: number) => Number(x.toFixed(d)).toString();
const fmtPct = (v: number) => `${Math.round(v * 100)}%`;
const fmtHz = (v: number) => (v >= 1000 ? `${trimNum(v / 1000, 2)} kHz` : `${Math.round(v)} Hz`);

const K = {
  depth: { min: 0, max: 1, def: DEFAULT_SHAPER.depth, fmt: fmtPct },
  smooth: {
    min: SHAPER_RANGES.smooth[0],
    max: SHAPER_RANGES.smooth[1],
    def: DEFAULT_SHAPER.smooth,
    fmt: (v: number) => (v < 0.05 ? 'Off' : `${trimNum(v, 1)} ms`),
  },
  filter: { min: 0, max: 1, def: 0, fmt: (v: number) => (v < 0.005 ? 'Off' : fmtPct(v)) },
  cutoff: { min: SHAPER_RANGES.cutoff[0], max: SHAPER_RANGES.cutoff[1], def: DEFAULT_SHAPER.cutoff, log: true, fmt: fmtHz },
  pan: { min: 0, max: 1, def: 0, fmt: (v: number) => (v < 0.005 ? 'Off' : fmtPct(v)) },
  split: { min: SHAPER_RANGES.split[0], max: SHAPER_RANGES.split[1], def: DEFAULT_SHAPER.split, log: true, fmt: fmtHz },
} satisfies Record<string, KnobSpec>;

export function ShaperPanel({ style, track, fx, color, onChange }: { style: Style; track: Track; fx: ShaperFx; color: string; onChange: OnFx }) {
  const sources = style.tracks.filter((t) => t.id !== track.id);
  const sourceKnown = fx.source === KICK_SOURCE || sources.some((t) => t.id === fx.source);
  const section = useApp().ui.section;
  const silent = sourceKnown && !triggerPlays(style, fx.source, section);
  const heard = (id: string) => (silent && id === fx.source ? NO_NOTES : '');
  const on = (patch: Partial<ShaperFx>, merge?: string) => onChange({ ...fx, ...patch, on: true }, merge);
  const knob = (key: keyof typeof K, label: string, disabled = false) => (
    <div className="shp__knob" data-learn={`shaper.${track.part}.${key}`}>
      <Knob label={label} value={fx[key]} spec={K[key]} color={color} disabled={disabled} onChange={(v) => on({ [key]: v }, key)} />
    </div>
  );
  return (
    <div className="mxr-fx shp" data-on={fx.on}>
      <div className="shp__bar">
        <Power on={fx.on} label="Shaper" onChange={(v) => onChange({ ...fx, on: v })} />
        <select
          className="input shp__select"
          aria-label="Shaper preset"
          value=""
          onChange={(e) => e.target.value && onChange(withShaperPreset(fx, e.target.value))}
        >
          <option value="">Shape preset…</option>
          {SHAPER_PRESETS.map((p) => (
            <option key={p.id} value={p.id} title={p.about}>
              {p.name}
            </option>
          ))}
        </select>
        <label className="shp__field">
          <span>Length</span>
          <select className="input shp__select" value={fx.length} onChange={(e) => on({ length: e.target.value as ShaperFx['length'] })}>
            {SHAPER_LENGTHS.map((l) => (
              <option key={l} value={l}>
                {SHAPER_LENGTH_NAMES[l]}
              </option>
            ))}
          </select>
        </label>
        <label className="shp__field">
          <span>Grid</span>
          <select className="input shp__select" value={fx.grid} onChange={(e) => on({ grid: e.target.value as ShaperFx['grid'] })}>
            {SHAPER_GRIDS.map((g) => (
              <option key={g} value={g}>
                {SHAPER_GRID_NAMES[g]}
              </option>
            ))}
          </select>
        </label>
        <label className="shp__field">
          <span>Band</span>
          <select className="input shp__select" value={fx.band} onChange={(e) => on({ band: e.target.value as ShaperFx['band'] })}>
            {SHAPER_BANDS.map((b) => (
              <option key={b} value={b}>
                {SHAPER_BAND_NAMES[b]}
              </option>
            ))}
          </select>
        </label>
        <label className="shp__field">
          <span>Restart</span>
          <select className="input shp__select" value={fx.retrigger} onChange={(e) => on({ retrigger: e.target.value as ShaperFx['retrigger'] })}>
            {SHAPER_RETRIGGERS.map((r) => (
              <option key={r} value={r}>
                {SHAPER_RETRIGGER_NAMES[r]}
              </option>
            ))}
          </select>
        </label>
        {fx.retrigger === 'note' && (
          <label className="shp__field">
            <span>Part</span>
            <select className="input shp__select" value={fx.source} onChange={(e) => on({ source: e.target.value })}>
              {!sourceKnown && <option value={fx.source}>Part removed (restarts each bar)</option>}
              <option value={KICK_SOURCE}>{`The kick (drum parts)${heard(KICK_SOURCE)}`}</option>
              {sources.map((t) => (
                <option key={t.id} value={t.id}>
                  {`${t.name === PART_NAMES[t.part] ? t.name : `${PART_NAMES[t.part]}: ${t.name}`}${heard(t.id)}`}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="shp__main">
        <ShaperCurve style={style} track={track} fx={fx} color={color} onPoints={(points, merge) => on({ points }, merge)} />
        <div className="shp__knobs" role="group" aria-label="Shaper knobs">
          {knob('depth', 'Depth')}
          {knob('smooth', 'Smooth')}
          {knob('filter', 'Filter')}
          {knob('cutoff', 'Cutoff', fx.filter <= 0)}
          {knob('pan', 'Left–right')}
          {knob('split', 'Split', fx.band === 'full')}
        </div>
      </div>
    </div>
  );
}

// ---- The curve -------------------------------------------------------------------------

const PAD = 6;
const GRID = '#26262b';
const BEAT = '#34343b';
const BAR = '#4a4a52';

/** How near (px) a point or handle must be to take it: more on a touch screen. */
const reach = () => (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 16 : 9);

type Grab = { kind: 'point'; i: number } | { kind: 'tension'; i: number; y: number; c: number } | { kind: 'paint' } | null;

/** Points with the stretch from a to b set flat at y (a step), what was there taken out. */
function paint(points: readonly ShaperPoint[], a: number, b: number, y: number): ShaperPoint[] {
  const left = shaperCurveAt(points, Math.max(0, a - 1e-6));
  const right = shaperCurveAt(points, Math.min(1, b + 1e-6));
  const keep = points.filter((p) => p.x < a - 1e-9 || p.x > b + 1e-9);
  const add: ShaperPoint[] = [];
  if (a > 0) add.push({ x: a, y: left, c: 0 });
  add.push({ x: a, y, c: 0 }, { x: b, y, c: 0 });
  if (b < 1) add.push({ x: b, y: right, c: 0 });
  // Points left of the step first, then the step, then the rest (equal x keep this order).
  return tidyPoints([...keep.filter((p) => p.x < a), ...add, ...keep.filter((p) => p.x > b)]);
}

function ShaperCurve({
  style,
  track,
  fx,
  color,
  onPoints: send,
}: {
  style: Style;
  track: Track;
  fx: ShaperFx;
  color: string;
  onPoints: (p: ShaperPoint[], merge?: string) => void;
}) {
  const [box, size] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mode, setMode] = useState<'points' | 'steps'>('points');
  const [playing, setPlaying] = useState(() => transport.isPlaying());
  const grab = useRef<Grab>(null);
  const live = useRef(fx.points);
  live.current = fx.points;
  // Kept at once, so a drag's next move sees the points it just made.
  const onPoints = (p: ShaperPoint[], merge?: string) => {
    live.current = p;
    send(p, merge);
  };
  useEffect(() => transport.subscribe(() => setPlaying(transport.isPlaying())), []);

  const barQn = (style.beatsPerBar * 4) / style.beatUnit;
  const lenQn = shaperLengthQn(fx.length, barQn);
  const step = shaperGridQn(fx.grid) / lenQn;
  const W = size.w;
  const H = size.h;
  const px = (x: number) => PAD + x * (W - 2 * PAD);
  const py = (y: number) => PAD + (1 - y) * (H - 2 * PAD);
  const ux = (x: number) => Math.max(0, Math.min(1, (x - PAD) / Math.max(1, W - 2 * PAD)));
  const uy = (y: number) => Math.max(0, Math.min(1, 1 - (y - PAD) / Math.max(1, H - 2 * PAD)));
  const snap = (x: number) => Math.max(0, Math.min(1, Math.round(x / step) * step));

  const draw = () => {
    const c = canvas.current;
    if (!c || W === 0 || H === 0) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    // The grid: its steps, the beats and the bars.
    const lines = Math.round(1 / step);
    if (lines <= 256) {
      for (let i = 0; i <= lines; i++) {
        const q = i * step * lenQn;
        const isBar = Math.abs(q / barQn - Math.round(q / barQn)) < 1e-6;
        const isBeat = Math.abs(q - Math.round(q)) < 1e-6;
        g.strokeStyle = isBar ? BAR : isBeat ? BEAT : GRID;
        g.beginPath();
        const x = Math.round(px(i * step)) + 0.5;
        g.moveTo(x, PAD);
        g.lineTo(x, H - PAD);
        g.stroke();
      }
    }
    g.strokeStyle = GRID;
    for (const y of [0.25, 0.5, 0.75]) {
      g.beginPath();
      g.moveTo(PAD, Math.round(py(y)) + 0.5);
      g.lineTo(W - PAD, Math.round(py(y)) + 0.5);
      g.stroke();
    }
    // The curve.
    const pts = live.current;
    const n = Math.max(64, Math.round(W - 2 * PAD));
    const path: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const x = i / n;
      path.push([px(x), py(shaperCurveAt(pts, x))]);
    }
    // Steps drawn straight up and down.
    const line: [number, number][] = [];
    let k = 0;
    for (const [x, y] of path) {
      while (k < pts.length && px(pts[k]!.x) <= x) {
        line.push([px(pts[k]!.x), py(pts[k]!.y)]);
        k++;
      }
      line.push([x, y]);
    }
    g.globalAlpha = 0.16;
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(PAD, H - PAD);
    for (const [x, y] of line) g.lineTo(x, y);
    g.lineTo(W - PAD, H - PAD);
    g.fill();
    g.globalAlpha = fx.on ? 1 : 0.45;
    g.strokeStyle = color;
    g.lineWidth = 2;
    g.beginPath();
    line.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
    g.globalAlpha = 1;
    // Tension handles (hollow) and points.
    g.lineWidth = 1.5;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      if (b.x - a.x < 0.02 || Math.abs(b.y - a.y) < 0.02) continue;
      const mx = (a.x + b.x) / 2;
      g.strokeStyle = '#d8d8de';
      g.beginPath();
      g.arc(px(mx), py(shaperCurveAt(pts, mx)), 3.5, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = '#f2f2f4';
    for (const p of pts) {
      g.beginPath();
      g.arc(px(p.x), py(p.y), 4, 0, Math.PI * 2);
      g.fill();
    }
    // Where the song is in the curve.
    const at = playing ? transport.shaperPhase(track.id) : null;
    // Where it is, for the checks in a browser.
    if (box.current) box.current.dataset.phase = at ? at.phase.toFixed(3) : '';
    if (at) {
      const x = Math.round(px(at.phase)) + 0.5;
      g.strokeStyle = '#f2f2f4';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x, PAD);
      g.lineTo(x, H - PAD);
      g.stroke();
      g.fillStyle = '#f2f2f4';
      g.beginPath();
      g.arc(x, py(at.value), 3, 0, Math.PI * 2);
      g.fill();
    }
  };

  useEffect(() => {
    if (!playing) {
      draw();
      return;
    }
    let raf = 0;
    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  });

  const local = (e: ReactPointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const paintAt = (x: number, y: number) => {
    const a = Math.min(1 - step, Math.floor(ux(x) / step) * step);
    onPoints(paint(live.current, Math.max(0, a), Math.min(1, a + step), Math.round(uy(y) * 100) / 100), 'points');
  };
  const down = (e: ReactPointerEvent) => {
    if (e.button !== 0 || W === 0) return;
    const [x, y] = local(e);
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const pts = live.current;
    let best = -1;
    let bestD = reach();
    pts.forEach((p, i) => {
      const d = Math.hypot(px(p.x) - x, py(p.y) - y);
      if (d < bestD) ((best = i), (bestD = d));
    });
    if (best >= 0) {
      grab.current = { kind: 'point', i: best };
      return;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      if (b.x - a.x < 0.02 || Math.abs(b.y - a.y) < 0.02) continue;
      const mx = (a.x + b.x) / 2;
      if (Math.hypot(px(mx) - x, py(shaperCurveAt(pts, mx)) - y) < reach() - 1) {
        grab.current = { kind: 'tension', i, y, c: a.c };
        return;
      }
    }
    if (mode === 'steps') {
      grab.current = { kind: 'paint' };
      paintAt(x, y);
      return;
    }
    // A new point where clicked (on the grid unless Shift is held), picked up to drag.
    const nx = e.shiftKey ? ux(x) : snap(ux(x));
    const ny = uy(y);
    const at = pts.findIndex((p) => p.x > nx);
    const i = at < 0 ? pts.length - 1 : Math.max(1, at);
    const next = [...pts.slice(0, i), { x: nx, y: ny, c: 0 }, ...pts.slice(i)];
    grab.current = { kind: 'point', i };
    onPoints(next, 'points');
  };
  const move = (e: ReactPointerEvent) => {
    const gr = grab.current;
    if (!gr) return;
    const [x, y] = local(e);
    const pts = live.current;
    if (gr.kind === 'paint') {
      paintAt(x, y);
      return;
    }
    if (gr.kind === 'tension') {
      const a = pts[gr.i];
      const b = pts[gr.i + 1];
      if (!a || !b) return;
      const dir = b.y > a.y ? 1 : -1;
      const c = Math.max(-1, Math.min(1, gr.c + (dir * (y - gr.y)) / 80));
      onPoints(
        pts.map((p, i) => (i === gr.i ? { ...p, c: Math.round(c * 100) / 100 } : p)),
        'tension',
      );
      return;
    }
    const i = gr.i;
    const p = pts[i];
    if (!p) return;
    const end = i === 0 || i === pts.length - 1;
    const lo = i > 0 ? pts[i - 1]!.x : 0;
    const hi = i < pts.length - 1 ? pts[i + 1]!.x : 1;
    const nx = end ? p.x : Math.max(lo, Math.min(hi, e.shiftKey ? ux(x) : snap(ux(x))));
    const ny = Math.round(uy(y) * 1000) / 1000;
    onPoints(
      pts.map((q, j) => (j === i ? { ...q, x: Math.round(nx * 10000) / 10000, y: ny } : q)),
      'points',
    );
  };
  const up = () => {
    if (!grab.current) return;
    grab.current = null;
    onPoints(tidyPoints(live.current), 'points');
  };
  const dbl = (e: ReactMouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const pts = live.current;
    const i = pts.findIndex((p, j) => j > 0 && j < pts.length - 1 && Math.hypot(px(p.x) - x, py(p.y) - y) < reach());
    if (i > 0) onPoints(pts.filter((_, j) => j !== i));
  };
  const tool = (label: string, title: string, f: (p: ShaperPoint[]) => ShaperPoint[]) => (
    <button className="btn btn--small" title={title} onClick={() => onPoints(tidyPoints(f(live.current)))}>
      {label}
    </button>
  );
  return (
    <div className="shp__curve">
      <div
        className="shp__canvas"
        ref={box}
        data-mode={mode}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={dbl}
        role="img"
        aria-label={`Shaper curve over ${SHAPER_LENGTH_NAMES[fx.length]}: drag the points; drag a hollow handle to bend a line; double-click a point to remove it`}
      >
        <canvas ref={canvas} />
      </div>
      <div className="shp__tools">
        <div className="seg shp__seg" role="radiogroup" aria-label="Draw">
          <button
            className="seg__btn"
            role="radio"
            aria-checked={mode === 'points'}
            title="Click to add a point, drag points and handles"
            onClick={() => setMode('points')}
          >
            Points
          </button>
          <button
            className="seg__btn"
            role="radio"
            aria-checked={mode === 'steps'}
            title="Click or drag across the grid to paint flat steps (gates)"
            onClick={() => setMode('steps')}
          >
            Steps
          </button>
        </div>
        {tool('Flip', 'Turn the curve upside down', (p) => p.map((q) => ({ ...q, y: 1 - q.y })))}
        {tool('Reverse', 'Play the curve backward', (p) => p.map((q, i) => ({ x: 1 - q.x, y: q.y, c: -(p[i - 1]?.c ?? 0) })).reverse())}
        {tool('Clear', 'Back to a flat line at full', () => [
          { x: 0, y: 1, c: 0 },
          { x: 1, y: 1, c: 0 },
        ])}
        <span className="shp__hint">Shift: off the grid. Double-click a point to remove it.</span>
      </div>
    </div>
  );
}
