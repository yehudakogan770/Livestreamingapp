// Practice chords: the style plays a chart of chords (the song's, a
// progression in a key, or chords typed in) after a count-in; the screen
// shows the chord to play now and the one coming, where the left hand plays
// it on the keys (with fingers), the chart with each chord judged on time,
// late or missed, and the score. "Wait for me" stops at each chord change
// until the right chord is held. Keys come from a keyboard plugged in, the
// computer's keys or the keys on the screen (app/practice.ts does the
// judging).

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PPQ, SECTIONS, barTicks, liveSetupOf, type SectionId, type Style } from '../model';
import { getState, toast, useApp } from '../store/state';
import { transport } from '../play/transport';
import { computerKeyFor, computerOctave, connectMidi, midi, noteDown, noteUp, onKeys, setNoteSink } from '../play/input';
import { yamahaName } from '../play/live';
import type { NoteHandle } from '../audio/types';
import { preloadVoices } from '../audio/needed';
import { NOTE_NAMES, mod12 } from '../theory/chords';
import { PROGRESSIONS, type KeyMode } from '../theory/progressions';
import { isMinorScale } from '../theory/scales';
import { readChord } from '../theory/fingering';
import { exactName } from '../theory/chordSpec';
import {
  EARLY,
  PracticeJudge,
  chordAt,
  chordKeys,
  leftHandFingers,
  leftHandVoicing,
  practiceChart,
  practiceSection,
  type ChartSource,
  type PracticeChart,
} from '../app/practice';
import { Dialog } from './Dialog';
import { KeyBed, KeySizeChoice, TurnSideways, keysFrom, useKeyWidth, whitesThatFit, type KeySize } from './Keyboard';
import { useCanvasSize } from './canvas';
import { usePhone, usePhoneUpright } from './layout';
import { sectionName } from './sectionNames';
import * as I from './icons';
import './practice.css';

type Phase = 'idle' | 'playing' | 'waiting' | 'done';
type SourceKind = ChartSource['kind'];

interface Settings {
  kind: SourceKind;
  progression: string;
  root: number;
  mode: KeyMode;
  typed: string;
  section: SectionId | '';
  times: number;
  countIn: number;
  wait: boolean;
}

const SETTINGS_KEY = 'lumora.producer.practice';
const KEY_WIDTH: Record<KeySize, number> = { small: 26, medium: 34, large: 46 };
/** The voice the keys played sound with: the mixer channel (a name no track uses). */
const KEYS_CHANNEL = '__practice';

function readSettings(style: Pick<Style, 'song' | 'scale'> | null): Settings {
  const d: Settings = {
    kind: style?.song?.length ? 'song' : 'progression',
    progression: 'edm-anthem',
    root: style?.scale?.root ?? 9,
    mode: style?.scale && !isMinorScale(style.scale.scale) ? 'major' : 'minor',
    typed: 'Am F C G',
    section: '',
    times: 2,
    countIn: 1,
    wait: false,
  };
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as Partial<Settings> | null;
    if (!raw || typeof raw !== 'object') return d;
    return {
      kind:
        raw.kind === 'song' || raw.kind === 'progression' || raw.kind === 'typed' ? (raw.kind === 'song' && !style?.song?.length ? d.kind : raw.kind) : d.kind,
      progression: typeof raw.progression === 'string' && PROGRESSIONS.some((p) => p.id === raw.progression) ? raw.progression : d.progression,
      root: typeof raw.root === 'number' && raw.root >= 0 && raw.root < 12 ? Math.round(raw.root) : d.root,
      mode: raw.mode === 'major' || raw.mode === 'minor' ? raw.mode : d.mode,
      typed: typeof raw.typed === 'string' ? raw.typed.slice(0, 400) : d.typed,
      section: typeof raw.section === 'string' && (SECTIONS as readonly string[]).includes(raw.section) ? (raw.section as SectionId) : '',
      times: [1, 2, 4].includes(raw.times as number) ? (raw.times as number) : d.times,
      countIn: [0, 1, 2].includes(raw.countIn as number) ? (raw.countIn as number) : d.countIn,
      wait: raw.wait === true,
    };
  } catch {
    return d;
  }
}

function saveSettings(s: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Not remembered: the same choices are used until the page closes.
  }
}

function sourceOf(s: Settings, section: SectionId | null): ChartSource {
  const sec = (s.section || section || 'mainA') as SectionId;
  if (s.kind === 'song') return { kind: 'song' };
  if (s.kind === 'typed') return { kind: 'typed', text: s.typed, section: sec, times: s.times };
  return { kind: 'progression', id: s.progression, root: s.root, mode: s.mode, section: sec, times: s.times };
}

