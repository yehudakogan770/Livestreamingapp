// "Replace drums" (a drum replacer, like Logic's Drum Replacer or Slate
// Trigger): a drum clip on the song (a loop, or the drums stem from the stem
// splitter) read on this device for every kick, snare or clap and hat hit, to
// the sample and with its loudness (brain/notes/drumReplace.ts, in a Worker).
// The hits show on a small timeline per row with each row's threshold, so
// what will play is plain to see. Then:
//   Replace      the chosen kits play on the hits, the clip is muted;
//   Layer        the same, under the clip, each row at its own level;
//   Write notes  the hits go to a drum part, as played or quantized.
// Each is one undo step, nothing is lost (the clip stays), and the new rows
// play in the song and every export (app/drumReplace.ts).

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PART_NAMES, PPQ, SECTIONS, type AudioClip, type SectionId, type Style } from '../model';
import { change, getState, toast, useApp } from '../store/state';
import { audioTracksOf, clipEnd, clipStart, findClip, songTime, type SongTime } from '../app/audioTracks';
import { isWarped } from '../app/warp';
import { partAt, songOf, tempoSeconds, tempoTick } from '../app/song';
import { clipGrid, writeNotes, type SongNoteOut } from '../app/toNotes';
import {
  ROW_KEYS,
  ROW_NAMES,
  applyReplace,
  defaultSettings,
  partNotes,
  roomFor,
  rowNotes,
  rowsToAdd,
  triggered,
  type ReplaceMode,
  type ReplaceSettings,
  type RowSettings,
} from '../app/drumReplace';
import type { DrumsRead } from '../brain/notes/drumReplace';
import { QUIETEST, REPLACE_ROWS, type ReplaceRow } from '../brain/notes/replaceRows';
import { NotesCancelled, readDrumHitsInWorker } from '../brain/notes/jobs';
import { FALLBACK_KIT, soundDef } from '../audio/bank';
import { loadAudio } from '../play/audioBuffers';
import { transport } from '../play/transport';
import { masterBus } from '../play/masterBus';
import { clipMono } from './ToNotes';
import { SoundPicker, useSoundName } from './SoundPicker';
import { sectionName } from './sectionNames';
import { setSongMode } from './songMode';
import { context, useCanvasSize } from './canvas';
import { Dialog } from './Dialog';
import './replaceDrums.css';

export const REPLACE_MODES: { id: ReplaceMode; name: string; hint: string }[] = [
  { id: 'replace', name: 'Replace', hint: 'The chosen kits play on the hits; the clip is muted (it stays on its row).' },
  { id: 'layer', name: 'Layer', hint: 'The chosen kits play under the clip, each row at its own level.' },
  { id: 'notes', name: 'Write notes', hint: 'The hits go to a drum part as notes, as played or on the grid.' },
];

const QUANTIZE: { ticks: number; name: string }[] = [
  { ticks: 0, name: 'As played' },
  { ticks: PPQ / 2, name: '1/8' },
  { ticks: PPQ / 4, name: '1/16' },
  { ticks: PPQ / 8, name: '1/32' },
];

type Reading = { state: 'reading' } | { state: 'done'; read: DrumsRead } | { state: 'error'; message: string };

/** The kit the song's drums play (the first rhythm part's), else the standard kit. */
function songKit(style: Style): string {
  const t = style.tracks.find((x) => x.part.startsWith('rhythm') && soundDef(x.voice)?.drums);
  return t?.voice ?? FALLBACK_KIT;
}

