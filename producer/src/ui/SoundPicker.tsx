// Choosing a part's sound, as on the keyboard's Voice Selection display: the
// kinds of voice across the top (the panel's voice buttons), the voices in a
// grid (pages turned with ◄ ► on a phone, a scrolling grid on a larger
// screen), the chosen one in green. A voice plays a short phrase when chosen,
// so it can be heard before keeping it. Favorites are kept on this device.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { SOUNDS, migrateVoice, onUserSoundsChange, soundDef } from '../audio/bank';
import type { SoundCategory, SoundInfo } from '../audio/types';
import { transport } from '../play/transport';
import { isMissingUserSound, userSoundMetas } from '../audio/userBank';
import { RECIPE_KIT_GROUPS, recipeKitCategory } from '../audio/kits/recipeKits';
import { Dialog } from './Dialog';
import { KeyboardVoicesDialog } from './KeyboardVoices';
import * as I from './icons';
import { useCompactParts } from './layout';
import { isSynthId } from '../audio/synth/presets';
import { isUserPatchId } from '../audio/synth/userPatches';
import { OpenSoundDesigner } from './SoundDesignerLazy';
import { OpenSampler } from './SamplerLazy';
import { OpenLoopLibrary } from './LoopLibraryLazy';
import { DEFAULT_FILTER, VoiceFilters, filterVoices, type VoiceFilter } from './VoiceFilters';
import { loadSounds } from '../brain/sounds/hearInstrument';
import type { SoundModel } from '../brain/sounds/soundModel';
import { canFindLike, soundsLikeThis } from '../brain/sounds/soundsLike';

// Kept in step with SOUNDS, which grows and shrinks as sounds are imported.
const BY_ID = new Map(SOUNDS.map((s) => [s.id, s]));
let soundsVersion = 0;
const listeners = new Set<() => void>();
onUserSoundsChange(() => {
  BY_ID.clear();
  for (const s of SOUNDS) BY_ID.set(s.id, s);
  soundsVersion++;
  for (const f of listeners) f();
});

