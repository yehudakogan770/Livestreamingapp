// The Sound Designer's live pictures: the oscillator's wave (a wavetable as a
// stack of its frames), the filter's response curve (drag it: across for the
// cutoff, up and down for the resonance), envelopes with handles to drag, an
// LFO's shape (drawn by hand when it is a custom one), and the output's
// oscilloscope, spectrum and level meter.

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { formantFreqs } from '../audio/synth/play';
import { lfoCycle } from '../audio/synth/mod';
import { baseCutoff, type Filter, type Lfo, type Osc } from '../audio/synth/patch';
import type { Adsr } from '../audio/voice';
import { series } from '../audio/synth/waves';
import { cycleOf, tableCycle, wavetable } from '../audio/synth/wavetables';
import { useSize } from './sdControls';

const GREEN = '#6cc634';
const GRID = '#2d2d2f';
const DIM = '#515859';
const INK3 = '#8c9393';
const MOD = '#e0a43a';

/** A canvas the size of its box (sharp on high-density screens), redrawn when `deps` change. */
function useCanvas(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const [box, size] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c || size.w === 0 || size.h === 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    draw(g, size.w, size.h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, ...deps]);
  return { box, canvas, size };
}

function line(g: CanvasRenderingContext2D, pts: [number, number][], color: string, width = 1.5) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
}

// ---- Granular ---------------------------------------------------------------------------

/**
 * The granular engine's sound: its waveform, the play position (a line) and
 * the spray around it (shaded). Click or drag to move the position.
 */
export function GrainView({ peaks, position, spray, label, onPosition }: { peaks: Float32Array | null; position: number; spray: number; label: string; onPosition: (v: number, final: boolean) => void }) {
  const { box, canvas } = useCanvas(
    (g, w, h) => {
      g.strokeStyle = GRID;
      g.beginPath();
      g.moveTo(0, h / 2);
      g.lineTo(w, h / 2);
      g.stroke();
      const x = Math.max(0, Math.min(1, position)) * w;
      const s = Math.max(0, Math.min(1, spray)) * w;
      if (s > 0) {
        g.fillStyle = 'rgba(224, 164, 58, 0.16)';
        g.fillRect(Math.max(0, x - s), 0, Math.min(w, x + s) - Math.max(0, x - s), h);
      }
      if (peaks && peaks.length) {
        let pk = 0;
        for (const v of peaks) pk = Math.max(pk, v);
        const k = pk > 0 ? (h * 0.44) / pk : 0;
        g.fillStyle = DIM;
        const bw = w / peaks.length;
        peaks.forEach((v, i) => {
          const y = Math.max(0.5, v * k);
          g.fillRect(i * bw, h / 2 - y, Math.max(1, bw - 0.5), 2 * y);
        });
      }
      g.fillStyle = GREEN;
      g.fillRect(Math.round(x) - 1, 0, 2, h);
    },
    [peaks, position, spray],
  );
  const drag = useRef(false);
  const at = (e: ReactPointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
  };
  return (
    <div
      className="sd-view sd-view--grain"
      ref={box}
      role="slider"
      tabIndex={0}
      aria-label={`${label}: play position`}
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={Number(position.toFixed(3))}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        drag.current = true;
        onPosition(at(e), false);
      }}
      onPointerMove={(e) => drag.current && onPosition(at(e), false)}
      onPointerUp={(e) => {
        if (!drag.current) return;
        drag.current = false;
        onPosition(at(e), true);
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 0.002 : 0.02;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') onPosition(Math.min(1, position + step), true);
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') onPosition(Math.max(0, position - step), true);
        else return;
        e.preventDefault();
      }}
    >
      <canvas ref={canvas} />
      {!peaks && <span className="sd-view__note">Loading the sound</span>}
    </div>
  );
}

// ---- Oscillator -----------------------------------------------------------------------

