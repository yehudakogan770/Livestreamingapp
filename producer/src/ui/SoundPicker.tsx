// Choosing a part's sound: categories on the left, sounds on the right; a
// sound plays a short phrase when chosen, so it can be heard before keeping it.

import { useMemo, useState } from 'react';
import { SOUNDS, migrateVoice } from '../audio/bank';
import type { SoundCategory } from '../audio/types';
import { transport } from '../play/transport';

const BY_ID = new Map(SOUNDS.map((s) => [s.id, s]));

export function soundName(id: string): string {
  return BY_ID.get(migrateVoice(id))?.name ?? 'Choose a sound';
}
export function useSoundName(id: string): string {
  return soundName(id);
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

export function SoundPicker({ value, drums, onPick, onClose }: { value: string; drums: boolean; onPick: (id: string) => void; onClose: () => void }) {
  const cats = useMemo(() => {
    const list: SoundCategory[] = [];
    for (const s of SOUNDS) if (!list.includes(s.category)) list.push(s.category);
    return list;
  }, []);
  const current = BY_ID.get(migrateVoice(value));
  const [cat, setCat] = useState<SoundCategory>(current?.category ?? (drums ? 'Drum kits' : cats[0]!));
  const [q, setQ] = useState('');
  const shown = SOUNDS.filter((s) =>
    q.trim() ? `${s.name} ${s.tags.join(' ')} ${s.category}`.toLowerCase().includes(q.trim().toLowerCase()) : s.category === cat,
  );
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Choose a sound" style={{ width: 'min(640px, calc(100vw - 32px))' }}>
        <h2>Choose a sound</h2>
        <input className="input" placeholder="Search sounds" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <div className="sounds">
          <div className="sounds__cats" role="listbox" aria-label="Kinds">
            {cats.map((c) => (
              <button key={c} role="option" aria-selected={!q && c === cat} onClick={() => (setQ(''), setCat(c))}>
                {c}
              </button>
            ))}
          </div>
          <div className="sounds__list" role="listbox" aria-label="Sounds">
            {shown.map((s) => (
              <button
                key={s.id}
                role="option"
                aria-selected={s.id === current?.id}
                onClick={() => {
                  onPick(s.id);
                  void audition(s.id, s.drums);
                }}
              >
                {s.name}
                <span className="hint"> · {s.tags.slice(0, 3).join(', ')}</span>
              </button>
            ))}
            {shown.length === 0 && (
              <p className="hint" style={{ padding: 10 }}>
                No sound matches.
              </p>
            )}
          </div>
        </div>
        {drums !== !!current?.drums && current && (
          <p>{drums ? 'This part is a drum part: a drum kit plays a different drum on each key.' : 'A drum kit on this part plays drums, not notes.'}</p>
        )}
        <div className="dialog__foot">
          <button className="btn btn--primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