export function ReplaceDrums({ clipId, onClose }: { clipId: string; onClose: () => void }) {
  const { style } = useApp();
  const song = useMemo(() => (style ? songOf(style) : []), [style]);
  const time = useMemo(() => (style ? songTime(style, song) : null), [style, song]);
  const clip = style ? (findClip(audioTracksOf(style), clipId)?.clip ?? null) : null;
  const [mode, setMode] = useState<ReplaceMode>('replace');
  const [reading, setReading] = useState<Reading>({ state: 'reading' });
  const [settings, setSettings] = useState<ReplaceSettings>(() => defaultSettings(style ? songKit(style) : FALLBACK_KIT));

  // Read the clip (again when it is moved, trimmed or warped: its audio from `in` to its end).
  const clipKey = clip ? `${clip.audio}:${clip.in}:${clip.length}` : '';
  useEffect(() => {
    if (!clip) return;
    const ctl = new AbortController();
    setReading({ state: 'reading' });
    void (async () => {
      try {
        const audio = await clipMono(clip);
        if (!audio) throw new Error('This clip’s audio is not on this device.');
        const read = await readDrumHitsInWorker(audio.samples, audio.rate, ctl.signal);
        setReading({ state: 'done', read });
      } catch (e) {
        if (e instanceof NotesCancelled) return;
        setReading({ state: 'error', message: e instanceof Error ? e.message : 'The audio could not be read.' });
      }
    })();
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipKey]);

  if (!style || !time || !clip) {
    return (
      <Dialog label="Replace drums" onClose={onClose} className="dialog repdrums">
        <div className="repdrums__head">
          <h2>Replace drums</h2>
          <button className="btn btn--small btn--ghost" onClick={onClose}>
            Done
          </button>
        </div>
        <p className="hint">Choose an audio clip of drums on the song first.</p>
      </Dialog>
    );
  }
  const read = reading.state === 'done' ? reading.read : null;
  const hits = read?.hits ?? [];
  const setRow = (row: ReplaceRow, patch: Partial<RowSettings>) => setSettings((s) => ({ ...s, [row]: { ...s[row], ...patch } }));
  const notDrums = read && read.sound !== 'drums';

  return (
    <Dialog label="Replace drums" onClose={onClose} className="dialog repdrums">
      <div className="repdrums__head">
        <h2>
          Replace drums <span className="repdrums__clip">{clip.name}</span>
        </h2>
        <button className="btn btn--small btn--ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
      <div className="repdrums__modes" role="group" aria-label="What to do with the hits">
        {REPLACE_MODES.map((m) => (
          <button key={m.id} className="btn" aria-pressed={mode === m.id} title={m.hint} onClick={() => setMode(m.id)}>
            {m.name}
          </button>
        ))}
        <span className="hint repdrums__modehint">{REPLACE_MODES.find((m) => m.id === mode)!.hint}</span>
      </div>
      {notDrums && (
        <div className="repdrums__advice" role="status">
          {read.sound === 'tonal'
            ? 'This clip sounds like notes, not drums: few hits will be right. Replace drums reads a drum loop or a drums stem.'
            : 'This clip has more than drums in it. For cleaner hits, split it into stems first and replace the drums stem.'}
        </div>
      )}
      <Lanes reading={reading} settings={settings} time={time} clip={clip} />
      <div className="repdrums__rows" data-mode={mode}>
        {REPLACE_ROWS.map((row) => (
          <Row
            key={row}
            row={row}
            s={settings[row]}
            count={triggered(hits, row, settings[row]).length}
            all={hits.filter((h) => h.row === row).length}
            mode={mode}
            set={(p) => setRow(row, p)}
          />
        ))}
      </div>
      <Act style={style} time={time} clip={clip} mode={mode} read={read} settings={settings} advised={!!notDrums} onDone={onClose} />
    </Dialog>
  );
}

// ---- The hits, row by row --------------------------------------------------------------------