export function OscView({ osc }: { osc: Osc }) {
  const { box, canvas } = useCanvas(
    (g, w, h) => {
      g.strokeStyle = GRID;
      g.beginPath();
      g.moveTo(0, h / 2);
      g.lineTo(w, h / 2);
      g.stroke();
      if (osc.table) {
        const t = wavetable(osc.table);
        const n = t?.frames.length ?? 1;
        const shown = Math.min(n, 16);
        const dx = (w * 0.22) / Math.max(1, shown - 1);
        const dy = (h * 0.32) / Math.max(1, shown - 1);
        const ww = w * 0.76;
        const hh = h * 0.26;
        const draw = (pos: number, j: number, color: string, width: number) => {
          const c = tableCycle(osc.table!, pos, osc.warp ?? 'none', osc.warpAmt ?? 0, 128);
          const x0 = 4 + j * dx;
          const y0 = h * 0.62 - j * dy;
          line(
            g,
            Array.from(c, (v, i) => [x0 + (i / (c.length - 1)) * ww, y0 - v * hh] as [number, number]),
            color,
            width,
          );
        };
        for (let j = 0; j < shown; j++) draw(shown > 1 ? j / (shown - 1) : 0, j, DIM, 1);
        const p = osc.pos ?? 0;
        draw(p, p * (shown - 1), GREEN, 2);
        return;
      }
      if (osc.wave === 'noise') {
        let s = 7;
        const pts: [number, number][] = [];
        for (let x = 0; x < w; x += 2) {
          s = (s * 16807) % 2147483647;
          pts.push([x, h / 2 - ((s / 2147483647) * 2 - 1) * h * 0.35]);
        }
        line(g, pts, GREEN, 1);
        return;
      }
      const c = cycleOf(series(osc.wave), 512);
      let pk = 0;
      for (const v of c) pk = Math.max(pk, Math.abs(v));
      const k = pk > 0 ? 0.4 / pk : 0;
      // Two cycles, as an oscilloscope shows a steady note.
      const pts: [number, number][] = [];
      for (let i = 0; i <= 512; i++) {
        const v = c[(i * 2) % 512]!;
        pts.push([(i / 512) * w, h / 2 - v * k * h]);
      }
      line(g, pts, GREEN, 2);
    },
    [osc.table, osc.pos, osc.wave, osc.warp, osc.warpAmt],
  );
  return (
    <div className="sd-view sd-view--osc" ref={box} aria-label="Wave">
      <canvas ref={canvas} />
    </div>
  );
}

// ---- Filter ----------------------------------------------------------------------------

/** Magnitude (dB) of one Web Audio biquad (its formulas) at `freq`. */
function biquadDb(type: 'lp' | 'hp' | 'bp' | 'notch', fc: number, q: number, freq: number, sr = 48000): number {
  const w0 = (2 * Math.PI * Math.min(fc, sr * 0.49)) / sr;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  const alpha = type === 'lp' || type === 'hp' ? sw / (2 * Math.pow(10, q / 20)) : sw / (2 * Math.max(q, 1e-4));
  let b0: number, b1: number, b2: number;
  const a0 = 1 + alpha;
  const a1 = -2 * cw;
  const a2 = 1 - alpha;
  if (type === 'lp') [b0, b1, b2] = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2];
  else if (type === 'hp') [b0, b1, b2] = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2];
  else if (type === 'bp') [b0, b1, b2] = [alpha, 0, -alpha];
  else [b0, b1, b2] = [1, -2 * cw, 1];
  const w = (2 * Math.PI * freq) / sr;
  const re = (b: [number, number, number]) => b[0] + b[1] * Math.cos(w) + b[2] * Math.cos(2 * w);
  const im = (b: [number, number, number]) => -(b[1] * Math.sin(w) + b[2] * Math.sin(2 * w));
  const nb: [number, number, number] = [b0, b1, b2];
  const db: [number, number, number] = [a0, a1, a2];
  const num = Math.hypot(re(nb), im(nb));
  const den = Math.hypot(re(db), im(db));
  return 20 * Math.log10(Math.max(1e-9, num / den));
}

/** The filter's response (dB) at `freq` for a note at middle C played hard. */
export function filterDb(f: Filter, freq: number): number {
  if (f.type === 'off') return 0;
  const fc = baseCutoff(f, 60, 1);
  const stages = f.slope === 24 ? 2 : 1;
  switch (f.type) {
    case 'lp':
    case 'hp': {
      const q = f.res * 18;
      return stages * biquadDb(f.type, fc, stages === 2 ? q / 2 : q, freq);
    }
    case 'bp':
      return stages * biquadDb('bp', fc, 0.7 + f.res * 11, freq);
    case 'notch':
      return stages * biquadDb('notch', fc, 0.4 + f.res * 8, freq);
    case 'comb': {
      const g = 0.3 + f.res * 0.68;
      const w = 2 * Math.PI * (freq / Math.max(20, Math.min(10000, fc)));
      return 20 * Math.log10(Math.max(1e-6, Math.hypot(1 + g * Math.cos(w), g * Math.sin(w)) / (1 + g)));
    }
    case 'formant': {
      const shift = fc / 1000;
      let lin = 0;
      for (const [ff, a] of formantFreqs(f.vowel ?? 0)) lin += a * 2.2 * Math.pow(10, biquadDb('bp', ff * shift, 5 + f.res * 14, freq) / 20);
      return 20 * Math.log10(Math.max(1e-6, lin));
    }
  }
}

