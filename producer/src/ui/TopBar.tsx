// The bar along the top: back to the library, the style's name and tempo,
// play / record, the chord being played, undo, and saving out. On a phone it
// is two rows, with tempo, beat and the keyboard under "More".

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { barTicks, KEYBOARDS, type KeyboardId } from '../model';
import { change, closeStyle, redo, setUi, undo, useApp, getState, type View } from '../store/state';
import { transport } from '../play/transport';
import { onKeys } from '../play/input';
import { chordName } from '../theory/chords';
import { ExportMenu } from './ExportMenu';
import * as I from './icons';
import { useCompact, usePhone } from './layout';
import { RecordOptions } from './RecordOptions';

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
  return chordName(transport.chord);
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
function Views() {
  const { ui } = useApp();
  const phone = usePhone();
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
      {views.map(([id, label, short, title]) => (
        <button key={id} className="tab" role="tab" aria-selected={ui.view === id} title={title} onClick={() => go(id)}>
          {phone ? short : label}
        </button>
      ))}
    </div>
  );
}

/** Play / stop, record and where it is. */
function PlayButtons() {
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
        aria-label={playing ? 'Stop' : 'Play'}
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
        {playing ? <I.Stop /> : <I.Play />}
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
      <span className="pos hide-phone" aria-label="Bar and beat">
        {playing ? where : '1.1'}
      </span>
    </div>
  );
}

function Tempo() {
  const { style } = useApp();
  if (!style) return null;
  return (
    <label className="bar__group">
      <span className="bar__label">Tempo</span>
      <input
        className="input input--num"
        type="number"
        inputMode="numeric"
        min={30}
        max={300}
        value={style.tempo}
        onChange={(e) => {
          const v = Math.round(Number(e.target.value));
          if (v >= 30 && v <= 300) change((s) => ({ ...s, tempo: v }), 'tempo');
        }}
      />
    </label>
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
      <button className="btn btn--ghost btn--icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}>
        <I.Undo />
      </button>
      <button className="btn btn--ghost btn--icon" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={redo}>
        <I.Redo />
      </button>
    </>
  );
}

export function TopBar() {
  const { style, ui } = useApp();
  const phone = usePhone();
  const compact = useCompact();
  const chord = useChordName();
  const [exporting, setExporting] = useState(false);
  const [more, setMore] = useState(false);
  const exportBtn = useRef<HTMLButtonElement>(null);
  if (!style) return null;
  const name = (
    <input className="input bar__name" aria-label="Style name" value={style.name} onChange={(e) => change((s) => ({ ...s, name: e.target.value }), 'name')} />
  );
  const back = (
    <button className="btn btn--ghost btn--icon" title="Library" aria-label="Back to the library" onClick={closeStyle}>
      <I.Back />
    </button>
  );
  const saveAs = (
    <button
      ref={exportBtn}
      className={phone ? 'btn btn--primary btn--icon' : 'btn btn--primary'}
      aria-label="Save as"
      aria-haspopup="menu"
      aria-expanded={exporting}
      onClick={() => setExporting((v) => !v)}
    >
      <I.Download />
      {!phone && 'Save as'}
    </button>
  );
  const chordNow = (
    <span className="chord-now" title="The chord the parts follow" aria-label="Chord">
      {chord}
    </span>
  );

  const sheet = (
    <div className="scrim scrim--sheet" onClick={() => setMore(false)}>
      <div className="sheet" role="dialog" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
        <div className="sheet__head">
          <h2>{style.name}</h2>
          <Saved />
        </div>
        <div className="sheet__grid">
          <Tempo />
          <Beat />
        </div>
        {ui.view === 'create' && (
          <>
            <Metronome label />
            <div className="sheet__opts">
              <RecordOptions />
            </div>
          </>
        )}
        <label className="field">
          <span>The keyboard it is made for</span>
          <Keyboard />
        </label>
        <button className="btn" onClick={() => transport.silence()}>
          <I.Panic />
          Stop every sound
        </button>
        <button className="btn btn--ghost" onClick={() => setMore(false)}>
          Done
        </button>
      </div>
    </div>
  );

  if (phone) {
    return (
      <header className="bar bar--phone">
        <div className="bar__row">
          {back}
          {name}
          <UndoRedo />
          {saveAs}
          <button className="btn btn--ghost btn--icon" aria-label="More settings" aria-expanded={more} onClick={() => setMore((v) => !v)}>
            <I.More />
          </button>
        </div>
        <div className="bar__row">
          <Views />
          <span className="bar__grow" />
          <PlayButtons />
          {chordNow}
        </div>
        {exporting && <ExportMenu anchor={exportBtn.current} onClose={() => setExporting(false)} />}
        {more && sheet}
      </header>
    );
  }

  return (
    <header className="bar">
      {back}
      {name}
      <Views />
      <span className="bar__sep" />
      <PlayButtons />
      <span className="bar__sep" />
      <Tempo />
      <Beat />
      {ui.view === 'create' && <Metronome />}
      {chordNow}
      <span className="bar__grow" />
      {!compact && <Saved />}
      <UndoRedo />
      {!compact && <Keyboard />}
      {saveAs}
      {exporting && <ExportMenu anchor={exportBtn.current} onClose={() => setExporting(false)} />}
      {compact ? (
        <button className="btn btn--ghost btn--icon" aria-label="More settings" aria-expanded={more} onClick={() => setMore((v) => !v)}>
          <I.More />
        </button>
      ) : (
        <button className="btn btn--ghost btn--icon" aria-label="Stop every sound" title="Stop every sound" onClick={() => transport.silence()}>
          <I.Panic />
        </button>
      )}
      {more && sheet}
    </header>
  );
}
