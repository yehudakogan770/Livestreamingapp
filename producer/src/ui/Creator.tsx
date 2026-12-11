// The Style Creator, laid out like the keyboard in front of you (a Yamaha
// PSR-SX720): the style buttons on the left (intros, mains, break, endings,
// ACMP, sync start, start/stop), the screen in the middle, and the keys along
// the bottom with the left-hand chord area marked.
//
// The screen follows the instrument's Style Creator display page for page:
// a title bar (style, bar, the channel being recorded, Save, StepEdit,
// close), the tabs Basic, Rec Channel, Assembly, Channel Edit and SFF Edit
// down the left, dark bars with white names and green values, and the same
// windows (Drum Setup, Quantize, Groove …) with Execute and Undo. It is drawn
// at the instrument's 800 × 480 and scaled to the space there is; a phone
// gets the same pages laid out for its width. Everything works the same with
// a USB keyboard plugged in.

import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Chord, ChordType, SectionId, Style, Track } from '../model';
import { CHORD_TYPES, PART_NAMES, barTicks, soundAt } from '../model';
import { SECTION_GROUPS, sectionName } from './sectionNames';
import { addSection, change, flush, getState, setBars, setKeySound, setNotes, setTrack, setUi, toast, undo, useApp } from '../store/state';
import { listStyles, loadStyle, saveStyle, type StyleSummary } from '../store/library';
import { transport } from '../play/transport';
import { connectMidi, down, midi, noteDown, noteUp, onKeys } from '../play/input';
import {
  ACCENTS,
  BEAT_CONVERTERS,
  FINES,
  GROOVE_BEATS,
  NTT_FOR,
  QUANTIZE_SIZES,
  REMOVE_KINDS,
  SWINGS,
  clearBars,
  copyBars,
  copyChannel,
  dynamics,
  followOf,
  grooveTemplate,
  initializeStyle,
  keysUsed,
  ntrNttOf,
  quantizeTo,
  removeEvents,
  removeKey,
  velocityBoost,
  type GrooveBeat,
  type NtrName,
  type NttName,
  type RemoveKind,
} from '../app/creator';
import { DEFAULT_HIGH_KEY, BASS_HIGH, BASS_LOW } from '../theory/transpose';
import { SOUNDS, migrateVoice } from '../audio/bank';
import type { SoundCategory } from '../audio/types';
import { NOTE_NAMES, isBlack, useCanvasSize } from './canvas';
import { DRUM_KEYS } from './drums';
import { KITS, auditionKey, kitGroups, kitKeyName, useKitKeys } from './KeySoundPicker';
import { DRUM_FINE_PRINT, DRUM_PAGES, DrumDials, DrumKeyTools, auditionDrum } from './drumSetup';
import { editedKeys, type DrumPage } from '../audio/drumParams';
import { drumCategory, drumKeyName } from '../audio/drums';
import { SoundPicker, soundName, useSoundName } from './SoundPicker';
import { startRecording, stopAll, usePosition } from './TopBar';
import { usePhoneUpright, useTouch } from './layout';
import { useDialog } from './Dialog';
import { openStepEdit } from './StepEdit';
import { Keyboard as KeysIcon } from './icons';
import { KeyBed, KeySizeChoice, OctaveShift, TurnSideways, keysFrom, shiftWhites, useKeyWidth, whitesThatFit, type KeySize } from './Keyboard';

function media(q: string) {
  const subscribe = (l: () => void) => {
    if (typeof matchMedia === 'undefined') return () => {};
    const m = matchMedia(q);
    m.addEventListener('change', l);
    return () => m.removeEventListener('change', l);
  };
  const get = () => typeof matchMedia !== 'undefined' && matchMedia(q).matches;
  return () => useSyncExternalStore(subscribe, get, () => false);
}
/** A phone either way up (or a small window): the screen's pages flow to the space, with big buttons. */
const useSmall = media('(max-width: 700px), (max-height: 520px)');
/** A phone on its side: the style buttons on the left, the screen beside them. */
const useSideways = media('(max-height: 520px) and (min-width: 560px)');

const KEYS_KEY = 'producer-creator-keys';
/** The keys are shown (a phone: as last chosen, else only when the screen is tall enough for both). */
function keysAtFirst(): boolean {
  try {
    const kept = localStorage.getItem(KEYS_KEY);
    if (kept) return kept === 'shown';
  } catch {
    // Not kept here.
  }
  return typeof innerHeight === 'undefined' || innerHeight > 760;
}

/** Every section in the order of the keyboard's panel (Intro 1–3, Main A–D, Fill A–D, Break, Ending 1–3). */
const PANEL_ORDER: SectionId[] = SECTION_GROUPS.flatMap((g) => g.ids);

/** The instrument's screen, in CSS pixels before scaling. */
const SCREEN_W = 800;
const SCREEN_H = 480;

type Page = 'basic' | 'rec' | 'assembly' | 'edit' | 'sff';
const PAGES: [Page, string][] = [
  ['basic', 'Basic'],
  ['rec', 'Rec Channel'],
  ['assembly', 'Assembly'],
  ['edit', 'Channel Edit'],
  ['sff', 'SFF Edit'],
];

/** The channels' names as the keyboard writes them: in full, and on the small buttons. */
const CH_NAME = (t: Track) => PART_NAMES[t.part].replace(/\s+/g, '');
const CH_SHORT: Record<Track['part'], string> = {
  rhythm1: 'Rhy1',
  rhythm2: 'Rhy2',
  bass: 'Bass',
  chord1: 'Chd1',
  chord2: 'Chd2',
  pad: 'Pad',
  phrase1: 'Phr1',
  phrase2: 'Phr2',
};
const isRhythm = (t: Track) => t.part === 'rhythm1' || t.part === 'rhythm2';

/** Note names as Yamaha writes them (middle C, MIDI 60, is C3). */
function yNote(p: number): string {
  return `${NOTE_NAMES[((p % 12) + 12) % 12]}${Math.floor(p / 12) - 2}`;
}

/** Chord types as the keyboard's screen names them. */
const Y_CHORD: Record<ChordType, string> = {
  maj: 'Maj',
  maj6: '6',
  maj7: 'M7',
  'maj7#11': 'M7#11',
  add9: 'add9',
  'maj7(9)': 'M7(9)',
  'maj6(9)': '6(9)',
  aug: 'aug',
  min: 'm',
  min6: 'm6',
  min7: 'm7',
  min7b5: 'm7b5',
  'min(9)': 'madd9',
  'min7(9)': 'm7(9)',
  'min7(11)': 'm7(11)',
  minMaj7: 'mM7',
  'minMaj7(9)': 'mM7(9)',
  dim: 'dim',
  dim7: 'dim7',
  '7': '7',
  '7sus4': '7sus4',
  '7b5': '7b5',
  '7(9)': '7(9)',
  '7#11': '7#11',
  '7(13)': '7(13)',
  '7(b9)': '7(b9)',
  '7(b13)': '7(b13)',
  '7(#9)': '7(#9)',
  maj7aug: 'M7aug',
  '7aug': '7aug',
  '1+8': '1+8',
  '1+5': '1+5',
  sus4: 'sus4',
  sus2: 'sus2',
};

const TIME_SIGNATURES = ['2/4', '3/4', '4/4', '5/4', '6/4', '7/4', '3/8', '5/8', '6/8', '7/8', '9/8', '12/8'];

const PANEL: { label: string; ids: [SectionId, string][] }[] = [
  {
    label: 'Intro',
    ids: [
      ['introA', '1'],
      ['introB', '2'],
      ['introC', '3'],
    ],
  },
  {
    label: 'Main / Fill in',
    ids: [
      ['mainA', 'A'],
      ['mainB', 'B'],
      ['mainC', 'C'],
      ['mainD', 'D'],
    ],
  },
  { label: 'Break', ids: [['break', 'Break']] },
  {
    label: 'Ending',
    ids: [
      ['endingA', '1'],
      ['endingB', '2'],
      ['endingC', '3'],
    ],
  },
];

export function Creator() {
  const { style } = useApp();
  const phone = useSmall();
  const sideways = useSideways();
  // A phone held upright: "Turn your phone sideways" where the keys would be.
  const upright = usePhoneUpright();
  const [keys, setKeys] = useState(keysAtFirst);
  const showKeys = !upright && (!phone || keys);
  const toggleKeys = () => {
    setKeys(!keys);
    try {
      localStorage.setItem(KEYS_KEY, keys ? 'hidden' : 'shown');
    } catch {
      // Not kept: back to the default next time.
    }
  };
  useEffect(() => {
    transport.loopOne = true;
    transport.clickAlways = true;
    if (midi().status === 'off') void connectMidi();
    return () => {
      transport.clickAlways = false;
    };
  }, []);
  if (!style) return null;
  return (
    <div className="kb" data-phone={phone} data-sideways={phone && sideways} data-keys={showKeys}>
      <div className="kb__panel">
        {!phone && <StyleButtons style={style} />}
        <Screen style={style} />
        {phone && <StyleButtons style={style} keys={sideways ? { shown: keys, toggle: toggleKeys } : undefined} />}
      </div>
      {upright ? (
        <TurnSideways />
      ) : showKeys ? (
        <Keys onHide={phone && !sideways ? toggleKeys : undefined} />
      ) : sideways ? null : (
        <button className="kb__showkeys" onClick={toggleKeys}>
          <KeysIcon />
          Show the keys
        </button>
      )}
    </div>
  );
}

/** A button with a lamp, as on the panel. */
function Lamp({ on, color = 'green', blink = false }: { on: boolean; color?: 'green' | 'red' | 'amber'; blink?: boolean }) {
  return <span className="lamp" data-on={on} data-color={color} data-blink={blink} aria-hidden="true" />;
}

