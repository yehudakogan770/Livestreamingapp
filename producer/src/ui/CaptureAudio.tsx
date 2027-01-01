// Capture audio: the last 30, 60 or 120 seconds of what was heard are always
// kept (play/retro.ts), so a take nobody recorded can still be kept. Its
// button (beside Capture MIDI) and window: the played part, trimmed and,
// when the transport was playing, lined up with the bars, goes onto a new
// audio track or into a WAV file. Nothing leaves the device.

import { useEffect, useMemo, useRef, useState } from 'react';
import { getState, toast, useApp } from '../store/state';
import { retro, RETRO_SECONDS, type RetroSeconds, type RetroSound } from '../play/retro';
import { transport } from '../play/transport';
import { cutChannels, cutToBars, playedRange } from '../app/retroAudio';
import { addResampledTrack } from '../app/resample';
import { audioTracksOf, MAX_AUDIO_TRACKS } from '../app/audioTracks';
import { songBars, songOf } from '../app/song';
import { encodeWav } from '../formats/wav';
import { download } from '../app/files';
import { formatKeys } from '../app/commands';
import { Dialog } from './Dialog';
import { openDialog } from './dialogs';
import { context, useCanvasSize } from './canvas';
import './perform.css';

export const CaptureAudioIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M1.5 8h1.5M4.5 5v6M7 3v10M9.5 5.5v5M12 7v2M14.5 8h0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

/** The Capture audio button. `label`: shows the words too (Play live). */
export function CaptureAudioButton({ label = false }: { label?: boolean }) {
  const keys = formatKeys('Alt+Shift+C');
  return (
    <button
      className={label ? 'btn' : 'btn btn--icon'}
      aria-label="Capture audio"
      title={`Capture audio: keep what you just heard, the last ${retro.seconds} seconds (${keys})`}
      onClick={openCaptureAudio}
    >
      <CaptureAudioIcon />
      {label && 'Capture audio'}
    </button>
  );
}

/** Capture audio from a button, a shortcut or the search. */
export function openCaptureAudio() {
  if (!getState().style) return;
  openDialog({ kind: 'capture-audio' });
}

