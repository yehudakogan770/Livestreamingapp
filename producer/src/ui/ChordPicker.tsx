// The chord of one song bar: type any chord a musician writes ("G13b9",
// "F#m7b5", "C/E", "D/C"), with a live reading of its notes on a small
// keyboard and suggestions while typing, or choose a root, a chord and a
// bass note from the lists. Chords the keyboard has no type for say what it
// plays instead ("Plays as G7(b9) on the keyboard").

import { useMemo, useState } from 'react';
import type { Chord, ChordType, SongPart, Style } from '../model';
import { barSlots, setBarChord, setSlot, slotBeats, songChordSlots, songOf } from '../app/song';
import { change } from '../store/state';
import { NOTE_NAMES, chordName } from '../theory/chords';
import { ALL_CHORDS, HOLD, exactName, keyboardName, parseExact, playsExactly, readChord, suggestChords, toneNames, chordTones } from '../theory/chordSpec';

/** The keyboard's own chord types, in groups (each written as a chart writes it). */
const TYPE_GROUPS: { title: string; types: ChordType[] }[] = [
  { title: 'Major', types: ['maj', 'maj6', 'maj7', 'add9', 'maj6(9)'] },
  { title: 'Minor', types: ['min', 'min6', 'min7', 'minMaj7', 'min(9)'] },
  { title: 'Seventh', types: ['7', '7b5', '7(b9)', '7(#9)', '7(b13)', '7#11'] },
  { title: 'Suspended', types: ['sus4', 'sus2', '7sus4', '1+5', '1+8'] },
  { title: 'Dim / Aug', types: ['dim', 'dim7', 'min7b5', 'aug', '7aug', 'maj7aug'] },
  { title: 'Extended', types: ['7(9)', '7(13)', 'maj7(9)', 'maj7#11', 'min7(9)', 'min7(11)', 'minMaj7(9)'] },
];

const VIEW_KEY = 'producer.chordList';

/** Change the song (one undo step; `merge` joins quick repeats). */
function edit(fn: (song: SongPart[]) => SongPart[], merge?: string) {
  change((s) => ({ ...s, song: fn(songOf(s)) }), merge);
}

