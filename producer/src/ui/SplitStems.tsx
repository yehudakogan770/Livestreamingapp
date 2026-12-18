// "Split stems": open or drop a song, and Lumora splits it into drums, bass
// and everything else on this device (brain/stems). The stems go onto the
// song as audio tracks, into the Sampler, or out as WAV files.

import { useEffect, useMemo, useRef, useState } from 'react';
import { getState, toast } from '../store/state';
import { SONG_ACCEPT, SongDecodeError } from '../brain/sounds/decode';
import { SplitCancelled, splitSongFile, STEM_GROUPS, type StemFile, type StemJob } from '../brain/stems/stems';
import { decodeWav } from '../formats/wav';
import { makeClip, type Clip } from '../audio/sampling/clip';
import { songTime } from '../app/audioTracks';
import { songOf } from '../app/song';
import { importAudioFiles } from './AudioTracks';
import { OpenSampler } from './SamplerLazy';
import { Dialog } from './Dialog';
import './splitStems.css';

type Split =
  | { state: 'idle' }
  | { state: 'busy'; name: string; progress: number; step: string }
  | { state: 'done'; name: string; stems: StemFile[]; seconds: number }
  | { state: 'error'; message: string };

const baseName = (file: string) =>
  file
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .trim();

function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s % 60)).padStart(2, '0')}`;
}

/** The stems as files named after the song ("My song - Drums.wav"). */
export function stemFiles(name: string, stems: readonly StemFile[]): File[] {
  return stems.map((s) => new File([s.wav as BlobPart], `${name} - ${s.name}.wav`, { type: 'audio/wav' }));
}

export function SplitStems({
  onClose,
  from,
  onPick,
}: {
  onClose: () => void;
  from?: 'tracks' | 'sampler';
  /** Opened from the Sampler: a stem chosen for it goes back there. */
  onPick?: (clip: Clip, name: string) => void;
}) {
  const [split, setSplit] = useState<Split>({ state: 'idle' });
  const [over, setOver] = useState(false);
  const [sampler, setSampler] = useState<{ clip: Clip; name: string } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const job = useRef<StemJob | null>(null);
  useEffect(() => () => job.current?.cancel(), []);

  const run = useRef(0);
  const start = async (file: File) => {
    job.current?.cancel();
    const me = ++run.current;
    const name = baseName(file.name) || 'Song';
    setSplit({ state: 'busy', name, progress: 0, step: 'Opening the file' });
    const j = splitSongFile(file, (progress, step) => {
      if (run.current === me) setSplit({ state: 'busy', name, progress, step });
    });
    job.current = j;
    try {
      const stems = await j.done;
      if (run.current !== me) return;
      job.current = null;
      const pcm = stems[0]?.wav.length ?? 44;
      setSplit({ state: 'done', name, stems, seconds: (pcm - 44) / 4 / 44100 });
    } catch (err) {
      if (run.current !== me) return;
      job.current = null;
      if (err instanceof SplitCancelled) setSplit({ state: 'idle' });
      else setSplit({ state: 'error', message: err instanceof SongDecodeError ? err.message : 'This song could not be split. Try another file (WAV or MP3).' });
    }
  };

  const cancel = () => {
    run.current++;
    job.current?.cancel();
    job.current = null;
    setSplit({ state: 'idle' });
  };

  const drop = (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = Array.from(e.dataTransfer.files).find(
      (x) => x.type.startsWith('audio/') || /\.(wav|mp3|ogg|oga|opus|flac|m4a|aac|aif|aiff|webm|mp4)$/i.test(x.name),
    );
    if (f) void start(f);
    else if (e.dataTransfer.files.length) setSplit({ state: 'error', message: 'Drop an audio file (WAV, MP3, OGG, FLAC or M4A).' });
  };

  if (sampler) return <OpenSampler recording={sampler} onClose={onClose} />;

  return (
    <Dialog label="Split stems" onClose={onClose} className="dialog stems">
      <div className="stems__head">
        <h2>Split stems</h2>
        <button className="btn btn--small btn--ghost" onClick={onClose}>
          Done
        </button>
      </div>
      <input
        ref={picker}
        type="file"
        hidden
        accept={SONG_ACCEPT}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void start(f);
        }}
      />
      {split.state !== 'done' ? (
        <div
          className="stems__drop"
          data-over={over}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
        >
          {split.state === 'busy' ? (
            <div className="stems__busy" role="status">
              <strong>{split.name}</strong>
              <progress max={1} value={split.progress} aria-label="Splitting the song" />
              <span className="hint">
                {split.step}… {Math.round(split.progress * 100)}%
              </span>
              <button className="btn btn--small" onClick={cancel}>
                Cancel
              </button>
            </div>
          ) : (
            <>
              <p>
                Drop a song here and Lumora splits it into{' '}
                {STEM_GROUPS.map((g) => g.name.toLowerCase())
                  .join(', ')
                  .replace(/, ([^,]*)$/, ' and $1')}
                , ready to sample and remix.
              </p>
              <button className="btn btn--primary" onClick={() => picker.current?.click()}>
                Open a song…
              </button>
              <span className="hint">WAV, MP3, OGG, FLAC or M4A. Split on this device; the song is never uploaded.</span>
              {split.state === 'error' && (
                <p className="stems__error" role="alert">
                  {split.message}
                </p>
              )}
            </>
          )}
        </div>
      ) : (
        <Result
          name={split.name}
          stems={split.stems}
          seconds={split.seconds}
          from={from}
          onAnother={() => picker.current?.click()}
          onSampler={(clip, name) => (onPick ? onPick(clip, name) : setSampler({ clip, name }))}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}

function Result({
  name,
  stems,
  seconds,
  from,
  onAnother,
  onSampler,
  onClose,
}: {
  name: string;
  stems: StemFile[];
  seconds: number;
  from?: 'tracks' | 'sampler';
  onAnother: () => void;
  onSampler: (clip: Clip, name: string) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const urls = useMemo(() => stems.map((s) => URL.createObjectURL(new Blob([s.wav as BlobPart], { type: 'audio/wav' }))), [stems]);
  useEffect(
    () => () => {
      audio.current?.pause();
      for (const u of urls) URL.revokeObjectURL(u);
    },
    [urls],
  );

  const listen = (i: number) => {
    const a = (audio.current ??= new Audio());
    if (playing === i) {
      a.pause();
      setPlaying(null);
      return;
    }
    a.src = urls[i]!;
    a.onended = () => setPlaying(null);
    void a.play().catch(() => setPlaying(null));
    setPlaying(i);
  };

  const addTracks = async () => {
    setBusy(true);
    try {
      const { style } = getState();
      if (!style) return;
      const sel = await importAudioFiles(style, songTime(style, songOf(style)), stemFiles(name, stems), null, 0);
      if (sel) {
        toast(`${stems.length} stems of ${name} added as audio tracks.`);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const toSampler = (i: number) => {
    const s = stems[i]!;
    const { sampleRate, channels } = decodeWav(s.wav);
    audio.current?.pause();
    onSampler(makeClip(channels, sampleRate), `${name} ${s.name}`.slice(0, 60));
  };

  return (
    <div className="stems__result">
      <p className="hint">
        {name}, {fmtTime(seconds)}. Each stem plays the whole song; together they add back up to it.
      </p>
      <ul className="stems__list" aria-label="Stems">
        {stems.map((s, i) => (
          <li key={s.name} className="stems__row">
            <button className="btn btn--small stems__play" aria-pressed={playing === i} onClick={() => listen(i)}>
              {playing === i ? 'Stop' : 'Listen'}
            </button>
            <span className="stems__name">{s.name}</span>
            <span className="bar__grow" />
            <button className="btn btn--small" onClick={() => toSampler(i)} title={`Open ${s.name.toLowerCase()} in the Sampler to chop and play`}>
              Sampler
            </button>
            <a className="btn btn--small" href={urls[i]} download={`${name} - ${s.name}.wav`}>
              Save WAV
            </a>
          </li>
        ))}
      </ul>
      <div className="stems__foot">
        <button className="btn btn--ghost" onClick={onAnother}>
          Split another song…
        </button>
        <span className="bar__grow" />
        {from !== 'sampler' && getState().style && (
          <button className="btn btn--primary" disabled={busy} onClick={() => void addTracks()}>
            Add as audio tracks
          </button>
        )}
      </div>
    </div>
  );
}
