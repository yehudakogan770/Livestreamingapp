// The note editor's generators and the part's step order:
//
// - Rhythm (theory/euclid.ts): a Euclidean rhythm on one drum key or
//   pitch, as Live 12's Rhythm generator makes it. Steps, hits, rotation,
//   rate and accents; the hits show in the editor (outlined) and can be
//   heard before they are written. Written, it is one undo step.
// - Chord shapes (theory/shapes.ts): a progression, the song's chords for
//   this section, or the style's source chord written as voicings (triad,
//   7th, open, spread, stabs, supersaw stack) in a rhythm, kept to Scale
//   lock; previewed the same way, one undo step.
// - Step order (app/stepOrder.ts): the part's steps heard forward, in
//   reverse, ping-pong, shuffled, wandering or at random, from a seed. The
//   editor shows where the notes play while the panel is open.

import { useEffect, useMemo, useState } from 'react';
import type { Chord, Note, SectionId, Style, Track } from '../model';
import { barTicks, soundAt, tickSeconds } from '../model';
import type { Edited } from '../app/selection';
import { setTrack } from '../store/state';
import { transport } from '../play/transport';
import { playKey } from '../app/layers';
import { kitKeyName } from '../audio/kits/keyNames';
import { pitchName } from './canvas';
import { DEFAULT_EUCLID, EUCLID_ACCENTS, EUCLID_RATES, bjorklund, euclidNotes, fitEuclid, placeEuclid, rotate, type EuclidSettings } from '../theory/euclid';
import { SHAPES, SHAPE_NAMES, SHAPE_RHYTHMS, SHAPE_RHYTHM_NAMES, evenSlots, shapeNotes, type Shape, type ShapeRhythm, type ShapeSlot } from '../theory/shapes';
import { PROGRESSIONS, keyName, progressionBars, progressionChords, type KeyMode } from '../theory/progressions';
import { NOTE_NAMES } from '../theory/chords';
import { isMinorScale, scaleTitle } from '../theory/scales';
import { partStarts, songChordSlots, songOf } from '../app/song';
import { DEFAULT_STEP_ORDER, STEP_ORDERS, STEP_ORDER_HINTS, STEP_ORDER_NAMES, STEP_ORDER_RATES, reorders, type StepOrderMode } from '../app/stepOrder';
import './perform.css';

const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** The Generate button: hits spread on a circle. */
export const GenerateIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle {...p} cx="8" cy="8" r="5.5" />
    <circle cx="8" cy="2.5" r="1.6" fill="currentColor" />
    <circle cx="13" cy="10" r="1.6" fill="currentColor" />
    <circle cx="4" cy="12.4" r="1.6" fill="currentColor" />
  </svg>
);

/** The Step order button: steps with arrows both ways. */
export const OrderIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M2.5 5.5h10M10 3l2.5 2.5L10 8" />
    <path {...p} d="M13.5 10.5h-10M6 8l-2.5 2.5L6 13" />
  </svg>
);

/** The generators' settings, kept while the page is open. */
export const euclidSettings: EuclidSettings & { where: 'section' | 'view'; replace: boolean } = { ...DEFAULT_EUCLID, where: 'section', replace: true };
export const shapeSettings = {
  source: 'progression' as 'progression' | 'song' | 'source',
  prog: PROGRESSIONS[0]!.id,
  root: -1,
  mode: 'minor' as KeyMode,
  shape: 'triad' as Shape,
  rhythm: 'hold' as ShapeRhythm,
  velocity: 96,
  where: 'section' as 'section' | 'view',
  replace: true,
  asWritten: true,
};

/** Plays `notes` from tick `from` (a bar or two) through the part's sound, to hear a generator before writing. */
function listen(style: Style, track: Track, notes: readonly Note[], from: number, ticks: number) {
  const sec = tickSeconds(style.tempo);
  void transport.start().then((engine) => {
    const ctx = transport.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime + 0.05;
    for (const n of notes) {
      if (n.start < from || n.start >= from + ticks) continue;
      playKey(engine, track, n.pitch, n.velocity, t0 + (n.start - from) * sec, Math.max(0.05, n.length * sec));
    }
  });
}

