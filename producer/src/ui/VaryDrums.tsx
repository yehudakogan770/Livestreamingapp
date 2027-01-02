// "Vary": the section's drums changed by Lumora's own beat model
// (brain/beats): another take, less busy, busier, hitting harder, or the
// way the person's own saved beats are. Each choice is one undo step; the
// dialog stays open so a change can be tried again or followed by another.

import { useEffect, useState } from 'react';
import type { SectionId } from '../model';
import { beatModels } from '../brain/beats/models';
import { sameDrums, VARY, varyDrums, type Models, type Vary } from '../brain/beats/vary';
import { change, getState, toast, undo } from '../store/state';
import { Dialog } from './Dialog';
import { sectionName } from './sectionNames';
import './varyDrums.css';

export function VaryDrums({ section, onClose }: { section: SectionId; onClose: () => void }) {
  const [models, setModels] = useState<Models | null>(null);
  const [done, setDone] = useState<Vary[]>([]);
  useEffect(() => {
    let live = true;
    // The base model takes a moment to build the first time: after the dialog shows.
    const t = setTimeout(() => void beatModels().then((m) => live && setModels(m)), 30);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, []);
  const apply = (how: Vary) => {
    const s = getState().style;
    if (!models || !s) return;
    const next = varyDrums(s, section, how, models);
    // Nothing to change (already as busy as this kind of beat gets): said, and no undo step.
    if (sameDrums(s, next, section)) {
      toast(`No change: the drums of ${sectionName(section)} are already like that.`);
      return;
    }
    change(() => next);
    setDone((d) => [...d, how]);
  };
  const back = () => {
    undo();
    setDone((d) => d.slice(0, -1));
  };
  return (
    <Dialog label="Vary the drums" onClose={onClose} className="dialog vary">
      <h2>Vary the drums</h2>
      <p className="hint">Changes the drums of {sectionName(section)}. Learns from your beats: the more styles you save, the more it writes like you.</p>
      <div className="vary__list">
        {VARY.map((v) => {
          const off = !models || (v.id === 'mine' && !models.mine);
          return (
            <button
              key={v.id}
              className="vary__item"
              disabled={off}
              title={v.id === 'mine' && models && !models.mine ? 'Save a few beats of your own first' : v.about}
              onClick={() => apply(v.id)}
            >
              <b>{v.name}</b>
              <span>{v.id === 'mine' && models && !models.mine ? 'Save a few beats of your own first' : v.about}</span>
            </button>
          );
        })}
      </div>
      <div className="dialog__foot">
        <button className="btn" disabled={!done.length} onClick={back}>
          Undo
        </button>
        <button
          className="btn btn--primary"
          onClick={() => {
            if (done.length) toast('Drums changed. Undo brings back the notes as they were.');
            onClose();
          }}
        >
          Done
        </button>
      </div>
    </Dialog>
  );
}