const fmtSec = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${s.toFixed(1)} s`);

export function CaptureAudioDialog({ onClose }: { onClose: () => void }) {
  const { style } = useApp();
  const [sound, setSound] = useState<RetroSound | null | 'waiting'>('waiting');
  const [seconds, setSeconds] = useState<RetroSeconds>(retro.seconds);
  const [align, setAlign] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    void retro.snapshot().then((s) => on && setSound(s));
    return () => {
      on = false;
    };
  }, []);
  const grid = useMemo(() => transport.barGrid(), []);
  const kept = sound && sound !== 'waiting' ? sound : null;
  const range = useMemo(() => (kept ? playedRange(kept.left, kept.right, kept.rate) : null), [kept]);
  const cut = useMemo(() => {
    if (!kept || !range) return null;
    const c = cutToBars(range, { frames: kept.left.length, rate: kept.rate, end: kept.end, contiguous: kept.contiguous }, align ? grid : null);
    return c;
  }, [kept, range, grid, align]);
  const canAlign = useMemo(() => {
    if (!kept || !range) return false;
    return cutToBars(range, { frames: kept.left.length, rate: kept.rate, end: kept.end, contiguous: kept.contiguous }, grid).bar !== null;
  }, [kept, range, grid]);
  const total = style ? songBars(songOf(style)) : 0;
  const [bar, setBar] = useState<number | null>(null);
  // Where the clip goes: the song bar it was played at (song mode), else the start of the song.
  const at = bar ?? (cut?.song && cut.bar !== null ? cut.bar : 0);
  if (!style) return null;
  const full = audioTracksOf(style).length >= MAX_AUDIO_TRACKS;

  const channels = () => (kept && cut ? cutChannels(kept.left, kept.right, cut.from, cut.to) : null);
  const add = async () => {
    const ch = channels();
    if (!ch || !kept) return;
    setBusy(true);
    try {
      await addResampledTrack(style, { channels: ch, rate: kept.rate, name: 'Captured audio', gain: 0 }, at, null);
      toast(`Captured audio put on a new audio track at bar ${at + 1}. Undo takes it back.`);
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The captured audio could not be added.');
      setBusy(false);
    }
  };
  const save = () => {
    const ch = channels();
    if (!ch || !kept) return;
    download(encodeWav(ch, kept.rate, 24), `${style.name || 'Lumora'} captured audio.wav`, 'audio/wav');
  };
  const length = kept && cut ? (cut.to - cut.from) / kept.rate : 0;

  return (
    <Dialog label="Capture audio" onClose={onClose} className="dialog capture">
      <h2>Capture audio</h2>
      {sound === 'waiting' ? (
        <p>Getting what was heard…</p>
      ) : !kept || !range || !cut ? (
        <p>
          {retro.available
            ? 'Nothing heard yet. Play the style, the keys or the pads, then capture it here: the last ' +
              seconds +
              ' seconds of what you hear are always kept.'
            : 'This browser can’t keep what it plays. Use Chrome, Edge or Safari, or the desktop app.'}
        </p>
      ) : (
        <>
          <p>
            {fmtSec(length)}
            {cut.bar !== null ? `, ${cut.bars} ${cut.bars === 1 ? 'bar' : 'bars'} lined up with the bars` : ', from the first sound to the last'}. Kept on this
            device only.
          </p>
          <Wave left={kept.left} from={cut.from} to={cut.to} />
          <div className="capture__grid">
            <label className="field">
              <span>New audio track at bar</span>
              <input
                className="input"
                type="number"
                min={1}
                max={Math.max(1, total + 1)}
                value={at + 1}
                onChange={(e) => setBar(Math.max(0, Math.round(Number(e.target.value) || 1) - 1))}
              />
            </label>
            <label className="field">
              <span>Keep the last</span>
              <select
                className="input"
                value={seconds}
                onChange={(e) => {
                  const s = Number(e.target.value) as RetroSeconds;
                  retro.setSeconds(s);
                  setSeconds(s);
                }}
                title="From now on (what is kept now stays until the next capture)"
              >
                {RETRO_SECONDS.map((s) => (
                  <option key={s} value={s}>
                    {s} seconds
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="capture__opts">
            <label
              className="bar__group"
              title={canAlign ? 'Start and end on bar lines, so it drops onto the grid in time' : 'Played while stopped: there are no bars to line up with'}
            >
              <input type="checkbox" checked={align && canAlign} disabled={!canAlign} onChange={(e) => setAlign(e.target.checked)} />
              Line up with the bars
            </label>
          </div>
        </>
      )}
      <div className="dialog__foot">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn" disabled={!cut || busy} onClick={save}>
          Save WAV
        </button>
        <button
          className="btn btn--primary"
          disabled={!cut || busy || full}
          title={full ? `A song has up to ${MAX_AUDIO_TRACKS} audio tracks.` : undefined}
          onClick={() => void add()}
        >
          Add to a new audio track
        </button>
      </div>
    </Dialog>
  );
}

/** The sound to keep, small (the left channel's peaks). */
function Wave({ left, from, to }: { left: Float32Array; from: number; to: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { w, h } = useCanvasSize(ref);
  useEffect(() => {
    const g = context(ref.current, w, h);
    if (!g) return;
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#1d1d21';
    g.fillRect(0, 0, w, h);
    const n = Math.max(1, to - from);
    g.fillStyle = '#9a9aa6';
    const mid = h / 2;
    for (let x = 0; x < w; x++) {
      const a = from + Math.floor((x / w) * n);
      const b = from + Math.floor(((x + 1) / w) * n);
      let peak = 0;
      for (let i = Math.max(0, a); i < Math.min(left.length, b); i++) peak = Math.max(peak, Math.abs(left[i]!));
      const y = Math.max(1, Math.min(1, peak) * (mid - 4));
      g.fillRect(x, mid - y, 1, 2 * y);
    }
  }, [w, h, left, from, to]);
  return (
    <div className="capture__preview">
      <canvas ref={ref} aria-label="The sound to capture" />
    </div>
  );
}
