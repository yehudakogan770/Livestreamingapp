// The musical helpers on the screen: the arpeggiator's settings (for a part,
// and for Play live's right hand), Scale lock, groove and swing, chord
// progressions (for a song part or written into a section), and the piano
// folded to the scale's notes.

import { useMemo, useRef, useState } from 'react';
import type { Note, SectionId, Style, Track } from '../model';
import { barTicks } from '../model';
import { change, setTrack, toast } from '../store/state';
import { arpSettingsChanged } from '../play/input';
import { ARP_MODES, ARP_MODE_NAMES, ARP_RATES, ARP_RATE_NAMES, arpOf, type ArpSettings } from '../theory/arp';
import { DEFAULT_SCALE_LOCK, SCALE_IDS, SCALE_NAMES, isMinorScale, scaleTitle, type ScaleLock } from '../theory/scales';
import { GROOVE_FEELS, GROOVE_FEEL_NAMES, GROOVE_PRESETS, STRAIGHT_GROOVE, applyGroove, isStraight, presetOf, type Groove } from '../theory/groove';
import {
  BASS_RHYTHMS,
  CHORD_RHYTHMS,
  MOODS,
  PROGRESSIONS,
  keyName,
  numeralsText,
  progressionBars,
  progressionNotes,
  type BassRhythm,
  type ChordRhythm,
  type KeyMode,
  type Mood,
} from '../theory/progressions';
import { NOTE_NAMES } from '../theory/chords';
import { velocityFrom } from './Keyboard';
import { Dialog } from './Dialog';
import { sectionName } from './sectionNames';
import './helpers.css';

// ---- Icons (16 × 16, currentColor, drawn like editIcons.tsx) ------------------------

const ic = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const ArpIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...ic} d="M2 13h2.5v-3H7V7h2.5V4H12" />
    <path {...ic} d="M12 4h2" />
  </svg>
);
export const ScaleIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...ic} d="M2 3.5h12M2 6.5h12M2 9.5h12M2 12.5h12" opacity="0.45" />
    <path {...ic} d="M2 3.5h5M2 9.5h9M2 12.5h4" />
  </svg>
);
export const GrooveIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...ic} d="M2 12V5M6.5 12V8M9 12V5M13.5 12V8" />
  </svg>
);

// ---- Arpeggiator ---------------------------------------------------------------------------

