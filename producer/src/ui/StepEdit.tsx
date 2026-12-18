// Step Rec / Edit, laid out like the event list of a Yamaha keyboard's Style
// Creator (PSR-SX, Genos): the part's notes one to a row with Meas, Beat and
// Clock, the event, the note (or the drum it plays), velocity and gate time;
// the cursor row in the display's green; the step-record settings beside it;
// and the function buttons along the bottom. A field of the cursor row is
// changed by typing, the mouse wheel (the keyboard's data dial), ▲ ▼ or a
// drag. With Step Rec on, keys played on the computer, on the screen or on a
// keyboard plugged in go in at the step position, which moves on one step.
// It edits the same notes as the note and drum editors.

import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Note, SectionId, Style, Track } from '../model';
import { PART_COLOR, sectionTicks } from '../model';
import { getState, redo, setNotes, toast, undo, useApp } from '../store/state';
import { transport } from '../play/transport';
import { down, noteDown, noteUp, onKeys, setNoteTap } from '../play/input';
import {
  FIELDS,
  FIELD_NAMES,
  GATES,
  STEP_LENGTHS,
  VELOCITIES,
  copyEvents,
  drumLabel,
  editNotes,
  enterStep,
  eventList,
  fieldText,
  formatGate,
  formatPosition,
  insertEvent,
  meterOf,
  nudgeField,
  pasteEvents,
  restStep,
  rollStep,
  setField,
  stepTicks,
  tieStep,
  undoStep,
  yamahaName,
  type Bounds,
  type EventClip,
  type Field,
  type Step,
  type StepLength,
} from '../app/stepEdit';
import { usePosition } from './TopBar';
import { useCompactParts, useTouch } from './layout';
import { useCanvasSize } from './canvas';
import { KeyBed, keysFrom, whitesThatFit } from './Keyboard';
import { sectionName } from './sectionNames';
import { ROLL_RAMPS, ROLL_RAMP_NAMES, ROLL_RATES, type RollRate } from '../theory/roll';
import { rollSettings, setRollSettings, useRollSettings } from './RollGlide';
import './stepEdit.css';

// ---- Opening Step edit from elsewhere (the Style Creator's StepEdit button) --------

let wanted = false;
const wantListeners = new Set<() => void>();

/** Show Step edit in the Make screen's editor (the next time it shows, or now). */
export function openStepEdit() {
  wanted = true;
  for (const l of wantListeners) l();
}

/** True once after openStepEdit(): the editor shows Step edit. */
export function takeStepEditRequest(): boolean {
  const w = wanted;
  wanted = false;
  return w;
}

export function onStepEditRequest(l: () => void): () => void {
  wantListeners.add(l);
  return () => wantListeners.delete(l);
}

// ---- What is kept while the view is closed and opened again ------------------------

interface Settings {
  base: StepLength;
  dotted: boolean;
  triplet: boolean;
  velocity: string;
  gate: string;
  keys: boolean | null;
  low: number;
  /** Drums: each hit entered rolls through its step at this rate ('off': a single hit). */
  roll: RollRate | 'off';
}
let settings: Settings = { base: '1/8', dotted: false, triplet: false, velocity: 'f', gate: 'Normal', keys: null, low: 48, roll: 'off' };
interface Place {
  cursor: string;
  pos: number;
  field: Field;
}
const places = new Map<string, Place>();
let clip: EventClip | null = null;

const END = 'end';

export function StepEdit({ track }: { track: Track }) {
  const { style, ui } = useApp();
  const sec = style?.sections[ui.section];
  if (!style || !sec) return null;
  return <Editor key={`${ui.section}-${track.id}`} style={style} section={ui.section} track={track} />;
}

