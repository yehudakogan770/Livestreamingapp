import { X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { EngineClient } from '../engine/client';
import type { Show } from '../engine/types/Show';
import './MissingFilesDialog.css';

/** What uses a file: the inputs (and the event's logo or a stinger) that name it. */
export function usesOf(show: Show, path: string): string[] {
  const quoted = JSON.stringify(path);
  const uses = show.sources.filter((s) => JSON.stringify(s.kind).includes(quoted) || JSON.stringify(s.playlist ?? null).includes(quoted)).map((s) => s.name);
  if (show.event.logo === path) uses.push('The event logo');
  if (show.settings.stingers.some((st) => st.path === path)) uses.push('A stinger transition');
  return uses;
}

const fileName = (p: string) => p.split(/[\\/]/).pop() || p;
const folderOf = (p: string) => p.slice(0, Math.max(0, p.length - fileName(p).length - 1));

/**
 * The files an event uses that are not on this computer (an event brought
 * from another computer): find them all in a folder, or one by one. Only
 * where each file is changes; every input keeps its settings.
 */
export function MissingFilesDialog({ show, client, onClose }: { show: Show; client: EngineClient; onClose: () => void }) {
  const [missing, setMissing] = useState<string[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => void client.missingMedia().then(setMissing, () => setMissing([])), [client]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  const search = () => {
    setBusy(true);
    setNote(null);
    void client
      .findMissingMedia()
      .then((r) => {
        if (!r) return;
        setNote(
          r.found === 0
            ? 'None of them were in that folder. Try the folder you copied the event’s files into.'
            : `Found ${r.found === 1 ? '1 file' : `${r.found} files`}.${r.still ? ` ${r.still} still missing.` : ' Everything is back.'}`,
        );
      })
      .catch((e: unknown) => setNote(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        setBusy(false);
        refresh();
      });
  };
  const locate = (p: string) =>
    void client.locateMedia(p).then(
      (ok) => ok && refresh(),
      (e: unknown) => setNote(e instanceof Error ? e.message : String(e)),
    );
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Missing files" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal__box mfd">
        <header className="modal__head">
          <h2>Missing files</h2>
          <button type="button" className="icon" aria-label="Close" onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div className="mfd__body">
          {missing === null ? (
            <p className="field__note">Looking…</p>
          ) : missing.length === 0 ? (
            <p className="mfd__ok">Every file this event uses is on this computer.</p>
          ) : (
            <>
              <p className="field__note">
                {missing.length === 1 ? 'This file is' : `These ${missing.length} files are`} not where the event says (it was made on another computer, or they
                were moved). Find them and each input gets its file back with all its settings as they were.
              </p>
              <div className="mfd__search">
                <button type="button" className="btn btn--primary" disabled={busy} onClick={search}>
                  {busy ? 'Searching…' : 'Search a folder…'}
                </button>
                <span className="field__note">Choose the folder you copied them into: Lumora looks in it and every folder inside it.</span>
              </div>
              {note && <p className="mfd__note">{note}</p>}
              <ul className="mfd__list">
                {missing.map((p) => {
                  const uses = usesOf(show, p);
                  return (
                    <li key={p} className="mfd__row">
                      <div className="mfd__what">
                        <b>{fileName(p)}</b>
                        <span className="mfd__where" title={p}>
                          was in {folderOf(p) || '—'}
                        </span>
                        {uses.length > 0 && <span className="mfd__uses">Used by {uses.join(', ')}</span>}
                      </div>
                      <button type="button" className="btn" onClick={() => locate(p)}>
                        Locate…
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {missing !== null && missing.length === 0 && note && <p className="mfd__note">{note}</p>}
        </div>
        <footer className="modal__foot">
          <button type="button" className="btn btn--primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