/** The arpeggiator's settings, one row each (Latch only where keys are played live). */
export function ArpFields({ arp, onChange, live = false }: { arp: ArpSettings; onChange: (patch: Partial<ArpSettings>) => void; live?: boolean }) {
  return (
    <>
      <label className="rbar__row">
        <span>Mode</span>
        <select className="input" value={arp.mode} onChange={(e) => onChange({ mode: e.target.value as ArpSettings['mode'] })}>
          {ARP_MODES.map((m) => (
            <option key={m} value={m}>
              {ARP_MODE_NAMES[m]}
            </option>
          ))}
        </select>
      </label>
      <label className="rbar__row">
        <span>Rate</span>
        <select className="input" value={arp.rate} onChange={(e) => onChange({ rate: e.target.value as ArpSettings['rate'] })}>
          {ARP_RATES.map((r) => (
            <option key={r} value={r}>
              {ARP_RATE_NAMES[r]}
            </option>
          ))}
        </select>
      </label>
      <label className="rbar__row">
        <span>Octaves</span>
        <select className="input" value={arp.octaves} onChange={(e) => onChange({ octaves: Number(e.target.value) })}>
          {[1, 2, 3, 4].map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </label>
      <label className="rbar__row">
        <span>Gate</span>
        <input type="range" min={5} max={100} step={5} value={Math.round(arp.gate * 100)} onChange={(e) => onChange({ gate: Number(e.target.value) / 100 })} />
        <output>{Math.round(arp.gate * 100)}%</output>
      </label>
      <label className="rbar__row">
        <span>Swing</span>
        <input type="range" min={50} max={75} step={1} value={arp.swing} onChange={(e) => onChange({ swing: Number(e.target.value) })} />
        <output>{arp.swing}%</output>
      </label>
      {live && (
        <label className="help__check">
          <input type="checkbox" checked={arp.latch} onChange={(e) => onChange({ latch: e.target.checked })} />
          <span>Latch: keep playing after the keys are let go</span>
        </label>
      )}
    </>
  );
}

/** Change a part's arpeggiator (each control's changes join into one undo step). */
export function setTrackArp(track: Track, patch: Partial<ArpSettings>) {
  setTrack(track.id, { arp: { ...arpOf(track), ...patch } }, `arp-${track.id}-${Object.keys(patch).join()}`);
  // The live arpeggiator reads the part's settings at every step: turned off or unlatched, it lets go now.
  queueMicrotask(arpSettingsChanged);
}

/** The note editor's Arpeggiate panel: the part's settings, then the chosen notes become the steps. */
export function ArpPanel({ track, count, onApply, onClose }: { track: Track; count: number; onApply: () => void; onClose: () => void }) {
  const arp = arpOf(track);
  return (
    <div className="rbar__panel" role="dialog" aria-label="Arpeggiate">
      <ArpFields arp={arp} onChange={(p) => setTrackArp(track, p)} />
      <p className="hint help__note">
        The chosen notes are played as the arpeggio and replaced by its notes. The part plays these settings live when Arp is on.
      </p>
      <div className="rbar__actions">
        <span className="hint">
          {count} {count === 1 ? 'note' : 'notes'}
        </span>
        <button className="btn" onClick={onClose}>
          Close
        </button>
        <button className="btn btn--primary" disabled={!count} onClick={onApply}>
          Arpeggiate
        </button>
      </div>
    </div>
  );
}

/** The keys' Arp switch, with its settings beside it (the part being played, or Play live's right hand). */
export function ArpSwitch({ arp, onChange, label = 'Arp' }: { arp: ArpSettings; onChange: (patch: Partial<ArpSettings>) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="help__arp">
      <button className="btn btn--small" aria-pressed={arp.on} title="Arpeggiator: held keys play one after another" onClick={() => onChange({ on: !arp.on })}>
        {label}
      </button>
      <button
        className="btn btn--small help__more"
        aria-expanded={open}
        aria-label="Arpeggiator settings"
        title="Arpeggiator settings"
        onClick={() => setOpen(!open)}
      >
        {ARP_MODE_NAMES[arp.mode]} · {arp.rate}
      </button>
      {open && (
        <Dialog label="Arpeggiator" onClose={() => setOpen(false)} className="dialog help__arpdialog">
          <h2>Arpeggiator</h2>
          <ArpFields arp={arp} onChange={onChange} live />
          <div className="dialog__foot">
            <label className="help__check help__on">
              <input type="checkbox" checked={arp.on} onChange={(e) => onChange({ on: e.target.checked })} />
              <span>On: held keys play the arpeggio</span>
            </label>
            <button className="btn" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
        </Dialog>
      )}
    </span>
  );
}

// ---- Scale lock -------------------------------------------------------------------------------

export function setScaleLock(lock: ScaleLock | null) {
  change((s) => {
    if (lock) return { ...s, scale: lock };
    const { scale: _off, ...rest } = s;
    return rest;
  }, 'scale-lock');
}

/** Scale lock: the key and scale, and what it does in the editor and on the keys. */
export function ScalePanel({ style, count, onFit, onClose }: { style: Style; count: number; onFit: () => void; onClose: () => void }) {
  const lock = style.scale ?? null;
  const shown = lock ?? DEFAULT_SCALE_LOCK;
  const set = (patch: Partial<ScaleLock>) => setScaleLock({ ...shown, ...patch });
  return (
    <div className="rbar__panel" role="dialog" aria-label="Scale lock">
      <label className="help__check">
        <input type="checkbox" checked={!!lock} onChange={(e) => setScaleLock(e.target.checked ? shown : null)} />
        <span>Scale lock{lock ? `: ${scaleTitle(lock.root, lock.scale)}` : ''}</span>
      </label>
      <label className="rbar__row">
        <span>Key</span>
        <select className="input" value={shown.root} disabled={!lock} onChange={(e) => set({ root: Number(e.target.value) })}>
          {NOTE_NAMES.map((n, i) => (
            <option key={n} value={i}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label className="rbar__row">
        <span>Scale</span>
        <select className="input" value={shown.scale} disabled={!lock} onChange={(e) => set({ scale: e.target.value as ScaleLock['scale'] })}>
          {SCALE_IDS.map((id) => (
            <option key={id} value={id}>
              {SCALE_NAMES[id]}
            </option>
          ))}
        </select>
      </label>
      <label className="help__check">
        <input type="checkbox" disabled={!lock} checked={shown.snap} onChange={(e) => set({ snap: e.target.checked })} />
        <span>Notes drawn or moved land on the scale</span>
      </label>
      <label className="help__check">
        <input type="checkbox" disabled={!lock} checked={shown.fold} onChange={(e) => set({ fold: e.target.checked })} />
        <span>Piano shows only the scale’s notes</span>
      </label>
      <div className="rbar__actions">
        <span className="hint">{lock ? 'Scale rows are lighter, the key’s root marked.' : 'Off'}</span>
        <button className="btn" onClick={onClose}>
          Close
        </button>
        <button className="btn btn--primary" disabled={!lock || !count} title="Move the chosen notes onto the nearest scale notes" onClick={onFit}>
          Fit to scale
        </button>
      </div>
    </div>
  );
}

// ---- Groove and swing ---------------------------------------------------------------------------

function setGroove(track: Track | null, g: Groove | undefined) {
  if (track) setTrack(track.id, { groove: g }, `groove-${track.id}`);
  else
    change((s) => {
      if (g) return { ...s, groove: g };
      const { groove: _off, ...rest } = s;
      return rest;
    }, 'groove-style');
}

/** Groove and swing for this part or the whole style, heard as it plays; "Apply to notes" writes it in. */
export function GroovePanel({ style, track, onClose }: { style: Style; track: Track; onClose: () => void }) {
  const [scope, setScope] = useState<'part' | 'style'>(track.groove ? 'part' : 'style');
  const own = scope === 'part' ? track.groove : style.groove;
  const g = own ?? (scope === 'part' ? (style.groove ?? STRAIGHT_GROOVE) : STRAIGHT_GROOVE);
  const preset = presetOf(g);
  const set = (patch: Partial<Groove>) => setGroove(scope === 'part' ? track : null, { ...g, ...patch });
  const straight = isStraight(scope === 'part' ? (track.groove ?? style.groove) : style.groove);
  return (
    <div className="rbar__panel" role="dialog" aria-label="Groove">
      <div className="seg help__seg" role="radiogroup" aria-label="Groove of">
        <button className="seg__btn" role="radio" aria-checked={scope === 'part'} onClick={() => setScope('part')}>
          {track.name}
        </button>
        <button className="seg__btn" role="radio" aria-checked={scope === 'style'} onClick={() => setScope('style')}>
          Whole style
        </button>
      </div>
      <label className="rbar__row">
        <span>Groove</span>
        <select
          className="input"
          value={preset ?? ''}
          onChange={(e) => {
            const p = GROOVE_PRESETS.find((x) => x.id === e.target.value);
            if (p) set(p.groove);
          }}
        >
          {preset === null && <option value="">Custom</option>}
          {GROOVE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label className="rbar__row">
        <span>Swing</span>
        <input type="range" min={50} max={75} step={1} value={Math.round(g.swing)} onChange={(e) => set({ swing: Number(e.target.value) })} />
        <output>{Math.round(g.swing)}%</output>
      </label>
      <label className="rbar__row">
        <span>Swing on</span>
        <select className="input" value={g.grid} onChange={(e) => set({ grid: Number(e.target.value) === 8 ? 8 : 16 })}>
          <option value={16}>1/16 notes</option>
          <option value={8}>1/8 notes</option>
        </select>
      </label>
      <label className="rbar__row">
        <span>Feel</span>
        <select className="input" value={g.feel} onChange={(e) => set({ feel: e.target.value as Groove['feel'] })}>
          {GROOVE_FEELS.map((f) => (
            <option key={f} value={f}>
              {GROOVE_FEEL_NAMES[f]}
            </option>
          ))}
        </select>
      </label>
      <p className="hint help__note">
        {scope === 'part'
          ? track.groove
            ? `${track.name} plays its own groove.`
            : `${track.name} plays the style’s groove until you change it here.`
          : 'Every part without its own groove plays this.'}{' '}
        Heard as it plays and in sound files; Apply to notes writes it into the notes, for .sty and MIDI files.
      </p>
      <div className="rbar__actions">
        {scope === 'part' && track.groove ? (
          <button className="btn" title="Play the style’s groove again" onClick={() => setGroove(track, undefined)}>
            Use the style’s
          </button>
        ) : (
          <span />
        )}
        <span className="bar__grow" />
        <button className="btn" onClick={onClose}>
          Close
        </button>
        <button
          className="btn btn--primary"
          disabled={straight}
          title="Write the groove into the notes of every section (then it plays straight, so it isn’t heard twice)"
          onClick={() => {
            change((s) => applyGroove(s, scope === 'part' ? track.id : undefined));
            toast(scope === 'part' ? `Groove written into ${track.name}. Undo takes it back.` : 'Groove written into the notes. Undo takes it back.');
          }}
        >
          Apply to notes
        </button>
      </div>
    </div>
  );
}

// ---- Chord progressions -----------------------------------------------------------------------

const KEYS: { root: number; mode: KeyMode }[] = [
  ...NOTE_NAMES.map((_, root) => ({ root, mode: 'major' as KeyMode })),
  ...NOTE_NAMES.map((_, root) => ({ root, mode: 'minor' as KeyMode })),
];

/** The key a progression starts in: the Scale lock's, else A minor. */
function startKey(style: Style): { root: number; mode: KeyMode } {
  const lock = style.scale;
  return lock ? { root: lock.root, mode: isMinorScale(lock.scale) ? 'minor' : 'major' } : { root: 9, mode: 'minor' };
}

/** Choosing a progression: by mood, in a key, each shown with its chords. */
function useProgressionChoice(style: Style) {
  const [mood, setMood] = useState<Mood | 'all'>('all');
  const [key, setKey] = useState(() => startKey(style));
  const [id, setId] = useState(PROGRESSIONS[0]!.id);
  const list = useMemo(() => PROGRESSIONS.filter((p) => mood === 'all' || p.moods.includes(mood)), [mood]);
  const prog = list.find((p) => p.id === id) ?? list[0] ?? PROGRESSIONS[0]!;
  const ui = (
    <>
      <div className="help__progtools">
        <label className="bar__group">
          <span className="bar__label">Mood</span>
          <select className="input" value={mood} onChange={(e) => setMood(e.target.value as Mood | 'all')}>
            <option value="all">All</option>
            {MOODS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label className="bar__group">
          <span className="bar__label">Key</span>
          <select
            className="input"
            value={`${key.root}-${key.mode}`}
            onChange={(e) => {
              const [r, m] = e.target.value.split('-');
              setKey({ root: Number(r), mode: m as KeyMode });
            }}
          >
            {KEYS.map((k) => (
              <option key={`${k.root}-${k.mode}`} value={`${k.root}-${k.mode}`}>
                {keyName(k.root, k.mode)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="help__progs" role="listbox" aria-label="Progressions">
        {list.map((p) => (
          <button key={p.id} className="help__prog" role="option" aria-selected={p.id === prog.id} onClick={() => setId(p.id)}>
            <span className="help__progname">{p.name}</span>
            <span className="help__prognum">{numeralsText(p)}</span>
            <span className="help__progchords">{progressionBars(p, key.root, key.mode).join('  ')}</span>
          </button>
        ))}
      </div>
    </>
  );
  return { prog, key, ui };
}

/** Song mode: fill a part's chords from a progression. */
export function SongProgression({ style, title, onApply, onClose }: { style: Style; title: string; onApply: (bars: string[]) => void; onClose: () => void }) {
  const { prog, key, ui } = useProgressionChoice(style);
  return (
    <div className="song__picker help__song" role="dialog" aria-label={`Progression for ${title}`}>
      <div className="song__pickhead">
        <strong>Progression: {title}</strong>
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary" onClick={() => onApply(progressionBars(prog, key.root, key.mode))}>
          Fill chords
        </button>
      </div>
      {ui}
    </div>
  );
}

/** Write a progression into a section's parts: chord notes into one part, a bass line into another. */
export function SectionProgression({ style, section, onClose }: { style: Style; section: SectionId; onClose: () => void }) {
  const { prog, key, ui } = useProgressionChoice(style);
  const tonal = style.tracks.filter((t) => !t.part.startsWith('rhythm'));
  const [chordTrack, setChordTrack] = useState(() => (style.tracks.find((t) => t.part === 'chord1') ?? tonal[0])?.id ?? '');
  const [bassTrack, setBassTrack] = useState(() => style.tracks.find((t) => t.part === 'bass')?.id ?? '');
  const [chordRhythm, setChordRhythm] = useState<ChordRhythm>('hold');
  const [bassRhythm, setBassRhythm] = useState<BassRhythm>('eighths');
  const [asWritten, setAsWritten] = useState(true);
  const sec = style.sections[section];
  const write = () => {
    if (!sec) return;
    change((s) => {
      const cur = s.sections[section];
      if (!cur) return s;
      const { chords, bass } = progressionNotes(prog, key.root, key.mode, {
        bars: cur.bars,
        barTicks: barTicks(s),
        beatsPerBar: s.beatsPerBar,
        chordRhythm,
        bassRhythm,
      });
      const notes: Record<string, Note[]> = { ...cur.notes };
      const used = new Set<string>();
      if (chordTrack) {
        notes[chordTrack] = chords;
        used.add(chordTrack);
      }
      if (bassTrack && bassTrack !== chordTrack) {
        notes[bassTrack] = bass;
        used.add(bassTrack);
      }
      const tracks = asWritten ? s.tracks.map((t) => (used.has(t.id) ? { ...t, follow: 'fixed' as const } : t)) : s.tracks;
      return { ...s, tracks, sections: { ...s.sections, [section]: { ...cur, notes } } };
    });
    toast(`${prog.name} in ${keyName(key.root, key.mode)} written into ${sectionName(section)}. Undo takes it back.`);
    onClose();
  };
  const trackSelect = (value: string, set: (v: string) => void, label: string) => (
    <select className="input" aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">None</option>
      {tonal.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </select>
  );
  return (
    <Dialog label="Chord progression" onClose={onClose} className="dialog help__dialog">
      <h2>Chord progression for {sectionName(section)}</h2>
      {ui}
      <div className="help__write">
        <label className="field">
          <span>Chords into</span>
          {trackSelect(chordTrack, setChordTrack, 'Part for the chords')}
        </label>
        <label className="field">
          <span>Chord rhythm</span>
          <select className="input" value={chordRhythm} onChange={(e) => setChordRhythm(e.target.value as ChordRhythm)}>
            {CHORD_RHYTHMS.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Bass into</span>
          {trackSelect(bassTrack, setBassTrack, 'Part for the bass')}
        </label>
        <label className="field">
          <span>Bass rhythm</span>
          <select className="input" value={bassRhythm} onChange={(e) => setBassRhythm(e.target.value as BassRhythm)}>
            {BASS_RHYTHMS.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="help__check">
        <input type="checkbox" checked={asWritten} onChange={(e) => setAsWritten(e.target.checked)} />
        <span>Play these parts as written (they don’t follow the left-hand chord)</span>
      </label>
      <p className="hint">
        {sec ? `${sec.bars} ${sec.bars === 1 ? 'bar' : 'bars'}: the progression repeats to fill them. ` : ''}
        The parts chosen are replaced; Undo brings them back.
      </p>
      <div className="dialog__foot">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary" disabled={!sec || (!chordTrack && !bassTrack)} onClick={write}>
          Write chords
        </button>
      </div>
    </Dialog>
  );
}

// ---- The piano folded to the scale ----------------------------------------------------------------

/**
 * Keys of one scale only, each the same width, lowest at the left: no wrong
 * notes to hit. The key's root is marked, and each finger is followed on its
 * own (a slide plays the next key), as on the piano.
 */
export function ScaleKeyBed({
  notes,
  root,
  name,
  isDown,
  onDown,
  onUp,
  boxRef,
}: {
  notes: number[];
  root: number;
  name: (p: number) => string;
  isDown: (p: number) => boolean;
  onDown: (p: number, velocity: number) => void;
  onUp: (p: number) => void;
  boxRef?: React.Ref<HTMLDivElement>;
}) {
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
  return (
    <div
      ref={boxRef}
      className="keys fold"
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
        if ((k?.p ?? null) === fingers.current.get(e.pointerId)) return;
        lift(e.pointerId);
        press(e.pointerId, k, e.clientY);
      }}
      onPointerUp={(e) => lift(e.pointerId)}
      onPointerCancel={(e) => lift(e.pointerId)}
      onLostPointerCapture={(e) => fingers.current.has(e.pointerId) && lift(e.pointerId)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {notes.map((p) => (
        <div key={p} className="fold__key" data-pitch={p} data-root={(((p - root) % 12) + 12) % 12 === 0} data-down={isDown(p)} aria-label={name(p)}>
          <span className="fold__label">{name(p)}</span>
        </div>
      ))}
    </div>
  );
}
