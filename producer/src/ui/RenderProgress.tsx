// Making a sound file (.wav, .mp3) takes a while: how far it is, and Cancel.

import { useSyncExternalStore } from 'react';
import { onRenderJob, renderJob } from '../app/files';

export function RenderProgress() {
  const job = useSyncExternalStore(onRenderJob, renderJob, () => null);
  if (!job) return null;
  const { phase, done } = job.progress;
  const pct = Math.round(done * 100);
  return (
    <div className="renderjob" role="status" aria-label={`${job.label}: ${phase === 'loading' ? 'loading sounds' : `${pct}%`}`}>
      <span className="renderjob__text">
        {phase === 'loading'
          ? 'Loading sounds…'
          : phase === 'encoding'
            ? `Encoding the MP3… ${pct}%`
            : phase === 'mastering'
              ? `Mastering… ${pct}%`
              : `${job.action ?? `Making the ${job.label.toLowerCase()}`}… ${pct}%`}
      </span>
      <progress max={1} value={phase === 'loading' ? undefined : done} />
      <button className="btn btn--small" onClick={job.cancel}>
        Cancel
      </button>
    </div>
  );
}