const F_LO = 20;
const F_HI = 20000;
const DB_TOP = 24;
const DB_BOTTOM = -42;

export function FilterView({ filter, onDrag }: { filter: Filter; onDrag: (cutoff: number, res: number, final: boolean) => void }) {
  const drag = useRef<{ x: number; y: number; c: number; r: number } | null>(null);
  const { box, canvas, size } = useCanvas(
    (g, w, h) => {
      const yOf = (db: number) => ((DB_TOP - db) / (DB_TOP - DB_BOTTOM)) * h;
      g.strokeStyle = GRID;
      g.lineWidth = 1;
      g.font = '10px sans-serif';
      g.fillStyle = INK3;
      for (const f of [100, 1000, 10000]) {
        const x = (Math.log(f / F_LO) / Math.log(F_HI / F_LO)) * w;
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
        g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x + 3, h - 4);
      }
      g.beginPath();
      g.moveTo(0, yOf(0));
      g.lineTo(w, yOf(0));
      g.stroke();
      const pts: [number, number][] = [];
      for (let x = 0; x <= w; x += 2) {
        const f = F_LO * Math.pow(F_HI / F_LO, x / w);
        pts.push([x, Math.max(0, Math.min(h, yOf(filterDb(filter, f))))]);
      }
      g.fillStyle = 'rgba(108, 198, 52, 0.12)';
      g.beginPath();
      g.moveTo(0, h);
      pts.forEach(([x, y]) => g.lineTo(x, y));
      g.lineTo(w, h);
      g.fill();
      line(g, pts, GREEN, 2);
      if (filter.type !== 'off') {
        const x = (Math.log(baseCutoff(filter, 60, 1) / F_LO) / Math.log(F_HI / F_LO)) * w;
        g.fillStyle = '#fff';
        g.beginPath();
        g.arc(x, yOf(filterDb(filter, baseCutoff(filter, 60, 1))) || h / 2, 4, 0, Math.PI * 2);
        g.fill();
      }
    },
    [filter.type, filter.slope, filter.cutoff, filter.res, filter.vowel, filter.keytrack, filter.vel],
  );
  const down = (e: ReactPointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, c: filter.cutoff, r: filter.res };
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || size.w === 0) return;
    const oct = ((e.clientX - d.x) / size.w) * Math.log2(F_HI / F_LO);
    const c = Math.max(F_LO, Math.min(F_HI, d.c * Math.pow(2, oct)));
    const r = Math.max(0, Math.min(1, d.r + (d.y - e.clientY) / (size.h * 1.2)));
    onDrag(c, r, false);
  };
  const up = () => {
    if (!drag.current) return;
    drag.current = null;
    onDrag(filter.cutoff, filter.res, true);
  };
  return (
    <div className="sd-view sd-view--filter" ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} title="Drag across for the cutoff, up and down for the resonance" aria-label="Filter response">
      <canvas ref={canvas} />
    </div>
  );
}

// ---- Envelope -------------------------------------------------------------------------

/** Seconds to pixels for one stage of the envelope picture (log-like, so short and long times both fit). */
const stageW = (t: number, w: number) => (w * Math.log10(1 + t * 20)) / Math.log10(401);
const stageT = (px: number, w: number) => (Math.pow(10, (Math.max(0, px) / w) * Math.log10(401)) - 1) / 20;

