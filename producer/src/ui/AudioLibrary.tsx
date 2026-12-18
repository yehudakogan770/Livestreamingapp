// The Audio tab of the Loops & FX library: audio loops (drums, tops, bass, chords and pads, arps,
// leads, vocal-style chops, risers) and one-shots (kicks, snares, claps, hats, 808s, impacts),
// made by Lumora from its own kits, synths and effects (library/audio). Play one to hear it at the
// song's tempo and in its key; put it on the song's audio tracks as warped clips (Add, or drag it
// onto a track on the right), or open it in the Sampler to chop and play.

import { useMemo, useState } from 'react';
import { PART_COLOR, barTicks, type PartId } from '../model';
import { toast, useApp } from '../store/state';
import { songOf, songTicks } from '../app/song';
import { audioTracksOf } from '../app/audioTracks';
import { pitchLabel } from '../app/warp';
import { download } from '../app/files';
import { encodeWav } from '../formats/wav';
import type { Clip } from '../audio/sampling/clip';
import { GENRES, GENRE_NAMES, keyName, keyShort, type Genre } from '../library/loops/loopCatalog';
import {
  AUDIO_LOOP_TYPES,
  AUDIO_SHOT_TYPES,
  AUDIO_TYPE_NAMES,
  AUDIO_TYPE_ONE,
  allAudioItems,
  type AudioItem,
  type AudioType,
} from '../library/audio/audioCatalog';
import { hearing, type Hearing } from '../library/audio/audioPlace';
import { addItemToSong, heardBuffer, itemBuffer, samplerClip } from '../library/audio/audioUse';
import { toggleFavorite, useFavorites } from '../store/favorites';
import { soundName } from './SoundPicker';
import { OpenSampler } from './SamplerLazy';
import { BPM_RANGES, DRAG_TYPE, FilterList, Row, preview, songKey, usePreview } from './libraryParts';
import * as I from './icons';

const NOTE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/** Each type's stripe: the color of the part it would be in a style. */
const TYPE_PART: Partial<Record<AudioType, PartId>> = {
  drums: 'rhythm1',
  top: 'rhythm2',
  kick: 'rhythm1',
  snare: 'rhythm1',
  clap: 'rhythm1',
  hat: 'rhythm2',
  bass: 'bass',
  '808': 'bass',
  chords: 'chord1',
  arp: 'phrase1',
  lead: 'phrase2',
  vocal: 'pad',
};

/** What an item is made from, in words. */
function madeFrom(item: AudioItem): string {
  if (item.recipe.kind === 'fx') return 'FX library';
  return soundName(item.sound);
}

function details(item: AudioItem): string[] {
  const out = [AUDIO_TYPE_ONE[item.type]];
  if (item.kind === 'loop') out.push(`${item.bpm} BPM`);
  if (item.key) out.push(keyShort(item.key));
  if (item.note !== undefined) out.push(NOTE[item.note]!);
  if (item.kind === 'loop') out.push(item.bars === 1 ? '1 bar' : `${item.bars} bars`);
  out.push(madeFrom(item));
  return out;
}

function errorText(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'This one could not be made on this device.';
}

const fileName = (item: AudioItem, h: Hearing) =>
  `${item.name.replace(/[·"]/g, '').replace(/\s+/g, ' ').trim()}${item.kind === 'loop' ? ` ${Math.round(h.bpm)} BPM` : ''}.wav`;

