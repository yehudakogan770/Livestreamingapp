// The bar along the top: back to the library, the style's name and tempo,
// play / record, the chord being played, undo, and saving out. On a phone it
// is two rows, with tempo, beat and the keyboard under "More".

import { MidiOutSettings } from './MidiOutSettings';
import { openDialog, type AppDialog } from './dialogs';
import { useRequest } from '../app/requests';
import { formatKeys } from '../app/commands';
import { isDesktop, updateChecker } from '../app/platform';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { barTicks, KEYBOARDS, type KeyboardId } from '../model';
import { change, closeStyle, redo, setUi, undo, useApp, getState, toast, type View } from '../store/state';
import { padRepeat } from '../play/noteRepeat';
import { transport } from '../play/transport';
import { onKeys } from '../play/input';
import { followState, followVersion, onFollow } from '../play/follow';
import { midiOut } from '../play/midiOut';
import { exactName } from '../theory/chordSpec';
import { ExportMenu } from './ExportMenu';
import * as I from './icons';
import { usePhone } from './layout';
import { RecordOptions } from './RecordOptions';
import { Dialog } from './Dialog';
import { clampTempo, tap, typedTempo } from './tempo';
import { CaptureButton } from './Capture';
import { CaptureAudioButton } from './CaptureAudio';

export function usePosition() {
  const [, force] = useState(0);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      force((n) => (n + 1) % 1e6);
      raf = requestAnimationFrame(loop);
    };
    const unsub = transport.subscribe(() => {
      cancelAnimationFrame(raf);
      if (transport.isPlaying()) raf = requestAnimationFrame(loop);
      else force((n) => n + 1);
    });
    if (transport.isPlaying()) raf = requestAnimationFrame(loop);
    return () => {
      unsub();
      cancelAnimationFrame(raf);
    };
  }, []);
  return transport.position();
}

let chordVersion = 0;
const chordSub = (l: () => void) => {
  const a = onKeys(() => {
    chordVersion++;
    l();
  });
  const b = transport.subscribe(() => {
    chordVersion++;
    l();
  });
  return () => {
    a();
    b();
  };
};
export function useChordName(): string {
  useSyncExternalStore(chordSub, () => chordVersion);
  return exactName(transport.chord);
}

/** Start recording into the chosen part (count-in first, when on). */
export async function startRecording() {
  const { style, ui } = getState();
  if (!style || !ui.track) return;
  transport.recTrack = ui.track;
  transport.metronome = ui.metronome;
  transport.loopOne = true;
  setUi({ rec: 'on' });
  if (!ui.overdub) {
    // Replace: the part starts empty for this section.
    change((s) => {
      const sec = s.sections[ui.section];
      if (!sec) return s;
      return { ...s, sections: { ...s.sections, [ui.section]: { ...sec, notes: { ...sec.notes, [ui.track!]: [] } } } };
    });
  }
  await transport.play(ui.section, ui.countIn ? 1 : 0);
}

export function stopAll() {
  transport.stop();
  transport.recTrack = null;
  if (getState().ui.rec !== 'off') setUi({ rec: 'off' });
}

/** Make / Keyboard / Song / Play live (short names on a phone). */
function Views({ short = false }: { short?: boolean }) {
  const { ui } = useApp();
  const go = (view: View) => {
    stopAll();
    transport.loopOne = view === 'create' || view === 'keyboard';
    setUi({ view });
  };
  const views: [View, string, string, string][] = [
    ['create', 'Make', 'Make', 'Parts, editor and instruments'],
    ['keyboard', 'Keyboard', 'Keys', 'The Style Creator, laid out like the keyboard'],
    ['song', 'Song', 'Song', 'The whole beat, start to finish'],
    ['live', 'Play live', 'Live', 'Play it as on stage'],
  ];
  return (
    <div className="bar__group bar__views" role="tablist" aria-label="Screen">
      {views.map(([id, label, shortName, title]) => (
        <button key={id} className="tab" role="tab" aria-selected={ui.view === id} title={title} onClick={() => go(id)}>
          {short ? shortName : label}
        </button>
      ))}
    </div>
  );
}