function Lanes({ reading, settings, time, clip }: { reading: Reading; settings: ReplaceSettings; time: SongTime; clip: AudioClip }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { w, h } = useCanvasSize(box);
  const read = reading.state === 'done' ? reading.read : null;
  const grid = useMemo(() => clipGrid(time, clip), [time, clip]);
  useEffect(() => {
    const g = context(canvas.current, w, h);
    if (!g) return;
    const css = getComputedStyle(box.current!);
    const ink = css.getPropertyValue('--ink-3') || '#74747d';
    const ink2 = css.getPropertyValue('--ink-2') || '#a0a0a8';
    const line = css.getPropertyValue('--line') || '#34343a';
    const accent = css.getPropertyValue('--accent-2') || '#de6aa8';
    g.clearRect(0, 0, w, h);
    const LABEL = 92;
    const len = Math.max(0.05, clip.length);
    const x = (sec: number) => LABEL + (sec / len) * (w - LABEL - 4);
    const rows = REPLACE_ROWS.length;
    const rh = h / rows;
    // Beats (and bars, stronger) of the song over the clip.
    grid.grid.forEach((sec, i) => {
      if (sec < 0 || sec > len || i % 4) return;
      const bar = (grid.phase + i) % grid.barSteps === 0;
      g.fillStyle = bar ? ink : line;
      g.globalAlpha = bar ? 0.6 : 1;
      g.fillRect(Math.round(x(sec)), 0, 1, h);
    });
    g.globalAlpha = 1;
    g.font = '12px system-ui, sans-serif';
    g.textBaseline = 'middle';
    REPLACE_ROWS.forEach((row, r) => {
      const top = r * rh;
      if (r > 0) {
        g.fillStyle = line;
        g.fillRect(0, Math.round(top), w, 1);
      }
      g.fillStyle = ink2;
      g.fillText(ROW_NAMES[row], 8, top + rh / 2);
      const s = settings[row];
      // Level → height: the row's loudest fills the lane, QUIETEST is its floor.
      const y = (db: number) => top + rh - 3 - ((db - QUIETEST) / -QUIETEST) * (rh - 8);
      // The threshold.
      g.fillStyle = ink;
      g.globalAlpha = s.on ? 0.9 : 0.4;
      g.fillRect(LABEL, Math.round(y(s.threshold)), w - LABEL, 1);
      for (const hit of read?.hits ?? []) {
        if (hit.row !== row) continue;
        const on = s.on && hit.level >= s.threshold;
        g.fillStyle = on ? accent : ink;
        g.globalAlpha = on ? 1 : 0.45;
        const hx = Math.round(x(hit.at));
        const hy = y(hit.level);
        g.fillRect(hx, hy, 2, top + rh - 3 - hy);
      }
      g.globalAlpha = 1;
    });
  }, [w, h, read, settings, grid, clip.length]);
  const a = tempoTick(time.map, clipStart(time, clip));
  const b = tempoTick(time.map, clipEnd(time, clip));
  return (
    <div className="repdrums__preview">
      <div ref={box} className="repdrums__lanes">
        <canvas ref={canvas} style={{ width: '100%', height: '100%' }} role="img" aria-label={read ? `${read.hits.length} drum hits found` : 'Drum hits'} />
        {reading.state === 'reading' && (
          <div className="repdrums__over" role="status">
            Finding the hits…
          </div>
        )}
        {reading.state === 'error' && (
          <div className="repdrums__over repdrums__err" role="alert">
            {reading.message}
          </div>
        )}
        {read && !read.hits.length && (
          <div className="repdrums__over" role="status">
            No drum hits heard in this clip.
          </div>
        )}
      </div>
      <div className="repdrums__info">
        <span>
          {read
            ? `${read.hits.length} ${read.hits.length === 1 ? 'hit' : 'hits'} found, each to the sample; bars ${Math.floor(a / time.bar) + 1}–${Math.max(Math.floor(a / time.bar) + 1, Math.ceil(b / time.bar))}`
            : ' '}
        </span>
        <span>Taller is louder; hits over a row’s line play.</span>
      </div>
    </div>
  );
}

function Row({
  row,
  s,
  count,
  all,
  mode,
  set,
}: {
  row: ReplaceRow;
  s: RowSettings;
  count: number;
  all: number;
  mode: ReplaceMode;
  set: (p: Partial<RowSettings>) => void;
}) {
  const [picking, setPicking] = useState(false);
  const kitName = useSoundName(s.kit);
  const sounds = mode !== 'notes';
  return (
    <div className="repdrums__row">
      <label className="repdrums__on" title={`Use the ${ROW_NAMES[row].toLowerCase()} hits`}>
        <input type="checkbox" checked={s.on} onChange={(e) => set({ on: e.target.checked })} />
        <span>{ROW_NAMES[row]}</span>
        <span className="repdrums__count" title={`${count} of ${all} hits over the line`}>
          {count}/{all}
        </span>
      </label>
      {sounds && (
        <>
          <button className="btn repdrums__kit" disabled={!s.on} title="Choose the kit this row plays" onClick={() => setPicking(true)}>
            {kitName}
          </button>
          <select
            className="input repdrums__key"
            aria-label={`${ROW_NAMES[row]} sound`}
            disabled={!s.on}
            value={s.key}
            onChange={(e) => set({ key: Number(e.target.value) })}
          >
            {ROW_KEYS[row].map((k) => (
              <option key={k.key} value={k.key}>
                {k.name}
              </option>
            ))}
          </select>
        </>
      )}
      <label className="repdrums__slider" title="Hits quieter than this (under the row’s loudest) are left out">
        <span>Threshold</span>
        <input
          type="range"
          min={QUIETEST}
          max={0}
          step={1}
          value={s.threshold}
          disabled={!s.on}
          aria-label={`${ROW_NAMES[row]} threshold`}
          onChange={(e) => set({ threshold: Number(e.target.value) })}
        />
        <span className="repdrums__val">{s.threshold} dB</span>
      </label>
      {sounds && (
        <label className="repdrums__slider" title={mode === 'layer' ? 'How loud the new sounds are under the clip' : 'How loud the new sounds are'}>
          <span>{mode === 'layer' ? 'Mix' : 'Level'}</span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(s.level * 100)}
            disabled={!s.on}
            aria-label={`${ROW_NAMES[row]} ${mode === 'layer' ? 'mix' : 'level'}`}
            onChange={(e) => set({ level: Number(e.target.value) / 100 })}
          />
          <span className="repdrums__val">{Math.round(s.level * 100)}%</span>
        </label>
      )}
      {picking &&
        createPortal(
          <SoundPicker
            value={s.kit}
            drums
            onPick={(id) => {
              if (soundDef(id)?.drums) set({ kit: id });
              else toast('Choose a drum kit for this row.');
            }}
            onClose={() => setPicking(false)}
          />,
          document.body,
        )}
    </div>
  );
}