interface GenProps {
  style: Style;
  /** The section the editor shows. */
  section: SectionId;
  track: Track;
  drums: boolean;
  notes: readonly Note[];
  chosen: ReadonlySet<string>;
  len: number;
  /** The ticks shown (the generators can fill just them). */
  view: { from: number; to: number };
  /** The editor's rows (drum keys, or pitches). */
  rows: readonly number[];
  /** Notes to show outlined in the editor (null: none). */
  onPreview: (notes: Note[] | null) => void;
  /** Write: one change, one undo step. */
  apply: (fn: (ns: Note[]) => Edited, select?: boolean) => void;
  onClose: () => void;
}

const seg = <T extends string | number>(value: T, options: readonly (readonly [T, string])[], pick: (v: T) => void, label: string) => (
  <span className="seg" role="radiogroup" aria-label={label}>
    {options.map(([v, l]) => (
      <button key={String(v)} className="seg__btn" role="radio" aria-checked={value === v} onClick={() => pick(v)}>
        {l}
      </button>
    ))}
  </span>
);

/** A number box kept between `min` and `max`. */
function NumBox({ value, min, max, label, onChange }: { value: number; min: number; max: number; label: string; onChange: (v: number) => void }) {
  return (
    <input
      className="input input--num ntools__vel"
      type="number"
      min={min}
      max={max}
      value={value}
      aria-label={label}
      onChange={(e) => onChange(Math.max(min, Math.min(max, Math.round(Number(e.target.value)) || min)))}
    />
  );
}

/** Rhythm and Chord shapes, in one panel (drums: Rhythm only). */
export function GeneratePanel(props: GenProps & { tab: 'rhythm' | 'shapes'; setTab: (t: 'rhythm' | 'shapes') => void }) {
  const { drums, tab, setTab } = props;
  const shown = drums ? 'rhythm' : tab;
  return (
    <div className="rbar__panel ntools ntools--tools gen" role="dialog" aria-label="Generate">
      <div className="gen__head">
        <strong>Generate</strong>
        {!drums &&
          seg(
            shown,
            [
              ['rhythm', 'Rhythm'],
              ['shapes', 'Chord shapes'],
            ] as const,
            setTab,
            'Generator',
          )}
      </div>
      {shown === 'rhythm' ? <RhythmGen {...props} /> : <ShapesGen {...props} />}
    </div>
  );
}