/** Play / stop, record and where it is. */
/** `captures`: the Capture buttons (left out when the bar is short of room: they are also on Play live and in the search). */
function PlayButtons({ showPos = true, captures = true }: { showPos?: boolean; captures?: boolean }) {
  const { style, ui } = useApp();
  const pos = usePosition();
  if (!style) return null;
  const playing = pos.state !== 'stopped';
  const bar = barTicks(style);
  const beatT = bar / style.beatsPerBar;
  const tick = ui.view === 'song' && pos.songTick !== undefined ? pos.songTick : pos.tick;
  const where = pos.state === 'counting' ? `−${pos.countBar}` : `${Math.floor(tick / bar) + 1}.${Math.floor((tick % bar) / beatT) + 1}`;
  return (
    <div className="bar__group">
      <button
        className="btn btn--icon"
        aria-label={playing ? 'Stop' : pos.loading ? 'Loading sounds' : 'Play'}
        title={playing ? 'Stop (Space)' : 'Play (Space)'}
        aria-pressed={playing}
        onClick={() => {
          if (playing) stopAll();
          else if (ui.view === 'song') void transport.playSong(0);
          else {
            transport.loopOne = ui.view !== 'live';
            void transport.play(ui.section);
          }
        }}
      >
        {pos.loading && !playing ? <span className="bar__loading" aria-hidden="true" /> : playing ? <I.Stop /> : <I.Play />}
      </button>
      {(ui.view === 'create' || ui.view === 'keyboard') && (
        <button
          className="btn btn--icon btn--rec"
          aria-label="Record into the chosen part"
          title="Record into the chosen part (loops the section)"
          aria-pressed={ui.rec !== 'off'}
          disabled={!ui.track || !style.sections[ui.section]}
          onClick={() => (ui.rec !== 'off' ? stopAll() : void startRecording())}
        >
          <I.Rec />
        </button>
      )}
      {captures && (ui.view === 'create' || ui.view === 'keyboard') && <CaptureButton />}
      {captures && (ui.view === 'create' || ui.view === 'keyboard') && <CaptureAudioButton />}
      {showPos && (
        <span className="pos hide-phone" aria-label="Bar and beat">
          {playing ? where : '1.1'}
        </span>
      )}
    </div>
  );
}

const followSub = (l: () => void) => {
  const a = onFollow(l);
  const b = midiOut.subscribe(l);
  return () => {
    a();
    b();
  };
};
const followSnap = () => `${followVersion()} ${midiOut.state().settings.followClock}`;

/** Following the keyboard's MIDI clock (the tempo is the keyboard's), and whether its clock is arriving. */
export function useFollow(): { on: boolean; receiving: boolean } {
  useSyncExternalStore(followSub, followSnap, followSnap);
  return followState();
}

/** Shown by the tempo while it follows the keyboard. */
export function FollowTag() {
  const f = useFollow();
  if (!f.on) return null;
  return (
    <span
      className="bar__follow"
      data-live={f.receiving || undefined}
      title={
        f.receiving
          ? "Following the keyboard's MIDI clock"
          : "Following the keyboard: waiting for its MIDI clock (turn MIDI clock out on in the keyboard's MIDI settings)"
      }
    >
      {f.receiving ? 'Keyboard' : 'Keyboard (no clock)'}
    </span>
  );
}

/** The tempo: typed (set on Enter or on leaving the field), nudged with the arrow keys or + and −. */
function Tempo() {
  const { style } = useApp();
  // The text being typed (null: showing the style's tempo).
  const [text, setText] = useState<string | null>(null);
  const follow = useFollow();
  if (!style) return null;
  if (follow.on)
    return (
      <span className="bar__group">
        <span className="bar__label">Tempo</span>
        <output className="input input--num bar__tempo-out" aria-label="Tempo, beats a minute (following the keyboard)">
          {style.tempo}
        </output>
        <FollowTag />
      </span>
    );
  const set = (v: number) => {
    const t = clampTempo(v);
    if (t !== getState().style?.tempo) change((s) => ({ ...s, tempo: t }), 'tempo');
  };
  const commit = () => {
    if (text === null) return;
    set(typedTempo(text, style.tempo));
    setText(null);
  };
  return (
    <label className="bar__group">
      <span className="bar__label">Tempo</span>
      <input
        className="input input--num"
        type="text"
        inputMode="numeric"
        enterKeyHint="done"
        aria-label="Tempo, beats a minute (30 to 300)"
        title="Tempo (30–300). Up and down arrows or + and − change it by 1, with Shift by 10."
        value={text ?? String(style.tempo)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setText(e.target.value.replace(/[^0-9.,]/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 10 : 1;
          const base = typedTempo(text ?? '', style.tempo);
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape' && text !== null) {
            e.preventDefault();
            e.stopPropagation();
            setText(null);
          } else if (e.key === 'ArrowUp' || e.key === '+' || e.key === '=') {
            e.preventDefault();
            set(base + step);
            setText(null);
          } else if (e.key === 'ArrowDown' || e.key === '-') {
            e.preventDefault();
            set(base - step);
            setText(null);
          }
        }}
      />
      <span className="arrows bar__steps" role="group" aria-label="Tempo down or up">
        <button type="button" aria-label="Tempo down" title="Slower (Shift: by 10)" onClick={(e) => set(style.tempo - (e.shiftKey ? 10 : 1))}>
          <I.ArrowLeft />
        </button>
        <button type="button" aria-label="Tempo up" title="Faster (Shift: by 10)" onClick={(e) => set(style.tempo + (e.shiftKey ? 10 : 1))}>
          <I.ArrowRight />
        </button>
      </span>
    </label>
  );
}