function Editor({ style, section, track }: { style: Style; section: SectionId; track: Track }) {
  const touch = useTouch();
  const compact = useCompactParts();
  const sec = style.sections[section]!;
  const drums = track.part.startsWith('rhythm');
  const meter = meterOf(style);
  const end = sectionTicks(style, sec);
  const b: Bounds = { ...meter, end };
  const notes = sec.notes[track.id] ?? [];
  const list = useMemo(() => eventList(notes), [notes]);

  const placeKey = `${section}:${track.id}`;
  const saved = places.get(placeKey);
  const [cursor, setCursor] = useState<string>(saved?.cursor ?? list[0]?.id ?? END);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [field, setFieldCol] = useState<Field>(saved?.field ?? 'note');
  const [pos, setPos] = useState(saved?.pos ?? 0);
  const [editing, setEditing] = useState<string | null>(null);
  const [rec, setRec] = useState(false);
  const [opts, setOpts] = useState<Settings>(settings);
  const [steps, setSteps] = useState<Step[]>([]);
  const [jump, setJump] = useState('');
  const showKeys = opts.keys ?? !compact;

  useEffect(() => {
    places.set(placeKey, { cursor, pos, field });
  }, [placeKey, cursor, pos, field]);
  useEffect(() => {
    settings = opts;
  }, [opts]);

  const stepLen = stepTicks(opts.base, opts.dotted, opts.triplet);
  const velValue = VELOCITIES.find((v) => v.id === opts.velocity)?.value ?? null;
  const gatePct = GATES.find((g) => g.id === opts.gate)?.percent ?? 80;
  const stepOpts = { length: stepLen, velocity: velValue, gate: gatePct };

  // The cursor row (its event deleted elsewhere: the row now at the step position).
  let idx = cursor === END ? list.length : list.findIndex((n) => n.id === cursor);
  if (idx < 0) {
    idx = list.findIndex((n) => n.start >= pos);
    if (idx < 0) idx = list.length;
  }
  const cur: Note | null = list[idx] ?? null;
  const anchorIdx = anchor ? list.findIndex((n) => n.id === anchor) : -1;
  const [r0, r1] = anchorIdx >= 0 && cur ? [Math.min(anchorIdx, idx), Math.max(anchorIdx, idx)] : [idx, idx];
  const chosen = useMemo(() => new Set(list.slice(r0, r1 + 1).map((n) => n.id)), [list, r0, r1]);
  // Where the next step goes: before the first row at or after it.
  let posRow = list.findIndex((n) => n.start >= pos);
  if (posRow < 0) posRow = list.length;

  const apply = (fn: (ns: Note[]) => Note[], merge?: string) => setNotes(section, track.id, fn, merge);
  const liveNotes = () => getState().style?.sections[section]?.notes[track.id] ?? [];

  const audition = (pitch: number, velocity: number) => {
    void transport.keyDown(track, pitch, velocity);
    setTimeout(() => transport.keyUp(track, pitch), 220);
  };

  const moveTo = (i: number, extend = false) => {
    const j = Math.max(0, Math.min(list.length, i));
    const id = j < list.length ? list[j]!.id : END;
    if (extend && id !== END) {
      if (!anchor && cur) setAnchor(cur.id);
    } else setAnchor(null);
    setCursor(id);
    setEditing(null);
    if (j < list.length) setPos(list[j]!.start);
  };

  const nudge = (delta: number, f: Field = field) => {
    if (!cur) return;
    const field = f;
    const ids = chosen;
    apply((ns) => editNotes(ns, ids, (n) => nudgeField(n, field, delta, b)), `stp-${field}-${cur.id}-${ids.size}`);
    const moved = nudgeField(cur, field, delta, b);
    if (field === 'meas' || field === 'beat' || field === 'clock') setPos(moved.start);
    if (field === 'note' && moved.pitch !== cur.pitch) audition(moved.pitch, cur.velocity);
  };

  const commit = (text: string): boolean => {
    if (!cur) return true;
    const one = setField(cur, field, text, b);
    if (!one) {
      toast(field === 'note' ? 'Type a note such as C3 or F#2 (middle C is C3).' : `That ${FIELD_NAMES[field].toLowerCase()} doesn't fit here.`);
      return false;
    }
    apply((ns) => editNotes(ns, chosen, (n) => setField(n, field, text, b)));
    if (field === 'meas' || field === 'beat' || field === 'clock') setPos(one.start);
    return true;
  };

  const remove = () => {
    if (!cur) return;
    const ids = chosen;
    const next = list[r1 + 1];
    apply((ns) => ns.filter((n) => !ids.has(n.id)));
    setCursor(next?.id ?? END);
    setAnchor(null);
  };

  const insert = () => {
    if (pos >= end) return;
    const pitch = cur?.pitch ?? list[list.length - 1]?.pitch ?? (drums ? 36 : 60);
    const velocity = velValue ?? cur?.velocity ?? 100;
    const length = Math.max(1, Math.round((stepLen * gatePct) / 100));
    const r = insertEvent(liveNotes(), { pitch, start: pos, length, velocity }, b);
    apply(() => r.notes);
    setCursor(r.id);
    setAnchor(null);
    audition(pitch, velocity);
  };

  const copy = () => {
    if (!cur) return;
    clip = copyEvents(notes, chosen);
    toast(clip.length === 1 ? 'Event copied. Paste puts it at the step position.' : `${clip.length} events copied. Paste puts them at the step position.`);
  };

  const paste = () => {
    if (!clip?.length) return;
    const r = pasteEvents(liveNotes(), clip, pos, b);
    if (!r.ids.length) return;
    apply(() => r.notes);
    setCursor(r.ids[0]!);
    setAnchor(null);
  };

  const jumpTo = (meas: number) => {
    if (!Number.isFinite(meas) || meas < 1 || meas > sec.bars) {
      toast(`Choose a measure from 1 to ${sec.bars}.`);
      return;
    }
    const t = (meas - 1) * meter.bar;
    const i = list.findIndex((n) => n.start >= t);
    setPos(t);
    setCursor(i >= 0 ? list[i]!.id : END);
    setAnchor(null);
    setJump('');
  };

  // ---- Step recording ----------------------------------------------------------

  const step = useRef({ pos, opts: stepOpts, steps, end, notes: liveNotes });
  step.current = { pos, opts: stepOpts, steps, end, notes: liveNotes };

  const pushStep = (s: Step, ns?: Note[]) => {
    if (ns) apply(() => ns);
    setSteps((list) => [...list.slice(-199), s]);
    setPos(s.to);
    if (s.added[0]) setCursor(s.added[0]);
    else {
      // The cursor goes to the row at the new position.
      const after = eventList(ns ?? liveNotes()).find((n) => n.start >= s.to);
      setCursor(after?.id ?? END);
    }
    setAnchor(null);
  };
  const atEnd = () => toast('That is the end of the section. Jump to a measure or move the cursor to go on.');

  const enter = (played: { pitch: number; velocity: number }[]) => {
    const s = step.current;
    const r =
      drums && opts.roll !== 'off'
        ? rollStep(s.notes(), s.pos, played, s.opts, s.end, { ...rollSettings(), rate: opts.roll })
        : enterStep(s.notes(), s.pos, played, s.opts, s.end);
    if (!r) return atEnd();
    pushStep(r.step, r.notes);
  };
  const rest = () => {
    const s = restStep(pos, stepOpts, end);
    if (!s) return atEnd();
    pushStep(s);
  };
  const tie = () => {
    const r = tieStep(liveNotes(), steps[steps.length - 1], pos, stepOpts, end);
    if (!r) return atEnd();
    pushStep(r.step, r.notes);
  };
  const back = () => {
    const last = steps[steps.length - 1];
    if (!last) return;
    const r = undoStep(liveNotes(), last);
    apply(() => r.notes);
    setSteps((l) => l.slice(0, -1));
    setPos(r.pos);
    const before = steps[steps.length - 2];
    const at = eventList(r.notes).find((n) => n.start >= r.pos);
    setCursor(before?.ids[0] ?? at?.id ?? END);
    setAnchor(null);
  };

  // Keys played: notes held together go in as one chord when the last is let go.
  useEffect(() => {
    if (!rec) return;
    const held = new Set<number>();
    const chord = new Map<number, number>();
    setNoteTap({
      down(pitch, velocity) {
        held.add(pitch);
        if (!chord.has(pitch)) chord.set(pitch, velocity);
      },
      up(pitch) {
        held.delete(pitch);
        if (held.size || !chord.size) return;
        const played = [...chord].map(([p, v]) => ({ pitch: p, velocity: v }));
        chord.clear();
        enterRef.current(played);
      },
    });
    return () => setNoteTap(null);
  }, [rec]);
  const enterRef = useRef(enter);
  enterRef.current = enter;

  // ---- Keys of the computer keyboard ----------------------------------------------

  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (document.querySelector('.scrim')) return;
    const mod = e.ctrlKey || e.metaKey;
    const run = (f: () => void) => {
      e.preventDefault();
      f();
    };
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'c') run(copy);
      else if (k === 'v') run(paste);
      return;
    }
    if (e.altKey) return;
    const page = Math.max(4, Math.floor((listRef.current?.clientHeight ?? 300) / rowH) - 1);
    const fi = FIELDS.indexOf(field);
    if (e.key === 'ArrowUp') run(() => moveTo(idx - 1, e.shiftKey));
    else if (e.key === 'ArrowDown') run(() => moveTo(idx + 1, e.shiftKey));
    else if (e.key === 'PageUp') run(() => moveTo(idx - page, e.shiftKey));
    else if (e.key === 'PageDown') run(() => moveTo(idx + page, e.shiftKey));
    else if (e.key === 'Home') run(() => moveTo(0));
    else if (e.key === 'End') run(() => moveTo(list.length));
    else if (e.key === 'ArrowLeft') run(() => setFieldCol(FIELDS[Math.max(0, fi - 1)]!));
    else if (e.key === 'ArrowRight') run(() => setFieldCol(FIELDS[Math.min(FIELDS.length - 1, fi + 1)]!));
    else if (e.key === '+' || e.key === '=') run(() => nudge(1));
    else if (e.key === '-' || e.key === '_') run(() => nudge(-1));
    else if (e.key === 'Delete') run(remove);
    else if (e.key === 'Backspace') run(rec && steps.length ? back : remove);
    else if (e.key === 'Insert') run(insert);
    else if ((e.key === 'Enter' || e.key === 'F2') && cur) run(() => setEditing(fieldText(cur, field, meter, false)));
    else if (/^[0-9]$/.test(e.key) && cur && field !== 'note') run(() => setEditing(e.key));
    else if (e.key === 'Escape' && anchor) run(() => setAnchor(null));
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  // ---- The list: wheel and drag on the cursor row ------------------------------------

  const rowH = touch ? 40 : 24;
  const listRef = useRef<HTMLDivElement>(null);
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  const wheelAcc = useRef(0);
  const dial = (e: WheelEvent, f: Field = field) => {
    e.preventDefault();
    const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    if (Math.abs(d) >= 50) wheelAcc.current = 0;
    else {
      wheelAcc.current += d;
      if (Math.abs(wheelAcc.current) < 50) return;
      wheelAcc.current = 0;
    }
    nudge((d < 0 ? 1 : -1) * (e.shiftKey ? 10 : 1), f);
  };
  wheelRef.current = (e: WheelEvent) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>('[data-field]');
    if (!cell || cell.closest('[data-cur="true"]') === null || !cur) return;
    const f = cell.dataset.field as Field;
    if (f !== field) setFieldCol(f);
    dial(e, f);
  };
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const w = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener('wheel', w, { passive: false });
    return () => el.removeEventListener('wheel', w);
  }, []);
  const dialRef = useRef<HTMLDivElement>(null);
  const dialWheel = useRef<(e: WheelEvent) => void>(() => {});
  dialWheel.current = dial;
  useEffect(() => {
    const el = dialRef.current;
    if (!el) return;
    const w = (e: WheelEvent) => dialWheel.current(e);
    el.addEventListener('wheel', w, { passive: false });
    return () => el.removeEventListener('wheel', w);
  }, []);

  const drag = useRef<{ y: number; done: number; moved: boolean; field: Field; id: string } | null>(null);
  const onCellDown = (e: React.PointerEvent, n: Note | null, f: Field | null) => {
    if (e.button !== 0) return;
    const i = n ? list.findIndex((x) => x.id === n.id) : list.length;
    if (!n || n.id !== cur?.id || !f) {
      moveTo(i, e.shiftKey);
      if (f) setFieldCol(f);
      return;
    }
    drag.current = { y: e.clientY, done: 0, moved: false, field: f, id: n.id };
    if (f !== field) setFieldCol(f);
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onCellMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const steps = Math.trunc((d.y - e.clientY) / 8);
    if (steps !== d.done) {
      d.moved = true;
      nudge(steps - d.done, d.field);
      d.done = steps;
    }
  };
  const onCellUp = (f: Field) => {
    const d = drag.current;
    drag.current = null;
    // A tap on the cursor's field (no drag): type its value.
    if (d && !d.moved && d.field === f && f === field && cur) setEditing(fieldText(cur, f, meter, false));
  };

  // Keep the cursor row in view.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[data-cur="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [cursor, idx]);

  const fieldIdx = FIELDS.indexOf(field);
  const label = (n: Note) => (drums ? drumLabel(n.pitch, track.voice) : yamahaName(n.pitch));

  // ---- Drawing --------------------------------------------------------------------

  const recPanel = (
    <StepPanel
      compact={compact}
      rec={rec}
      setRec={setRec}
      opts={opts}
      setOpts={setOpts}
      stepLen={stepLen}
      pos={formatPosition(Math.min(pos, end), meter)}
      atEnd={pos >= end}
      onRest={rest}
      onTie={tie}
      onBack={back}
      canBack={steps.length > 0}
      drums={drums}
    />
  );

  const keysBtn = (
    <button
      className="stp__btn"
      aria-pressed={showKeys}
      title="Keys on the screen to step-record with"
      onClick={() => setOpts((o) => ({ ...o, keys: !showKeys }))}
    >
      Keys
    </button>
  );

  return (
    <div className="stp" data-touch={touch} data-compact={compact} data-rec={rec}>
      {compact ? (
        <div className="stp__bar" role="toolbar" aria-label="Step Rec">
          <span className="stp__chip" style={{ background: PART_COLOR[track.part] }} />
          <span className="stp__pos" title="Where the next step goes">
            <output>{pos >= end ? 'End' : formatPosition(pos, meter)}</output>
          </span>
          <button className="stp__btn stp__recbtn" aria-pressed={rec} onClick={() => setRec(!rec)}>
            <span className="stp__dot" aria-hidden="true" />
            Step Rec
          </button>
          {recPanel}
          {keysBtn}
        </div>
      ) : (
        <div className="stp__title">
          <span className="stp__chip" style={{ background: PART_COLOR[track.part] }} />
          <span className="stp__name">{`Step ${rec ? 'Rec' : 'Edit'} · ${track.name} · ${sectionName(section)}`}</span>
          <span className="stp__pos" title="Where the next step goes">
            <span className="stp__label">Step</span>
            <output>{pos >= end ? 'End' : formatPosition(pos, meter)}</output>
          </span>
          <span className="stp__grow" />
          {keysBtn}
        </div>
      )}
      <div className="stp__main">
        <div className="stp__listwrap">
          <div className="stp__head" role="row">
            <span />
            <span>Meas</span>
            <span>Beat</span>
            <span>Clock</span>
            <span>Event</span>
            <span>{drums ? 'Drum' : 'Note'}</span>
            <span>Vel</span>
            <span>Gate</span>
          </div>
          <div className="stp__list" ref={listRef} role="grid" aria-label={`${track.name} events`} style={{ ['--row' as string]: `${rowH}px` }}>
            {list.map((n, i) => (
              <Row
                key={n.id}
                n={n}
                text={rowText(n, meter, label)}
                isCur={i === idx}
                inRange={chosen.has(n.id) && i !== idx}
                atPos={i === posRow}
                field={i === idx ? fieldIdx : -1}
                editing={i === idx ? editing : null}
                onDown={onCellDown}
                onMove={onCellMove}
                onUp={onCellUp}
                onEdit={setEditing}
                onCommit={(t) => {
                  if (commit(t)) setEditing(null);
                }}
              />
            ))}
            <div
              className="stp__row stp__row--end"
              role="row"
              data-cur={idx === list.length}
              data-pos={posRow === list.length}
              aria-selected={idx === list.length}
              onPointerDown={(e) => onCellDown(e, null, null)}
            >
              <span className="stp__mark" aria-hidden="true" />
              <span>{formatPosition(end, meter).slice(0, 3)}</span>
              <span>{formatPosition(end, meter).slice(4, 5)}</span>
              <span>{formatPosition(end, meter).slice(6)}</span>
              <span className="stp__ev">End</span>
              <span />
              <span />
              <span />
            </div>
            <PlayMark listRef={listRef} list={list} section={section} />
          </div>
        </div>
        {!compact && recPanel}
      </div>
      {showKeys && <StepKeys low={opts.low} setLow={(low) => setOpts((o) => ({ ...o, low }))} rec={rec} />}
      <div className="stp__fn" role="toolbar" aria-label="Edit">
        <button className="stp__fbtn" onClick={insert} disabled={pos >= end} title="A new note at the step position (Insert)">
          Insert
        </button>
        <button className="stp__fbtn" onClick={remove} disabled={!cur} title="Delete the cursor event (Delete)">
          Delete
        </button>
        <button className="stp__fbtn" onClick={copy} disabled={!cur} title="Copy the cursor event (Ctrl+C; Shift+arrows choose more)">
          Copy
        </button>
        <button className="stp__fbtn" onClick={paste} disabled={!clip?.length || pos >= end} title="Paste at the step position (Ctrl+V)">
          Paste
        </button>
        <button className="stp__fbtn" onClick={undo} disabled={!getState().canUndo} title="Undo (Ctrl+Z)">
          Undo
        </button>
        <button className="stp__fbtn" onClick={redo} disabled={!getState().canRedo} title="Redo (Ctrl+Y)">
          Redo
        </button>
        <form
          className="stp__jump"
          onSubmit={(e) => {
            e.preventDefault();
            jumpTo(Number(jump));
          }}
        >
          <input
            className="stp__in"
            inputMode="numeric"
            aria-label="Measure to jump to"
            placeholder="Meas"
            value={jump}
            onChange={(e) => setJump(e.target.value.replace(/\D/g, '').slice(0, 3))}
          />
          <button className="stp__fbtn" type="submit" disabled={!jump}>
            Jump
          </button>
        </form>
        <span className="stp__grow" />
        <div className="stp__dial" ref={dialRef} title={cur ? `${FIELD_NAMES[field]}: turn the mouse wheel here or use ▼ ▲` : undefined}>
          <span className="stp__dialname">{FIELD_NAMES[field]}</span>
          <button className="stp__fbtn stp__fbtn--arrow" aria-label={`${FIELD_NAMES[field]} down`} disabled={!cur} onClick={() => nudge(-1)}>
            ▼
          </button>
          <button className="stp__fbtn stp__fbtn--arrow" aria-label={`${FIELD_NAMES[field]} up`} disabled={!cur} onClick={() => nudge(1)}>
            ▲
          </button>
        </div>
      </div>
    </div>
  );
}

