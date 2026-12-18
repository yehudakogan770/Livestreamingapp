// Capture MIDI: the Capture button (top bar in Make, beside Jam in Play
// live) and its window. What was just played (always kept, recording or
// not: play/capture.ts) becomes notes in a part: the loop it went round is
// found, one round placed on the grid from the start of the section and
// repeated to fill it (app/capture.ts). One undo step.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Section, SectionId, Style } from '../model';
import { LIVE_PARTS, LIVE_PART_NAMES, PART_COLOR, SECTIONS, barTicks } from '../model';
import { captureMemory } from '../play/capture';
import { HAND_CHANNEL } from '../play/live';
import { LOOP_BARS, detectLoopBars, placeTake } from '../app/capture';
import { resizeSection } from '../app/sectionLength';
import { change, getState, setUi, toast, useApp } from '../store/state';
import { formatKeys } from '../app/commands';
import { Dialog } from './Dialog';
import { openDialog } from './dialogs';
import { context, useCanvasSize } from './canvas';
import { sectionName } from './sectionNames';
import './perform.css';

let version = 0;
const sub = (l: () => void) =>
  captureMemory.subscribe(() => {
    version++;
    l();
  });

/** True once anything has been played to capture. */
export function useCanHaveTake(): boolean {
  useSyncExternalStore(sub, () => version);
  return captureMemory.size > 0;
}

export const CaptureIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2.5 9.5v3a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M8 2.5v7M5 6.8 8 9.8l3-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** The Capture button. `label`: shows the word too (Play live). */
export function CaptureButton({ label = false }: { label?: boolean }) {
  const can = useCanHaveTake();
  const keys = formatKeys('Alt+C');
  return (
    <button
      className={label ? 'btn' : 'btn btn--icon'}
      aria-label="Capture what you played"
      title={can ? `Capture: turn what you just played into notes (${keys})` : `Capture: play something first (${keys})`}
      disabled={!can}
      onClick={() => openDialog({ kind: 'capture' })}
    >
      <CaptureIcon />
      {label && 'Capture'}
    </button>
  );
}

/** A note source's name: a part's, or a Play live hand's. */
function sourceName(style: Style, id: string): string {
  const hand = LIVE_PARTS.find((p) => HAND_CHANNEL[p] === id);
  if (hand) return `${LIVE_PART_NAMES[hand]} (Play live)`;
  return style.tracks.find((t) => t.id === id)?.name ?? 'Keys';
}

const GRIDS: [number, string][] = [
  [480, '1/4'],
  [240, '1/8'],
  [160, '1/8 triplet'],
  [120, '1/16'],
  [80, '1/16 triplet'],
  [60, '1/32'],
];

