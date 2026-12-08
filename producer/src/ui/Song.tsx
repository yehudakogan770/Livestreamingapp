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
  barSlots,
  setBarChord,
  setPartBars,
  setPartChords,
  setSlot,
  slotBeats,
  songChordSlots,
  setPartSection,
  songBars,
  songChords,
  songNotes,
  songOf,
} from '../app/song';
import { download, fileName, renderSongWav, saveSongMidi } from '../app/files';
import { NOTE_NAMES, chordName, parseBar, parseChart, parseChord } from '../theory/chords';
import { usePosition, stopAll } from './TopBar';
import * as I from './icons';
import { useCompactParts } from './layout';
import { sectionName } from './sectionNames';

/** Width of one bar on the timeline (a finger's width, at least). */
const BAR_W = 52;

/** Every chord type the arranger plays, in the picker's groups (each written as a chart writes it). */
const TYPE_GROUPS: { title: string; types: ChordType[] }[] = [
  { title: 'Major', types: ['maj', 'maj6', 'maj7', 'add9', 'maj6(9)'] },
  { title: 'Minor', types: ['min', 'min6', 'min7', 'minMaj7', 'min(9)'] },
  { title: 'Seventh', types: ['7', '7b5', '7(b9)', '7(#9)', '7(b13)', '7#11'] },
  { title: 'Suspended', types: ['sus4', 'sus2', '7sus4', '1+5', '1+8'] },
  { title: 'Dim / Aug', types: ['dim', 'dim7', 'min7b5', 'aug', '7aug', 'maj7aug'] },
  { title: 'Extended', types: ['7(9)', '7(13)', 'maj7(9)', 'maj7#11', 'min7(9)', 'min7(11)', 'minMaj7(9)'] },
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
  const [chart, setChart] = useState(false);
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
                const slots = own ? barSlots(own) : [];
                const label = slots.length > 1 ? slots.map((t) => (t === '.' ? '–' : t)).join(' ') : chordName(c);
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
                    {slots.length > 1 ? slots.map((t, i) => <span key={i}>{t === '.' ? '–' : t}</span>) : chordName(c)}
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
        <ChordPicker key={bar} bar={bar} style={style} song={song} onClose={() => setBar(null)} />
      ) : chart && part ? (
        <ChartImport part={part} index={index} onClose={() => setChart(false)} />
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
                <button className="btn" title="Fill this part's chords from a chord chart" onClick={() => setChart(true)}>
                  Chord chart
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

/** The beats a slot of a bar covers, for its tab: "Beats 1–2", "Beat 4". */
function beatsLabel(beats: number[], i: number, beatsPerBar: number): string {
  const a = beats[i]! + 1;
  const b = (beats[i + 1] ?? beatsPerBar) as number;
  return a === b ? `Beat ${a}` : `Beats ${a}–${b}`;
}

/**
 * The chord of one bar: type a name (or several, "F G", to change inside the
 * bar), or choose a root, a type and a bass note. A bar can be split at the
 * middle beat (beat 3 in 4/4) to play two chords; each half is chosen in turn.
 */
function ChordPicker({ bar, style, song, onClose }: { bar: number; style: Style; song: SongPart[]; onClose: () => void }) {
  const starts = partStarts(song);
  const own = ownChord(song, starts, bar);
  const bpb = Math.max(1, style.beatsPerBar);
  const slots = own ? barSlots(own) : [''];
  const n = Math.min(slots.length, bpb);
  const beats = slotBeats(n, bpb);
  const [slot, setSlotIndex] = useState(0);
  const at = Math.min(slot, n - 1);
  // The chord sounding at the start of the slot being chosen.
  const startBeat = beats[at] ?? 0;
  const sounding = useMemo(() => {
    const list = songChordSlots(song, style.source, bpb)[bar] ?? [];
    let c = list[0]?.chord ?? style.source;
    for (const s of list) if (s.beat <= startBeat) c = s.chord;
    return c;
  }, [song, style.source, bpb, bar, startBeat]);
  const token = slots[at] ?? '';
  const chosen = token && token !== '.' ? parseChord(token) : null;
  const cur = chosen ?? sounding;
  const [typed, setTyped] = useState(own);
  const typedOk = !typed.trim() || !!parseBar(typed);

  const write = (text: string) => {
    edit((s) => setBarChord(s, bar, text), `chord-${bar}`);
    setTyped(text);
  };
  const set = (name: string) => write(n > 1 ? setSlot(own, at, n, name) : name);
  const split = (on: boolean) => {
    if (on) {
      const first = own ? slots[0] || chordName(sounding) : chordName(sounding);
      write(`${first === '.' ? chordName(sounding) : first} ${chordName(sounding)}`);
      setSlotIndex(1);
    } else {
      write(chosen ? chordName(chosen) : (slots[0] ?? ''));
      setSlotIndex(0);
    }
  };
  const applyTyped = () => {
    if (typedOk && typed.trim() !== own) write(typed);
  };

  return (
    <div className="song__picker" role="dialog" aria-label={`Chord of bar ${bar + 1}`}>
      <div className="song__pickhead song__pickhead--typed">
        <strong>Bar {bar + 1}</strong>
        <input
          className="input song__typed"
          aria-label="Chord name"
          aria-invalid={!typedOk}
          placeholder={chordName(sounding)}
          value={typed}
          spellCheck={false}
          autoCapitalize="characters"
          autoComplete="off"
          onChange={(e) => setTyped(e.target.value)}
          onBlur={applyTyped}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              applyTyped();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === 'Escape') setTyped(own);
          }}
          title='Type a chord ("Am7", "C/E"), or two to change on beat 3 ("F G")'
        />
        {!typedOk && <span className="song__bad">Not a chord name</span>}
        {bpb >= 2 && (
          <div className="song__seg" role="group" aria-label="Chords in the bar">
            <button className="btn" aria-pressed={n <= 1} onClick={() => n > 1 && split(false)}>
              Whole bar
            </button>
            <button className="btn" aria-pressed={n > 1} onClick={() => n <= 1 && split(true)}>
              Two chords
            </button>
          </div>
        )}
        <button className="btn" disabled={!own} onClick={() => write('')} title="Keep the chord of the bar before">
          Keep previous
        </button>
        <button className="btn btn--primary" onClick={onClose}>
          Done
        </button>
      </div>
      {n > 1 && (
        <div className="song__halves" role="tablist" aria-label="Part of the bar">
          {beats.map((_, i) => {
            const t = slots[i] ?? '';
            return (
              <button key={i} className="btn" role="tab" aria-selected={i === at} aria-pressed={i === at} onClick={() => setSlotIndex(i)}>
                <span className="song__halfbeats">{beatsLabel(beats, i, bpb)}</span>
                <strong>{t && t !== '.' ? t : 'hold'}</strong>
              </button>
            );
          })}
        </div>
      )}
      <div className="song__pickrow">
        <div className="song__roots" role="group" aria-label="Root">
          {NOTE_NAMES.map((name, root) => (
            <button key={name} className="btn" aria-pressed={!!chosen && cur.root === root} onClick={() => set(chordName({ root, type: cur.type }))}>
              {name}
            </button>
          ))}
        </div>
        <label className="song__bass">
          <span>Bass</span>
          <select
            className="input"
            aria-label="Bass note"
            value={cur.bass ?? ''}
            onChange={(e) => {
              const b = e.target.value === '' ? undefined : Number(e.target.value);
              set(chordName(b === undefined ? { root: cur.root, type: cur.type } : { root: cur.root, type: cur.type, bass: b }));
            }}
          >
            <option value="">Root</option>
            {NOTE_NAMES.map((name, pc) =>
              pc === cur.root ? null : (
                <option key={name} value={pc}>
                  /{name}
                </option>
              ),
            )}
          </select>
        </label>
      </div>
      <div className="song__types">
        {TYPE_GROUPS.map((g) => (
          <div key={g.title} className="song__tgroup" role="group" aria-label={g.title}>
            <span>{g.title}</span>
            <div>
              {g.types.map((type) => (
                <button
                  key={type}
                  className="btn"
                  aria-pressed={!!chosen && cur.type === type}
                  onClick={() => set(chordName(cur.bass === undefined ? { root: cur.root, type } : { root: cur.root, type, bass: cur.bass }))}
                >
                  {chordName({ root: cur.root, type })}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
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
          : 'Bars between | marks, chords in a bar separated by spaces (two chords change on beat 3). An empty bar keeps the chord; % repeats the bar before.'}
        {read.unread.length > 0 && <span className="song__bad"> Not read: {read.unread.slice(0, 6).join(', ')}</span>}
      </p>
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