function rowText(n: Note, m: { bar: number; beat: number }, label: (n: Note) => string): string[] {
  return [fieldText(n, 'meas', m), fieldText(n, 'beat', m), fieldText(n, 'clock', m), label(n), fieldText(n, 'vel', m), fieldText(n, 'gate', m)];
}

const Row = memo(function Row({
  n,
  text,
  isCur,
  inRange,
  atPos,
  field,
  editing,
  onDown,
  onMove,
  onUp,
  onEdit,
  onCommit,
}: {
  n: Note;
  text: string[];
  isCur: boolean;
  inRange: boolean;
  atPos: boolean;
  field: number;
  editing: string | null;
  onDown: (e: React.PointerEvent, n: Note, f: Field) => void;
  onMove: (e: React.PointerEvent) => void;
  onUp: (f: Field) => void;
  onEdit: (t: string | null) => void;
  onCommit: (t: string) => void;
}) {
  const cell = (i: number) => {
    const f = FIELDS[i]!;
    const on = i === field;
    return (
      <span
        key={f}
        className={f === 'note' ? 'stp__cell stp__note' : 'stp__cell'}
        role="gridcell"
        data-field={f}
        data-on={on}
        aria-label={`${FIELD_NAMES[f]} ${text[i]}`}
        onPointerDown={(e) => onDown(e, n, f)}
        onPointerMove={onMove}
        onPointerUp={() => onUp(f)}
        onPointerCancel={() => onUp(f)}
      >
        {on && editing !== null ? (
          <input
            className="stp__in stp__in--cell"
            autoFocus
            inputMode={f === 'note' ? 'text' : 'numeric'}
            aria-label={FIELD_NAMES[f]}
            value={editing}
            onChange={(e) => onEdit(e.target.value)}
            onFocus={(e) => e.target.select()}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onCommit(editing);
              else if (e.key === 'Escape') onEdit(null);
              e.stopPropagation();
            }}
            onBlur={() => onEdit(null)}
          />
        ) : (
          text[i]
        )}
      </span>
    );
  };
  return (
    <div className="stp__row" role="row" data-id={n.id} data-cur={isCur} data-range={inRange} data-pos={atPos} aria-selected={isCur}>
      <span className="stp__mark" aria-hidden="true" />
      {cell(0)}
      {cell(1)}
      {cell(2)}
      <span className="stp__ev">Note</span>
      {cell(3)}
      {cell(4)}
      {cell(5)}
    </div>
  );
});

