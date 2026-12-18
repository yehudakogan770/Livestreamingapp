// "Make sections for me" and "Humanize": the rest of a style made from Main
// A (variations, fills, break, intros and endings), and a played feel for a
// part, a section or the whole style. Both are one change: Undo brings back
// everything as it was.

import { useState } from 'react';
import type { SectionId, Style } from '../model';
import { PART_NAMES } from '../model';
import { change, toast } from '../store/state';
import { MADE_FROM, hasNotes, makeSections } from '../app/variations';
import { ACCENT_PATTERNS, humanizeStyle, type AccentPattern, type HumanizeSettings } from '../app/humanize';
import { Dialog } from './Dialog';
import { sectionName } from './sectionNames';
import './describe.css';

const GROUPS: { title: string; ids: SectionId[] }[] = [
  { title: 'Main variations, each busier', ids: ['mainB', 'mainC', 'mainD'] },
  { title: 'Fills, each fitted to its Main', ids: ['fillA', 'fillB', 'fillC', 'fillD', 'break'] },
  { title: 'Intros and endings', ids: ['introA', 'introB', 'introC', 'endingA', 'endingB', 'endingC'] },
];

export function MakeSections({ style, initial, onClose }: { style: Style; initial?: SectionId; onClose: () => void }) {
  const ready = hasNotes(style, 'mainA');
  // Chosen at first: the one asked for, else every empty section (nothing with notes is replaced unless chosen).
  const [chosen, setChosen] = useState<Set<SectionId>>(
    () => new Set(initial && MADE_FROM[initial] ? [initial] : GROUPS.flatMap((g) => g.ids).filter((id) => !hasNotes(style, id))),
  );
  const [crash, setCrash] = useState(true);
  const replacing = [...chosen].filter((id) => hasNotes(style, id));
  const toggle = (id: SectionId) =>
    setChosen((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const make = () => {
    let made: SectionId[] = [];
    change((s) => {
      const r = makeSections(s, [...chosen], { crashOnNext: crash });
      made = r.made;
      return r.style;
    });
    toast(
      made.length
        ? `Made ${made.length === 1 ? sectionName(made[0]!) : `${made.length} sections`}. Undo brings back what was there.`
        : 'Nothing to make from yet.',
    );
    onClose();
  };
  return (
    <Dialog label="Make sections for me" onClose={onClose}>
      <h2>Make sections for me</h2>
      {!ready ? (
        <p>Make Main A first: the other sections are made from it, with the same sounds.</p>
      ) : (
        <>
          <p>Made from Main A with the same sounds: Main B to D get busier, each fill leads into its Main, intros build in and endings land on a final hit.</p>
          {GROUPS.map((g) => (
            <div key={g.title} className="describe__row describe__row--wide">
              <span className="describe__label">{g.title}</span>
              <div className="describe__chips">
                {g.ids.map((id) => (
                  <button
                    key={id}
                    className="dchip dchip--toggle"
                    aria-pressed={chosen.has(id)}
                    title={hasNotes(style, id) ? `${sectionName(id)} has notes: making it replaces them` : `${sectionName(id)} is empty`}
                    onClick={() => toggle(id)}
                  >
                    {sectionName(id)}
                    {hasNotes(style, id) && <em>has notes</em>}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <label className="bar__group">
            <input type="checkbox" checked={crash} onChange={(e) => setCrash(e.target.checked)} />A crash on the 1 after each fill (added to the start of its
            Main)
          </label>
          {replacing.length > 0 && (
            <p className="describe__warn" role="status">
              {replacing.length === 1 ? `${sectionName(replacing[0]!)} has notes` : `${replacing.map(sectionName).join(', ')} have notes`}: they are replaced.
              Undo brings them back.
            </p>
          )}
        </>
      )}
      <div className="dialog__foot">
        {ready && (
          <>
            <button className="btn btn--small btn--ghost" onClick={() => setChosen(new Set(GROUPS.flatMap((g) => g.ids)))}>
              All
            </button>
            <button className="btn btn--small btn--ghost" onClick={() => setChosen(new Set())}>
              None
            </button>
            <span className="bar__grow" />
          </>
        )}
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary" disabled={!ready || chosen.size === 0} onClick={make}>
          {chosen.size === 0 ? 'Make sections' : chosen.size === 1 ? `Make ${sectionName([...chosen][0]!)}` : `Make ${chosen.size} sections`}
        </button>
      </div>
    </Dialog>
  );
}

type Scope = 'part' | 'section' | 'style';

export function Humanize({ style, section, trackId, onClose }: { style: Style; section: SectionId; trackId: string | null; onClose: () => void }) {
  const track = style.tracks.find((t) => t.id === trackId);
  const [scope, setScope] = useState<Scope>(track ? 'part' : 'section');
  const [h, setH] = useState<HumanizeSettings>({ timing: 30, velocity: 40, accents: 'backbeats', accentAmount: 30 });
  const slider = (key: 'timing' | 'velocity' | 'accentAmount', label: string) => (
    <label className="bar__group">
      <span className="bar__label describe__label">{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={h[key]}
        disabled={key === 'accentAmount' && h.accents === 'none'}
        onChange={(e) => setH({ ...h, [key]: Number(e.target.value) })}
      />
      <span className="hint">{h[key]}%</span>
    </label>
  );
  const apply = () => {
    const only = scope === 'part' && track ? track.id : undefined;
    change((s) =>
      humanizeStyle(s, scope === 'style' ? { allSections: true, trackId: only } : { section, trackId: only }, { ...h, seed: Math.floor(Math.random() * 1e6) }),
    );
    toast('Humanized. Undo brings back the notes as they were.');
    onClose();
  };
  return (
    <Dialog label="Humanize" onClose={onClose}>
      <h2>Humanize</h2>
      <p>
        Moves notes a little off the grid and varies how hard they are played, the way a drummer does: the kick stays tight, snares are looser, hats and
        percussion the freest.
      </p>
      <label className="field">
        <span>What to humanize</span>
        <select className="input" value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
          {track && <option value="part">{`${PART_NAMES[track.part]} in ${sectionName(section)}`}</option>}
          <option value="section">{`Every part of ${sectionName(section)}`}</option>
          <option value="style">Every part of every section</option>
        </select>
      </label>
      {slider('timing', 'Timing')}
      {slider('velocity', 'Velocity')}
      <label className="field">
        <span>Accents</span>
        <select className="input" value={h.accents} onChange={(e) => setH({ ...h, accents: e.target.value as AccentPattern })}>
          {ACCENT_PATTERNS.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {slider('accentAmount', 'Accent')}
      <div className="dialog__foot">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary" onClick={apply}>
          Humanize
        </button>
      </div>
    </Dialog>
  );
}
