// Choosing the sound of one drum key: any key of any kit (the 808's kick on
// the kick key, the EDM kit's clap on the clap key). The kits on the left,
// the chosen kit's keys by kind on the right; a key plays when tapped, and
// Set keeps it.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyLayer, Track } from '../model';
import { noteVelocity, soundAt, trackVoices } from '../model';
import { SOUNDS, migrateVoice, onUserSoundsChange } from '../audio/bank';
import { DRUM_CATEGORIES, DRUM_NOTE_NAMES, drumCategory, drumKeyName, type DrumCategory } from '../audio/drums';
import { isRecipeKit, recipeKitCategory } from '../audio/kits/recipeKits';
import { yamahaKeyCategory, yamahaKeyName } from '../audio/kits/yamahaMap';
import { kitKeys } from '../audio/sampler';
import { kitKeyName } from '../audio/kits/keyNames';
import { Dialog } from './Dialog';
import { setKeyLayers, setKeySound, useApp } from '../store/state';
import { LAYER_DELAY, LAYER_TUNE, MAX_LAYERS, layersOf, playKey } from '../app/layers';
import * as I from './icons';
import { transport } from '../play/transport';
import { soundName } from './SoundPicker';
import { StarButton } from './StarButton';
import { useFavorites } from '../store/favorites';

export const KITS = SOUNDS.filter((s) => s.drums);
// Imported kits join (and leave) the list in place, so every user sees them.
onUserSoundsChange(() => KITS.splice(0, KITS.length, ...SOUNDS.filter((s) => s.drums)));

export { kitKeyName };

/** "Analog 808 Kit · Kick": what a key plays, for the pads and the pickers. */
export function keySoundLabel(sound: { voice: string; pitch: number }): string {
  return `${soundName(sound.voice)} · ${kitKeyName(sound.voice, sound.pitch)}`;
}

/** The kits by category ("House", "Jazz"... as the recipe kit library groups them; any other kit under "More kits"). */
export function kitsByCategory(): [string, typeof KITS][] {
  const out = new Map<string, typeof KITS>();
  for (const k of KITS) {
    const c = recipeKitCategory(k.id) ?? 'More kits';
    let list = out.get(c);
    if (!list) out.set(c, (list = []));
    list.push(k);
  }
  return [...out.entries()];
}

/** Play key `pitch` of kit `voice` through the track's channel. */
export async function auditionKey(track: Track, voice: string, pitch: number) {
  const engine = await transport.start();
  // The kit's samples load on first use (from the device after that): wait for them, a little.
  await Promise.race([engine.ready([voice]), new Promise((r) => setTimeout(r, 4000))]);
  engine.play(track.id, voice, pitch, 110, transport.ctx!.currentTime + 0.01, 0.6);
}

/** The keys kit `kit` has a sound on (null until the list of samples is read). */
export function useKitKeys(kit: string): number[] | null {
  const [keys, setKeys] = useState<number[] | null>(null);
  useEffect(() => {
    let live = true;
    setKeys(null);
    void kitKeys(kit).then((k) => live && setKeys(k ?? null));
    return () => {
      live = false;
    };
  }, [kit]);
  return keys;
}

/** Kit `kit`'s named keys of each kind, lowest first (every named key while `keys` is null). */
export function kitGroups(keys: number[] | null, kit?: string): (readonly [DrumCategory, number[]])[] {
  const yamaha = !!kit && isRecipeKit(migrateVoice(kit));
  const named = (yamaha && keys ? keys : Object.keys(DRUM_NOTE_NAMES).map(Number)).filter((p) => !keys || keys.includes(p));
  const kind = yamaha ? yamahaKeyCategory : drumCategory;
  return DRUM_CATEGORIES.map((c) => [c, named.filter((p) => kind(p) === c)] as const).filter(([, ps]) => ps.length > 0);
}

