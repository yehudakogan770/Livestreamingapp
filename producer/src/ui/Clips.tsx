// The Clips view: the song as a playlist of patterns. Blocks (song parts,
// each a section looped to fill its bars) sit on the song row: drag them to
// move (Alt or Ctrl copies), drag the right edge to resize, tap the patterns
// above or type a chain ("I A A B A E") to add. Under it, a lane for every
// part: each block's clip there can be silenced, play another section, or
// only some of the block's bars (drag its edges). Notes played by hand (a
// Jam) have lanes of their own; the audio tracks sit at the bottom.
//
// It is the same song as the Song view's timeline (style.song): play and
// the WAV, MP3 and MIDI files follow it exactly as laid out (app/clips.ts).

import './clips.css';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { LaneSetting, Note, SectionId, SongPart, SongTrack, Style, Track } from '../model';
import { PART_COLOR, barTicks } from '../model';
import { change, setTrack, toast, useApp } from '../store/state';
import { transport } from '../play/transport';
import { laneSpan, partStarts, sectionKind, songBars, songChords, songNotes, songOf, songSeconds } from '../app/song';
import {
  QUANTIZE_GRIDS,
  chainBlocks,
  chainToken,
  copyBlocks,
  insertBlocks,
  laneToAll,
  moveBlocks,
  parseChain,
  placeable,
  quantizeNotes,
  removeBlocks,
  repeatBlocks,
  resetLanes,
  resizeBlock,
  setLane,
  setPlayed,
  splitBlock,
  transposeNotes,
  withSong,
} from '../app/clips';
import { songTracksOf, usedSongTracks, withSongTracks } from '../app/songTracks';
import { secondsToBars, songTime, type Snap } from '../app/audioTracks';
import { startAudioPlayback } from '../play/audioPlayback';
import { AudioLanes, AudioPanel, useAudioBars, type AudioSel } from './AudioTracks';
import { ChordPicker, ownChord } from './ChordPicker';
import { exactName } from '../theory/chordSpec';
import { barSlots } from '../app/song';
import { usePosition, stopAll } from './TopBar';
import { sectionName } from './sectionNames';
import { soundDef } from '../audio/bank';
import { ArrangeTemplate } from './ArrangeTemplate';
import { useRequest } from '../app/requests';
import { ExportSong, PartTempo, SongModeSwitch, formatTime } from './Song';
import { Resample } from './Resample';
import { useCompactParts } from './layout';
import * as I from './icons';

const ZOOMS = [10, 14, 20, 28, 40, 56, 80] as const;
const ZOOM_KEY = 'producer-clips-zoom';

/** What is chosen: a run of blocks, one part's clip in a block, the notes played over a block, or a chord. */
type Sel =
  | { kind: 'blocks'; from: number; to: number }
  | { kind: 'lane'; index: number; track: string }
  | { kind: 'played'; index: number; track: string }
  | { kind: 'chord'; bar: number }
  | null;

type Drag =
  | { kind: 'move'; from: number; to: number; x0: number; moved: boolean; at: number; copy: boolean }
  | { kind: 'resize'; index: number; x0: number; bars0: number; bars: number }
  | { kind: 'edge'; index: number; track: string; edge: 'from' | 'to'; x0: number; from0: number; to0: number; from: number; to: number }
  | { kind: 'pattern'; section: SectionId; x0: number; y0: number; x: number; y: number; moved: boolean; at: number | null };

/** Blocks copied (Ctrl+C), to paste (Ctrl+V). */
let clipboard: SongPart[] = [];

/** Change the song (audio clips stay with their blocks); one undo step, quick repeats with the same `merge` joined. */
function edit(fn: (song: SongPart[]) => SongPart[], merge?: string) {
  change((s) => withSong(s, songOf(s), fn(songOf(s))), merge);
}

function readZoom(): number {
  try {
    const z = Number(localStorage.getItem(ZOOM_KEY));
    return (ZOOMS as readonly number[]).includes(z) ? z : 28;
  } catch {
    return 28;
  }
}

const typing = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
};