/** Tap tempo: tap along with the music (from the second tap the tempo follows). */
function TapTempo({ wide = false }: { wide?: boolean }) {
  const taps = useRef<number[]>([]);
  const follow = useFollow();
  const hit = () => {
    const r = tap(taps.current, performance.now());
    taps.current = r.taps;
    if (r.tempo !== null && r.tempo !== getState().style?.tempo) change((s) => ({ ...s, tempo: r.tempo! }), 'tempo');
  };
  return (
    <button
      className={wide ? 'btn' : 'btn btn--small bar__tap'}
      disabled={follow.on}
      title={follow.on ? "The tempo follows the keyboard's MIDI clock" : 'Tap tempo: tap along with the beat'}
      aria-label="Tap tempo"
      onPointerDown={(e) => {
        if (e.button === 0) hit();
      }}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          hit();
        }
      }}
    >
      {wide ? 'Tap tempo' : 'Tap'}
    </button>
  );
}

function Beat() {
  const { style } = useApp();
  if (!style) return null;
  return (
    <label className="bar__group">
      <span className="bar__label">Beat</span>
      <select
        className="input"
        value={`${style.beatsPerBar}/${style.beatUnit}`}
        onChange={(e) => {
          const [b, u] = e.target.value.split('/').map(Number);
          change((s) => ({ ...s, beatsPerBar: b ?? 4, beatUnit: u ?? 4 }));
        }}
      >
        {['4/4', '3/4', '2/4', '6/8', '12/8', '5/4', '7/8'].map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
    </label>
  );
}

function Metronome({ label = false }: { label?: boolean }) {
  const { ui } = useApp();
  return (
    <button
      className={label ? 'btn' : 'btn btn--icon'}
      aria-label="Metronome while recording"
      title="Metronome while recording"
      aria-pressed={ui.metronome}
      onClick={() => setUi({ metronome: !ui.metronome })}
    >
      <I.Metronome />
      {label && 'Metronome while recording'}
    </button>
  );
}

function Keyboard() {
  const { style } = useApp();
  if (!style) return null;
  return (
    <select
      className="input"
      aria-label="Keyboard it is made for"
      title="The keyboard it is made for"
      value={style.keyboard}
      onChange={(e) => change((s) => ({ ...s, keyboard: e.target.value as KeyboardId }))}
    >
      {(Object.keys(KEYBOARDS) as KeyboardId[]).map((k) => (
        <option key={k} value={k}>
          {KEYBOARDS[k]}
        </option>
      ))}
    </select>
  );
}

function Saved() {
  const { ui } = useApp();
  return (
    <span className="bar__saved" data-state={ui.saved} role="status">
      {ui.saved === 'saving' ? 'Saving…' : ui.saved === 'failed' ? 'Not saved' : 'Saved'}
    </span>
  );
}

function UndoRedo() {
  const { canUndo, canRedo } = useApp();
  return (
    <>
      <button className="btn btn--ghost btn--icon" aria-label="Undo" title={`Undo (${formatKeys('Mod+Z')})`} disabled={!canUndo} onClick={undo}>
        <I.Undo />
      </button>
      <button className="btn btn--ghost btn--icon" aria-label="Redo" title={`Redo (${formatKeys('Mod+Shift+Z')})`} disabled={!canRedo} onClick={redo}>
        <I.Redo />
      </button>
    </>
  );
}

/**
 * How much of the wide bar goes under "More" so the rest fits (0: nothing).
 * Each step moves one more thing; the bar measures itself after each change.
 */
const FIT_STEPS = 9;

/** The bar's own width, kept up to date. */
function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export function TopBar() {
  const { style, ui } = useApp();
  const phone = usePhone();
  const chord = useChordName();
  const [exporting, setExporting] = useState(false);
  const [more, setMore] = useState(false);
  // Asked for by a shortcut or the command search.
  useRequest('topbar:more', () => {
    setExporting(false);
    setMore(true);
  });
  useRequest('topbar:export', () => {
    setMore(false);
    setExporting(true);
  });
  /** Open an app-wide dialog from the More sheet (which closes). */
  const show = (d: AppDialog) => {
    setMore(false);
    openDialog(d);
  };
  const exportBtn = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLElement>(null);
  const width = useWidth(bar);
  // Start from everything shown whenever the room or the screen changes, then fold until it fits.
  const [fit, setFit] = useState({ step: 0, key: '' });
  const key = `${width}|${ui.view}|${phone}`;
  const step = fit.key === key ? fit.step : 0;
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el || phone) return;
    const over = el.scrollWidth > el.clientWidth + 1;
    if (fit.key !== key) setFit({ step: over ? 1 : 0, key });
    else if (over && fit.step < FIT_STEPS) setFit({ step: fit.step + 1, key });
  });
  if (!style) return null;
  const name = (
    <input className="input bar__name" aria-label="Style name" value={style.name} onChange={(e) => change((s) => ({ ...s, name: e.target.value }), 'name')} />
  );
  const back = (
    <button className="btn btn--ghost btn--icon" title="Library" aria-label="Back to the library" onClick={closeStyle}>
      <I.Back />
    </button>
  );
  const iconSave = phone || step >= 7;
  const saveAs = (
    <button
      ref={exportBtn}
      className={iconSave ? 'btn btn--primary btn--icon' : 'btn btn--primary'}
      aria-label="Save as"
      title={`Save as (${formatKeys('Mod+Shift+S')})`}
      aria-haspopup="menu"
      aria-expanded={exporting}
      onClick={() => setExporting((v) => !v)}
    >
      <I.Download />
      {!iconSave && 'Save as'}
    </button>
  );
  const chordNow = (
    <span className="chord-now" title="The chord the parts follow" aria-label="Chord">
      {chord}
    </span>
  );
  const moreBtn = (
    <button className="btn btn--ghost btn--icon" aria-label="More settings" title="More settings" aria-expanded={more} onClick={() => setMore((v) => !v)}>
      <I.More />
    </button>
  );

  // What the wide bar shows, by how much had to fold away.
  const folded = phone || step >= 1;
  const showPos = !phone && step < 2;
  const beatInBar = !phone && step < 3;
  const tapInBar = !phone && step < 4;
  const shortViews = phone || step >= 5;
  const tempoInBar = !phone && step < 6;

  const sheet = (
    <Dialog sheet label="More settings" onClose={() => setMore(false)}>
      <div className="sheet__head">
        <h2>{style.name}</h2>
        <Saved />
      </div>
      <div className="sheet__tools">
        <button className="btn" onClick={() => show({ kind: 'commands' })}>
          <I.Search />
          Search commands
          {!phone && <span className="sheet__key">{formatKeys('Mod+K')}</span>}
        </button>
        <button className="btn" onClick={() => show({ kind: 'history' })}>
          <I.History />
          Version history
        </button>
        <button className="btn" onClick={() => show({ kind: 'save-template' })}>
          Save as template
        </button>
        <button className="btn" onClick={() => show({ kind: 'templates' })}>
          New from a template
        </button>
        {!phone && (
          <button className="btn" onClick={() => show({ kind: 'shortcuts' })}>
            Keyboard shortcuts
            <span className="sheet__key">?</span>
          </button>
        )}
      </div>
      {(!tempoInBar || !beatInBar || !tapInBar) && (
        <div className="sheet__grid">
          {!tempoInBar && <Tempo />}
          {!tapInBar && <TapTempo wide />}
          {!beatInBar && <Beat />}
        </div>
      )}
      {ui.view === 'create' && (phone || !beatInBar) && <Metronome label />}
      {ui.view === 'create' && phone && (
        <div className="sheet__opts">
          <RecordOptions />
        </div>
      )}
      <label className="field">
        <span>The keyboard it is made for</span>
        <Keyboard />
      </label>
      <button className="btn" onClick={() => (padRepeat.allOff(), transport.silence())}>
        <I.Panic />
        Stop every sound
      </button>
      {/* The desktop app has every sound inside it. */}
      {isDesktop && (
        <button
          className="btn"
          onClick={() => {
            const check = updateChecker();
            if (!check) return;
            toast('Looking for a new version…');
            void check().then(toast);
          }}
        >
          Check for updates
        </button>
      )}
      {!isDesktop && (
        <button className="btn" onClick={() => show({ kind: 'offline' })}>
          Keep all sounds for offline
        </button>
      )}
      <button className="btn" onClick={() => show({ kind: 'import' })}>
        Import purchased sounds and styles
      </button>
      <button className="btn" onClick={() => show({ kind: 'from-song' })}>
        Make a beat from a song
      </button>
      <MidiOutSettings />
      <button className="btn" onClick={() => show({ kind: 'voices' })}>
        Voices on my keyboard
      </button>
      <button className="btn" onClick={() => show({ kind: 'designer' })}>
        Sound Designer
      </button>
      <button className="btn" title="Record or open a sound, slice it, and play it as an instrument or a kit" onClick={() => show({ kind: 'sampler' })}>
        Sampler
      </button>
      <button className="btn" onClick={() => show({ kind: 'loops', tab: 'loops' })}>
        Loops &amp; FX library
      </button>
      <button className="btn btn--ghost" onClick={() => setMore(false)}>
        Done
      </button>
    </Dialog>
  );
  if (phone) {
    return (
      <header className="bar bar--phone" ref={bar}>
        <div className="bar__row">
          {back}
          {name}
          <UndoRedo />
          {saveAs}
          {moreBtn}
        </div>
        <div className="bar__row">
          <Views short />
          <span className="bar__grow" />
          <PlayButtons showPos={false} />
          {chordNow}
        </div>
        {exporting && <ExportMenu anchor={exportBtn.current} onClose={() => setExporting(false)} />}
        {more && sheet}
      </header>
    );
  }

  return (
    <header className="bar" ref={bar} data-fit={step}>
      {back}
      {name}
      <Views short={shortViews} />
      {showPos && <span className="bar__sep" />}
      <PlayButtons showPos={showPos} captures={step < 9} />
      {showPos && <span className="bar__sep" />}
      {tempoInBar && <Tempo />}
      {tapInBar && <TapTempo />}
      {beatInBar && <Beat />}
      {beatInBar && ui.view === 'create' && <Metronome />}
      {chordNow}
      <span className="bar__grow" />
      {!folded && <Saved />}
      <UndoRedo />
      {!folded && <Keyboard />}
      {!folded && (
        <button className="btn btn--ghost" title="Make your own synth sounds" onClick={() => openDialog({ kind: 'designer' })}>
          Sound Designer
        </button>
      )}
      {!folded && (
        <button className="btn btn--ghost" title="Sample your own sounds and slice recordings" onClick={() => openDialog({ kind: 'sampler' })}>
          Sampler
        </button>
      )}
      {!folded && (
        <button className="btn btn--ghost" title="Loops and EDM FX to add to the style" onClick={() => openDialog({ kind: 'loops', tab: 'loops' })}>
          Loops &amp; FX
        </button>
      )}
      {saveAs}
      {exporting && <ExportMenu anchor={exportBtn.current} onClose={() => setExporting(false)} />}
      {!folded && (
        <button
          className="btn btn--ghost btn--icon"
          aria-label="Stop every sound"
          title="Stop every sound"
          onClick={() => (padRepeat.allOff(), transport.silence())}
        >
          <I.Panic />
        </button>
      )}
      <button
        className="btn btn--ghost btn--icon"
        aria-label="Search commands"
        title={`Search commands (${formatKeys('Mod+K')})`}
        onClick={() => openDialog({ kind: 'commands' })}
      >
        <I.Search />
      </button>
      {/* Always there: MIDI out, the Sound Designer, imports and the rest live under More. */}
      {moreBtn}
      {more && sheet}
    </header>
  );
}
