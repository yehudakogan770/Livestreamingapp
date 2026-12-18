// The note editor's Tools panel (app/noteTools.ts): chop, split, legato,
// strum, flam, randomize, scale run, invert and reverse, on the chosen notes
// (all of the part's when none are chosen), each one undo step. And the
// Ghost notes menu: which other parts show faintly behind the notes.

import { useState } from 'react';
import type { Note, PartId, Style, Track } from '../model';
import { PART_COLOR, PPQ } from '../model';
import type { Edited } from '../app/selection';
import {
  chopNotes,
  fillScale,
  flamNotes,
  invertNotes,
  legatoNotes,
  randomizeNotes,
  reverseNotes,
  splitNotes,
  strumNotes,
  type RunShape,
  type StrumDirection,
} from '../app/noteTools';
import { scaleTitle, type ScaleId } from '../theory/scales';
import { setUi } from '../store/state';
import './perform.css';

/** The tools' settings, kept while the page is open (the commands use the last ones). */
export const toolSettings = {
  chop: 120,
  split: 2,
  strumMs: 25,
  strumDir: 'up' as StrumDirection,
  flamMs: 30,
  velLow: 70,
  velHigh: 110,
  timingMs: 10,
  randomVelocity: true,
  runShape: 'up' as RunShape,
  runStep: 120,
};

const ms = (tempo: number, m: number) => Math.round((m * tempo * PPQ) / 60000);

/** Each tool as a function of the part's notes (what the panel's buttons and the commands run). */
export function noteTool(
  id: 'chop' | 'split' | 'legato' | 'strum' | 'flam' | 'randomize' | 'invert' | 'reverse',
  o: { ids: ReadonlySet<string>; len: number; tempo: number; scale: { root: number; scale: ScaleId } | null },
): (ns: Note[]) => Edited {
  const s = toolSettings;
  switch (id) {
    case 'chop':
      return (ns) => chopNotes(ns, o.ids, s.chop);
    case 'split':
      return (ns) => splitNotes(ns, o.ids, s.split);
    case 'legato':
      return (ns) => legatoNotes(ns, o.ids, o.len);
    case 'strum':
      return (ns) => strumNotes(ns, o.ids, ms(o.tempo, s.strumMs), s.strumDir);
    case 'flam':
      return (ns) => flamNotes(ns, o.ids, ms(o.tempo, s.flamMs));
    case 'randomize':
      return (ns) =>
        randomizeNotes(
          ns,
          o.ids,
          { velLow: s.velLow, velHigh: s.velHigh, timing: ms(o.tempo, s.timingMs), velocity: s.randomVelocity },
          o.len,
          Date.now() % 100000,
        );
    case 'invert':
      return (ns) => invertNotes(ns, o.ids, o.scale);
    case 'reverse':
      return (ns) => reverseNotes(ns, o.ids);
  }
}

const GRIDS: [number, string][] = [
  [480, '1/4'],
  [240, '1/8'],
  [160, '1/8 triplet'],
  [120, '1/16'],
  [80, '1/16 triplet'],
  [60, '1/32'],
];