/** The event playing marked while the section plays (drawn straight onto the rows: no redraw of the list). */
function PlayMark({ listRef, list, section }: { listRef: React.RefObject<HTMLDivElement | null>; list: Note[]; section: SectionId }) {
  const pos = usePosition();
  const last = useRef<string | null>(null);
  const here = pos.state === 'playing' && pos.section === section;
  let id: string | null = null;
  if (here) {
    for (const n of list) {
      if (n.start > pos.tick) break;
      id = n.id;
    }
  }
  useEffect(() => {
    if (id === last.current) return;
    const box = listRef.current;
    if (!box) return;
    if (last.current) box.querySelector(`[data-id="${last.current}"]`)?.removeAttribute('data-play');
    last.current = id;
    if (!id) return;
    const el = box.querySelector<HTMLElement>(`[data-id="${id}"]`);
    if (!el) return;
    el.setAttribute('data-play', 'true');
    // Follow the playing row when it leaves the list's view.
    const top = el.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, top - el.offsetHeight);
  });
  return null;
}

/** ◄ value ►: the previous or next of a short list. */
function Cycle<T extends string>({
  label,
  items,
  value,
  show,
  onChange,
}: {
  label: string;
  items: readonly T[];
  value: T;
  show: string;
  onChange: (v: T) => void;
}) {
  const i = Math.max(0, items.indexOf(value));
  return (
    <div className="stp__param">
      <span className="stp__plabel">{label}</span>
      <output className="stp__pval">{show}</output>
      <span className="stp__arrows">
        <button aria-label={`${label}: previous`} disabled={i === 0} onClick={() => onChange(items[i - 1]!)}>
          ◄
        </button>
        <button aria-label={`${label}: next`} disabled={i === items.length - 1} onClick={() => onChange(items[i + 1]!)}>
          ►
        </button>
      </span>
    </div>
  );
}