export function EnvView({ env, onChange }: { env: Adsr; onChange: (e: Adsr, final: boolean) => void }) {
  const grab = useRef<'a' | 'ds' | 'r' | null>(null);
  const geo = (w: number, h: number) => {
    const seg = w * 0.3;
    const xa = 6 + stageW(env.a, seg);
    const xd = xa + stageW(env.d, seg);
    const xs = xd + w * 0.14;
    const xr = xs + stageW(env.r, seg);
    const top = 8;
    const bottom = h - 8;
    const ys = bottom - (bottom - top) * env.s;
    return { seg, xa, xd, xs, xr, top, bottom, ys };
  };
  const { box, canvas, size } = useCanvas(
    (g, w, h) => {
      const q = geo(w, h);
      const pts: [number, number][] = [[6, q.bottom]];
      for (let i = 1; i <= 24; i++) {
        const x = i / 24;
        pts.push([6 + (q.xa - 6) * x, q.bottom - (q.bottom - q.top) * (1 - Math.exp(-3 * x)) / (1 - Math.exp(-3))]);
      }
      for (let i = 1; i <= 24; i++) {
        const x = i / 24;
        pts.push([q.xa + (q.xd - q.xa) * x, q.ys + (q.top - q.ys) * Math.exp(-5 * x)]);
      }
      pts.push([q.xs, q.ys]);
      for (let i = 1; i <= 24; i++) {
        const x = i / 24;
        pts.push([q.xs + (q.xr - q.xs) * x, q.bottom - (q.bottom - q.ys) * Math.exp(-5 * x)]);
      }
      g.fillStyle = 'rgba(108, 198, 52, 0.12)';
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.lineTo(q.xr, q.bottom);
      g.fill();
      line(g, pts, GREEN, 2);
      g.fillStyle = '#fff';
      for (const [x, y] of [
        [q.xa, q.top],
        [q.xd, q.ys],
        [q.xr, q.bottom],
      ] as [number, number][]) {
        g.beginPath();
        g.arc(x, y, 4.5, 0, Math.PI * 2);
        g.fill();
      }
    },
    [env.a, env.d, env.s, env.r],
  );
  const local = (e: ReactPointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const down = (e: ReactPointerEvent) => {
    const [x, y] = local(e);
    const q = geo(size.w, size.h);
    const d = (px: number, py: number) => Math.hypot(px - x, py - y);
    const near = [
      ['a', d(q.xa, q.top)],
      ['ds', d(q.xd, q.ys)],
      ['r', d(q.xr, q.bottom)],
    ] as const;
    const best = [...near].sort((a, b) => a[1] - b[1])[0]!;
    grab.current = best[1] < 28 ? best[0] : x > q.xs ? 'r' : x > q.xa ? 'ds' : 'a';
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    move(e);
  };
  const move = (e: ReactPointerEvent) => {
    const which = grab.current;
    if (!which || size.w === 0) return;
    const [x, y] = local(e);
    const q = geo(size.w, size.h);
    const clampT = (t: number, lo: number) => Math.max(lo, Math.min(20, t));
    if (which === 'a') onChange({ ...env, a: clampT(stageT(x - 6, q.seg), 0) }, false);
    else if (which === 'ds') onChange({ ...env, d: clampT(stageT(x - q.xa, q.seg), 0.001), s: Math.max(0, Math.min(1, (q.bottom - y) / (q.bottom - q.top))) }, false);
    else onChange({ ...env, r: clampT(stageT(x - q.xs, q.seg), 0.001) }, false);
  };
  const up = () => {
    if (!grab.current) return;
    grab.current = null;
    onChange(env, true);
  };
  return (
    <div className="sd-view sd-view--env" ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Envelope: drag the points" title="Drag the points: attack, decay and sustain, release">
      <canvas ref={canvas} />
    </div>
  );
}

// ---- LFO -------------------------------------------------------------------------------

export function LfoView({ lfo, onPoints }: { lfo: Lfo; onPoints: (points: number[], final: boolean) => void }) {
  const drawing = useRef(false);
  const { box, canvas, size } = useCanvas(
    (g, w, h) => {
      g.strokeStyle = GRID;
      g.beginPath();
      g.moveTo(0, h / 2);
      g.lineTo(w, h / 2);
      g.stroke();
      const n = Math.max(64, Math.floor(w));
      const c = lfoCycle(lfo, n);
      line(
        g,
        Array.from(c, (v, i) => [(i / (n - 1)) * w, h / 2 - v * (h / 2 - 6)] as [number, number]),
        lfo.route === 'none' && lfo.depth === 0 ? GREEN : MOD,
        2,
      );
      if (lfo.shape === 'custom' && lfo.points) {
        g.fillStyle = '#fff';
        lfo.points.forEach((v, i) => {
          g.beginPath();
          g.arc(((i + (lfo.steps ? 0.5 : 0)) / lfo.points!.length) * w, h / 2 - v * (h / 2 - 6), 3, 0, Math.PI * 2);
          g.fill();
        });
      }
    },
    [lfo.shape, lfo.steps, (lfo.points ?? []).join(','), lfo.route, lfo.depth],
  );
  const paint = (e: ReactPointerEvent) => {
    if (lfo.shape !== 'custom' || !lfo.points || size.w === 0) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const n = lfo.points.length;
    const i = Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n + (lfo.steps ? 0 : 0.5)) % n));
    const v = Math.max(-1, Math.min(1, 1 - ((e.clientY - r.top) / r.height) * 2));
    const pts = [...lfo.points];
    pts[i] = Math.round(v * 100) / 100;
    onPoints(pts, false);
  };
  return (
    <div
      className="sd-view sd-view--lfo"
      ref={box}
      data-custom={lfo.shape === 'custom' || undefined}
      title={lfo.shape === 'custom' ? 'Draw the shape' : undefined}
      onPointerDown={(e) => {
        if (lfo.shape !== 'custom') return;
        drawing.current = true;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        paint(e);
      }}
      onPointerMove={(e) => drawing.current && paint(e)}
      onPointerUp={() => {
        if (!drawing.current) return;
        drawing.current = false;
        onPoints(lfo.points ?? [], true);
      }}
      aria-label="LFO shape"
    >
      <canvas ref={canvas} />
    </div>
  );
}