export function NoteToolsPanel({
  style,
  drums,
  notes,
  chosen,
  len,
  view,
  scale,
  apply,
  onClose,
}: {
  style: Style;
  drums: boolean;
  /** The part's notes and the chosen ones (none chosen: the tools work on all). */
  notes: readonly Note[];
  chosen: ReadonlySet<string>;
  len: number;
  /** The ticks shown (a scale run fills them when no notes are chosen). */
  view: { from: number; to: number };
  scale: { root: number; scale: ScaleId } | null;
  /** Run a tool: one change, one undo step. */
  apply: (fn: (ns: Note[]) => Edited, select?: boolean) => void;
  onClose: () => void;
}) {
  const [, redraw] = useState(0);
  const s = toolSettings;
  const set = (patch: Partial<typeof toolSettings>) => {
    Object.assign(toolSettings, patch);
    redraw((n) => n + 1);
  };
  const picked = notes.filter((n) => chosen.has(n.id));
  const count = picked.length;
  const total = notes.length;
  const run = (id: Parameters<typeof noteTool>[0]) => apply((ns) => noteTool(id, { ids: chosen, len, tempo: style.tempo, scale })(ns));
  const runScale = (from: number, to: number, startPitch: number) => {
    const lock = scale ?? { root: 9, scale: 'minor' as ScaleId };
    apply(
      (ns) => fillScale(ns, { from, to, step: s.runStep, root: lock.root, scale: lock.scale, startPitch, shape: s.runShape, octaves: 1, velocity: 96 }),
      true,
    );
  };
  const what = count ? `${count} chosen ${count === 1 ? 'note' : 'notes'}` : total ? `all ${total} notes` : 'no notes yet';
  const none = total === 0;
  const seg = <T extends string | number>(value: T, options: [T, string][], pick: (v: T) => void, label: string) => (
    <span className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={String(v)} className="seg__btn" role="radio" aria-checked={value === v} onClick={() => pick(v)}>
          {l}
        </button>
      ))}
    </span>
  );

  return (
    <div className="rbar__panel ntools ntools--tools" role="dialog" aria-label="Note tools">
      <div className="ntools__head">
        <strong>Note tools</strong>
        <span className="hint">On {what}. Each is one undo step.</span>
      </div>
      <div className="ntools__row">
        <span className="ntools__name">Chop</span>
        <select className="input" aria-label="Chop into" value={s.chop} onChange={(e) => set({ chop: Number(e.target.value) })}>
          {GRIDS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <button className="btn btn--small" disabled={none} onClick={() => run('chop')}>
          Chop
        </button>
      </div>
      <div className="ntools__row">
        <span className="ntools__name">Split</span>
        {seg(
          s.split,
          [2, 3, 4].map((n) => [n, `${n} parts`]),
          (v) => set({ split: v }),
          'Split into',
        )}
        <button className="btn btn--small" disabled={none} onClick={() => run('split')}>
          Split
        </button>
      </div>
      {!drums && (
        <div className="ntools__row">
          <span className="ntools__name">Legato</span>
          <span className="hint">Each note lasts to the next</span>
          <button className="btn btn--small" disabled={none} onClick={() => run('legato')}>
            Legato
          </button>
        </div>
      )}
      {!drums && (
        <div className="ntools__row">
          <span className="ntools__name">Strum</span>
          <span className="ntools__pair">
            {seg(
              s.strumDir,
              [
                ['up', 'Up'],
                ['down', 'Down'],
                ['alternate', 'Turn about'],
              ],
              (v) => set({ strumDir: v }),
              'Strum direction',
            )}
            <label className="ntools__num">
              <input
                type="range"
                min={5}
                max={80}
                step={1}
                value={s.strumMs}
                aria-label="Time between notes"
                onChange={(e) => set({ strumMs: Number(e.target.value) })}
              />
              <output>{s.strumMs} ms</output>
            </label>
          </span>
          <button className="btn btn--small" disabled={none} onClick={() => run('strum')}>
            Strum
          </button>
        </div>
      )}
      <div className="ntools__row">
        <span className="ntools__name">Flam</span>
        <label className="ntools__num">
          <input
            type="range"
            min={10}
            max={80}
            step={1}
            value={s.flamMs}
            aria-label="Grace note before"
            onChange={(e) => set({ flamMs: Number(e.target.value) })}
          />
          <output>{s.flamMs} ms</output>
        </label>
        <button className="btn btn--small" disabled={none} onClick={() => run('flam')}>
          Flam
        </button>
      </div>
      <div className="ntools__row ntools__row--tall">
        <span className="ntools__name">Randomize</span>
        <span className="ntools__stack">
          <label className="ntools__check">
            <input type="checkbox" checked={s.randomVelocity} onChange={(e) => set({ randomVelocity: e.target.checked })} />
            Velocity
            <input
              className="input input--num ntools__vel"
              type="number"
              min={1}
              max={127}
              value={s.velLow}
              aria-label="Lowest velocity"
              disabled={!s.randomVelocity}
              onChange={(e) => set({ velLow: Math.max(1, Math.min(127, Number(e.target.value) || 1)) })}
            />
            to
            <input
              className="input input--num ntools__vel"
              type="number"
              min={1}
              max={127}
              value={s.velHigh}
              aria-label="Highest velocity"
              disabled={!s.randomVelocity}
              onChange={(e) => set({ velHigh: Math.max(1, Math.min(127, Number(e.target.value) || 1)) })}
            />
          </label>
          <label className="ntools__num">
            <span>Timing ±</span>
            <input
              type="range"
              min={0}
              max={40}
              step={1}
              value={s.timingMs}
              aria-label="Timing up to"
              onChange={(e) => set({ timingMs: Number(e.target.value) })}
            />
            <output>{s.timingMs} ms</output>
          </label>
        </span>
        <button className="btn btn--small" disabled={none} onClick={() => run('randomize')}>
          Randomize
        </button>
      </div>
      {!drums && (
        <div className="ntools__row ntools__row--tall">
          <span className="ntools__name">Scale run</span>
          <span className="ntools__stack">
            {seg(
              s.runShape,
              [
                ['up', 'Up'],
                ['down', 'Down'],
                ['upDown', 'Up and down'],
              ],
              (v) => set({ runShape: v }),
              'Run shape',
            )}
            <span className="ntools__pair">
              <select className="input" aria-label="One note every" value={s.runStep} onChange={(e) => set({ runStep: Number(e.target.value) })}>
                {GRIDS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <span className="hint">{scale ? scaleTitle(scale.root, scale.scale) : 'A minor (set Scale lock to change)'}</span>
            </span>
          </span>
          <button
            className="btn btn--small"
            title={count ? 'Fills the time the chosen notes take, from the lowest' : 'Fills the bars shown, from the middle of the keyboard'}
            onClick={() => {
              if (count) {
                const from = Math.min(...picked.map((n) => n.start));
                const to = Math.max(...picked.map((n) => n.start + n.length));
                runScale(from, Math.max(to, from + s.runStep), Math.min(...picked.map((n) => n.pitch)));
              } else runScale(view.from, view.to, 60);
            }}
          >
            Fill
          </button>
        </div>
      )}
      <div className="ntools__row">
        <span className="ntools__name">Flip</span>
        <span className="hint">{drums ? 'Play the hits backwards' : 'Turn upside down, or play backwards'}</span>
        <span className="ntools__pair">
          {!drums && (
            <button className="btn btn--small" disabled={none} title={scale ? 'By scale steps, so it stays in key' : undefined} onClick={() => run('invert')}>
              Invert
            </button>
          )}
          <button className="btn btn--small" disabled={none} onClick={() => run('reverse')}>
            Reverse
          </button>
        </span>
      </div>
      <div className="rbar__actions">
        <span className="hint" />
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

// ---- Ghost notes ---------------------------------------------------------------------------

const GHOST_KEY = 'producer.ghosts';

export interface GhostSettings {
  on: boolean;
  /** Parts hidden from the ghosts (every other part of the same kind shows unless listed). */
  hidden: PartId[];
}

export function readGhosts(): GhostSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(GHOST_KEY) ?? '{}') as Partial<GhostSettings>;
    return { on: raw.on === true, hidden: Array.isArray(raw.hidden) ? raw.hidden.filter((p): p is PartId => typeof p === 'string') : [] };
  } catch {
    return { on: false, hidden: [] };
  }
}

