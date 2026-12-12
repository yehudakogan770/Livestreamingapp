// The library: your styles first (newest first, or by name; search when
// there are many), then the kinds of music to start a new one from. Rename,
// copy, get back earlier versions, delete (with Undo), and open a file.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Style } from '../model';
import { deleteStyle, listBackups, listStyles, loadStyle, restoreStyle, saveStyle, type Backup, type DeletedStyle, type StyleSummary } from '../store/library';
import { openStyle, toast } from '../store/state';
import { blankStyle, openFile } from '../app/files';
import { GENRES, styleFromGenre, type Genre } from '../app/starter';
import { MatchSong } from './MatchSong';

/** The kinds of music, in groups (Pop & Rock, Latin, …) in the order they first appear. */
function genreGroups(): [string, Genre[]][] {
  const groups = new Map<string, Genre[]>();
  for (const g of GENRES) {
    const key = g.group ?? 'More';
    groups.set(key, [...(groups.get(key) ?? []), g]);
  }
  return [...groups];
}
import { newId } from '../model';
import * as I from './icons';
import { AccountButton } from './Account';
import { onLibraryChanged } from '../store/cloud';
import { MidiFormatError } from '../formats/midi';
import { Dialog } from './Dialog';
import { Describe } from './Describe';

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

/** What to say when a file could not be opened. */
export function openError(err: unknown): string {
  // A file the readers could not make sense of: one plain sentence, not the reader's details.
  if (err instanceof MidiFormatError || err instanceof RangeError || err instanceof TypeError) return "This file isn't a style or MIDI file Lumora can read.";
  return err instanceof Error && err.message ? err.message : "This file isn't a style or MIDI file Lumora can read.";
}

type Sort = 'recent' | 'name';
const SORT_KEY = 'lumora.producer.librarySort';
function savedSort(): Sort {
  try {
    return localStorage.getItem(SORT_KEY) === 'name' ? 'name' : 'recent';
  } catch {
    return 'recent';
  }
}

/** Shown when there are more styles than this. */
const SEARCH_FROM = 6;

