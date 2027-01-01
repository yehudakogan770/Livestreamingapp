// Song mode's audio tracks: recorded vocals, guitar or any sound file, as
// clips on rows under the parts. Drag a clip to move it (to another row
// too), its edges to trim it, the small squares at its top corners for its
// fades; everything snaps to the bar or the beat. A warped clip shows its
// warp markers along its top: drag one to fix the timing, double-click the
// clip to add one, a marker to take it away. The panel under the song has
// the track's volume, pan, mute and solo, the clip's gain, fades, takes,
// warping and transpose (WarpControls.tsx), and recording.

import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { AudioClip, AudioTrack, SongPart, Style } from '../model';
import {
  MAX_AUDIO_TRACKS,
  MAX_GAIN,
  MIN_GAIN,
  audioTracksOf,
  barsToSeconds,
  chooseTake,
  audioToSong,
  clipEnd,
  clipRender,
  clipStart,
  clipZero,
  dbGain,
  fullLength,
  rewarp,
  songBeatAt,
  songToAudio,
  fadeLevelAt,
  findClip,
  keepTake,
  makeAudioTrack,
  makeClip,
  moveClip,
  placeTake,
  secondsToBars,
  setFades,
  setGain,
  snapSeconds,
  splitClip,
  takesOf,
  trimEnd,
  trimStart,
  updateClip,
  updateTrack,
  type Snap,
  type SongTime,
} from '../app/audioTracks';
import { change, toast } from '../store/state';
import { AUDIO_ACCEPT, audioStore, audioType, newAudioId } from '../store/audioStore';
import { PEAKS_PER_SECOND, audioState, decodeAudio, keepLoaded, loadAudio, loadedAudio, useAudioVersion } from '../play/audioBuffers';
import { MicInput, alignTake, audioInputs, recordSettings, saveRecordSettings, type RecordSettings } from '../play/recorder';
import { transport, type SongTiming } from '../play/transport';
import { TuneControls } from './TuneControls';
import { keepRenders, loadRendered, renderState, useRenderVersion } from '../play/warpBuffers';
import { addWarpMarker, isWarped, moveWarpMarker, pitchLabel, removeWarpMarker } from '../app/warp';
import { WarpControls } from './WarpControls';
import { encodeWav } from '../formats/wav';
import * as I from './icons';
import { openDialog } from './dialogs';
import { MODES } from './ToNotes';
import type { NotesMode } from '../brain/notes/read';
import './audioTracks.css';

/** Height of an audio track's row on the timeline. */
const LANE_H = 64;
/** The clips' color: a quiet slate, apart from the parts' colors. */
const CLIP_COLOR = '#7c95a8';
/** Largest file opened (bytes): about an hour of WAV. */
const MAX_FILE = 700 * 1024 * 1024;

/** What is chosen on the audio tracks: a track, and maybe one of its clips. */
export type AudioSel = { track: string; clip: string | null } | null;

/** Change the audio tracks (one undo step; `merge` joins quick repeats, like dragging a fader). */
export function editAudio(fn: (tracks: AudioTrack[]) => AudioTrack[], merge?: string) {
  change((s) => ({ ...s, audioTracks: fn(audioTracksOf(s)) }), merge);
}

/** Add an empty audio track; returns its id (null when there are as many as there may be). */
export function addAudioTrack(style: Style): string | null {
  const tracks = audioTracksOf(style);
  if (tracks.length >= MAX_AUDIO_TRACKS) {
    toast(`A song has up to ${MAX_AUDIO_TRACKS} audio tracks.`);
    return null;
  }
  const t = makeAudioTrack(tracks);
  editAudio((ts) => [...ts, t]);
  return t.id;
}

/**
 * Sound files opened or dropped: each kept on this device and put on the
 * song at song second `sec` (one file: on track `trackId`, or a new track;
 * several: a new track each). Returns the last clip's selection.
 */