export function Clips({ style }: { style: Style }) {
  const pos = usePosition();
  const compact = useCompactParts();
  const song = useMemo(() => songOf(style), [style.song, style.sections, style.source]);
  const starts = useMemo(() => partStarts(song), [song]);
  const total = songBars(song);
  const [barW, setBarW] = useState(readZoom);
  const [sel, setSel] = useState<Sel>(song.length ? { kind: 'blocks', from: 0, to: 0 } : null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [loop, setLoop] = useState(transport.loopSong);
  const [menu, setMenu] = useState(false);
  const [template, setTemplate] = useState(false);
  // "Song template…" from the command search.
  useRequest('clips:template', () => setTemplate(true));
  const [resample, setResample] = useState(false);
  const [chain, setChain] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const time = useMemo(() => songTime(style, song), [style.tempo, style.beatsPerBar, style.beatUnit, song]);
  const [audioSel, setAudioSel] = useState<AudioSel>(null);
  const [snap, setSnap] = useState<Snap>('beat');
  const [audioCursor, setAudioCursor] = useState<number | null>(null);
  const laneBars = useAudioBars(style, time, total);
  useEffect(() => startAudioPlayback(), []);
  useEffect(() => {
    transport.loopSong = loop;
  }, [loop]);

  const HEAD = compact ? 76 : 128;
  const songTracks = songTracksOf(style);
  const played = usedSongTracks(songTracks, song);
  const shownSongTracks = songTracks.filter((t) => played.includes(t) || song.length === 0);
  // The lanes grow to fill a tall window (no empty space under them), up to a limit.
  const rows = style.tracks.length + shownSongTracks.length;
  const [fitLane, setFitLane] = useState(0);
  useEffect(() => {
    const el = scroller.current;
    const g = grid.current;
    if (!el || !g || !rows) return;
    const measure = () => {
      let other = 9; // the grid's padding and the lanes' border
      for (const c of g.children) if (c.classList.contains('clips__row')) other += (c as HTMLElement).offsetHeight;
      setFitLane(Math.floor((el.clientHeight - other) / rows));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rows]);
  const LANE = Math.max(compact ? 26 : 32, Math.min(64, fitLane));
  const width = (Math.max(laneBars, total) + 8) * barW;
  const playing = pos.state !== 'stopped' && pos.songBar !== undefined;
  const headX = playing ? (pos.songBar ?? 0) * barW : null;
  const has = (s: SectionId) => !!style.sections[s];
  const patterns = placeable(style);

  // Keep the chosen blocks inside the song as it changes.
  const blocks = sel?.kind === 'blocks' && song.length ? { from: Math.min(sel.from, song.length - 1), to: Math.min(sel.to, song.length - 1) } : null;
  const lo = blocks ? Math.min(blocks.from, blocks.to) : -1;
  const hi = blocks ? Math.max(blocks.from, blocks.to) : -1;

  // While the song plays, keep the playhead in view.
  useEffect(() => {
    const el = scroller.current;
    if (!el || headX === null) return;
    const view = el.clientWidth - HEAD;
    if (headX < el.scrollLeft || headX > el.scrollLeft + view - barW) el.scrollLeft = Math.max(0, headX - barW * 2);
  }, [headX, barW, HEAD]);

  const zoom = (dir: number) => {
    const i = ZOOMS.indexOf(barW as (typeof ZOOMS)[number]);
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i < 0 ? 3 : i) + dir))]!;
    setBarW(next);
    try {
      localStorage.setItem(ZOOM_KEY, String(next));
    } catch {
      // Not kept.
    }
  };

  /** Song bars from the left of the timeline at a pointer's x. */
  const barAt = (clientX: number) => {
    const r = grid.current?.getBoundingClientRect();
    return Math.max(0, (clientX - (r?.left ?? 0) - HEAD) / barW);
  };
  /** The place between blocks nearest a pointer's x (0: before the first). */
  const placeAt = (clientX: number) => {
    const b = barAt(clientX);
    for (let i = 0; i < song.length; i++) if (b < starts[i]! + song[i]!.bars / 2) return i;
    return song.length;
  };
  const placeX = (at: number) => (at < song.length ? starts[at]! : total) * barW;

  const fromBar =
    cursor ?? (lo >= 0 ? starts[lo]! : sel?.kind === 'lane' || sel?.kind === 'played' ? (starts[sel.index] ?? 0) : sel?.kind === 'chord' ? sel.bar : 0);
  const play = (from: number) => void transport.playSong(Math.min(Math.max(0, total - 1), from));

  // ---- Dragging --------------------------------------------------------------------

  const dragging = drag !== null;
  const handlers = useRef({ move: (_e: PointerEvent) => undefined as void, up: (_e: PointerEvent) => undefined as void });
  useEffect(() => {
    if (!dragging) return;
    const mv = (e: PointerEvent) => handlers.current.move(e);
    const u = (e: PointerEvent) => handlers.current.up(e);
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

  handlers.current.move = (e) => {
    if (!drag) return;
    if (drag.kind === 'move') {
      const moved = drag.moved || Math.abs(e.clientX - drag.x0) > 4;
      if (moved) setDrag({ ...drag, moved, at: placeAt(e.clientX), copy: e.altKey || e.ctrlKey || e.metaKey });
    } else if (drag.kind === 'resize') {
      const bars = Math.max(1, Math.round(drag.bars0 + (e.clientX - drag.x0) / barW));
      if (bars !== drag.bars) setDrag({ ...drag, bars });
    } else if (drag.kind === 'edge') {
      const d = Math.round((e.clientX - drag.x0) / barW);
      const p = song[drag.index];
      if (!p) return;
      if (drag.edge === 'from') setDrag({ ...drag, from: Math.max(0, Math.min(drag.to0 - 1, drag.from0 + d)) });
      else setDrag({ ...drag, to: Math.max(drag.from0 + 1, Math.min(p.bars, drag.to0 + d)) });
    } else {
      const moved = drag.moved || Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 6;
      const r = grid.current?.getBoundingClientRect();
      const over = !!r && e.clientX > r.left + HEAD && e.clientY >= r.top && e.clientY <= r.bottom;
      setDrag({ ...drag, moved, x: e.clientX, y: e.clientY, at: over ? placeAt(e.clientX) : null });
    }
  };
  handlers.current.up = (e) => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (d.kind === 'move') {
      if (!d.moved) return;
      const copy = e.altKey || e.ctrlKey || e.metaKey || d.copy;
      const n = d.to - d.from + 1;
      if (copy) {
        edit((s) => copyBlocks(s, d.from, d.to, d.at));
        setSel({ kind: 'blocks', from: d.at, to: d.at + n - 1 });
      } else if (d.at < d.from || d.at > d.to + 1) {
        edit((s) => moveBlocks(s, d.from, d.to, d.at));
        const first = d.at > d.to ? d.at - n : d.at;
        setSel({ kind: 'blocks', from: first, to: first + n - 1 });
      }
    } else if (d.kind === 'resize') {
      if (d.bars !== d.bars0) edit((s) => resizeBlock(s, d.index, d.bars));
    } else if (d.kind === 'edge') {
      if (d.from !== d.from0 || d.to !== d.to0) edit((s) => setLane(s, d.index, d.track, (l) => ({ ...l, off: false, from: d.from, to: d.to })));
    } else {
      // A pattern: dropped on the song, or tapped (after the chosen block).
      const at = d.moved ? d.at : hi >= 0 ? hi + 1 : sel?.kind === 'lane' || sel?.kind === 'played' ? sel.index + 1 : song.length;
      if (at === null) return;
      addBlocks(chainBlocks(style, [{ section: d.section, times: 1 }]), at);
    }
  };

  const addBlocks = (parts: SongPart[], at: number) => {
    if (!parts.length) return;
    edit((s) => insertBlocks(s, parts, at));
    setSel({ kind: 'blocks', from: at, to: at + parts.length - 1 });
    setCursor(null);
  };

  // ---- Keys: Delete, Ctrl+C / Ctrl+V / Ctrl+D, arrows ----------------------------------

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (typing(e) || document.querySelector('[aria-modal="true"]') || audioSel) return;
      const mod = e.ctrlKey || e.metaKey;
      if (blocks && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        edit((s) => removeBlocks(s, lo, hi));
        setSel(song.length > hi - lo + 1 ? { kind: 'blocks', from: Math.max(0, lo - 1), to: Math.max(0, lo - 1) } : null);
      } else if (sel?.kind === 'lane' && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        edit((s) => setLane(s, sel.index, sel.track, (l) => ({ ...l, off: !l.off })));
      } else if (sel?.kind === 'played' && sel.index >= 0 && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        edit((s) => setPlayed(s, sel.index, sel.track, () => []));
      } else if (blocks && mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        clipboard = song.slice(lo, hi + 1);
        toast(`${clipboard.length} ${clipboard.length === 1 ? 'block' : 'blocks'} copied.`);
      } else if (mod && e.key.toLowerCase() === 'v' && clipboard.length) {
        e.preventDefault();
        addBlocks(clipboard, hi >= 0 ? hi + 1 : song.length);
      } else if (blocks && mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        edit((s) => copyBlocks(s, lo, hi, hi + 1));
        setSel({ kind: 'blocks', from: hi + 1, to: hi + 1 + (hi - lo) });
      } else if (blocks && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !mod) {
        e.preventDefault();
        const i = Math.max(0, Math.min(song.length - 1, (e.key === 'ArrowLeft' ? lo : hi) + (e.key === 'ArrowLeft' ? -1 : 1)));
        setSel(e.shiftKey ? { kind: 'blocks', from: blocks.from, to: i } : { kind: 'blocks', from: i, to: i });
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  // ---- The rows ------------------------------------------------------------------------

  const chooseBlock = (i: number, e: ReactPointerEvent | React.MouseEvent) => {
    setAudioSel(null);
    if (e.shiftKey && blocks) setSel({ kind: 'blocks', from: blocks.from, to: i });
    else if (!(i >= lo && i <= hi)) setSel({ kind: 'blocks', from: i, to: i });
  };

  const blockDown = (e: ReactPointerEvent, i: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    chooseBlock(i, e);
    const inSel = i >= lo && i <= hi && !e.shiftKey;
    const from = inSel ? lo : e.shiftKey && blocks ? Math.min(blocks.from, i) : i;
    const to = inSel ? hi : e.shiftKey && blocks ? Math.max(blocks.from, i) : i;
    setDrag({ kind: 'move', from, to, x0: e.clientX, moved: false, at: from, copy: false });
  };

  const tracksShown: Track[] = style.tracks;
  const chords = useMemo(() => songChords(song, style.source), [song, style.source]);
  const ghost = drag?.kind === 'move' && drag.moved ? drag : null;
  const dropAt = ghost ? ghost.at : drag?.kind === 'pattern' && drag.moved ? drag.at : null;

  return (
    <div className="song clips">
      <div className="song__tools clips__tools">
        <SongModeSwitch />
        {playing ? (
          <button className="btn btn--primary song__play" onClick={stopAll}>
            <I.Stop /> Stop
          </button>
        ) : (
          <button className="btn btn--primary song__play" disabled={!total} onClick={() => play(0)}>
            <I.Play /> {compact ? 'Play' : 'Play song'}
          </button>
        )}
        <button className="btn" disabled={!total} onClick={() => play(fromBar)} title={`Play from bar ${fromBar + 1}`}>
          <I.Play /> {compact ? fromBar + 1 : `From bar ${fromBar + 1}`}
        </button>
        <button className="btn" aria-pressed={loop} onClick={() => setLoop(!loop)} title="Start again at the end">
          Loop
        </button>
        <span className="song__len">
          {total} bars · {formatTime(songSeconds(style, song))}
        </span>
        <div className="clips__zoom" role="group" aria-label="Zoom">
          <button className="btn" aria-label="Zoom out" title="Zoom out" disabled={barW <= ZOOMS[0]} onClick={() => zoom(-1)}>
            −
          </button>
          <button className="btn" aria-label="Zoom in" title="Zoom in" disabled={barW >= ZOOMS[ZOOMS.length - 1]!} onClick={() => zoom(1)}>
            +
          </button>
        </div>
        <button
          className="btn"
          disabled={!patterns.some((s) => sectionKind(s) === 'main')}
          onClick={() => setTemplate(true)}
          title="Lay out a whole EDM song from your sections"
        >
          {compact ? 'Template…' : 'Song template…'}
        </button>
        <button className="btn" disabled={!total} title="Turn a part or the whole mix into audio" onClick={() => setResample(true)}>
          Resample…
        </button>
        {resample && <Resample section={song[Math.max(0, lo)]?.section} onClose={() => setResample(false)} />}
        <div className="song__export">
          <button className="btn" aria-haspopup="menu" aria-expanded={menu} disabled={!total} onClick={() => setMenu(!menu)}>
            <I.Download /> {compact ? 'Export' : 'Export song'}
          </button>
          {menu && <ExportSong style={style} song={song} onClose={() => setMenu(false)} />}
        </div>
      </div>

      <div className="clips__bar">
        <div className="clips__patterns" role="group" aria-label="Patterns: tap to add after the chosen block, or drag onto the song">
          {patterns.length === 0 && <span className="hint">Make a section first (under Make).</span>}
          {patterns.map((s) => (
            <button
              key={s}
              className="clips__pattern"
              data-kind={sectionKind(s)}
              title={`${sectionName(s)} (${style.sections[s]!.bars} ${style.sections[s]!.bars === 1 ? 'bar' : 'bars'}): tap to add after the chosen block, or drag it onto the song`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                setDrag({ kind: 'pattern', section: s, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, at: null });
              }}
            >
              <b>{chainToken(s)}</b>
              <span>{sectionName(s)}</span>
            </button>
          ))}
        </div>
        <form
          className="clips__chain"
          onSubmit={(e) => {
            e.preventDefault();
            const r = parseChain(chain, has);
            if (!r.steps.length) {
              toast(r.unread.length ? `Not read: ${r.unread.slice(0, 6).join(', ')}` : 'Type a chain first, like A A B A.');
              return;
            }
            addBlocks(chainBlocks(style, r.steps), hi >= 0 ? hi + 1 : song.length);
            setChain('');
            if (r.unread.length) toast(`Not read: ${r.unread.slice(0, 6).join(', ')}`);
          }}
        >
          <input
            className="input"
            aria-label="Chain of patterns"
            placeholder={compact ? 'Chain: A A B A' : 'Chain: I A A B A x2 F B E'}
            title="Letters for the patterns: A–D the Mains, I an intro, F the fill, BR the break, E an ending. A x4 plays A four times."
            value={chain}
            spellCheck={false}
            autoCapitalize="characters"
            onChange={(e) => setChain(e.target.value)}
          />
          <button className="btn" type="submit" disabled={!chain.trim()}>
            Add
          </button>
        </form>
      </div>

      <div className="clips__scroll" ref={scroller}>
        <div
          className="clips__grid"
          ref={grid}
          style={{ width: HEAD + width, ['--head' as string]: `${HEAD}px`, ['--lane' as string]: `${LANE}px` }}
          data-dragging={dragging || undefined}
        >
          {/* Bars */}
          <div className="clips__row clips__row--ruler">
            <div className="clips__head">Bar</div>
            <div
              className="clips__ruler"
              style={{ width }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                setCursor(Math.min(Math.max(0, total - 1), Math.floor(barAt(e.clientX))));
              }}
            >
              {Array.from({ length: Math.ceil(width / barW) }, (_, b) =>
                b % (barW >= 24 ? 1 : barW >= 14 ? 4 : 8) === 0 ? (
                  <span key={b} style={{ left: b * barW }}>
                    {b + 1}
                  </span>
                ) : null,
              )}
              {cursor !== null && <i className="clips__cursor" style={{ left: cursor * barW }} aria-hidden="true" />}
            </div>
          </div>

          {/* The song: one block a part */}
          <div className="clips__row clips__row--song">
            <div className="clips__head">Song</div>
            <div className="clips__blocks" style={{ width }} role="listbox" aria-label="Song blocks" aria-multiselectable="true">
              {song.length === 0 && (
                <p className="hint clips__empty">
                  {patterns.length ? 'Tap a pattern above, drag one here, type a chain or use a song template.' : 'Make a section first (under Make).'}
                </p>
              )}
              {song.map((p, i) => {
                const chosen = i >= lo && i <= hi;
                const bars = drag?.kind === 'resize' && drag.index === i ? drag.bars : p.bars;
                const lifted = ghost && !ghost.copy && i >= ghost.from && i <= ghost.to;
                return (
                  <div
                    key={p.id}
                    role="option"
                    aria-selected={chosen}
                    className="clips__block"
                    data-kind={sectionKind(p.section)}
                    data-missing={!style.sections[p.section] || undefined}
                    data-lifted={lifted || undefined}
                    style={{ left: starts[i]! * barW, width: bars * barW }}
                    title={`${sectionName(p.section)}: ${p.bars} ${p.bars === 1 ? 'bar' : 'bars'}${p.lanes ? ' (some parts changed)' : ''}. Drag to move (Alt or Ctrl copies), drag the right edge to resize.`}
                    onPointerDown={(e) => blockDown(e, i)}
                    onDoubleClick={() => play(starts[i]!)}
                  >
                    <span>
                      {sectionName(p.section)}
                      {p.lanes ? ' *' : ''}
                    </span>
                    <small>
                      {bars}
                      {barW * bars >= 70 ? (bars === 1 ? ' bar' : ' bars') : ''}
                      {p.tempo !== undefined && barW * bars >= 110 ? ` · ${p.tempo} BPM` : ''}
                    </small>
                    <i
                      className="clips__resize"
                      aria-hidden="true"
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        e.preventDefault();
                        setSel({ kind: 'blocks', from: i, to: i });
                        setDrag({ kind: 'resize', index: i, x0: e.clientX, bars0: p.bars, bars: p.bars });
                      }}
                    />
                  </div>
                );
              })}
              {ghost && (
                <div
                  className="clips__ghost"
                  data-copy={ghost.copy || undefined}
                  style={{ left: placeX(ghost.at), width: song.slice(ghost.from, ghost.to + 1).reduce((s, p) => s + p.bars, 0) * barW }}
                  aria-hidden="true"
                >
                  {ghost.copy ? 'Copy' : 'Move'}
                </div>
              )}
            </div>
          </div>

          {/* Chords */}
          <div className="clips__row clips__row--chords">
            <div className="clips__head">Chords</div>
            <div className="clips__chords" style={{ width }} role="group" aria-label="Chord of each bar">
              {chords.map((c, b) => {
                const own = ownChord(song, starts, b);
                const slots = own ? barSlots(own) : [];
                const label = slots.length > 1 ? slots.map((t) => (t === '.' ? '–' : t)).join(' ') : exactName(c);
                return (
                  <button
                    key={b}
                    className="clips__chord"
                    data-own={!!own}
                    aria-pressed={sel?.kind === 'chord' && sel.bar === b}
                    style={{ left: b * barW, width: barW }}
                    title={`Bar ${b + 1}: ${label}`}
                    aria-label={`Bar ${b + 1}: ${label}${own ? '' : ' (kept from before)'}`}
                    onClick={() => {
                      setAudioSel(null);
                      setSel(sel?.kind === 'chord' && sel.bar === b ? null : { kind: 'chord', bar: b });
                    }}
                  >
                    {own || b === 0 ? label : ''}
                  </button>
                );
              })}
            </div>
          </div>

          {/* A lane a part, and the notes played by hand */}
          <Lanes
            style={style}
            song={song}
            starts={starts}
            tracks={tracksShown}
            songTracks={shownSongTracks}
            barW={barW}
            width={width}
            lane={LANE}
            sel={sel}
            drag={drag?.kind === 'edge' ? drag : null}
            onSelect={(s) => {
              setAudioSel(null);
              setSel(s);
            }}
            onEdge={(index, track, edge, e) => {
              const span = laneSpan(song[index]!, track) ?? { from: 0, to: song[index]!.bars };
              setSel({ kind: 'lane', index, track });
              setDrag({ kind: 'edge', index, track, edge, x0: e.clientX, from0: span.from, to0: span.to, from: span.from, to: span.to });
            }}
          />

          {/* Audio */}
          <div className="clips__row clips__row--audio">
            <div className="clips__head">Audio</div>
            <AudioLanes
              style={style}
              song={song}
              time={time}
              barW={barW}
              width={width}
              sel={audioSel}
              snap={snap}
              cursor={audioCursor}
              onSelect={(s) => {
                setAudioSel(s);
                if (s) setSel(null);
              }}
              onCursor={setAudioCursor}
              onSnap={setSnap}
            />
          </div>

          {dropAt !== null && <div className="clips__drop" style={{ left: HEAD + placeX(dropAt) }} aria-hidden="true" />}
          {headX !== null && <div className="clips__head-line" style={{ transform: `translateX(${HEAD + headX}px)` }} aria-hidden="true" />}
        </div>
      </div>

      {drag?.kind === 'pattern' && drag.moved && (
        <div className="clips__float" data-kind={sectionKind(drag.section)} style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          {sectionName(drag.section)}
        </div>
      )}

      {audioSel && style.audioTracks?.some((t) => t.id === audioSel.track) ? (
        <AudioPanel
          style={style}
          song={song}
          time={time}
          sel={audioSel}
          splitAt={playing && pos.songTick !== undefined ? null : audioCursor}
          fromBar={audioCursor !== null ? Math.min(Math.max(0, total - 1), Math.floor(secondsToBars(time, audioCursor) + 1e-9)) : fromBar}
          onSelect={setAudioSel}
        />
      ) : sel?.kind === 'chord' && sel.bar < total ? (
        <ChordPicker key={sel.bar} bar={sel.bar} style={style} song={song} own={ownChord(song, starts, sel.bar)} onClose={() => setSel(null)} />
      ) : sel?.kind === 'lane' && song[sel.index] ? (
        <LanePanel style={style} song={song} index={sel.index} track={sel.track} onSelect={setSel} />
      ) : sel?.kind === 'played' && songTracks.some((t) => t.id === sel.track) ? (
        <PlayedPanel style={style} song={song} index={sel.index} track={songTracks.find((t) => t.id === sel.track)!} onSelect={setSel} />
      ) : (
        <BlocksPanel style={style} song={song} lo={lo} hi={hi} cursor={cursor} starts={starts} onSelect={setSel} />
      )}

      {template && <ArrangeTemplate style={style} onClose={() => setTemplate(false)} onDone={() => setSel({ kind: 'blocks', from: 0, to: 0 })} />}
    </div>
  );
}