function RhythmGen({ style, track, drums, notes, chosen, len, view, rows, onPreview, apply, onClose }: GenProps) {
  const [, redraw] = useState(0);
  const s = euclidSettings;
  const set = (patch: Partial<typeof euclidSettings>) => {
    Object.assign(euclidSettings, fitEuclid({ ...euclidSettings, ...patch }), { where: patch.where ?? s.where, replace: patch.replace ?? s.replace });
    redraw((n) => n + 1);
  };
  // The key: the chosen note's, else the part's most played, else the kick (or middle C).
  const [pitch, setPitch] = useState(() => {
    const picked = notes.find((n) => chosen.has(n.id))?.pitch;
    if (picked !== undefined) return picked;
    const counts = new Map<number, number>();
    for (const n of notes) counts.set(n.pitch, (counts.get(n.pitch) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (drums ? 36 : 60);
  });
  const beat = barTicks(style) / style.beatsPerBar;
  const range = s.where === 'view' ? view : { from: 0, to: len };
  const hits = useMemo(
    () => euclidNotes(s, pitch, range.from, range.to, beat),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.steps, s.pulses, s.rotation, s.rate, s.velocity, s.accentVelocity, s.accent, s.gate, pitch, range.from, range.to, beat],
  );
  useEffect(() => onPreview(hits), [hits, onPreview]);
  useEffect(() => () => onPreview(null), [onPreview]);
  const pattern = rotate(bjorklund(s.steps, s.pulses), s.rotation);
  // Which hits of one turn are accented (as euclidNotes writes them).
  const accents = new Set(
    euclidNotes(s, 0, 0, s.steps * s.rate, beat)
      .filter((n) => n.velocity === s.accentVelocity && s.accent !== 'off')
      .map((n) => Math.round(n.start / s.rate)),
  );
  const keyName = (k: number) => (drums ? kitKeyName(soundAt(track, k).voice, soundAt(track, k).pitch) : pitchName(k));
  const keys = drums ? rows : Array.from({ length: 61 }, (_, i) => 96 - i);
  const write = () => {
    const made = new Set(hits.map((h) => h.id));
    apply((ns) => ({ notes: placeEuclid(ns, hits, pitch, range.from, range.to, s.replace), ids: made }), true);
    onClose();
  };
  return (
    <>
      <div className="ntools__row">
        <span className="ntools__name">{drums ? 'Drum' : 'Note'}</span>
        <select className="input" aria-label={drums ? 'Drum key' : 'Note'} value={pitch} onChange={(e) => setPitch(Number(e.target.value))}>
          {keys.map((k) => (
            <option key={k} value={k}>
              {keyName(k)}
            </option>
          ))}
        </select>
        <span />
      </div>
      <div className="ntools__row">
        <span className="ntools__name">Pattern</span>
        <span className="ntools__pair">
          <label className="ntools__num">
            Steps
            <NumBox value={s.steps} min={1} max={32} label="Steps" onChange={(v) => set({ steps: v })} />
          </label>
          <label className="ntools__num">
            Hits
            <NumBox value={s.pulses} min={0} max={s.steps} label="Hits" onChange={(v) => set({ pulses: v })} />
          </label>
          <label className="ntools__num">
            Rotate
            <NumBox value={s.rotation} min={0} max={Math.max(0, s.steps - 1)} label="Rotation" onChange={(v) => set({ rotation: v })} />
          </label>
        </span>
        <span />
      </div>
      <div className="gen__steps" aria-label={`Pattern: ${s.pulses} hits over ${s.steps} steps`} role="img">
        {pattern.map((on, i) => (
          <span key={i} className="gen__step" data-on={on} data-accent={on && accents.has(i)} />
        ))}
      </div>
      <div className="ntools__row">
        <span className="ntools__name">Rate</span>
        <select className="input" aria-label="Rate" value={s.rate} onChange={(e) => set({ rate: Number(e.target.value) })}>
          {EUCLID_RATES.map((r) => (
            <option key={r.ticks} value={r.ticks}>
              {r.label}
            </option>
          ))}
        </select>
        <span />
      </div>
      <div className="ntools__row">
        <span className="ntools__name">Accent</span>
        <span className="ntools__pair">
          {seg(s.accent, EUCLID_ACCENTS, (v) => set({ accent: v }), 'Accent')}
          <label className="ntools__num">
            Velocity
            <NumBox value={s.velocity} min={1} max={127} label="Velocity" onChange={(v) => set({ velocity: v })} />
          </label>
          <label className="ntools__num">
            Accent
            <NumBox value={s.accentVelocity} min={1} max={127} label="Accent velocity" onChange={(v) => set({ accentVelocity: v })} />
          </label>
        </span>
        <span />
      </div>
      <div className="ntools__row">
        <span className="ntools__name">Fill</span>
        <span className="ntools__pair">
          {seg(
            s.where,
            [
              ['section', 'Whole section'],
              ['view', 'Bars shown'],
            ] as const,
            (v) => set({ where: v }),
            'Fill',
          )}
          <label className="ntools__check">
            <input type="checkbox" checked={s.replace} onChange={(e) => set({ replace: e.target.checked })} />
            Replace the key’s notes
          </label>
        </span>
        <span />
      </div>
      <div className="rbar__actions">
        <span className="hint">{hits.length} hits, outlined in the editor</span>
        <button className="btn" onClick={() => listen(style, track, hits, range.from, barTicks(style))}>
          Listen
        </button>
        <button className="btn" onClick={onClose}>
          Close
        </button>
        <button className="btn btn--primary" disabled={!hits.length && !s.replace} onClick={write}>
          Write
        </button>
      </div>
    </>
  );
}

/** The chords of the song's first part that plays `section`, a bar at a time (null when no part plays it). */
export function songSectionSlots(style: Style, section: SectionId): ShapeSlot[][] | null {
  const song = songOf(style);
  const i = song.findIndex((part) => part.section === section);
  if (i < 0) return null;
  const all = songChordSlots(song, style.source, style.beatsPerBar);
  const start = partStarts(song)[i]!;
  return all.slice(start, start + song[i]!.bars);
}

/** What the shapes are written from: a progression in a key, the song's chords, or the source chord. */
export function shapeSource(style: Style, section: SectionId, s: typeof shapeSettings): { bars: ShapeSlot[][]; text: string } | null {
  if (s.source === 'source')
    return { bars: [[{ beat: 0, chord: style.source }]], text: 'The chord the style is written over: the parts follow the left hand.' };
  if (s.source === 'song') {
    const bars = songSectionSlots(style, section);
    return bars ? { bars, text: 'The chords of the song’s first part that plays this section.' } : null;
  }
  const prog = PROGRESSIONS.find((x) => x.id === s.prog) ?? PROGRESSIONS[0]!;
  const root = s.root >= 0 ? s.root : (style.scale?.root ?? 9);
  const chords: Chord[][] = progressionChords(prog, root, s.mode);
  return { bars: evenSlots(chords, style.beatsPerBar), text: progressionBars(prog, root, s.mode).join('  ') };
}

function ShapesGen({ style, section, track, len, view, onPreview, apply, onClose, notes }: GenProps) {
  const [, redraw] = useState(0);
  const s = shapeSettings;
  // Starts in the Scale lock's key (else A minor).
  if (s.root < 0) {
    s.root = style.scale?.root ?? 9;
    s.mode = style.scale && !isMinorScale(style.scale.scale) ? 'major' : 'minor';
  }
  const set = (patch: Partial<typeof shapeSettings>) => {
    Object.assign(shapeSettings, patch);
    redraw((n) => n + 1);
  };
  const src = shapeSource(style, section, s);
  const lock = style.scale ? { root: style.scale.root, scale: style.scale.scale } : null;
  const range = s.where === 'view' ? view : { from: 0, to: len };
  const bar = barTicks(style);
  const made = useMemo(() => {
    if (!src) return [];
    const bars = Math.ceil((range.to - range.from) / bar);
    // From the section's first bar: the chords line up with the bars, whatever is shown.
    const first = Math.floor(range.from / bar);
    const all = shapeNotes(src.bars, {
      shape: s.shape,
      rhythm: s.rhythm,
      bars: first + bars,
      barTicks: bar,
      beatsPerBar: style.beatsPerBar,
      velocity: s.velocity,
      scale: lock,
    });
    return all.filter((n) => n.start >= range.from && n.start < range.to).map((n) => ({ ...n, length: Math.min(n.length, len - n.start) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src?.text, s.source, s.shape, s.rhythm, s.velocity, range.from, range.to, bar, lock?.root, lock?.scale, len]);
  useEffect(() => onPreview(made), [made, onPreview]);
  useEffect(() => () => onPreview(null), [onPreview]);
  const write = () => {
    const ids = new Set(made.map((n) => n.id));
    apply((ns) => ({ notes: [...(s.replace ? ns.filter((n) => n.start < range.from || n.start >= range.to) : ns), ...made], ids }), true);
    // Chords written in a key play as written (they don't follow the left hand's chord).
    if (s.source !== 'source' && s.asWritten && track.follow !== 'fixed') setTrack(track.id, { follow: 'fixed' });
    onClose();
  };
  const hasSong = songSectionSlots(style, section) !== null;
  return (
    <>
      <div className="ntools__row">
        <span className="ntools__name">Chords</span>
        {seg(
          s.source,
          [['progression', 'Progression'], ...(hasSong ? ([['song', 'Song chords']] as const) : []), ['source', 'Source chord']] as const,
          (v) => set({ source: v }),
          'Chords from',
        )}
        <span />
      </div>
      {s.source === 'progression' && (
        <div className="ntools__row">
          <span className="ntools__name">Progression</span>
          <span className="ntools__pair">
            <select className="input gen__prog" aria-label="Progression" value={s.prog} onChange={(e) => set({ prog: e.target.value })}>
              {PROGRESSIONS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
            <select
              className="input"
              aria-label="Key"
              value={`${s.root}-${s.mode}`}
              onChange={(e) => {
                const [r, m] = e.target.value.split('-');
                set({ root: Number(r), mode: m as KeyMode });
              }}
            >
              {(['major', 'minor'] as const).flatMap((m) =>
                NOTE_NAMES.map((_, r) => (
                  <option key={`${r}-${m}`} value={`${r}-${m}`}>
                    {keyName(r, m)}
                  </option>
                )),
              )}
            </select>
          </span>
          <span />
        </div>
      )}
      <p className="hint gen__src">{src ? src.text : 'No part of the song plays this section.'}</p>
      <div className="ntools__row">
        <span className="ntools__name">Voicing</span>
        <span className="gen__two">
          <select className="input" aria-label="Shape" value={s.shape} onChange={(e) => set({ shape: e.target.value as Shape })}>
            {SHAPES.map((x) => (
              <option key={x} value={x}>
                {SHAPE_NAMES[x]}
              </option>
            ))}
          </select>
          <select className="input" aria-label="Rhythm" value={s.rhythm} onChange={(e) => set({ rhythm: e.target.value as ShapeRhythm })}>
            {SHAPE_RHYTHMS.map((x) => (
              <option key={x} value={x}>
                {SHAPE_RHYTHM_NAMES[x]}
              </option>
            ))}
          </select>
        </span>
        <span />
      </div>
      <div className="ntools__row">
        <span className="ntools__name">Fill</span>
        <span className="ntools__pair">
          {seg(
            s.where,
            [
              ['section', 'Whole section'],
              ['view', 'Bars shown'],
            ] as const,
            (v) => set({ where: v }),
            'Fill',
          )}
          <label className="ntools__num">
            Velocity
            <NumBox value={s.velocity} min={1} max={127} label="Velocity" onChange={(v) => set({ velocity: v })} />
          </label>
        </span>
        <span />
      </div>
      <div className="ntools__row ntools__row--tall">
        <span className="ntools__name">Write</span>
        <span className="ntools__stack">
          <label className="ntools__check">
            <input type="checkbox" checked={s.replace} onChange={(e) => set({ replace: e.target.checked })} />
            Replace the part’s notes {s.where === 'view' ? 'in the bars shown' : ''}
          </label>
          {s.source !== 'source' && (
            <label className="ntools__check">
              <input type="checkbox" checked={s.asWritten} onChange={(e) => set({ asWritten: e.target.checked })} />
              Play as written (not following the left hand)
            </label>
          )}
        </span>
        <span />
      </div>
      <div className="rbar__actions">
        <span className="hint">{lock ? `Kept to ${scaleTitle(lock.root, lock.scale)}` : `${made.length} notes, outlined`}</span>
        <button className="btn" disabled={!made.length} onClick={() => listen(style, track, made, range.from, bar * 2)}>
          Listen
        </button>
        <button className="btn" onClick={onClose}>
          Close
        </button>
        <button className="btn btn--primary" disabled={!made.length && !(s.replace && notes.length)} onClick={write}>
          Write
        </button>
      </div>
    </>
  );
}

/** The part's step order: the mode, the step length and the take (seed). */
export function StepOrderPanel({ track, onClose }: { track: Track; onClose: () => void }) {
  const order = track.order ?? DEFAULT_STEP_ORDER;
  const set = (patch: Partial<typeof order>) => {
    const next = { ...order, ...patch };
    setTrack(track.id, { order: reorders(next) ? next : undefined }, `order-${track.id}-${Object.keys(patch).join()}`);
  };
  const random = order.mode === 'shuffle' || order.mode === 'wander' || order.mode === 'random';
  return (
    <div className="rbar__panel ntools ntools--tools gen" role="dialog" aria-label="Step order">
      <div className="ntools__head">
        <strong>Step order</strong>
        <span className="hint">The order this part’s steps play in. The notes stay as written; the editor outlines where they play.</span>
      </div>
      <div className="gen__modes" role="radiogroup" aria-label="Order">
        {STEP_ORDERS.map((m: StepOrderMode) => (
          <button key={m} className="seg__btn gen__mode" role="radio" aria-checked={order.mode === m} onClick={() => set({ mode: m })}>
            {STEP_ORDER_NAMES[m]}
          </button>
        ))}
      </div>
      <p className="hint gen__src">{STEP_ORDER_HINTS[order.mode]}</p>
      <div className="ntools__row">
        <span className="ntools__name">Step</span>
        {seg(
          order.rate,
          STEP_ORDER_RATES.map((r) => [r.ticks, r.label] as const),
          (v) => set({ rate: v }),
          'Step length',
        )}
        <span />
      </div>
      {random && (
        <div className="ntools__row">
          <span className="ntools__name">Take</span>
          <span className="hint">Take {order.seed}. Each bar plays the same way on every pass and in every file.</span>
          <button className="btn btn--small" onClick={() => set({ seed: 1 + ((order.seed + 1 + Math.floor(Math.random() * 9000)) % 99999) })}>
            New take
          </button>
        </div>
      )}
      <div className="rbar__actions">
        <span className="hint">{reorders(order) ? 'Style and MIDI files get the notes as they play.' : 'Plays as written.'}</span>
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