export async function importAudioFiles(style: Style, time: SongTime, files: readonly File[], trackId: string | null, sec: number): Promise<AudioSel> {
  let sel: AudioSel = null;
  const tracks = audioTracksOf(style);
  const added: AudioTrack[] = [];
  const placed: { track: string; clip: AudioClip }[] = [];
  for (const file of files) {
    if (file.size > MAX_FILE) {
      toast(`“${file.name}” is too large to open here.`);
      continue;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let buffer: AudioBuffer;
    try {
      buffer = await decodeAudio(bytes);
    } catch {
      toast(`“${file.name}” could not be read as audio (WAV, MP3, OGG and FLAC files open).`);
      continue;
    }
    const id = newAudioId();
    try {
      await audioStore().put({ id, name: file.name.slice(0, 120), type: audioType(file.name, file.type), bytes, created: Date.now() });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The audio could not be kept on this device.');
      continue;
    }
    keepLoaded(id, buffer);
    const name = file.name.replace(/\.[^.]+$/, '');
    let target = files.length === 1 && trackId ? trackId : null;
    if (!target) {
      if (tracks.length + added.length >= MAX_AUDIO_TRACKS) {
        toast(`A song has up to ${MAX_AUDIO_TRACKS} audio tracks.`);
        break;
      }
      const t = makeAudioTrack([...tracks, ...added], name);
      added.push(t);
      target = t.id;
    }
    const clip = makeClip(time, id, name, buffer.duration, sec);
    placed.push({ track: target, clip });
    sel = { track: target, clip: clip.id };
  }
  if (placed.length) {
    editAudio((ts) => {
      let out = [...ts, ...added];
      for (const p of placed) out = updateTrack(out, p.track, (t) => ({ ...t, clips: [...t.clips, p.clip] }));
      return out;
    });
  }
  return sel;
}

function hasFiles(e: DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

// ---- The rows on the timeline ------------------------------------------------------------

type DragMode = 'move' | 'start' | 'end' | 'fadeIn' | 'fadeOut' | 'marker';

interface Drag {
  mode: DragMode;
  clip: AudioClip;
  from: string;
  /** The clip as it is being dragged, and the row it is over. */
  preview: AudioClip;
  track: string;
  x0: number;
  /** Song seconds under the pointer when it went down. */
  sec0: number;
  moved: boolean;
  /** The warp marker dragged. */
  marker?: number;
}

export function AudioLanes({
  style,
  song,
  time,
  barW,
  width,
  sel,
  snap,
  cursor,
  onSelect,
  onCursor,
  onSnap,
}: {
  style: Style;
  song: readonly SongPart[];
  time: SongTime;
  barW: number;
  width: number;
  sel: AudioSel;
  snap: Snap;
  cursor: number | null;
  onSelect: (s: AudioSel) => void;
  onCursor: (sec: number) => void;
  onSnap: (s: Snap) => void;
}) {
  useAudioVersion();
  useRenderVersion();
  const tracks = audioTracksOf(style);
  const box = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dropRow, setDropRow] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; clip: string } | null>(null);
  const x = (sec: number) => secondsToBars(time, sec) * barW;
  const secAt = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    return Math.max(0, barsToSeconds(time, Math.max(0, (clientX - (r?.left ?? 0)) / barW)));
  };
  const rowAt = (clientY: number) => {
    const r = box.current?.getBoundingClientRect();
    return Math.floor((clientY - (r?.top ?? 0)) / LANE_H);
  };

  // Load every clip's audio (for the waveforms, and so Play starts at once).
  useEffect(() => {
    for (const t of tracks) for (const c of t.clips) if (!loadedAudio(c.audio) && !audioState(c.audio)) void loadAudio(c.audio);
  }, [tracks]);
  // Warped and transposed clips: their stretched audio made ahead (any made for an earlier edit and not done is stopped).
  useEffect(() => {
    const keys: string[] = [];
    for (const t of tracks)
      for (const c of t.clips) {
        const r = clipRender(time, c);
        if (!r) continue;
        keys.push(r.key);
        void loadRendered(r);
      }
    keepRenders(keys);
  }, [tracks, time]);

  const down = (e: ReactPointerEvent, track: AudioTrack, clip: AudioClip, mode: DragMode, marker?: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    setDrag({ mode, clip, from: track.id, preview: clip, track: track.id, x0: e.clientX, sec0: secAt(e.clientX), moved: false, marker });
    onSelect({ track: track.id, clip: clip.id });
  };
  /** A warp marker added where the clip was double-clicked, or the one double-clicked taken away. */
  const markerEdit = (track: AudioTrack, clip: AudioClip, clientX: number, remove?: number) => {
    if (!isWarped(clip)) return;
    const next =
      remove !== undefined
        ? rewarp(time, clip, (w) => removeWarpMarker(w, remove))
        : rewarp(time, clip, (w) => addWarpMarker(w, songToAudio(time, clip, secAt(clientX))) ?? w);
    if (next !== clip) editAudio((ts) => updateClip(ts, clip.id, () => next));
    onSelect({ track: track.id, clip: clip.id });
  };
  // While dragging, the pointer is followed anywhere on the page (a clip can move to another row and remount).
  const dragging = drag !== null;
  const handlers = useRef({ move: (_e: PointerEvent) => undefined as void, up: () => undefined as void });
  useEffect(() => {
    if (!dragging) return;
    const mv = (e: PointerEvent) => handlers.current.move(e);
    const u = () => handlers.current.up();
    const cancel = () => setDrag(null);
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', u);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', u);
      window.removeEventListener('pointercancel', cancel);
    };
  }, [dragging]);
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const moved = drag.moved || Math.abs(e.clientX - drag.x0) > 3;
    if (!moved) return;
    const sec = secAt(e.clientX);
    const c = drag.clip;
    const start = clipStart(time, c);
    const end = clipEnd(time, c);
    const duration = loadedAudio(c.audio)?.buffer.duration ?? c.in + c.length;
    let preview = c;
    let track = drag.track;
    if (drag.mode === 'marker') {
      if (!isWarped(c) || drag.marker === undefined) return;
      const m = c.warp.markers[drag.marker];
      if (!m) return;
      // The song beat it is dragged to (on the 16ths when snapping), as a beat of the clip.
      let beat = songBeatAt(time, audioToSong(time, c, m.at) + (sec - drag.sec0));
      if (snap !== 'off') beat = Math.round(beat * 4) / 4;
      const i = drag.marker;
      preview = rewarp(time, c, (w) => moveWarpMarker(w, i, beat - clipZero(time, c)));
    } else if (drag.mode === 'move') {
      preview = moveClip(time, c, start + (sec - drag.sec0), snap);
      const row = rowAt(e.clientY);
      if (row >= 0 && row < tracks.length) track = tracks[row]!.id;
    } else if (drag.mode === 'start') preview = trimStart(time, c, start + (sec - drag.sec0), snap);
    else if (drag.mode === 'end') preview = trimEnd(time, c, end + (sec - drag.sec0), duration, snap);
    else if (drag.mode === 'fadeIn') preview = setFades(c, sec - start, c.fadeOut);
    else preview = setFades(c, c.fadeIn, end - sec);
    setDrag({ ...drag, preview, track, moved: true });
  };
  const up = () => {
    if (!drag) return;
    setDrag(null);
    if (!drag.moved) return;
    const { preview, track, from } = drag;
    editAudio((ts) => {
      if (track === from) return updateClip(ts, preview.id, () => preview);
      // To another row: off this one, onto that one.
      return updateTrack(
        updateTrack(ts, from, (t) => ({ ...t, clips: t.clips.filter((c) => c.id !== preview.id) })),
        track,
        (t) => ({ ...t, clips: [...t.clips, preview] }),
      );
    });
    if (track !== from) onSelect({ track, clip: preview.id });
  };
  handlers.current = { move, up };

  const drop = async (e: DragEvent, row: number | null) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setDropRow(null);
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    const sec = snapSeconds(time, secAt(e.clientX), snap);
    const target = row !== null && row < tracks.length ? tracks[row]!.id : null;
    const s = await importAudioFiles(style, time, files, target, sec);
    if (s) onSelect(s);
  };

  return (
    <div className="alanes" style={{ width }}>
      <div
        ref={box}
        className="alanes__rows"
        data-dragging={dragging}
        onDragOver={(e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setDropRow(rowAt(e.clientY));
        }}
        onDragLeave={() => setDropRow(null)}
        onDrop={(e) => void drop(e, rowAt(e.clientY))}
      >
        {tracks.map((t, i) => {
          const clips = t.clips.filter((c) => !(drag?.moved && c.id === drag.preview.id));
          if (drag?.moved && drag.track === t.id) clips.push(drag.preview);
          return (
            <div
              key={t.id}
              className="alane"
              style={{ height: LANE_H }}
              data-selected={sel?.track === t.id}
              data-muted={t.mute}
              data-drop={dropRow === i}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                onSelect({ track: t.id, clip: null });
                onCursor(snapSeconds(time, secAt(e.clientX), snap));
              }}
            >
              <span className="alane__name">
                {t.name}
                {t.mute ? ' · muted' : t.solo ? ' · solo' : ''}
              </span>
              {clips.map((c) => (
                <Clip
                  key={c.id}
                  clip={c}
                  track={t}
                  time={time}
                  x={x}
                  barW={barW}
                  selected={sel?.clip === c.id}
                  onDown={down}
                  onMarker={markerEdit}
                  onMenu={(e) => {
                    e.preventDefault();
                    onSelect({ track: t.id, clip: c.id });
                    setMenu({ x: e.clientX, y: e.clientY, clip: c.id });
                  }}
                />
              ))}
            </div>
          );
        })}
        {cursor !== null && tracks.length > 0 && <div className="alanes__cursor" style={{ transform: `translateX(${x(cursor)}px)` }} aria-hidden="true" />}
      </div>
      <div
        className="alanes__add"
        data-drop={dropRow !== null && dropRow >= tracks.length}
        onDragOver={(e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDropRow(tracks.length);
        }}
        onDragLeave={() => setDropRow(null)}
        onDrop={(e) => void drop(e, null)}
      >
        <div className="alanes__addin">
          <button
            className="btn"
            disabled={tracks.length >= MAX_AUDIO_TRACKS}
            onClick={() => {
              const id = addAudioTrack(style);
              if (id) onSelect({ track: id, clip: null });
            }}
          >
            <I.Plus /> Audio track
          </button>
          <button className="btn" onClick={() => fileInput.current?.click()} title="Open a sound file (WAV, MP3, OGG, FLAC) onto the song">
            Open sound file
          </button>
          <button
            className="btn"
            onClick={() => openDialog({ kind: 'stems', from: 'tracks' })}
            title="Split a song into drums, bass and everything else, each on its own track"
          >
            Split stems…
          </button>
          <div className="alanes__snap" role="group" aria-label="Snap clips to">
            <span>Snap</span>
            {(['bar', 'beat', 'off'] as const).map((s) => (
              <button key={s} className="btn" aria-pressed={snap === s} onClick={() => onSnap(s)}>
                {s === 'bar' ? 'Bar' : s === 'beat' ? 'Beat' : 'Off'}
              </button>
            ))}
          </div>
          <span className="alanes__hint">or drop sound files here</span>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept={AUDIO_ACCEPT}
          multiple
          hidden
          onChange={async (e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (!files.length) return;
            const target = sel?.track && files.length === 1 ? sel.track : null;
            const s = await importAudioFiles(style, time, files, target, cursor ?? barsToSeconds(time, 0));
            if (s) onSelect(s);
          }}
        />
      </div>
      <SongEndMark time={time} x={x} />
      {menu && <ClipMenu at={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** A clip's right-click menu: convert it to notes (ToNotes.tsx), or replace its drums (ReplaceDrums.tsx). */
function ClipMenu({ at, onClose }: { at: { x: number; y: number; clip: string }; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    ref.current?.querySelector('button')?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc);
    };
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const W = 280;
  const H = 220;
  const left = Math.max(8, Math.min(at.x, window.innerWidth - W - 8));
  const top = Math.max(8, Math.min(at.y, window.innerHeight - H - 8));
  const go = (mode: NotesMode) => {
    onClose();
    openDialog({ kind: 'to-notes', clip: at.clip, mode });
  };
  return (
    <div ref={ref} className="menu aclip__menu" role="menu" style={{ position: 'fixed', left, top, width: W }}>
      {MODES.map((m) => (
        <button key={m.id} role="menuitem" onClick={() => go(m.id)}>
          Convert {m.id} to notes…
          <span>{m.hint}</span>
        </button>
      ))}
      <button
        role="menuitem"
        onClick={() => {
          onClose();
          openDialog({ kind: 'replace-drums', clip: at.clip });
        }}
      >
        Replace drums…
        <span>Play a kit’s sounds on the clip’s hits, or layer them under it.</span>
      </button>
    </div>
  );
}

/** A faint line where the song's last bar ends, when clips go on past it. */
function SongEndMark({ time, x }: { time: SongTime; x: (sec: number) => number }) {
  return <div className="alanes__end" style={{ transform: `translateX(${x(barsToSeconds(time, time.ticks / time.bar))}px)` }} aria-hidden="true" />;
}

function Clip({
  clip,
  track,
  time,
  x,
  barW,
  selected,
  onDown,
  onMarker,
  onMenu,
}: {
  clip: AudioClip;
  track: AudioTrack;
  time: SongTime;
  x: (sec: number) => number;
  barW: number;
  selected: boolean;
  onDown: (e: ReactPointerEvent, track: AudioTrack, clip: AudioClip, mode: DragMode, marker?: number) => void;
  onMarker: (track: AudioTrack, clip: AudioClip, clientX: number, remove?: number) => void;
  onMenu: (e: ReactMouseEvent) => void;
}) {
  const start = clipStart(time, clip);
  const end = clipEnd(time, clip);
  const left = x(start);
  const w = Math.max(4, x(end) - left);
  const warped = isWarped(clip);
  const render = clipRender(time, clip);
  const making = render ? renderState(render.key) : undefined;
  const tuneOnly = (!!render?.tune || !!render?.edit) && !warped && !clip.pitch;
  const tags = [
    warped ? `${clip.warp!.bpm} BPM` : '',
    clip.pitch ? pitchLabel(clip.pitch) : '',
    render?.edit ? 'pitch edited' : '',
    render?.tune ? 'tuned' : '',
    making?.state === 'rendering'
      ? `${tuneOnly ? 'tuning' : 'warping'} ${Math.round(making.progress * 100)}%`
      : making?.state === 'error'
        ? tuneOnly
          ? 'could not tune'
          : 'could not warp'
        : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const state = audioState(clip.audio);
  const missing = state === 'missing' || state === 'error';
  const fadeInW = clip.fadeIn > 0 ? x(start + clip.fadeIn) - left : 0;
  const fadeOutW = clip.fadeOut > 0 ? left + w - x(end - clip.fadeOut) : 0;
  const takes = takesOf(clip).length;
  return (
    <div
      className="aclip"
      role="button"
      aria-pressed={selected}
      aria-label={`${clip.name}: ${formatSec(end - start)}`}
      title={`${clip.name} (${formatSec(end - start)}${takes > 1 ? `, take ${takesOf(clip).indexOf(clip.audio) + 1} of ${takes}` : ''}${tags ? `, ${tags}` : ''})${warped && selected ? '. Double-click to add a warp marker.' : ''}`}
      data-muted={clip.mute}
      data-missing={missing}
      data-warped={warped}
      style={{ transform: `translateX(${left}px)`, width: w }}
      onPointerDown={(e) => onDown(e, track, clip, 'move')}
      onDoubleClick={(e) => warped && selected && onMarker(track, clip, e.clientX)}
      onContextMenu={onMenu}
    >
      <Wave clip={clip} time={time} x={x} barW={barW} width={w} />
      <span className="aclip__name">
        {missing ? `${clip.name}: not on this device` : clip.name}
        {takes > 1 && <small> · take {takesOf(clip).indexOf(clip.audio) + 1}</small>}
        {tags && <small> · {tags}</small>}
      </span>
      {warped &&
        selected &&
        clip.warp!.markers.map((m, i) => {
          const mx = x(audioToSong(time, clip, m.at)) - left;
          if (mx < -6 || mx > w + 6) return null;
          return (
            <span
              key={i}
              className="aclip__wm"
              style={{ left: mx }}
              title={`Warp marker on beat ${formatBeat(m.beat)}: drag to fix the timing, double-click to take it away`}
              onPointerDown={(e) => onDown(e, track, clip, 'marker', i)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onMarker(track, clip, e.clientX, i);
              }}
            />
          );
        })}
      {fadeInW > 1 && <span className="aclip__fade aclip__fade--in" style={{ width: fadeInW }} />}
      {fadeOutW > 1 && <span className="aclip__fade aclip__fade--out" style={{ width: fadeOutW }} />}
      <span className="aclip__edge aclip__edge--l" onPointerDown={(e) => onDown(e, track, clip, 'start')} title="Trim the start" />
      <span className="aclip__edge aclip__edge--r" onPointerDown={(e) => onDown(e, track, clip, 'end')} title="Trim the end" />
      {selected && w > 30 && (
        <>
          <span className="aclip__fh" style={{ left: Math.max(0, fadeInW - 5) }} onPointerDown={(e) => onDown(e, track, clip, 'fadeIn')} title="Fade in" />
          <span
            className="aclip__fh"
            style={{ left: Math.min(w - 10, w - fadeOutW - 5) }}
            onPointerDown={(e) => onDown(e, track, clip, 'fadeOut')}
            title="Fade out"
          />
        </>
      )}
    </div>
  );
}

/** Widest a waveform is drawn (wider clips stretch it). */
const MAX_WAVE = 8000;

function Wave({ clip, time, x, barW, width }: { clip: AudioClip; time: SongTime; x: (sec: number) => number; barW: number; width: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const audio = loadedAudio(clip.audio);
  const h = LANE_H - 2;
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.min(MAX_WAVE, Math.round(width)));
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!audio) return;
    const peaks = audio.peaks;
    const start = clipStart(time, clip);
    const end = clipEnd(time, clip) - start;
    const left = x(start);
    const scale = width / w;
    const gain = Math.min(2, dbGain(clip.gain));
    const mid = h / 2 + 6;
    const half = h / 2 - 9;
    g.fillStyle = CLIP_COLOR;
    for (let i = 0; i < w; i++) {
      // The seconds of the clip this column covers (a bar's width is the same at every tempo, its seconds are not).
      const s0 = barsToSeconds(time, (left + i * scale) / barW) - start;
      const s1 = barsToSeconds(time, (left + (i + 1) * scale) / barW) - start;
      // Through the clip's warp (its own seconds are not the song's).
      const a = Math.max(0, Math.floor(songToAudio(time, clip, start + s0) * PEAKS_PER_SECOND));
      const b = Math.min(peaks.length, Math.max(a + 1, Math.ceil(songToAudio(time, clip, start + s1) * PEAKS_PER_SECOND)));
      let m = 0;
      for (let k = a; k < b; k++) if (peaks[k]! > m) m = peaks[k]!;
      const level = Math.min(1, m * gain * fadeLevelAt({ length: end, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut }, (s0 + s1) / 2));
      const y = Math.max(0.5, level * half);
      g.fillRect(i, mid - y, 1, y * 2);
    }
  }, [audio, clip, time, width, h, x, barW]);
  return <canvas ref={ref} className="aclip__wave" style={{ width, height: h }} aria-hidden="true" />;
}

