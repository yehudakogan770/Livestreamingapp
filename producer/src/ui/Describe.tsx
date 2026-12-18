// "Describe a beat": type a few words, see what was understood as settings
// that can each be changed, and make a whole style from them (a new style:
// nothing already made is touched). Read on this device by Lumora's own word
// model and the rules together (brain/words): works offline. Words it doesn't
// know can be taught (TeachWord.tsx).

import { useEffect, useMemo, useState } from 'react';
import type { Style } from '../model';
import { PARTS, PART_NAMES } from '../model';
import { SOUNDS } from '../audio/bank';
import {
  EXAMPLES,
  INSTRUMENTS,
  KEY_NAMES,
  MOODS,
  MOOD_NAMES,
  SCALES,
  SCALE_NAMES,
  beatChoices,
  briefSounds,
  styleFromBrief,
  type BeatBrief,
} from '../app/describe';
import { beatProfile } from '../app/beatProfiles';
import { loadWords } from '../brain/words/load';
import type { WordModel } from '../brain/words/model';
import { understandBeat } from '../brain/words/understand';
import { Dialog } from './Dialog';
import { TeachWords, useTaughtWords } from './TeachWord';
import './describe.css';

const ENERGY_NAMES = ['1 Gentle', '2 Relaxed', '3 Steady', '4 Driving', '5 Peak'];

/** The kinds of beat in groups, EDM first. */
function groupedChoices(): [string, { id: string; name: string }[]][] {
  const groups = new Map<string, { id: string; name: string }[]>();
  for (const c of beatChoices()) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  return [...groups];
}

const soundName = (id: string) => SOUNDS.find((s) => s.id === id)?.name ?? id;

