// The chosen audio clip's warping and transpose, in the panel under the
// song: Warp on (the clip's tempo and beats read, then it follows the
// song's tempo), its tempo to type or read again, ×2 and ÷2, how it is
// stretched (Beats, Tones, Complex), the warp markers, and transpose in
// semitones and cents. The stretched audio is made on a thread of its own;
// its progress shows here and on the clip.

import { useEffect, useState } from 'react';
import type { AudioClip, ClipWarp, Style, WarpMode } from '../model';
import { clipRender, rewarp, warpOff, warpOn, type SongTime } from '../app/audioTracks';
import {
  MAX_CLIP_BPM,
  MAX_PITCH,
  MIN_CLIP_BPM,
  WARP_MODES,
  WARP_MODE_HINTS,
  WARP_MODE_NAMES,
  clampPitch,
  isWarped,
  scaleWarp,
  setWarpTempo,
  splitPitch,
  steadyWarp,
  warpFromReading,
} from '../app/warp';
import { useRequest } from '../app/requests';
import { loadAudio } from '../play/audioBuffers';
import { renderState, useRenderVersion } from '../play/warpBuffers';
import { readTempoInWorker } from '../audio/stretch/jobs';
import { loopTempo } from '../audio/stretch/tempo';
import { toast } from '../store/state';

let chosen: string | null = null;

/** The audio clip chosen in Song (for the command search), or null. */
export function chosenAudioClip(): string | null {
  return chosen;
}

type SetClip = (fn: (c: AudioClip) => AudioClip | AudioClip[] | null, merge?: string) => unknown;

/** The clip's audio as one channel, for reading its tempo. */
async function monoOf(clip: AudioClip): Promise<{ mono: Float32Array; rate: number; seconds: number } | null> {
  const a = await loadAudio(clip.audio);
  if (!a) return null;
  const b = a.buffer;
  const mono = new Float32Array(b.length);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < d.length; i++) mono[i]! += d[i]! / b.numberOfChannels;
  }
  return { mono, rate: b.sampleRate, seconds: b.duration };
}

