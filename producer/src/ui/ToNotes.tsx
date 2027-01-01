// "Convert to notes" (Audio to MIDI): an audio clip on the song (a recorded
// take, an imported file, a stem) read as notes on this device, in a Worker
// (brain/notes), nothing uploaded. Melody reads a line of one note at a time
// (sung, hummed, whistled, a lead or a solo instrument), Chords a piano, pad
// or guitar part, Drums a drum loop or beatbox. The notes show before they
// are written; Listen plays them (with the clip); Write puts them on a new
// row over the song or on a part of a section, in one undo step.

import { useEffect, useMemo, useRef, useState } from 'react';
import { PART_NAMES, PPQ, SECTIONS, type AudioClip, type SectionId, type Style } from '../model';
import { change, getState, toast, useApp } from '../store/state';
import { clipEnd, clipStart, findClip, audioTracksOf, songTime, type SongTime } from '../app/audioTracks';
import { isWarped } from '../app/warp';
import { partAt, songOf, tempoSeconds, tempoTick } from '../app/song';
import { MAX_SONG_TRACKS, songTracksOf } from '../app/songTracks';
import { DEFAULT_PLACE, clipGrid, placeFound, rowVoice, sectionFit, writeNotes, type NotesTarget, type PlaceOptions, type SongNoteOut } from '../app/toNotes';
import { readNotesInWorker, NotesCancelled } from '../brain/notes/jobs';
import type { NotesFound, NotesMode } from '../brain/notes/read';
import { betterMode } from '../brain/notes/soundKind';
import { SCALE_NAMES, isMinorScale, type ScaleId } from '../theory/scales';
import { loadAudio } from '../play/audioBuffers';
import { transport } from '../play/transport';
import { masterBus } from '../play/masterBus';
import { sectionName } from './sectionNames';
import { setSongMode } from './songMode';
import { context, useCanvasSize } from './canvas';
import { Dialog } from './Dialog';
import './toNotes.css';

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const KIND_NAMES: Record<string, string> = { maj: '', min: 'm', '7': '7', maj7: 'maj7', min7: 'm7', dim: 'dim', sus4: 'sus4', m7b5: 'm7b5' };

export const MODES: { id: NotesMode; name: string; hint: string }[] = [
  { id: 'melody', name: 'Melody', hint: 'One note at a time: sung, hummed or whistled, a lead synth or a solo instrument.' },
  { id: 'chords', name: 'Chords', hint: 'A piano, pad or guitar playing chords: a chord on every beat it changes.' },
  { id: 'drums', name: 'Drums', hint: 'A drum loop or beatbox: kick, snare or clap and hi-hats on the drum part’s keys.' },
];

const QUANTIZE: { ticks: number; name: string }[] = [
  { ticks: 0, name: 'As played' },
  { ticks: PPQ / 2, name: '1/8' },
  { ticks: PPQ / 4, name: '1/16' },
  { ticks: PPQ / 8, name: '1/32' },
];

const DRUM_ROWS: { pitch: number; name: string }[] = [
  { pitch: 46, name: 'Open hat' },
  { pitch: 42, name: 'Hi-hat' },
  { pitch: 39, name: 'Clap' },
  { pitch: 38, name: 'Snare' },
  { pitch: 36, name: 'Kick' },
];

type Reading = { state: 'reading' } | { state: 'done'; found: NotesFound } | { state: 'error'; message: string };