export function writeGhosts(g: GhostSettings) {
  try {
    localStorage.setItem(GHOST_KEY, JSON.stringify(g));
  } catch {
    // Not kept (a private window): it lasts this visit.
  }
}

/** The parts that can show as ghosts behind `track`: the other drum parts behind a drum part, the other pitched parts behind a pitched one. */
export function ghostCandidates(style: Style, track: Track): Track[] {
  const drums = track.part.startsWith('rhythm');
  return style.tracks.filter((t) => t.id !== track.id && t.part.startsWith('rhythm') === drums);
}

/** The tracks shown as ghosts now. */
export function ghostTracks(style: Style, track: Track, g: GhostSettings): Track[] {
  if (!g.on) return [];
  return ghostCandidates(style, track).filter((t) => !g.hidden.includes(t.part));
}

export function GhostPanel({
  style,
  track,
  ghosts,
  setGhosts,
  onClose,
}: {
  style: Style;
  track: Track;
  ghosts: GhostSettings;
  setGhosts: (g: GhostSettings) => void;
  onClose: () => void;
}) {
  const list = ghostCandidates(style, track);
  const sec = style.sections;
  return (
    <div className="rbar__panel ntools" role="dialog" aria-label="Ghost notes">
      <label className="ntools__check ntools__check--head">
        <input type="checkbox" checked={ghosts.on} onChange={(e) => setGhosts({ ...ghosts, on: e.target.checked })} />
        <strong>Show other parts faintly</strong>
      </label>
      <div className="ntools__ghosts" aria-label="Parts to show">
        {list.map((t) => {
          const shown = !ghosts.hidden.includes(t.part);
          const has = Object.values(sec).some((s) => (s?.notes[t.id]?.length ?? 0) > 0);
          return (
            <div key={t.id} className="ntools__ghost">
              <label className="ntools__check">
                <input
                  type="checkbox"
                  checked={shown}
                  disabled={!ghosts.on}
                  onChange={(e) => setGhosts({ ...ghosts, hidden: e.target.checked ? ghosts.hidden.filter((p) => p !== t.part) : [...ghosts.hidden, t.part] })}
                />
                <span className="ntools__swatch" style={{ background: PART_COLOR[t.part] }} />
                {t.name}
                {!has && <span className="hint"> (empty)</span>}
              </label>
              <button className="btn btn--small btn--ghost" title={`Edit the ${t.name} part`} onClick={() => setUi({ track: t.id })}>
                Edit
              </button>
            </div>
          );
        })}
        {!list.length && <p className="hint">No other {track.part.startsWith('rhythm') ? 'drum' : 'pitched'} parts.</p>}
      </div>
      <div className="rbar__actions">
        <span className="hint" />
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

/** Ghost note and tool icons (16 × 16, currentColor, like editIcons.tsx). */
const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
export const GhostIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect {...p} x="2" y="3" width="6" height="3" rx="0.8" strokeDasharray="1.6 1.4" />
    <rect {...p} x="8" y="10" width="6" height="3" rx="0.8" strokeDasharray="1.6 1.4" />
    <rect x="5" y="6.5" width="6" height="3" rx="0.8" fill="currentColor" />
  </svg>
);
export const ToolsIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path {...p} d="M2.5 4.5h5M2.5 8h11M2.5 11.5h7" />
    <path {...p} d="M10 3v3M12 9.8v3.4M7 6.3v3.4" />
  </svg>
);