/** The keys held now (from any keyboard), kept while practice is open. */
const held = new Set<number>();
let heldVersion = 0;
const heldListeners = new Set<() => void>();
function heldChanged() {
  heldVersion++;
  for (const l of heldListeners) l();
}
function useHeld(): number {
  return useSyncExternalStore(
    (l) => {
      heldListeners.add(l);
      return () => heldListeners.delete(l);
    },
    () => heldVersion,
  );
}

export function Practice({ onClose }: { onClose: () => void }) {
  const { style } = useApp();
  const [settings, setSettings] = useState<Settings>(() => readSettings(style));
  const set = (patch: Partial<Settings>) =>
    setSettings((s) => {
      const next = { ...s, ...patch };
      saveSettings(next);
      return next;
    });
  const panel = style ? liveSetupOf(style).panel : null;
  const split = panel?.split ?? 54;
  const fullKeyboard = panel?.fullKeyboard ?? false;
  const fingering = panel?.fingering ?? 'fingered';

  const sections = style ? SECTIONS.filter((id) => style.sections[id]) : [];
  const section = style ? practiceSection(style, settings.section || undefined) : null;
  const chart: PracticeChart = useMemo(
    () => (style ? practiceChart(style, sourceOf(settings, section)) : { song: [], chords: [], length: 0 }),
    // The chart is made again when its settings, or the style's song and sections, change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      style?.song,
      style?.sections,
      style?.beatsPerBar,
      style?.source,
      settings.kind,
      settings.progression,
      settings.root,
      settings.mode,
      settings.typed,
      settings.section,
      settings.times,
    ],
  );
  const voicings = useMemo(() => {
    const out: number[][] = [];
    let prev: number[] | null = null;
    for (const c of chart.chords) {
      prev = leftHandVoicing(c.chord, fullKeyboard ? 54 : split, prev);
      out.push(prev);
    }
    return out;
  }, [chart, split, fullKeyboard]);

  // ---- The run --------------------------------------------------------------------
  const [phase, setPhase] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const judge = useRef<PracticeJudge | null>(null);
  /** The chord being played (or waited for). */
  const current = useRef(0);
  const [view, setView] = useState({ tick: -1, idx: 0 });
  const [, setResults] = useState(0);
  const runChart = useRef<PracticeChart | null>(null);
  useHeld();

  const go = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  // Keys: every keyboard (plugged in, the computer's, the screen's) comes here while practice is open, and sounds.
  const sounding = useRef(new Map<number, NoteHandle>());
  useEffect(() => {
    const voice = liveSetupOf(getState().style ?? {}).panel.right1.voice;
    preloadVoices([voice]);
    transport.handMix(KEYS_CHANNEL, { volume: 0.55, pan: 0, reverb: 0.15, mute: false });
    const loopBefore = transport.loopSong;
    if (midi().status === 'off') void connectMidi();
    setNoteSink({
      down(pitch, velocity) {
        held.add(pitch);
        heldChanged();
        void transport.handNote(KEYS_CHANNEL, voice, pitch, Math.round(velocity * 0.85)).then((h) => {
          if (held.has(pitch)) {
            sounding.current.get(pitch)?.stop(transport.ctx?.currentTime ?? 0);
            sounding.current.set(pitch, h);
          } else h.stop(transport.ctx?.currentTime ?? 0);
        });
      },
      up(pitch) {
        held.delete(pitch);
        heldChanged();
        sounding.current.get(pitch)?.stop(transport.ctx?.currentTime ?? 0);
        sounding.current.delete(pitch);
      },
    });
    return () => {
      setNoteSink(null);
      for (const h of sounding.current.values()) h.stop(transport.ctx?.currentTime ?? 0);
      sounding.current.clear();
      held.clear();
      heldChanged();
      transport.stop();
      transport.setPractice(null);
      transport.loopSong = loopBefore;
    };
  }, []);
  // Re-render when a keyboard is plugged in or the computer keys' octave moves.
  const [, force] = useState(0);
  useEffect(() => onKeys(() => force((n) => n + 1)), []);

  const bar = style ? barTicks(style) : PPQ * 4;
  const segmentEnd = (c: PracticeChart, k: number) => c.chords[k + 1]?.tick ?? c.length;

  const start = () => {
    if (!style) return;
    if (!chart.chords.length) {
      toast(settings.kind === 'typed' ? 'Type the chords to practice, such as Am F C G.' : 'There are no chords to practice.');
      return;
    }
    transport.stop();
    transport.loopSong = false;
    runChart.current = chart;
    judge.current = new PracticeJudge(chart, fingering, fullKeyboard ? 127 : split, fullKeyboard, panel?.smartChord);
    current.current = 0;
    setResults((n) => n + 1);
    setView({ tick: -1, idx: 0 });
    if (settings.wait) {
      transport.setPractice(chart.song, segmentEnd(chart, 0));
      go('waiting');
    } else {
      transport.setPractice(chart.song, null);
      void transport.playSong(0, settings.countIn);
      go('playing');
    }
  };

  const stop = () => {
    transport.stop();
    go(judge.current ? 'done' : 'idle');
  };

  // Space starts and stops practice here (not the style behind the dialog).
  const toggle = useRef(() => {});
  toggle.current = () => (phaseRef.current === 'playing' || phaseRef.current === 'waiting' ? stop() : start());
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.tagName === 'BUTTON')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) toggle.current();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  // The clock: as often as the screen draws, judge and follow the song.
  useEffect(() => {
    if (phase !== 'playing' && phase !== 'waiting') return;
    let raf = 0;
    let lastKey = '';
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const c = runChart.current;
      const j = judge.current;
      if (!c || !j) return;
      const keys = [...held];
      const before = j.results.join();
      let tick = -1;
      if (phaseRef.current === 'waiting') {
        const k = current.current;
        tick = c.chords[k]?.tick ?? 0;
        if (j.waitFor(k, keys)) {
          // The right chord: play on from it (the first after a count-in) to the next change.
          transport.setPractice(c.song, segmentEnd(c, k));
          void transport.playSong(c.chords[k]!.tick / bar, k === 0 ? settings.countIn : 0);
          go('playing');
        }
      } else {
        const clock = transport.arpClock();
        const ctx = transport.ctx;
        const playing = transport.isPlaying();
        tick = clock && ctx ? (ctx.currentTime - clock.origin) / clock.tickSec : -1;
        if (!settings.wait) {
          if (playing && clock) j.update(tick, keys);
          if (!playing && !transport.position().loading) {
            j.update(c.length, keys);
            go('done');
          }
        } else {
          const k = current.current;
          const next = c.chords[k + 1];
          // The next chord held as it comes: play straight on.
          if (next && playing && clock && tick >= next.tick - EARLY && j.holds(k + 1, keys)) {
            j.waitFor(k + 1, keys);
            current.current = k + 1;
            transport.setPracticeEnd(segmentEnd(c, k + 1));
          } else if (!playing && !transport.position().loading && phaseRef.current === 'playing') {
            if (next) {
              current.current = k + 1;
              go('waiting');
            } else go('done');
          }
        }
      }
      const idx = phaseRef.current === 'waiting' ? current.current : Math.max(0, chordAt(c, tick));
      const shown = Math.floor(tick / (PPQ / 4));
      const viewKey = `${idx}|${shown}|${j.results.join()}|${phaseRef.current}`;
      if (viewKey !== lastKey) {
        lastKey = viewKey;
        setView({ tick, idx });
        if (j.results.join() !== before) setResults((n) => n + 1);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
    // The run's settings are read when it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  if (!style || !panel) return null;
  const running = phase === 'playing' || phase === 'waiting';
  const shownChart = running || phase === 'done' ? (runChart.current ?? chart) : chart;
  const j = running || phase === 'done' ? judge.current : null;
  const idx = Math.min(view.idx, Math.max(0, shownChart.chords.length - 1));
  const tick = view.tick;
  const counting = phase === 'playing' && tick < 0 && tick > -8 * PPQ;
  const next = shownChart.chords[idx + 1];
  // The chord to get ready for: the next one in the last beat before it comes.
  const focus = running && next && phase === 'playing' && tick >= next.tick - PPQ ? idx + 1 : idx;
  const target = shownChart.chords[focus];
  const targetKeys = voicings[focus] ?? [];
  const fingers = leftHandFingers(targetKeys);
  const holding = [...held];
  const read = holding.length ? readChord(chordKeys(holding, fullKeyboard ? 127 : split, fullKeyboard), fingering, null, panel?.smartChord) : null;
  const right = !!j && !!target && j.holds(focus, holding);
  const score = j?.score();
  const beatsToNext = next && tick >= 0 ? Math.max(0, Math.ceil((next.tick - tick) / PPQ - 1e-6)) : null;
  const octave = computerOctave();

  let status: string;
  if (phase === 'waiting') status = right ? 'Right. Here it comes.' : `Waiting for ${target?.name ?? 'the chord'}`;
  else if (counting) status = `Count-in: ${Math.ceil(-tick / PPQ)}`;
  else if (phase === 'playing') status = focus > idx ? `Get ready: ${target?.name}` : right ? 'Right' : 'Play this chord';
  else if (phase === 'done') status = 'Finished';
  else
    status = settings.wait ? 'Press Start, then play the first chord: the style waits for you.' : 'Press Start: a count-in, then play each chord as it comes.';

  return (
    <Dialog label="Practice chords" onClose={onClose} className="dialog prac">
      <div className="prac__head">
        <h2>Practice chords</h2>
        <span className="hint prac__sub">{style.name}</span>
        <span className="bar__grow" />
        <button className="btn btn--icon btn--ghost" onClick={onClose} aria-label="Close" title="Close">
          <I.Close />
        </button>
      </div>

      <div className="prac__setup" aria-disabled={running || undefined}>
        <label className="field">
          <span>Chords</span>
          <select className="input" value={settings.kind} disabled={running} onChange={(e) => set({ kind: e.target.value as SourceKind })}>
            {style.song?.length ? <option value="song">The song</option> : null}
            <option value="progression">A progression</option>
            <option value="typed">My chords</option>
          </select>
        </label>
        {settings.kind === 'progression' && (
          <>
            <label className="field">
              <span>Progression</span>
              <select className="input" value={settings.progression} disabled={running} onChange={(e) => set({ progression: e.target.value })}>
                {PROGRESSIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Key</span>
              <span className="prac__pair">
                <select
                  className="input"
                  value={settings.root}
                  disabled={running}
                  aria-label="Key note"
                  onChange={(e) => set({ root: Number(e.target.value) })}
                >
                  {NOTE_NAMES.map((n, i) => (
                    <option key={n} value={i}>
                      {n}
                    </option>
                  ))}
                </select>
                <select
                  className="input"
                  value={settings.mode}
                  disabled={running}
                  aria-label="Major or minor"
                  onChange={(e) => set({ mode: e.target.value as KeyMode })}
                >
                  <option value="minor">minor</option>
                  <option value="major">major</option>
                </select>
              </span>
            </label>
          </>
        )}
        {settings.kind === 'typed' && (
          <label className="field prac__typed">
            <span>Chords, one a bar</span>
            <input
              className="input"
              value={settings.typed}
              disabled={running}
              placeholder="Am F C G"
              spellCheck={false}
              onChange={(e) => set({ typed: e.target.value })}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
        )}
        {settings.kind !== 'song' && (
          <>
            <label className="field">
              <span>Section</span>
              <select className="input" value={section ?? ''} disabled={running} onChange={(e) => set({ section: e.target.value as SectionId })}>
                {sections.map((id) => (
                  <option key={id} value={id}>
                    {sectionName(id)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Times</span>
              <select className="input" value={settings.times} disabled={running} onChange={(e) => set({ times: Number(e.target.value) })}>
                <option value={1}>Once</option>
                <option value={2}>Twice</option>
                <option value={4}>4 times</option>
              </select>
            </label>
          </>
        )}
        <label className="field">
          <span>Count-in</span>
          <select className="input" value={settings.countIn} disabled={running} onChange={(e) => set({ countIn: Number(e.target.value) })}>
            <option value={0}>None</option>
            <option value={1}>1 bar</option>
            <option value={2}>2 bars</option>
          </select>
        </label>
        <label className="prac__check">
          <input type="checkbox" checked={settings.wait} disabled={running} onChange={(e) => set({ wait: e.target.checked })} />
          <span>Wait for me</span>
        </label>
        <span className="bar__grow" />
        {running ? (
          <button className="btn prac__go" onClick={stop}>
            <I.Stop />
            Stop
          </button>
        ) : (
          <button className="btn btn--primary prac__go" onClick={start} disabled={!chart.chords.length}>
            <I.Play />
            {phase === 'done' ? 'Again' : 'Start'}
          </button>
        )}
      </div>

      <div className="prac__main">
        <section className="prac__now" aria-live="polite" data-right={right || undefined} data-wait={phase === 'waiting' || undefined}>
          <span className="prac__label">{focus > idx ? 'Next' : 'Now'}</span>
          <span className="prac__chord">{target?.name ?? '—'}</span>
          <span className="prac__status">{status}</span>
          <span className="prac__notes">
            {targetKeys.length > 0 && (
              <>
                Left hand: {targetKeys.map((p, i) => `${yamahaName(p)} (${fingers[i]})`).join('  ')}
                <br />
                Computer keys: {targetKeys.map((p) => computerKeyFor(mod12(p))).join(' ')}
                {octave !== 5 ? ` (octave ${octave - 1}; Z and X move it)` : ''}
              </>
            )}
          </span>
        </section>
        <section className="prac__side">
          <div className="prac__next">
            <span className="prac__label">Then</span>
            <span className="prac__chord prac__chord--small">{next && focus === idx ? next.name : (shownChart.chords[focus + 1]?.name ?? '—')}</span>
            <span className="prac__status">
              {beatsToNext !== null && focus === idx && running ? `in ${beatsToNext} beat${beatsToNext === 1 ? '' : 's'}` : ''}
            </span>
          </div>
          <div className="prac__held">
            <span className="prac__label">You hold</span>
            <span className="prac__chord prac__chord--small" data-right={right || undefined}>
              {read ? exactName(read) : holding.length ? '?' : '—'}
            </span>
          </div>
          <div className="prac__score" aria-label="Score">
            <span className="prac__label">Score</span>
            <span className="prac__chord prac__chord--small">{score && score.judged ? `${score.percent}%` : '—'}</span>
            <span className="prac__counts">
              <span data-r="onTime">{score?.onTime ?? 0} on time</span>
              <span data-r="late">
                {score?.late ?? 0} {settings.wait ? 'after a retry' : 'late'}
              </span>
              <span data-r="missed">{score?.missed ?? 0} missed</span>
              <span>
                Best run {score?.best ?? 0} of {shownChart.chords.length}
              </span>
            </span>
          </div>
        </section>
      </div>

      <ChordChart chart={shownChart} results={j?.results ?? null} idx={running ? idx : -1} bar={bar} beatsPerBar={style.beatsPerBar} />

      <PracticeKeys split={split} fullKeyboard={fullKeyboard} target={targetKeys} fingers={fingers} />
    </Dialog>
  );
}

/** The chart: each chord with its bar, the one playing marked, each judged one colored. */
function ChordChart({
  chart,
  results,
  idx,
  bar,
  beatsPerBar,
}: {
  chart: PracticeChart;
  results: (string | null)[] | null;
  idx: number;
  bar: number;
  beatsPerBar: number;
}) {
  const box = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>('[aria-current="true"]');
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [idx]);
  if (!chart.chords.length) return <p className="hint prac__empty">No chords to practice yet.</p>;
  return (
    <ol className="prac__chart" ref={box} aria-label="Chord chart">
      {chart.chords.map((c, i) => {
        const beats = Math.max(1, Math.round((c.end - c.tick) / (bar / Math.max(1, beatsPerBar))));
        return (
          <li key={i} className="prac__cell" aria-current={i === idx || undefined} data-r={results?.[i] ?? undefined} style={{ flexGrow: beats }}>
            <span className="prac__cname">{c.name}</span>
            <span className="prac__cbar">
              Bar {c.bar + 1}
              {c.beat ? `, beat ${c.beat + 1}` : ''}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The keys: the left hand's chord marked with fingers, the split shown, every key played lit. */
function PracticeKeys({ split, fullKeyboard, target, fingers }: { split: number; fullKeyboard: boolean; target: number[]; fingers: number[] }) {
  const upright = usePhoneUpright();
  const phone = usePhone();
  const box = useRef<HTMLDivElement>(null);
  const { w } = useCanvasSize(box);
  const keyWidth = useKeyWidth(KEY_WIDTH);
  const whites = whitesThatFit(w, keyWidth, 10, 36);
  // From C1 (Yamaha's names) so the left hand and the split show, or lower when the chord goes there.
  const lowest = Math.min(...target, split - 6);
  const from = lowest < 36 ? 24 : 36;
  const keys = keysFrom(from, whites);
  const fingerOf = new Map(target.map((p, i) => [p, fingers[i] ?? null]));
  if (upright) return <TurnSideways />;
  return (
    <div className="prac__keys">
      <div className="prac__kbar">
        <span className="hint">
          {fullKeyboard
            ? 'Full keyboard: chords are read from every key.'
            : `Left hand up to ${yamahaName(split)}. Numbers are fingers: 5 is the little finger, 1 the thumb.`}
        </span>
        <span className="bar__grow" />
        <KeySizeChoice compact={phone} />
      </div>
      <div className="prac__bed" ref={box}>
        <KeyBed
          className="keys prac__kb"
          keys={keys}
          name={yamahaName}
          isDown={(p) => held.has(p)}
          isLeft={(p) => !fullKeyboard && p <= split}
          finger={(p) => fingerOf.get(p) ?? null}
          // The screen's keys count and sound as the others do (they reach the practice's sink).
          onDown={noteDown}
          onUp={noteUp}
        />
      </div>
    </div>
  );
}
