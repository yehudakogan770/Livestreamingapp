// The chosen audio clip's pitch correction (Tune), in the panel under the
// song, next to warping: on or off, the key and scale its notes are pulled
// to (the style's Scale lock key at first), Speed from Hard (every note
// snapped at once) to Natural (slides and vibrato kept), and Amount. The
// tuned audio is made on a thread of its own (audio/tune) and heard in
// playback and every export; the progress shows with warping's.

import type { AudioClip, ClipTune, Style } from '../model';
import type { SongTime } from '../app/audioTracks';
import { TUNE_PRESETS, defaultTune, isTuned } from '../app/tune';
import { SCALE_IDS, SCALE_NAMES, type ScaleId } from '../theory/scales';
import { NOTE_NAMES } from '../theory/chords';
import { useRequest } from '../app/requests';

type SetClip = (fn: (c: AudioClip) => AudioClip | AudioClip[] | null, merge?: string) => unknown;

/** Scales a voice is tuned to (chromatic: every semitone, for a light touch-up). */
const TUNE_SCALES: readonly ScaleId[] = SCALE_IDS;

export function TuneControls({ style, clip, setClip }: { style: Style; time: SongTime; clip: AudioClip; setClip: SetClip }) {
  const tune: ClipTune = clip.tune ?? { ...defaultTune(style), on: false };
  const on = isTuned(clip);
  const set = (patch: Partial<ClipTune>, merge?: string) => setClip((c) => ({ ...c, tune: { ...(c.tune ?? defaultTune(style)), ...patch } }), merge);
  const toggle = () => (clip.tune ? set({ on: !clip.tune.on }) : setClip((c) => ({ ...c, tune: defaultTune(style) })));
  useRequest('audio:tune', toggle);
  useRequest('audio:tune:hard', () => set({ on: true, amount: 1, speed: 0 }));
  const preset = TUNE_PRESETS.find((p) => Math.abs(p.amount - tune.amount) < 0.005 && Math.abs(p.speed - tune.speed) < 0.005);
  const off = !clip.tune?.on;
  return (
    <div className="song__group apanel__tune" role="group" aria-label="Pitch correction">
      <button
        className="btn apanel__warpon"
        aria-pressed={on}
        title={on ? 'Hear the clip as it was sung again' : 'Tune the clip’s notes to the key and scale (for vocals and other single-note parts)'}
        onClick={toggle}
      >
        Tune
      </button>
      <label className="apanel__num" title="The key the notes are pulled to">
        <span>Key</span>
        <select className="input" aria-label="Tune key" disabled={off} value={tune.root} onChange={(e) => set({ root: Number(e.target.value) })}>
          {NOTE_NAMES.map((n, i) => (
            <option key={n} value={i}>
              {n}
            </option>
          ))}
        </select>
        <select className="input" aria-label="Tune scale" disabled={off} value={tune.scale} onChange={(e) => set({ scale: e.target.value as ScaleId })}>
          {TUNE_SCALES.map((s) => (
            <option key={s} value={s}>
              {SCALE_NAMES[s]}
            </option>
          ))}
        </select>
      </label>
      <div className="apanel__pair" role="group" aria-label="Tune presets">
        {TUNE_PRESETS.map((p) => (
          <button
            key={p.name}
            className="btn"
            disabled={off}
            aria-pressed={preset === p}
            title={p.hint}
            onClick={() => set({ amount: p.amount, speed: p.speed })}
          >
            {p.name}
          </button>
        ))}
      </div>
      <label className="apanel__num apanel__slider" title="How quickly each note is pulled in: Hard snaps at once, Natural keeps slides and vibrato">
        <span>Speed</span>
        <span className="apanel__end">Hard</span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          disabled={off}
          aria-label="Tune speed"
          aria-valuetext={`${Math.round(tune.speed * 100)}% toward natural`}
          value={Math.round(tune.speed * 100)}
          onChange={(e) => set({ speed: Number(e.target.value) / 100 }, `tspeed-${clip.id}`)}
        />
        <span className="apanel__end">Natural</span>
      </label>
      <label className="apanel__num apanel__slider" title="How far each note is pulled to the scale">
        <span>Amount</span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          disabled={off}
          aria-label="Tune amount"
          value={Math.round(tune.amount * 100)}
          onChange={(e) => set({ amount: Number(e.target.value) / 100 }, `tamount-${clip.id}`)}
        />
        <span className="apanel__val">{Math.round(tune.amount * 100)}%</span>
      </label>
    </div>
  );
}
