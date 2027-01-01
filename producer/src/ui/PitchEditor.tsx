// Edit pitch: note-by-note pitch editing of an audio clip (a vocal, a lead,
// a solo instrument), as Melodyne, Logic's Flex Pitch and FL Studio's
// NewTone do. The clip's line is read as notes on this device (a Worker,
// brain/notes/melody.ts for where notes start and end), shown as blobs on a
// piano-roll grid with the pitch drawn through them and the key's notes
// shaded. A note is dragged up or down to move it (whole semitones; with
// Alt, by cents), its ends dragged to move where it starts or ends,
// double-clicked to split it; chosen notes can be joined, snapped to the
// key, centered, straightened, or given more or less vibrato. Every change
// is one undo step on the clip; the recording is never changed, Bypass hears
// it as recorded, and the edited audio (audio/tune/pitchEdit.ts) is what
// plays in the song and every export.

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { AudioClip, ClipPitchEdit, PitchNote, Style } from '../model';
import { change, useApp } from '../store/state';
import { audioTracksOf, findClip, updateClip, type ClipRender } from '../app/audioTracks';
import { clipMode } from '../app/warp';
import { isTuned } from '../app/tune';
import {
  MAX_DRIFT,
  centsOff,
  clipPitchEdit,
  editFromReading,
  isPitchEdited,
  joinNotes,
  moveEdge,
  notePitch,
  pitchEditKey,
  pitchEditSettings,
  pitchName,
  resetNotes,
  setNotes,
  shiftNotes,
  snapToScale,
  splitNote,
  straightenDrift,
} from '../app/pitchEdit';
import { editCorrections, noteChanged } from '../audio/tune/pitchCurve';
import type { PitchReading } from '../audio/tune/pitchEdit';
import { readPitchInWorker } from '../audio/tune/editJobs';
import { SCALE_IDS, SCALE_NAMES, SCALE_STEPS, type ScaleId } from '../theory/scales';
import { loadAudio } from '../play/audioBuffers';
import { loadRendered, pinRender, renderState, useRenderVersion } from '../play/warpBuffers';
import { transport } from '../play/transport';
import { masterBus } from '../play/masterBus';
import { context, useCanvasSize, useFrames } from './canvas';
import { Dialog } from './Dialog';
import './pitchEditor.css';

const KEY_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** Left strip (note names) and top ruler, in CSS pixels. */
const GUTTER = 40;
const RULER = 18;
/** Pixels from a note's end that drag the end. */
const EDGE_PX = 6;

type Reading = { state: 'reading' } | { state: 'done'; reading: PitchReading } | { state: 'error'; message: string };

/** The clip's audio, one channel, from where it begins to where it ends. */
async function clipMono(clip: AudioClip): Promise<{ samples: Float32Array; rate: number } | null> {
  const a = await loadAudio(clip.audio);
  if (!a) return null;
  const b = a.buffer;
  const from = Math.max(0, Math.floor(clip.in * b.sampleRate));
  const to = Math.min(b.length, Math.ceil((clip.in + clip.length) * b.sampleRate));
  const out = new Float32Array(Math.max(0, to - from));
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i]! += d[from + i]! / b.numberOfChannels;
  }
  return { samples: out, rate: b.sampleRate };
}

