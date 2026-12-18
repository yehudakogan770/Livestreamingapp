// Song mode: the whole song on a timeline. A row of blocks (one per part,
// as wide as its bars, colored by the kind of section) and under it a chord
// for every bar. Tap a block to change it, tap a chord to pick another, and
// play the song from the start or from the bar chosen.

import { useRequest } from '../app/requests';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SectionId, SongPart, Style } from '../model';
import { PART_COLOR, SECTIONS, barTicks } from '../model';
import { change, toast, useApp } from '../store/state';
import { transport } from '../play/transport';
import {
  addPart,
  duplicatePart,
  makePart,
  movePart,
  partStarts,
  removePart,
  sectionKind,
  barSlots,
  setBarChord,
  setPartBars,
  setPartChords,
  setPartSection,
  setPartTempo,
  songBars,
  songChords,
  songNotes,
  songOf,
  songSeconds,
  tempoSeconds,
} from '../app/song';
import { Resample } from './Resample';
import { download, fileName, renderSongMp3, renderSongStems, renderSongWav, saveSongMidi, stemsFileName } from '../app/files';
import { secondsToBars, songTime, type Snap } from '../app/audioTracks';
import { startAudioPlayback } from '../play/audioPlayback';
import { AudioLanes, AudioPanel, useAudioBars, type AudioSel } from './AudioTracks';
import { exactName, parseChart } from '../theory/chordSpec';
import { ChordPicker, ownChord } from './ChordPicker';
import { usePosition, stopAll } from './TopBar';
import * as I from './icons';
import { useCompactParts } from './layout';
import { sectionName } from './sectionNames';
import { openDialog } from './dialogs';
import { SongProgression } from './Helpers';
import { Clips } from './Clips';
import { setSongMode, useSongMode } from './songMode';
import { withSong } from '../app/clips';

/** Width of one bar on the timeline (a finger's width, at least). */
const BAR_W = 52;

/** A part's name on its block: "Main A", "Fill B", "Break", "Ending 1". */
const short = (id: SectionId) => sectionName(id);

/** Change the song (one undo step; `merge` joins quick repeats, like tapping + several times). */
function edit(fn: (song: SongPart[]) => SongPart[], merge?: string) {
  // Audio clips stay with the part they start in (app/clips.ts).
  change((s) => withSong(s, songOf(s), fn(songOf(s))), merge);
}

export function Song() {
  const { style } = useApp();
  const mode = useSongMode();
  if (!style) return null;
  return mode === 'clips' ? <Clips style={style} /> : <SongView style={style} />;
}

/** Timeline or Clips: the two ways the Song page shows the same song. */
export function SongModeSwitch() {
  const mode = useSongMode();
  return (
    <div className="song__seg song__mode" role="radiogroup" aria-label="Show the song as">
      <button className="btn" role="radio" aria-checked={mode === 'timeline'} aria-pressed={mode === 'timeline'} onClick={() => setSongMode('timeline')}>
        Timeline
      </button>
      <button className="btn" role="radio" aria-checked={mode === 'clips'} aria-pressed={mode === 'clips'} onClick={() => setSongMode('clips')}>
        Clips
      </button>
    </div>
  );
}