export function Describe({ onMake, onClose }: { onMake: (style: Style) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  /** Changes made to the settings by hand (they stay until the words set that setting again). */
  const [edits, setEdits] = useState<Partial<BeatBrief>>({});
  const [model, setModel] = useState<WordModel | null>(null);
  useEffect(() => {
    let live = true;
    void loadWords().then((m) => live && setModel(m));
    return () => {
      live = false;
    };
  }, []);
  const taught = useTaughtWords();
  const parsed = useMemo(() => understandBeat(text, model, taught), [text, model, taught]);
  const brief: BeatBrief = { ...parsed.brief, ...edits };
  const heard = (k: keyof BeatBrief) => (k in edits ? undefined : parsed.heard[k] ? 'true' : undefined);
  const set = (change: Partial<BeatBrief>) => setEdits((e) => ({ ...e, ...change }));
  const sounds = briefSounds(brief);
  const profile = beatProfile(brief.genre);

  const changeText = (value: string) => {
    const next = understandBeat(value, model, taught);
    // Words that now set a setting take it back from a change made by hand.
    setEdits((e) => {
      const out = { ...e };
      for (const k of Object.keys(next.heard) as (keyof BeatBrief)[]) delete out[k];
      return out;
    });
    setText(value);
  };

  const make = () => onMake(styleFromBrief(brief, text));

  return (
    <Dialog label="Describe a beat" onClose={onClose} className="dialog describe">
      <h2>Describe a beat</h2>
      <textarea
        className="input describe__text"
        aria-label="Describe your beat"
        placeholder="festival EDM 128 bpm big drop in A minor"
        rows={2}
        autoFocus
        value={text}
        onChange={(e) => changeText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            make();
          }
        }}
      />
      {!text.trim() && (
        <div className="describe__examples">
          {EXAMPLES.map((x) => (
            <button key={x} className="btn btn--small btn--ghost" onClick={() => changeText(x)}>
              {x}
            </button>
          ))}
        </div>
      )}

      <div className="describe__chips" aria-label="What it understood">
        <label className="dchip" data-heard={heard('genre')}>
          <span>Kind</span>
          <select value={brief.genre} onChange={(e) => set({ genre: e.target.value, tempo: beatProfile(e.target.value).def.tempo })}>
            {groupedChoices().map(([group, list]) => (
              <optgroup key={group} label={group}>
                {list.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="dchip" data-heard={heard('tempo')}>
          <span>Tempo</span>
          <input
            type="number"
            min={50}
            max={220}
            value={brief.tempo}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n) && n > 0) set({ tempo: Math.max(50, Math.min(220, Math.round(n))) });
            }}
          />
          <em>BPM</em>
        </label>
        <label className="dchip" data-heard={heard('root')}>
          <span>Key</span>
          <select value={brief.root} onChange={(e) => set({ root: Number(e.target.value) })}>
            {KEY_NAMES.map((k, i) => (
              <option key={k} value={i}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <label className="dchip" data-heard={heard('scale')}>
          <span>Scale</span>
          <select value={brief.scale} onChange={(e) => set({ scale: e.target.value as BeatBrief['scale'] })}>
            {SCALES.map((s) => (
              <option key={s} value={s}>
                {SCALE_NAMES[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="dchip" data-heard={heard('energy')}>
          <span>Energy</span>
          <select value={brief.energy} onChange={(e) => set({ energy: Number(e.target.value) })}>
            {ENERGY_NAMES.map((n, i) => (
              <option key={n} value={i + 1}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="describe__row">
        <span className="describe__label">Mood</span>
        <div className="describe__chips">
          {MOODS.map((m) => (
            <button
              key={m}
              className="dchip dchip--toggle"
              aria-pressed={brief.moods.includes(m)}
              data-heard={brief.moods.includes(m) && parsed.brief.moods.includes(m) && !('moods' in edits) ? 'true' : undefined}
              onClick={() => set({ moods: brief.moods.includes(m) ? brief.moods.filter((x) => x !== m) : [...brief.moods, m] })}
            >
              {MOOD_NAMES[m]}
            </button>
          ))}
        </div>
      </div>

      <div className="describe__row">
        <span className="describe__label">Song</span>
        <div className="describe__chips">
          {(
            [
              ['intro', 'Intro'],
              ['buildUp', 'Build-up'],
              ['bigDrop', 'Big drop'],
              ['ending', 'Ending'],
              ...(profile.halfTime ? [] : [['halfTime', 'Half-time drums']]),
            ] as [keyof BeatBrief, string][]
          ).map(([k, label]) => (
            <button key={k} className="dchip dchip--toggle" aria-pressed={!!brief[k]} data-heard={heard(k)} onClick={() => set({ [k]: !brief[k] })}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="describe__row">
        <span className="describe__label">Sounds</span>
        <div className="describe__chips">
          {brief.instruments.map((id) => {
            const ins = INSTRUMENTS.find((i) => i.id === id);
            if (!ins) return null;
            return (
              <span key={id} className="dchip" data-heard={heard('instruments')}>
                {ins.name}
                <button
                  className="dchip__x"
                  aria-label={`Take out ${ins.name}`}
                  title={`Take out ${ins.name}`}
                  onClick={() => set({ instruments: brief.instruments.filter((x) => x !== id) })}
                >
                  ×
                </button>
              </span>
            );
          })}
          <select
            className="dchip dchip--add"
            aria-label="Add a sound"
            value=""
            onChange={(e) => {
              const ins = INSTRUMENTS.find((i) => i.id === e.target.value);
              // One sound a part: a new one takes the place of the one on its part.
              if (ins) set({ instruments: [...brief.instruments.filter((x) => INSTRUMENTS.find((i) => i.id === x)?.part !== ins.part), ins.id] });
            }}
          >
            <option value="">Add a sound…</option>
            {INSTRUMENTS.filter((i) => !brief.instruments.includes(i.id)).map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} ({PART_NAMES[i.part]})
              </option>
            ))}
          </select>
        </div>
      </div>

      <dl className="describe__parts">
        {PARTS.map((p) => (
          <div key={p}>
            <dt>{PART_NAMES[p]}</dt>
            <dd>{soundName(sounds[p])}</dd>
          </div>
        ))}
      </dl>

      <p className="hint">
        {text.trim()
          ? 'Outlined settings come from your words; the rest are picked to suit them.'
          : 'Name a kind of beat, a tempo, a key, a mood or sounds. Every section is made, from intro to ending, as a new style.'}
      </p>
      {text.trim() && <TeachWords unknown={parsed.unknown} />}
      <div className="dialog__foot">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn--primary" onClick={make}>
          Make the beat
        </button>
      </div>
    </Dialog>
  );
}