function StepPanel({
  compact,
  rec,
  setRec,
  opts,
  setOpts,
  stepLen,
  pos,
  atEnd,
  onRest,
  onTie,
  onBack,
  canBack,
  drums,
}: {
  drums: boolean;
  compact: boolean;
  rec: boolean;
  setRec: (v: boolean) => void;
  opts: Settings;
  setOpts: (f: (o: Settings) => Settings) => void;
  stepLen: number;
  pos: string;
  atEnd: boolean;
  onRest: () => void;
  onTie: () => void;
  onBack: () => void;
  canBack: boolean;
}) {
  const vel = VELOCITIES.find((v) => v.id === opts.velocity) ?? VELOCITIES[0]!;
  const gate = GATES.find((g) => g.id === opts.gate) ?? GATES[0]!;
  const set = (p: Partial<Settings>) => setOpts((o) => ({ ...o, ...p }));
  const roll = useRollSettings();
  const rollItems = ['off', ...ROLL_RATES] as const;
  const actions = (
    <>
      <button className="stp__btn" onClick={onRest} disabled={atEnd} title="A rest: the step position moves on one step">
        Rest
      </button>
      <button className="stp__btn" onClick={onTie} disabled={atEnd} title="The notes of the step before hold on through one more step">
        Tie
      </button>
      <button className="stp__btn" onClick={onBack} disabled={!canBack} title="Take back the last step (Backspace)">
        Back
      </button>
    </>
  );
  if (compact)
    return (
      <>
        <select className="stp__sel" aria-label="Step" value={opts.base} onChange={(e) => set({ base: e.target.value as StepLength })}>
          {STEP_LENGTHS.map((s) => (
            <option key={s.id}>{s.id}</option>
          ))}
        </select>
        <button className="stp__btn" aria-pressed={opts.dotted} onClick={() => set({ dotted: !opts.dotted })}>
          Dotted
        </button>
        <button className="stp__btn" aria-pressed={opts.triplet} onClick={() => set({ triplet: !opts.triplet })}>
          Triplet
        </button>
        <select className="stp__sel" aria-label="Velocity" value={opts.velocity} onChange={(e) => set({ velocity: e.target.value })}>
          {VELOCITIES.map((v) => (
            <option key={v.id} value={v.id}>
              {v.value === null ? 'Kbd vel.' : `${v.id} ${v.value}`}
            </option>
          ))}
        </select>
        <select className="stp__sel" aria-label="Gate time" value={opts.gate} onChange={(e) => set({ gate: e.target.value })}>
          {GATES.map((g) => (
            <option key={g.id} value={g.id}>
              {`${g.id} ${g.percent}%`}
            </option>
          ))}
        </select>
        {drums && (
          <select
            className="stp__sel"
            aria-label="Roll"
            title="Each hit rolls through its step"
            value={opts.roll}
            onChange={(e) => set({ roll: e.target.value as Settings['roll'] })}
          >
            {rollItems.map((r) => (
              <option key={r} value={r}>
                {r === 'off' ? 'No roll' : `Roll ${r}`}
              </option>
            ))}
          </select>
        )}
        {drums && opts.roll !== 'off' && (
          <select
            className="stp__sel"
            aria-label="Roll velocity"
            value={roll.ramp}
            onChange={(e) => setRollSettings({ ramp: e.target.value as typeof roll.ramp })}
          >
            {ROLL_RAMPS.map((r) => (
              <option key={r} value={r}>
                {ROLL_RAMP_NAMES[r]}
              </option>
            ))}
          </select>
        )}
        {actions}
      </>
    );
  return (
    <div className="stp__panel" aria-label="Step Rec">
      <div className="stp__ptitle">
        <button className="stp__btn stp__recbtn" aria-pressed={rec} onClick={() => setRec(!rec)} title="Keys played go in at the step position">
          <span className="stp__dot" aria-hidden="true" />
          Step Rec {rec ? 'On' : 'Off'}
        </button>
        <output className="stp__ppos">{atEnd ? 'End' : pos}</output>
      </div>
      <div className="stp__lens" role="radiogroup" aria-label="Step length">
        {STEP_LENGTHS.map((s) => (
          <button key={s.id} className="stp__btn" role="radio" aria-checked={opts.base === s.id} onClick={() => set({ base: s.id })}>
            {s.id}
          </button>
        ))}
        <button className="stp__btn" aria-pressed={opts.dotted} onClick={() => set({ dotted: !opts.dotted })}>
          Dotted
        </button>
        <button className="stp__btn" aria-pressed={opts.triplet} onClick={() => set({ triplet: !opts.triplet })}>
          Triplet
        </button>
        <output className="stp__steplen" title="The step, in clocks">
          {formatGate(stepLen)}
        </output>
      </div>
      <Cycle
        label="Velocity"
        items={VELOCITIES.map((v) => v.id)}
        value={vel.id}
        show={vel.value === null ? 'Kbd' : `${vel.id}  ${vel.value}`}
        onChange={(v) => set({ velocity: v })}
      />
      <Cycle label="Gate time" items={GATES.map((g) => g.id)} value={gate.id} show={`${gate.id}  ${gate.percent}%`} onChange={(g) => set({ gate: g })} />
      {drums && (
        <Cycle<RollRate | 'off'>
          label="Roll"
          items={rollItems}
          value={opts.roll}
          show={opts.roll === 'off' ? 'Off' : opts.roll}
          onChange={(r) => set({ roll: r })}
        />
      )}
      {drums && opts.roll !== 'off' && (
        <Cycle label="Roll velocity" items={ROLL_RAMPS} value={roll.ramp} show={ROLL_RAMP_NAMES[roll.ramp]} onChange={(r) => setRollSettings({ ramp: r })} />
      )}
      <div className="stp__acts">{actions}</div>
      <p className="stp__hint">
        {rec && drums && opts.roll !== 'off'
          ? `Play a drum: it rolls through the step at ${opts.roll}, ${ROLL_RAMP_NAMES[roll.ramp].toLowerCase()}.`
          : rec
            ? 'Play a note or chord: keys A–K (Z / X: octave), the keys below or a USB keyboard.'
            : 'Turn on Step Rec, then play notes to enter them step by step.'}
      </p>
    </div>
  );
}

// ---- Keys on the screen ------------------------------------------------------------

let keysVersion = 0;
const keysSub = (l: () => void) =>
  onKeys(() => {
    keysVersion++;
    l();
  });

function StepKeys({ low, setLow, rec }: { low: number; setLow: (n: number) => void; rec: boolean }) {
  useSyncExternalStore(keysSub, () => keysVersion);
  const box = useRef<HTMLDivElement>(null);
  const { w } = useCanvasSize(box);
  const keys = keysFrom(low, whitesThatFit(w, 26, 10, 36));
  return (
    <div className="stp__keys" data-rec={rec}>
      <span className="stp__oct">
        <button className="stp__btn" aria-label="Keys an octave lower" disabled={low <= 12} onClick={() => setLow(Math.max(12, low - 12))}>
          ◄
        </button>
        <button className="stp__btn" aria-label="Keys an octave higher" disabled={low >= 96} onClick={() => setLow(Math.min(96, low + 12))}>
          ►
        </button>
      </span>
      <div className="stp__bed" ref={box}>
        <KeyBed className="keys stp__kb" keys={keys} name={yamahaName} isDown={(p) => down.has(p)} onDown={noteDown} onUp={noteUp} />
      </div>
    </div>
  );
}