/** A beat as 1-based bar and beat of 4/4 ("3.2"), with sixteenths when between beats ("3.2.3"). */
function formatBeat(b: number): string {
  const q = Math.round(b * 4);
  const bar = Math.floor(q / 16);
  const beat = Math.floor((q - bar * 16) / 4);
  const six = q - bar * 16 - beat * 4;
  return `${bar + 1}.${beat + 1}${six ? `.${six + 1}` : ''}`;
}

function formatSec(s: number): string {
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return m ? `${m}:${sec.toFixed(1).padStart(4, '0')}` : `${sec.toFixed(1)} s`;
}

// ---- The panel under the song ------------------------------------------------------------

export function AudioPanel({
  style,
  song,
  time,
  sel,
  splitAt,
  fromBar,
  onSelect,
}: {
  style: Style;
  song: readonly SongPart[];
  time: SongTime;
  sel: { track: string; clip: string | null };
  /** Song seconds Split cuts at (the playhead, else the cursor). */
  splitAt: number | null;
  /** The bar recording starts from. */
  fromBar: number;
  onSelect: (s: AudioSel) => void;
}) {
  const tracks = audioTracksOf(style);
  const track = tracks.find((t) => t.id === sel.track);
  const found = sel.clip ? findClip(tracks, sel.clip) : null;
  const clip = found?.track.id === track?.id ? found?.clip : undefined;
  const [recording, setRecording] = useState(false);

  // Delete removes the chosen clip (not while typing).
  useEffect(() => {
    if (!clip) return;
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        editAudio((ts) => updateClip(ts, clip.id, () => null));
        onSelect({ track: sel.track, clip: null });
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [clip, sel.track, onSelect]);

  if (!track) return null;
  if (recording)
    return (
      <RecordPanel
        style={style}
        song={song}
        time={time}
        track={track}
        fromBar={fromBar}
        onDone={(clipId) => {
          setRecording(false);
          if (clipId) onSelect({ track: track.id, clip: clipId });
        }}
      />
    );

  const setTrack = (patch: Partial<AudioTrack>, merge?: string) => editAudio((ts) => updateTrack(ts, track.id, (t) => ({ ...t, ...patch })), merge);
  const setClip = (fn: (c: AudioClip) => AudioClip | AudioClip[] | null, merge?: string) => clip && editAudio((ts) => updateClip(ts, clip.id, fn), merge);
  const duration = clip ? (loadedAudio(clip.audio)?.buffer.duration ?? clip.in + clip.length) : 0;
  const canSplit = !!clip && splitAt !== null && splitAt > clipStart(time, clip) + 0.02 && splitAt < clipEnd(time, clip) - 0.02;
  const takes = clip ? takesOf(clip) : [];

  return (
    <div className="song__edit apanel">
      <div className="song__group apanel__track">
        <input
          className="input apanel__name"
          aria-label="Track name"
          value={track.name}
          maxLength={60}
          onChange={(e) => setTrack({ name: e.target.value }, `aname-${track.id}`)}
          onBlur={(e) => !e.target.value.trim() && setTrack({ name: 'Audio' })}
        />
        <button
          className="ms"
          data-kind="m"
          aria-pressed={track.mute}
          aria-label={`Mute ${track.name}`}
          title="Mute"
          onClick={() => setTrack({ mute: !track.mute })}
        >
          M
        </button>
        <button
          className="ms"
          data-kind="s"
          aria-pressed={track.solo}
          aria-label={`Solo ${track.name}`}
          title="Solo"
          onClick={() => setTrack({ solo: !track.solo })}
        >
          S
        </button>
        <label className="apanel__fader" title="Volume">
          <span>Vol</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={track.volume}
            aria-label="Volume"
            onChange={(e) => setTrack({ volume: Number(e.target.value) }, `avol-${track.id}`)}
          />
        </label>
        <label className="apanel__fader apanel__pan" title="Pan (double-click: center)">
          <span>Pan</span>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.02}
            value={track.pan}
            aria-label="Pan"
            onChange={(e) => setTrack({ pan: Number(e.target.value) }, `apan-${track.id}`)}
            onDoubleClick={() => setTrack({ pan: 0 })}
          />
        </label>
        <button
          className="btn apanel__rec"
          title={`Record on ${track.name} from bar ${fromBar + 1}`}
          onClick={() => {
            // The audio starts from this tap.
            void transport.start();
            setRecording(true);
          }}
        >
          <I.Rec /> Record
        </button>
        <button
          className="btn"
          aria-label="Remove audio track"
          title="Remove audio track"
          onClick={() => {
            editAudio((ts) => ts.filter((t) => t.id !== track.id));
            onSelect(null);
          }}
        >
          <I.Trash />
        </button>
        <button className="btn btn--ghost apanel__close" onClick={() => onSelect(null)} title="Back to the song's parts">
          Done
        </button>
      </div>
      {clip && (
        <div className="song__group apanel__clip">
          <input
            className="input apanel__name"
            aria-label="Clip name"
            value={clip.name}
            maxLength={80}
            onChange={(e) => setClip((c) => ({ ...c, name: e.target.value }), `cname-${clip.id}`)}
          />
          {takes.length > 1 && (
            <>
              <select
                className="input"
                aria-label="Take heard"
                value={clip.audio}
                onChange={(e) => {
                  const id = e.target.value;
                  void loadAudio(id).then((a) => setClip((c) => chooseTake(c, id, a?.buffer.duration ?? c.in + c.length)));
                }}
              >
                {takes.map((a, i) => (
                  <option key={a} value={a}>
                    Take {i + 1}
                  </option>
                ))}
              </select>
              <button className="btn" title="Keep the take heard and let the others go" onClick={() => setClip(keepTake)}>
                Keep this take
              </button>
            </>
          )}
          <label className="apanel__num" title="Clip gain">
            <span>Gain</span>
            <input
              className="input input--num"
              type="number"
              min={MIN_GAIN}
              max={MAX_GAIN}
              step={0.5}
              value={clip.gain}
              onChange={(e) => setClip((c) => setGain(c, Number(e.target.value) || 0), `cgain-${clip.id}`)}
            />
            <span>dB</span>
          </label>
          <label className="apanel__num" title="Fade in">
            <span>Fade in</span>
            <input
              className="input input--num"
              type="number"
              min={0}
              step={10}
              value={Math.round(clip.fadeIn * 1000)}
              onChange={(e) => setClip((c) => setFades(c, (Number(e.target.value) || 0) / 1000, c.fadeOut), `cfi-${clip.id}`)}
            />
            <span>ms</span>
          </label>
          <label className="apanel__num" title="Fade out">
            <span>Fade out</span>
            <input
              className="input input--num"
              type="number"
              min={0}
              step={10}
              value={Math.round(clip.fadeOut * 1000)}
              onChange={(e) => setClip((c) => setFades(c, c.fadeIn, (Number(e.target.value) || 0) / 1000), `cfo-${clip.id}`)}
            />
            <span>ms</span>
          </label>
          <button
            className="ms"
            data-kind="m"
            aria-pressed={clip.mute}
            aria-label="Mute clip"
            title="Mute clip"
            onClick={() => setClip((c) => ({ ...c, mute: !c.mute }))}
          >
            M
          </button>
          <button
            className="btn"
            disabled={!canSplit}
            title={canSplit ? 'Cut the clip in two at the playhead' : 'Tap a row inside the clip (or play to it) to choose where to cut'}
            onClick={() => {
              if (splitAt === null) return;
              const parts = splitClip(time, clip, splitAt);
              if (parts) setClip(() => parts);
            }}
          >
            Split
          </button>
          <button
            className="btn"
            title="Trim the clip to the whole of its audio again"
            disabled={clip.in === 0 && Math.abs(clip.length - duration) < 0.001}
            onClick={() => setClip((c) => fullLength(time, c, duration))}
          >
            Full length
          </button>
          <button
            className="btn"
            title="Read the clip as notes: a melody, chords or drums (also on the clip’s right-click menu)"
            onClick={() => openDialog({ kind: 'to-notes', clip: clip.id })}
          >
            To notes…
          </button>
          <button
            className="btn"
            title="Play a kit’s sounds on the clip’s kick, snare and hat hits, or layer them under it (also on the clip’s right-click menu)"
            onClick={() => openDialog({ kind: 'replace-drums', clip: clip.id })}
          >
            Replace drums…
          </button>
          <button
            className="btn"
            title="Edit the pitch of each note of a vocal, lead or solo line (the recording is kept)"
            onClick={() => openDialog({ kind: 'pitch-edit', clip: clip.id })}
          >
            Edit pitch…
          </button>
          <button
            className="btn"
            aria-label="Delete clip"
            title="Delete clip (Delete key)"
            onClick={() => {
              setClip(() => null);
              onSelect({ track: track.id, clip: null });
            }}
          >
            <I.Trash />
          </button>
        </div>
      )}
      {clip && <WarpControls style={style} time={time} clip={clip} setClip={setClip} />}
      {clip && <TuneControls style={style} time={time} clip={clip} setClip={setClip} />}
    </div>
  );
}

