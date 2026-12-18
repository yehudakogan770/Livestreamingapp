// The Loops & FX library: 300+ loops (drums, bass, chords, arps, leads, percussion for twelve kinds
// of EDM) and 100+ EDM FX (risers, snare builds, downlifters, impacts, sub drops, reverse cymbals,
// sweeps, vocal chops, zaps, lasers, tape stops). Search and filter on the left, the list in the
// middle (play to hear one at the song's tempo and key; drag one onto a part, or Add), where it goes
// on the right. Loops become notes of the part, ready to edit; an FX becomes a note on a drum part.

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { PPQ, PART_COLOR, PART_NAMES, SECTIONS, SECTION_LABELS, type SectionId, type Style, type Track } from '../model';
import { change, getState, setUi, toast, useApp } from '../store/state';
import { songOf } from '../app/song';
import { parseChord } from '../theory/chords';
import { download } from '../app/files';
import { encodeWav } from '../formats/wav';
import { Dialog } from './Dialog';
import * as I from './icons';
import {
  GENRES,
  GENRE_NAMES,
  LOOP_TYPES,
  LOOP_TYPE_NAMES,
  allLoops,
  keyName,
  keyShort,
  type Genre,
  type Loop,
  type LoopKey,
  type LoopType,
} from '../library/loops/loopCatalog';
import { FX_KINDS, FX_KIND_NAMES, FX_LIST, fxAudio, type FxDef, type FxKind } from '../library/fx/fxSounds';
import { fxSeconds } from '../library/fx/fxCatalog';
import { LoopPreview } from '../library/preview';
import { addFx, addLoop, fxTicks, loopTrack, trackIsEmpty, type FxAt } from '../library/apply';
import { soundName } from './SoundPicker';
import { toggleFavorite, useFavorites } from '../store/favorites';
import './loopLibrary.css';

export type LibraryTab = 'loops' | 'fx';

export interface LoopLibraryProps {
  onClose: () => void;
  tab?: LibraryTab;
}

const preview = new LoopPreview();
const DRAG_TYPE = 'application/x-lumora-library';

const BPM_RANGES: { id: string; name: string; test: (b: number) => boolean }[] = [
  { id: '', name: 'Any tempo', test: () => true },
  { id: 'slow', name: 'Up to 125 BPM', test: (b) => b <= 125 },
  { id: 'mid', name: '126–135 BPM', test: (b) => b >= 126 && b <= 135 },
  { id: 'fast', name: '136–150 BPM', test: (b) => b >= 136 && b <= 150 },
  { id: 'dnb', name: 'Over 150 BPM', test: (b) => b > 150 },
];

/** The song's key: from its first chord (an "Am" song is in A minor), else the source chord's root. */
export function songKey(style: Style | null): LoopKey | null {
  if (!style) return null;
  for (const part of songOf(style))
    for (const name of part.chords) {
      const c = name.trim() ? parseChord(name.trim()) : null;
      if (c) return { root: c.root, minor: c.type.startsWith('min') };
    }
  return { root: style.source.root, minor: style.source.type.startsWith('min') };
}

function usePreview() {
  return useSyncExternalStore(
    (f) => preview.subscribe(f),
    () => preview.state,
  );
}

function fxLength(d: FxDef, tempo: number): string {
  if (d.beats !== undefined) {
    const bars = d.beats / 4;
    return Number.isInteger(bars) ? (bars === 1 ? '1 bar' : `${bars} bars`) : `${d.beats} beats`;
  }
  return `${fxSeconds(d, tempo).toFixed(1)} s`;
}