/** `keys`: a phone on its side shows the Keys button with the style buttons. */
function StyleButtons({ style, keys }: { style: Style; keys?: { shown: boolean; toggle: () => void } }) {
  const { ui } = useApp();
  const pos = usePosition();
  const playing = pos.state !== 'stopped';
  const [sync, setSync] = useState(false);
  const has = (id: SectionId) => !!style.sections[id];

  // Sync start: the style starts with the first chord played in the left hand.
  useEffect(() => {
    if (!sync) return;
    return onKeys(() => {
      const s = getState();
      if (transport.isPlaying() || !s.ui.arranger) return;
      for (const p of down)
        if (p < s.ui.split) {
          setSync(false);
          transport.loopOne = false;
          void transport.play(s.ui.section);
          return;
        }
    });
  }, [sync]);

  const press = (id: SectionId) => {
    setUi({ section: id });
    if (!has(id)) return;
    if (playing) transport.queue(id);
  };

  const startStop = () => {
    if (playing) {
      const recording = ui.rec === 'on' || ui.rec === 'counting';
      stopAll();
      // As on the keyboard, the channel stays the record target until it is touched and held again.
      if (recording && ui.track) setUi({ rec: 'armed' });
      return;
    }
    if (!has(ui.section)) return;
    const s = getState();
    if (s.ui.track && s.ui.rec === 'armed') {
      void startRecording();
      return;
    }
    transport.loopOne = true;
    void transport.play(ui.section);
  };

  return (
    <div className="kb__style" role="group" aria-label="Style buttons">
      {PANEL.map((g) => (
        <div key={g.label} className="kb__group">
          <span className="kb__label">{g.label}</span>
          <div className="kb__row">
            {g.ids.map(([id, text]) => (
              <button key={id} className="kb__btn" data-empty={!has(id)} aria-pressed={ui.section === id} title={sectionName(id)} onClick={() => press(id)}>
                <Lamp
                  on={(playing && pos.section === id) || (!playing && ui.section === id)}
                  color={pos.next === id ? 'amber' : 'green'}
                  blink={pos.next === id}
                />
                {text}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="kb__group">
        <span className="kb__label">Style</span>
        <div className="kb__row">
          <button className="kb__btn" aria-pressed={ui.arranger} title="The left hand plays the chords" onClick={() => setUi({ arranger: !ui.arranger })}>
            <Lamp on={ui.arranger} />
            ACMP
          </button>
          <button className="kb__btn" aria-pressed={sync} title="Starts with the first chord in the left hand" onClick={() => setSync((v) => !v)}>
            <Lamp on={sync} blink={sync} />
            Sync start
          </button>
          <button className="kb__btn kb__btn--start" aria-pressed={playing} onClick={startStop}>
            <Lamp on={playing} color={ui.rec === 'on' || ui.rec === 'counting' ? 'red' : 'green'} blink={playing} />
            Start / Stop
          </button>
          {keys && (
            <button className="kb__btn" aria-pressed={keys.shown} title={keys.shown ? 'Put the keys away' : 'Show the keys'} onClick={keys.toggle}>
              <Lamp on={keys.shown} />
              Keys
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The screen: frame, popups (lists, number entry, messages) and windows
// ---------------------------------------------------------------------------

interface Option<T> {
  value: T;
  label: string;
  /** Shown dimmed (an empty section, a channel without data). */
  dim?: boolean;
}

interface ListPopup {
  title: string;
  options: Option<unknown>[];
  value: unknown;
  cols?: number;
  note?: string;
  onPick: (v: unknown) => void;
}

interface EntryPopup {
  title: string;
  value: number;
  min: number;
  max: number;
  /** The button that enters the value ("Execute" when it changes recorded data). */
  enter?: string;
  note?: string;
  onEnter: (v: number) => void;
}

interface Message {
  text: string;
  yes: string;
  no?: string;
  onYes: () => void;
}

type Win = 'drum' | 'clearDrum' | 'groove' | 'dynamics' | 'quantize' | 'velocity' | 'barCopy' | 'barClear' | 'remove' | 'playRoot' | 'ntr' | 'highKey' | 'rtr';

interface ScreenApi {
  list: <T>(p: { title: string; options: Option<T>[]; value: T; cols?: number; note?: string; onPick: (v: T) => void }) => void;
  entry: (p: EntryPopup) => void;
  ask: (m: Message) => void;
  open: (w: Win) => void;
  /** The channel the Channel Edit and SFF Edit pages work on. */
  target: Track;
  setTarget: (id: string) => void;
  /** Sounds are chosen in the sound picker, over the whole page. */
  pickSound: (t: Track) => void;
}

const ScreenCtx = createContext<ScreenApi | null>(null);
function useScreen(): ScreenApi {
  const c = useContext(ScreenCtx);
  if (!c) throw new Error('Outside the Style Creator screen');
  return c;
}

/** The record target: the channel touched and held on Rec Channel. */
function recTrack(style: Style, ui: { track: string | null; rec: string }): Track | null {
  if (ui.rec === 'off' || !ui.track) return null;
  return style.tracks.find((t) => t.id === ui.track) ?? null;
}

function Screen({ style }: { style: Style }) {
  const { ui } = useApp();
  const phone = useSmall();
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useCanvasSize(box);
  const zoom = phone || !w || !h ? 1 : Math.max(0.4, Math.min(w / SCREEN_W, h / SCREEN_H));
  // Scaled to fill the height, and as wide as the space there is (the pages stretch).
  const fill = phone || !w || !h ? undefined : { zoom, width: Math.max(SCREEN_W, w / zoom), height: Math.max(SCREEN_H, h / zoom) };
  const [page, setPage] = useState<Page>('basic');
  const [win, setWin] = useState<Win | null>(null);
  const [list, setList] = useState<ListPopup | null>(null);
  const [entry, setEntry] = useState<EntryPopup | null>(null);
  const [msg, setMsg] = useState<Message | null>(null);
  const [targetId, setTargetId] = useState<string | null>(ui.track);
  const [picking, setPicking] = useState<Track | null>(null);
  const target = style.tracks.find((t) => t.id === targetId) ?? style.tracks.find((t) => t.id === ui.track) ?? style.tracks[0]!;
  const api: ScreenApi = {
    list: (p) => setList(p as ListPopup),
    entry: setEntry,
    ask: setMsg,
    open: setWin,
    target,
    setTarget: setTargetId,
    pickSound: setPicking,
  };
  const sec = style.sections[ui.section];
  return (
    <ScreenCtx.Provider value={api}>
      <div ref={box} className="kb__screen" data-phone={phone}>
        <div className="sc" role="region" aria-label="Style Creator" style={fill}>
          <Header style={style} />
          <div className="sc__tabs" role="tablist" aria-label="Style Creator pages">
            {PAGES.map(([id, label]) => (
              <button key={id} className="sc__tab" role="tab" aria-selected={page === id} onClick={() => setPage(id)}>
                {label}
              </button>
            ))}
          </div>
          <div className="sc__page" role="tabpanel" aria-label={PAGES.find(([id]) => id === page)?.[1]}>
            {page === 'basic' ? (
              <BasicPage style={style} />
            ) : !sec ? (
              <NoSection style={style} section={ui.section} />
            ) : page === 'rec' ? (
              <RecPage style={style} />
            ) : page === 'assembly' ? (
              <AssemblyPage style={style} />
            ) : page === 'edit' ? (
              <ChannelEditPage style={style} />
            ) : (
              <SffPage style={style} />
            )}
          </div>
          {win && sec && <Window win={win} style={style} onClose={() => setWin(null)} />}
          {list && <ListBox p={list} onClose={() => setList(null)} />}
          {entry && <EntryBox p={entry} onClose={() => setEntry(null)} />}
          {msg && <MessageBox m={msg} onClose={() => setMsg(null)} />}
        </div>
      </div>
      {picking &&
        createPortal(
          <SoundPicker value={picking.voice} drums={isRhythm(picking)} onPick={(id) => setTrack(picking.id, { voice: id })} onClose={() => setPicking(null)} />,
          document.body,
        )}
    </ScreenCtx.Provider>
  );
}

function Header({ style }: { style: Style }) {
  const { ui } = useApp();
  const pos = usePosition();
  const phone = useSmall();
  const [saved, setSaved] = useState(false);
  const rec = recTrack(style, ui);
  const bar = barTicks(style);
  const here = pos.state !== 'stopped' && pos.section === ui.section;
  const barText = pos.state === 'counting' ? `-${String(pos.countBar).padStart(2, '0')}` : String(here ? Math.floor(pos.tick / bar) + 1 : 1).padStart(3, '0');
  const save = async () => {
    await flush();
    const s = getState().style;
    if (s) await saveStyle(s);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };
  const close = () => {
    stopAll();
    transport.loopOne = true;
    setUi({ view: 'create' });
  };
  const stepTrack = rec ?? style.tracks.find((t) => t.id === ui.track) ?? style.tracks[0];
  return (
    <div className="sc__head">
      <div className="sc__name">
        <CreatorIcon />
        {!phone && <span>Style Creator</span>}
      </div>
      <div className="sc__info">
        <span className="sc__style">{style.name}</span>
        <span className="sc__bar">
          Bar : {barText}
          {rec && (
            <span className="sc__recch">
              <span className="sc__dot" aria-hidden="true" />
              {CH_NAME(rec)}
            </span>
          )}
        </span>
      </div>
      <button className="sc__icon" onClick={() => void save()} aria-label="Save">
        <SaveIcon />
        <span>{saved ? 'Saved' : 'Save'}</span>
      </button>
      <button
        className="sc__icon"
        aria-label="Step edit"
        title="Edit the notes one by one"
        onClick={() => {
          stopAll();
          openStepEdit();
          setUi({ view: 'create', track: stepTrack?.id ?? null });
        }}
      >
        <StepEditIcon />
        <span>StepEdit</span>
      </button>
      <button className="sc__close" aria-label="Close the Style Creator" onClick={close}>
        <CloseIcon />
      </button>
    </div>
  );
}

/** The metronome switch at the top right of every page. */
function Metronome() {
  const { ui } = useApp();
  return (
    <button
      className="sc__btn sc__metro"
      aria-pressed={ui.metronome}
      aria-label="Metronome"
      onClick={() => {
        transport.metronome = !ui.metronome;
        setUi({ metronome: !ui.metronome });
      }}
    >
      <MetronomeIcon />
      {ui.metronome ? 'On' : 'Off'}
    </button>
  );
}

/** ◄ ► : one step down or up, repeating while held. */
function Arrows({ onPrev, onNext, label, disabled }: { onPrev: () => void; onNext: () => void; label: string; disabled?: boolean }) {
  const timer = useRef<{ t?: ReturnType<typeof setTimeout>; i?: ReturnType<typeof setInterval> }>({});
  const stop = () => {
    clearTimeout(timer.current.t);
    clearInterval(timer.current.i);
  };
  useEffect(() => stop, []);
  const hold = (f: () => void) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      f();
      stop();
      timer.current.t = setTimeout(() => (timer.current.i = setInterval(f, 90)), 450);
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        f();
      }
    },
  });
  return (
    <span className="sc__arrows">
      <button aria-label={`${label}: down`} disabled={disabled} {...hold(onPrev)}>
        <Tri dir="left" />
      </button>
      <button aria-label={`${label}: up`} disabled={disabled} {...hold(onNext)}>
        <Tri dir="right" />
      </button>
    </span>
  );
}

/** A parameter: a dark bar, its name in white and its value in green (tap the value to choose or type it). */
function Row({
  label,
  value,
  onTap,
  onPrev,
  onNext,
  disabled,
  note,
}: {
  label: string;
  value: ReactNode;
  onTap?: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  disabled?: boolean;
  note?: string;
}) {
  return (
    <div className="sc__row" data-disabled={disabled || undefined} title={note}>
      <span className="sc__label">{label}</span>
      {onTap && !disabled ? (
        <button className="sc__value" onClick={onTap} aria-label={`${label}: ${typeof value === 'string' || typeof value === 'number' ? value : ''}`}>
          {value}
        </button>
      ) : (
        <span className="sc__value">{value}</span>
      )}
      {onPrev && onNext && <Arrows label={label} onPrev={onPrev} onNext={onNext} disabled={disabled} />}
    </div>
  );
}

/** Steps through `options` (wrapping off at the ends). */
function stepper<T>(options: readonly T[], value: T, set: (v: T) => void) {
  const i = Math.max(0, options.indexOf(value));
  return {
    onPrev: () => i > 0 && set(options[i - 1]!),
    onNext: () => i < options.length - 1 && set(options[i + 1]!),
  };
}

function ListBox({ p, onClose }: { p: ListPopup; onClose: () => void }) {
  const cols = p.cols ?? (p.options.length > 16 ? 4 : p.options.length > 8 ? 2 : 1);
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onClose);
  return (
    <div className="sc__scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="sc__popup" role="dialog" aria-label={p.title} tabIndex={-1}>
        <div className="sc__wtitle">
          <span>{p.title}</span>
          <button className="sc__x" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        {p.note && <p className="sc__note">{p.note}</p>}
        <div className="sc__list" role="listbox" aria-label={p.title} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {p.options.map((o, i) => (
            <button
              key={i}
              role="option"
              aria-selected={o.value === p.value}
              data-dim={o.dim || undefined}
              ref={(el) => {
                if (el && o.value === p.value) el.scrollIntoView?.({ block: 'nearest' });
              }}
              onClick={() => {
                p.onPick(o.value);
                onClose();
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function EntryBox({ p, onClose }: { p: EntryPopup; onClose: () => void }) {
  const [text, setText] = useState(String(p.value));
  const v = Math.round(Number(text));
  const ok = text.trim() !== '' && Number.isFinite(v) && v >= p.min && v <= p.max;
  const enter = () => {
    if (!ok) return;
    p.onEnter(v);
    onClose();
  };
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onClose);
  return (
    <div className="sc__scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="sc__popup sc__popup--small" role="dialog" aria-label={p.title} tabIndex={-1}>
        <div className="sc__wtitle">
          <span>{p.title}</span>
          <button className="sc__x" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <div className="sc__entry">
          <input
            className="sc__input"
            type="number"
            inputMode="numeric"
            min={p.min}
            max={p.max}
            value={text}
            autoFocus
            aria-label={p.title}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') enter();
            }}
          />
          <span className="sc__range">
            {p.min}–{p.max}
          </span>
        </div>
        {p.note && <p className="sc__note">{p.note}</p>}
        <div className="sc__foot">
          <button className="sc__btn" onClick={onClose}>
            Cancel
          </button>
          <button className="sc__btn sc__btn--go" disabled={!ok} onClick={enter}>
            {p.enter ?? 'Enter'}
          </button>
        </div>
      </div>
    </div>
  );
}

function MessageBox({ m, onClose }: { m: Message; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onClose);
  return (
    <div className="sc__scrim">
      <div ref={box} className="sc__popup sc__popup--msg" role="alertdialog" aria-label={m.text} tabIndex={-1}>
        <p>{m.text}</p>
        <div className="sc__foot sc__foot--center">
          <button
            className="sc__btn sc__btn--go"
            autoFocus
            onClick={() => {
              m.onYes();
              onClose();
            }}
          >
            {m.yes}
          </button>
          <button className="sc__btn" onClick={onClose}>
            {m.no ?? 'No'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** A section that has nothing yet: make it, as setting its Pattern Length on the keyboard does. */
function NoSection({ style, section }: { style: Style; section: SectionId }) {
  const screen = useScreen();
  const others = PANEL_ORDER.filter((s) => style.sections[s]);
  const bars = section.startsWith('fill') || section === 'break' ? 1 : section.startsWith('main') ? 4 : 2;
  return (
    <div className="sc__empty">
      <Metronome />
      <p>{sectionName(section)} has no data yet.</p>
      <div className="sc__btns">
        <button className="sc__btn" onClick={() => addSection(section, bars)}>
          Make it empty ({bars} {bars === 1 ? 'bar' : 'bars'})
        </button>
        {others.length > 0 && (
          <button
            className="sc__btn"
            onClick={() =>
              screen.list({
                title: 'Copy From',
                options: others.map((o) => ({ value: o, label: sectionName(o) })),
                value: others[0]!,
                onPick: (o) => addSection(section, 4, o),
              })
            }
          >
            Copy From…
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Basic
// ---------------------------------------------------------------------------

function BasicPage({ style }: { style: Style }) {
  const { ui } = useApp();
  const screen = useScreen();
  const sec = style.sections[ui.section];
  const sig = `${style.beatsPerBar}/${style.beatUnit}`;
  const setTempo = (v: number) => change((s) => ({ ...s, tempo: Math.max(30, Math.min(300, v)) }), 'tempo');
  const chooseSig = (title: string) =>
    screen.list({
      title,
      options: TIME_SIGNATURES.map((t) => ({ value: t, label: t })),
      value: sig,
      cols: 4,
      note: 'Lumora uses one time signature for all sections.',
      onPick: (t) => {
        if (t === sig) return;
        screen.ask({
          text: `Change the time signature to ${t}? Recorded notes stay where they are (Undo brings ${sig} back).`,
          yes: 'Execute',
          no: 'Cancel',
          onYes: () => {
            const [b, u] = t.split('/').map(Number);
            change((s) => ({ ...s, beatsPerBar: b ?? 4, beatUnit: u ?? 4 }));
          },
        });
      },
    });
  const pickSection = () =>
    screen.list({
      title: 'Section',
      options: PANEL_ORDER.map((s) => ({ value: s, label: sectionName(s), dim: !style.sections[s] })),
      value: ui.section,
      cols: 3,
      onPick: (s) => setUi({ section: s }),
    });
  const length = () =>
    screen.entry({
      title: `Pattern Length - ${sectionName(ui.section)}`,
      value: sec?.bars ?? 4,
      min: 1,
      max: 255,
      enter: 'Execute',
      note: sec
        ? 'Longer: the bars you have repeat to fill the new ones. Shorter: bars past the new end are removed (Undo brings them back).'
        : 'Makes this section, empty.',
      onEnter: (v) => (sec ? setBars(ui.section, v) : addSection(ui.section, v)),
    });
  return (
    <div className="sc__basic">
      <div className="sc__top">
        <button
          className="sc__btn"
          onClick={() =>
            screen.ask({
              text: 'Initialize the current style? Every section is emptied (Undo brings it back).',
              yes: 'Yes',
              onYes: () => {
                stopAll();
                change(initializeStyle);
                toast('Style initialized');
              },
            })
          }
        >
          Initialize Style
        </button>
        <Metronome />
      </div>
      <div className="sc__group">
        <Row
          label="Tempo"
          value={Math.round(style.tempo)}
          onTap={() => screen.entry({ title: 'Tempo', value: Math.round(style.tempo), min: 30, max: 300, onEnter: setTempo })}
          onPrev={() => setTempo(Math.round(getState().style!.tempo) - 1)}
          onNext={() => setTempo(Math.round(getState().style!.tempo) + 1)}
        />
        <Row label="Basic Time Signature" value={sig} onTap={() => chooseSig('Basic Time Signature')} />
      </div>
      <div className="sc__group">
        <Row label="Section" value={sectionName(ui.section)} onTap={pickSection} {...stepper(PANEL_ORDER, ui.section, (s) => setUi({ section: s }))} />
        <Row label="Pattern Length" value={sec ? sec.bars : '–'} onTap={length} />
        <Row label="Section Time Signature" value={sig} onTap={() => chooseSig('Section Time Signature')} note="The same for every section in Lumora" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rec Channel
// ---------------------------------------------------------------------------

/** The rhythm channel Drum Setup and Clear Drum Inst work on: the one being recorded, else the one chosen, else Rhythm 2. */
function drumTrack(style: Style, ui: { track: string | null; rec: string }): Track | null {
  const rec = recTrack(style, ui);
  if (rec && isRhythm(rec)) return rec;
  const chosen = style.tracks.find((t) => t.id === ui.track);
  if (chosen && isRhythm(chosen)) return chosen;
  return style.tracks.find((t) => t.part === 'rhythm2') ?? style.tracks.find(isRhythm) ?? null;
}

function RecPage({ style }: { style: Style }) {
  const { ui } = useApp();
  const screen = useScreen();
  const drums = drumTrack(style, ui);
  return (
    <div className="sc__rec">
      <div className="sc__top sc__top--end">
        <Metronome />
      </div>
      <p className="sc__hint">Touch and hold the channel you want to record.</p>
      <div className="sc__chs" role="list" aria-label="Channels">
        {style.tracks.map((t) => (
          <RecColumn key={t.id} style={style} track={t} />
        ))}
      </div>
      <div className="sc__drumbtns">
        <button className="sc__btn sc__btn--wide" disabled={!drums} onClick={() => screen.open('drum')}>
          Drum Setup
        </button>
        <button className="sc__btn sc__btn--wide" disabled={!drums} onClick={() => screen.open('clearDrum')}>
          Clear Drum Inst
        </button>
      </div>
    </div>
  );
}

function RecColumn({ style, track }: { style: Style; track: Track }) {
  const { ui } = useApp();
  const screen = useScreen();
  const notes = style.sections[ui.section]?.notes[track.id] ?? [];
  const armed = ui.rec !== 'off' && ui.track === track.id;
  const hold = useRef<{ timer?: ReturnType<typeof setTimeout>; fired: boolean }>({ fired: false });
  const arm = () => {
    if (armed) {
      stopAll();
      setUi({ rec: 'off' });
    } else {
      if (ui.rec === 'on' || ui.rec === 'counting') stopAll();
      setUi({ track: track.id, rec: 'armed' });
    }
  };
  const state = armed ? 'rec' : notes.length && !track.mute ? 'data' : notes.length ? 'off' : 'empty';
  return (
    <div className="sc__ch" role="listitem" data-state={state}>
      <button
        className="sc__pill"
        data-state={state}
        aria-pressed={armed}
        aria-label={`${CH_NAME(track)}: touch and hold to record, touch to turn on or off`}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          hold.current.fired = false;
          clearTimeout(hold.current.timer);
          hold.current.timer = setTimeout(() => {
            hold.current.fired = true;
            arm();
          }, 500);
        }}
        onPointerUp={() => clearTimeout(hold.current.timer)}
        onPointerLeave={() => clearTimeout(hold.current.timer)}
        onPointerCancel={() => clearTimeout(hold.current.timer)}
        onClick={(e) => {
          if (hold.current.fired) return;
          // A keyboard Enter arms the channel; a touch turns it on or off, as on the keyboard.
          if (e.detail === 0) arm();
          else setTrack(track.id, { mute: !track.mute });
        }}
      >
        {CH_SHORT[track.part]}
      </button>
      <span className="sc__chdot" data-on={!track.mute && notes.length > 0} aria-hidden="true" />
      <button
        className="sc__inst"
        aria-label={`${CH_NAME(track)} sound: ${soundLabel(track.voice)}`}
        title={soundLabel(track.voice)}
        onClick={() => screen.pickSound(track)}
      >
        <InstrumentIcon voice={track.voice} />
      </button>
      <button
        className="sc__del"
        disabled={!notes.length}
        onClick={() =>
          screen.ask({
            text: `Delete the data of ${CH_NAME(track)} in ${sectionName(ui.section)}?`,
            yes: 'Yes',
            onYes: () => setNotes(ui.section, track.id, () => []),
          })
        }
      >
        Delete
      </button>
    </div>
  );
}

function soundLabel(voice: string): string {
  return SOUNDS.find((s) => s.id === migrateVoice(voice))?.name ?? 'Choose a sound';
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

/** Where each channel was last copied from (shown until the page is left, as on the keyboard). */
interface Source {
  styleId: string;
  styleName: string;
  section: SectionId;
  trackId: string;
  trackName: string;
}
const assembled = new Map<string, Source>();

function AssemblyPage({ style }: { style: Style }) {
  const { ui } = useApp();
  const screen = useScreen();
  const [library, setLibrary] = useState<StyleSummary[]>([]);
  const cache = useRef(new Map<string, Style>());
  const [, force] = useState(0);
  useEffect(() => {
    void listStyles().then(setLibrary);
  }, []);
  const sec = style.sections[ui.section]!;
  const sourceOf = (t: Track): Source =>
    assembled.get(`${style.id}|${ui.section}|${t.id}`) ?? {
      styleId: style.id,
      styleName: style.name,
      section: ui.section,
      trackId: t.id,
      trackName: CH_NAME(t),
    };
  const load = async (id: string): Promise<Style | null> => {
    if (id === style.id) return getState().style;
    const hit = cache.current.get(id);
    if (hit) return hit;
    const s = await loadStyle(id);
    if (s) cache.current.set(id, s);
    return s;
  };
  const copy = (t: Track, src: Style, section: SectionId, trackId: string) => {
    const from = src.tracks.find((x) => x.id === trackId);
    if (!from) return;
    const same = src.id === style.id && section === ui.section && trackId === t.id;
    if (!same) {
      const now = getState().style;
      const srcNow = src.id === style.id && now ? now : src;
      change((s) => copyChannel(s, ui.section, t.id, srcNow, section, trackId));
      toast(`${CH_NAME(t)} now plays ${CH_NAME(from)} of ${src.id === style.id ? '' : `${src.name}, `}${sectionName(section)}`);
    }
    assembled.set(`${style.id}|${ui.section}|${t.id}`, {
      styleId: src.id,
      styleName: src.name,
      section,
      trackId,
      trackName: CH_NAME(from),
    });
    force((n) => n + 1);
  };
  const pickStyle = (t: Track) => {
    const src = sourceOf(t);
    const others = library.filter((s) => s.id !== style.id);
    screen.list({
      title: 'Copy From: Style',
      options: [{ value: style.id, label: style.name }, ...others.map((s) => ({ value: s.id, label: s.name }))],
      value: src.styleId,
      cols: 2,
      onPick: (id) =>
        void load(id).then((s) => {
          if (!s) return;
          const section = s.sections[src.section] ? src.section : (PANEL_ORDER.find((x) => s.sections[x]) ?? null);
          const track = s.tracks.find((x) => x.part === t.part) ?? s.tracks[0];
          if (section && track) copy(t, s, section, track.id);
        }),
    });
  };
  const pickSection = (t: Track) => {
    const src = sourceOf(t);
    void load(src.styleId).then((s) => {
      if (!s) return;
      screen.list({
        title: 'Copy From: Section',
        options: PANEL_ORDER.filter((x) => s.sections[x]).map((x) => ({ value: x, label: sectionName(x) })),
        value: src.section,
        cols: 3,
        onPick: (x) => copy(t, s, x, s.tracks.some((y) => y.id === src.trackId) ? src.trackId : (s.tracks.find((y) => y.part === t.part)?.id ?? '')),
      });
    });
  };
  const pickChannel = (t: Track) => {
    const src = sourceOf(t);
    void load(src.styleId).then((s) => {
      if (!s) return;
      const ssec = s.sections[src.section];
      screen.list({
        title: 'Copy From: Channel',
        options: s.tracks.map((y) => ({ value: y.id, label: CH_NAME(y), dim: !ssec?.notes[y.id]?.length })),
        value: src.trackId,
        cols: 2,
        onPick: (id) => copy(t, s, src.section, id),
      });
    });
  };
  return (
    <div className="sc__asm">
      <div className="sc__top sc__top--asm">
        <span className="sc__copyfrom">Copy From</span>
        <Metronome />
      </div>
      <div className="sc__table" role="table" aria-label="Copy From">
        {style.tracks.map((t) => {
          const src = sourceOf(t);
          const has = (sec.notes[t.id]?.length ?? 0) > 0;
          return (
            <div key={t.id} className="sc__tr" role="row">
              <span className="sc__td sc__td--pill" role="cell">
                <button
                  className="sc__pill"
                  data-state={has && !t.mute ? 'data' : has ? 'off' : 'empty'}
                  aria-pressed={!t.mute}
                  aria-label={`${CH_NAME(t)} ${t.mute ? 'off' : 'on'}`}
                  onClick={() => setTrack(t.id, { mute: !t.mute })}
                >
                  {CH_SHORT[t.part]}
                </button>
              </span>
              <button className="sc__td sc__td--style" role="cell" onClick={() => pickStyle(t)}>
                {src.styleName}
              </button>
              <button className="sc__td" role="cell" onClick={() => pickSection(t)}>
                {sectionName(src.section)}
              </button>
              <button className="sc__td" role="cell" onClick={() => pickChannel(t)}>
                {src.trackName}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Channel Edit and SFF Edit
// ---------------------------------------------------------------------------

function TargetCh({ style }: { style: Style }) {
  const screen = useScreen();
  const ids = style.tracks.map((t) => t.id);
  return (
    <div className="sc__group sc__group--target">
      <Row
        label="Target Ch"
        value={CH_NAME(screen.target)}
        onTap={() =>
          screen.list({
            title: 'Target Ch',
            options: style.tracks.map((t) => ({ value: t.id, label: CH_NAME(t) })),
            value: screen.target.id,
            cols: 2,
            onPick: screen.setTarget,
          })
        }
        {...stepper(ids, screen.target.id, screen.setTarget)}
      />
    </div>
  );
}

function ChannelEditPage({ style }: { style: Style }) {
  const screen = useScreen();
  const b = (w: Win, label: string) => (
    <button className="sc__btn sc__btn--wide" onClick={() => screen.open(w)}>
      {label}
    </button>
  );
  return (
    <div className="sc__edit">
      <div className="sc__top sc__top--end">
        <Metronome />
      </div>
      <TargetCh style={style} />
      <div className="sc__grid">
        {b('groove', 'Groove')}
        {b('dynamics', 'Dynamics')}
        {b('quantize', 'Quantize')}
        {b('velocity', 'Velocity')}
        {b('barCopy', 'Bar Copy')}
        {b('barClear', 'Bar Clear')}
        <span />
        {b('remove', 'Remove Event')}
      </div>
    </div>
  );
}

function SffPage({ style }: { style: Style }) {
  const screen = useScreen();
  const fixed = screen.target.follow === 'fixed';
  return (
    <div className="sc__edit">
      <div className="sc__top sc__top--end">
        <Metronome />
      </div>
      <TargetCh style={style} />
      <div className="sc__grid">
        <button className="sc__btn sc__btn--wide" onClick={() => screen.open('playRoot')}>
          {fixed ? 'Play Root/Chord' : 'Source Root/Chord'}
        </button>
        <button className="sc__btn sc__btn--wide" onClick={() => screen.open('ntr')}>
          NTR/NTT
        </button>
        <button className="sc__btn sc__btn--wide" onClick={() => screen.open('highKey')}>
          High Key/Note Limit
        </button>
        <button className="sc__btn sc__btn--wide" onClick={() => screen.open('rtr')}>
          RTR
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

function Window({ win, style, onClose }: { win: Win; style: Style; onClose: () => void }) {
  const { ui } = useApp();
  const screen = useScreen();
  const t = screen.target;
  const drums = drumTrack(style, ui);
  switch (win) {
    case 'drum':
      return drums ? <DrumSetup style={style} track={drums} onClose={onClose} /> : null;
    case 'clearDrum':
      return drums ? <ClearDrum style={style} track={drums} onClose={onClose} /> : null;
    case 'groove':
      return <GrooveWin style={style} onClose={onClose} />;
    case 'dynamics':
      return <DynamicsWin style={style} track={t} onClose={onClose} />;
    case 'quantize':
      return <QuantizeWin style={style} track={t} onClose={onClose} />;
    case 'velocity':
      return <VelocityWin track={t} onClose={onClose} />;
    case 'barCopy':
      return <BarCopyWin style={style} track={t} onClose={onClose} />;
    case 'barClear':
      return <BarClearWin style={style} track={t} onClose={onClose} />;
    case 'remove':
      return <RemoveWin style={style} track={t} onClose={onClose} />;
    case 'playRoot':
      return <PlayRootWin style={style} track={t} onClose={onClose} />;
    case 'ntr':
      return <NtrWin track={t} onClose={onClose} />;
    case 'highKey':
      return <HighKeyWin track={t} onClose={onClose} />;
    case 'rtr':
      return <RtrWin track={t} onClose={onClose} />;
  }
}

function WinFrame({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onClose);
  return (
    <div className="sc__scrim sc__scrim--win" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="sc__win" data-wide={wide || undefined} role="dialog" aria-label={title} tabIndex={-1}>
        <div className="sc__wtitle">
          <span>{title}</span>
          <button className="sc__x" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * A Channel Edit window: its parameters, then Execute. After Execute the
 * button becomes Undo (one level, as on the keyboard) until a parameter
 * changes.
 */
function EditWin({
  title,
  params,
  onClose,
  execute,
  disabled,
  children,
}: {
  title: string;
  params: unknown;
  onClose: () => void;
  execute: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const [done, setDone] = useState(false);
  const key = JSON.stringify(params);
  const last = useRef(key);
  if (last.current !== key) {
    last.current = key;
    if (done) setDone(false);
  }
  return (
    <WinFrame title={title} onClose={onClose}>
      <div className="sc__wbody">{children}</div>
      <div className="sc__foot">
        {done ? (
          <button
            className="sc__btn sc__btn--go"
            onClick={() => {
              undo();
              setDone(false);
            }}
          >
            Undo
          </button>
        ) : (
          <button
            className="sc__btn sc__btn--go"
            disabled={disabled}
            onClick={() => {
              execute();
              setDone(true);
            }}
          >
            Execute
          </button>
        )}
      </div>
    </WinFrame>
  );
}

function useSection(style: Style) {
  const { ui } = useApp();
  const sec = style.sections[ui.section]!;
  return { section: ui.section, sec, bar: barTicks(style), len: sec.bars * barTicks(style) };
}

const pct = (v: number) => `${v}%`;

/** A list chooser for a row's value. */
function useChooser() {
  const screen = useScreen();
  return <T,>(title: string, options: readonly (readonly [T, string])[], value: T, set: (v: T) => void, cols?: number) =>
    screen.list({ title, options: options.map(([v, l]) => ({ value: v, label: l })), value, cols, onPick: set });
}

function GrooveWin({ style, onClose }: { style: Style; onClose: () => void }) {
  const { section, sec, bar, len } = useSection(style);
  const choose = useChooser();
  const [beat, setBeat] = useState<GrooveBeat>('8');
  const [converter, setConverter] = useState('Off');
  const [swing, setSwing] = useState<(typeof SWINGS)[number]>('Off');
  const [fine, setFine] = useState('Off');
  const g = { beat, converter: BEAT_CONVERTERS[beat].includes(converter) ? converter : 'Off', swing, fine };
  const beats = GROOVE_BEATS.map(([v]) => v);
  const convs = BEAT_CONVERTERS[beat];
  const any = Object.values(sec.notes).some((ns) => ns.length > 0);
  return (
    <EditWin
      title={`Groove - ${sectionName(section)}`}
      params={g}
      onClose={onClose}
      disabled={!any || (g.converter === 'Off' && swing === 'Off' && fine === 'Off')}
      execute={() =>
        change((s) => {
          const cur = s.sections[section];
          if (!cur) return s;
          const notes = Object.fromEntries(Object.entries(cur.notes).map(([id, ns]) => [id, grooveTemplate(ns, g, bar, len)]));
          return { ...s, sections: { ...s.sections, [section]: { ...cur, notes } } };
        })
      }
    >
      <Row
        label="Original Beat"
        value={GROOVE_BEATS.find(([v]) => v === beat)![1]}
        onTap={() => choose('Original Beat', GROOVE_BEATS, beat, setBeat)}
        {...stepper(beats, beat, setBeat)}
      />
      <Row
        label="Beat Converter"
        value={g.converter}
        onTap={() =>
          choose(
            'Beat Converter',
            convs.map((c) => [c, c] as const),
            g.converter,
            setConverter,
          )
        }
        {...stepper(convs, g.converter, setConverter)}
      />
      <Row
        label="Swing"
        value={swing}
        onTap={() =>
          choose(
            'Swing',
            SWINGS.map((c) => [c, c] as const),
            swing,
            setSwing,
            3,
          )
        }
        {...stepper(SWINGS, swing, setSwing)}
      />
      <Row
        label="Fine"
        value={fine}
        onTap={() =>
          choose(
            'Fine',
            FINES.map((c) => [c, c] as const),
            fine,
            setFine,
            5,
          )
        }
        {...stepper(FINES, fine, setFine)}
      />
      <p className="sc__note">Applied to every channel of {sectionName(section)}.</p>
    </EditWin>
  );
}

function DynamicsWin({ style, track, onClose }: { style: Style; track: Track; onClose: () => void }) {
  const { section, sec, bar } = useSection(style);
  const choose = useChooser();
  const [accent, setAccent] = useState('off');
  const [strength, setStrength] = useState(50);
  const [expand, setExpand] = useState(100);
  const [boost, setBoost] = useState(100);
  const [all, setAll] = useState(false);
  const d = { accent, strength, expand, boost };
  const ids = all ? Object.keys(sec.notes) : [track.id];
  const step = (v: number, set: (n: number) => void, lo: number, hi: number, by = 1) => ({
    onPrev: () => set(Math.max(lo, v - by)),
    onNext: () => set(Math.min(hi, v + by)),
  });
  return (
    <EditWin
      title={`Dynamics - ${all ? sectionName(section) : CH_NAME(track)}`}
      params={{ ...d, all, track: track.id }}
      onClose={onClose}
      disabled={!ids.some((id) => sec.notes[id]?.length)}
      execute={() =>
        change((s) => {
          const cur = s.sections[section];
          if (!cur) return s;
          const notes = { ...cur.notes };
          for (const id of ids) if (notes[id]) notes[id] = dynamics(notes[id]!, d, bar);
          return { ...s, sections: { ...s.sections, [section]: { ...cur, notes } } };
        })
      }
    >
      <Row
        label="Accent Type"
        value={ACCENTS.find(([v]) => v === accent)![1]}
        onTap={() => choose('Accent Type', ACCENTS, accent, setAccent)}
        {...stepper(
          ACCENTS.map(([v]) => v),
          accent,
          setAccent,
        )}
      />
      <Row label="Strength" value={pct(strength)} {...step(strength, setStrength, 0, 100, 5)} />
      <Row label="Expand/Compress" value={pct(expand)} {...step(expand, setExpand, 50, 200, 5)} />
      <Row label="Boost/Cut" value={pct(boost)} {...step(boost, setBoost, 50, 200, 5)} />
      <Row label="Apply To All Channels" value={all ? 'On' : 'Off'} onTap={() => setAll(!all)} onPrev={() => setAll(false)} onNext={() => setAll(true)} />
    </EditWin>
  );
}

function QuantizeWin({ style, track, onClose }: { style: Style; track: Track; onClose: () => void }) {
  const { section, sec, len } = useSection(style);
  const choose = useChooser();
  const [size, setSize] = useState('16');
  const [strength, setStrength] = useState(100);
  const notes = sec.notes[track.id] ?? [];
  const sizes = QUANTIZE_SIZES.map((q) => q.id);
  return (
    <EditWin
      title={`Quantize - ${CH_NAME(track)}`}
      params={{ size, strength, track: track.id }}
      onClose={onClose}
      disabled={!notes.length}
      execute={() => setNotes(section, track.id, (ns) => quantizeTo(ns, size, strength, len))}
    >
      <Row
        label="Size"
        value={QUANTIZE_SIZES.find((q) => q.id === size)!.label}
        onTap={() =>
          choose(
            'Size',
            QUANTIZE_SIZES.map((q) => [q.id, q.label] as const),
            size,
            setSize,
            2,
          )
        }
        {...stepper(sizes, size, setSize)}
      />
      <Row
        label="Strength"
        value={pct(strength)}
        onPrev={() => setStrength(Math.max(0, strength - 5))}
        onNext={() => setStrength(Math.min(100, strength + 5))}
      />
    </EditWin>
  );
}

function VelocityWin({ track, onClose }: { track: Track; onClose: () => void }) {
  const { ui, style } = useApp();
  const [boost, setBoost] = useState(100);
  const [offset, setOffset] = useState(0);
  const notes = style?.sections[ui.section]?.notes[track.id] ?? [];
  return (
    <EditWin
      title={`Velocity - ${CH_NAME(track)}`}
      params={{ boost, offset, track: track.id }}
      onClose={onClose}
      disabled={!notes.length || (boost === 100 && offset === 0)}
      execute={() => setNotes(ui.section, track.id, (ns) => velocityBoost(ns, boost, offset))}
    >
      <Row label="Boost/Cut" value={pct(boost)} onPrev={() => setBoost(Math.max(0, boost - 5))} onNext={() => setBoost(Math.min(200, boost + 5))} />
      <Row
        label="Offset"
        value={offset > 0 ? `+${offset}` : offset}
        onPrev={() => setOffset(Math.max(-127, offset - 1))}
        onNext={() => setOffset(Math.min(127, offset + 1))}
      />
    </EditWin>
  );
}

function barRow(label: string, v: number, set: (n: number) => void, max: number, screen: ScreenApi) {
  return (
    <Row
      label={label}
      value={String(v).padStart(3, '0')}
      onTap={() => screen.entry({ title: label, value: v, min: 1, max, onEnter: set })}
      onPrev={() => set(Math.max(1, v - 1))}
      onNext={() => set(Math.min(max, v + 1))}
    />
  );
}

function BarCopyWin({ style, track, onClose }: { style: Style; track: Track; onClose: () => void }) {
  const { section, sec, bar } = useSection(style);
  const screen = useScreen();
  const [top, setTop] = useState(1);
  const [last, setLast] = useState(1);
  const [dest, setDest] = useState(Math.min(2, sec.bars));
  const notes = sec.notes[track.id] ?? [];
  return (
    <EditWin
      title={`Bar Copy - ${CH_NAME(track)}`}
      params={{ top, last, dest, track: track.id }}
      onClose={onClose}
      disabled={!notes.length || dest === Math.min(top, last)}
      execute={() => setNotes(section, track.id, (ns) => copyBars(ns, { from: top, to: last }, dest, bar, sec.bars))}
    >
      {barRow('Source Top', top, setTop, sec.bars, screen)}
      {barRow('Source Last', last, setLast, sec.bars, screen)}
      {barRow('Destination', dest, setDest, sec.bars, screen)}
    </EditWin>
  );
}

function BarClearWin({ style, track, onClose }: { style: Style; track: Track; onClose: () => void }) {
  const { section, sec, bar } = useSection(style);
  const screen = useScreen();
  const [top, setTop] = useState(1);
  const [last, setLast] = useState(sec.bars);
  const notes = sec.notes[track.id] ?? [];
  return (
    <EditWin
      title={`Bar Clear - ${CH_NAME(track)}`}
      params={{ top, last, track: track.id }}
      onClose={onClose}
      disabled={!notes.length}
      execute={() => setNotes(section, track.id, (ns) => clearBars(ns, { from: top, to: last }, bar))}
    >
      {barRow('Top', top, setTop, sec.bars, screen)}
      {barRow('Last', Math.min(last, sec.bars), setLast, sec.bars, screen)}
    </EditWin>
  );
}

function RemoveWin({ style, track, onClose }: { style: Style; track: Track; onClose: () => void }) {
  const { section, sec } = useSection(style);
  const choose = useChooser();
  const notes = sec.notes[track.id] ?? [];
  const used = keysUsed(notes);
  const [kind, setKind] = useState<RemoveKind>('all');
  const [key, setKey] = useState<number | null>(used[0] ?? null);
  const [soft, setSoft] = useState(30);
  const [short, setShort] = useState(30);
  const k = key !== null && used.includes(key) ? key : (used[0] ?? 36);
  const value = kind === 'key' ? k : kind === 'soft' ? soft : kind === 'short' ? short : 0;
  const keyName = (p: number) => (isRhythm(track) ? `${yNote(p)} ${kitKeyName(track.voice, p)}` : yNote(p));
  const after = removeEvents(notes, kind, value).length;
  return (
    <EditWin
      title={`Remove Event - ${CH_NAME(track)}`}
      params={{ kind, key, soft, short, track: track.id }}
      onClose={onClose}
      disabled={after === notes.length}
      execute={() => setNotes(section, track.id, (ns) => removeEvents(ns, kind, value))}
    >
      <Row
        label="Event"
        value={REMOVE_KINDS.find(([v]) => v === kind)![1]}
        onTap={() => choose('Event', REMOVE_KINDS, kind, setKind)}
        {...stepper(
          REMOVE_KINDS.map(([v]) => v),
          kind,
          setKind,
        )}
      />
      {kind === 'key' && (
        <Row
          label="Key"
          value={used.length ? keyName(k) : 'None'}
          disabled={!used.length}
          onTap={() =>
            choose(
              'Key',
              used.map((p) => [p, keyName(p)] as const),
              k,
              setKey,
              2,
            )
          }
          {...stepper(used, k, setKey)}
        />
      )}
      {kind === 'soft' && (
        <Row label="Velocity Under" value={soft} onPrev={() => setSoft(Math.max(2, soft - 1))} onNext={() => setSoft(Math.min(127, soft + 1))} />
      )}
      {kind === 'short' && (
        <Row label="Length Under (ticks)" value={short} onPrev={() => setShort(Math.max(5, short - 5))} onNext={() => setShort(Math.min(480, short + 5))} />
      )}
      <p className="sc__note">
        {notes.length - after} of {notes.length} notes will be removed. Lumora records notes only, so there are no other events to remove.
      </p>
    </EditWin>
  );
}

const ROOTS = NOTE_NAMES.map((n, i) => [i, n] as const);

function PlayRootWin({ style, track, onClose }: { style: Style; track: Track; onClose: () => void }) {
  const choose = useChooser();
  const [, force] = useState(0);
  useEffect(() => transport.subscribe(() => force((n) => n + 1)), []);
  const play = track.follow === 'fixed';
  // Play Root/Chord (rhythm channels): the chord the style plays over, to hear it. Source: what the style is written over.
  const chord: Chord = play ? transport.chord : style.source;
  const set = (c: Chord) => {
    if (play) transport.setChord(c);
    else change((s) => ({ ...s, source: { root: c.root, type: c.type } }));
  };
  const types = CHORD_TYPES.map((t) => [t, Y_CHORD[t]] as const);
  const word = play ? 'Play' : 'Source';
  return (
    <WinFrame title={`${word} Root/Chord - ${CH_NAME(track)}`} onClose={onClose}>
      <div className="sc__wbody">
        <Row
          label={`${word} Root`}
          value={NOTE_NAMES[chord.root]}
          onTap={() => choose(`${word} Root`, ROOTS, chord.root, (r) => set({ ...chord, root: r, bass: undefined }), 6)}
          {...stepper(
            ROOTS.map(([r]) => r),
            chord.root,
            (r) => set({ ...chord, root: r, bass: undefined }),
          )}
        />
        <Row
          label={`${word} Chord`}
          value={Y_CHORD[chord.type]}
          onTap={() => choose(`${word} Chord`, types, chord.type, (t) => set({ ...chord, type: t }), 5)}
          {...stepper(CHORD_TYPES, chord.type, (t) => set({ ...chord, type: t }))}
        />
        <p className="sc__note">
          {play
            ? 'Rhythm channels don’t follow chords: choose a chord here to hear how the other channels play over it.'
            : 'The chord every channel is written over (the whole style). Set it before recording; the keyboard’s default is CM7.'}
        </p>
      </div>
    </WinFrame>
  );
}

const NTR_NAMES: readonly [NtrName, string][] = [
  ['Root Trans', 'Root Trans'],
  ['Root Fixed', 'Root Fixed'],
];

function NtrWin({ track, onClose }: { track: Track; onClose: () => void }) {
  const choose = useChooser();
  const r = ntrNttOf(track.follow);
  const set = (ntr: NtrName, ntt: NttName, bass: boolean) => {
    const table = NTT_FOR[ntr].includes(ntt) ? ntt : (NTT_FOR[ntr][ntr === 'Root Fixed' && !isRhythm(track) ? 1 : 0] ?? 'Bypass');
    setTrack(track.id, { follow: followOf({ ntr, ntt: table, bass: ntr === 'Root Trans' && bass }) });
  };
  const ntts = NTT_FOR[r.ntr];
  return (
    <WinFrame title={`NTR/NTT - ${CH_NAME(track)}`} onClose={onClose}>
      <div className="sc__wbody">
        <Row
          label="NTR"
          value={r.ntr}
          onTap={() => choose('NTR', NTR_NAMES, r.ntr, (v) => set(v, r.ntt, track.part === 'bass'))}
          {...stepper(
            NTR_NAMES.map(([v]) => v),
            r.ntr,
            (v) => set(v, r.ntt, track.part === 'bass'),
          )}
        />
        <Row
          label="NTT Type"
          value={r.ntt}
          disabled={ntts.length < 2}
          onTap={() =>
            choose(
              'NTT Type',
              ntts.map((n) => [n, n] as const),
              r.ntt,
              (v) => set(r.ntr, v, r.bass),
            )
          }
          {...stepper(ntts, r.ntt, (v) => set(r.ntr, v, r.bass))}
        />
        <Row
          label="NTT Bass"
          value={r.bass ? 'On' : 'Off'}
          disabled={r.ntr !== 'Root Trans'}
          onTap={() => set(r.ntr, r.ntt, !r.bass)}
          onPrev={() => set(r.ntr, r.ntt, false)}
          onNext={() => set(r.ntr, r.ntt, true)}
        />
        <p className="sc__note">{NTR_HELP[track.follow]}</p>
      </div>
    </WinFrame>
  );
}

const NTR_HELP: Record<Track['follow'], string> = {
  fixed: 'Root Fixed + Bypass: the notes never move (rhythm channels).',
  bass: 'Root Trans + Melody, NTT Bass On: the line moves with the root and plays the bass note of slash chords (Dm7/G plays G).',
  chord: 'Root Fixed + Chord: each note moves to the nearest note of the chord played (chords, pads).',
  melody: 'Root Trans + Melody: the line moves with the root, its notes bent to fit the chord (phrases).',
};

function HighKeyWin({ track, onClose }: { track: Track; onClose: () => void }) {
  const choose = useChooser();
  const fixed = track.follow === 'fixed';
  const trans = track.follow === 'bass' || track.follow === 'melody';
  const hk = track.highKey ?? DEFAULT_HIGH_KEY;
  const low = track.noteLow ?? (track.follow === 'bass' ? BASS_LOW : 0);
  const high = track.noteHigh ?? (track.follow === 'bass' ? BASS_HIGH : 127);
  const notes = Array.from({ length: 128 }, (_, p) => p);
  const noteOpts = notes.map((p) => [p, yNote(p)] as const);
  return (
    <WinFrame title={`High Key/Note Limit - ${CH_NAME(track)}`} onClose={onClose}>
      <div className="sc__wbody">
        <Row
          label="High Key"
          value={NOTE_NAMES[hk]}
          disabled={!trans}
          note={trans ? undefined : 'Only with NTR Root Trans'}
          onTap={() => choose('High Key', ROOTS, hk, (v) => setTrack(track.id, { highKey: v }), 6)}
          {...stepper(
            ROOTS.map(([r]) => r),
            hk,
            (v) => setTrack(track.id, { highKey: v }),
          )}
        />
        <Row
          label="Note Limit Low"
          value={yNote(low)}
          disabled={fixed}
          onTap={() => choose('Note Limit Low', noteOpts.slice(0, high + 1), low, (v) => setTrack(track.id, { noteLow: v, noteHigh: high }), 12)}
          onPrev={() => setTrack(track.id, { noteLow: Math.max(0, low - 1), noteHigh: high }, 'notelimit')}
          onNext={() => setTrack(track.id, { noteLow: Math.min(high, low + 1), noteHigh: high }, 'notelimit')}
        />
        <Row
          label="Note Limit High"
          value={yNote(high)}
          disabled={fixed}
          onTap={() => choose('Note Limit High', noteOpts.slice(low), high, (v) => setTrack(track.id, { noteHigh: v, noteLow: low }), 12)}
          onPrev={() => setTrack(track.id, { noteHigh: Math.max(low, high - 1), noteLow: low }, 'notelimit')}
          onNext={() => setTrack(track.id, { noteHigh: Math.min(127, high + 1), noteLow: low }, 'notelimit')}
        />
        <p className="sc__note">
          {fixed
            ? 'Rhythm channels play their notes as recorded.'
            : `Roots above ${NOTE_NAMES[hk]} play an octave lower${trans ? '' : ' (Root Trans channels only)'}; notes outside ${yNote(low)}–${yNote(high)} move by octaves into the range.`}
        </p>
      </div>
    </WinFrame>
  );
}

const RTR_NAMES: readonly [NonNullable<Track['rtr']>, string][] = [
  ['stop', 'Stop'],
  ['retrigger', 'Retrigger'],
  ['retriggerToRoot', 'Retrigger To Root'],
];
const RTR_HELP: Record<NonNullable<Track['rtr']>, string> = {
  stop: 'Held notes stop sounding when the chord changes.',
  retrigger: 'Held notes start again at the new chord’s pitch.',
  retriggerToRoot: 'Held notes start again on the new chord’s root, in the same octave.',
};

function RtrWin({ track, onClose }: { track: Track; onClose: () => void }) {
  const choose = useChooser();
  const rtr = track.rtr ?? 'retrigger';
  const fixed = track.follow === 'fixed';
  const set = (v: NonNullable<Track['rtr']>) => setTrack(track.id, { rtr: v });
  return (
    <WinFrame title={`RTR - ${CH_NAME(track)}`} onClose={onClose}>
      <div className="sc__wbody">
        <Row
          label="RTR"
          value={RTR_NAMES.find(([v]) => v === rtr)![1]}
          disabled={fixed}
          onTap={() => choose('RTR', RTR_NAMES, rtr, set)}
          {...stepper(
            RTR_NAMES.map(([v]) => v),
            rtr,
            set,
          )}
        />
        <p className="sc__note">{fixed ? 'Rhythm channels don’t change with the chord.' : RTR_HELP[rtr]}</p>
      </div>
    </WinFrame>
  );
}

// ---------------------------------------------------------------------------
// Drum Setup and Clear Drum Inst
// ---------------------------------------------------------------------------

/** The last key pressed on the keys (on screen or a USB keyboard) while `on`. */
function useKeyPressed(on: boolean, f: (p: number) => void) {
  const held = useRef(new Set<number>());
  const cb = useRef(f);
  cb.current = f;
  useEffect(() => {
    if (!on) return;
    held.current = new Set(down);
    return onKeys(() => {
      for (const p of down) if (!held.current.has(p)) cb.current(p);
      held.current = new Set(down);
    });
  }, [on]);
}

function DrumSetup({ style, track, onClose }: { style: Style; track: Track; onClose: () => void }) {
  const { ui } = useApp();
  const screen = useScreen();
  const narrow = useSmall();
  const kit = useSoundName(track.voice);
  const notes = style.sections[ui.section]?.notes[track.id] ?? [];
  const used = keysUsed(notes);
  const [note, setNote] = useState(used[0] ?? 36);
  const [page, setPage] = useState<DrumPage>('instrument');
  useKeyPressed(true, setNote);
  const hear = (p = note) => void auditionDrum(getState().style?.tracks.find((t) => t.id === track.id) ?? track, p);
  const audition = (p: number) => {
    setNote(p);
    hear(p);
  };
  // The key's sound: a key of any kit (Kit, Category and Instrument, as on the keyboard).
  const sound = soundAt(track, note);
  const own = !!track.keySounds?.[note];
  const keyKit = migrateVoice(sound.voice);
  const groups = kitGroups(useKitKeys(keyKit), keyKit);
  // The Note list: every key the part's kit has a sound on (and any key with notes), by Yamaha's names.
  const ownKeys = useKitKeys(migrateVoice(track.voice));
  const noteKeys = [...new Set([...(ownKeys ?? DRUM_KEYS.map((k) => k.pitch)), ...used])].sort((a, b) => a - b);
  const category = drumCategory(sound.pitch);
  const setSound = (voice: string, pitch: number) => {
    setKeySound(track.id, note, { voice, pitch });
    void auditionKey(track, voice, pitch);
  };
  const edited = editedKeys(track);
  const chips = [...new Set([...used, ...edited])].sort((a, b) => a - b);
  // Heard after a value is changed by hand (the track as it is now, with the change).
  const done = () => setTimeout(() => hear(), 0);
  return (
    <WinFrame title={`Drum Setup - ${CH_NAME(track)}`} onClose={onClose} wide>
      <div className="sc__drum ds">
        <div className="sc__drumtop">
          <button
            className="sc__field sc__field--note"
            onClick={() =>
              screen.list({
                title: 'Note',
                options: noteKeys.map((p) => ({
                  value: p,
                  label: `${yNote(p)} ${kitKeyName(track.voice, p)}${edited.includes(p) ? ' *' : ''}`,
                  dim: !used.includes(p),
                })),
                value: note,
                cols: 3,
                onPick: audition,
              })
            }
          >
            <span>Note</span>
            <b>{yNote(note)}</b>
          </button>
          <button className="sc__btn ds__audition" onClick={() => hear()}>
            Audition
          </button>
          <MiniKeys note={note} used={used} onPick={audition} />
        </div>
        <div className="ds__bar">
          <div className="ds__tabs" role="tablist" aria-label="Drum Setup pages">
            {DRUM_PAGES.map(([id, label]) => (
              <button key={id} className="ds__tab" role="tab" aria-selected={page === id} onClick={() => setPage(id)}>
                {label}
              </button>
            ))}
          </div>
          <DrumKeyTools
            track={track}
            note={note}
            noteName={`${yNote(note)} ${kitKeyName(track.voice, note)}`}
            confirm={(text, yes, onYes) => screen.ask({ text, yes, no: 'Cancel', onYes })}
            toast={toast}
          />
        </div>
        <div className="ds__page" role="tabpanel" aria-label={DRUM_PAGES.find(([id]) => id === page)?.[1]}>
          {page === 'instrument' ? (
            <div className="ds__inst">
              <div>
                <div className="sc__drumfields">
                  <label>
                    <span>Kit</span>
                    <button
                      className="sc__field"
                      onClick={() =>
                        screen.list({
                          title: 'Kit',
                          options: KITS.map((k) => ({ value: k.id, label: k.name })),
                          value: keyKit,
                          cols: 2,
                          onPick: (v) => setSound(v, sound.pitch),
                        })
                      }
                    >
                      {soundName(keyKit)}
                    </button>
                  </label>
                  <label>
                    <span>Category</span>
                    <button
                      className="sc__field"
                      onClick={() =>
                        screen.list({
                          title: 'Category',
                          options: groups.map(([c]) => ({ value: c, label: c })),
                          value: category,
                          cols: 2,
                          onPick: (c) => {
                            const first = groups.find(([g]) => g === c)?.[1][0];
                            if (first !== undefined) setSound(keyKit, first);
                          },
                        })
                      }
                    >
                      {category}
                    </button>
                  </label>
                  <label>
                    <span>Instrument</span>
                    <button
                      className="sc__field"
                      onClick={() =>
                        screen.list({
                          title: `Instrument - ${category}`,
                          options: (groups.find(([g]) => g === category)?.[1] ?? []).map((p) => ({ value: p, label: drumKeyName(p) })),
                          value: sound.pitch,
                          cols: 2,
                          onPick: (p) => setSound(keyKit, p),
                        })
                      }
                    >
                      {drumKeyName(sound.pitch)}
                    </button>
                  </label>
                </div>
                <div className="sc__drumkit">
                  <span className="sc__sub">
                    Channel kit: {kit}
                    {own ? ". On the keyboard this key plays the kit's own sound." : ''}
                  </span>
                  {own && (
                    <button className="sc__btn" onClick={() => setKeySound(track.id, note, null)}>
                      Kit Sound
                    </button>
                  )}
                  <button className="sc__btn" onClick={() => screen.pickSound(track)}>
                    Channel Kit
                  </button>
                </div>
              </div>
              <DrumDials track={track} note={note} page="instrument" onDone={done} narrow={narrow} />
            </div>
          ) : (
            <DrumDials track={track} note={note} page={page} onDone={done} narrow={narrow} />
          )}
        </div>
        <div className="ds__keys">
          <span className="sc__sub">Instruments in {sectionName(ui.section)} (* edited)</span>
          <div className="sc__chips">
            {chips.map((p) => (
              <button key={p} className="sc__chip" aria-pressed={p === note} data-edited={edited.includes(p) || undefined} onClick={() => audition(p)}>
                {kitKeyName(track.voice, p)}
              </button>
            ))}
            {!chips.length && <span className="sc__sub">No notes recorded yet.</span>}
          </div>
          <p className="ds__fine">{DRUM_FINE_PRINT}</p>
        </div>
      </div>
    </WinFrame>
  );
}

/** The display keyboard of Drum Setup: 88 keys, the chosen one marked, the channel's range underlined. */
function MiniKeys({ note, used, onPick }: { note: number; used: number[]; onPick: (p: number) => void }) {
  const lo = 21;
  const hi = 108;
  const whites: number[] = [];
  for (let p = lo; p <= hi; p++) if (!isBlack(p)) whites.push(p);
  const wx = new Map(whites.map((p, i) => [p, i * 10]));
  const x = (p: number) => (isBlack(p) ? (wx.get(p - 1) ?? 0) + 7 : (wx.get(p) ?? 0));
  const W = whites.length * 10;
  const min = used.length ? Math.min(...used) : null;
  const max = used.length ? Math.max(...used) : null;
  return (
    <svg className="sc__mini" viewBox={`0 0 ${W} 60`} preserveAspectRatio="none" role="group" aria-label="Choose the drum key">
      <polygon
        points={`${x(note) + (isBlack(note) ? 3 : 5) - 4},0 ${x(note) + (isBlack(note) ? 3 : 5) + 4},0 ${x(note) + (isBlack(note) ? 3 : 5)},5`}
        fill="#cfcfcf"
      />
      {whites.map((p) => (
        <rect key={p} x={x(p)} y={7} width={9.4} height={40} fill={p === note ? '#6cc634' : '#f5f7f1'} onPointerDown={() => onPick(p)} />
      ))}
      {Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
        .filter(isBlack)
        .map((p) => (
          <rect key={p} x={x(p)} y={7} width={6} height={25} fill={p === note ? '#6cc634' : '#161416'} onPointerDown={() => onPick(p)} />
        ))}
      {min !== null && max !== null && <rect x={x(min)} y={53} width={Math.max(6, x(max) - x(min) + 9)} height={4} fill="#6cc634" />}
    </svg>
  );
}

/** A vertical fader 0–127 (drag, or the arrow keys). */
function Fader({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const track = useRef<HTMLDivElement>(null);
  const from = (e: React.PointerEvent) => {
    const r = track.current!.getBoundingClientRect();
    onChange(Math.round(127 * Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height))));
  };
  return (
    <div className="sc__fader">
      <span className="sc__fval">{value}</span>
      <div
        ref={track}
        className="sc__ftrack"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={127}
        aria-valuenow={value}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          from(e);
        }}
        onPointerMove={(e) => e.buttons && from(e)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') onChange(Math.min(127, value + 1));
          if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') onChange(Math.max(0, value - 1));
        }}
      >
        <span className="sc__ffill" style={{ height: `${(value / 127) * 100}%` }} />
        <span className="sc__fknob" style={{ bottom: `calc(${(value / 127) * 100}% - 14px)` }} />
      </div>
      <span className="sc__flabel">{label}</span>
    </div>
  );
}

function ClearDrum({ style, track, onClose }: { style: Style; track: Track; onClose: () => void }) {
  const { ui } = useApp();
  const notes = style.sections[ui.section]?.notes[track.id] ?? [];
  const used = keysUsed(notes);
  const clear = (p: number) => {
    const sec = getState().style?.sections[ui.section];
    if (!sec?.notes[track.id]?.some((n) => n.pitch === p)) return;
    setNotes(ui.section, track.id, (ns) => removeKey(ns, p));
    toast(`${kitKeyName(track.voice, p)} deleted from ${CH_NAME(track)}`);
  };
  useKeyPressed(true, clear);
  return (
    <WinFrame title={`Clear Drum Inst - ${CH_NAME(track)}`} onClose={onClose}>
      <div className="sc__wbody">
        <p className="sc__msgtext">Press the key of the drum instrument you want to delete.</p>
        <div className="sc__chips">
          {used.map((p) => (
            <button key={p} className="sc__chip" onClick={() => clear(p)}>
              {yNote(p)} {kitKeyName(track.voice, p)}
            </button>
          ))}
          {!used.length && <span className="sc__sub">{CH_NAME(track)} has no notes in this section.</span>}
        </div>
      </div>
      <div className="sc__foot">
        <button className="sc__btn sc__btn--go" onClick={onClose}>
          Exit
        </button>
      </div>
    </WinFrame>
  );
}

// ---------------------------------------------------------------------------
// Icons (drawn here; no instrument maker's artwork)
// ---------------------------------------------------------------------------

function Tri({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d={dir === 'left' ? 'M10 1 L2 6 L10 11 Z' : 'M2 1 L10 6 L2 11 Z'} fill="currentColor" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <path d="M3 3 L19 19 M19 3 L3 19" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function CreatorIcon() {
  return (
    <svg width="30" height="22" viewBox="0 0 30 22" aria-hidden="true">
      <ellipse cx="9" cy="7" rx="8" ry="3.2" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M1 7 V15 C1 17 5 19 9 19 C13 19 17 17 17 15 V7" fill="currentColor" />
      <path d="M19 18 L27 6 L29.5 8 L21.5 20 L18.5 21 Z" fill="currentColor" />
    </svg>
  );
}

function SaveIcon() {
  return (
    <svg width="24" height="22" viewBox="0 0 24 22" aria-hidden="true">
      <path d="M12 1 V11 M7.5 7 L12 11.5 L16.5 7" stroke="currentColor" strokeWidth="2.4" fill="none" />
      <path d="M3 13 H21 L22.5 21 H1.5 Z" fill="currentColor" />
      <circle cx="18" cy="17" r="1.2" fill="#0e0f0e" />
    </svg>
  );
}

function StepEditIcon() {
  return (
    <svg width="34" height="22" viewBox="0 0 34 22" aria-hidden="true">
      <rect x="1" y="1" width="32" height="20" fill="currentColor" />
      {[5, 9, 13, 17].map((y) => (
        <rect key={y} x="5" y={y - 1} width="24" height="2" fill="#0e0f0e" />
      ))}
    </svg>
  );
}

function MetronomeIcon() {
  return (
    <svg width="22" height="24" viewBox="0 0 22 24" aria-hidden="true">
      <path d="M7 2 H15 L20 22 H2 Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M11 17 L17 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M5 17 H17" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

type IconKind = 'drums' | 'perc' | 'piano' | 'synth' | 'organ' | 'guitar' | 'bass' | 'strings' | 'brass' | 'reed' | 'voice' | 'fx';
const ICON_OF: Record<SoundCategory, IconKind> = {
  'Drum kits': 'drums',
  Piano: 'piano',
  Keys: 'piano',
  Organ: 'organ',
  'Accordion & harmonica': 'reed',
  Guitar: 'guitar',
  Bass: 'bass',
  Strings: 'strings',
  Vocal: 'voice',
  Brass: 'brass',
  'Synth brass': 'synth',
  Woodwind: 'reed',
  'Synth lead': 'synth',
  Pad: 'synth',
  Bells: 'piano',
  World: 'perc',
  Percussion: 'perc',
  FX: 'fx',
};

/** The picture of a channel's sound, by its kind (as the keyboard shows one for each voice). */
function InstrumentIcon({ voice }: { voice: string }) {
  const kind = useMemo<IconKind>(() => {
    const s = SOUNDS.find((x) => x.id === migrateVoice(voice));
    return s ? ICON_OF[s.category] : 'piano';
  }, [voice]);
  const ink = '#f5f7f1';
  const dark = '#232325';
  const art: Record<IconKind, ReactNode> = {
    drums: (
      <>
        <ellipse cx="20" cy="25" rx="8" ry="7" fill={ink} />
        <ellipse cx="20" cy="25" rx="4" ry="3.5" fill={dark} />
        <rect x="6" y="15" width="7" height="5" rx="1" fill={ink} />
        <rect x="27" y="15" width="7" height="5" rx="1" fill={ink} />
        <path d="M4 9 H13 M27 8 H37" stroke={ink} strokeWidth="2" />
        <path d="M8.5 9 V33 M32 8 V33 M13 33 L20 31 L27 33" stroke={ink} strokeWidth="1.4" fill="none" />
      </>
    ),
    perc: (
      <>
        <path d="M11 9 H19 L17.5 33 H12.5 Z" fill={ink} />
        <path d="M22 13 H30 L28.5 33 H23.5 Z" fill={ink} />
        <ellipse cx="15" cy="9" rx="4" ry="1.6" fill="#c9c9c9" />
        <ellipse cx="26" cy="13" rx="4" ry="1.6" fill="#c9c9c9" />
      </>
    ),
    piano: (
      <>
        <rect x="4" y="12" width="32" height="18" fill={ink} />
        {[8, 12, 20, 24, 28].map((x) => (
          <rect key={x} x={x} y="12" width="2.4" height="10" fill={dark} />
        ))}
        {[8, 12, 16, 20, 24, 28, 32].map((x) => (
          <rect key={x} x={x - 0.3} y="22" width="0.6" height="8" fill="#9a9a9a" />
        ))}
        <rect x="4" y="9" width="32" height="3" fill="#b77a45" />
      </>
    ),
    synth: (
      <>
        <rect x="3" y="9" width="34" height="22" rx="1" fill="#b77a45" />
        <rect x="5" y="11" width="30" height="8" fill="#38383b" />
        {[9, 15, 21, 27, 31].map((x) => (
          <circle key={x} cx={x} cy="15" r="1.6" fill={ink} />
        ))}
        <rect x="5" y="20" width="30" height="10" fill={ink} />
        {[8, 12, 19, 23, 27].map((x) => (
          <rect key={x} x={x} y="20" width="2" height="6" fill={dark} />
        ))}
      </>
    ),
    organ: (
      <>
        <rect x="5" y="8" width="30" height="6" fill="#b77a45" />
        <rect x="5" y="15" width="30" height="5" fill={ink} />
        <rect x="5" y="22" width="30" height="5" fill={ink} />
        {[9, 13, 21, 25, 29].map((x) => (
          <rect key={x} x={x} y="15" width="2" height="3" fill={dark} />
        ))}
        {[9, 13, 21, 25, 29].map((x) => (
          <rect key={`b${x}`} x={x} y="22" width="2" height="3" fill={dark} />
        ))}
        <path d="M8 27 V33 M32 27 V33" stroke={ink} strokeWidth="2" />
      </>
    ),
    guitar: (
      <>
        <path d="M24 6 L30 4 L32 7 L26 11 Z" fill={ink} />
        <path d="M27 9 L17 21" stroke={ink} strokeWidth="2.6" />
        <path d="M14 18 C9 15 4 19 6 24 C3 28 7 35 13 32 C18 34 22 29 19 25 C22 21 18 17 14 18 Z" fill="#c4783c" />
        <circle cx="13" cy="25" r="2.4" fill={dark} />
      </>
    ),
    bass: (
      <>
        <path d="M26 3 L32 2 L33 5 L28 8 Z" fill={ink} />
        <path d="M29 6 L16 22" stroke={ink} strokeWidth="2.6" />
        <path d="M13 19 C8 16 3 21 6 26 C3 30 8 36 13 33 C18 35 22 30 19 26 C22 22 17 18 13 19 Z" fill="#4f6fb3" />
        <rect x="9" y="25" width="7" height="2" fill={dark} transform="rotate(-50 12 26)" />
      </>
    ),
    strings: (
      <>
        <path d="M20 4 V9" stroke={ink} strokeWidth="2.4" />
        <path d="M20 9 C14 9 13 14 15 17 C11 19 11 26 14 29 C16 33 24 33 26 29 C29 26 29 19 25 17 C27 14 26 9 20 9 Z" fill="#b5652c" />
        <path d="M20 10 V30" stroke={ink} strokeWidth="1" />
        <path d="M6 33 L34 12" stroke="#d9c7a3" strokeWidth="1.4" />
      </>
    ),
    brass: (
      <>
        <path d="M5 18 H24 L33 11 V29 L24 22 H5 Z" fill="#d6b04a" />
        <rect x="12" y="13" width="2" height="5" fill="#d6b04a" />
        <rect x="16" y="13" width="2" height="5" fill="#d6b04a" />
        <rect x="20" y="13" width="2" height="5" fill="#d6b04a" />
      </>
    ),
    reed: (
      <>
        <path d="M13 5 L17 5 L18 30 C18 33 27 34 28 28 L29 24" stroke="#d6b04a" strokeWidth="3.2" fill="none" strokeLinecap="round" />
        {[11, 15, 19, 23].map((y) => (
          <circle key={y} cx="17.4" cy={y} r="1.3" fill={ink} />
        ))}
      </>
    ),
    voice: (
      <>
        <rect x="15" y="5" width="10" height="16" rx="5" fill={ink} />
        <path d="M11 17 C11 25 29 25 29 17 M20 25 V32 M14 33 H26" stroke={ink} strokeWidth="2" fill="none" />
      </>
    ),
    fx: <path d="M3 21 L8 21 L11 12 L15 30 L19 8 L23 28 L27 15 L30 21 L37 21" stroke={ink} strokeWidth="2.2" fill="none" strokeLinejoin="round" />,
  };
  return (
    <svg className="sc__instsvg" viewBox="0 0 40 40" aria-hidden="true">
      <rect x="0.5" y="0.5" width="39" height="39" rx="2" fill="#3a3b3e" stroke="#6a6d70" />
      {art[kind]}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// The keys
// ---------------------------------------------------------------------------

/** Key width (CSS pixels, at least) for each key size on the keyboard's keys. */
const BED_KEY_WIDTH: Record<KeySize, number> = { small: 22, medium: 44, large: 60 };

/**
 * The keys: as many as fit at the key size (61 on a computer, C1–C6 as Yamaha
 * names them), the chord area marked, with octave buttons when they don't
 * all fit (a phone shows one or two octaves, big enough to play).
 */
function Keys({ onHide }: { onHide?: () => void }) {
  const { ui } = useApp();
  const touch = useTouch();
  const phone = useSmall();
  const keyWidth = useKeyWidth(BED_KEY_WIDTH);
  const box = useRef<HTMLDivElement>(null);
  const { w } = useCanvasSize(box);
  const [, force] = useState(0);
  useEffect(() => onKeys(() => force((n) => n + 1)), []);
  const whites = whitesThatFit(w, keyWidth, 5, 36);
  const all = whites >= 36;
  const [low, setLow] = useState(48);
  // The lowest white key: C1 when all 61 fit, else where the octave buttons put it (kept within C0–C8).
  const start = all ? 36 : Math.max(24, Math.min(shiftWhites(108, -(whites - 1)), low));
  const keys = useMemo(() => keysFrom(start, whites), [start, whites]);
  const top = keys[keys.length - 1] ?? start;
  const left = (p: number) => ui.arranger && ui.rec === 'off' && p < ui.split;
  return (
    <div className="kb__keys" data-head={touch || !all}>
      {(touch || !all) && (
        <div className="kb__keyhead">
          <OctaveShift
            range={`${yNote(start)}–${yNote(top)}`}
            onLower={() => setLow(Math.max(24, start - 12))}
            onHigher={() => setLow(start + 12)}
            canLower={!all && start > 24}
            canHigher={!all && top < 108}
          />
          <span className="kb__keyright">
            <KeySizeChoice compact={phone} />
            {onHide && (
              <button className="btn kb__hidekeys" onClick={onHide}>
                Hide
              </button>
            )}
          </span>
        </div>
      )}
      <KeyBed
        boxRef={box}
        className="kb__bed"
        keys={keys}
        name={yNote}
        isDown={(p) => down.has(p)}
        isLeft={left}
        mark={ui.arranger ? ui.split : null}
        onDown={noteDown}
        onUp={noteUp}
      />
    </div>
  );
}