export function WarpControls({ style, time, clip, setClip }: { style: Style; time: SongTime; clip: AudioClip; setClip: SetClip }) {
  useRenderVersion();
  const [reading, setReading] = useState(false);
  const warped = isWarped(clip);
  const bpm = clip.warp?.bpm;
  const [tempoText, setTempoText] = useState(bpm ? String(bpm) : '');
  useEffect(() => setTempoText(bpm ? String(bpm) : ''), [bpm, clip.id]);
  const { st, ct } = splitPitch(clip.pitch ?? 0);
  const render = clipRender(time, clip);
  const making = render ? renderState(render.key) : undefined;
  // Only Tune makes the clip's audio (not warped or transposed).
  const tuneOnly = (!!render?.tune || !!render?.edit) && !warped && !clip.pitch;

  useEffect(() => {
    chosen = clip.id;
    return () => {
      if (chosen === clip.id) chosen = null;
    };
  }, [clip.id]);

  /** Read the clip's tempo and beats, then warp it to the song. */
  const read = async () => {
    if (reading) return;
    setReading(true);
    try {
      const m = await monoOf(clip);
      if (!m) {
        toast('This clip’s audio isn’t on this device.');
        return;
      }
      const found = await readTempoInWorker(m.mono, m.rate);
      let warp: ClipWarp;
      if (found) warp = warpFromReading(found);
      else {
        warp = steadyWarp(loopTempo(m.seconds, style.tempo) ?? style.tempo, 0);
        toast('No clear beat in this clip, so it was given the song’s tempo. Type its own tempo if it differs.');
      }
      setClip((c) => warpOn(time, c, warp));
    } catch {
      toast('The clip’s tempo could not be read.');
    } finally {
      setReading(false);
    }
  };

  const toggle = () => {
    if (warped) setClip(warpOff);
    else if (clip.warp) setClip((c) => warpOn(time, c, c.warp!));
    else void read();
  };

  const typeTempo = (text: string) => {
    const v = Number(text);
    if (!(v >= MIN_CLIP_BPM && v <= MAX_CLIP_BPM)) {
      setTempoText(bpm ? String(bpm) : '');
      return;
    }
    if (v === bpm) return;
    if (clip.warp) setClip((c) => (isWarped(c) ? rewarp(time, c, (w) => setWarpTempo(w, v)) : { ...c, warp: setWarpTempo(c.warp!, v) }));
    else setClip((c) => warpOn(time, c, steadyWarp(v, 0)));
  };

  const setPitch = (p: number, merge?: string) => setClip((c) => ({ ...c, pitch: clampPitch(p) || undefined }), merge);

  useRequest('audio:warp', toggle);
  useRequest('audio:tempo', () => void read());
  useRequest('audio:up', () => setPitch((clip.pitch ?? 0) + 1));
  useRequest('audio:down', () => setPitch((clip.pitch ?? 0) - 1));

  const markers = clip.warp?.markers.length ?? 0;
  return (
    <div className="song__group apanel__warp">
      <button
        className="btn apanel__warpon"
        aria-pressed={warped}
        disabled={reading}
        title={warped ? 'Play the clip at its own speed again' : 'Read the clip’s tempo and beats, then let it follow the song’s tempo'}
        onClick={toggle}
      >
        {reading ? 'Reading tempo…' : 'Warp'}
      </button>
      <label className="apanel__num" title="The clip’s own tempo (found, or type it)">
        <span>Tempo</span>
        <input
          className="input input--num"
          type="number"
          inputMode="decimal"
          min={MIN_CLIP_BPM}
          max={MAX_CLIP_BPM}
          step={0.01}
          aria-label="Clip tempo"
          placeholder="BPM"
          value={tempoText}
          onChange={(e) => setTempoText(e.target.value)}
          onBlur={(e) => typeTempo(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && typeTempo((e.target as HTMLInputElement).value)}
        />
        <span>BPM</span>
      </label>
      <div className="apanel__pair" role="group" aria-label="Clip tempo by an octave">
        <button
          className="btn"
          disabled={!clip.warp}
          title="Half the tempo (it was read twice as fast)"
          onClick={() => setClip((c) => (isWarped(c) ? rewarp(time, c, (w) => scaleWarp(w, 0.5)) : c.warp ? { ...c, warp: scaleWarp(c.warp, 0.5) } : c))}
        >
          ÷2
        </button>
        <button
          className="btn"
          disabled={!clip.warp}
          title="Double the tempo (it was read half as fast)"
          onClick={() => setClip((c) => (isWarped(c) ? rewarp(time, c, (w) => scaleWarp(w, 2)) : c.warp ? { ...c, warp: scaleWarp(c.warp, 2) } : c))}
        >
          ×2
        </button>
      </div>
      <button className="btn" disabled={reading} title="Read the clip’s tempo and beats again (its markers are made anew)" onClick={() => void read()}>
        Read tempo
      </button>
      <label className="apanel__num" title={WARP_MODE_HINTS[clip.stretch ?? 'complex']}>
        <span>Mode</span>
        <select
          className="input"
          aria-label="Stretch mode"
          value={clip.stretch ?? 'complex'}
          onChange={(e) => setClip((c) => ({ ...c, stretch: e.target.value as WarpMode }))}
        >
          {WARP_MODES.map((m) => (
            <option key={m} value={m} title={WARP_MODE_HINTS[m]}>
              {WARP_MODE_NAMES[m]}
            </option>
          ))}
        </select>
      </label>
      <label className="apanel__num" title="Transpose in semitones (the length stays)">
        <span>Transpose</span>
        <input
          className="input input--num"
          type="number"
          min={-MAX_PITCH}
          max={MAX_PITCH}
          step={1}
          aria-label="Transpose semitones"
          value={st}
          onChange={(e) => setPitch((Number(e.target.value) || 0) + ct / 100, `cpitch-${clip.id}`)}
        />
        <span>st</span>
        <input
          className="input input--num apanel__cents"
          type="number"
          min={-99}
          max={99}
          step={1}
          aria-label="Transpose cents"
          value={ct}
          onChange={(e) => setPitch(st + Math.max(-99, Math.min(99, Number(e.target.value) || 0)) / 100, `cpitch-${clip.id}`)}
        />
        <span>ct</span>
      </label>
      {warped && (
        <>
          <span className="apanel__info">
            {markers} {markers === 1 ? 'marker' : 'markers'}
          </span>
          <button
            className="btn"
            disabled={markers < 2}
            title="Keep only the first marker: a steady grid at the clip’s tempo"
            onClick={() => setClip((c) => rewarp(time, c, (w) => setWarpTempo(w, w.bpm)))}
          >
            Clear markers
          </button>
        </>
      )}
      <span className="hint apanel__warphint">
        {making?.state === 'rendering'
          ? `${tuneOnly ? 'Tuning' : 'Warping'} ${Math.round(making.progress * 100)}%`
          : making?.state === 'error'
            ? tuneOnly
              ? 'The clip could not be tuned.'
              : 'The clip could not be warped.'
            : warped
              ? 'Drag the marks on the clip to fix its timing. Double-click the clip to add one, a mark to take it away.'
              : ''}
      </span>
    </div>
  );
}
