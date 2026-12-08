// Keeping every sound on this device, so styles play and export with no
// internet (a sound is otherwise kept only once it has been played).

import { useEffect, useRef, useState } from 'react';
import { keepAllSounds, offlineFiles, type OfflineFiles } from '../audio/sampler';
import { Dialog } from './Dialog';
import { isDesktop } from '../app/platform';

const mb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

/**
 * The status of the sounds on this device and the control to keep them all
 * (for a sheet or a settings page). Nothing in the desktop app: every sound
 * is inside it already.
 */
export function OfflineSounds() {
  return isDesktop ? null : <KeepSounds />;
}

function KeepSounds() {
  const [files, setFiles] = useState<OfflineFiles | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const start = useRef<OfflineFiles | null>(null);

  useEffect(() => {
    let live = true;
    offlineFiles().then(
      (f) => live && setFiles(f),
      () => live && setError('The list of sounds needs the internet once — connect and try again.'),
    );
    return () => {
      live = false;
      stop.current?.abort();
    };
  }, []);

  const keep = async () => {
    const ctl = new AbortController();
    stop.current = ctl;
    start.current = files;
    setBusy(true);
    setError(null);
    try {
      const end = await keepAllSounds(setFiles, ctl.signal);
      setFiles(end);
      if (!ctl.signal.aborted && end.kept < end.total) setError('Some sounds could not be downloaded. Check the internet connection and try again.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The sounds could not be downloaded.');
    } finally {
      stop.current = null;
      setBusy(false);
    }
  };

  const all = !!files && files.kept >= files.total;
  // Bytes downloaded in this run (estimated from the files' lengths).
  const got = busy && files && start.current ? Math.max(0, start.current.missingBytes - files.missingBytes) : 0;
  const todo = busy && start.current ? start.current.missingBytes : files?.missingBytes ?? 0;
  return (
    <div className="offline">
      {!files && !error && <p className="offline__line">Checking the sounds on this device…</p>}
      {files && (
        <p className="offline__line">
          {all
            ? 'Every sound is on this device: styles play and export with no internet.'
            : `${files.kept.toLocaleString('en-US')} of ${files.total.toLocaleString('en-US')} sound files are on this device. A sound is kept once it has played; keep them all to play any style with no internet.`}
        </p>
      )}
      {busy && files && (
        <div className="offline__progress">
          <progress max={Math.max(1, todo)} value={got} aria-label="Downloading the sounds" />
          <span className="hint">
            {mb(got)} of {mb(todo)} · {files.kept.toLocaleString('en-US')} of {files.total.toLocaleString('en-US')} files
          </span>
        </div>
      )}
      {error && (
        <p className="offline__error" role="alert">
          {error}
        </p>
      )}
      <div className="offline__foot">
        {busy ? (
          <button className="btn" onClick={() => stop.current?.abort()}>
            Cancel
          </button>
        ) : (
          files &&
          !all && (
            <button className="btn btn--primary" onClick={() => void keep()}>
              Keep all sounds for offline ({mb(files.missingBytes)})
            </button>
          )
        )}
      </div>
    </div>
  );
}

/** OfflineSounds in a dialog (none in the desktop app, which has every sound inside it). */
export function OfflineSoundsDialog({ onClose }: { onClose: () => void }) {
  if (isDesktop) return null;
  return (
    <Dialog label="Sounds for offline" onClose={onClose}>
      <div className="sheet__head offline__head">
        <h2>Sounds for offline</h2>
        <button className="btn btn--small btn--ghost" onClick={onClose}>
          Done
        </button>
      </div>
      <OfflineSounds />
    </Dialog>
  );
}