// ---- The lanes ---------------------------------------------------------------------

function Lanes({
  style,
  song,
  starts,
  tracks,
  songTracks,
  barW,
  width,
  lane,
  sel,
  drag,
  onSelect,
  onEdge,
}: {
  style: Style;
  song: SongPart[];
  starts: number[];
  tracks: Track[];
  songTracks: SongTrack[];
  barW: number;
  width: number;
  lane: number;
  sel: Sel;
  drag: Extract<Drag, { kind: 'edge' }> | null;
  onSelect: (s: Sel) => void;
  onEdge: (index: number, track: string, edge: 'from' | 'to', e: ReactPointerEvent) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const rows = tracks.length + songTracks.length;
  const h = rows * lane;
  const all = useMemo(() => withSongTracks(style), [style]);
  const notes = useMemo(() => songNotes(all, song), [all, song]);
  const total = songBars(song);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const w = Math.max(1, total * barW);
    const dpr = w * h > 4_000_000 || w > 12000 ? 1 : Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(w * dpr);
    c.height = Math.round(Math.max(1, h) * dpr);
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const px = barW / barTicks(style);
    const rowOf = new Map<string, number>();
    tracks.forEach((t, i) => rowOf.set(t.id, i));
    songTracks.forEach((t, i) => rowOf.set(t.id, tracks.length + i));
    const range = new Map<string, [number, number]>();
    for (const n of notes) {
      const r = range.get(n.track);
      range.set(n.track, r ? [Math.min(r[0], n.pitch), Math.max(r[1], n.pitch)] : [n.pitch, n.pitch]);
    }
    const pad = 5;
    for (const n of notes) {
      const row = rowOf.get(n.track);
      if (row === undefined) continue;
      const [lo, hi] = range.get(n.track)!;
      const span = Math.max(12, hi - lo + 1);
      const t = tracks[row];
      g.fillStyle = t ? PART_COLOR[t.part] : '#c9c9d2';
      const y = row * lane + lane - pad - ((n.pitch - lo) / span) * (lane - pad * 2);
      g.fillRect(n.start * px, y - 1, Math.max(1.5, n.length * px), 2);
    }
  }, [notes, tracks, songTracks, barW, lane, h, total, style]);

  return (
    <div className="clips__lanes">
      <div className="clips__lanehead">
        {tracks.map((t) => (
          <div key={t.id} className="clips__head clips__head--lane" style={{ height: lane }}>
            <i style={{ background: PART_COLOR[t.part] }} aria-hidden="true" />
            <span title={t.name}>{t.name}</span>
            <button className="clips__ms" aria-pressed={t.mute} title={`Mute ${t.name}`} onClick={() => setTrack(t.id, { mute: !t.mute })}>
              M
            </button>
            <button className="clips__ms" aria-pressed={t.solo} title={`Solo ${t.name}`} onClick={() => setTrack(t.id, { solo: !t.solo })}>
              S
            </button>
          </div>
        ))}
        {songTracks.map((t) => (
          <div key={t.id} className="clips__head clips__head--lane clips__head--played" style={{ height: lane }}>
            <i aria-hidden="true" />
            <button className="clips__headname" title={`${t.name}: its sound and level`} onClick={() => onSelect({ kind: 'played', index: -1, track: t.id })}>
              {t.name}
            </button>
            <button className="clips__ms" aria-pressed={t.mute} title={`Mute ${t.name}`} onClick={() => setSongTrack(t.id, { mute: !t.mute })}>
              M
            </button>
            <button className="clips__ms" aria-pressed={t.solo} title={`Solo ${t.name}`} onClick={() => setSongTrack(t.id, { solo: !t.solo })}>
              S
            </button>
          </div>
        ))}
      </div>
      <div className="clips__laneclips" style={{ width, height: h }}>
        {tracks.map((_, i) => (
          <div key={i} className="clips__laneback" style={{ top: i * lane, height: lane }} />
        ))}
        {songTracks.map((_, i) => (
          <div key={i} className="clips__laneback" style={{ top: (tracks.length + i) * lane, height: lane }} />
        ))}
        <canvas ref={canvas} className="clips__notes" aria-hidden="true" />
        {song.map((p, i) =>
          tracks.map((t, row) => {
            const own = p.lanes?.[t.id];
            let span = laneSpan(p, t.id);
            if (drag && drag.index === i && drag.track === t.id)
              span = { section: span?.section ?? p.section, from: drag.from, to: drag.to, start: span?.start ?? 0 };
            const chosen = sel?.kind === 'lane' && sel.index === i && sel.track === t.id;
            const top = row * lane;
            if (!span)
              return (
                <button
                  key={`${p.id}-${t.id}`}
                  className="clips__clip"
                  data-off
                  aria-pressed={chosen}
                  style={{ left: starts[i]! * barW, width: p.bars * barW, top, height: lane }}
                  title={`${t.name} rests in this ${sectionName(p.section)}. Tap, then Delete (or Play here) to bring it back.`}
                  onClick={() => onSelect({ kind: 'lane', index: i, track: t.id })}
                />
              );
            const empty = !(style.sections[span.section]?.notes[t.id]?.length ?? 0);
            const other = span.section !== p.section;
            return (
              <div
                key={`${p.id}-${t.id}`}
                className="clips__clip"
                role="button"
                tabIndex={-1}
                aria-pressed={chosen}
                data-empty={empty || undefined}
                data-own={!!own || undefined}
                style={{ left: (starts[i]! + span.from) * barW, width: (span.to - span.from) * barW, top, height: lane, ['--c' as string]: PART_COLOR[t.part] }}
                title={`${t.name}: ${sectionName(span.section)}${span.from > 0 || span.to < p.bars ? `, bars ${span.from + 1}–${span.to} of the block` : ''}${empty ? ' (no notes)' : ''}. Drag an edge to play fewer bars; Delete rests it.`}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  onSelect({ kind: 'lane', index: i, track: t.id });
                }}
              >
                {other && (span.to - span.from) * barW >= 44 && <span>{sectionName(span.section)}</span>}
                <i className="clips__edge" data-edge="from" onPointerDown={(e) => edgeDown(e, i, t.id, 'from', onEdge)} aria-hidden="true" />
                <i className="clips__edge" data-edge="to" onPointerDown={(e) => edgeDown(e, i, t.id, 'to', onEdge)} aria-hidden="true" />
              </div>
            );
          }),
        )}
        {song.map((p, i) =>
          songTracks.map((t, k) => {
            const n = p.played?.[t.id]?.length ?? 0;
            if (!n) return null;
            const chosen = sel?.kind === 'played' && sel.index === i && sel.track === t.id;
            return (
              <button
                key={`${p.id}-${t.id}`}
                className="clips__clip clips__clip--played"
                aria-pressed={chosen}
                style={{ left: starts[i]! * barW, width: p.bars * barW, top: (tracks.length + k) * lane, height: lane }}
                title={`${t.name}: ${n} ${n === 1 ? 'note' : 'notes'} played over this ${sectionName(p.section)}`}
                onClick={() => onSelect({ kind: 'played', index: i, track: t.id })}
              />
            );
          }),
        )}
      </div>
    </div>
  );
}

