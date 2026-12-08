// The bar along the top: back to the library, the style's name and tempo,
// play / record, the chord being played, undo, and saving out.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { barTicks, KEYBOARDS, type KeyboardId } from '../model';
import { change, closeStyle, redo, setUi, undo, useApp, getState } from '../store/state';
import { transport } from '../play/transport';
import { onKeys } from '../play/input';
import { chordName } from '../theory/chords';
import { ExportMenu } from './ExportMenu';
import * as I from './icons';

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

export function TopBar() {
  const { style, ui, canUndo, canRedo } = useApp();
  const pos = usePosition();
  const chord = useChordName();
  const [exporting, setExporting] = useState(false);
  const exportBtn = useRef<HTMLButtonElement>(null);
  if (!style) return null;
  const playing = pos.state !== 'stopped';
  const bar = barTicks(style);
  const beatT = bar / style.beatsPerBar;
  const where =
    pos.state === 'counting'
      ? `−${pos.countBar}`
      : `${Math.floor(pos.tick / bar) + 1}.${Math.floor((pos.tick % bar) / beatT) + 1}`;

  return (
    <header className="bar">
      <button className="btn btn--ghost btn--icon" title="Library" aria-label="Back to the library" onClick={closeStyle}>
        <I.Back />
      </button>
      <input
        className="input bar__name"
        aria-label="Style name"
        value={style.name}
        onChange={(e) => change((s) => ({ ...s, name: e.target.value }), 'name')}
      />
      <div className="bar__group" role="tablist" aria-label="Screen">
        <button className="tab" role="tab" aria-selected={ui.view === 'create'} onClick={() => setUi({ view: 'create' })}>
          Make
        </button>
        <button
          className="tab"
          role="tab"
          aria-selected={ui.view === 'live'}
          onClick={() => {
            stopAll();
            transport.loopOne = false;
            setUi({ view: 'live' });
          }}
        >
          Play live
        </button>
      </div>
      <span className="bar__sep" />
      <div className="bar__group">
        <button
          className="btn btn--icon"
          aria-label={playing ? 'Stop' : 'Play'}
          title={playing ? 'Stop (Space)' : 'Play (Space)'}
          aria-pressed={playing}
          onClick={() => {
            if (playing) stopAll();
            else {
              transport.loopOne = ui.view !== 'live';
              void transport.play(ui.section);
            }
          }}
        >
          {playing ? <I.Stop /> : <I.Play />}
        </button>
        {ui.view === 'create' && (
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
        <span className="pos" aria-label="Bar and beat">
          {playing ? where : '1.1'}
        </span>
      </div>
      <span className="bar__sep" />
      <label className="bar__group">
        <span className="bar__label">Tempo</span>
        <input
          className="input input--num"
          type="number"
          min={30}
          max={300}
          value={style.tempo}
          onChange={(e) => {
            const v = Math.round(Number(e.target.value));
            if (v >= 30 && v <= 300) change((s) => ({ ...s, tempo: v }), 'tempo');
          }}
        />
      </label>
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
      {ui.view === 'create' && (
        <button
          className="btn btn--icon"
          aria-label="Metronome while recording"
          title="Metronome while recording"
          aria-pressed={ui.metronome}
          onClick={() => setUi({ metronome: !ui.metronome })}
        >
          <I.Metronome />
        </button>
      )}
      <span className="chord-now" title="The chord the parts follow" aria-label="Chord">
        {chord}
      </span>
      <span className="bar__grow" />
      <span className="bar__saved" data-state={ui.saved} role="status">
        {ui.saved === 'saving' ? 'Saving…' : ui.saved === 'failed' ? 'Not saved' : 'Saved'}
      </span>
      <button className="btn btn--ghost btn--icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}>
        <I.Undo />
      </button>
      <button className="btn btn--ghost btn--icon" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={redo}>
        <I.Redo />
      </button>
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
      <button ref={exportBtn} className="btn btn--primary" aria-haspopup="menu" aria-expanded={exporting} onClick={() => setExporting((v) => !v)}>
        <I.Download />
        Save as
      </button>
      {exporting && <ExportMenu anchor={exportBtn.current} onClose={() => setExporting(false)} />}
      <button className="btn btn--ghost btn--icon" aria-label="Stop every sound" title="Stop every sound" onClick={() => transport.silence()}>
        <I.Panic />
      </button>
    </header>
  );
}
