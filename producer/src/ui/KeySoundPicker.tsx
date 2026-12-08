// Choosing the sound of one drum key: any key of any kit (the 808's kick on
// the kick key, the EDM kit's clap on the clap key). The kits on the left,
// the chosen kit's keys by kind on the right; a key plays when tapped, and
// Set keeps it.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Track } from '../model';
import { soundAt } from '../model';
import { SOUNDS, migrateVoice, onUserSoundsChange } from '../audio/bank';
import { DRUM_CATEGORIES, DRUM_NOTE_NAMES, drumCategory, drumKeyName, type DrumCategory } from '../audio/drums';
import { kitKeys } from '../audio/sampler';
import { Dialog } from './Dialog';
import { setKeySound } from '../store/state';
import { transport } from '../play/transport';
import { soundName } from './SoundPicker';

export const KITS = SOUNDS.filter((s) => s.drums);
// Imported kits join (and leave) the list in place, so every user sees them.
onUserSoundsChange(() => KITS.splice(0, KITS.length, ...SOUNDS.filter((s) => s.drums)));

/** "TR-808 Kit · Kick": what a key plays, for the pads and the pickers. */
export function keySoundLabel(sound: { voice: string; pitch: number }): string {
  return `${soundName(sound.voice)} · ${drumKeyName(sound.pitch)}`;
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
export function kitGroups(keys: number[] | null): (readonly [DrumCategory, number[]])[] {
  const named = Object.keys(DRUM_NOTE_NAMES)
    .map(Number)
    .filter((p) => !keys || keys.includes(p));
  return DRUM_CATEGORIES.map((c) => [c, named.filter((p) => drumCategory(p) === c)] as const).filter(([, ps]) => ps.length > 0);
}

export function KeySoundPicker({ track, pitch, onClose }: { track: Track; pitch: number; onClose: () => void }) {
  const now = soundAt(track, pitch);
  const own = !!track.keySounds?.[pitch];
  const [kit, setKit] = useState(migrateVoice(now.voice));
  const [key, setKey] = useState<number | null>(now.pitch);
  const keys = useKitKeys(kit);
  const groups = useMemo(() => kitGroups(keys), [keys]);
  const choose = (p: number) => {
    setKey(p);
    void auditionKey(track, kit, p);
  };
  // The chosen kit in view (a phone shows the kits in a row).
  const kits = useRef<HTMLDivElement>(null);
  useEffect(() => {
    kits.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, []);
  const changed = key !== null && (kit !== migrateVoice(now.voice) || key !== now.pitch);
  return (
    <Dialog label={`Sound of the ${drumKeyName(pitch)} key`} onClose={onClose} className="dialog keysound">
        <h2>Sound of the {drumKeyName(pitch)} key</h2>
        <p className="keysound__now">
          Plays now: <b>{keySoundLabel(now)}</b>
        </p>
        <div className="sounds">
          <div ref={kits} className="sounds__cats" role="listbox" aria-label="Kits">
            {KITS.map((k) => (
              <button key={k.id} role="option" aria-selected={k.id === kit} onClick={() => setKit(k.id)}>
                {k.name}
              </button>
            ))}
          </div>
          <div className="sounds__list keysound__keys" role="listbox" aria-label={`Keys of the ${soundName(kit)}`}>
            {groups.map(([c, ps]) => (
              <div key={c} className="keysound__group">
                <h3>{c}</h3>
                {ps.map((p) => (
                  <button key={p} role="option" aria-selected={p === key} onClick={() => choose(p)}>
                    {drumKeyName(p)}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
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