function edgeDown(
  e: ReactPointerEvent,
  index: number,
  track: string,
  edge: 'from' | 'to',
  onEdge: (index: number, track: string, edge: 'from' | 'to', e: ReactPointerEvent) => void,
) {
  if (e.button !== 0) return;
  e.stopPropagation();
  e.preventDefault();
  onEdge(index, track, edge, e);
}

function setSongTrack(id: string, patch: Partial<SongTrack>, merge?: string) {
  change((s) => ({ ...s, songTracks: songTracksOf(s).map((t) => (t.id === id ? { ...t, ...patch } : t)) }), merge);
}

// ---- What is chosen ----------------------------------------------------------------

function BlocksPanel({
  style,
  song,
  lo,
  hi,
  cursor,
  starts,
  onSelect,
}: {
  style: Style;
  song: SongPart[];
  lo: number;
  hi: number;
  cursor: number | null;
  starts: number[];
  onSelect: (s: Sel) => void;
}) {
  if (lo < 0 || !song[lo])
    return (
      <div className="song__edit clips__panel">
        <p className="hint">
          {song.length
            ? 'Tap a block, a part’s clip, a chord or an audio clip to change it. Shift+tap chooses a run of blocks; Ctrl+C, Ctrl+V and Ctrl+D copy, paste and duplicate.'
            : 'Tap a pattern above (or drag it onto the song), type a chain like A A B A, or lay out a whole song with Song template.'}
        </p>
      </div>
    );
  const n = hi - lo + 1;
  const p = song[lo]!;
  const one = n === 1;
  const splitAt = one && cursor !== null && cursor > starts[lo]! && cursor < starts[lo]! + p.bars ? cursor - starts[lo]! : null;
  const barLen = barTicks(style);
  return (
    <div className="song__edit clips__panel">
      {one ? (
        <div className="song__group">
          <select
            className="input"
            aria-label="Section this block plays"
            value={p.section}
            onChange={(e) => edit((s) => s.map((q, i) => (i === lo ? { ...q, section: e.target.value as SectionId } : q)))}
          >
            {placeable(style)
              .concat(style.sections[p.section] ? [] : [p.section])
              .map((s) => (
                <option key={s} value={s}>
                  {sectionName(s)}
                </option>
              ))}
          </select>
          <div className="song__stepper" role="group" aria-label="Bars">
            <button
              className="btn"
              aria-label="One bar less"
              disabled={p.bars <= 1}
              onClick={() => edit((s) => resizeBlock(s, lo, p.bars - 1), `cbars-${p.id}`)}
            >
              −
            </button>
            <span>
              {p.bars} {p.bars === 1 ? 'bar' : 'bars'}
            </span>
            <button className="btn" aria-label="One bar more" onClick={() => edit((s) => resizeBlock(s, lo, p.bars + 1), `cbars-${p.id}`)}>
              +
            </button>
          </div>
          <PartTempo part={p} index={lo} styleTempo={style.tempo} />
        </div>
      ) : (
        <strong className="clips__what">
          {n} blocks, {song.slice(lo, hi + 1).reduce((s, q) => s + q.bars, 0)} bars
        </strong>
      )}
      <div className="song__group">
        <button
          className="btn"
          title="Copies right after (Ctrl+D)"
          onClick={() => {
            edit((s) => copyBlocks(s, lo, hi, hi + 1));
            onSelect({ kind: 'blocks', from: hi + 1, to: hi + n });
          }}
        >
          Duplicate
        </button>
        <button className="btn" title="Play these blocks twice in a row" onClick={() => edit((s) => repeatBlocks(s, lo, hi, 2))}>
          Repeat
        </button>
        {one && (
          <button
            className="btn"
            disabled={splitAt === null}
            title={splitAt === null ? 'Tap a bar on the ruler inside this block to split there' : `Split at bar ${cursor! + 1}`}
            onClick={() => splitAt !== null && edit((s) => splitBlock(s, lo, splitAt, barLen))}
          >
            Split
          </button>
        )}
        <button
          className="btn"
          title="Copy (Ctrl+C), then choose a block and paste after it (Ctrl+V)"
          onClick={() => {
            clipboard = song.slice(lo, hi + 1);
            toast(`${n} ${n === 1 ? 'block' : 'blocks'} copied. Choose a block and press Paste.`);
          }}
        >
          Copy
        </button>
        <button
          className="btn"
          disabled={!clipboard.length}
          title="Paste after the chosen block (Ctrl+V)"
          onClick={() => {
            edit((s) => insertBlocks(s, clipboard, hi + 1));
            onSelect({ kind: 'blocks', from: hi + 1, to: hi + clipboard.length });
          }}
        >
          Paste
        </button>
        {one && p.lanes && (
          <button className="btn" title="Every part plays this block's section again, all its bars" onClick={() => edit((s) => resetLanes(s, lo))}>
            Reset parts
          </button>
        )}
        <button
          className="btn"
          aria-label="Remove"
          title="Remove (Delete)"
          onClick={() => {
            edit((s) => removeBlocks(s, lo, hi));
            onSelect(song.length > n ? { kind: 'blocks', from: Math.max(0, lo - 1), to: Math.max(0, lo - 1) } : null);
          }}
        >
          <I.Trash />
        </button>
      </div>
    </div>
  );
}

