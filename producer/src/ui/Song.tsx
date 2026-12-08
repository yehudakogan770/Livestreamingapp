// Song mode: the whole song on a timeline. A row of blocks (one per part,
// as wide as its bars, colored by the kind of section) and under it a chord
// for every bar. Tap a block to change it, tap a chord to pick another, and
// play the song from the start or from the bar chosen.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChordType, SectionId, SongPart, Style } from '../model';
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
  setBarChord,
  setPartBars,
  setPartSection,
  songBars,
  songChords,
  songNotes,
  songOf,
} from '../app/song';
import { download, fileName, renderSongWav, saveSongMidi } from '../app/files';
import { NOTE_NAMES, chordName } from '../theory/chords';
import { usePosition, stopAll } from './TopBar';
import * as I from './icons';
import { useCompactParts } from './layout';
import { sectionName } from './sectionNames';

/** Width of one bar on the timeline (a finger's width, at least). */
const BAR_W = 52;

/** The chord types offered in the picker, as a chart writes them. */
const TYPES: { type: ChordType; label: string }[] = [
  { type: 'maj', label: 'Major' },
  { type: 'min', label: 'Minor' },
  { type: '7', label: '7' },
  { type: 'maj7', label: 'maj7' },
  { type: 'min7', label: 'm7' },
  { type: 'sus4', label: 'sus4' },
  { type: 'dim', label: 'dim' },
  { type: 'add9', label: 'add9' },
];

/** A part's name on its block: "Main A", "Fill B", "Break", "Ending 1". */
const short = (id: SectionId) => sectionName(id);

/** Change the song (one undo step; `merge` joins quick repeats, like tapping + several times). */
function edit(fn: (song: SongPart[]) => SongPart[], merge?: string) {
  change((s) => ({ ...s, song: fn(songOf(s)) }), merge);
}

export function Song() {
  const { style } = useApp();
  if (!style) return null;
  return <SongView style={style} />;
}

function SongView({ style }: { style: Style }) {
  const pos = usePosition();
  // The song shown: the style's own, or the one made from its sections until it is first changed.
  const song = useMemo(() => songOf(style), [style.song, style.sections, style.source]);
  const chords = useMemo(() => songChords(song, style.source), [song, style.source]);
  const starts = useMemo(() => partStarts(song), [song]);
  const total = songBars(song);
  const [sel, setSel] = useState(0);
  const [bar, setBar] = useState<number | null>(null);
  const [loop, setLoop] = useState(transport.loopSong);
  const [menu, setMenu] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const index = Math.min(sel, Math.max(0, song.length - 1));
  const part = song[index];
  const playingSong = pos.state !== 'stopped' && pos.songBar !== undefined;
  const existing = SECTIONS.filter((s) => style.sections[s]);
  const [addWhich, setAddWhich] = useState<SectionId | ''>('');
  const toAdd = addWhich && style.sections[addWhich] ? addWhich : (existing.find((s) => sectionKind(s) === 'main') ?? existing[0]);

  useEffect(() => {
    transport.loopSong = loop;
  }, [loop]);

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

  return (
    <div className="song">
      <div className="song__tools">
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
          {total} bars · {formatTime((total * style.beatsPerBar * (4 / style.beatUnit) * 60) / style.tempo)}
        </span>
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
          <div className="song__lane" style={{ width: total * BAR_W }}>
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
                    }}
                  >
                    <span>{short(p.section)}</span>
                    <small>
                      {p.bars} {p.bars === 1 ? 'bar' : 'bars'}
                    </small>
                  </button>
                );
              })}
            </div>
            <div className="song__chords" role="group" aria-label="Chord of each bar">
              {chords.map((c, b) => {
                const own = ownChord(song, starts, b);
                return (
                  <button
                    key={b}
                    className="song__chord"
                    data-own={!!own}
                    aria-pressed={bar === b}
                    style={{ width: BAR_W }}
                    aria-label={`Bar ${b + 1}: ${chordName(c)}${own ? '' : ' (kept from before)'}`}
                    onClick={() => {
                      setBar(bar === b ? null : b);
                      let at = starts.length - 1;
                      while (at > 0 && starts[at]! > b) at--;
                      setSel(Math.max(0, at));
                    }}
                  >
                    {chordName(c)}
                  </button>
                );
              })}
            </div>
            <Arrangement style={style} song={song} bars={total} />
            {headX !== null && <div className="song__head" style={{ transform: `translateX(${headX}px)` }} aria-hidden="true" />}
          </div>
        )}
      </div>

      {bar !== null && bar < total ? (
        <ChordPicker key={bar} bar={bar} song={song} chords={chords} onClose={() => setBar(null)} />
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
            <button
              className="btn"
              disabled={!toAdd}
              onClick={() => {
                if (!toAdd) return;
                const at = song.length ? index + 1 : 0;
                edit((s) => addPart(s, makePart(style, toAdd), at));
                setSel(at);
              }}
            >
              <I.Plus /> Add part
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The chord written in bar `b` itself ("" when it keeps the one before). */
function ownChord(song: SongPart[], starts: number[], b: number): string {
  for (let i = song.length - 1; i >= 0; i--) {
    if (starts[i]! <= b) return song[i]!.chords[b - starts[i]!] ?? '';
  }
  return '';
}

function ChordPicker({ bar, song, chords, onClose }: { bar: number; song: SongPart[]; chords: ReturnType<typeof songChords>; onClose: () => void }) {
  const cur = chords[bar]!;
  const starts = partStarts(song);
  const own = ownChord(song, starts, bar);
  const set = (name: string) => edit((s) => setBarChord(s, bar, name), `chord-${bar}`);
  const type = TYPES.some((t) => t.type === cur.type) ? cur.type : 'maj';
  return (
    <div className="song__picker" role="dialog" aria-label={`Chord of bar ${bar + 1}`}>
      <div className="song__pickhead">
        <strong>
          Bar {bar + 1}: {chordName(cur)}
        </strong>
        {!own && <span className="hint">kept from before</span>}
        <button className="btn" disabled={!own} onClick={() => set('')} title="Keep the chord of the bar before">
          Keep previous
        </button>
        <button className="btn btn--primary" onClick={onClose}>
          Done
        </button>
      </div>
      <div className="song__roots" role="group" aria-label="Root">
        {NOTE_NAMES.map((n, root) => (
          <button key={n} className="btn" aria-pressed={!!own && cur.root === root} onClick={() => set(chordName({ root, type }))}>
            {n}
          </button>
        ))}
      </div>
      <div className="song__types" role="group" aria-label="Chord type">
        {TYPES.map((t) => (
          <button key={t.type} className="btn" aria-pressed={!!own && cur.type === t.type} onClick={() => set(chordName({ root: cur.root, type: t.type }))}>
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ExportSong({ style, song, onClose }: { style: Style; song: SongPart[]; onClose: () => void }) {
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
      <button role="menuitem" disabled={busy} onClick={run(() => saveSongMidi(style, song))}>
        MIDI file (.mid)
        <span>The whole song, one track a part, for other music apps.</span>
      </button>
    </div>
  );
}

function formatTime(seconds: number): string {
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