export function LoopLibrary({ onClose, tab: startTab = 'loops' }: LoopLibraryProps) {
  const { style, ui } = useApp();
  const playing = usePreview();
  const [tab, setTab] = useState<LibraryTab>(startTab);
  const [q, setQ] = useState('');
  const [type, setType] = useState<LoopType | ''>('');
  const [genre, setGenre] = useState<Genre | ''>('');
  const [key, setKey] = useState('');
  const [bpm, setBpm] = useState('');
  const [kind, setKind] = useState<FxKind | ''>('');
  const [chosen, setChosen] = useState<string | null>(null);
  // Hearing: the song's tempo and key (when a style is open), or each loop's own.
  const [atSong, setAtSong] = useState(true);
  // Where it goes.
  const [section, setSection] = useState<SectionId>(ui.section);
  const [part, setPart] = useState<string>('');
  const [mode, setMode] = useState<'replace' | 'merge'>('replace');
  const [useSound, setUseSound] = useState<boolean | null>(null);
  const [lengthen, setLengthen] = useState(true);
  const [fxAt, setFxAt] = useState<'auto' | 'start' | 'end' | number>('auto');
  const [dropOn, setDropOn] = useState<string | null>(null);
  // Only the starred loops or FX.
  const [favOnly, setFavOnly] = useState(false);
  const favLoops = useFavorites('loop');
  const favFx = useFavorites('fx');

  useEffect(() => () => preview.stop(), []);

  const loops = allLoops();
  const words = q.trim().toLowerCase();
  const keys = useMemo(() => [...new Set(loops.map((l) => keyName(l.key)))].sort(), [loops]);
  const shownLoops = useMemo(
    () =>
      loops.filter(
        (l) =>
          (!favOnly || favLoops.includes(l.id)) &&
          (!type || l.type === type) &&
          (!genre || l.genre === genre) &&
          (!key || keyName(l.key) === key) &&
          (BPM_RANGES.find((r) => r.id === bpm)?.test(l.bpm) ?? true) &&
          (!words ||
            `${l.name} ${l.tags.join(' ')} ${GENRE_NAMES[l.genre]} ${LOOP_TYPE_NAMES[l.type]} ${keyName(l.key)} ${l.bpm}`.toLowerCase().includes(words)),
      ),
    [loops, type, genre, key, bpm, words, favOnly, favLoops],
  );
  const shownFx = useMemo(
    () =>
      FX_LIST.filter(
        (d) =>
          (!favOnly || favFx.includes(d.id)) &&
          (!kind || d.kind === kind) &&
          (!words || `${d.name} ${d.tags.join(' ')} ${FX_KIND_NAMES[d.kind]}`.toLowerCase().includes(words)),
      ),
    [kind, words, favOnly, favFx],
  );

  const tempo = style?.tempo ?? 128;
  const sKey = songKey(style);
  const sections = style ? SECTIONS.filter((s) => style.sections[s]) : [];
  const sec = style && style.sections[section] ? section : (sections[0] ?? null);
  const chosenLoop = tab === 'loops' ? loops.find((l) => l.id === chosen) : undefined;
  const chosenFx = tab === 'fx' ? FX_LIST.find((d) => d.id === chosen) : undefined;
  const drumTracks = style?.tracks.filter((t) => t.follow === 'fixed') ?? [];

  /** The part a loop goes on: the one chosen, else the loop's own part. */
  const targetFor = (l: Loop): Track | undefined => (style ? (style.tracks.find((t) => t.id === part) ?? loopTrack(style, l)) : undefined);
  const fxTarget = (): Track | undefined => drumTracks.find((t) => t.id === part) ?? drumTracks.find((t) => t.part === 'rhythm2') ?? drumTracks[0];

  const playLoop = (l: Loop) => {
    if (playing?.id === l.id) return preview.stop();
    void preview.playLoop(l, { tempo: atSong && style ? style.tempo : l.bpm, key: atSong && sKey ? sKey : l.key, beatsPerBar: style?.beatsPerBar ?? 4 }, style);
  };
  const playFx = (d: FxDef) => {
    if (playing?.id === d.id) return preview.stop();
    void preview.playFx(d.id, tempo, style);
  };

  const add = (id: string, trackId?: string) => {
    const s = getState().style;
    if (!s || !sec) return;
    const loop = loops.find((l) => l.id === id);
    if (loop) {
      const track = (trackId && s.tracks.find((t) => t.id === trackId)) || targetFor(loop);
      if (!track) return;
      const drumsOk = (track.follow === 'fixed') === (loop.follow === 'fixed');
      if (!drumsOk) {
        toast(loop.follow === 'fixed' ? 'Drum loops go on a drum part (Rhythm 1 or 2).' : 'This loop plays notes: put it on a part that isn’t a drum part.');
        return;
      }
      const sound = useSound ?? trackIsEmpty(s, track.id);
      change((st) => addLoop(st, loop, { section: sec, track: track.id, mode, useSound: sound, lengthen }));
      setUi({ section: sec, track: track.id });
      toast(`${loop.name} added to ${track.name} in ${SECTION_LABELS[sec]}`);
      return;
    }
    const fx = FX_LIST.find((d) => d.id === id);
    if (!fx) return;
    const track = (trackId && drumTracks.find((t) => t.id === trackId)) || fxTarget();
    if (!track || track.follow !== 'fixed') {
      toast('An FX goes on a drum part (Rhythm 1 or 2).');
      return;
    }
    const at: FxAt = fxAt === 'auto' ? fx.place : fxAt;
    const r = addFx(s, id, { section: sec, track: track.id, at });
    if (!r.ok) {
      toast('Every free key of that drum part is in use: choose the other drum part.');
      return;
    }
    change(() => r.style);
    setUi({ section: sec, track: track.id });
    toast(
      r.clipped
        ? `${fx.name} is longer than ${SECTION_LABELS[sec]}: it starts with the section`
        : `${fx.name} added to ${track.name} in ${SECTION_LABELS[sec]}`,
    );
  };

  const saveWav = (d: FxDef) => {
    const [l, r] = fxAudio(d, tempo);
    const bytes = encodeWav([l, r], 44100, 24);
    const name = `${d.name.replace(/[·"]/g, '').replace(/\s+/g, ' ').trim()}${d.beats !== undefined ? ` ${Math.round(tempo)} BPM` : ''}.wav`;
    download(bytes, name, 'audio/wav');
  };

  const rows = tab === 'loops' ? shownLoops : shownFx;
  const loopLonger = !!(chosenLoop && style && sec && (style.sections[sec]?.bars ?? 0) < chosenLoop.bars);
  const chosenTrack = chosenLoop ? targetFor(chosenLoop) : chosenFx ? fxTarget() : undefined;
  const soundDefault = chosenLoop && style && chosenTrack ? trackIsEmpty(style, chosenTrack.id) : false;
  const fxBars = chosenFx && style ? fxTicks(style, chosenFx.id) / (style.beatsPerBar * PPQ) : 0;

  return (
    <Dialog label="Loops and FX" onClose={onClose} className="dialog loops">
      <div className="loops__head">
        <h2>Loops &amp; FX</h2>
        <div className="seg" role="radiogroup" aria-label="Show">
          {(['loops', 'fx'] as const).map((t) => (
            <button
              key={t}
              className="seg__btn"
              role="radio"
              aria-checked={tab === t}
              onClick={() => {
                setTab(t);
                setChosen(null);
                setPart('');
              }}
            >
              {t === 'loops' ? `Loops (${loops.length})` : `FX (${FX_LIST.length})`}
            </button>
          ))}
        </div>
        <input
          className="input loops__search"
          type="search"
          placeholder={tab === 'loops' ? 'Search loops' : 'Search FX'}
          aria-label="Search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="voices__close" aria-label="Close" title="Close" onClick={onClose}>
          <I.Close />
        </button>
      </div>

      <div className="loops__body">
        <nav className="loops__filters" aria-label="Filters">
          <div className="loops__filter" role="radiogroup" aria-label="Show">
            <button className="loops__opt" role="radio" aria-checked={!favOnly} onClick={() => setFavOnly(false)}>
              {tab === 'loops' ? 'All loops' : 'All FX'}
            </button>
            <button className="loops__opt loops__opt--fav" role="radio" aria-checked={favOnly} onClick={() => setFavOnly(true)}>
              <I.Star on={favOnly} />
              Favorites ({tab === 'loops' ? favLoops.length : favFx.length})
            </button>
          </div>
          {tab === 'loops' ? (
            <>
              <FilterList
                label="Type"
                value={type}
                onChange={(v) => setType(v as LoopType | '')}
                items={LOOP_TYPES.map((t) => [t, LOOP_TYPE_NAMES[t]])}
                all="All types"
              />
              <FilterList
                label="Kind of music"
                value={genre}
                onChange={(v) => setGenre(v as Genre | '')}
                items={GENRES.map((g) => [g, GENRE_NAMES[g]])}
                all="All kinds"
              />
              <label className="field">
                <span>Key</span>
                <select className="input" value={key} onChange={(e) => setKey(e.target.value)}>
                  <option value="">Any key</option>
                  {keys.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Tempo</span>
                <select className="input" value={bpm} onChange={(e) => setBpm(e.target.value)}>
                  {BPM_RANGES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <FilterList
              label="Kind of FX"
              value={kind}
              onChange={(v) => setKind(v as FxKind | '')}
              items={FX_KINDS.map((k) => [k, FX_KIND_NAMES[k]])}
              all="All FX"
            />
          )}
        </nav>

        <div className="loops__list" role="listbox" aria-label={tab === 'loops' ? 'Loops' : 'FX'}>
          <div className="loops__count">
            {rows.length} {tab === 'loops' ? (rows.length === 1 ? 'loop' : 'loops') : 'FX'}
            {style && <span> · drag one onto a part, or Add</span>}
          </div>
          {tab === 'loops'
            ? shownLoops.map((l) => (
                <Row
                  key={l.id}
                  id={l.id}
                  name={l.name}
                  meta={[LOOP_TYPE_NAMES[l.type], `${l.bpm} BPM`, keyShort(l.key), l.bars === 1 ? '1 bar' : `${l.bars} bars`, soundName(l.sound)]}
                  color={PART_COLOR[l.part]}
                  fav={favLoops.includes(l.id)}
                  onFav={() => toggleFavorite('loop', l.id)}
                  chosen={chosen === l.id}
                  playing={playing?.id === l.id}
                  canAdd={!!style}
                  onChoose={() => setChosen(l.id)}
                  onPlay={() => {
                    setChosen(l.id);
                    playLoop(l);
                  }}
                  onAdd={() => add(l.id)}
                />
              ))
            : shownFx.map((d) => (
                <Row
                  key={d.id}
                  id={d.id}
                  name={d.name}
                  meta={[FX_KIND_NAMES[d.kind], fxLength(d, tempo), ...(d.note ? [d.note] : []), ...(d.beats !== undefined ? ['fits the tempo'] : [])]}
                  color="var(--ink-3)"
                  fav={favFx.includes(d.id)}
                  onFav={() => toggleFavorite('fx', d.id)}
                  chosen={chosen === d.id}
                  playing={playing?.id === d.id}
                  canAdd={!!style}
                  onChoose={() => setChosen(d.id)}
                  onPlay={() => {
                    setChosen(d.id);
                    playFx(d);
                  }}
                  onAdd={() => add(d.id)}
                />
              ))}
          {rows.length === 0 && (
            <p className="loops__none">
              {favOnly && !words && !(tab === 'loops' ? type || genre || key || bpm : kind)
                ? `No favorite ${tab === 'loops' ? 'loops' : 'FX'} yet. Star one with the star on its row.`
                : 'Nothing matches. Try fewer words or another filter.'}
            </p>
          )}
        </div>

        <aside className="loops__side" aria-label="Where it goes">
          <section className="loops__group">
            <h3>Hear it</h3>
            {tab === 'loops' && (
              <div className="seg" role="radiogroup" aria-label="Tempo and key">
                <button className="seg__btn" role="radio" aria-checked={atSong && !!style} disabled={!style} onClick={() => setAtSong(true)}>
                  Song {style ? `${Math.round(tempo)} · ${sKey ? keyShort(sKey) : ''}` : ''}
                </button>
                <button className="seg__btn" role="radio" aria-checked={!atSong || !style} onClick={() => setAtSong(false)}>
                  Loop’s own
                </button>
              </div>
            )}
            <p className="loops__hint">
              {tab === 'loops'
                ? atSong && style
                  ? 'At the song’s tempo, over chords in its key. Loops follow the chords you play.'
                  : 'At each loop’s own tempo, over chords in its own key.'
                : `Made at ${Math.round(tempo)} BPM: risers and builds last exactly their bars.`}
              {style && ' While the song plays, a preview starts on its next bar.'}
            </p>
            {chosenFx && (
              <button
                className="btn btn--small"
                onClick={() => saveWav(chosenFx)}
                title="Save this FX as a WAV file (for the keyboard's USB audio player or another app)"
              >
                <I.Download />
                Save as WAV
              </button>
            )}
          </section>

          {style && sec ? (
            <section className="loops__group">
              <h3>Add to</h3>
              <label className="field">
                <span>Section</span>
                <select className="input" value={sec} onChange={(e) => setSection(e.target.value as SectionId)}>
                  {sections.map((s) => (
                    <option key={s} value={s}>
                      {SECTION_LABELS[s]} ({style.sections[s]!.bars} {style.sections[s]!.bars === 1 ? 'bar' : 'bars'})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Part</span>
                <select className="input" value={part} onChange={(e) => setPart(e.target.value)}>
                  <option value="">{tab === 'loops' ? 'The loop’s own part' : 'A drum part'}</option>
                  {(tab === 'fx' ? drumTracks : style.tracks).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              {tab === 'loops' ? (
                <>
                  <div className="seg" role="radiogroup" aria-label="The part's notes">
                    <button className="seg__btn" role="radio" aria-checked={mode === 'replace'} onClick={() => setMode('replace')}>
                      Replace notes
                    </button>
                    <button className="seg__btn" role="radio" aria-checked={mode === 'merge'} onClick={() => setMode('merge')}>
                      Play with them
                    </button>
                  </div>
                  <label className="loops__check">
                    <input type="checkbox" checked={useSound ?? soundDefault} onChange={(e) => setUseSound(e.target.checked)} />
                    Use the loop’s sound{chosenLoop ? ` (${soundName(chosenLoop.sound)})` : ''}
                  </label>
                  {loopLonger && (
                    <label className="loops__check">
                      <input type="checkbox" checked={lengthen} onChange={(e) => setLengthen(e.target.checked)} />
                      Make {SECTION_LABELS[sec]} {chosenLoop!.bars} bars long
                    </label>
                  )}
                </>
              ) : (
                <label className="field">
                  <span>Where</span>
                  <select
                    className="input"
                    value={String(fxAt)}
                    onChange={(e) =>
                      setFxAt(e.target.value === 'auto' || e.target.value === 'start' || e.target.value === 'end' ? e.target.value : Number(e.target.value))
                    }
                  >
                    <option value="auto">Where it belongs{chosenFx ? ` (${chosenFx.place === 'end' ? 'ends with the section' : 'at its start'})` : ''}</option>
                    <option value="end">Ending with the section</option>
                    <option value="start">At the section’s start</option>
                    {Array.from({ length: style.sections[sec]!.bars }, (_, b) => (
                      <option key={b} value={b}>
                        At bar {b + 1}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {tab === 'fx' && drumTracks.length === 0 && <p className="loops__hint">This style has no drum part to put FX on.</p>}
              {chosenFx && fxBars > (style.sections[sec]?.bars ?? 0) && (
                <p className="loops__hint">It is longer than {SECTION_LABELS[sec]}: it will start with the section.</p>
              )}
              <button className="btn btn--primary" disabled={!chosen} onClick={() => chosen && add(chosen)}>
                <I.Plus />
                {chosenTrack ? `Add to ${chosenTrack.name}` : 'Add'}
              </button>

              <div className="loops__drops" aria-label="Drop on a part">
                {(tab === 'fx' ? drumTracks : style.tracks).map((t) => (
                  <div
                    key={t.id}
                    className="loops__drop"
                    data-over={dropOn === t.id || undefined}
                    style={{ borderLeftColor: PART_COLOR[t.part] }}
                    onDragOver={(e) => {
                      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'copy';
                      setDropOn(t.id);
                    }}
                    onDragLeave={() => setDropOn((d) => (d === t.id ? null : d))}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDropOn(null);
                      const id = e.dataTransfer.getData(DRAG_TYPE);
                      if (id) add(id, t.id);
                    }}
                  >
                    <strong>{t.name}</strong>
                    <span>{PART_NAMES[t.part] !== t.name ? PART_NAMES[t.part] : soundName(t.voice)}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : (
            <section className="loops__group">
              <p className="loops__hint">Open a style to add loops and FX to it. You can listen to all of them here.</p>
            </section>
          )}
        </aside>
      </div>
    </Dialog>
  );
}

function FilterList({
  label,
  value,
  onChange,
  items,
  all,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  items: [string, string][];
  all: string;
}) {
  return (
    <div className="loops__filter" role="radiogroup" aria-label={label}>
      <span className="loops__filter-label">{label}</span>
      {[['', all] as [string, string], ...items].map(([id, name]) => (
        <button key={id || 'all'} className="loops__opt" role="radio" aria-checked={value === id} onClick={() => onChange(id)}>
          {name}
        </button>
      ))}
    </div>
  );
}

function Row(props: {
  id: string;
  name: string;
  meta: string[];
  color: string;
  chosen: boolean;
  playing: boolean;
  canAdd: boolean;
  fav: boolean;
  onFav: () => void;
  onChoose: () => void;
  onPlay: () => void;
  onAdd: () => void;
}) {
  return (
    <div
      className="loops__row"
      role="option"
      aria-selected={props.chosen}
      draggable={props.canAdd}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, props.id);
        e.dataTransfer.setData('text/plain', props.name);
        e.dataTransfer.effectAllowed = 'copy';
        props.onChoose();
      }}
      onClick={props.onChoose}
      onDoubleClick={props.onPlay}
    >
      <span className="loops__color" style={{ background: props.color }} />
      <button
        className="btn btn--icon btn--small loops__play"
        aria-label={props.playing ? `Stop ${props.name}` : `Play ${props.name}`}
        title={props.playing ? 'Stop' : 'Play'}
        aria-pressed={props.playing}
        onClick={(e) => {
          e.stopPropagation();
          props.onPlay();
        }}
      >
        {props.playing ? <I.Stop /> : <I.Play />}
      </button>
      <span className="loops__name">
        <strong>{props.name}</strong>
        <span className="loops__meta">{props.meta.join(' · ')}</span>
      </span>
      <button
        className="star-btn"
        aria-pressed={props.fav}
        aria-label={props.fav ? `Take ${props.name} out of Favorites` : `Add ${props.name} to Favorites`}
        title={props.fav ? 'In Favorites' : 'Add to Favorites'}
        onClick={(e) => {
          e.stopPropagation();
          props.onFav();
        }}
      >
        <I.Star on={props.fav} />
      </button>
      {props.canAdd && (
        <button
          className="btn btn--small loops__add"
          onClick={(e) => {
            e.stopPropagation();
            props.onChoose();
            props.onAdd();
          }}
        >
          Add
        </button>
      )}
    </div>
  );
}