/** The edited audio of the clip's whole recording: its notes moved, nothing else (shared with the song when the clip is not warped, transposed or tuned). */
function previewRender(c: AudioClip): ClipRender | null {
  const edit = pitchEditSettings(c);
  if (!edit) return null;
  const mode = clipMode(c);
  return { key: `${c.audio}|0|${mode}${pitchEditKey(c)}`, audio: c.audio, pitch: 0, mode, warp: null, tune: null, edit };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function PitchEditor({ clipId, onClose }: { clipId: string; onClose: () => void }) {
  const { style } = useApp();
  const found = style ? findClip(audioTracksOf(style), clipId) : null;
  const clip = found?.clip ?? null;
  const [reading, setReading] = useState<Reading>({ state: 'reading' });
  const readKey = clip ? `${clip.audio}:${clip.in}:${clip.length}` : '';
  useEffect(() => {
    if (!clip) return;
    const ctl = new AbortController();
    setReading({ state: 'reading' });
    void (async () => {
      try {
        const audio = await clipMono(clip);
        if (!audio) throw new Error('This clip’s audio is not on this device.');
        const r = await readPitchInWorker(audio.samples, audio.rate, { signal: ctl.signal });
        if (!ctl.signal.aborted) setReading({ state: 'done', reading: r });
      } catch (e) {
        if (ctl.signal.aborted || (e instanceof Error && e.name === 'AbortError')) return;
        setReading({ state: 'error', message: e instanceof Error ? e.message : 'The audio could not be read.' });
      }
    })();
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readKey]);

  if (!style || !clip) {
    return (
      <Dialog label="Edit pitch" onClose={onClose} className="dialog pedit pedit--empty">
        <div className="pedit__head">
          <h2>Edit pitch</h2>
          <button className="btn btn--small btn--ghost" onClick={onClose}>
            Done
          </button>
        </div>
        <p className="hint">Choose an audio clip on the song first.</p>
      </Dialog>
    );
  }
  return <Editor style={style} clip={clip} reading={reading} onClose={onClose} />;
}

function Editor({ style, clip, reading, onClose }: { style: Style; clip: AudioClip; reading: Reading; onClose: () => void }) {
  const r = reading.state === 'done' ? reading.reading : null;
  // The notes: the clip's edit, else the ones just read (kept on the clip at the first change).
  const detected = useMemo(() => (r ? editFromReading(r, clip.audio, clip.in) : null), [r, clip.audio, clip.in]);
  const own = clipPitchEdit(clip);
  const edit: ClipPitchEdit | null = own ?? detected;
  const [draft, setDraft] = useState<ClipPitchEdit | null>(null);
  const shown = draft ?? edit;
  const [chosen, setChosen] = useState<string[]>([]);
  const chosenNotes = useMemo(() => (shown ? shown.notes.filter((n) => chosen.includes(n.id)) : []), [shown, chosen]);

  const commit = (next: ClipPitchEdit | null, merge?: string) => {
    setDraft(null);
    if (!next) return;
    change((s) => ({ ...s, audioTracks: updateClip(audioTracksOf(s), clip.id, (c) => ({ ...c, pitchEdit: next })) }), merge);
  };
  const apply = (fn: (e: ClipPitchEdit, ids: string[]) => ClipPitchEdit | null, merge?: string) => {
    if (!edit) return;
    const ids = chosen.length ? chosen : edit.notes.map((n) => n.id);
    commit(fn(edit, ids), merge);
  };

  // The key: the song's Scale lock, else the key the notes fit best, else C major.
  const guess = useMemo(() => {
    if (style.scale) return { root: ((style.scale.root % 12) + 12) % 12, scale: style.scale.scale };
    const k = r?.key;
    return k ? { root: k.root, scale: k.scale as ScaleId } : { root: 0, scale: 'major' as ScaleId };
  }, [style.scale, r]);
  const [key, setKey] = useState<{ root: number; scale: ScaleId } | null>(null);
  const scale = key ?? guess;

  // Playing: the edited audio (or the recording, with Bypass) from the playhead.
  const bypass = !!own && !own.on;
  const render = previewRender(clip);
  useRenderVersion();
  const making = render ? renderState(render.key) : undefined;
  useEffect(() => {
    if (!render) return;
    // Kept while the editor is open (the song's own may be warped or tuned as well: other audio).
    const unpin = pinRender(render.key);
    void loadRendered(render);
    return unpin;
  }, [render?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const player = usePlayer(clip, render, bypass);

  const edited = isPitchEdited(clip);
  const one = chosenNotes.length === 1 ? chosenNotes[0]! : null;
  const avg = (f: (n: PitchNote) => number) => (chosenNotes.length ? chosenNotes.reduce((s, n) => s + f(n), 0) / chosenNotes.length : 0);
  const none = !chosenNotes.length;
  const target = none ? 'all notes' : chosenNotes.length === 1 ? 'the chosen note' : `the ${chosenNotes.length} chosen notes`;
  const hasNotes = !!edit?.notes.length;
  const canJoin = !!edit && chosen.length > 1 && !!joinNotes(edit, chosen);
  // Split: the chosen note, at the playhead.
  const head = player.head();
  const canSplit = !!one && !!edit && !!splitNote(edit, one.id, head);

  return (
    <Dialog label="Edit pitch" onClose={onClose} className="dialog pedit">
      <div className="pedit__head">
        <h2>
          Edit pitch <span className="pedit__clip">{clip.name}</span>
        </h2>
        <div className="pedit__transport">
          <span className="pedit__state" role="status">
            {making?.state === 'rendering'
              ? `Making the edited audio… ${Math.round(making.progress * 100)}%`
              : making?.state === 'error'
                ? 'The edited audio could not be made.'
                : ''}
          </span>
          <button
            className="btn"
            aria-pressed={player.playing}
            disabled={reading.state !== 'done'}
            title="Play the clip from the playhead (Space)"
            onClick={() => (player.playing ? player.stop() : void player.play())}
          >
            {player.playing ? 'Stop' : 'Play'}
          </button>
          <button
            className="btn"
            aria-pressed={bypass}
            disabled={!own}
            title={bypass ? 'Hear the edits again' : 'Hear the clip as it was recorded (the edits are kept)'}
            onClick={() => own && commit({ ...own, on: !own.on })}
          >
            Bypass
          </button>
          <button className="btn btn--small btn--ghost" onClick={onClose}>
            Done
          </button>
        </div>
      </div>

      <div className="pedit__tools" role="group" aria-label="Edit the notes">
        <span className="pedit__sel">
          {one
            ? `${pitchName(notePitch(one))} ${centsOff(notePitch(one)) >= 0 ? '+' : ''}${centsOff(notePitch(one))} cents`
            : none
              ? `${shown?.notes.length ?? 0} notes`
              : `${chosenNotes.length} notes chosen`}
        </span>
        <div className="pedit__group" role="group" aria-label="Move">
          <button
            className="btn btn--small"
            disabled={!hasNotes}
            title={`Move ${target} down a semitone (Down arrow; Alt: 5 cents)`}
            onClick={() => apply((e, ids) => shiftNotes(e, ids, -1))}
          >
            −1
          </button>
          <button
            className="btn btn--small"
            disabled={!hasNotes}
            title={`Move ${target} up a semitone (Up arrow; Alt: 5 cents)`}
            onClick={() => apply((e, ids) => shiftNotes(e, ids, 1))}
          >
            +1
          </button>
        </div>
        <Amount
          label="Center"
          title={`How far ${target} ${chosenNotes.length === 1 ? 'is' : 'are'} pulled to the middle of the semitone`}
          value={none ? null : avg((n) => n.center)}
          max={1}
          disabled={!hasNotes}
          onChange={(v, merge) => apply((e, ids) => setNotes(e, ids, { center: v }), merge)}
        />
        <Amount
          label="Drift"
          title={`The slow wander of ${target}: 0% straight, 100% as sung, 200% more`}
          value={none ? null : avg((n) => n.drift)}
          max={MAX_DRIFT}
          disabled={!hasNotes}
          onChange={(v, merge) => apply((e, ids) => setNotes(e, ids, { drift: v }), merge)}
        />
        <Amount
          label="Vibrato"
          title={`The vibrato of ${target}: 0% none, 100% as sung, 200% twice as deep`}
          value={none ? null : avg((n) => n.vibrato)}
          max={MAX_DRIFT}
          disabled={!hasNotes}
          onChange={(v, merge) => apply((e, ids) => setNotes(e, ids, { vibrato: v }), merge)}
        />
      </div>

      <div className="pedit__tools" role="group" aria-label="Correct the notes">
        <label className="pedit__field" title="The key the notes are snapped to">
          <span>Key</span>
          <select className="input" aria-label="Key" value={scale.root} onChange={(e) => setKey({ ...scale, root: Number(e.target.value) })}>
            {KEY_NAMES.map((n, i) => (
              <option key={n} value={i}>
                {n}
              </option>
            ))}
          </select>
          <select className="input" aria-label="Scale" value={scale.scale} onChange={(e) => setKey({ ...scale, scale: e.target.value as ScaleId })}>
            {SCALE_IDS.map((s) => (
              <option key={s} value={s}>
                {SCALE_NAMES[s]}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn"
          disabled={!hasNotes}
          title={`Move ${target} to the nearest note of the key, centered`}
          onClick={() => apply((e, ids) => snapToScale(e, ids, scale.root, scale.scale))}
        >
          Snap to scale
        </button>
        <button
          className="btn"
          disabled={!hasNotes}
          title={`Take the slow drift out of ${target}, the vibrato kept`}
          onClick={() => apply((e, ids) => straightenDrift(e, ids))}
        >
          Straighten drift
        </button>
        <button
          className="btn"
          disabled={!canJoin}
          title="Join the chosen notes that follow one another into one note"
          onClick={() => apply((e, ids) => joinNotes(e, ids))}
        >
          Join
        </button>
        <button
          className="btn"
          disabled={!canSplit}
          title={
            canSplit
              ? 'Cut the chosen note in two at the playhead (or double-click the note)'
              : 'Choose a note and put the playhead inside it (or double-click the note)'
          }
          onClick={() => edit && one && commit(splitNote(edit, one.id, player.head()))}
        >
          Split
        </button>
        <button
          className="btn"
          disabled={!edit || !edit.notes.some(noteChanged)}
          title={`Take every edit off ${target}`}
          onClick={() => apply((e, ids) => resetNotes(e, ids))}
        >
          Reset
        </button>
        <label className="pedit__check" title="Keep the voice’s character when a note moves (off: it moves with the pitch, as a sampler does)">
          <input
            type="checkbox"
            checked={edit?.formants ?? true}
            disabled={!hasNotes}
            onChange={(e) => edit && commit({ ...edit, formants: e.target.checked })}
          />
          <span>Keep formants</span>
        </label>
      </div>

      <Roll
        clip={clip}
        reading={reading}
        edit={shown}
        frozen={edit}
        chosen={chosen}
        setChosen={setChosen}
        scale={scale}
        player={player}
        onDraft={setDraft}
        onCommit={commit}
      />
      <p className="pedit__hint hint">
        {isTuned(clip)
          ? 'Tune is on for this clip too: it pulls the notes to its key after these edits.'
          : edited || own
            ? 'Drag a note up or down to move it (Alt: by cents), drag its ends to resize, double-click to split. Shift-click or drag around notes to choose several.'
            : 'Drag a note up or down to move it (Alt: by cents), drag its ends to resize, double-click to split. The recording itself is never changed.'}
      </p>
    </Dialog>
  );
}

/** A 0–max amount as a percent slider; `value` null when nothing is chosen (the change goes to every note). */
function Amount({
  label,
  title,
  value,
  max,
  disabled,
  onChange,
}: {
  label: string;
  title: string;
  value: number | null;
  max: number;
  disabled: boolean;
  onChange: (v: number, merge: string) => void;
}) {
  const v = value ?? (label === 'Center' ? 0 : 1);
  return (
    <label className="pedit__amount" title={title}>
      <span>{label}</span>
      <input
        type="range"
        min={0}
        max={max * 100}
        step={1}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={value === null ? 'Not set' : pct(v)}
        value={Math.round(v * 100)}
        onChange={(e) => onChange(Number(e.target.value) / 100, `pedit-${label}`)}
      />
      <span className="pedit__val">{value === null ? '–' : pct(v)}</span>
    </label>
  );
}

// ---- Playing ----------------------------------------------------------------------------

interface Player {
  playing: boolean;
  /** Seconds into the audio the playhead is at. */
  head: () => number;
  setHead: (t: number) => void;
  play: () => Promise<void>;
  stop: () => void;
}

/** Plays the clip's stretch of audio, edited or (Bypass) as recorded, from the playhead; Bypass switches while it plays. */
function usePlayer(clip: AudioClip, render: ClipRender | null, bypass: boolean): Player {
  const [playing, setPlaying] = useState(false);
  // Bumped when the playhead is set (what depends on it is drawn again).
  const [, setMoves] = useState(0);
  const head = useRef(clip.in);
  const run = useRef<{ src: AudioBufferSourceNode; ctxAt: number; from: number } | null>(null);
  const end = clip.in + clip.length;
  const stopNode = () => {
    const r = run.current;
    run.current = null;
    if (!r) return;
    r.src.onended = null;
    try {
      r.src.stop();
    } catch {
      // Already stopped.
    }
  };
  const now = () => {
    const r = run.current;
    const ctx = transport.ctx;
    if (!r || !ctx) return head.current;
    return Math.min(end, r.from + ctx.currentTime - r.ctxAt);
  };
  const start = async (from: number, asRecorded: boolean) => {
    await transport.start();
    const ctx = transport.ctx;
    if (!ctx) return;
    const buffer = !asRecorded && render ? await loadRendered(render) : ((await loadAudio(clip.audio))?.buffer ?? null);
    if (!buffer) return;
    stopNode();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(masterBus.input(ctx));
    const at = Math.max(clip.in, Math.min(end - 0.01, from));
    src.start(ctx.currentTime + 0.03, at, Math.max(0.01, end - at));
    run.current = { src, ctxAt: ctx.currentTime + 0.03, from: at };
    src.onended = () => {
      if (run.current?.src !== src) return;
      run.current = null;
      head.current = clip.in;
      setPlaying(false);
    };
    setPlaying(true);
  };
  // Bypass or the edits changed while playing: on from the same moment with the other audio.
  const sig = `${bypass}|${render?.key ?? ''}`;
  const lastSig = useRef(sig);
  useEffect(() => {
    if (lastSig.current === sig) return;
    lastSig.current = sig;
    if (run.current) void start(now(), bypass);
  });
  useEffect(() => () => stopNode(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    playing,
    head: now,
    setHead: (t) => {
      head.current = Math.max(clip.in, Math.min(end, t));
      setMoves((n) => n + 1);
      if (run.current) void start(head.current, bypass);
    },
    play: () => start(head.current >= end - 0.02 ? clip.in : head.current, bypass),
    stop: () => {
      head.current = now();
      stopNode();
      setPlaying(false);
    },
  };
}

// ---- The notes on the grid -----------------------------------------------------------------

type Drag =
  | { kind: 'move'; y: number; ids: string[]; moved: boolean }
  | { kind: 'edge'; id: string; side: 'start' | 'end' }
  | { kind: 'box'; x0: number; y0: number; x1: number; y1: number; add: string[] }
  | { kind: 'head' };

function Roll({
  clip,
  reading,
  edit,
  frozen,
  chosen,
  setChosen,
  scale,
  player,
  onDraft,
  onCommit,
}: {
  clip: AudioClip;
  reading: Reading;
  edit: ClipPitchEdit | null;
  /** The edit before the drag: a drag's move is made from it, and the grid's range stays put. */
  frozen: ClipPitchEdit | null;
  chosen: string[];
  setChosen: (ids: string[]) => void;
  scale: { root: number; scale: ScaleId };
  player: Player;
  onDraft: (e: ClipPitchEdit | null) => void;
  onCommit: (e: ClipPitchEdit | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { w, h } = useCanvasSize(box);
  const r = reading.state === 'done' ? reading.reading : null;
  // The view: seconds into the audio shown (zoomed in on long clips: about 12 s at first).
  const [view, setView] = useState(() => ({ t0: clip.in, span: Math.min(clip.length, 12) }));
  const span = Math.max(0.25, Math.min(clip.length, view.span));
  const t0 = Math.max(clip.in, Math.min(clip.in + clip.length - span, view.t0));
  // The pitch range: the notes, where they were and where they are, with room around.
  const range = useMemo(() => {
    const ps = (frozen?.notes ?? []).flatMap((n) => [n.pitch, notePitch(n)]);
    if (!ps.length && r) for (const p of r.curve) if (Number.isFinite(p)) ps.push(p);
    const lo0 = ps.length ? Math.floor(Math.min(...ps)) - 3 : 55;
    const hi0 = ps.length ? Math.ceil(Math.max(...ps)) + 3 : 72;
    const extra = Math.max(0, 18 - (hi0 - lo0 + 1));
    return { lo: lo0 - Math.floor(extra / 2), hi: hi0 + Math.ceil(extra / 2) };
  }, [frozen, r]);
  const rows = range.hi - range.lo + 1;
  const gw = Math.max(1, w - GUTTER);
  const gh = Math.max(1, h - RULER);
  const rowH = gh / rows;
  const xOf = (t: number) => GUTTER + ((t - t0) / span) * gw;
  const tOf = (x: number) => t0 + ((x - GUTTER) / gw) * span;
  const yOf = (p: number) => RULER + (range.hi + 0.5 - p) * rowH;
  // The pitch as edited: the readings moved by the edits' corrections.
  const curves = useMemo(() => {
    if (!r) return null;
    const changed = edit && edit.on ? edit.notes.filter(noteChanged) : [];
    if (!changed.length) return { before: r.curve, after: r.curve };
    const f0 = new Float32Array(r.curve.length);
    for (let i = 0; i < f0.length; i++) f0[i] = Number.isFinite(r.curve[i]!) ? 440 * 2 ** ((r.curve[i]! - 69) / 12) : 0;
    const notes = changed.map((n) => ({ ...n, start: n.start - clip.in, end: n.end - clip.in }));
    const corr = editCorrections(f0, r.hop, notes);
    const after = new Float32Array(r.curve.length);
    for (let i = 0; i < after.length; i++) after[i] = r.curve[i]! + corr[i]!;
    return { before: r.curve, after };
  }, [r, edit, clip.in]);
  const drag = useRef<Drag | null>(null);
  const [boxSel, setBoxSel] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  const draw = () => {
    const g = context(canvas.current, w, h);
    if (!g || !box.current) return;
    const css = getComputedStyle(box.current);
    const ink = css.getPropertyValue('--ink').trim() || '#ececef';
    const ink2 = css.getPropertyValue('--ink-2').trim() || '#a9a9b2';
    const ink3 = css.getPropertyValue('--ink-3').trim() || '#74747d';
    const line = css.getPropertyValue('--line').trim() || '#34343a';
    const accent = css.getPropertyValue('--accent').trim() || '#c2448a';
    const accent2 = css.getPropertyValue('--accent-2').trim() || '#de6aa8';
    g.clearRect(0, 0, w, h);
    // Rows: the key's notes lighter, the others darker, C rows marked.
    const steps = SCALE_STEPS[scale.scale];
    for (let p = range.lo; p <= range.hi; p++) {
      const y = yOf(p) - rowH / 2;
      const inKey = steps.includes((((p - scale.root) % 12) + 12) % 12);
      g.fillStyle = inKey ? '#242429' : '#1b1b1f';
      g.fillRect(GUTTER, y, gw, rowH);
      if (p % 12 === 0) {
        g.fillStyle = line;
        g.fillRect(GUTTER, y + rowH - 1, gw, 1);
      }
    }
    // Note names in the left strip (every row when there is room, else the Cs).
    g.fillStyle = '#1f1f23';
    g.fillRect(0, 0, GUTTER, h);
    g.font = '11px system-ui, sans-serif';
    g.textBaseline = 'middle';
    for (let p = range.lo; p <= range.hi; p++) {
      if (rowH < 11 && p % 12 !== 0) continue;
      g.fillStyle = p % 12 === 0 ? ink2 : ink3;
      g.fillText(pitchName(p), 6, yOf(p));
    }
    // The ruler: seconds.
    g.fillStyle = '#1f1f23';
    g.fillRect(GUTTER, 0, gw, RULER);
    const every = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60].find((s) => (s / span) * gw >= 56) ?? 60;
    g.textBaseline = 'alphabetic';
    for (let s = Math.ceil((t0 - clip.in) / every) * every; s <= t0 - clip.in + span; s += every) {
      const x = Math.round(xOf(clip.in + s));
      g.fillStyle = line;
      g.fillRect(x, RULER, 1, gh);
      const label = every < 1 ? `${+s.toFixed(2)}s` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
      // A label that would be cut at the right edge is left out.
      if (x + 3 + g.measureText(label).width > w - 2) continue;
      g.fillStyle = ink3;
      g.fillText(label, x + 3, 13);
    }
    g.save();
    g.beginPath();
    g.rect(GUTTER, RULER, gw, gh);
    g.clip();
    // The notes: where a moved note was (outlined), then the blobs.
    const notes = edit?.notes ?? [];
    const on = edit?.on !== false;
    const sel = new Set(chosen);
    for (const n of notes) {
      if (n.end < t0 || n.start > t0 + span) continue;
      const x0 = xOf(n.start);
      const x1 = xOf(n.end);
      const p = on ? notePitch(n) : n.pitch;
      const moved = Math.abs(p - n.pitch) > 0.15;
      if (moved) {
        g.strokeStyle = ink3;
        g.lineWidth = 1;
        g.setLineDash([3, 3]);
        roundRect(g, x0 + 0.5, yOf(n.pitch) - rowH * 0.42, Math.max(2, x1 - x0 - 1), rowH * 0.84, 4);
        g.stroke();
        g.setLineDash([]);
      }
      g.fillStyle = sel.has(n.id) ? accent2 : accent;
      g.globalAlpha = sel.has(n.id) ? 0.85 : 0.55;
      roundRect(g, x0 + 0.5, yOf(p) - rowH * 0.42, Math.max(2, x1 - x0 - 1), rowH * 0.84, 4);
      g.fill();
      g.globalAlpha = 1;
      if (sel.has(n.id)) {
        g.strokeStyle = ink;
        g.lineWidth = 1;
        g.stroke();
      }
    }
    // The pitch: as recorded (faint) where the edits moved it, and as heard.
    if (curves) {
      const i0 = Math.max(0, Math.floor((t0 - clip.in) / r!.hop) - 1);
      const i1 = Math.min(curves.after.length, Math.ceil((t0 - clip.in + span) / r!.hop) + 1);
      const path = (c: Float32Array) => {
        g.beginPath();
        let pen = false;
        for (let i = i0; i < i1; i++) {
          const p = c[i]!;
          if (!Number.isFinite(p)) {
            pen = false;
            continue;
          }
          const x = xOf(clip.in + i * r!.hop);
          const y = yOf(p);
          if (pen) g.lineTo(x, y);
          else g.moveTo(x, y);
          pen = true;
        }
        g.stroke();
      };
      if (on && curves.after !== curves.before) {
        g.strokeStyle = ink3;
        g.lineWidth = 1;
        path(curves.before);
      }
      g.strokeStyle = ink;
      g.lineWidth = 1.5;
      path(on ? curves.after : curves.before);
    }
    // The playhead.
    const ph = player.head();
    if (ph >= t0 && ph <= t0 + span) {
      g.fillStyle = ink;
      g.fillRect(Math.round(xOf(ph)), RULER, 1, gh);
    }
    g.restore();
    if (ph >= t0 && ph <= t0 + span) {
      g.fillStyle = ink;
      g.fillRect(Math.round(xOf(ph)) - 3, RULER - 6, 7, 6);
    }
  };
  useFrames(player.playing, draw);
  // Keep the playhead in view while playing.
  useEffect(() => {
    if (!player.playing) return;
    const id = setInterval(() => {
      const ph = player.head();
      if (ph > t0 + span * 0.95 || ph < t0) setView((v) => ({ ...v, t0: ph - span * 0.05 }));
    }, 100);
    return () => clearInterval(id);
  }, [player.playing, t0, span]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The note under (x, y), and whether at its start or end. */
  const hit = (x: number, y: number): { note: PitchNote; part: 'body' | 'start' | 'end' } | null => {
    if (!edit || y < RULER) return null;
    const on = edit.on;
    for (let k = edit.notes.length - 1; k >= 0; k--) {
      const n = edit.notes[k]!;
      const x0 = xOf(n.start);
      const x1 = xOf(n.end);
      const yc = yOf(on ? notePitch(n) : n.pitch);
      if (x < x0 - 2 || x > x1 + 2 || Math.abs(y - yc) > Math.max(rowH * 0.5, 6)) continue;
      if (x1 - x0 > EDGE_PX * 3) {
        if (x - x0 < EDGE_PX) return { note: n, part: 'start' };
        if (x1 - x < EDGE_PX) return { note: n, part: 'end' };
      }
      return { note: n, part: 'body' };
    }
    return null;
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const b = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };

  const down = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!edit || e.button !== 0) return;
    const { x, y } = local(e);
    canvas.current?.setPointerCapture(e.pointerId);
    if (y < RULER) {
      drag.current = { kind: 'head' };
      player.setHead(tOf(x));
      draw();
      return;
    }
    const at = hit(x, y);
    if (!at) {
      drag.current = { kind: 'box', x0: x, y0: y, x1: x, y1: y, add: e.shiftKey || e.ctrlKey || e.metaKey ? chosen : [] };
      if (!(e.shiftKey || e.ctrlKey || e.metaKey)) setChosen([]);
      player.setHead(tOf(x));
      return;
    }
    const id = at.note.id;
    let ids = chosen;
    if (e.shiftKey || e.ctrlKey || e.metaKey) ids = chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id];
    else if (!chosen.includes(id)) ids = [id];
    setChosen(ids);
    if (at.part !== 'body') drag.current = { kind: 'edge', id, side: at.part };
    else if (ids.includes(id)) drag.current = { kind: 'move', y, ids, moved: false };
  };
  const move = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    const { x, y } = local(e);
    if (!d) {
      // The pointer says what a drag would do.
      const at = hit(x, y);
      canvas.current!.style.cursor = !at ? 'default' : at.part === 'body' ? 'ns-resize' : 'ew-resize';
      return;
    }
    if (!frozen) return;
    if (d.kind === 'head') {
      player.setHead(tOf(x));
      draw();
    } else if (d.kind === 'move') {
      const by = (d.y - y) / rowH;
      if (!d.moved && Math.abs(d.y - y) < 3) return;
      d.moved = true;
      onDraft(shiftNotes(frozen, d.ids, e.altKey ? by : Math.round(by), !e.altKey));
    } else if (d.kind === 'edge') {
      onDraft(moveEdge(frozen, d.id, d.side, tOf(x)));
    } else {
      d.x1 = x;
      d.y1 = y;
      setBoxSel({ x0: d.x0, y0: d.y0, x1: x, y1: y });
      const [ta, tb] = [tOf(Math.min(d.x0, x)), tOf(Math.max(d.x0, x))];
      const [pa, pb] = [range.hi + 0.5 - (Math.max(d.y0, y) - RULER) / rowH, range.hi + 0.5 - (Math.min(d.y0, y) - RULER) / rowH];
      const inBox = frozen.notes.filter((n) => n.start < tb && n.end > ta && notePitch(n) > pa - 0.5 && notePitch(n) < pb + 0.5).map((n) => n.id);
      setChosen([...new Set([...d.add, ...inBox])]);
    }
  };
  const up = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    setBoxSel(null);
    if (!d || !frozen) return;
    const { x, y } = local(e);
    if (d.kind === 'move') {
      if (!d.moved) return onDraft(null);
      const by = (d.y - y) / rowH;
      onCommit(shiftNotes(frozen, d.ids, e.altKey ? by : Math.round(by), !e.altKey));
    } else if (d.kind === 'edge') onCommit(moveEdge(frozen, d.id, d.side, tOf(x)));
  };
  const dbl = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!edit) return;
    const { x, y } = local(e);
    const at = hit(x, y);
    if (!at) return;
    const next = splitNote(edit, at.note.id, tOf(x));
    if (next) onCommit(next);
  };
  const key = (e: React.KeyboardEvent) => {
    if (!edit) return;
    const ids = chosen.length ? chosen : [];
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && ids.length) {
      e.preventDefault();
      const sign = e.key === 'ArrowUp' ? 1 : -1;
      onCommit(shiftNotes(edit, ids, e.altKey ? sign * 0.05 : sign, !e.altKey));
    } else if ((e.key === 'a' || e.key === 'A') && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      setChosen(edit.notes.map((n) => n.id));
    } else if (e.key === ' ') {
      e.preventDefault();
      if (player.playing) player.stop();
      else void player.play();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      // The next or previous note chosen.
      const i = ids.length ? edit.notes.findIndex((n) => n.id === ids[ids.length - 1]) : -1;
      const j = Math.max(0, Math.min(edit.notes.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
      const n = edit.notes[j];
      if (n) {
        setChosen([n.id]);
        if (n.start < t0 || n.end > t0 + span) setView((v) => ({ ...v, t0: n.start - span * 0.2 }));
      }
    }
  };
  const wheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      const { x } = local(e);
      const at = tOf(x);
      const next = Math.max(0.25, Math.min(clip.length, span * (e.deltaY > 0 ? 1.25 : 0.8)));
      setView({ span: next, t0: at - ((at - t0) / span) * next });
      return;
    }
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
    if (d) setView((v) => ({ ...v, t0: t0 + (d / gw) * span }));
  };
  const zoom = (f: number) => {
    const mid = t0 + span / 2;
    const next = Math.max(0.25, Math.min(clip.length, span * f));
    setView({ span: next, t0: mid - next / 2 });
  };

  const scrollMax = Math.max(0, clip.length - span);
  return (
    <div className="pedit__main">
      <div ref={box} className="pedit__roll">
        <canvas
          ref={canvas}
          tabIndex={0}
          style={{ width: '100%', height: '100%' }}
          role="img"
          aria-label={`${edit?.notes.length ?? 0} notes. Drag a note up or down to move it; arrows move the chosen notes.`}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => {
            drag.current = null;
            setBoxSel(null);
            onDraft(null);
          }}
          onDoubleClick={dbl}
          onKeyDown={key}
          onWheel={wheel}
        />
        {boxSel && (
          <div
            className="pedit__box"
            style={{
              left: Math.min(boxSel.x0, boxSel.x1),
              top: Math.min(boxSel.y0, boxSel.y1),
              width: Math.abs(boxSel.x1 - boxSel.x0),
              height: Math.abs(boxSel.y1 - boxSel.y0),
            }}
          />
        )}
        {reading.state === 'reading' && (
          <div className="pedit__over" role="status">
            Reading the notes…
          </div>
        )}
        {reading.state === 'error' && (
          <div className="pedit__over pedit__err" role="alert">
            {reading.message}
          </div>
        )}
        {reading.state === 'done' && !edit?.notes.length && (
          <div className="pedit__over" role="status">
            No clear melody heard. Edit pitch is for a line of one note at a time: a vocal, a lead or a solo instrument.
          </div>
        )}
      </div>
      <div className="pedit__view">
        <input
          type="range"
          className="pedit__scroll"
          aria-label="Scroll"
          min={0}
          max={Math.max(1, Math.round(scrollMax * 100))}
          step={1}
          disabled={scrollMax <= 0}
          value={Math.round((t0 - clip.in) * 100)}
          onChange={(e) => setView((v) => ({ ...v, t0: clip.in + Number(e.target.value) / 100 }))}
        />
        <button
          className="btn btn--small"
          aria-label="Zoom out"
          title="Zoom out (Ctrl and the mouse wheel)"
          disabled={span >= clip.length - 1e-6}
          onClick={() => zoom(1.5)}
        >
          −
        </button>
        <button
          className="btn btn--small"
          aria-label="Zoom in"
          title="Zoom in (Ctrl and the mouse wheel)"
          disabled={span <= 0.26}
          onClick={() => zoom(1 / 1.5)}
        >
          +
        </button>
        <button
          className="btn btn--small"
          title="Show the whole clip"
          disabled={span >= clip.length - 1e-6}
          onClick={() => setView({ t0: clip.in, span: clip.length })}
        >
          Fit
        </button>
      </div>
    </div>
  );
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const k = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + k, y);
  g.arcTo(x + w, y, x + w, y + h, k);
  g.arcTo(x + w, y + h, x, y + h, k);
  g.arcTo(x, y + h, x, y, k);
  g.arcTo(x, y, x + w, y, k);
  g.closePath();
}