/** Re-renders when imported sounds are added, renamed or removed. */
export function useSoundsVersion(): number {
  const [v, setV] = useState(soundsVersion);
  useEffect(() => {
    const f = () => setV(soundsVersion);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  return v;
}

export function soundName(id: string): string {
  const id2 = migrateVoice(id);
  return BY_ID.get(id2)?.name ?? soundDef(id2)?.name ?? 'Choose a sound';
}
/** The part's sound name; an imported sound missing on this device names its stand-in and says so. */
export function useSoundName(id: string): string {
  useSoundsVersion();
  const name = soundName(id);
  return isMissingUserSound(migrateVoice(id)) ? `${name} (imported sound not on this device)` : name;
}

/** A sound of the bank in the category a part usually uses (for a sound id that no longer exists). */
export function fallbackSound(drums: boolean): string {
  return (SOUNDS.find((s) => s.drums === drums) ?? SOUNDS[0])?.id ?? '';
}

async function audition(id: string, drums: boolean) {
  const engine = await transport.start();
  // The sound's samples load on first use (from the device after that): wait for them, a little.
  await Promise.race([engine.ready([id]), new Promise((r) => setTimeout(r, 4000))]);
  const t = transport.ctx!.currentTime + 0.03;
  const ch = '__audition';
  engine.mix(ch, { volume: 0.85, pan: 0, reverb: 0.15, mute: false });
  if (drums) {
    const beat = [36, 42, 38, 42, 36, 36, 38, 46];
    beat.forEach((p, i) => engine.play(ch, id, p, 108, t + i * 0.16, 0.15));
  } else {
    [60, 64, 67, 72].forEach((p, i) => engine.play(ch, id, p, 100, t + i * 0.2, 0.32));
    engine.play(ch, id, 48, 96, t + 0.8, 0.9);
    engine.play(ch, id, 60, 90, t + 0.8, 0.9);
    engine.play(ch, id, 64, 90, t + 0.8, 0.9);
    engine.play(ch, id, 67, 90, t + 0.8, 0.9);
  }
}

// ---- The kinds of voice (the panel's voice buttons) ----------------------------------

export type VoiceTab =
  | 'Piano'
  | 'E.Piano'
  | 'Organ'
  | 'Accordion'
  | 'Guitar'
  | 'Bass'
  | 'Strings'
  | 'Choir & Pad'
  | 'Brass'
  | 'Woodwind'
  | 'Synth'
  | 'Perc & Drum'
  | 'World'
  | 'EDM'
  | 'FX'
  | 'Favorites';

const TAB_OF: Record<SoundCategory, VoiceTab> = {
  Piano: 'Piano',
  Keys: 'E.Piano',
  Organ: 'Organ',
  'Accordion & harmonica': 'Accordion',
  Guitar: 'Guitar',
  Bass: 'Bass',
  Strings: 'Strings',
  Vocal: 'Choir & Pad',
  Pad: 'Choir & Pad',
  Brass: 'Brass',
  'Synth brass': 'Synth',
  Woodwind: 'Woodwind',
  'Synth lead': 'Synth',
  Bells: 'Perc & Drum',
  'Drum kits': 'Perc & Drum',
  Percussion: 'Perc & Drum',
  World: 'World',
  FX: 'FX',
};

export const VOICE_TABS: VoiceTab[] = [
  'Piano',
  'E.Piano',
  'Organ',
  'Accordion',
  'Guitar',
  'Bass',
  'Strings',
  'Choir & Pad',
  'Brass',
  'Woodwind',
  'Synth',
  'Perc & Drum',
  'World',
  'EDM',
  'FX',
  'Favorites',
];

/** The panel button a sound is under (EDM sounds are also listed under EDM). */
export function voiceTab(s: SoundInfo): VoiceTab {
  return TAB_OF[s.category];
}

function isEdm(s: SoundInfo): boolean {
  return s.id.startsWith('s-edm-') || s.tags.includes('edm');
}

/** The voices under a button: drum kits first under Perc & Drum, then the rest in the bank's order. */
export function voicesOf(tab: VoiceTab, favorites: readonly string[] = []): SoundInfo[] {
  if (tab === 'Favorites') return favorites.map((id) => BY_ID.get(id)).filter((s): s is SoundInfo => !!s);
  if (tab === 'EDM') return SOUNDS.filter(isEdm);
  const list = SOUNDS.filter((s) => TAB_OF[s.category] === tab);
  return tab === 'Perc & Drum' ? [...list.filter((s) => s.drums), ...list.filter((s) => !s.drums)] : list;
}

/** The kit categories ("House", "Jazz"...) a button lists kits of: EDM's under EDM, all under Perc & Drum. */
export function kitCategoriesOf(tab: VoiceTab): string[] {
  if (tab === 'EDM') return RECIPE_KIT_GROUPS.filter(([, edm]) => edm).map(([c]) => c);
  return tab === 'Perc & Drum' ? RECIPE_KIT_GROUPS.map(([c]) => c) : [];
}

/** A voice of the Studio pack (multi-sampled recordings). */
export function isStudio(id: string): boolean {
  return id.startsWith('s-pro-');
}

// ---- Favorites (this device) ---------------------------------------------------------

const FAV_KEY = 'lumora.producer.favoriteVoices';

export function loadFavorites(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(FAV_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && BY_ID.has(x)) : [];
  } catch {
    return [];
  }
}

function saveFavorites(ids: string[]) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(ids));
  } catch {
    // Not kept (private browsing): they last while the app is open.
  }
}

// ---- The display ---------------------------------------------------------------------

/** Voices on one page: as many rows as fit the grid's height, its columns by width. */
function usePageSize(grid: RefObject<HTMLDivElement | null>, on: boolean) {
  const [size, setSize] = useState({ cols: 2, rows: 6 });
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el || !on) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const rowH = parseFloat(cs.getPropertyValue('--row')) || 44;
      const gap = parseFloat(cs.rowGap) || 2;
      // Two columns on a phone held upright, more as the width allows (a long name needs about 176 px).
      const cols = Math.max(Math.min(2, Math.floor(el.clientWidth / 150)), Math.floor((el.clientWidth + gap) / (176 + gap)), 1);
      const rows = Math.max(1, Math.floor((el.clientHeight + gap) / (rowH + gap)));
      setSize((s) => (s.cols === cols && s.rows === rows ? s : { cols, rows }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [grid, on]);
  return size;
}