export function AudioPane({ words, onPick }: { words: string; onPick?: (clip: Clip, name: string) => void }) {
  const { style } = useApp();
  const playing = usePreview();
  const items = allAudioItems();
  const favs = useFavorites('audio');
  const [show, setShow] = useState<'' | 'loop' | 'shot'>('');
  const [type, setType] = useState<AudioType | ''>('');
  const [genre, setGenre] = useState<Genre | ''>('');
  const [key, setKey] = useState('');
  const [bpm, setBpm] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [atSong, setAtSong] = useState(true);
  const [track, setTrack] = useState('');
  const [bar, setBar] = useState(0);
  const [times, setTimes] = useState(1);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sampler, setSampler] = useState<{ clip: Clip; name: string } | null>(null);

  const keys = useMemo(() => [...new Set(items.flatMap((x) => (x.key ? [keyName(x.key)] : [])))].sort(), [items]);
  const types: readonly AudioType[] = show === 'loop' ? AUDIO_LOOP_TYPES : show === 'shot' ? AUDIO_SHOT_TYPES : [...AUDIO_LOOP_TYPES, ...AUDIO_SHOT_TYPES];
  const shown = useMemo(
    () =>
      items.filter(
        (x) =>
          (!favOnly || favs.includes(x.id)) &&
          (!show || x.kind === show) &&
          (!type || x.type === type) &&
          (!genre || x.genre === genre) &&
          (!key || (x.key && keyName(x.key) === key)) &&
          (!bpm || (x.kind === 'loop' && (BPM_RANGES.find((r) => r.id === bpm)?.test(x.bpm) ?? true))) &&
          (!words ||
            `${x.name} ${x.tags.join(' ')} ${GENRE_NAMES[x.genre]} ${AUDIO_TYPE_NAMES[x.type]} ${x.key ? keyName(x.key) : ''} ${x.kind === 'loop' ? x.bpm : 'one-shot'} ${x.processing} ${madeFrom(x)}`
              .toLowerCase()
              .includes(words)),
      ),
    [items, favOnly, favs, show, type, genre, key, bpm, words],
  );

  const sKey = songKey(style);
  const item = items.find((x) => x.id === chosen);
  const hearFor = (x: AudioItem): Hearing => (atSong && style ? hearing(x, style.tempo, sKey) : { bpm: x.bpm, pitch: 0 });
  const tracks = style ? audioTracksOf(style) : [];
  const trackId = tracks.some((t) => t.id === track) ? track : '';
  const songBars = style ? Math.max(1, Math.ceil(songTicks(style, songOf(style)) / barTicks(style))) : 1;
  const barCount = Math.min(512, songBars + 8);

  const play = (x: AudioItem) => {
    setChosen(x.id);
    if (playing?.id === x.id) return preview.stop();
    const h = hearFor(x);
    void preview.playAudio(
      x.id,
      () => heardBuffer(x, h),
      x.kind === 'loop',
      style,
      (e) => toast(errorText(e)),
    );
  };

  /** Run `job` for item `x`, showing that it works (the first time an item is made it takes a few seconds). */
  const work = async (x: AudioItem, job: () => Promise<void>) => {
    if (busy) return;
    setBusy(x.id);
    try {
      await job();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const add = (x: AudioItem, to: string | null = trackId || null) =>
    work(x, async () => {
      const s = style;
      if (!s) return;
      const h = hearing(x, s.tempo, sKey);
      const placed = await addItemToSong(x, { track: to, bar, times: x.kind === 'loop' ? times : 1, pitch: h.pitch });
      if (!placed) {
        toast('A song has up to 16 audio tracks: choose one of them to add it to.');
        return;
      }
      const name = placed.tracks.find((t) => t.id === placed.track)?.name ?? 'an audio track';
      toast(`${x.name} added to ${name} at bar ${bar + 1}. It's on the Song page.`);
    });

  const toSampler = (x: AudioItem) =>
    work(x, async () => {
      const clip = await samplerClip(x, hearFor(x));
      preview.stop();
      if (onPick) onPick(clip, x.name.slice(0, 60));
      else setSampler({ clip, name: x.name.slice(0, 60) });
    });

  const saveWav = (x: AudioItem) =>
    work(x, async () => {
      const h = hearFor(x);
      const buf = x.kind === 'loop' && (h.bpm !== x.bpm || h.pitch) ? await heardBuffer(x, h) : await itemBuffer(x);
      const chans = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c));
      download(encodeWav(chans, buf.sampleRate, 24), fileName(x, h), 'audio/wav');
    });

  const dropItem = (e: React.DragEvent): AudioItem | undefined => {
    e.preventDefault();
    setDropOn(null);
    const id = e.dataTransfer.getData(DRAG_TYPE);
    return items.find((x) => x.id === id);
  };
  const dropZone = (id: string, onItem: (x: AudioItem) => void) => ({
    'data-over': dropOn === id || undefined,
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setDropOn(id);
    },
    onDragLeave: () => setDropOn((d) => (d === id ? null : d)),
    onDrop: (e: React.DragEvent) => {
      const x = dropItem(e);
      if (x) {
        setChosen(x.id);
        onItem(x);
      }
    },
  });

  const h = item ? hearFor(item) : null;
  const songH = item && style ? hearing(item, style.tempo, sKey) : null;
  const working = !!item && busy === item.id;

  return (
    <div className="loops__body">
      {sampler && <OpenSampler recording={sampler} onClose={() => setSampler(null)} />}
      <nav className="loops__filters" aria-label="Filters">
        <div className="loops__filter" role="radiogroup" aria-label="Show">
          <button className="loops__opt" role="radio" aria-checked={!favOnly} onClick={() => setFavOnly(false)}>
            All audio
          </button>
          <button className="loops__opt loops__opt--fav" role="radio" aria-checked={favOnly} onClick={() => setFavOnly(true)}>
            <I.Star on={favOnly} />
            Favorites ({favs.length})
          </button>
        </div>
        <FilterList
          label="Loops or one-shots"
          value={show}
          onChange={(v) => {
            setShow(v as '' | 'loop' | 'shot');
            setType('');
          }}
          items={[
            ['loop', 'Loops'],
            ['shot', 'One-shots'],
          ]}
          all="Both"
        />
        <FilterList
          label="Type"
          value={type}
          onChange={(v) => setType(v as AudioType | '')}
          items={types.map((t) => [t, AUDIO_TYPE_NAMES[t]])}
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
      </nav>

      <div className="loops__list" role="listbox" aria-label="Audio loops and one-shots">
        <div className="loops__count">
          {shown.length} {shown.length === 1 ? 'sound' : 'sounds'}
          {style && <span> · drag one onto an audio track, or Add</span>}
        </div>
        {shown.map((x) => {
          const making = playing?.id === x.id && playing.busy;
          return (
            <Row
              key={x.id}
              id={x.id}
              name={x.name}
              meta={[...(making || busy === x.id ? ['Making…'] : []), ...details(x)]}
              color={TYPE_PART[x.type] ? PART_COLOR[TYPE_PART[x.type]!] : 'var(--ink-3)'}
              fav={favs.includes(x.id)}
              onFav={() => toggleFavorite('audio', x.id)}
              chosen={chosen === x.id}
              playing={playing?.id === x.id}
              canAdd={!!style}
              onChoose={() => setChosen(x.id)}
              onPlay={() => play(x)}
              onAdd={() => void add(x)}
            />
          );
        })}
        {shown.length === 0 && (
          <p className="loops__none">
            {favOnly && !words && !(show || type || genre || key || bpm)
              ? 'No favorite audio yet. Star one with the star on its row.'
              : 'Nothing matches. Try fewer words or another filter.'}
          </p>
        )}
      </div>

      <aside className="loops__side" aria-label="Where it goes">
        <section className="loops__group">
          <h3>Hear it</h3>
          <div className="seg" role="radiogroup" aria-label="Tempo and key">
            <button className="seg__btn" role="radio" aria-checked={atSong && !!style} disabled={!style} onClick={() => setAtSong(true)}>
              Song {style ? `${Math.round(style.tempo)} · ${sKey ? keyShort(sKey) : ''}` : ''}
            </button>
            <button className="seg__btn" role="radio" aria-checked={!atSong || !style} onClick={() => setAtSong(false)}>
              As made
            </button>
          </div>
          <p className="loops__hint">
            {atSong && style ? 'Loops play at the song’s tempo, moved to its key.' : 'Each at the tempo and key it was made in.'}
            {item && h && (h.bpm !== item.bpm || h.pitch) ? ` This one: ${Math.round(h.bpm)} BPM${h.pitch ? `, ${pitchLabel(h.pitch)}` : ''}.` : ''}
          </p>
          <p className="loops__hint">
            Made by Lumora from its own kits, synths and effects (saturation, sidechain, reverb, mastering), not recorded by musicians. Each is rendered on this
            device the first time (a few seconds), then kept here. Free to use in anything.
          </p>
          {item && (
            <div className="loops__acts">
              <button className="btn btn--small" disabled={working} onClick={() => void toSampler(item)} title="Chop and play it in the Sampler">
                {onPick ? 'Use in the Sampler' : 'Open in Sampler'}
              </button>
              <button className="btn btn--small" disabled={working} onClick={() => void saveWav(item)} title="Save it as a WAV file, as you hear it">
                <I.Download />
                Save WAV
              </button>
            </div>
          )}
        </section>

        {style ? (
          <section className="loops__group">
            <h3>Add to the song</h3>
            <label className="field">
              <span>Audio track</span>
              <select className="input" value={trackId} onChange={(e) => setTrack(e.target.value)}>
                <option value="">A new track</option>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>From bar</span>
              <select className="input" value={bar} onChange={(e) => setBar(Number(e.target.value))}>
                {Array.from({ length: barCount }, (_, b) => (
                  <option key={b} value={b}>
                    {b + 1}
                  </option>
                ))}
              </select>
            </label>
            {(!item || item.kind === 'loop') && (
              <label className="field">
                <span>Times</span>
                <select className="input" value={times} onChange={(e) => setTimes(Number(e.target.value))}>
                  {[1, 2, 4, 8, 16].map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? 'Once' : `${n} times`}
                      {item ? ` (${item.bars * n} bars)` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {item && songH && (
              <p className="loops__hint">
                {item.kind === 'loop' ? `Warped to follow the song’s tempo (made at ${item.bpm} BPM)` : 'At its own speed'}
                {songH.pitch ? `, moved ${pitchLabel(songH.pitch)} to ${sKey ? keyName(sKey) : 'the song’s key'}` : ''}. Change both on its clip.
                {item.type === 'riser' ? ` It lasts ${item.bars} ${item.bars === 1 ? 'bar' : 'bars'}: start it that far before the drop.` : ''}
              </p>
            )}
            <button className="btn btn--primary" disabled={!item || working} onClick={() => item && void add(item)}>
              <I.Plus />
              {working ? 'Making…' : 'Add to song'}
            </button>
            <div className="loops__drops" aria-label="Drop on an audio track or the Sampler">
              {tracks.map((t) => (
                <div key={t.id} className="loops__drop" style={{ borderLeftColor: '#7c95a8' }} {...dropZone(t.id, (x) => void add(x, t.id))}>
                  <strong>{t.name}</strong>
                  <span>
                    {t.clips.length} {t.clips.length === 1 ? 'clip' : 'clips'}
                  </span>
                </div>
              ))}
              {tracks.length < 16 && (
                <div className="loops__drop" style={{ borderLeftColor: 'var(--line-2)' }} {...dropZone('new', (x) => void add(x, null))}>
                  <strong>New track</strong>
                  <span>Audio</span>
                </div>
              )}
              <div className="loops__drop" style={{ borderLeftColor: 'var(--ink-3)' }} {...dropZone('sampler', (x) => void toSampler(x))}>
                <strong>Sampler</strong>
                <span>Chop and play</span>
              </div>
            </div>
          </section>
        ) : (
          <section className="loops__group">
            <p className="loops__hint">
              Open a style to put these on its audio tracks. You can listen to all of them here, open them in the Sampler and save them.
            </p>
          </section>
        )}
      </aside>
    </div>
  );
}