export function CaptureDialog({ onClose }: { onClose: () => void }) {
  const { style, ui } = useApp();
  const bar = style ? barTicks(style) : 1920;
  // The take as it was when the window opened.
  const take = useMemo(() => captureMemory.take(bar), []); // eslint-disable-line react-hooks/exhaustive-deps
  const sources = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of take?.notes ?? []) counts.set(n.source, (counts.get(n.source) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [take]);
  const [source, setSource] = useState<string>(() => (sources.length === 1 ? sources[0]![0] : 'all'));
  const [track, setTrack] = useState<string>(() => {
    const own = style?.tracks.find((t) => t.id === sources[0]?.[0]);
    return own?.id ?? ui.track ?? style?.tracks[0]?.id ?? '';
  });
  const [section, setSection] = useState<SectionId>(() => (take?.section && style?.sections[take.section] ? take.section : ui.section));
  const [loop, setLoop] = useState<number | 'auto'>('auto');
  const [tidy, setTidy] = useState(ui.tidy);
  const [grid, setGrid] = useState(ui.grid || 120);
  const [keep, setKeep] = useState(false);

  const notes = useMemo(() => (take?.notes ?? []).filter((n) => source === 'all' || n.source === source), [take, source]);
  const detected = useMemo(() => detectLoopBars(notes, bar), [notes, bar]);
  const sec = style?.sections[section];
  const placed = useMemo(
    () => placeTake(notes, { barT: bar, grid: tidy ? grid : 0, sectionBars: sec?.bars ?? 0, loopBars: loop === 'auto' ? detected : loop }),
    [notes, bar, tidy, grid, sec?.bars, loop, detected],
  );
  if (!style) return null;
  const target = style.tracks.find((t) => t.id === track);

  const capture = () => {
    if (!target || !placed.notes.length) return;
    change((s) => {
      const bt = barTicks(s);
      const before: Section = s.sections[section] ?? { bars: placed.sectionBars, notes: {} };
      const sized = before.bars < placed.sectionBars ? resizeSection(before, placed.sectionBars, bt) : before;
      const kept = keep ? (sized.notes[target.id] ?? []) : [];
      const taken = new Set(placed.notes.map((n) => `${n.start}:${n.pitch}`));
      const merged = [...kept.filter((n) => !taken.has(`${n.start}:${n.pitch}`)), ...placed.notes];
      return { ...s, sections: { ...s.sections, [section]: { ...sized, notes: { ...sized.notes, [target.id]: merged } } } };
    });
    setUi({ section, track: target.id });
    toast(`Captured ${placed.loopBars} ${placed.loopBars === 1 ? 'bar' : 'bars'} into ${target.name}, ${sectionName(section)}. Undo takes it back.`);
    onClose();
  };

  return (
    <Dialog label="Capture what you played" onClose={onClose} className="dialog capture">
      <h2>Capture what you played</h2>
      {!take || !take.notes.length ? (
        <p>Nothing played yet. Play the keys, pads or a MIDI keyboard (with a section playing, or not), then capture it here.</p>
      ) : (
        <>
          <p>
            {take.notes.length} {take.notes.length === 1 ? 'note' : 'notes'}
            {take.free ? ' played while stopped, timed at the style’s tempo' : ' played with the style'}. It goes round{' '}
            <strong>
              {detected} {detected === 1 ? 'bar' : 'bars'}
            </strong>
            ; the last full round is placed from the start of the section.
          </p>
          <Preview style={style} notes={placed.notes} bars={placed.sectionBars} color={target ? PART_COLOR[target.part] : '#999'} />
          <div className="capture__grid">
            <label className="field">
              <span>Into the part</span>
              <select className="input" value={track} onChange={(e) => setTrack(e.target.value)}>
                {style.tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Section</span>
              <select className="input" value={section} onChange={(e) => setSection(e.target.value as SectionId)}>
                {SECTIONS.map((id) => (
                  <option key={id} value={id}>
                    {sectionName(id)}
                    {style.sections[id] ? '' : ' (new)'}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Loop length</span>
              <select className="input" value={loop} onChange={(e) => setLoop(e.target.value === 'auto' ? 'auto' : Number(e.target.value))}>
                <option value="auto">
                  Found: {detected} {detected === 1 ? 'bar' : 'bars'}
                </option>
                {LOOP_BARS.map((b) => (
                  <option key={b} value={b}>
                    {b} {b === 1 ? 'bar' : 'bars'}
                  </option>
                ))}
              </select>
            </label>
            {sources.length > 1 && (
              <label className="field">
                <span>Notes from</span>
                <select className="input" value={source} onChange={(e) => setSource(e.target.value)}>
                  <option value="all">Everything played</option>
                  {sources.map(([id, n]) => (
                    <option key={id} value={id}>
                      {sourceName(style, id)} ({n})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="capture__opts">
            <label className="bar__group">
              <input type="checkbox" checked={tidy} onChange={(e) => setTidy(e.target.checked)} />
              Tidy timing to
            </label>
            <select className="input" aria-label="Grid" value={grid} disabled={!tidy} onChange={(e) => setGrid(Number(e.target.value))}>
              {GRIDS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            <label className="bar__group">
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
              Keep the part’s notes there
            </label>
          </div>
          {sec && placed.sectionBars > sec.bars && (
            <p className="hint">
              {sectionName(section)} becomes {placed.sectionBars} bars long to fit the loop.
            </p>
          )}
        </>
      )}
      <div className="dialog__foot">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary" disabled={!placed.notes.length || !target} onClick={capture}>
          Capture
        </button>
      </div>
    </Dialog>
  );
}

/** The notes as they will be placed, small, over the section's bars. */
function Preview({
  style,
  notes,
  bars,
  color,
}: {
  style: Style;
  notes: { pitch: number; start: number; length: number; velocity: number }[];
  bars: number;
  color: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { w, h } = useCanvasSize(ref);
  useEffect(() => {
    const g = context(ref.current, w, h);
    if (!g) return;
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#1d1d21';
    g.fillRect(0, 0, w, h);
    const len = Math.max(1, bars) * barTicks(style);
    const beat = barTicks(style) / style.beatsPerBar;
    for (let t = 0; t <= len; t += beat) {
      g.fillStyle = t % barTicks(style) === 0 ? '#4a4a52' : '#2c2c32';
      g.fillRect(Math.round((t / len) * w), 0, 1, h);
    }
    if (!notes.length) return;
    const lo = Math.min(...notes.map((n) => n.pitch));
    const hi = Math.max(...notes.map((n) => n.pitch));
    const span = Math.max(12, hi - lo + 1);
    const rowH = Math.max(2, Math.min(6, (h - 8) / span));
    g.fillStyle = color;
    for (const n of notes) {
      g.globalAlpha = 0.45 + (n.velocity / 127) * 0.55;
      const y = h - 4 - ((n.pitch - lo + 0.5) / span) * (h - 8) - rowH / 2;
      g.fillRect((n.start / len) * w, y, Math.max(2, (n.length / len) * w - 1), rowH);
    }
    g.globalAlpha = 1;
  }, [w, h, notes, bars, style, color]);
  return (
    <div className="capture__preview">
      <canvas ref={ref} aria-label="The notes to capture" />
    </div>
  );
}

/** Capture from a shortcut or the search: the window, or a word when nothing was played. */
export function openCapture() {
  if (!getState().style) return;
  if (!captureMemory.size) {
    toast('Nothing to capture yet. Play the keys, pads or a MIDI keyboard first.');
    return;
  }
  openDialog({ kind: 'capture' });
}
