// Playing live, as on an arranger keyboard on stage: big section buttons
// (a Main chosen while playing comes in at the bar line, with its fill
// first), the chord from the left hand or the chord buttons, and the right
// hand playing over it.
//
// Start, Stop and the chord are always on the screen: on a phone (or any
// short screen) they sit in a strip along the top, the section buttons
// scroll under it and the keys can be put away behind "Keys".

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { SectionId, Style } from '../model';
import { SECTIONS, trackVoices } from '../model';
import { getState, liveTrackFor, setUi, useApp } from '../store/state';
import { transport, type Position } from '../play/transport';
import { connectMidi, midi } from '../play/input';
import { preloadVoices } from '../audio/needed';
import { usePosition, useChordName } from './TopBar';
import { ChordsPanel, KeysPanel } from './PlayPanels';
import { SECTION_GROUPS, sectionName, sectionShort } from './sectionNames';
import { OfflineSoundsDialog } from './OfflineSounds';
import { Keyboard as KeysIcon, Stop as StopIcon } from './icons';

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

/** A phone, or any screen too short for the keyboard's whole panel: Start and Stop go in a strip. */
const useShortScreen = media('(max-width: 700px), (max-height: 600px)');
/** A phone on its side (or a short wide window): the section buttons two groups across. */
const useWideShort = media('(max-height: 600px) and (min-width: 600px)');

const KEYS_KEY = 'producer-live-keys';
function keysShown(): boolean {
  try {
    return localStorage.getItem(KEYS_KEY) !== 'hidden';
  } catch {
    return true;
  }
}

/** What the section buttons and Start do, for the style as it is. */
function liveActions(style: Style, pos: Position) {
  const has = (id: SectionId) => !!style.sections[id];
  const firstMain = SECTIONS.find((s) => s.startsWith('main') && has(s)) ?? null;
  const intro = SECTIONS.find((s) => s.startsWith('intro') && has(s)) ?? null;
  const ending = SECTIONS.find((s) => s.startsWith('ending') && has(s)) ?? null;
  const playing = pos.state !== 'stopped';
  const choose = (id: SectionId) => {
    if (!has(id)) return;
    if (!id.startsWith('fill') && id !== 'break') setUi({ section: id });
    transport.loopOne = false;
    if (playing) transport.queue(id);
    else void transport.play(id);
  };
  return { has, firstMain, intro, ending, playing, choose };
}