export function SoundPicker({ value, drums, onPick, onClose }: { value: string; drums: boolean; onPick: (id: string) => void; onClose: () => void }) {
  const version = useSoundsVersion();
  const current = BY_ID.get(migrateVoice(value));
  const [favorites, setFavorites] = useState<string[]>(loadFavorites);
  const [tab, setTab] = useState<VoiceTab>(current ? voiceTab(current) : drums ? 'Perc & Drum' : 'Piano');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<VoiceFilter>(DEFAULT_FILTER);
  const [kitCat, setKitCat] = useState('');
  // "Sounds like this": the voices closest by ear to one (null: the usual lists).
  const [like, setLike] = useState<{ name: string; ids: string[] } | null>(null);
  const [soundModel, setSoundModel] = useState<SoundModel | null>(null);
  useEffect(() => {
    let live = true;
    void loadSounds().then((m) => live && setSoundModel(m));
    return () => {
      live = false;
    };
  }, []);
  const findLike = async () => {
    if (!current) return;
    const ids = await soundsLikeThis(current.id);
    setQ('');
    setLike({ name: current.name, ids });
  };
  const kitCats = useMemo(() => kitCategoriesOf(tab), [tab]);
  const [onKeyboard, setOnKeyboard] = useState(false);
  const [loops, setLoops] = useState(false);
  // The Sound Designer: '' for a new sound, else the sound it starts from.
  const [designing, setDesigning] = useState<string | null>(null);
  const editable = !!current && (isSynthId(current.id) || isUserPatchId(current.id));
  // The Sampler: '' for a new sound, else the sound of My sounds it opens.
  const [sampling, setSampling] = useState<string | null>(null);
  const sampled = !!current && userSoundMetas().some((m) => m.id === current.id && !!m.sampler);
  // A phone, or any screen held on its side: pages of voices, turned with ◄ ►.
  const paged = useCompactParts();
  const grid = useRef<HTMLDivElement>(null);
  const { cols, rows } = usePageSize(grid, paged);
  const per = cols * rows;

  const words = q.trim().toLowerCase();
  const tabList = useMemo(
    () => voicesOf(tab, favorites),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tab, favorites, version],
  );
  const shown = useMemo(
    () =>
      like
        ? like.ids.map((id) => BY_ID.get(id)).filter((s): s is SoundInfo => !!s)
        : words
          ? SOUNDS.filter((s) => `${s.name} ${s.tags.join(' ')} ${s.category} ${recipeKitCategory(s.id) ?? ''}`.toLowerCase().includes(words))
          : tab === 'Favorites'
            ? tabList
            : filterVoices(tabList, filter).filter((s) => !kitCat || !kitCats.includes(kitCat) || recipeKitCategory(s.id) === kitCat),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [words, tab, tabList, filter, version, kitCat, like],
  );
  const pages = paged ? Math.max(1, Math.ceil(shown.length / per)) : 1;
  const [page, setPage] = useState(0);
  // A new list opens on the page with the chosen voice (else the first).
  useEffect(() => {
    const at = shown.findIndex((s) => s.id === current?.id);
    setPage(paged && at >= 0 ? Math.floor(at / per) : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, words, per, paged, filter, kitCat, like]);
  const p = Math.min(page, pages - 1);
  const visible = paged ? shown.slice(p * per, p * per + per) : shown;

  // On a larger screen the chosen voice is scrolled into view when the display opens.
  useEffect(() => {
    if (paged) return;
    grid.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const toggleFavorite = (id: string) => {
    setFavorites((f) => {
      const next = f.includes(id) ? f.filter((x) => x !== id) : [...f, id];
      saveFavorites(next);
      return next;
    });
  };

  return (
    <Dialog label="Voice selection" onClose={onClose} className="dialog voices">
      {onKeyboard && (
        <KeyboardVoicesDialog
          current={value}
          onClose={() => setOnKeyboard(false)}
          onPick={(id) => {
            onPick(id);
            setOnKeyboard(false);
            onClose();
          }}
        />
      )}
      {designing !== null && (
        <OpenSoundDesigner
          start={designing || undefined}
          onClose={() => setDesigning(null)}
          onSaved={(id) => {
            onPick(id);
            setTab(voiceTab(BY_ID.get(id) ?? current!));
            setFilter({ ...DEFAULT_FILTER, group: 'mine' });
            setQ('');
          }}
        />
      )}
      {sampling !== null && (
        <OpenSampler
          start={sampling || undefined}
          kit={drums}
          onClose={() => setSampling(null)}
          onSaved={(id) => {
            onPick(id);
            const s = BY_ID.get(id);
            if (s) setTab(voiceTab(s));
            setFilter(DEFAULT_FILTER);
            setQ('');
          }}
        />
      )}
      {loops && <OpenLoopLibrary tab={drums ? 'fx' : 'loops'} onClose={() => setLoops(false)} />}
      <div className="voices__head">
        <h2>Voice Selection</h2>
        <span className="voices__now" title="The part's voice">
          {current?.name ?? (value ? soundName(value) : 'None')}
        </span>
        <button className="voices__close" aria-label="Close" title="Close" onClick={onClose}>
          <I.Close />
        </button>
      </div>
      <div className="voices__cats" role="tablist" aria-label="Kinds of voice">
        {VOICE_TABS.map((t) => (
          <button
            key={t}
            className="voices__cat"
            role="tab"
            aria-selected={!words && !like && t === tab}
            data-has={current && (t === voiceTab(current) || (t === 'EDM' && isEdm(current))) ? 'true' : undefined}
            onClick={() => {
              setQ('');
              setLike(null);
              setKitCat('');
              setTab(t);
              setFilter(DEFAULT_FILTER);
            }}
          >
            {t === 'Favorites' && <I.Star on />}
            {t}
          </button>
        ))}
      </div>
      {!words && !like && tab !== 'Favorites' && <VoiceFilters list={tabList} value={filter} onChange={setFilter} />}
      <div className="voices__tools">
        <button className="btn voices__kbd" title="Voices you bought for your keyboard, played through it over MIDI" onClick={() => setOnKeyboard(true)}>
          On my keyboard
        </button>
        <button className="btn voices__kbd" title="Loops and EDM FX (risers, impacts, vocal chops…) to add to the style" onClick={() => setLoops(true)}>
          Loops &amp; FX
        </button>
        {!words && kitCats.length > 0 && (
          <select
            className="input voices__kits"
            aria-label="Kind of kit"
            title="Show one kind of kit"
            value={kitCat}
            onChange={(e) => setKitCat(e.target.value)}
          >
            <option value="">All kits</option>
            {kitCats.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
        {!drums && (
          <>
            <button className="btn voices__design" title="Make a new sound in the Sound Designer" onClick={() => setDesigning('')}>
              New sound
            </button>
            {editable && (
              <button
                className="btn voices__design"
                title={isUserPatchId(current.id) ? 'Change this sound in the Sound Designer' : 'Start a new sound from this one in the Sound Designer'}
                onClick={() => setDesigning(current.id)}
              >
                Edit this sound
              </button>
            )}
            {current && canFindLike(current.id, soundModel) && (
              <button
                className="btn voices__design"
                aria-pressed={!!like}
                title="Voices that sound closest to this one"
                onClick={() => (like ? setLike(null) : void findLike())}
              >
                Sounds like this
              </button>
            )}
          </>
        )}
        <button
          className="btn voices__design"
          title={drums ? 'Record or open a sound and slice it into a kit' : 'Record or open a sound and play it as an instrument'}
          onClick={() => setSampling('')}
        >
          Sample a sound
        </button>
        {sampled && (
          <button className="btn voices__design" title="Change this sound in the Sampler" onClick={() => setSampling(current.id)}>
            Edit in Sampler
          </button>
        )}
        <input
          className="input voices__search"
          type="search"
          placeholder="Search voices"
          aria-label="Search voices"
          value={q}
          onChange={(e) => {
            setLike(null);
            setQ(e.target.value);
          }}
        />
        {paged && (
          <div className="voices__pager arrows" role="group" aria-label="Page">
            <button aria-label="Page before" disabled={p === 0} onClick={() => setPage(p - 1)}>
              <I.ArrowLeft />
            </button>
            <span className="voices__page" aria-live="polite">
              {p + 1}/{pages}
            </span>
            <button aria-label="Next page" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>
              <I.ArrowRight />
            </button>
          </div>
        )}
      </div>
      <div
        ref={grid}
        className="voices__grid"
        data-paged={paged || undefined}
        style={paged ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` } : undefined}
        role="listbox"
        aria-label={like ? `Sounds like ${like.name}` : words ? 'Voices found' : `${tab} voices`}
      >
        {visible.map((s) => {
          const fav = favorites.includes(s.id);
          return (
            <div key={s.id} className="voice" role="option" aria-selected={s.id === current?.id}>
              <button
                className="voice__pick"
                title={s.tags.slice(0, 4).join(', ')}
                onClick={() => {
                  onPick(s.id);
                  void audition(s.id, s.drums);
                }}
              >
                <span className="voice__name">{s.name}</span>
                {isStudio(s.id) && <span className="voice__studio">Studio</span>}
              </button>
              <button
                className="voice__star"
                aria-pressed={fav}
                aria-label={fav ? `Take ${s.name} out of Favorites` : `Add ${s.name} to Favorites`}
                title={fav ? 'In Favorites' : 'Add to Favorites'}
                onClick={() => toggleFavorite(s.id)}
              >
                <I.Star on={fav} />
              </button>
            </div>
          );
        })}
        {shown.length === 0 && (
          <p className="voices__none">{words ? 'No voice matches.' : tab === 'Favorites' ? 'Tap the star of a voice to keep it here.' : 'No voices here.'}</p>
        )}
      </div>
      {drums !== !!current?.drums && current && (
        <p className="voices__note">
          {drums ? 'This part is a drum part: a drum kit plays a different drum on each key.' : 'A drum kit on this part plays drums, not notes.'}
        </p>
      )}
      <div className="dialog__foot voices__foot">
        <button className="btn btn--primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