/** A chord name split into its root, its suffix and its bass ("Bbm7/F" → "Bb", "m7", "F"). */
function splitName(name: string): { root: string; suffix: string; bass: string } {
  const root = /^[A-G][#b]*/.exec(name)?.[0] ?? '';
  let rest = name.slice(root.length);
  const bass = /\/([A-G][#b]*)$/.exec(rest);
  if (bass) rest = rest.slice(0, bass.index);
  return { root, suffix: rest, bass: bass?.[1] ?? '' };
}

/** The beats a slot of a bar covers, for its tab: "Beats 1–2", "Beat 4". */
function beatsLabel(beats: number[], i: number, beatsPerBar: number): string {
  const a = beats[i]! + 1;
  const b = (beats[i + 1] ?? beatsPerBar) as number;
  return a === b ? `Beat ${a}` : `Beats ${a}–${b}`;
}

/** What is wrong with typed bar text, or null when it reads. */
function typedProblem(text: string): { token: string; unread: string; error: string } | null {
  for (const token of text.trim().split(/\s+/)) {
    if (!token || token === HOLD) continue;
    const c = readChord(token);
    if ('error' in c) return { token, unread: c.unread, error: c.error };
  }
  return null;
}

const WHITE = [0, 2, 4, 5, 7, 9, 11];

/** A small keyboard with a chord's notes marked (the bass note marked below the chord). */
export function ChordKeys({ chord }: { chord: Chord }) {
  const pitches = useMemo(() => {
    const out = new Set<number>();
    const base = chord.bass !== undefined ? 12 : 0;
    for (const t of chordTones(chord)) out.add(base + chord.root + t);
    return out;
  }, [chord]);
  const bassPitch = chord.bass !== undefined ? chord.bass : null;
  const top = Math.max(11, ...pitches);
  const octaves = Math.min(4, Math.ceil((top + 1) / 12));
  const kw = 9;
  const h = 34;
  const keys: { p: number; x: number; black: boolean }[] = [];
  for (let o = 0; o < octaves; o++)
    for (let pc = 0; pc < 12; pc++) {
      const p = o * 12 + pc;
      const black = !WHITE.includes(pc);
      const whiteIndex = o * 7 + WHITE.filter((w) => w < pc).length;
      keys.push({ p, x: black ? whiteIndex * kw - kw * 0.32 : whiteIndex * kw, black });
    }
  const w = octaves * 7 * kw;
  const mark = (p: number) => pitches.has(p) || p === bassPitch;
  return (
    <svg className="chordkeys" viewBox={`0 0 ${w + 1} ${h + 1}`} width={w + 1} height={h + 1} aria-hidden="true">
      {keys
        .filter((k) => !k.black)
        .map((k) => (
          <rect key={k.p} x={k.x + 0.5} y={0.5} width={kw} height={h} className="chordkeys__white" data-on={mark(k.p)} data-bass={k.p === bassPitch} />
        ))}
      {keys
        .filter((k) => k.black)
        .map((k) => (
          <rect
            key={k.p}
            x={k.x + 0.5}
            y={0.5}
            width={kw * 0.64}
            height={h * 0.6}
            className="chordkeys__black"
            data-on={mark(k.p)}
            data-bass={k.p === bassPitch}
          />
        ))}
    </svg>
  );
}

/** One chord's reading: its name, notes, keyboard and what the keyboard plays. */
function ChordReading({ chord }: { chord: Chord }) {
  const exact = playsExactly(chord);
  const names = toneNames(chord);
  return (
    <div className="chordread">
      <ChordKeys chord={chord} />
      <div className="chordread__text">
        <strong>{exactName(chord)}</strong>
        <span>
          {chord.bass !== undefined ? `${NOTE_NAMES[chord.bass]} bass, ` : ''}
          {names.join(' ')}
        </span>
        {!exact && <span className="chordread__kbd">Plays as {keyboardName(chord)} on the keyboard</span>}
      </div>
    </div>
  );
}

/**
 * The chord of one bar: type a name (or several, "F G", to change inside the
 * bar), or choose a root, a chord and a bass note. A bar can be split at the
 * middle beat (beat 3 in 4/4) to play two chords; each half is chosen in turn.
 */
export function ChordPicker({ bar, style, song, own, onClose }: { bar: number; style: Style; song: SongPart[]; own: string; onClose: () => void }) {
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
    let c: Chord = list[0]?.chord ?? style.source;
    for (const s of list) if (s.beat <= startBeat) c = s.chord;
    return c;
  }, [song, style.source, bpb, bar, startBeat]);
  const token = slots[at] ?? '';
  const chosen = token && token !== HOLD ? parseExact(token) : null;
  const cur: Chord = chosen ?? sounding;
  const curName = exactName(cur);
  const parts = splitName(curName);
  const [typed, setTyped] = useState(own);
  const [editing, setEditing] = useState(false);
  const problem = typed.trim() ? typedProblem(typed) : null;
  const typedOk = !problem;
  const [view, setView] = useState<'all' | 'keyboard'>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'keyboard' ? 'keyboard' : 'all';
    } catch {
      return 'all';
    }
  });
  const [find, setFind] = useState('');

  // The chords the typed text reads as (or the bar's chord when nothing is typed).
  const reading = useMemo(() => {
    if (problem) return [];
    const out: Chord[] = [];
    for (const t of typed.trim().split(/\s+/)) {
      if (!t || t === HOLD) continue;
      const c = parseExact(t);
      if (c && !out.some((o) => exactName(o) === c.name)) out.push(c);
    }
    return out.slice(0, 4);
  }, [typed, problem]);
  const lastToken = typed.endsWith(' ') ? '' : (typed.trim().split(/\s+/).pop() ?? '');
  const suggestions = editing && lastToken ? suggestChords(lastToken, 6).filter((s) => s !== lastToken) : [];

  const write = (text: string) => {
    edit((s) => setBarChord(s, bar, text), `chord-${bar}`);
    setTyped(text);
  };
  const set = (name: string) => write(n > 1 ? setSlot(own, at, n, name) : name);
  const build = (root: string, suffix: string, bass: string) => root + suffix + (bass && bass !== root ? '/' + bass : '');
  const split = (on: boolean) => {
    const name = exactName(sounding);
    if (on) {
      const first = own ? slots[0] || name : name;
      write(`${first === HOLD ? name : first} ${name}`);
      setSlotIndex(1);
    } else {
      write(chosen ? chosen.name : (slots[0] ?? ''));
      setSlotIndex(0);
    }
  };
  const applyTyped = () => {
    if (typedOk && typed.trim() !== own) write(typed);
  };
  const takeSuggestion = (name: string) => {
    const head = typed.trim().split(/\s+/).slice(0, -1);
    const text = [...head, name].join(' ');
    setTyped(text);
    if (!typedProblem(text)) write(text);
  };
  const chooseView = (v: 'all' | 'keyboard') => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* not stored: fine */
    }
  };
  const q = find.trim().toLowerCase();
  const groups = ALL_CHORDS.map((g) => ({
    title: g.title,
    suffixes: q
      ? g.suffixes.filter((s) => (parts.root + s).toLowerCase().includes(q) || s.toLowerCase().includes(q) || g.title.toLowerCase().includes(q))
      : g.suffixes,
  })).filter((g) => g.suffixes.length);

  return (
    <div className="song__picker" role="dialog" aria-label={`Chord of bar ${bar + 1}`}>
      <div className="song__pickhead song__pickhead--typed">
        <strong>Bar {bar + 1}</strong>
        <input
          className="input song__typed"
          aria-label="Chord name"
          aria-invalid={!typedOk}
          aria-describedby={`chordread-${bar}`}
          placeholder={exactName(sounding)}
          value={typed}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          onFocus={() => setEditing(true)}
          onChange={(e) => {
            setTyped(e.target.value);
            setEditing(true);
          }}
          onBlur={() => {
            setEditing(false);
            applyTyped();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              applyTyped();
              (e.target as HTMLInputElement).blur();
            } else if (e.key === 'Tab' && suggestions.length && !e.shiftKey) {
              e.preventDefault();
              takeSuggestion(suggestions[0]!);
            } else if (e.key === 'Escape') setTyped(own);
          }}
          title='Type any chord ("G13b9", "F#m7b5", "C/E"), or two to change on beat 3 ("F G")'
        />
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
      {suggestions.length > 0 && (
        <div className="chordsuggest" role="listbox" aria-label="Suggestions">
          {suggestions.map((s, i) => (
            <button key={s} className="btn" role="option" aria-selected={i === 0} onMouseDown={(e) => e.preventDefault()} onClick={() => takeSuggestion(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      <div className="chordreads" id={`chordread-${bar}`} aria-live="polite">
        {problem ? (
          <p className="chordread__bad">
            Couldn’t read <code>{problem.unread || problem.token}</code>
            {problem.unread && problem.unread !== problem.token ? (
              <>
                {' '}
                in <code>{problem.token}</code>
              </>
            ) : null}
            . {problem.error}.
          </p>
        ) : reading.length ? (
          reading.map((c) => <ChordReading key={exactName(c)} chord={c} />)
        ) : (
          <ChordReading chord={cur} />
        )}
      </div>
      {n > 1 && (
        <div className="song__halves" role="tablist" aria-label="Part of the bar">
          {beats.map((_, i) => {
            const t = slots[i] ?? '';
            return (
              <button key={i} className="btn" role="tab" aria-selected={i === at} aria-pressed={i === at} onClick={() => setSlotIndex(i)}>
                <span className="song__halfbeats">{beatsLabel(beats, i, bpb)}</span>
                <strong>{t && t !== HOLD ? t : 'hold'}</strong>
              </button>
            );
          })}
        </div>
      )}
      <div className="song__pickrow">
        <div className="song__roots" role="group" aria-label="Root">
          {NOTE_NAMES.map((name, root) => (
            <button key={name} className="btn" aria-pressed={!!chosen && cur.root === root} onClick={() => set(build(name, parts.suffix, parts.bass))}>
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
            onChange={(e) => set(build(parts.root, parts.suffix, e.target.value === '' ? '' : NOTE_NAMES[Number(e.target.value)]!))}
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
      <div className="chordlist__bar">
        <div className="song__seg" role="group" aria-label="Chord list">
          <button className="btn" aria-pressed={view === 'all'} onClick={() => chooseView('all')}>
            All chords
          </button>
          <button className="btn" aria-pressed={view === 'keyboard'} onClick={() => chooseView('keyboard')}>
            Keyboard types
          </button>
        </div>
        {view === 'all' && (
          <input
            className="input chordlist__find"
            type="search"
            aria-label="Find a chord"
            placeholder="Find a chord"
            value={find}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setFind(e.target.value)}
          />
        )}
      </div>
      {view === 'all' ? (
        <div className="song__types chordlist">
          {groups.length === 0 && <p className="hint chordlist__none">No chord matches “{find}”. Type it in the box above: any chord name reads.</p>}
          {groups.map((g) => (
            <div key={g.title} className="song__tgroup" role="group" aria-label={g.title}>
              <span>{g.title}</span>
              <div>
                {g.suffixes.map((suffix) => {
                  const name = build(parts.root, suffix, parts.bass);
                  return (
                    <button key={suffix} className="btn" aria-pressed={!!chosen && parts.suffix === suffix} title={name} onClick={() => set(name)}>
                      {parts.root + suffix}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="song__types">
          {TYPE_GROUPS.map((g) => (
            <div key={g.title} className="song__tgroup" role="group" aria-label={g.title}>
              <span>{g.title}</span>
              <div>
                {g.types.map((type) => (
                  <button
                    key={type}
                    className="btn"
                    aria-pressed={!!chosen && playsExactly(cur) && cur.type === type}
                    onClick={() => set(chordName(cur.bass === undefined ? { root: cur.root, type } : { root: cur.root, type, bass: cur.bass }))}
                  >
                    {chordName({ root: cur.root, type })}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The chord written in bar `b` itself ("" when it keeps the one before). */
export function ownChord(song: SongPart[], starts: number[], b: number): string {
  for (let i = song.length - 1; i >= 0; i--) {
    if (starts[i]! <= b) return song[i]!.chords[b - starts[i]!] ?? '';
  }
  return '';
}