export function Live() {
  const { style, ui } = useApp();
  const pos = usePosition();
  const chord = useChordName();
  const short = useShortScreen();
  const wideShort = useWideShort();
  const [keys, setKeys] = useState(keysShown);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    transport.loopOne = false;
    const s = getState();
    const before = s.ui.track;
    // The right hand plays a melody part (Phrase 1), not the part chosen in Make.
    const right = s.style ? liveTrackFor(s.style, s.ui.liveTrack) : null;
    setUi({ arranger: true, track: right?.id ?? before });
    // The sounds load now, so Start plays at once.
    if (s.style) preloadVoices(trackVoices(s.style.tracks));
    if (midi().status === 'off') void connectMidi();
    return () => {
      transport.loopOne = true;
      const now = getState();
      if (before && now.style?.tracks.some((t) => t.id === before)) setUi({ track: before });
    };
  }, []);

  if (!style) return null;
  const act = liveActions(style, pos);
  const track = liveTrackFor(style, ui.liveTrack);
  const showKeys = !short || keys;
  const toggleKeys = () => {
    setKeys(!keys);
    try {
      localStorage.setItem(KEYS_KEY, keys ? 'hidden' : 'shown');
    } catch {
      // Not kept: the keys show next time.
    }
  };

  const start = !act.playing ? (
    <button
      className="btn btn--primary live__big"
      disabled={(!act.firstMain && !act.intro) || pos.loading}
      aria-busy={pos.loading}
      onClick={() => act.choose((act.intro ?? act.firstMain)!)}
    >
      {pos.loading ? 'Loading sounds…' : act.intro ? (short ? 'Start' : 'Start with the intro') : 'Start'}
    </button>
  ) : (
    <button className="btn live__big" onClick={() => (act.ending ? transport.queue(act.ending) : transport.stop())}>
      {act.ending ? (short ? 'Ending' : 'Finish with the ending') : 'Stop'}
    </button>
  );
  const stopNow = (
    <button
      className={short ? 'btn live__stop' : 'btn'}
      onClick={() => transport.stop()}
      disabled={!act.playing && !pos.loading}
      aria-label="Stop now"
      title="Stop now"
    >
      {short ? <StopIcon /> : 'Stop now'}
    </button>
  );

  const pads = (
    <div className="live__secs" data-wide={wideShort || undefined} role="group" aria-label="Sections">
      {SECTION_GROUPS.map((g) => (
        <div key={g.title} className="live__group" role="group" aria-label={g.title}>
          {!short && <span className="live__gtitle">{g.title}</span>}
          <div className="live__row">
            {g.ids.map((id) => (
              <button
                key={id}
                className="sec"
                data-empty={!act.has(id)}
                disabled={!act.has(id)}
                data-playing={act.playing && pos.section === id}
                data-next={pos.next === id}
                aria-current={act.playing && pos.section === id}
                onClick={() => act.choose(id)}
              >
                {short ? sectionShort(id) : sectionName(id)}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );

  const status = (
    <div className="live__status" aria-live="polite">
      <span className="live__k">Now</span>
      <span className="live__v">{act.playing && pos.section ? sectionName(pos.section) : pos.loading ? 'Loading sounds…' : 'Stopped'}</span>
      <span className="live__k">Next</span>
      <span className="live__v">{pos.next ? sectionName(pos.next) : '—'}</span>
    </div>
  );

  const more = (
    <div className="live__more">
      <label className="field">
        <span>Right hand plays</span>
        <select
          className="input"
          value={track?.id ?? ''}
          onChange={(e) => setUi({ liveTrack: e.target.value, track: e.target.value })}
        >
          {style.tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">
        Keys left of the split (F#3 and below) make the chord. A Main chosen while playing starts at the next bar, after its fill.
      </p>
      <button className="btn live__offline" onClick={() => setOffline(true)}>
        Sounds for offline
      </button>
    </div>
  );

  const lower = showKeys && (
    <div className="lower live__lower">
      <div className="tabs" role="tablist">
        <button className="tab" role="tab" aria-selected={ui.panel !== 'chords'} onClick={() => setUi({ panel: 'keys', arranger: true })}>
          Keyboard
        </button>
        <button className="tab" role="tab" aria-selected={ui.panel === 'chords'} onClick={() => setUi({ panel: 'chords' })}>
          Chord buttons
        </button>
      </div>
      <div className="lower__body">{ui.panel === 'chords' ? <ChordsPanel /> : track ? <KeysPanel track={track} live /> : null}</div>
    </div>
  );

  return (
    <div className={short ? 'livegrid livegrid--short' : 'livegrid'} data-keys={showKeys}>
      {short ? (
        <>
          <div className="live__strip">
            {start}
            <div className="live__chord" aria-label="Chord">
              {chord}
            </div>
            {stopNow}
            <button className="btn live__keys" aria-pressed={keys} onClick={toggleKeys} title={keys ? 'Put the keys away' : 'Show the keys'}>
              <KeysIcon />
              Keys
            </button>
          </div>
          <div className="live live--short">
            {pads}
            {status}
            {more}
          </div>
        </>
      ) : (
        <div className="live">
          {pads}
          <div className="live__side">
            <div className="live__chord" aria-label="Chord">
              {chord}
            </div>
            {start}
            {stopNow}
            {status}
            {more}
          </div>
        </div>
      )}
      {lower}
      {offline && <OfflineSoundsDialog onClose={() => setOffline(false)} />}
    </div>
  );
}
