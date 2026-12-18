// Keep and reroll (song starter): for a style made by "Describe a beat" or
// an EDM template, keep the parts you like and reroll the rest
// (app/reroll.ts). Opens by itself when such a style is made; also from
// the command search. Every reroll is one undo step.

import { useState } from 'react';
import type { PartId, Track } from '../model';
import { PART_COLOR, PARTS, SECTIONS } from '../model';
import { reroll } from '../app/reroll';
import { beatProfile } from '../app/beatProfiles';
import { change, getState, setUi, undo, useApp } from '../store/state';
import { transport } from '../play/transport';
import { Dialog } from './Dialog';
import { usePosition, stopAll } from './TopBar';
import { useSoundName } from './SoundPicker';
import { sectionName } from './sectionNames';
import * as I from './icons';
import './perform.css';

export function RerollDialog({ onClose }: { onClose: () => void }) {
  const { style, ui, canUndo } = useApp();
  const pos = usePosition();
  const [keep, setKeep] = useState<Set<PartId>>(() => new Set(getState().style?.starter?.keep ?? []));
  const [keepSounds, setKeepSounds] = useState(false);
  /** Rerolls made while this window is open (Undo here takes them back one by one). */
  const [rolled, setRolled] = useState(0);
  if (!style?.starter) return null;
  const starter = style.starter;
  const playing = pos.state !== 'stopped';
  // The section heard: the one shown, else the fullest Main.
  const heard = style.sections[ui.section] ? ui.section : ([...SECTIONS].reverse().find((s) => s.startsWith('main') && style.sections[s]) ?? null);
  const parts = PARTS.filter((p) => style.tracks.some((t) => t.part === p));
  const all = parts.every((p) => keep.has(p));
  const flip = (p: PartId) => {
    const next = new Set(keep);
    if (next.has(p)) next.delete(p);
    else next.add(p);
    setKeep(next);
  };
  const go = () => {
    const s = getState().style;
    if (!s?.starter) return;
    const r = reroll(s, keep, s.starter.roll + 1, keepSounds);
    if (!r || r.style === s) return;
    change(() => r.style);
    setRolled((n) => n + 1);
  };
  const play = () => {
    if (playing) {
      stopAll();
      return;
    }
    if (!heard) return;
    if (heard !== ui.section) setUi({ section: heard });
    transport.loopOne = true;
    void transport.play(heard);
  };

  return (
    <Dialog label="Keep and reroll" onClose={onClose} className="dialog reroll">
      <h2>Keep and reroll</h2>
      <p className="reroll__about">
        Play it, keep the parts you like and reroll the rest: each rerolled part gets another take from a beat like{' '}
        {beatProfile(starter.brief.genre).def.name.toLowerCase()}, in the same key and song.
      </p>
      <div className="reroll__parts" role="group" aria-label="Parts">
        {parts.map((p) => {
          const t = style.tracks.find((x) => x.part === p)!;
          return <PartRow key={p} track={t} kept={keep.has(p)} from={starter.from?.[p]} onFlip={() => flip(p)} />;
        })}
      </div>
      <div className="reroll__opts">
        <button className="btn btn--small" onClick={() => setKeep(all ? new Set() : new Set(parts))}>
          {all ? 'Keep none' : 'Keep all'}
        </button>
        <label className="bar__group">
          <input type="checkbox" checked={keepSounds} onChange={(e) => setKeepSounds(e.target.checked)} />
          Keep the sounds of rerolled parts
        </label>
      </div>
      <div className="dialog__foot reroll__foot">
        <button className="btn" onClick={play} disabled={!heard && !playing} title={heard ? `Play ${sectionName(heard)} (Space)` : undefined}>
          {playing ? <I.Stop /> : <I.Play />}
          {playing ? 'Stop' : heard ? `Play ${sectionName(heard)}` : 'Play'}
        </button>
        <button
          className="btn"
          disabled={!rolled || !canUndo}
          onClick={() => {
            undo();
            setRolled((n) => Math.max(0, n - 1));
          }}
        >
          Back
        </button>
        <span className="bar__grow" />
        <button className="btn" onClick={onClose}>
          Done
        </button>
        <button className="btn btn--primary" disabled={all} onClick={go}>
          Reroll {all ? '' : parts.length - [...keep].filter((p) => parts.includes(p)).length === parts.length ? 'all' : 'the rest'}
        </button>
      </div>
    </Dialog>
  );
}

function PartRow({ track, kept, from, onFlip }: { track: Track; kept: boolean; from?: string; onFlip: () => void }) {
  const sound = useSoundName(track.voice);
  const fromName = from ? beatProfile(from).def.name : null;
  return (
    <div className="reroll__part" data-kept={kept || undefined}>
      <span className="reroll__swatch" style={{ background: PART_COLOR[track.part] }} />
      <span className="reroll__name">
        <strong>{track.name}</strong>
        <span>
          {sound}
          {fromName ? ` · from ${fromName}` : ''}
        </span>
      </span>
      <button className="btn btn--small" aria-pressed={kept} aria-label={`Keep ${track.name}`} onClick={onFlip}>
        {kept ? 'Kept' : 'Keep'}
      </button>
    </div>
  );
}