// ---- Recording ----------------------------------------------------------------------------

type RecState = 'opening' | 'ready' | 'recording' | 'saving' | 'failed';

function RecordPanel({
  style,
  song,
  time,
  track,
  fromBar,
  onDone,
}: {
  style: Style;
  song: readonly SongPart[];
  time: SongTime;
  track: AudioTrack;
  fromBar: number;
  onDone: (clip: string | null) => void;
}) {
  const [settings, setSettings] = useState<RecordSettings>(recordSettings);
  const [state, setState] = useState<RecState>('opening');
  const [error, setError] = useState('');
  const [inputs, setInputs] = useState<{ id: string; label: string }[]>([]);
  const [level, setLevel] = useState(0);
  const [peakHold, setPeakHold] = useState(0);
  const mic = useRef<MicInput | null>(null);
  const run = useRef<{ timing: SongTiming | null; unsub: () => void; loop: boolean } | null>(null);
  const latest = useRef({ style, song, time, track });
  latest.current = { style, song, time, track };
  const update = (patch: Partial<RecordSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    saveRecordSettings(next);
  };

  // Open the input (again when another is chosen).
  useEffect(() => {
    let gone = false;
    setState('opening');
    void (async () => {
      try {
        await transport.start();
        const ctx = transport.ctx!;
        const m = await MicInput.open(ctx, settings.device || undefined);
        if (gone) return m.close();
        mic.current = m;
        m.setMonitor(settings.monitor);
        setInputs(await audioInputs());
        setState('ready');
      } catch (e) {
        if (gone) return;
        setError(e instanceof Error ? e.message : 'The microphone could not be opened.');
        setState('failed');
      }
    })();
    return () => {
      gone = true;
      mic.current?.close();
      mic.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.device]);

  useEffect(() => mic.current?.setMonitor(settings.monitor), [settings.monitor, state]);

  // The level meter, about 30 times a second.
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 33) return;
      last = now;
      const l = mic.current?.level ?? 0;
      setLevel(l);
      if (l >= 0.99) setPeakHold(now);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Leaving while recording: stop without keeping anything.
  useEffect(
    () => () => {
      if (run.current) {
        run.current.unsub();
        transport.loopSong = run.current.loop;
        run.current = null;
        transport.stop();
      }
    },
    [],
  );

  const finish = async () => {
    const r = run.current;
    const m = mic.current;
    if (!r || !m) return;
    run.current = null;
    r.unsub();
    setState('saving');
    transport.stop();
    transport.loopSong = r.loop;
    const cap = await m.stop();
    const timing = r.timing;
    try {
      if (!timing) throw new Error('The song did not start, so nothing was recorded.');
      const latency = settings.latencyAuto ? m.autoLatency() : settings.latencyMs / 1000;
      const take = alignTake(cap, timing.start, timing.from, latency);
      if (take.samples.length < cap.rate * 0.1) throw new Error('Nothing was recorded: the song stopped before the take started.');
      const { time: t, track: tr } = latest.current;
      const id = newAudioId();
      const wav = encodeWav([take.samples], cap.rate, 24);
      const count = tr.clips.length + 1;
      await audioStore().put({ id, name: `${tr.name} take ${count}`, type: 'audio/wav', bytes: wav, created: Date.now() });
      const buffer = new AudioBuffer({ numberOfChannels: 1, length: take.samples.length, sampleRate: cap.rate });
      buffer.getChannelData(0).set(take.samples);
      keepLoaded(id, buffer);
      let clipId = '';
      editAudio((ts) => {
        const placed = placeTake(ts, tr.id, t, id, `${tr.name} ${count}`, buffer.duration, take.at);
        clipId = placed.clip;
        return placed.tracks;
      });
      onDone(clipId || null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The take could not be kept.');
      setState('ready');
    }
  };

  const record = async () => {
    const m = mic.current;
    if (!m || state !== 'ready') return;
    const loop = transport.loopSong;
    transport.loopSong = false;
    const r = { timing: null as SongTiming | null, unsub: () => undefined as unknown as void, loop };
    r.unsub = transport.onSongTiming((t) => {
      if (t && !t.next && !r.timing) r.timing = t;
    });
    run.current = r;
    m.start();
    setState('recording');
    await transport.playSong(fromBar, settings.countIn);
    if (run.current !== r) return;
    if (!r.timing) {
      // The song couldn't start (its sounds didn't load): nothing to keep.
      run.current = null;
      r.unsub();
      transport.loopSong = loop;
      await m.stop();
      setState('ready');
      return;
    }
    // The song reaching its end stops the take.
    const off = transport.subscribe(() => {
      if (!transport.isPlaying()) {
        off();
        if (run.current === r) void finish();
      }
    });
  };

  const db = level > 0 ? 20 * Math.log10(level) : -Infinity;
  const pct = Math.max(0, Math.min(1, (db + 60) / 60));
  const clipped = peakHold > 0 && performance.now() - peakHold < 1500;
  const autoMs = mic.current ? Math.round(mic.current.autoLatency() * 1000) : null;
  const recordingNow = state === 'recording';

  return (
    <div className="song__picker arec" role="dialog" aria-label={`Record on ${track.name}`}>
      <div className="song__pickhead">
        <strong>
          Record on {track.name} from bar {fromBar + 1}
        </strong>
        <button className="btn" disabled={recordingNow || state === 'saving'} onClick={() => onDone(null)}>
          Close
        </button>
        {recordingNow ? (
          <button className="btn arec__go" data-on="true" onClick={() => void finish()}>
            <I.Stop /> Stop
          </button>
        ) : (
          <button className="btn arec__go" disabled={state !== 'ready'} onClick={() => void record()}>
            <I.Rec /> {state === 'saving' ? 'Saving…' : 'Record'}
          </button>
        )}
      </div>
      {state === 'failed' ? (
        <p className="hint arec__error">{error}</p>
      ) : (
        <div className="arec__row">
          <select
            className="input arec__input"
            aria-label="Input"
            value={settings.device}
            disabled={recordingNow}
            onChange={(e) => update({ device: e.target.value })}
          >
            <option value="">System input</option>
            {inputs
              .filter((d) => d.id && d.id !== 'default')
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
          </select>
          <div
            className="arec__meter"
            role="meter"
            aria-label="Input level"
            aria-valuemin={-60}
            aria-valuemax={0}
            aria-valuenow={Number.isFinite(db) ? Math.round(db) : -60}
          >
            <span style={{ transform: `scaleX(${pct})` }} data-hot={db > -6} />
            <em data-on={clipped}>Clip</em>
          </div>
          <label className="apanel__num">
            <span>Count-in</span>
            <select className="input" value={settings.countIn} disabled={recordingNow} onChange={(e) => update({ countIn: Number(e.target.value) })}>
              <option value={0}>Off</option>
              <option value={1}>1 bar</option>
              <option value={2}>2 bars</option>
            </select>
          </label>
          <label className="arec__check" title="Hear the input while recording. Use headphones: on speakers it feeds back.">
            <input type="checkbox" checked={settings.monitor} onChange={(e) => update({ monitor: e.target.checked })} />
            Monitor input
          </label>
          <label className="apanel__num" title="The delay taken off each take so it lines up with the song">
            <span>Latency</span>
            <select
              className="input"
              value={settings.latencyAuto ? 'auto' : 'manual'}
              disabled={recordingNow}
              onChange={(e) => update({ latencyAuto: e.target.value === 'auto' })}
            >
              <option value="auto">Auto{autoMs !== null ? ` (${autoMs} ms)` : ''}</option>
              <option value="manual">Set by hand</option>
            </select>
            {!settings.latencyAuto && (
              <>
                <input
                  className="input input--num"
                  type="number"
                  min={-500}
                  max={500}
                  step={1}
                  value={settings.latencyMs}
                  disabled={recordingNow}
                  onChange={(e) => update({ latencyMs: Math.max(-500, Math.min(500, Math.round(Number(e.target.value) || 0))) })}
                />
                <span>ms</span>
              </>
            )}
          </label>
          {settings.monitor && <span className="hint arec__warn">Use headphones: on speakers the input feeds back.</span>}
        </div>
      )}
    </div>
  );
}

/** The song's audio-track width in bars: the song's bars, or more when a clip goes on past its end. */
export function useAudioBars(style: Style, time: SongTime, bars: number): number {
  return useMemo(() => {
    let end = 0;
    for (const t of audioTracksOf(style)) for (const c of t.clips) end = Math.max(end, clipEnd(time, c));
    return Math.max(bars, Math.ceil(secondsToBars(time, end)));
  }, [style, time, bars]);
}