function LanePanel({ style, song, index, track, onSelect }: { style: Style; song: SongPart[]; index: number; track: string; onSelect: (s: Sel) => void }) {
  const p = song[index]!;
  const t = style.tracks.find((x) => x.id === track);
  if (!t) return null;
  const lane: LaneSetting = p.lanes?.[track] ?? {};
  const span = laneSpan(p, track);
  const from = lane.from ?? 0;
  const to = Math.min(p.bars, lane.to ?? p.bars);
  const set = (fn: (l: LaneSetting) => LaneSetting, merge?: string) => edit((s) => setLane(s, index, track, fn), merge);
  const same = song.filter((q) => q.section === p.section).length;
  return (
    <div className="song__edit clips__panel">
      <strong className="clips__what">
        <i style={{ background: PART_COLOR[t.part] }} aria-hidden="true" />
        {t.name} in {sectionName(p.section)}
      </strong>
      <div className="song__group">
        <button className="btn" aria-pressed={!lane.off} onClick={() => set((l) => ({ ...l, off: !l.off }))} title="Delete rests it too">
          {lane.off ? 'Rests here' : 'Plays here'}
        </button>
        <label className="clips__field">
          <span>Plays</span>
          <select
            className="input"
            value={lane.section ?? ''}
            disabled={!!lane.off}
            onChange={(e) => set((l) => ({ ...l, section: (e.target.value || undefined) as SectionId | undefined }))}
          >
            <option value="">{sectionName(p.section)} (the block's)</option>
            {placeable(style)
              .filter((s) => s !== p.section)
              .map((s) => (
                <option key={s} value={s}>
                  {sectionName(s)}
                  {style.sections[s]!.notes[track]?.length ? '' : ' (no notes)'}
                </option>
              ))}
          </select>
        </label>
      </div>
      {p.bars > 1 && (
        <div className="song__group" role="group" aria-label="Bars it plays">
          <span className="clips__label">Bars</span>
          <div className="song__stepper">
            <button
              className="btn"
              aria-label="Start a bar earlier"
              disabled={!!lane.off || from <= 0}
              onClick={() => set((l) => ({ ...l, from: from - 1 }), `lf-${p.id}-${track}`)}
            >
              −
            </button>
            <span>{from + 1}</span>
            <button
              className="btn"
              aria-label="Start a bar later"
              disabled={!!lane.off || from >= to - 1}
              onClick={() => set((l) => ({ ...l, from: from + 1 }), `lf-${p.id}-${track}`)}
            >
              +
            </button>
          </div>
          <span className="clips__label">to</span>
          <div className="song__stepper">
            <button
              className="btn"
              aria-label="End a bar earlier"
              disabled={!!lane.off || to <= from + 1}
              onClick={() => set((l) => ({ ...l, to: to - 1 }), `lt-${p.id}-${track}`)}
            >
              −
            </button>
            <span>{to}</span>
            <button
              className="btn"
              aria-label="End a bar later"
              disabled={!!lane.off || to >= p.bars}
              onClick={() => set((l) => ({ ...l, to: to + 1 }), `lt-${p.id}-${track}`)}
            >
              +
            </button>
          </div>
        </div>
      )}
      <div className="song__group">
        {same > 1 && (
          <button className="btn" title={`The same in every ${sectionName(p.section)} block`} onClick={() => edit((s) => laneToAll(s, index, track))}>
            Same in every {sectionName(p.section)}
          </button>
        )}
        <button className="btn" disabled={!p.lanes?.[track]} onClick={() => set(() => ({}))}>
          Reset
        </button>
        <button className="btn" onClick={() => onSelect({ kind: 'blocks', from: index, to: index })}>
          The block
        </button>
      </div>
      {!span && <span className="hint">Rests for the whole block.</span>}
    </div>
  );
}

function PlayedPanel({ style, song, index, track, onSelect }: { style: Style; song: SongPart[]; index: number; track: SongTrack; onSelect: (s: Sel) => void }) {
  const [grid, setGrid] = useState(QUANTIZE_GRIDS[2]!.ticks);
  const p = index >= 0 ? song[index] : undefined;
  const notes = p?.played?.[track.id] ?? [];
  // A row's change: over the chosen block, or over every block (the row's own panel).
  const each = (fn: (ns: Note[]) => Note[]) =>
    edit((s) => {
      let out = s;
      s.forEach((_, i) => {
        if (index >= 0 && i !== index) return;
        if (s[i]!.played?.[track.id]?.length) out = setPlayed(out, i, track.id, (ns) => fn(ns));
      });
      return out;
    });
  const count = index >= 0 ? notes.length : song.reduce((n, q) => n + (q.played?.[track.id]?.length ?? 0), 0);
  return (
    <div className="song__edit clips__panel">
      <strong className="clips__what">
        {track.name}
        {p ? ` over ${sectionName(p.section)}` : ''} · {count} {count === 1 ? 'note' : 'notes'}
      </strong>
      <div className="song__group">
        <select className="input" aria-label="Quantize grid" value={grid} onChange={(e) => setGrid(Number(e.target.value))}>
          {QUANTIZE_GRIDS.map((g) => (
            <option key={g.name} value={g.ticks}>
              {g.name}
            </option>
          ))}
        </select>
        <button className="btn" disabled={!count} onClick={() => each((ns) => quantizeNotes(ns, grid))} title="Move every note onto the grid">
          Quantize
        </button>
        <button className="btn" disabled={!count} onClick={() => each((ns) => quantizeNotes(ns, grid, 0.5))} title="Halfway to the grid: tighter, still human">
          Tighten
        </button>
        <div className="song__stepper" role="group" aria-label="Transpose">
          <button
            className="btn"
            aria-label="Down a semitone"
            title="Down a semitone (Shift: an octave)"
            disabled={!count}
            onClick={(e) => each((ns) => transposeNotes(ns, e.shiftKey ? -12 : -1))}
          >
            −
          </button>
          <span>Pitch</span>
          <button
            className="btn"
            aria-label="Up a semitone"
            title="Up a semitone (Shift: an octave)"
            disabled={!count}
            onClick={(e) => each((ns) => transposeNotes(ns, e.shiftKey ? 12 : 1))}
          >
            +
          </button>
        </div>
        {p && (
          <button className="btn" disabled={!count} onClick={() => edit((s) => setPlayed(s, index, track.id, () => []))} title="Clear these notes (Delete)">
            Clear
          </button>
        )}
      </div>
      <div className="song__group">
        <label className="clips__field">
          <span>Level</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={track.volume}
            aria-label={`${track.name} level`}
            onChange={(e) => setSongTrack(track.id, { volume: Number(e.target.value) }, `jvol-${track.id}`)}
          />
        </label>
        <span className="clips__label" title="The sound it plays">
          {soundDef(track.voice)?.name ?? track.voice}
        </span>
        <button
          className="btn"
          title="Remove this row and every note played on it"
          onClick={() => {
            change((s) => {
              const song2 = songOf(s).map((q) => {
                if (!q.played?.[track.id]) return q;
                const played = { ...q.played };
                delete played[track.id];
                const { played: _p, ...rest } = q;
                return Object.keys(played).length ? { ...rest, played } : rest;
              });
              const rest = songTracksOf(s).filter((t) => t.id !== track.id);
              const { songTracks: _t, ...base } = s;
              return { ...base, song: song2, ...(rest.length ? { songTracks: rest } : {}) };
            });
            onSelect(null);
          }}
        >
          Remove row
        </button>
      </div>
    </div>
  );
}
