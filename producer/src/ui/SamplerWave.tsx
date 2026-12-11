// The Sampler's waveform editor: the recording drawn as a pro sampler shows
// it, with the kept part's start and end, its fade handles, the loop (an
// instrument) or the slice markers (a kit) to drag. An overview strip above
// shows the whole recording and the part in view (drag it to move along).
//
// Mouse and touch: drag a handle to move it; the wheel (or a pinch on a
// trackpad) zooms around the pointer, a sideways scroll moves along. On a kit,
// a click picks and plays the slice under it, a double-click adds a marker,
// and the Delete key (or the slice list) takes the chosen marker away; on an
// instrument a click plays from there.

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { clipFrames, editGain, editLevelAt, zeroCrossing, type Clip } from '../audio/sampling/clip';
import { addMarker, markersIn, moveMarker, removeMarker, sliceAt } from '../audio/sampling/slice';
import type { SamplerDoc } from '../formats/sounds/samplerDoc';
import { context, useCanvasSize } from './canvas';

export interface View {
  from: number;
  to: number;
}

/** Where something plays now (frames of the recording), for the playhead. */
export interface Playhead {
  current(): number | null;
}

const C = {
  field: '#1d1e1f',
  grid: '#2c2e30',
  ruler: '#8c9393',
  wave: '#6cc634',
  waveOut: '#3f4446',
  center: '#34383a',
  outside: 'rgba(0, 0, 0, 0.45)',
  trim: '#f5f7f1',
  fade: '#d9a23a',
  loop: 'rgba(217, 162, 58, 0.16)',
  loopLine: '#d9a23a',
  slice: 'rgba(255, 255, 255, 0.035)',
  chosen: 'rgba(108, 198, 52, 0.16)',
  marker: '#cfd4cf',
  markerOn: '#6cc634',
  playhead: '#ffffff',
};