// ---- Doing it ---------------------------------------------------------------------------------

function sectionsOf(style: Style): SectionId[] {
  return SECTIONS.filter((s) => style.sections[s]);
}

function Act({
  style,
  time,
  clip,
  mode,
  read,
  settings,
  advised,
  onDone,
}: {
  style: Style;
  time: SongTime;
  clip: AudioClip;
  mode: ReplaceMode;
  read: DrumsRead | null;
  settings: ReplaceSettings;
  advised: boolean;
  onDone: () => void;
}) {
  const hits = read?.hits ?? [];
  const rows = rowsToAdd(hits, settings);
  const room = roomFor(style, rows.length);
  const drumTracks = style.tracks.filter((t) => t.part.startsWith('rhythm'));
  const tracks = drumTracks.length ? drumTracks : style.tracks;
  const [target, setTarget] = useState(tracks[0]?.id ?? '');
  const sections = sectionsOf(style);
  const song = songOf(style);
  const at = partAt(song, clip.bar);
  const section0 = at ? song[at.index]!.section : getState().ui.section;
  const [section, setSection] = useState<SectionId>(style.sections[section0] ? section0 : (sections[0] ?? 'mainA'));
  const [quantize, setQuantize] = useState(0);
  const [replace, setReplace] = useState(true);
  const track = style.tracks.find((t) => t.id === target);
  const had = track ? (style.sections[section]?.notes[track.id]?.length ?? 0) : 0;
  const notes = useMemo(() => partNotes(time, clip, hits, settings, quantize), [time, clip, hits, settings, quantize]);
  const count = mode === 'notes' ? notes.length : rows.reduce((n, r) => n + triggered(hits, r, settings[r]).length, 0);
  const ready = !!read && count > 0 && (mode === 'notes' ? !!track : room);

  const doIt = () => {
    if (mode === 'notes') {
      if (!track) return;
      let wrote = false;
      change((s) => {
        const next = writeNotes(s, notes, { kind: 'part', track: track.id, section, replace, lengthen: true }, time);
        wrote = !!next;
        return next ?? s;
      });
      if (!wrote) toast('Nothing to write there.');
      else {
        toast(`${notes.length} ${notes.length === 1 ? 'hit' : 'hits'} written to ${track.name || PART_NAMES[track.part]}, ${sectionName(section)}.`);
        onDone();
      }
      return;
    }
    let done: ReturnType<typeof applyReplace> = null;
    change((s) => {
      done = applyReplace(s, clip.id, time, hits, settings, mode);
      return done?.style ?? s;
    });
    const r = done as ReturnType<typeof applyReplace>;
    if (!r) {
      toast('No hits to play on the song here.');
      return;
    }
    const n = Object.values(r.written).reduce((a, b) => a + (b ?? 0), 0);
    const made = Object.keys(r.written).length;
    setSongMode('clips');
    toast(
      mode === 'replace'
        ? `${n} ${n === 1 ? 'hit' : 'hits'} on ${made} new ${made === 1 ? 'row' : 'rows'} over the song; the clip is muted (Undo puts it back).`
        : `${n} ${n === 1 ? 'hit' : 'hits'} layered under the clip on ${made} new ${made === 1 ? 'row' : 'rows'} over the song.`,
    );
    onDone();
  };

  return (
    <div className="repdrums__act">
      {mode === 'notes' && (
        <>
          <label className="repdrums__field">
            <span>Write to</span>
            <select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
              {tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name || PART_NAMES[t.part]}
                </option>
              ))}
            </select>
          </label>
          <label className="repdrums__field">
            <span>In</span>
            <select className="input" value={section} onChange={(e) => setSection(e.target.value as SectionId)}>
              {sections.map((s) => (
                <option key={s} value={s}>
                  {sectionName(s)}
                </option>
              ))}
            </select>
          </label>
          <label className="repdrums__field">
            <span>Quantize</span>
            <select className="input" value={quantize} onChange={(e) => setQuantize(Number(e.target.value))}>
              {QUANTIZE.map((q) => (
                <option key={q.ticks} value={q.ticks}>
                  {q.name}
                </option>
              ))}
            </select>
          </label>
          {had > 0 && (
            <label className="repdrums__check">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              <span>
                Replace its {had} {had === 1 ? 'note' : 'notes'}
              </span>
            </label>
          )}
        </>
      )}
      {mode !== 'notes' && !room && <span className="repdrums__warn">The song has no room for {rows.length} more rows. Delete a row over the song first.</span>}
      <span className="bar__grow" />
      <Listen
        time={time}
        clip={clip}
        mode={mode}
        read={read}
        settings={settings}
        notes={notes}
        voice={track?.voice ?? FALLBACK_KIT}
        disabled={!read || count === 0}
      />
      <button className={advised ? 'btn' : 'btn btn--primary'} disabled={!ready} onClick={doIt}>
        {mode === 'replace'
          ? `Replace ${count} ${count === 1 ? 'hit' : 'hits'}`
          : mode === 'layer'
            ? `Layer ${count} ${count === 1 ? 'hit' : 'hits'}`
            : 'Write notes'}
      </button>
    </div>
  );
}