/** The kits by category and the chosen kit's keys by kind: tap a key to hear it and choose it. */
function KitKeys({
  track,
  kit,
  setKit,
  chosen,
  onChoose,
}: {
  track: Track;
  kit: string;
  setKit: (k: string) => void;
  chosen: number | null;
  onChoose: (p: number) => void;
}) {
  const keys = useKitKeys(kit);
  const groups = useMemo(() => kitGroups(keys, kit), [keys, kit]);
  // Starred kits first (the star is the one the Sound picker sets).
  const starred = useFavorites('sound');
  const byCategory = useMemo(() => {
    const favs = KITS.filter((k) => starred.includes(k.id));
    const all = kitsByCategory();
    return favs.length ? ([['Favorites', favs], ...all] as typeof all) : all;
  }, [starred]);
  // The chosen kit in view (a phone shows the kits in a row).
  const kits = useRef<HTMLDivElement>(null);
  useEffect(() => {
    kits.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, []);
  return (
    <>
      <div className="keysound__kit">
        <span>
          Kit: <b>{soundName(kit)}</b>
        </span>
        <StarButton kind="sound" id={kit} name={soundName(kit)} />
      </div>
      <div className="sounds">
        <div ref={kits} className="sounds__cats" role="listbox" aria-label="Kits">
          {byCategory.map(([c, list]) => (
            <div key={c} role="group" aria-label={c} className="keysound__group">
              <h3>{c}</h3>
              {list.map((k) => (
                <button key={k.id} role="option" aria-selected={k.id === kit} onClick={() => setKit(k.id)}>
                  {k.name}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="sounds__list keysound__keys" role="listbox" aria-label={`Keys of the ${soundName(kit)}`}>
          {groups.map(([c, ps]) => (
            <div key={c} className="keysound__group">
              <h3>{c}</h3>
              {ps.map((p) => (
                <button
                  key={p}
                  role="option"
                  aria-selected={p === chosen}
                  onClick={() => {
                    onChoose(p);
                    void auditionKey(track, kit, p);
                  }}
                >
                  {kitKeyName(kit, p)}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/** Hear key `pitch` of `track` as it plays: its sound and its layers. */
async function auditionLayered(track: Track, pitch: number) {
  const engine = await transport.start();
  await Promise.race([engine.ready(trackVoices([track])), new Promise((r) => setTimeout(r, 4000))]);
  const velocity = noteVelocity(track, pitch, 110);
  if (velocity) playKey(engine, track, pitch, velocity, transport.ctx!.currentTime + 0.01, 0.6);
}

/** A new layer starts a little under the main sound, in tune, on time. */
const NEW_LAYER = { level: 0.8, tune: 0, delay: 0 };

export function KeySoundPicker({
  track: given,
  pitch,
  onClose,
  layersFirst = false,
}: {
  track: Track;
  pitch: number;
  onClose: () => void;
  layersFirst?: boolean;
}) {
  // The track as it is now (layers change while the window is open).
  const { style } = useApp();
  const track = style?.tracks.find((t) => t.id === given.id) ?? given;
  const now = soundAt(track, pitch);
  const own = !!track.keySounds?.[pitch];
  const [tab, setTab] = useState<'sound' | 'layers'>(layersFirst ? 'layers' : 'sound');
  const [kit, setKit] = useState(migrateVoice(now.voice));
  const [key, setKey] = useState<number | null>(now.pitch);
  // Choosing a layer's sound: which layer (its index, or the next one to add), and the sound picked so far.
  const [picking, setPicking] = useState<{ index: number; kit: string; key: number | null } | null>(null);
  const layers = layersOf(track, pitch);
  const setLayers = (list: KeyLayer[], merge?: string) => setKeyLayers(track.id, pitch, list, merge);
  const changed = key !== null && (kit !== migrateVoice(now.voice) || key !== now.pitch);
  const name = kitKeyName(track.voice, pitch);

  const tabs = (
    <div className="seg keysound__tabs" role="tablist" aria-label="Sound or layers">
      <button className="seg__btn" role="tab" aria-selected={tab === 'sound'} onClick={() => (setTab('sound'), setPicking(null))}>
        Sound
      </button>
      <button className="seg__btn" role="tab" aria-selected={tab === 'layers'} onClick={() => setTab('layers')}>
        {layers.length ? `Layers (${layers.length})` : 'Layers'}
      </button>
    </div>
  );

  if (tab === 'layers' && picking) {
    const done = picking.key !== null;
    return (
      <Dialog label={`Layer sound for the ${name} key`} onClose={onClose} className="dialog keysound">
        <h2>{picking.index < layers.length ? `Layer ${picking.index + 1} of the ${name} key` : `A layer for the ${name} key`}</h2>
        <KitKeys
          track={track}
          kit={picking.kit}
          setKit={(k) => setPicking({ ...picking, kit: k })}
          chosen={picking.key}
          onChoose={(p) => setPicking({ ...picking, key: p })}
        />
        <p className="hint">Tap a sound to hear it.</p>
        <div className="dialog__foot">
          <button className="btn" onClick={() => setPicking(null)}>
            Back
          </button>
          <span className="bar__grow" />
          <button
            className="btn btn--primary"
            disabled={!done}
            onClick={() => {
              if (picking.key === null) return;
              const sound = { voice: picking.kit, pitch: picking.key };
              const list = [...layers];
              if (picking.index < list.length) list[picking.index] = { ...list[picking.index]!, ...sound };
              else list.push({ ...sound, ...NEW_LAYER });
              setLayers(list);
              setPicking(null);
              void auditionLayered({ ...track, keyLayers: { ...(track.keyLayers ?? {}), [pitch]: list } }, pitch);
            }}
          >
            {picking.index < layers.length ? 'Use this sound' : 'Add layer'}
          </button>
        </div>
      </Dialog>
    );
  }

  if (tab === 'layers')
    return (
      <Dialog label={`Layers of the ${name} key`} onClose={onClose} className="dialog keysound">
        <h2>Sound of the {name} key</h2>
        {tabs}
        <div className="layers" role="list" aria-label="Layers">
          <div className="layers__row layers__row--main" role="listitem">
            <span className="layers__num">1</span>
            <span className="layers__name">
              <b>{keySoundLabel(now)}</b>
              <span className="hint">Main sound</span>
            </span>
          </div>
          {layers.map((l, i) => {
            const set = (patch: Partial<KeyLayer>) => {
              const list = layers.map((x, j) => (j === i ? { ...x, ...patch } : x));
              setLayers(list, `layer-${track.id}-${pitch}-${i}-${Object.keys(patch).join()}`);
            };
            return (
              <div key={i} className="layers__row" role="listitem">
                <span className="layers__num">{i + 2}</span>
                <button
                  className="layers__name layers__pick"
                  title="Choose this layer’s sound"
                  onClick={() => setPicking({ index: i, kit: migrateVoice(l.voice), key: l.pitch })}
                >
                  <b>{keySoundLabel(l)}</b>
                  <span className="hint">Change</span>
                </button>
                <label className="layers__field">
                  <span>Level</span>
                  <input type="range" min={0} max={100} value={Math.round(l.level * 100)} onChange={(e) => set({ level: Number(e.target.value) / 100 })} />
                  <output>{Math.round(l.level * 100)}%</output>
                </label>
                <label className="layers__field">
                  <span>Tune</span>
                  <input
                    type="range"
                    min={-LAYER_TUNE * 2}
                    max={LAYER_TUNE * 2}
                    value={Math.round(l.tune * 2)}
                    onChange={(e) => set({ tune: Number(e.target.value) / 2 })}
                    onDoubleClick={() => set({ tune: 0 })}
                  />
                  <output>{l.tune > 0 ? `+${l.tune}` : l.tune} st</output>
                </label>
                <label className="layers__field">
                  <span>Delay</span>
                  <input type="range" min={0} max={LAYER_DELAY} value={l.delay} onChange={(e) => set({ delay: Number(e.target.value) })} />
                  <output>{l.delay} ms</output>
                </label>
                <button
                  className="btn btn--ghost btn--icon layers__remove"
                  aria-label={`Remove layer ${i + 2}`}
                  title="Remove this layer"
                  onClick={() => setLayers(layers.filter((_, j) => j !== i))}
                >
                  <I.Trash />
                </button>
              </div>
            );
          })}
        </div>
        <p className="hint">
          {layers.length < MAX_LAYERS
            ? 'Add up to two more sounds to play with this key: two kicks for weight, a clap on the snare. '
            : 'This key plays three sounds together. '}
          On the keyboard it plays the main sound.
        </p>
        <div className="dialog__foot">
          <button
            className="btn"
            disabled={layers.length >= MAX_LAYERS}
            onClick={() => setPicking({ index: layers.length, kit: migrateVoice(now.voice), key: null })}
          >
            Add a layer
          </button>
          <button className="btn" onClick={() => void auditionLayered(track, pitch)}>
            Play the key
          </button>
          <span className="bar__grow" />
          <button className="btn btn--primary" onClick={onClose}>
            Done
          </button>
        </div>
      </Dialog>
    );

  return (
    <Dialog label={`Sound of the ${name} key`} onClose={onClose} className="dialog keysound">
      <h2>Sound of the {name} key</h2>
      {tabs}
      <p className="keysound__now">
        Plays now: <b>{keySoundLabel(now)}</b>
      </p>
      <KitKeys track={track} kit={kit} setKit={setKit} chosen={key} onChoose={setKey} />
      <p className="hint">Tap a sound to hear it. On the keyboard this key plays the kit's own sound.</p>
      <div className="dialog__foot">
        <button
          className="btn"
          disabled={!own}
          onClick={() => {
            setKeySound(track.id, pitch, null);
            onClose();
          }}
        >
          Use the kit's sound
        </button>
        <span className="bar__grow" />
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn btn--primary"
          disabled={!changed}
          onClick={() => {
            if (key !== null) setKeySound(track.id, pitch, { voice: kit, pitch: key });
            onClose();
          }}
        >
          Set
        </button>
      </div>
    </Dialog>
  );
}
