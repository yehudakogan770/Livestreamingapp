// Playing live, as on an arranger keyboard on stage: big section buttons
// (a Main chosen while playing comes in at the bar line, with its fill
// first), the chord from the left hand or the chord buttons, and the right
// hand playing over it.

import { useEffect } from 'react';
import type { SectionId } from '../model';
import { SECTIONS, SECTION_LABELS } from '../model';
import { setUi, useApp } from '../store/state';
import { transport } from '../play/transport';
import { connectMidi, midi } from '../play/input';
import { usePosition, useChordName } from './TopBar';
import { ChordsPanel, KeysPanel } from './PlayPanels';

export function Live() {
  const { style, ui } = useApp();
  const pos = usePosition();
  const chord = useChordName();
  useEffect(() => {
    transport.loopOne = false;
    setUi({ arranger: true });
    if (midi().status === 'off') void connectMidi();
    return () => {
      transport.loopOne = true;
    };
  }, []);
  if (!style) return null;
  const has = (id: SectionId) => !!style.sections[id];
  const firstMain = SECTIONS.find((s) => s.startsWith('main') && has(s)) ?? null;
  const intro = SECTIONS.find((s) => s.startsWith('intro') && has(s)) ?? null;
  const ending = SECTIONS.find((s) => s.startsWith('ending') && has(s)) ?? null;
  const playing = pos.state !== 'stopped';
  const track = style.tracks.find((t) => t.id === ui.track) ?? style.tracks.find((t) => t.part === 'phrase1') ?? null;

  const choose = (id: SectionId) => {
    if (!has(id)) return;
    if (!id.startsWith('fill') && id !== 'break') setUi({ section: id });
    transport.loopOne = false;
    if (playing) transport.queue(id);
    else void transport.play(id);
  };

  return (
    <div style={{ display: 'grid', gridTemplateRows: '1fr minmax(150px, 34%)', minHeight: 0 }}>
      <div className="live">
        <div className="live__secs" role="group" aria-label="Sections">
          {SECTIONS.map((id) => (
            <button
              key={id}
              className="sec"
              data-empty={!has(id)}
              disabled={!has(id)}
              data-playing={playing && pos.section === id}
              data-next={pos.next === id}
              aria-current={playing && pos.section === id}
              onClick={() => choose(id)}
            >
              {SECTION_LABELS[id]}
            </button>
          ))}
        </div>
        <div className="live__side">
          <div className="live__chord" aria-label="Chord">
            {chord}
          </div>
          {!playing ? (
            <button className="btn btn--primary live__big" disabled={!firstMain && !intro} onClick={() => choose((intro ?? firstMain)!)}>
              {intro ? 'Start with the intro' : 'Start'}
            </button>
          ) : (
            <button className="btn live__big" onClick={() => (ending ? transport.queue(ending) : transport.stop())}>
              {ending ? 'Finish with the ending' : 'Stop'}
            </button>
          )}
          <button className="btn" onClick={() => transport.stop()} disabled={!playing}>
            Stop now
          </button>
          <label className="field">
            <span>Right hand plays</span>
            <select className="input" value={track?.id ?? ''} onChange={(e) => setUi({ track: e.target.value })}>
              {style.tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <p className="hint">Keys left of the split (F#3 and below) make the chord. A Main chosen while playing starts at the next bar, after its fill.</p>
        </div>
      </div>
      <div className="lower">
        <div className="tabs" role="tablist">
          <button className="tab" role="tab" aria-selected={ui.panel !== 'chords'} onClick={() => setUi({ panel: 'keys', arranger: true })}>
            Keyboard
          </button>
          <button className="tab" role="tab" aria-selected={ui.panel === 'chords'} onClick={() => setUi({ panel: 'chords' })}>
            Chord buttons
          </button>
        </div>
        <div className="lower__body">{ui.panel === 'chords' ? <ChordsPanel /> : track ? <KeysPanel track={track} /> : null}</div>
      </div>
    </div>
  );
}