/** Lowest and highest value of each block of 256 frames (the channels mixed): fast pictures of long recordings. */
const BLOCK = 256;
function summarize(c: Clip): { min: Float32Array; max: Float32Array } {
  const n = clipFrames(c);
  const blocks = Math.ceil(n / BLOCK);
  const min = new Float32Array(blocks);
  const max = new Float32Array(blocks);
  for (let b = 0; b < blocks; b++) {
    let lo = 0;
    let hi = 0;
    const end = Math.min(n, (b + 1) * BLOCK);
    for (const ch of c.channels)
      for (let i = b * BLOCK; i < end; i++) {
        const v = ch[i]!;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    min[b] = lo;
    max[b] = hi;
  }
  return { min, max };
}

/** The value range of frames [a, b) (from the summary when the stretch is long). */
function rangeOf(c: Clip, sum: { min: Float32Array; max: Float32Array }, a: number, b: number): [number, number] {
  let lo = 0;
  let hi = 0;
  if (b - a > BLOCK * 2) {
    for (let k = Math.floor(a / BLOCK); k < Math.ceil(b / BLOCK) && k < sum.min.length; k++) {
      if (sum.min[k]! < lo) lo = sum.min[k]!;
      if (sum.max[k]! > hi) hi = sum.max[k]!;
    }
    return [lo, hi];
  }
  const n = clipFrames(c);
  for (const ch of c.channels)
    for (let i = Math.max(0, a); i < Math.min(n, Math.max(b, a + 1)); i++) {
      const v = ch[i]!;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  return [lo, hi];
}

type Handle = { kind: 'start' | 'end' | 'fadeIn' | 'fadeOut' | 'loopStart' | 'loopEnd' } | { kind: 'marker'; index: number };

export interface WaveProps {
  clip: Clip;
  doc: SamplerDoc;
  view: View;
  onView: (v: View) => void;
  onChange: (doc: SamplerDoc, final: boolean) => void;
  /** Snap moved points to zero crossings. */
  snap: boolean;
  chosen: number;
  onChoose: (slice: number) => void;
  /** Play from frame `at` (an instrument), or slice `i` (a kit). */
  onPlayFrom: (at: number) => void;
  onPlaySlice: (i: number) => void;
  playhead: Playhead;
  playing: boolean;
}

export function SamplerWave({ clip, doc, view, onView, onChange, snap, chosen, onChoose, onPlayFrom, onPlaySlice, playhead, playing }: WaveProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const overBox = useRef<HTMLDivElement>(null);
  const { w, h } = useCanvasSize(box);
  const ov = useCanvasSize(overBox);
  const sum = useMemo(() => summarize(clip), [clip]);
  const total = clipFrames(clip);
  const drag = useRef<{ handle: Handle; id: number } | null>(null);
  const [hover, setHover] = useState<Handle | null>(null);
  const [chosenMarker, setChosenMarker] = useState<number | null>(null);
  const kit = doc.mode === 'kit';
  const markers = useMemo(() => markersIn(doc.markers, doc.edit.start, doc.edit.end), [doc.markers, doc.edit.start, doc.edit.end]);
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  const reach = coarse ? 14 : 7;

  const span = Math.max(1, view.to - view.from);
  const xOf = (f: number) => ((f - view.from) / span) * w;
  const fOf = (x: number) => view.from + (x / Math.max(1, w)) * span;

  // ---- Drawing ------------------------------------------------------------------------------
  const draw = () => {
    const g = context(canvas.current, w, h);
    if (!g) return;
    const ruler = 16;
    const top = ruler;
    const hh = h - ruler;
    const mid = top + hh / 2;
    g.fillStyle = C.field;
    g.fillRect(0, 0, w, h);
    // The ruler: seconds (or parts of one), spaced for the zoom.
    const secs = span / clip.rate;
    const steps = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60];
    const every = steps.find((s) => (s / secs) * w >= 70) ?? 60;
    g.font = '10px system-ui, sans-serif';
    g.textBaseline = 'middle';
    for (let t = Math.ceil(view.from / clip.rate / every) * every; t * clip.rate < view.to; t += every) {
      const x = Math.round(xOf(t * clip.rate)) + 0.5;
      g.fillStyle = C.grid;
      g.fillRect(x, top, 1, hh);
      g.fillStyle = C.ruler;
      g.fillText(every < 1 ? `${(t * 1000).toFixed(0)} ms` : `${t.toFixed(every < 10 ? 1 : 0).replace(/\.0$/, '')} s`, x + 3, ruler / 2);
    }
    // Slices: bands, the chosen one lit.
    const { start, end } = doc.edit;
    if (kit) {
      const cuts = [start, ...markers, end];
      for (let i = 0; i + 1 < cuts.length; i++) {
        const a = xOf(cuts[i]!);
        const b = xOf(cuts[i + 1]!);
        if (b < 0 || a > w) continue;
        g.fillStyle = i === chosen ? C.chosen : i % 2 ? C.slice : 'transparent';
        g.fillRect(a, top, b - a, hh);
      }
    } else if (doc.loop) {
      g.fillStyle = C.loop;
      g.fillRect(xOf(doc.loopStart), top, xOf(doc.loopEnd) - xOf(doc.loopStart), hh);
    }
    g.fillStyle = C.center;
    g.fillRect(0, Math.round(mid), w, 1);
    // The wave: as heard inside the kept part (gain and fades), grey outside it.
    const gain = editGain(clip, doc.edit);
    const scale = (hh / 2) * 0.94;
    for (let x = 0; x < w; x++) {
      const a = Math.floor(fOf(x));
      const b = Math.floor(fOf(x + 1));
      if (b <= 0 || a >= total) continue;
      const inside = a >= start && a < end;
      const lvl = inside ? editLevelAt(doc.edit, gain, Math.min(end - 1, Math.max(start, a))) : 1;
      const [lo, hi] = rangeOf(clip, sum, Math.max(0, a), Math.min(total, Math.max(b, a + 1)));
      const y1 = mid - Math.min(1, hi * lvl) * scale;
      const y2 = mid - Math.max(-1, lo * lvl) * scale;
      g.fillStyle = inside ? C.wave : C.waveOut;
      g.fillRect(x, y1, 1, Math.max(1, y2 - y1));
    }
    // Outside the kept part: darker.
    g.fillStyle = C.outside;
    if (xOf(start) > 0) g.fillRect(0, top, xOf(start), hh);
    if (xOf(end) < w) g.fillRect(xOf(end), top, w - xOf(end), hh);
    // Fades: their curves over the wave.
    g.strokeStyle = C.fade;
    g.lineWidth = 1.5;
    const fadeLine = (from: number, to: number, rising: boolean) => {
      g.beginPath();
      for (let i = 0; i <= 24; i++) {
        const f = from + ((to - from) * i) / 24;
        const l = editLevelAt({ ...doc.edit, gainDb: 0, normalize: false }, 1, Math.min(end - 1, Math.round(f)));
        const x = xOf(f);
        const y = top + (1 - l) * hh * 0.5;
        if (i === 0) g.moveTo(x, rising ? top + hh * 0.5 : y);
        else g.lineTo(x, y);
      }
      g.stroke();
    };
    if (doc.edit.fadeIn > 0) fadeLine(start, start + doc.edit.fadeIn, true);
    if (doc.edit.fadeOut > 0) fadeLine(end - doc.edit.fadeOut, end, false);
    // Handles.
    const flag = (x: number, color: string, label: string, at: 'top' | 'bottom', on: boolean) => {
      g.fillStyle = color;
      g.fillRect(Math.round(x), top, on ? 2 : 1, hh);
      g.font = '600 10px system-ui, sans-serif';
      const tw = g.measureText(label).width + 8;
      const y = at === 'top' ? top : h - 14;
      g.fillRect(Math.round(x), y, tw, 14);
      g.fillStyle = C.field;
      g.fillText(label, Math.round(x) + 4, y + 7);
    };
    const is = (k: Handle['kind'], i?: number) =>
      (hover?.kind === k && (i === undefined || (hover.kind === 'marker' && hover.index === i))) ||
      (drag.current?.handle.kind === k && (i === undefined || (drag.current.handle.kind === 'marker' && drag.current.handle.index === i)));
    if (kit)
      markers.forEach((m, i) => {
        const x = xOf(m);
        if (x >= -2 && x <= w + 2) flag(x, i === chosenMarker || is('marker', i) ? C.markerOn : C.marker, String(i + 2), 'top', is('marker', i));
      });
    else if (doc.loop) {
      flag(xOf(doc.loopStart), C.loopLine, 'L', 'top', is('loopStart'));
      const xe = xOf(doc.loopEnd);
      g.fillStyle = C.loopLine;
      g.fillRect(Math.round(xe) - (is('loopEnd') ? 1 : 0), top, is('loopEnd') ? 2 : 1, hh);
      g.fillRect(Math.round(xe) - 14, top, 14, 14);
      g.fillStyle = C.field;
      g.fillText('L', Math.round(xe) - 10, top + 7);
    }
    flag(xOf(start), C.trim, 'S', 'bottom', is('start'));
    const xe = xOf(end);
    g.fillStyle = C.trim;
    g.fillRect(Math.round(xe) - 1, top, is('end') ? 2 : 1, hh);
    g.fillRect(Math.round(xe) - 15, h - 14, 15, 14);
    g.fillStyle = C.field;
    g.font = '600 10px system-ui, sans-serif';
    g.fillText('E', Math.round(xe) - 11, h - 7);
    // Fade handles: small squares at the top of the fades' ends.
    g.fillStyle = C.fade;
    const sq = (x: number, on: boolean) => g.fillRect(x - (on ? 5 : 4), top + 2, on ? 10 : 8, on ? 10 : 8);
    sq(xOf(start + doc.edit.fadeIn), is('fadeIn'));
    sq(xOf(end - doc.edit.fadeOut), is('fadeOut'));
    // The playhead.
    const p = playhead.current();
    if (p !== null && p >= view.from && p <= view.to) {
      g.fillStyle = C.playhead;
      g.fillRect(Math.round(xOf(p)), top, 1, hh);
    }
  };

  const drawOverview = () => {
    const g = context(over.current, ov.w, ov.h);
    if (!g) return;
    g.fillStyle = C.field;
    g.fillRect(0, 0, ov.w, ov.h);
    const mid = ov.h / 2;
    for (let x = 0; x < ov.w; x++) {
      const a = Math.floor((x / ov.w) * total);
      const b = Math.floor(((x + 1) / ov.w) * total);
      const [lo, hi] = rangeOf(clip, sum, a, Math.max(b, a + 1));
      const inside = a >= doc.edit.start && a < doc.edit.end;
      g.fillStyle = inside ? '#4f8f3a' : C.waveOut;
      g.fillRect(x, mid - hi * mid, 1, Math.max(1, (hi - lo) * mid));
    }
    const a = (view.from / total) * ov.w;
    const b = (view.to / total) * ov.w;
    g.strokeStyle = '#cfd4cf';
    g.lineWidth = 1;
    g.strokeRect(Math.round(a) + 0.5, 0.5, Math.max(3, Math.round(b - a) - 1), ov.h - 1);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(a, 0, Math.max(3, b - a), ov.h);
  };

  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    draw();
    drawOverview();
  });
  // The playhead moves on its own while something plays.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      drawRef.current();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      drawRef.current();
    };
  }, [playing]);

  // ---- Changing -----------------------------------------------------------------------------------
  const minLen = Math.round(clip.rate * 0.01);
  const snapTo = (f: number) => (snap ? zeroCrossing(clip, Math.round(f)) : Math.round(f));

  const hit = (x: number, y: number): Handle | null => {
    const near = (f: number) => Math.abs(xOf(f) - x) <= reach;
    const topZone = y < 16 + 18;
    const e = doc.edit;
    if (topZone && near(e.start + e.fadeIn)) return { kind: 'fadeIn' };
    if (topZone && near(e.end - e.fadeOut)) return { kind: 'fadeOut' };
    if (kit) {
      let best = -1;
      markers.forEach((m, i) => {
        if (near(m) && (best < 0 || Math.abs(xOf(m) - x) < Math.abs(xOf(markers[best]!) - x))) best = i;
      });
      if (best >= 0) return { kind: 'marker', index: best };
    } else if (doc.loop) {
      if (near(doc.loopStart)) return { kind: 'loopStart' };
      if (near(doc.loopEnd)) return { kind: 'loopEnd' };
    }
    if (near(e.start)) return { kind: 'start' };
    if (near(e.end)) return { kind: 'end' };
    return null;
  };

  /** The doc with handle `hd` moved to frame `f`. */
  const moved = (hd: Handle, f: number): SamplerDoc => {
    const e = doc.edit;
    const d: SamplerDoc = { ...doc, edit: { ...e } };
    const fr = Math.max(0, Math.min(total, f));
    switch (hd.kind) {
      case 'start': {
        d.edit.start = Math.max(0, Math.min(e.end - minLen, snapTo(fr)));
        break;
      }
      case 'end':
        d.edit.end = Math.min(total, Math.max(e.start + minLen, snapTo(fr)));
        break;
      case 'fadeIn':
        d.edit.fadeIn = Math.max(0, Math.min(e.end - e.start - e.fadeOut, Math.round(fr - e.start)));
        break;
      case 'fadeOut':
        d.edit.fadeOut = Math.max(0, Math.min(e.end - e.start - e.fadeIn, Math.round(e.end - fr)));
        break;
      case 'loopStart':
        d.loopStart = Math.max(e.start, Math.min(doc.loopEnd - minLen, snapTo(fr)));
        break;
      case 'loopEnd':
        d.loopEnd = Math.min(e.end, Math.max(doc.loopStart + minLen, snapTo(fr)));
        break;
      case 'marker': {
        const all = doc.markers;
        const at = all.indexOf(markers[hd.index]!);
        d.markers = moveMarker(all, at, snapTo(fr), e.start, e.end, clip.rate);
        d.slice = { ...doc.slice, method: 'manual' };
        break;
      }
    }
    // The fades and the loop stay inside the kept part.
    const len = d.edit.end - d.edit.start;
    d.edit.fadeIn = Math.min(d.edit.fadeIn, len);
    d.edit.fadeOut = Math.min(d.edit.fadeOut, len - d.edit.fadeIn);
    if (hd.kind === 'start' || hd.kind === 'end') {
      d.loopStart = Math.max(d.edit.start, Math.min(d.loopStart, d.edit.end - minLen));
      d.loopEnd = Math.min(d.edit.end, Math.max(d.loopEnd, d.loopStart + minLen));
    }
    return d;
  };

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const down = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const { x, y } = local(e);
    const hd = hit(x, y);
    if (hd) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      drag.current = { handle: hd, id: e.pointerId };
      if (hd.kind === 'marker') setChosenMarker(hd.index);
      return;
    }
    const f = fOf(x);
    if (kit) {
      const i = sliceAt(doc.markers, doc.edit.start, doc.edit.end, f);
      setChosenMarker(null);
      if (i >= 0) {
        onChoose(i);
        onPlaySlice(i);
      }
    } else if (f >= doc.edit.start && f < doc.edit.end) onPlayFrom(Math.round(f));
  };
  const move = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const { x, y } = local(e);
    const d = drag.current;
    if (!d) {
      const hd = hit(x, y);
      if (JSON.stringify(hd) !== JSON.stringify(hover)) setHover(hd);
      return;
    }
    onChange(moved(d.handle, fOf(x)), false);
  };
  const up = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (d) onChange(moved(d.handle, fOf(local(e).x)), true);
  };
  const dbl = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!kit) return;
    const { x, y } = local(e);
    if (hit(x, y)) return;
    const next = addMarker(doc.markers, snapTo(fOf(x)), doc.edit.start, doc.edit.end, clip.rate);
    if (next.length !== doc.markers.length) onChange({ ...doc, markers: next, slice: { ...doc.slice, method: 'manual' } }, true);
  };

  // Zoom with the wheel around the pointer; a sideways scroll moves along.
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      const sp = v.to - v.from;
      const r = el.getBoundingClientRect();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
        const d = ((e.shiftKey ? e.deltaY : e.deltaX) / r.width) * sp;
        onView(clampView({ from: v.from + d, to: v.to + d }, total, clip.rate));
        return;
      }
      const at = v.from + ((e.clientX - r.left) / r.width) * sp;
      const k = Math.pow(1.0018, e.deltaY);
      onView(clampView({ from: at - (at - v.from) * k, to: at + (v.to - at) * k }, total, clip.rate));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [onView, total, clip.rate]);

  // Delete takes the chosen marker away.
  useEffect(() => {
    if (chosenMarker === null || !kit) return;
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      e.preventDefault();
      const at = doc.markers.indexOf(markers[chosenMarker]!);
      if (at >= 0) onChange({ ...doc, markers: removeMarker(doc.markers, at), slice: { ...doc.slice, method: 'manual' } }, true);
      setChosenMarker(null);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [chosenMarker, kit, doc, markers, onChange]);

  // The overview: press or drag to move the view there.
  const ovDrag = useRef(false);
  const ovMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const at = ((e.clientX - r.left) / r.width) * total;
    const sp = view.to - view.from;
    onView(clampView({ from: at - sp / 2, to: at + sp / 2 }, total, clip.rate));
  };

  const cursor = hover ? (hover.kind === 'fadeIn' || hover.kind === 'fadeOut' ? 'ew-resize' : 'col-resize') : kit ? 'pointer' : 'text';
  return (
    <div className="sp-wave">
      <div ref={overBox} className="sp-wave__over">
        <canvas
          ref={over}
          aria-label="The whole recording: drag to move the view"
          onPointerDown={(e) => {
            ovDrag.current = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            ovMove(e);
          }}
          onPointerMove={(e) => ovDrag.current && ovMove(e)}
          onPointerUp={() => (ovDrag.current = false)}
          onPointerCancel={() => (ovDrag.current = false)}
        />
      </div>
      <div ref={box} className="sp-wave__main">
        <canvas
          ref={canvas}
          role="img"
          aria-label={kit ? `Waveform with ${markers.length + 1} slices` : 'Waveform'}
          style={{ cursor }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={() => !drag.current && setHover(null)}
          onDoubleClick={dbl}
        />
      </div>
    </div>
  );
}

/** A view kept inside the recording, never narrower than 2 ms. */
export function clampView(v: View, total: number, rate: number): View {
  const min = Math.min(total, Math.max(16, rate * 0.002));
  let sp = Math.max(min, Math.min(total, v.to - v.from));
  if (!Number.isFinite(sp)) sp = total;
  let from = Math.max(0, Math.min(total - sp, v.from));
  if (!Number.isFinite(from)) from = 0;
  return { from, to: from + sp };
}
