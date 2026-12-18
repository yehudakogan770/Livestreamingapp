// "Song template": one click lays out a whole EDM song from the style's own
// sections (app/arrangeTemplates.ts). Shows the layout before it is used;
// one Undo takes it back.

import './clips.css';
import { useMemo, useState } from 'react';
import type { Style } from '../model';
import { change, toast } from '../store/state';
import { GENRE_TEMPLATES, ROLE_NAMES, planArrangement, type Genre, type TemplateOptions } from '../app/arrangeTemplates';
import { songBars, songSeconds } from '../app/song';
import { Dialog } from './Dialog';
import { sectionName } from './sectionNames';

const GENRE_KEY = 'producer-song-template';

function lastGenre(): Genre {
  try {
    const g = localStorage.getItem(GENRE_KEY);
    return GENRE_TEMPLATES.some((t) => t.id === g) ? (g as Genre) : 'house';
  } catch {
    return 'house';
  }
}

export function ArrangeTemplate({ style, onClose, onDone }: { style: Style; onClose: () => void; onDone?: () => void }) {
  const [genre, setGenre] = useState<Genre>(lastGenre);
  const [o, setO] = useState<TemplateOptions>({ buildUps: true, chords: true, tempo: false });
  const plan = useMemo(() => planArrangement(style, genre, o), [style, genre, o]);
  const g = GENRE_TEMPLATES.find((t) => t.id === genre)!;
  const total = plan ? songBars(plan.style.song ?? []) : 0;
  const secs = plan ? Math.round(songSeconds(plan.style, plan.style.song ?? [])) : 0;
  const has = !!style.song?.length;

  const use = () => {
    if (!plan) return;
    change(() => ({ ...plan.style }));
    try {
      localStorage.setItem(GENRE_KEY, genre);
    } catch {
      // Not kept.
    }
    toast(`${g.name} song laid out: ${total} bars.${has ? ' Undo brings back the song before.' : ''}`);
    onDone?.();
    onClose();
  };

  return (
    <Dialog label="Song template" onClose={onClose} className="dialog atpl">
      <h2>Lay out a song</h2>
      <p>
        Intro, build, drop, break, build, drop and outro, made from your own sections: the quietest Main for the intro and break, the busiest for the drops.
      </p>
      <div className="atpl__genres" role="radiogroup" aria-label="Kind of music">
        {GENRE_TEMPLATES.map((t) => (
          <button key={t.id} className="btn" role="radio" aria-checked={t.id === genre} aria-pressed={t.id === genre} onClick={() => setGenre(t.id)}>
            {t.name}
          </button>
        ))}
      </div>
      {plan ? (
        <>
          <div className="atpl__map" aria-label="The song laid out">
            {plan.roles.map((r, i) => (
              <div key={i} className="atpl__role" data-role={r.role} style={{ flexGrow: r.bars }} title={`${ROLE_NAMES[r.role]}: ${r.bars} bars`}>
                <span>{ROLE_NAMES[r.role]}</span>
                <small>{r.bars}</small>
              </div>
            ))}
          </div>
          <p className="atpl__sum">
            {total} bars, {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')} at {o.tempo ? g.tempo : style.tempo} BPM.
            {plan.buildUp &&
              (plan.madeBuildUp
                ? ` Build-ups written into ${sectionName(plan.buildUp)} (a copy of the build's Main).`
                : ` Build-ups play ${sectionName(plan.buildUp)}.`)}
          </p>
          {plan.notes.map((n) => (
            <p key={n} className="atpl__note">
              {n}
            </p>
          ))}
        </>
      ) : (
        <p className="atpl__note">Make a Main section first (under Make): the song is built from it.</p>
      )}
      <div className="atpl__opts">
        <label>
          <input type="checkbox" checked={o.buildUps} onChange={(e) => setO({ ...o, buildUps: e.target.checked })} />
          Build-ups before the drops (snare roll, riser, filter sweep)
        </label>
        <label>
          <input type="checkbox" checked={o.chords} onChange={(e) => setO({ ...o, chords: e.target.checked })} />
          {g.name} chords in the song's key
        </label>
        <label>
          <input type="checkbox" checked={o.tempo} onChange={(e) => setO({ ...o, tempo: e.target.checked })} />
          Set the tempo to {g.tempo} BPM
        </label>
      </div>
      <div className="dialog__foot">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary" disabled={!plan} onClick={use} data-autofocus>
          {has ? 'Replace the song' : 'Lay out the song'}
        </button>
      </div>
    </Dialog>
  );
}
