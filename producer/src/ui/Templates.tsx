// Templates: start a new style from one (the EDM ones that come with the
// app, or your own), and keep the open style as a template of your own.

import { useEffect, useMemo, useState } from 'react';
import type { Style } from '../model';
import { BUILT_IN_TEMPLATES, styleFromBuiltIn, styleFromTemplate, templateFrom, type UserTemplate } from '../app/templates';
import { deleteTemplate, listTemplates, onTemplatesChange, renameTemplate, saveTemplate } from '../store/templates';
import { saveStyle } from '../store/library';
import { getState, openStyle, toast } from '../store/state';
import { useFavorites } from '../store/favorites';
import { formatKeys } from '../app/commands';
import { Dialog } from './Dialog';
import { openDialog } from './dialogs';
import { StarButton } from './StarButton';
import * as I from './icons';
import './history.css';

async function start(style: Style) {
  try {
    await saveStyle(style);
  } catch {
    // Not kept in the library (a private window): it still opens, and saving tries again.
  }
  openStyle(style);
}

export function Templates({ onClose }: { onClose: () => void }) {
  const [mine, setMine] = useState<UserTemplate[] | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [asking, setAsking] = useState<UserTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  const favs = useFavorites('template');
  useEffect(() => {
    let live = true;
    const load = () =>
      listTemplates()
        .then((l) => live && setMine(l))
        .catch(() => live && setMine([]));
    void load();
    const off = onTemplatesChange(() => void load());
    return () => {
      live = false;
      off();
    };
  }, []);
  // Favorites first, each list keeping its own order.
  const first = <T,>(list: readonly T[], id: (t: T) => string) => [...list.filter((t) => favs.includes(id(t))), ...list.filter((t) => !favs.includes(id(t)))];
  const builtIns = useMemo(() => first(BUILT_IN_TEMPLATES, (t) => t.id), [favs]); // eslint-disable-line react-hooks/exhaustive-deps
  const yours = useMemo(() => first(mine ?? [], (t) => t.key), [mine, favs]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = async (make: () => Style) => {
    if (busy) return;
    setBusy(true);
    try {
      const s = make();
      await start(s);
      onClose();
      // An EDM template is a song starter: keep the parts you like, reroll the rest.
      if (s.starter) openDialog({ kind: 'reroll' });
    } catch {
      toast('That template could not be opened.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog label="New from a template" onClose={onClose} className="dialog tpl">
      <div className="hist__head">
        <h2>New from a template</h2>
        <button className="voices__close" aria-label="Close" title="Close" onClick={onClose}>
          <I.Close />
        </button>
      </div>
      <h3>EDM templates</h3>
      <div className="tpl__grid">
        {builtIns.map((t) => (
          <div key={t.id} className="tpl__card">
            <button className="tpl__open" disabled={busy} onClick={() => void go(() => styleFromBuiltIn(t))}>
              <strong>{t.name}</strong>
              <span>{t.about}</span>
            </button>
            <StarButton kind="template" id={t.id} name={t.name} />
          </div>
        ))}
      </div>
      <h3>Your templates</h3>
      {mine === null ? null : mine.length === 0 ? (
        <p>None yet. Open a style and choose “Save as template” (in More, or search for it with {formatKeys('Mod+K')}).</p>
      ) : (
        <div className="tpl__grid">
          {yours.map((t) => (
            <div key={t.key} className="tpl__card">
              {renaming === t.key ? (
                <input
                  className="input"
                  style={{ margin: 8 }}
                  aria-label="Template name"
                  defaultValue={t.name}
                  autoFocus
                  onFocus={(e) => e.target.select()}
                  onBlur={(e) => {
                    setRenaming(null);
                    void renameTemplate(t.key, e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setRenaming(null);
                    }
                  }}
                />
              ) : (
                <button className="tpl__open" disabled={busy} onClick={() => void go(() => styleFromTemplate(t))}>
                  <strong>{t.name}</strong>
                  <span>{t.about}</span>
                </button>
              )}
              <StarButton kind="template" id={t.key} name={t.name} />
              <span className="tpl__tools">
                <button className="btn btn--small" onClick={() => setRenaming(t.key)}>
                  Rename
                </button>
                <button className="btn btn--small btn--ghost" onClick={() => setAsking(t)}>
                  Delete
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
      {asking && (
        <Dialog label={`Delete ${asking.name}`} onClose={() => setAsking(null)}>
          <h2>Delete the template “{asking.name}”?</h2>
          <p>Styles you started from it stay as they are.</p>
          <div className="dialog__foot">
            <button className="btn" onClick={() => setAsking(null)}>
              Cancel
            </button>
            <button
              className="btn btn--danger"
              onClick={() => {
                const t = asking;
                setAsking(null);
                void deleteTemplate(t.key).catch(() => toast('That template could not be deleted.'));
              }}
            >
              <I.Trash />
              Delete
            </button>
          </div>
        </Dialog>
      )}
    </Dialog>
  );
}

export function SaveTemplate({ onClose }: { onClose: () => void }) {
  const style = getState().style;
  const [name, setName] = useState(style?.name ?? '');
  const [withNotes, setWithNotes] = useState(true);
  const [saving, setSaving] = useState(false);
  if (!style) return null;
  const save = async () => {
    setSaving(true);
    try {
      const t = templateFrom(getState().style ?? style, name, withNotes);
      await saveTemplate(t);
      toast(`“${t.name}” is in your templates.`);
      onClose();
    } catch {
      toast('The template could not be saved on this device.');
      setSaving(false);
    }
  };
  return (
    <Dialog label="Save as template" onClose={onClose} className="dialog tpl__save">
      <h2>Save as template</h2>
      <p>Start new styles from this one: its tempo, sounds, mix, sections and song.</p>
      <label className="field">
        <span>Name</span>
        <input
          className="input"
          value={name}
          autoFocus
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save();
          }}
        />
      </label>
      <label className="tpl__check">
        <input type="checkbox" checked={withNotes} onChange={(e) => setWithNotes(e.target.checked)} />
        <span>
          Keep the notes
          <small>{withNotes ? 'New styles start with every part as it is now.' : 'New styles start with the same sections, empty.'}</small>
        </span>
      </label>
      <div className="dialog__foot">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary" disabled={saving || !name.trim()} onClick={() => void save()}>
          Save template
        </button>
      </div>
    </Dialog>
  );
}