// ---- Output: oscilloscope, spectrum and level ----------------------------------------------

export interface OutputTaps {
  left: AnalyserNode;
  right: AnalyserNode;
}

export function OutputView({ taps, mode }: { taps: OutputTaps | null; mode: 'scope' | 'spectrum' }) {
  const [box, size] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const meterL = useRef<HTMLDivElement>(null);
  const meterR = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !taps || size.w === 0) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    const n = taps.left.fftSize;
    const time = new Float32Array(n);
    const timeR = new Float32Array(n);
    const freq = new Float32Array(taps.left.frequencyBinCount);
    let raf = 0;
    const peak = { l: 0, r: 0 };
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const w = size.w;
      const h = size.h;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      taps.left.getFloatTimeDomainData(time);
      taps.right.getFloatTimeDomainData(timeR);
      let pl = 0;
      let pr = 0;
      for (let i = 0; i < n; i++) {
        pl = Math.max(pl, Math.abs(time[i]!));
        pr = Math.max(pr, Math.abs(timeR[i]!));
      }
      peak.l = Math.max(pl, peak.l * 0.92);
      peak.r = Math.max(pr, peak.r * 0.92);
      const pct = (p: number) => `${Math.max(0, Math.min(100, ((20 * Math.log10(Math.max(p, 1e-6)) + 60) / 60) * 100))}%`;
      if (meterL.current) meterL.current.style.height = pct(peak.l);
      if (meterR.current) meterR.current.style.height = pct(peak.r);
      g.strokeStyle = GRID;
      g.beginPath();
      g.moveTo(0, h / 2);
      g.lineTo(w, h / 2);
      g.stroke();
      if (mode === 'scope') {
        // Start at a rising zero crossing, so a steady note stands still.
        let s = 0;
        for (let i = 1; i < n / 2; i++)
          if (time[i - 1]! <= 0 && time[i]! > 0) {
            s = i;
            break;
          }
        const len = Math.min(n - s, 1024);
        const pts: [number, number][] = [];
        for (let i = 0; i < len; i++) pts.push([(i / (len - 1)) * w, h / 2 - (time[s + i]! + timeR[s + i]!) * 0.5 * (h * 0.45)]);
        line(g, pts, GREEN, 1.5);
      } else {
        taps.left.getFloatFrequencyData(freq);
        const sr = taps.left.context.sampleRate;
        const pts: [number, number][] = [];
        for (let x = 0; x <= w; x += 2) {
          const f = F_LO * Math.pow(F_HI / F_LO, x / w);
          const bin = Math.min(freq.length - 1, Math.round((f / (sr / 2)) * freq.length));
          const db = freq[bin]!;
          pts.push([x, Math.max(0, Math.min(h, ((-db - 10) / 90) * h))]);
        }
        line(g, pts, GREEN, 1.5);
      }
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [taps, size.w, size.h, mode]);
  return (
    <div className="sd-out">
      <div className="sd-view sd-view--out" ref={box} aria-label={mode === 'scope' ? 'Oscilloscope' : 'Spectrum'}>
        <canvas ref={canvas} />
      </div>
      <div className="sd-meter" aria-label="Output level" role="img">
        <div className="sd-meter__bar">
          <div ref={meterL} className="sd-meter__fill" />
        </div>
        <div className="sd-meter__bar">
          <div ref={meterR} className="sd-meter__fill" />
        </div>
      </div>
    </div>
  );
}
