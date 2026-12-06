import { Power } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useBroadcast } from '../broadcast/BroadcastContext';
import { closeApp, watchCloseRequests, type EngineClient } from '../engine/client';

/**
 * "Close Lumora?" — every time the window's close button is pressed. An
 * event with inputs that was never saved to a file is offered Save / Don't
 * save first (Lumora opens it again next time either way; a file keeps it
 * for good).
 */
export function CloseConfirm({ client, hasContent = false }: { client?: EngineClient; hasContent?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [noFile, setNoFile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bc = useBroadcast();
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => watchCloseRequests(() => setAsking(true)), []);
  useEffect(() => client?.watchEventFiles((f) => setNoFile(!f.current)), [client]);
  useEffect(() => {
    if (!asking) return;
    keep.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAsking(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [asking]);
  if (!asking) return null;
  const offerSave = !!client && noFile && hasContent;
  const saveAndClose = () => {
    setSaving(true);
    setError(null);
    client!
      .saveEventAs()
      .then((path) => path && closeApp())
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setSaving(false));
  };
  const live = bc?.status.streaming != null;
  const recording = bc?.status.recording != null;
  const ends =
    live && recording
      ? 'The live stream and the recording will stop.'
      : live
        ? 'The live stream will stop.'
        : recording
          ? 'The recording will stop and be saved.'
          : null;
  return (
    <div
      className="modal"
      role="alertdialog"
      aria-modal="true"
      aria-label="Close Lumora?"
      onPointerDown={(e) => e.target === e.currentTarget && setAsking(false)}
    >
      <div className="modal__box">
        <header className="modal__head">
          <h2>
            <Power className="modal__icon" aria-hidden="true" />
            Close Lumora?
          </h2>
        </header>
        <p style={{ padding: '0 20px' }}>
          {ends && <strong>{ends} </strong>}
          {offerSave
            ? 'The output screens close too. This event is not saved to a file yet: save it to keep it for good (Lumora also opens it again next time).'
            : 'The output screens close too. Your event is saved.'}
        </p>
        {error && (
          <p className="field__note field__note--warn" role="alert" style={{ padding: '0 20px' }}>
            Couldn’t save: {error}
          </p>
        )}
        <footer className="modal__foot">
          <span className="remote__spacer" />
          <button ref={keep} type="button" className="btn" onClick={() => setAsking(false)}>
            Keep open
          </button>
          {offerSave ? (
            <>
              <button type="button" className={`btn${ends ? ' btn--danger' : ''}`} onClick={closeApp} disabled={saving}>
                Don’t save
              </button>
              <button type="button" className="btn btn--primary" onClick={saveAndClose} disabled={saving}>
                Save and close…
              </button>
            </>
          ) : (
            <button type="button" className={`btn${ends ? ' btn--danger' : ' btn--primary'}`} onClick={closeApp}>
              Close Lumora
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
