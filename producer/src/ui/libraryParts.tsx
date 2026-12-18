// What the library's tabs share: the preview player, the song's key, the tempo filter, the
// filter lists and the rows (play, name and details, star, Add; drag one to where it goes).

import { useSyncExternalStore } from 'react';
import type { Style } from '../model';
import { songOf } from '../app/song';
import { parseChord } from '../theory/chords';
import type { LoopKey } from '../library/loops/loopCatalog';
import { LoopPreview } from '../library/preview';
import * as I from './icons';

export const preview = new LoopPreview();
export const DRAG_TYPE = 'application/x-lumora-library';

export const BPM_RANGES: { id: string; name: string; test: (b: number) => boolean }[] = [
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

export function usePreview() {
  return useSyncExternalStore(
    (f) => preview.subscribe(f),
    () => preview.state,
  );
}

export function FilterList({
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

export function Row(props: {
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