// ---- Listening ----------------------------------------------------------------------------------

let listenCount = 0;

/** Plays what the choice makes, from the clip's first bar: the new sounds, and the clip under them (Layer, Write notes) unless it is warped. */
function Listen({
  time,
  clip,
  mode,
  read,
  settings,
  notes,
  voice,
  disabled,
}: {
  time: SongTime;
  clip: AudioClip;
  mode: ReplaceMode;
  read: DrumsRead | null;
  settings: ReplaceSettings;
  notes: readonly SongNoteOut[];
  voice: string;
  disabled: boolean;
}) {
  const [on, setOn] = useState(false);
  const stopper = useRef<(() => void) | null>(null);
  useEffect(() => () => stopper.current?.(), []);
  useEffect(() => {
    stopper.current?.();
  }, [settings, mode, notes]);
  const start = async () => {
    stopper.current?.();
    const engine = await transport.start();
    const ctx = transport.ctx;
    if (!ctx || !read) return;
    // What plays: a channel per row (its kit and level), or the part's notes on its kit.
    const plays: { voice: string; level: number; notes: SongNoteOut[] }[] =
      mode === 'notes'
        ? [{ voice, level: 0.8, notes: [...notes] }]
        : rowsToAdd(read.hits, settings).map((r) => ({
            voice: settings[r].kit,
            level: settings[r].level,
            notes: rowNotes(time, clip, read.hits, r, settings[r]),
          }));
    await Promise.race([engine.ready(plays.map((p) => p.voice)), new Promise((r) => setTimeout(r, 4000))]);
    const first = Math.floor(tempoTick(time.map, clipStart(time, clip)) / time.bar) * time.bar;
    const zero = tempoSeconds(time.map, first);
    const t0 = ctx.currentTime + 0.08;
    const chans: string[] = [];
    for (const p of plays) {
      const ch = `__repdrums${++listenCount}`;
      chans.push(ch);
      engine.mix(ch, { volume: p.level, pan: 0, reverb: 0, mute: false });
      for (const n of p.notes) engine.play(ch, p.voice, n.pitch, n.velocity, t0 + tempoSeconds(time.map, n.tick) - zero, 0.1);
    }
    // The clip under them (muted for Replace).
    let src: AudioBufferSourceNode | null = null;
    const loaded = mode !== 'replace' && !isWarped(clip) && !clip.pitch ? await loadAudio(clip.audio) : null;
    if (loaded) {
      src = ctx.createBufferSource();
      src.buffer = loaded.buffer;
      const gain = ctx.createGain();
      gain.gain.value = mode === 'layer' ? 0.8 : 0.5;
      src.connect(gain).connect(masterBus.input(ctx));
      src.start(t0 + clipStart(time, clip) - zero, clip.in, clip.length);
    }
    const end = clipEnd(time, clip) - zero;
    const timer = setTimeout(() => stop(), (end + 0.6) * 1000);
    const stop = () => {
      clearTimeout(timer);
      for (const ch of chans) engine.mix(ch, { volume: 0, pan: 0, reverb: 0, mute: true });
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
  return (
    <button
      className="btn"
      aria-pressed={on}
      disabled={disabled}
      onClick={() => (on ? stopper.current?.() : void start())}
      title="Hear the result from the clip’s first bar"
    >
      {on ? 'Stop' : 'Listen'}
    </button>
  );
}