/** The clip's audio, one channel, from where it begins to where it ends. */
export async function clipMono(clip: AudioClip): Promise<{ samples: Float32Array; rate: number } | null> {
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

/** The song's key, when its Scale lock is set (the chord model reads major and minor). */
function songKey(style: Style): { root: number; scale: 'major' | 'minor' } | null {
  const lock = style.scale;
  if (!lock) return null;
  return { root: ((lock.root % 12) + 12) % 12, scale: isMinorScale(lock.scale) ? 'minor' : 'major' };
}

export function ToNotes({ clipId, mode: firstMode, onClose }: { clipId: string; mode?: NotesMode; onClose: () => void }) {
  const { style } = useApp();
  const song = useMemo(() => (style ? songOf(style) : []), [style]);
  const time = useMemo(() => (style ? songTime(style, song) : null), [style, song]);
  const found0 = style ? findClip(audioTracksOf(style), clipId) : null;
  const clip = found0?.clip ?? null;
  const [mode, setMode] = useState<NotesMode>(firstMode ?? 'melody');
  const [readings, setReadings] = useState<Partial<Record<NotesMode, Reading>>>({});
  const [place, setPlace] = useState<PlaceOptions>(DEFAULT_PLACE);
  const [snapScale, setSnapScale] = useState(false);
  const reading = readings[mode];

  // Read the clip in the chosen mode (once a mode; the reading is kept while the dialog is open).
  const clipKey = clip ? `${clip.audio}:${clip.in}:${clip.length}:${clip.bar}:${clip.offset}:${JSON.stringify(clip.warp ?? null)}` : '';
  const jobs = useRef(new Map<string, AbortController>());
  useEffect(() => () => jobs.current.forEach((c) => c.abort()), []);
  useEffect(() => {
    if (!clip || !time || !style || readings[mode]) return;
    const ctl = new AbortController();
    jobs.current.set(mode, ctl);
    setReadings((r) => ({ ...r, [mode]: { state: 'reading' } }));
    void (async () => {
      try {
        const audio = await clipMono(clip);
        if (!audio) throw new Error('This clip’s audio is not on this device.');
        const g = clipGrid(time, clip);
        const found = await readNotesInWorker(
          { mode, samples: audio.samples, rate: audio.rate, grid: g.grid, phase: g.phase, barSteps: g.barSteps, key: songKey(style) },
          ctl.signal,
        );
        setReadings((r) => ({ ...r, [mode]: { state: 'done', found } }));
      } catch (e) {
        if (e instanceof NotesCancelled) return;
        setReadings((r) => ({ ...r, [mode]: { state: 'error', message: e instanceof Error ? e.message : 'The audio could not be read.' } }));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, clipKey]);
  // The clip changed (moved, trimmed): read it again.
  const lastKey = useRef(clipKey);
  useEffect(() => {
    if (lastKey.current === clipKey) return;
    lastKey.current = clipKey;
    jobs.current.forEach((c) => c.abort());
    setReadings({});
  }, [clipKey]);

  // The scale notes snap to: the Scale lock's, else the key the notes fit best.
  const found = reading?.state === 'done' ? reading.found : null;
  // The clip doesn't sound like what this mode reads: say so, and Write is not the main button.
  const better = found ? betterMode(mode, found.sound) : null;
  const scale = useMemo((): { root: number; scale: ScaleId } | null => {
    if (style?.scale) return { root: ((style.scale.root % 12) + 12) % 12, scale: style.scale.scale };
    if (found?.mode === 'melody' && found.key) return { root: found.key.root, scale: found.key.scale };
    return null;
  }, [style?.scale, found]);
  const notes = useMemo(
    () => (found && time && clip ? placeFound(found, time, clip, { ...place, scale: snapScale && mode === 'melody' ? scale : null }) : []),
    [found, time, clip, place, snapScale, scale, mode],
  );

  if (!style || !time || !clip) {
    return (
      <Dialog label="Convert to notes" onClose={onClose} className="dialog tonotes">
        <div className="tonotes__head">
          <h2>Convert to notes</h2>
          <button className="btn btn--small btn--ghost" onClick={onClose}>
            Done
          </button>
        </div>
        <p className="hint">Choose an audio clip on the song first.</p>
      </Dialog>
    );
  }

  return (
    <Dialog label="Convert to notes" onClose={onClose} className="dialog tonotes">
      <div className="tonotes__head">
        <h2>
          Convert to notes <span className="tonotes__clip">{clip.name}</span>
        </h2>
        <button className="btn btn--small btn--ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
      <div className="tonotes__modes" role="group" aria-label="What the clip plays">
        {MODES.map((m) => (
          <button key={m.id} className="btn" aria-pressed={mode === m.id} title={m.hint} onClick={() => setMode(m.id)}>
            {m.name}
          </button>
        ))}
        <span className="hint tonotes__modehint">{MODES.find((m) => m.id === mode)!.hint}</span>
      </div>
      {better && (
        <div className="tonotes__advice" role="status">
          <span>
            {better === 'drums'
              ? `This clip sounds like drums, not ${mode === 'chords' ? 'chords' : 'a melody'}. Try Drums.`
              : 'This clip sounds like a melody, not drums. Try Melody or Chords.'}
          </span>
          {(better === 'drums' ? (['drums'] as const) : (['melody', 'chords'] as const)).map((m) => (
            <button key={m} className="btn btn--small" onClick={() => setMode(m)}>
              {MODES.find((x) => x.id === m)!.name}
            </button>
          ))}
        </div>
      )}
      <Preview mode={mode} reading={reading} notes={notes} time={time} clip={clip} found={found} />
      <Options mode={mode} place={place} setPlace={setPlace} snapScale={snapScale} setSnapScale={setSnapScale} scale={scale} />
      <Write
        key={mode}
        style={style}
        time={time}
        clip={clip}
        mode={mode}
        notes={notes}
        ready={reading?.state === 'done'}
        advised={better !== null}
        section0={partAt(song, clip.bar) ? song[partAt(song, clip.bar)!.index]!.section : getState().ui.section}
        onDone={onClose}
      />
    </Dialog>
  );
}

// ---- The notes found ---------------------------------------------------------------------

function Preview({
  mode,
  reading,
  notes,
  time,
  clip,
  found,
}: {
  mode: NotesMode;
  reading: Reading | undefined;
  notes: readonly SongNoteOut[];
  time: SongTime;
  clip: AudioClip;
  found: NotesFound | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { w, h } = useCanvasSize(box);
  // The bars the clip covers.
  const a = tempoTick(time.map, clipStart(time, clip));
  const b = tempoTick(time.map, clipEnd(time, clip));
  const first = Math.floor(a / time.bar) * time.bar;
  const last = Math.max(first + time.bar, Math.ceil(b / time.bar) * time.bar);
  useEffect(() => {
    const g = context(canvas.current, w, h);
    if (!g) return;
    const css = getComputedStyle(box.current!);
    const ink = css.getPropertyValue('--ink-3') || '#74747d';
    const line = css.getPropertyValue('--line') || '#34343a';
    const accent = css.getPropertyValue('--accent-2') || '#de6aa8';
    g.clearRect(0, 0, w, h);
    const LABEL = mode === 'drums' ? 64 : 0;
    const x = (tick: number) => LABEL + ((tick - first) / (last - first)) * (w - LABEL);
    // Rows: the drum keys, or the pitches from the lowest note to the highest.
    let rowOf: (p: number) => number;
    let rows: number;
    if (mode === 'drums') {
      rows = DRUM_ROWS.length;
      rowOf = (p) => DRUM_ROWS.findIndex((r) => r.pitch === p);
      g.font = '11px system-ui, sans-serif';
      g.fillStyle = ink;
      g.textBaseline = 'middle';
      DRUM_ROWS.forEach((r, i) => g.fillText(r.name, 6, ((i + 0.5) * h) / rows));
    } else {
      const ps = notes.map((n) => n.pitch);
      const lo = ps.length ? Math.min(...ps) - 2 : 58;
      const hi = ps.length ? Math.max(...ps) + 2 : 70;
      rows = Math.max(12, hi - lo + 1);
      const top = lo + rows - 1;
      rowOf = (p) => top - p;
      // The C rows a little darker, so the octaves read.
      g.fillStyle = line;
      for (let p = lo; p <= top; p++) if (p % 12 === 0) g.fillRect(0, (rowOf(p) * h) / rows, w, h / rows);
    }
    const rh = h / rows;
    // Bar lines, and beat lines when there is room.
    const beat = time.bar / time.beats;
    for (let t = first; t <= last; t += beat) {
      const bar = (t - first) % time.bar === 0;
      if (!bar && (beat / (last - first)) * w < 10) continue;
      g.fillStyle = bar ? ink : line;
      g.globalAlpha = bar ? 0.6 : 1;
      g.fillRect(Math.round(x(t)), 0, 1, h);
    }
    g.globalAlpha = 1;
    g.fillStyle = accent;
    for (const n of notes) {
      const r = rowOf(n.pitch);
      if (r < 0 || r >= rows) continue;
      const nx = x(n.tick);
      const nw = Math.max(2, x(n.tick + n.length) - nx - 1);
      g.globalAlpha = 0.45 + (0.55 * n.velocity) / 127;
      g.fillRect(nx, r * rh + 1, mode === 'drums' ? Math.max(3, Math.min(nw, 8)) : nw, Math.max(2, rh - 2));
    }
    g.globalAlpha = 1;
  }, [w, h, notes, mode, first, last, time]);

  const chords = found?.mode === 'chords' ? found.chords : [];
  const names = chords
    .filter((c, i) => i === 0 || c.root !== chords[i - 1]!.root || c.kind !== chords[i - 1]!.kind)
    .map((c) => `${NOTE_NAMES[c.root]!}${KIND_NAMES[c.kind]!}${c.bass !== undefined ? '/' + NOTE_NAMES[c.bass]! : ''}`);
  return (
    <div className="tonotes__preview">
      <div ref={box} className="tonotes__roll">
        <canvas ref={canvas} style={{ width: '100%', height: '100%' }} aria-label={`${notes.length} notes found`} role="img" />
        {reading?.state === 'reading' && (
          <div className="tonotes__over" role="status">
            Reading the audio…
          </div>
        )}
        {reading?.state === 'error' && (
          <div className="tonotes__over tonotes__err" role="alert">
            {reading.message}
          </div>
        )}
        {reading?.state === 'done' && !notes.length && (
          <div className="tonotes__over" role="status">
            {mode === 'melody'
              ? 'No clear melody heard. Try Chords or Drums.'
              : mode === 'chords'
                ? 'No chords heard. Try Melody or Drums.'
                : 'No drum hits heard. Try Melody.'}
          </div>
        )}
      </div>
      <div className="tonotes__info">
        <span>
          {reading?.state === 'done'
            ? `${notes.length} ${mode === 'drums' ? (notes.length === 1 ? 'hit' : 'hits') : notes.length === 1 ? 'note' : 'notes'}, bars ${Math.floor(first / time.bar) + 1}–${Math.round(last / time.bar)}`
            : ' '}
        </span>
        {names.length > 0 && (
          <span className="tonotes__chords" title="The chords read">
            {names.slice(0, 16).join('  ')}
            {names.length > 16 ? ' …' : ''}
          </span>
        )}
      </div>
    </div>
  );
}

// ---- How they are written ------------------------------------------------------------------

function Options({
  mode,
  place,
  setPlace,
  snapScale,
  setSnapScale,
  scale,
}: {
  mode: NotesMode;
  place: PlaceOptions;
  setPlace: (p: PlaceOptions) => void;
  snapScale: boolean;
  setSnapScale: (v: boolean) => void;
  scale: { root: number; scale: ScaleId } | null;
}) {
  return (
    <div className="tonotes__opts">
      <label className="tonotes__field">
        <span>Quantize</span>
        <select className="input" value={place.quantize} onChange={(e) => setPlace({ ...place, quantize: Number(e.target.value) })}>
          {QUANTIZE.map((q) => (
            <option key={q.ticks} value={q.ticks}>
              {q.name}
            </option>
          ))}
        </select>
      </label>
      {mode === 'melody' && (
        <label className="tonotes__check" title={scale ? 'Move each note to the nearest note of the scale' : 'Too few notes to tell the key'}>
          <input type="checkbox" checked={snapScale && !!scale} disabled={!scale} onChange={(e) => setSnapScale(e.target.checked)} />
          <span>Snap to {scale ? `${NOTE_NAMES[scale.root]} ${SCALE_NAMES[scale.scale].toLowerCase()}` : 'the scale'}</span>
        </label>
      )}
      {mode !== 'drums' && (
        <label className="tonotes__field">
          <span>Octave</span>
          <select className="input" value={place.octave} onChange={(e) => setPlace({ ...place, octave: Number(e.target.value) })}>
            {[-2, -1, 0, 1, 2].map((o) => (
              <option key={o} value={o}>
                {o > 0 ? `+${o}` : o === 0 ? 'As heard' : `${o}`}
              </option>
            ))}
          </select>
        </label>
      )}
      {mode === 'chords' && (
        <label className="tonotes__check">
          <input type="checkbox" checked={place.bass} onChange={(e) => setPlace({ ...place, bass: e.target.checked })} />
          <span>Bass note under each chord</span>
        </label>
      )}
    </div>
  );
}

/** The sections, in the keyboard's order. */
function sectionsOf(style: Style): SectionId[] {
  return SECTIONS.filter((s) => style.sections[s]);
}

function Write({
  style,
  time,
  clip,
  mode,
  notes,
  ready,
  advised,
  section0,
  onDone,
}: {
  style: Style;
  time: SongTime;
  clip: AudioClip;
  mode: NotesMode;
  notes: readonly SongNoteOut[];
  ready: boolean;
  /** The clip sounds like another mode: Write is not the main button. */
  advised: boolean;
  section0: SectionId;
  onDone: () => void;
}) {
  const rowOk = mode !== 'drums' && songTracksOf(style).length < MAX_SONG_TRACKS;
  const drumTrack =
    style.tracks.find((t) => t.part.startsWith('rhythm') && !Object.values(style.sections).some((s) => s?.notes[t.id]?.length)) ??
    style.tracks.find((t) => t.part === 'rhythm1');
  const [target, setTarget] = useState<string>(rowOk ? 'row' : (drumTrack?.id ?? style.tracks[0]?.id ?? 'row'));
  const sections = sectionsOf(style);
  const [section, setSection] = useState<SectionId>(style.sections[section0] ? section0 : (sections[0] ?? 'mainA'));
  const [replace, setReplace] = useState(true);
  const [lengthen, setLengthen] = useState(true);
  const track = style.tracks.find((t) => t.id === target);
  const fit = track ? sectionFit(style, notes, section, time) : null;
  const had = track ? (style.sections[section]?.notes[track.id]?.length ?? 0) : 0;
  const rowName = `${clip.name.slice(0, 40)} notes`;

  const doWrite = () => {
    const t: NotesTarget = track ? { kind: 'part', track: track.id, section, replace, lengthen } : { kind: 'row', name: rowName, voice: rowVoice(mode) };
    let wrote = false;
    change((s) => {
      const next = writeNotes(s, notes, t, time);
      wrote = !!next;
      return next ?? s;
    });
    if (!wrote) {
      toast('Nothing to write there.');
      return;
    }
    const what = mode === 'drums' ? `${notes.length} ${notes.length === 1 ? 'hit' : 'hits'}` : `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`;
    if (track) toast(`${what} written to ${track.name || PART_NAMES[track.part]}, ${sectionName(section)}.`);
    else {
      // Rows over the song show in the Clips view.
      setSongMode('clips');
      toast(`${what} written to a new row over the song: ${rowName}.`);
    }
    onDone();
  };

  return (
    <div className="tonotes__write">
      <label className="tonotes__field">
        <span>Write to</span>
        <select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
          {rowOk && <option value="row">A new row over the song</option>}
          {style.tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name || PART_NAMES[t.part]}
              {t.name && t.name !== PART_NAMES[t.part] ? ` (${PART_NAMES[t.part]})` : ''}
            </option>
          ))}
        </select>
      </label>
      {track && (
        <>
          <label className="tonotes__field">
            <span>In</span>
            <select className="input" value={section} onChange={(e) => setSection(e.target.value as SectionId)}>
              {sections.map((s) => (
                <option key={s} value={s}>
                  {sectionName(s)}
                </option>
              ))}
            </select>
          </label>
          {had > 0 && (
            <label className="tonotes__check">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              <span>
                Replace its {had} {had === 1 ? 'note' : 'notes'} there
              </span>
            </label>
          )}
          {fit && fit.need > fit.bars && (
            <label className="tonotes__check" title={`${sectionName(section)} has ${fit.bars} ${fit.bars === 1 ? 'bar' : 'bars'}`}>
              <input type="checkbox" checked={lengthen} onChange={(e) => setLengthen(e.target.checked)} />
              <span>Lengthen to {Math.min(255, fit.need)} bars</span>
            </label>
          )}
        </>
      )}
      <span className="bar__grow" />
      <Listen style={style} time={time} clip={clip} notes={notes} voice={track?.voice ?? rowVoice(mode)} disabled={!ready || !notes.length} />
      <button className={advised ? 'btn' : 'btn btn--primary'} disabled={!ready || !notes.length} onClick={doWrite}>
        Write notes
      </button>
    </div>
  );
}

// ---- Listening --------------------------------------------------------------------------

let listenCount = 0;

/** Plays the notes found (and the clip under them, unless it is warped) from the clip's first bar. */
function Listen({
  style,
  time,
  clip,
  notes,
  voice,
  disabled,
}: {
  style: Style;
  time: SongTime;
  clip: AudioClip;
  notes: readonly SongNoteOut[];
  voice: string;
  disabled: boolean;
}) {
  const [on, setOn] = useState(false);
  const stopper = useRef<(() => void) | null>(null);
  useEffect(() => () => stopper.current?.(), []);
  useEffect(() => {
    stopper.current?.();
  }, [notes, voice]);
  const start = async () => {
    stopper.current?.();
    const engine = await transport.start();
    const ctx = transport.ctx;
    if (!ctx) return;
    await Promise.race([engine.ready([voice]), new Promise((r) => setTimeout(r, 4000))]);
    const ch = `__tonotes${++listenCount}`;
    engine.mix(ch, { volume: 0.85, pan: 0, reverb: 0.1, mute: false });
    const first = notes.length ? Math.floor(Math.min(notes[0]!.tick, tempoTick(time.map, clipStart(time, clip))) / time.bar) * time.bar : 0;
    const zero = tempoSeconds(time.map, first);
    const t0 = ctx.currentTime + 0.08;
    for (const n of notes) {
      const a = tempoSeconds(time.map, n.tick) - zero;
      const d = tempoSeconds(time.map, n.tick + n.length) - zero - a;
      engine.play(ch, voice, n.pitch, n.velocity, t0 + a, Math.max(0.05, d));
    }
    // The clip itself, quieter, where the song plays it.
    let src: AudioBufferSourceNode | null = null;
    const loaded = !isWarped(clip) && !clip.pitch ? await loadAudio(clip.audio) : null;
    if (loaded) {
      src = ctx.createBufferSource();
      src.buffer = loaded.buffer;
      const gain = ctx.createGain();
      gain.gain.value = 0.5;
      src.connect(gain).connect(masterBus.input(ctx));
      src.start(t0 + clipStart(time, clip) - zero, clip.in, clip.length);
    }
    const end = Math.max(
      tempoSeconds(
        time.map,
        notes.reduce((m, n) => Math.max(m, n.tick + n.length), first),
      ) - zero,
      clipEnd(time, clip) - zero,
    );
    const timer = setTimeout(() => stop(), (end + 0.4) * 1000);
    const stop = () => {
      clearTimeout(timer);
      engine.mix(ch, { volume: 0, pan: 0, reverb: 0, mute: true });
      try {
        src?.stop();
      } catch {
        // Already stopped.
      }
      stopper.current = null;
      setOn(false);
    };
    stopper.current = stop;
    setOn(true);
  };
  void style;
  return (
    <button
      className="btn"
      aria-pressed={on}
      disabled={disabled}
      onClick={() => (on ? stopper.current?.() : void start())}
      title="Hear the notes with the clip"
    >
      {on ? 'Stop' : 'Listen'}
    </button>
  );
}