function SongView({ style }: { style: Style }) {
  const pos = usePosition();
  // The song shown: the style's own, or the one made from its sections until it is first changed.
  const song = useMemo(() => songOf(style), [style.song, style.sections, style.source]);
  const chords = useMemo(() => songChords(song, style.source), [song, style.source]);
  const [chart, setChart] = useState(false);
  const [prog, setProg] = useState(false);
  const starts = useMemo(() => partStarts(song), [song]);
  const total = songBars(song);
  const [sel, setSel] = useState(0);
  const [bar, setBar] = useState<number | null>(null);
  const [loop, setLoop] = useState(transport.loopSong);
  const [menu, setMenu] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  // The audio tracks: what is chosen on them, what clips snap to, and the spot tapped on a row (song seconds).
  const time = useMemo(() => songTime(style, song), [style.tempo, style.beatsPerBar, style.beatUnit, song]);
  const [audioSel, setAudioSel] = useState<AudioSel>(null);
  const [snap, setSnap] = useState<Snap>('beat');
  const [cursor, setCursor] = useState<number | null>(null);
  const laneBars = useAudioBars(style, time, total);
  useEffect(() => startAudioPlayback(), []);

  const index = Math.min(sel, Math.max(0, song.length - 1));
  const part = song[index];
  const playingSong = pos.state !== 'stopped' && pos.songBar !== undefined;
  const existing = SECTIONS.filter((s) => style.sections[s]);
  const [addWhich, setAddWhich] = useState<SectionId | ''>('');
  const toAdd = addWhich && style.sections[addWhich] ? addWhich : (existing.find((s) => sectionKind(s) === 'main') ?? existing[0]);

  useEffect(() => {
    transport.loopSong = loop;
  }, [loop]);

  /** Add a part after the chosen one: the section chosen to add (else a Main). */
  const addOne = () => {
    if (!toAdd) return;
    const at = song.length ? index + 1 : 0;
    edit((s) => addPart(s, makePart(style, toAdd), at));
    setSel(at);
  };
  // "Add a part to the song" (command search).
  useRequest('song:add', () => (toAdd ? addOne() : toast('Make a section first (under Make), then build the song from it.')));

  // While the song plays, keep the playhead in view.
  const headX = playingSong ? (pos.songBar ?? 0) * BAR_W : null;
  useEffect(() => {
    const el = scroller.current;
    if (!el || headX === null) return;
    if (headX < el.scrollLeft || headX > el.scrollLeft + el.clientWidth - BAR_W) el.scrollLeft = Math.max(0, headX - BAR_W);
  }, [headX]);

  const playFrom = (from: number) => {
    void transport.playSong(from);
  };
  const fromHere = bar ?? starts[index] ?? 0;
  const [resample, setResample] = useState(false);

  return (
    <div className="song">
      <div className="song__tools">
        <SongModeSwitch />
        {playingSong ? (
          <button className="btn btn--primary song__play" onClick={stopAll}>
            <I.Stop /> Stop
          </button>
        ) : (
          <button className="btn btn--primary song__play" disabled={!total} onClick={() => playFrom(0)}>
            <I.Play /> Play song
          </button>
        )}
        <button className="btn" disabled={!total} onClick={() => playFrom(fromHere)} title={`Play from bar ${fromHere + 1}`}>
          <I.Play /> From bar {fromHere + 1}
        </button>
        <button className="btn" aria-pressed={loop} onClick={() => setLoop(!loop)} title="Start again at the end">
          Loop
        </button>
        <span className="song__len">
          {total} bars · {formatTime(songSeconds(style, song))}
        </span>
        <button
          className="btn"
          disabled={!total}
          title="Turn a part or the whole mix into audio: a new audio track or a Sampler sound"
          onClick={() => setResample(true)}
        >
          Resample…
        </button>
        {resample && <Resample section={song[index]?.section} onClose={() => setResample(false)} />}
        <div className="song__export">
          <button className="btn" aria-haspopup="menu" aria-expanded={menu} disabled={!total} onClick={() => setMenu(!menu)}>
            <I.Download /> Export song
          </button>
          {menu && <ExportSong style={style} song={song} onClose={() => setMenu(false)} />}
        </div>
      </div>

      <div className="song__scroll" ref={scroller}>
        {song.length === 0 ? (
          <p className="hint song__empty">
            {existing.length ? 'Add a part below to start the song.' : 'Make a section first (under Make), then build the song from it.'}
          </p>
        ) : (
          <div className="song__lane" style={{ width: laneBars * BAR_W }}>
            <div className="song__ruler" aria-hidden="true">
              {Array.from({ length: total }, (_, b) => (
                <span key={b} style={{ width: BAR_W }}>
                  {b + 1}
                </span>
              ))}
            </div>
            <div className="song__parts" role="listbox" aria-label="Song parts">
              {song.map((p, i) => {
                const missing = !style.sections[p.section];
                return (
                  <button
                    key={p.id}
                    role="option"
                    aria-selected={i === index}
                    className="song__part"
                    data-kind={sectionKind(p.section)}
                    data-missing={missing}
                    style={{ width: p.bars * BAR_W }}
                    title={`${sectionName(p.section)}: ${p.bars} ${p.bars === 1 ? 'bar' : 'bars'}${missing ? ' (this section is empty)' : ''}`}
                    onClick={() => {
                      setSel(i);
                      setBar(null);
                      setAudioSel(null);
                    }}
                  >
                    <span>{short(p.section)}</span>
                    <small>
                      {p.bars} {p.bars === 1 ? 'bar' : 'bars'}
                      {p.tempo !== undefined && ` · ${p.tempo} BPM`}
                    </small>
                  </button>
                );
              })}
            </div>
            <div className="song__chords" role="group" aria-label="Chord of each bar">
              {chords.map((c, b) => {
                const own = ownChord(song, starts, b);
                const slots = own ? barSlots(own) : [];
                const label = slots.length > 1 ? slots.map((t) => (t === '.' ? '–' : t)).join(' ') : exactName(c);
                return (
                  <button
                    key={b}
                    className="song__chord"
                    data-own={!!own}
                    data-split={slots.length > 1}
                    aria-pressed={bar === b}
                    style={{ width: BAR_W }}
                    title={`Bar ${b + 1}: ${label}`}
                    aria-label={`Bar ${b + 1}: ${label}${own ? '' : ' (kept from before)'}`}
                    onClick={() => {
                      setChart(false);
                      setBar(bar === b ? null : b);
                      let at = starts.length - 1;
                      while (at > 0 && starts[at]! > b) at--;
                      setSel(Math.max(0, at));
                    }}
                  >
                    {slots.length > 1 ? slots.map((t, i) => <span key={i}>{t === '.' ? '–' : t}</span>) : exactName(c)}
                  </button>
                );
              })}
            </div>
            <Arrangement style={style} song={song} bars={total} />
            <AudioLanes
              style={style}
              song={song}
              time={time}
              barW={BAR_W}
              width={laneBars * BAR_W}
              sel={audioSel}
              snap={snap}
              cursor={cursor}
              onSelect={(s) => {
                setAudioSel(s);
                if (s) {
                  setBar(null);
                  setChart(false);
                }
              }}
              onCursor={setCursor}
              onSnap={setSnap}
            />
            {headX !== null && <div className="song__head" style={{ transform: `translateX(${headX}px)` }} aria-hidden="true" />}
          </div>
        )}
      </div>

      {bar !== null && bar < total ? (
        <ChordPicker key={bar} bar={bar} style={style} song={song} own={ownChord(song, starts, bar)} onClose={() => setBar(null)} />
      ) : chart && part ? (
        <ChartImport part={part} index={index} onClose={() => setChart(false)} />
      ) : prog && part ? (
        <SongProgression
          style={style}
          title={sectionName(part.section)}
          onClose={() => setProg(false)}
          onApply={(bars) => {
            edit((s) => setPartChords(s, index, bars));
            toast(`${bars.length} bars of chords, repeated over the part's ${Math.max(part.bars, bars.length)} bars.`);
            setProg(false);
          }}
        />
      ) : audioSel && style.audioTracks?.some((t) => t.id === audioSel.track) ? (
        <AudioPanel
          style={style}
          song={song}
          time={time}
          sel={audioSel}
          splitAt={playingSong && pos.songTick !== undefined ? tempoSeconds(time.map, pos.songTick) : cursor}
          fromBar={cursor !== null ? Math.min(Math.max(0, total - 1), Math.floor(secondsToBars(time, cursor) + 1e-9)) : fromHere}
          onSelect={setAudioSel}
        />
      ) : (
        <div className="song__edit">
          {part && (
            <>
              <div className="song__group">
                <select
                  className="input"
                  aria-label="Section this part plays"
                  value={part.section}
                  onChange={(e) => edit((s) => setPartSection(s, index, e.target.value as SectionId))}
                >
                  {SECTIONS.filter((s) => style.sections[s] || s === part.section).map((s) => (
                    <option key={s} value={s}>
                      {sectionName(s)}
                    </option>
                  ))}
                </select>
                <div className="song__stepper" role="group" aria-label="Bars">
                  <button
                    className="btn"
                    aria-label="One bar less"
                    disabled={part.bars <= 1}
                    onClick={() => edit((s) => setPartBars(s, index, part.bars - 1), `bars-${part.id}`)}
                  >
                    −
                  </button>
                  <span>
                    {part.bars} {part.bars === 1 ? 'bar' : 'bars'}
                  </span>
                  <button className="btn" aria-label="One bar more" onClick={() => edit((s) => setPartBars(s, index, part.bars + 1), `bars-${part.id}`)}>
                    +
                  </button>
                </div>
                <PartTempo part={part} index={index} styleTempo={style.tempo} />
              </div>
              <div className="song__group">
                <button
                  className="btn"
                  aria-label="Move left"
                  title="Move left"
                  disabled={index === 0}
                  onClick={() => {
                    edit((s) => movePart(s, index, -1));
                    setSel(index - 1);
                  }}
                >
                  <I.Back />
                </button>
                <button
                  className="btn"
                  aria-label="Move right"
                  title="Move right"
                  disabled={index >= song.length - 1}
                  onClick={() => {
                    edit((s) => movePart(s, index, 1));
                    setSel(index + 1);
                  }}
                >
                  <span className="song__flip">
                    <I.Back />
                  </span>
                </button>
                <button className="btn" title="Fill this part's chords from a chord chart" onClick={() => setChart(true)}>
                  Chord chart
                </button>
                <button className="btn" title="Fill this part's chords from a progression, by mood, in any key" onClick={() => setProg(true)}>
                  Progression
                </button>
                {style.sections[part.section] && (
                  <button
                    className="btn"
                    title={`Session players of ${sectionName(part.section)}: drummer, bass, keys and synth players, Simple to Complex, Soft to Loud`}
                    onClick={() => openDialog({ kind: 'players', section: part.section })}
                  >
                    Players
                  </button>
                )}
                <button
                  className="btn"
                  onClick={() => {
                    edit((s) => duplicatePart(s, index));
                    setSel(index + 1);
                  }}
                >
                  Duplicate
                </button>
                <button
                  className="btn"
                  aria-label="Remove part"
                  title="Remove part"
                  onClick={() => {
                    edit((s) => removePart(s, index));
                    setSel(Math.max(0, index - 1));
                  }}
                >
                  <I.Trash />
                </button>
              </div>
            </>
          )}
          <div className="song__group song__add">
            <select
              className="input"
              aria-label="Section to add"
              value={toAdd ?? ''}
              disabled={!existing.length}
              onChange={(e) => setAddWhich(e.target.value as SectionId)}
            >
              {existing.map((s) => (
                <option key={s} value={s}>
                  {sectionName(s)}
                </option>
              ))}
            </select>
            <button className="btn" disabled={!toAdd} onClick={addOne}>
              <I.Plus /> Add part
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The part's tempo: the style's until changed here (− and +, Shift by 10),
 * then its own, shown on its block; "Style tempo" puts it back.
 */
export function PartTempo({ part, index, styleTempo }: { part: SongPart; index: number; styleTempo: number }) {
  const own = part.tempo !== undefined;
  const tempo = part.tempo ?? styleTempo;
  const set = (v: number) => edit((s) => setPartTempo(s, index, v), `tempo-${part.id}`);
  return (
    <div className="song__stepper song__tempo" role="group" aria-label="Tempo of this part" data-own={own}>
      <button className="btn" aria-label="Slower" title="Slower (Shift: by 10)" disabled={tempo <= 30} onClick={(e) => set(tempo - (e.shiftKey ? 10 : 1))}>
        −
      </button>
      <span title={own ? 'This part has its own tempo' : 'This part plays at the style’s tempo'}>{tempo} BPM</span>
      <button className="btn" aria-label="Faster" title="Faster (Shift: by 10)" disabled={tempo >= 300} onClick={(e) => set(tempo + (e.shiftKey ? 10 : 1))}>
        +
      </button>
      {own && (
        <button
          className="btn btn--ghost song__tempoback"
          title="Play this part at the style's tempo again"
          onClick={() => edit((s) => setPartTempo(s, index, undefined))}
        >
          Style tempo
        </button>
      )}
    </div>
  );
}

/** Paste a chord chart ("| C | Am | F G | G7 |") to fill the chosen part's chords. */
function ChartImport({ part, index, onClose }: { part: SongPart; index: number; onClose: () => void }) {
  const [text, setText] = useState(() => (part.chords.some(Boolean) ? `| ${part.chords.map((c) => c || ' ').join(' | ')} |` : ''));
  const read = useMemo(() => parseChart(text), [text]);
  const bars = read.bars.length;
  return (
    <div className="song__picker song__chart" role="dialog" aria-label={`Chord chart for ${sectionName(part.section)}`}>
      <div className="song__pickhead">
        <strong>Chord chart: {sectionName(part.section)}</strong>
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn btn--primary"
          disabled={!bars}
          onClick={() => {
            edit((s) => setPartChords(s, index, read.bars));
            toast(
              bars < part.bars
                ? `${bars} ${bars === 1 ? 'bar' : 'bars'} of chords, repeated over the part's ${part.bars} bars.`
                : `${bars} bars of chords filled in.`,
            );
            onClose();
          }}
        >
          Fill chords
        </button>
      </div>
      <textarea
        className="input song__charttext"
        aria-label="Chord chart"
        rows={3}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        placeholder="| C | Am | F G | G7 |"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <p className="hint song__charthint">
        {bars
          ? `${bars} ${bars === 1 ? 'bar' : 'bars'}: ${read.bars
              .slice(0, 16)
              .map((b) => b || '–')
              .join(' | ')}${bars > 16 ? ' …' : ''}`
          : 'Bars between | marks, chords in a bar separated by spaces (two chords change on beat 3). Any chord name reads: Cmaj9, G13b9, F#m7b5, C/E. An empty bar keeps the chord; % repeats the bar before.'}
        {read.unread.length > 0 && <span className="song__bad"> Not read: {read.unread.slice(0, 6).join(', ')}</span>}
      </p>
    </div>
  );
}

export function ExportSong({ style, song, onClose }: { style: Style; song: SongPart[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [onClose]);
  const run = (fn: () => void | Promise<void>) => async () => {
    try {
      setBusy(true);
      await fn();
      onClose();
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') toast('Canceled.');
      else toast(e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div ref={ref} className="menu song__menu" role="menu">
      <button
        role="menuitem"
        disabled={busy}
        onClick={run(async () => {
          const blob = await renderSongWav(style, song);
          download(blob, fileName(style, ' (song).wav'), 'audio/wav');
        })}
      >
        Sound file (.wav)
        <span>The whole song with every chord, in high quality (48 kHz, 24-bit).</span>
      </button>
      {([320, 192] as const).map((kbps) => (
        <button
          key={kbps}
          role="menuitem"
          disabled={busy}
          onClick={run(async () => {
            const blob = await renderSongMp3(style, song, kbps);
            download(blob, fileName(style, ' (song).mp3'), 'audio/mpeg');
          })}
        >
          MP3 file, {kbps} kbps (.mp3)
          <span>
            {kbps === 320 ? 'The whole song at the best MP3 quality, for sharing and playing anywhere.' : 'The whole song in a smaller file, quick to send.'}
          </span>
        </button>
      ))}
      <button
        role="menuitem"
        disabled={busy}
        onClick={run(async () => {
          download(await renderSongStems(style, song), stemsFileName(style, true), 'application/zip');
        })}
      >
        Each part as its own file (.zip)
        <span>The full mix plus one sound file a part and an audio track, lined up, for mixing in other music apps.</span>
      </button>
      <button role="menuitem" disabled={busy} onClick={run(() => saveSongMidi(style, song))}>
        MIDI file (.mid)
        <span>The whole song, one track a part, for other music apps.</span>
      </button>
    </div>
  );
}

export function formatTime(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Every part across the whole song, one lane each in its color, under the chords; the lanes share the height there is. */
function Arrangement({ style, song, bars }: { style: Style; song: SongPart[]; bars: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const min = useCompactParts() ? 20 : 40;
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRoom(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const count = Math.max(1, style.tracks.length);
  const LANE = Math.max(min, Math.min(120, Math.floor(room / count)));
  const w = bars * BAR_W;
  const h = style.tracks.length * LANE;
  const notes = useMemo(() => songNotes(style, song), [style, song]);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    // Very long songs are drawn at screen resolution 1 to stay within canvas limits.
    const dpr = w * h > 4_000_000 ? 1 : Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const tpb = barTicks(style);
    const px = BAR_W / tpb;
    // Notes keep to a band in the middle of a tall lane, so they still read as a part.
    const pad = Math.max(4, (LANE - 56) / 2);
    style.tracks.forEach((t, i) => {
      const y0 = i * LANE;
      g.fillStyle = i % 2 ? '#1f1f23' : '#222226';
      g.fillRect(0, y0, w, LANE);
      const own = notes.filter((n) => n.track === t.id);
      if (!own.length) return;
      let lo = 127;
      let hi = 0;
      for (const n of own) {
        lo = Math.min(lo, n.pitch);
        hi = Math.max(hi, n.pitch);
      }
      const span = Math.max(12, hi - lo + 1);
      g.fillStyle = PART_COLOR[t.part];
      g.globalAlpha = t.mute ? 0.3 : 0.9;
      const thick = LANE >= 60 ? 3 : 2;
      for (const n of own) {
        const y = y0 + LANE - pad - ((n.pitch - lo) / span) * (LANE - pad * 2);
        g.fillRect(n.start * px, y - thick / 2, Math.max(1.5, n.length * px), thick);
      }
      g.globalAlpha = 1;
    });
    g.fillStyle = '#34343a';
    for (let b = 0; b <= bars; b++) g.fillRect(b * BAR_W, 0, 1, h);
  }, [notes, style, w, h, bars, LANE]);
  return (
    <div ref={box} className="song__arr" style={{ width: w, minHeight: count * min + 2 }}>
      <canvas ref={ref} style={{ width: w, height: h }} aria-label="Every part across the song" />
      <div className="song__arrnames" aria-hidden="true">
        {style.tracks.map((t) => (
          <span key={t.id} style={{ height: LANE, color: PART_COLOR[t.part] }}>
            {t.name}
          </span>
        ))}
      </div>
    </div>
  );
}
