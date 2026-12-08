// The library: every style on this device, newest first. Start a new one
// (empty or from a kind of music), open a file, and get back earlier versions.

import { useEffect, useRef, useState } from 'react';
import type { Style } from '../model';
import { deleteStyle, listBackups, listStyles, loadStyle, saveStyle, type Backup, type StyleSummary } from '../store/library';
import { openStyle, toast } from '../store/state';
import { blankStyle, openFile } from '../app/files';
import { GENRES, styleFromGenre } from '../app/starter';
import { newId } from '../model';
import * as I from './icons';
import { AccountButton } from './Account';
import { onLibraryChanged } from '../store/cloud';

function when(t: number): string {
  const d = new Date(t);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

async function start(style: Style) {
  await saveStyle(style);
  openStyle(style);
}

export function Library() {
  const [list, setList] = useState<StyleSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [versions, setVersions] = useState<{ id: string; name: string; list: Backup[] } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const refresh = () =>
    listStyles()
      .then(setList)
      .catch(() => setFailed(true));
  useEffect(() => {
    void refresh();
    // Beats made on another device arrive here when the account syncs.
    return onLibraryChanged(() => void refresh());
  }, []);

  const open = async (id: string) => {
    const s = await loadStyle(id);
    if (s) openStyle(s);
    else toast('That style could not be opened.');
  };

  return (
    <div className="lib">
      <div className="lib__top">
        <AccountButton />
      </div>
      <h1>
        <img src="./icon.svg" alt="" width={26} height={26} style={{ verticalAlign: '-5px', marginRight: 8 }} />
        Lumora Producer
      </h1>
      <p className="lib__sub">
        Make beats and styles, play them live, and take them to your keyboard. Everything is saved on this device as you go; sign in to have it on your phone,
        tablet and computer.
      </p>
      <div className="lib__actions">
        <button className="btn btn--primary" onClick={() => void start(blankStyle())}>
          <I.Plus />
          New empty style
        </button>
        <button className="btn" onClick={() => picker.current?.click()}>
          Open a file…
        </button>
        <input
          ref={picker}
          type="file"
          hidden
          accept=".lumbeat,.json,.sty,.prs,.bcs,.sst,.mid,.midi,.kar"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              const res = await openFile(f);
              await start(res.style);
              if (res.notes.length) toast(res.notes[0]!);
            } catch (err) {
              toast(err instanceof Error ? err.message : 'That file could not be opened.');
            }
          }}
        />
      </div>
      {failed && (
        <p className="lib__empty">This browser is not letting Lumora Producer keep files (a private window?). Use a normal window so your work is saved.</p>
      )}

      <h2>Start from a kind of music</h2>
      <div className="genres">
        {GENRES.map((g) => (
          <button key={g.id} className="card" onClick={() => void start(styleFromGenre(g.id))}>
            <strong>{g.name}</strong>
            <span>
              {g.tempo} BPM · {g.beat}
            </span>
          </button>
        ))}
      </div>

      <h2>Your styles</h2>
      {list === null ? null : list.length === 0 ? (
        <p className="lib__empty">Nothing here yet. Start one above: it is saved here by itself.</p>
      ) : (
        <div className="lib__list">
          {list.map((s) => (
            <div key={s.id} className="card" role="button" tabIndex={0} onClick={() => void open(s.id)} onKeyDown={(e) => e.key === 'Enter' && void open(s.id)}>
              <strong>{s.name || 'Untitled'}</strong>
              <span>
                {s.tempo} BPM · {s.sections} {s.sections === 1 ? 'section' : 'sections'} · {when(s.updated)}
              </span>
              <span style={{ display: 'flex', gap: 4, marginTop: 6 }} onClick={(e) => e.stopPropagation()}>
                <button
                  className="btn btn--small"
                  onClick={async () => {
                    const full = await loadStyle(s.id);
                    if (!full) return;
                    await saveStyle({ ...full, id: newId('s'), name: `${full.name} (copy)`, created: Date.now(), updated: Date.now() });
                    void refresh();
                  }}
                >
                  Copy
                </button>
                <button className="btn btn--small" onClick={async () => setVersions({ id: s.id, name: s.name, list: await listBackups(s.id) })}>
                  Earlier versions
                </button>
                <button
                  className="btn btn--small btn--ghost"
                  aria-label={`Delete ${s.name}`}
                  onClick={async () => {
                    if (!confirm(`Delete "${s.name}" from this device? This can't be undone.`)) return;
                    await deleteStyle(s.id);
                    void refresh();
                  }}
                >
                  <I.Trash />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      {versions && (
        <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && setVersions(null)}>
          <div className="dialog" role="dialog" aria-label="Earlier versions">
            <h2>Earlier versions of “{versions.name}”</h2>
            <p>A version is kept each minute you work, the last 20. Opening one makes a copy; the style itself stays as it is.</p>
            {versions.list.length === 0 ? (
              <p>No earlier versions yet.</p>
            ) : (
              versions.list.map((b) => (
                <button
                  key={b.key}
                  className="btn"
                  style={{ justifyContent: 'space-between' }}
                  onClick={() => {
                    setVersions(null);
                    void start({ ...b.style, id: newId('s'), name: `${b.style.name} (${when(b.time)})`, updated: Date.now() });
                  }}
                >
                  {new Date(b.time).toLocaleString()}
                  <span className="hint">Open a copy</span>
                </button>
              ))
            )}
            <div className="dialog__foot">
              <button className="btn" onClick={() => setVersions(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
