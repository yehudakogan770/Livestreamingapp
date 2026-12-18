// "Teach a word": the words in a description that nothing understood, each
// one a button; choosing what it means keeps it on this device, and from then
// on it's read that way. The taught words can be looked over and forgotten.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { INSTRUMENTS, MOODS, MOOD_NAMES, beatChoices, type Mood } from '../app/describe';
import { beatProfile } from '../app/beatProfiles';
import { forgetWord, loadTaughtWords, onTaughtWords, taughtWords, teachWord } from '../brain/words/personal';
import type { TaughtWord } from '../brain/words/understand';
import './teachWord.css';

const ENERGY = ['1 Gentle', '2 Relaxed', '3 Steady', '4 Driving', '5 Peak'];

/** The taught words (loaded once, kept current). */
export function useTaughtWords(): readonly TaughtWord[] {
  useEffect(() => void loadTaughtWords(), []);
  return useSyncExternalStore(onTaughtWords, taughtWords);
}

/** What a taught word means, in words. */
export function meaningOf(t: TaughtWord): string {
  if (t.genre) return beatProfile(t.genre).def.name;
  if (t.mood) return `${MOOD_NAMES[t.mood]} mood`;
  if (t.energy) return `Energy ${ENERGY[t.energy - 1]}`;
  if (t.tempo) return t.tempo === 'fast' ? 'Faster' : 'Slower';
  if (t.instrument) return INSTRUMENTS.find((i) => i.id === t.instrument)?.name ?? t.instrument;
  return 'Nothing';
}

/** A meaning as one choice value ("genre:trap", "mood:dark", …). */
function teach(word: string, value: string) {
  const [k, v] = value.split(':') as [string, string];
  const t =
    k === 'genre'
      ? { genre: v }
      : k === 'mood'
        ? { mood: v as Mood }
        : k === 'energy'
          ? { energy: Number(v) }
          : k === 'tempo'
            ? { tempo: v as 'fast' | 'slow' }
            : k === 'sound'
              ? { instrument: v }
              : { nothing: true as const };
  return teachWord({ word, ...t });
}

export function TeachWords({ unknown }: { unknown: readonly string[] }) {
  const taught = useTaughtWords();
  const [word, setWord] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [list, setList] = useState(false);
  const groups = new Map<string, { id: string; name: string }[]>();
  for (const c of beatChoices()) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  const open = (w: string) => {
    setWord(w);
    setValue('');
  };
  const save = () => {
    if (word && value) void teach(word, value);
    setWord(null);
  };
  if (!unknown.length && !taught.length) return null;

  return (
    <div className="teach">
      {unknown.length > 0 && (
        <div className="teach__unknown">
          <span>Words it doesn't know yet:</span>
          {unknown.map((w) => (
            <button key={w} className="btn btn--small" aria-pressed={word === w} title={`Teach “${w}”`} onClick={() => open(w)}>
              {w}
            </button>
          ))}
        </div>
      )}
      {word && (
        <div className="teach__form" role="group" aria-label={`Teach “${word}”`}>
          <label>
            “{word}” means
            <select className="input" value={value} autoFocus onChange={(e) => setValue(e.target.value)}>
              <option value="">Choose…</option>
              <optgroup label="Kind of beat">
                {[...groups.values()].flat().map((c) => (
                  <option key={c.id} value={`genre:${c.id}`}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Mood">
                {MOODS.map((m) => (
                  <option key={m} value={`mood:${m}`}>
                    {MOOD_NAMES[m]}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Energy">
                {ENERGY.map((n, i) => (
                  <option key={n} value={`energy:${i + 1}`}>
                    {n}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Tempo">
                <option value="tempo:fast">Faster</option>
                <option value="tempo:slow">Slower</option>
              </optgroup>
              <optgroup label="Sound">
                {INSTRUMENTS.map((i) => (
                  <option key={i.id} value={`sound:${i.id}`}>
                    {i.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Other">
                <option value="nothing:">Nothing (stop showing it)</option>
              </optgroup>
            </select>
          </label>
          <button className="btn btn--small btn--primary" disabled={!value} onClick={save}>
            Teach
          </button>
          <button className="btn btn--small" onClick={() => setWord(null)}>
            Cancel
          </button>
        </div>
      )}
      {taught.length > 0 && (
        <div className="teach__taught">
          <button className="btn btn--small btn--ghost" aria-expanded={list} onClick={() => setList(!list)}>
            Your words ({taught.length})
          </button>
          {list && (
            <ul>
              {taught.map((t) => (
                <li key={t.word}>
                  <b>{t.word}</b> {meaningOf(t)}
                  <button className="dchip__x" aria-label={`Forget “${t.word}”`} title={`Forget “${t.word}”`} onClick={() => void forgetWord(t.word)}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