export function Library() {
  const [list, setList] = useState<StyleSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [versions, setVersions] = useState<{ id: string; name: string; list: Backup[] } | null>(null);
  const [asking, setAsking] = useState<StyleSummary | null>(null);
  const [undo, setUndo] = useState<DeletedStyle | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [describing, setDescribing] = useState(false);
  const [sort, setSort] = useState<Sort>(savedSort);
  const picker = useRef<HTMLInputElement>(null);
  const [fromSong, setFromSong] = useState(false);
  const refresh = () =>
    listStyles()
      .then(setList)
      .catch(() => setFailed(true));
  useEffect(() => {
    void refresh();
    // Beats made on another device arrive here when the account syncs.
    return onLibraryChanged(() => void refresh());
  }, []);
  // The Undo offer stays a few seconds.
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(t);
  }, [undo]);

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase();
    const all = (list ?? []).filter((s) => !words || (s.name || 'Untitled').toLowerCase().includes(words));
    return sort === 'name' ? [...all].sort((a, b) => (a.name || 'Untitled').localeCompare(b.name || 'Untitled', undefined, { sensitivity: 'base' })) : all;
  }, [list, q, sort]);

  const open = async (id: string) => {
    const s = await loadStyle(id);
    if (s) openStyle(s);
    else toast('That style could not be opened.');
  };

  const rename = async (id: string, name: string) => {
    setRenaming(null);
    const full = await loadStyle(id);
    const clean = name.trim();
    if (!full || !clean || clean === full.name) return;
    await saveStyle({ ...full, name: clean, updated: Date.now() });
    void refresh();
  };

  const remove = async (s: StyleSummary) => {
    setAsking(null);
    try {
      const gone = await deleteStyle(s.id);
      setUndo(gone);
    } catch {
      toast('That style could not be deleted.');
    }
    void refresh();
  };

  return (
    <div className="lib">
      <div className="lib__top">
        <h1>
          <img src="./icon.svg" alt="" width={26} height={26} />
          Lumora Producer
        </h1>
        <AccountButton />
      </div>
      <p className="lib__sub">
        Make beats and styles, play them live, and take them to your keyboard. Everything is saved on this device as you go; sign in to have it on your phone,
        tablet and computer.
      </p>
      <div className="lib__actions">
        <button className="btn btn--primary" onClick={() => void start(blankStyle())}>
          <I.Plus />
          New empty style
        </button>
        <button className="btn" onClick={() => setDescribing(true)}>
          Describe a beat…
        </button>
        <button className="btn" onClick={() => setFromSong(true)} title="Open a song or loop: a whole style with its tempo, key, chords and groove">
          Make a beat from a song…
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
              toast(openError(err));
            }
          }}
        />
      </div>
      {failed && (
        <p className="lib__empty">This browser is not letting Lumora Producer keep files (a private window?). Use a normal window so your work is saved.</p>
      )}

      <div className="lib__head">
        <h2>Your styles</h2>
        {list && list.length > SEARCH_FROM && (
          <input
            className="input lib__search"
            type="search"
            placeholder="Search your styles"
            aria-label="Search your styles"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        )}
        {list && list.length > 1 && (
          <select
            className="input"
            aria-label="Order"
            value={sort}
            onChange={(e) => {
              const v = e.target.value as Sort;
              setSort(v);
              try {
                localStorage.setItem(SORT_KEY, v);
              } catch {
                // Not remembered: fine.
              }
            }}
          >
            <option value="recent">Recent first</option>
            <option value="name">By name</option>
          </select>
        )}
      </div>
      {list === null ? null : list.length === 0 ? (
        <p className="lib__empty">Nothing here yet. Start a new one from a kind of music below, or an empty one: it is saved here by itself.</p>
      ) : shown.length === 0 ? (
        <p className="lib__empty">No style is called that.</p>
      ) : (
        <div className="lib__list">
          {shown.map((s) => (
            <div key={s.id} className="card lib__card">
              {renaming === s.id ? (
                <input
                  className="input lib__rename"
                  aria-label="New name"
                  defaultValue={s.name}
                  autoFocus
                  onFocus={(e) => e.target.select()}
                  onBlur={(e) => void rename(s.id, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                />
              ) : (
                <button className="lib__open" onClick={() => void open(s.id)} title={`Open ${s.name || 'Untitled'}`}>
                  <strong>{s.name || 'Untitled'}</strong>
                  <span>
                    {s.tempo} BPM · {s.sections} {s.sections === 1 ? 'section' : 'sections'} · {when(s.updated)}
                  </span>
                </button>
              )}
              <span className="lib__tools">
                <button className="btn btn--small" onClick={() => setRenaming(s.id)}>
                  Rename
                </button>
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
                <button
                  className="btn btn--small"
                  title="Earlier versions"
                  onClick={async () => setVersions({ id: s.id, name: s.name, list: await listBackups(s.id) })}
                >
                  Versions
                </button>
                <button className="btn btn--small btn--ghost lib__delete" onClick={() => setAsking(s)}>
                  Delete
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      <h2>Start from a kind of music</h2>
      {genreGroups().map(([group, list]) => (
        <section key={group} className="genres__group" aria-label={group}>
          <h3>{group}</h3>
          <div className="genres">
            {list.map((g) => (
              <button key={g.id} className="genre" onClick={() => void start(styleFromGenre(g.id))} title={`A new ${g.name} style: ${g.tempo} BPM, ${g.beat}`}>
                <strong>{g.name}</strong>
                <span>
                  {g.tempo} · {g.beat}
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}

      {describing && (
        <Describe
          onClose={() => setDescribing(false)}
          onMake={(s) => {
            setDescribing(false);
            void start(s);
          }}
        />
      )}

      {asking && (
        <Dialog label={`Delete ${asking.name || 'Untitled'}`} onClose={() => setAsking(null)}>
          <h2>Delete “{asking.name || 'Untitled'}”?</h2>
          <p>It is taken off this device, and off your other devices when you are signed in. You can undo it for a few seconds.</p>
          <div className="dialog__foot">
            <button className="btn" onClick={() => setAsking(null)}>
              Cancel
            </button>
            <button className="btn btn--danger" onClick={() => void remove(asking)}>
              <I.Trash />
              Delete
            </button>
          </div>
        </Dialog>
      )}

      {fromSong && <MatchSong onClose={() => setFromSong(false)} />}

      {undo && (
        <div className="toast lib__undo" role="status">
          “{undo.style.name || 'Untitled'}” deleted.
          <button
            className="btn btn--small"
            onClick={async () => {
              const d = undo;
              setUndo(null);
              try {
                await restoreStyle(d);
              } catch {
                toast('That style could not be brought back.');
              }
              void refresh();
            }}
          >
            Undo
          </button>
        </div>
      )}

      {versions && (
        <Dialog label="Earlier versions" onClose={() => setVersions(null)}>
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
        </Dialog>
      )}
    </div>
  );
}
