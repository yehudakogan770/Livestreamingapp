// Version history of a style: every version kept on this device, newest
// first, with when it was kept and what changed from the one before. Choose
// one to see what is in it, listen to it, restore it (one Undo brings back
// what you had) or save it as a copy in the library.

import { useEffect, useMemo, useState } from 'react';
import type { SectionId, Style } from '../model';
import { PART_COLOR, SECTIONS, newId } from '../model';
import { sectionName } from './sectionNames';
import { formatKeys } from '../app/commands';
import { REASON_NAMES, changeList, describeChange } from '../app/history';
import { keepVersion, listVersions, onHistoryChange, type Version } from '../store/history';
import { loadStyle, saveStyle } from '../store/library';
import { change, getState, openStyle, toast } from '../store/state';
import { transport } from '../play/transport';
import { soundName } from './SoundPicker';
import { Dialog } from './Dialog';
import * as I from './icons';
import './history.css';

/** "3:42 PM" today, else "Dec 11, 3:42 PM" (with the year when not this year). */
export function versionTime(t: number, now = new Date()): string {
  const d = new Date(t);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  const day = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  return `${day}, ${time}`;
}

function firstSection(s: Style): SectionId | null {
  return (s.sections.mainA ? 'mainA' : SECTIONS.find((id) => s.sections[id])) ?? null;
}

export function History({ styleId, name, onClose }: { styleId?: string; name?: string; onClose: () => void }) {
  const open = getState().style;
  const id = styleId ?? open?.id ?? '';
  const title = name ?? (open?.id === id ? open.name : '');
  const [list, setList] = useState<Version[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [listening, setListening] = useState(false);

  useEffect(() => {
    let live = true;
    const load = () =>
      listVersions(id)
        .then((l) => live && setList(l))
        .catch(() => live && setFailed(true));
    void load();
    const off = onHistoryChange(() => void load());
    return () => {
      live = false;
      off();
    };
  }, [id]);

  // Listening plays the version in place of the style; closing puts the style back.
  const stopListening = () => {
    if (!listening) return;
    transport.stop();
    transport.setStyle(getState().style);
    setListening(false);
  };
  useEffect(
    () => () => {
      if (transport.isPlaying()) transport.stop();
      transport.setStyle(getState().style);
    },
    [],
  );

  const notes = useMemo(
    () => (list ?? []).map((v, i) => (i === list!.length - 1 ? 'Earliest version kept' : describeChange(list![i + 1]!.style, v.style))),
    [list],
  );
  const at = list
    ? Math.max(
        0,
        list.findIndex((v) => v.key === chosen),
      )
    : 0;
  const v = list?.[at];

  const listen = async (s: Style) => {
    const sec = firstSection(s);
    if (!sec) return;
    if (transport.isPlaying()) transport.stop();
    transport.setStyle(s);
    transport.loopOne = true;
    setListening(true);
    await transport.play(sec);
  };

  const restore = async (ver: Version) => {
    stopListening();
    let cur = getState().style;
    if (!cur || cur.id !== id) {
      const s = await loadStyle(id);
      if (!s) {
        toast('That style is no longer in the library.');
        return;
      }
      openStyle(s);
      cur = s;
    }
    const now = cur;
    await keepVersion(now, 'before-restore').catch(() => null);
    change(() => ({ ...structuredClone(ver.style), id: now.id, created: now.created }));
    onClose();
    toast(`Restored the version from ${versionTime(ver.time)}. Undo brings back what you had.`);
  };

  const saveCopy = async (ver: Version) => {
    const t = Date.now();
    const copy: Style = {
      ...structuredClone(ver.style),
      id: newId('s'),
      name: `${ver.style.name || 'Untitled'} (${versionTime(ver.time)})`,
      created: t,
      updated: t,
    };
    try {
      await saveStyle(copy);
      toast(`“${copy.name}” is in your library.`);
    } catch {
      toast('The copy could not be saved.');
    }
  };

  const current = open?.id === id ? open : null;
  const wouldChange = v && current ? changeList(current, v.style) : [];

  return (
    <Dialog label="Version history" onClose={onClose} className="dialog hist">
      <div className="hist__head">
        <h2>History{title ? ` of “${title}”` : ''}</h2>
        <button className="voices__close" aria-label="Close" title="Close" onClick={onClose}>
          <I.Close />
        </button>
      </div>
      <p className="hist__sub">Kept on this device when you save ({formatKeys('Mod+S')}), every few minutes while you work, and when you open or close it.</p>
      {failed ? (
        <p className="hist__empty">History can’t be read in this browser (a private window?).</p>
      ) : list === null ? null : list.length === 0 ? (
        <p className="hist__empty">No versions yet. One is kept when you save, and every few minutes while you work.</p>
      ) : (
        <div className="hist__body">
          <div className="hist__list" role="listbox" aria-label="Versions">
            {list.map((ver, i) => (
              <button key={ver.key} className="hist__row" role="option" aria-selected={i === at} onClick={() => (stopListening(), setChosen(ver.key))}>
                <span className="hist__when">
                  <strong>{versionTime(ver.time)}</strong>
                  <span className="hist__reason" data-reason={ver.reason}>
                    {REASON_NAMES[ver.reason]}
                  </span>
                </span>
                <span className="hist__note">{notes[i]}</span>
              </button>
            ))}
          </div>
          {v && (
            <section className="hist__preview" aria-label="This version">
              <div className="hist__title">
                <strong>{v.style.name || 'Untitled'}</strong>
                <span>
                  {v.style.tempo} BPM · {v.style.beatsPerBar}/{v.style.beatUnit} · {versionTime(v.time)}
                </span>
              </div>
              <div className="hist__secs" aria-label="Sections">
                {SECTIONS.filter((s) => v.style.sections[s]).map((s) => (
                  <span key={s} className="hist__sec">
                    {sectionName(s)} <span>{v.style.sections[s]!.bars}</span>
                  </span>
                ))}
                {!SECTIONS.some((s) => v.style.sections[s]) && <span className="hint">No sections yet</span>}
              </div>
              <ul className="hist__parts" aria-label="Parts">
                {v.style.tracks.map((t) => {
                  const count = SECTIONS.reduce((n, s) => n + (v.style.sections[s]?.notes[t.id]?.length ?? 0), 0);
                  return (
                    <li key={t.id}>
                      <span className="hist__color" style={{ background: PART_COLOR[t.part] }} />
                      <span className="hist__part">{t.name}</span>
                      <span className="hist__sound">{soundName(t.voice)}</span>
                      <span className="hist__count">{count}</span>
                    </li>
                  );
                })}
              </ul>
              {current && (
                <p className="hist__diff">
                  {wouldChange.length ? (
                    <>
                      Restoring it changes: {wouldChange.slice(0, 4).join('; ')}
                      {wouldChange.length > 4 ? `; and ${wouldChange.length - 4} more` : ''}.
                    </>
                  ) : (
                    'This is the same as what you have now.'
                  )}
                </p>
              )}
              <div className="hist__actions">
                <button className="btn" disabled={!firstSection(v.style)} onClick={() => (listening ? stopListening() : void listen(v.style))}>
                  {listening ? <I.Stop /> : <I.Play />}
                  {listening ? 'Stop' : 'Listen'}
                </button>
                <span className="bar__grow" />
                <button className="btn" onClick={() => void saveCopy(v)}>
                  Save as copy
                </button>
                <button className="btn btn--primary" disabled={!!current && wouldChange.length === 0} onClick={() => void restore(v)}>
                  Restore
                </button>
              </div>
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}
