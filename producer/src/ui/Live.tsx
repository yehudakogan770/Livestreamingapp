// Playing live, as on an arranger keyboard on stage: big section buttons
// (a Main chosen while playing comes in at the bar line, with its fill
// first), the chord from the left hand or the chord buttons, and the right
// hand playing over it.
//
// Start, Stop and the chord are always on the screen: on a phone (or any
// short screen) they sit in a strip along the top, the section buttons
// scroll under it and the keys can be put away behind "Keys".
//
// The keys play the keyboard's own hands (play/live.ts): Right 1 and 2 above
// the split, the Left voice and the chord up to it, with the panel
// (LiveConsole.tsx) for the voices, One Touch Settings, Registration Memory,
// Sync Start / Stop, Fade, Tap Tempo, the split and the fingering.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SectionId, Style } from '../model';
import { LIVE_PARTS, SECTIONS, liveSetupOf, trackVoices } from '../model';
import { getState, setLive, setUi, toast, useApp } from '../store/state';
import { transport, type Position } from '../play/transport';
import { connectMidi, hands, midi, onSyncStart, setHandsOn } from '../play/input';
import { otsForSection, recallOts } from '../play/panel';
import { preloadVoices } from '../audio/needed';
import { usePosition, useChordName } from './TopBar';
import { ChordsPanel } from './PlayPanels';
import { LiveKeys } from './LiveKeys';
import { LiveConsole, type Tab as ConsoleTab } from './LiveConsole';
import { SECTION_GROUPS, sectionName, sectionShort } from './sectionNames';
import { OfflineSoundsDialog } from './OfflineSounds';
import { Keyboard as KeysIcon, Stop as StopIcon } from './icons';
import { usePhoneSideways } from './layout';
import { JamButton } from './Jam';
import { CaptureButton } from './Capture';
import { CaptureAudioButton } from './CaptureAudio';
import { PerfPads } from './PerfPads';
import { useRequest } from '../app/requests';
import { chordLooper } from '../play/looper';
import { clipGrid } from '../play/clipGrid';
import { ClipGrid, gridScenes, launchScene } from './ClipGrid';
import { provide } from '../play/actions';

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
/** The keys with the clip grid or the Multi Pads on a short screen: put away unless asked for. */
const PAD_KEYS_KEY = 'producer-live-keys-pads';
const PAD_TOLD_KEY = 'producer-live-keys-pads-told';
const GRID_KEY = 'producer-live-grid';
function gridShown(): boolean {
  try {
    return localStorage.getItem(GRID_KEY) === 'shown';
  } catch {
    return false;
  }
}
function keysShown(): boolean {
  try {
    return localStorage.getItem(KEYS_KEY) !== 'hidden';
  } catch {
    return true;
  }
}
function padKeysShown(): boolean {
  try {
    return localStorage.getItem(PAD_KEYS_KEY) === 'shown';
  } catch {
    return false;
  }
}
function keep(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not kept: the default next time.
  }
}

/**
 * The section Sync Start starts with: an Intro or Main chosen while the
 * style waits for it, else the Main chosen last.
 */
let waitingWith: SectionId | null = null;

/** What the section buttons and Start do, for the style as it is. */
function liveActions(style: Style, pos: Position) {
  const has = (id: SectionId) => !!style.sections[id];
  const firstMain = SECTIONS.find((s) => s.startsWith('main') && has(s)) ?? null;
  const intro = SECTIONS.find((s) => s.startsWith('intro') && has(s)) ?? null;
  const ending = SECTIONS.find((s) => s.startsWith('ending') && has(s)) ?? null;
  const playing = pos.state !== 'stopped';
  const waiting = !playing && (hands.syncStart || hands.syncStop);
  const choose = (id: SectionId) => {
    if (!has(id)) return;
    const main = id.startsWith('main');
    if (!id.startsWith('fill') && id !== 'break') setUi({ section: id });
    // OTS Link: Main A–D call up One Touch Setting 1–4 (when stored).
    const ots = otsForSection(id);
    const setup = liveSetupOf(style);
    if (main && setup.panel.otsLink && ots !== null && setup.ots[ots]) setLive((l) => recallOts(l, ots), 'ots');
    transport.loopOne = false;
    if (playing) transport.queue(id);
    else if (waiting && (main || id.startsWith('intro'))) {
      // Waiting for Sync Start: the section is chosen, the first chord starts it.
      waitingWith = id;
      if (main) transport.setMain(id);
      hands.setSyncStart(hands.syncStart);
    } else void transport.play(id);
  };
  /** Start the way Sync Start does: the section chosen while waiting, else the Main chosen last. */
  const startMain = () => {
    const s = getState();
    const chosen = waitingWith && has(waitingWith) ? waitingWith : null;
    const lastMain = s.ui.section.startsWith('main') && has(s.ui.section) ? s.ui.section : firstMain;
    waitingWith = null;
    const id = chosen ?? lastMain;
    if (!id) return;
    if (lastMain) transport.setMain(lastMain);
    transport.loopOne = false;
    void transport.play(id);
  };
  return { has, firstMain, intro, ending, playing, waiting, choose, startMain };
}

export function Live() {
  const { style, ui } = useApp();
  const pos = usePosition();
  const chord = useChordName();
  const short = useShortScreen();
  const wideShort = useWideShort();
  const sideways = usePhoneSideways();
  const [keys, setKeys] = useState(keysShown);
  // With the clip grid or the Multi Pads on a short screen (a phone held sideways), the keys are
  // put away so the pads have the room; Keys brings them back, smaller (kept apart from `keys`).
  const [padKeys, setPadKeys] = useState(padKeysShown);
  const [consoleTab, setConsoleTab] = useState<ConsoleTab | null>(null);
  const [offline, setOffline] = useState(false);
  // The FX pads in place of the keys (performance effects on the whole mix).
  const [fx, setFx] = useState(false);
  useRequest('live:fx', () => {
    setFx(true);
    setKeys(true);
    setPadKeys(true);
  });
  // The clip grid in place of the section buttons (ClipGrid.tsx).
  const [grid, setGridState] = useState(gridShown);
  const setGrid = (on: boolean) => {
    if (on === grid) return;
    // Leaving the grid: the sections play as on the keyboard again.
    if (!on) transport.loopOne = false;
    setGridState(on);
    try {
      localStorage.setItem(GRID_KEY, on ? 'shown' : 'hidden');
    } catch {
      // Not kept: the section buttons show next time.
    }
  };
  useRequest('live:grid', () => setGrid(true));

  useEffect(() => {
    // The clip grid (shown, set up just before) loops its scenes; the section buttons play as on the keyboard.
    transport.loopOne = clipGrid.on;
    // The keys play the keyboard's hands while Live is shown.
    setHandsOn(true);
    if (midi().status === 'off') void connectMidi();
    return () => {
      transport.loopOne = true;
      setHandsOn(false);
      chordLooper.leave();
      onSyncStart(null);
      waitingWith = null;
    };
  }, []);

  // The style's sounds and the hand voices load now, so Start and the keys play at once.
  const live = style?.live;
  const hasStyle = !!style;
  // The same panel object until the style's Live setup changes.
  const panel = useMemo(() => (hasStyle ? liveSetupOf({ live }).panel : null), [live, hasStyle, style?.id]);
  const voiceKey = panel ? LIVE_PARTS.map((p) => panel[p].voice).join(' ') : '';
  useEffect(() => {
    const s = getState().style;
    if (s) preloadVoices(trackVoices(s.tracks));
  }, [style?.id]);
  useEffect(() => {
    if (panel) preloadVoices(LIVE_PARTS.filter((p) => panel[p].on).map((p) => panel[p].voice));
  }, [voiceKey]);
  useEffect(() => {
    if (panel) hands.setPanel(panel);
  }, [panel]);

  // Re-render when Sync Start / Stop change (the section buttons show what waits).
  const [, force] = useState(0);
  useEffect(() => hands.subscribe(() => force((n) => n + 1)), []);

  const act = style ? liveActions(style, pos) : null;
  useEffect(() => {
    onSyncStart(act ? act.startMain : null);
  });
  // What MIDI learn's controls and the keyboard's clock do here: this screen's Start, Stop and section buttons.
  const actRef = useRef(act);
  actRef.current = act;
  useEffect(() => {
    const now = () => actRef.current;
    const offs = [
      provide('transport.start', () => {
        const a = now();
        if (a && !a.playing) {
          const first = a.intro ?? a.firstMain;
          if (first) a.choose(first);
        }
      }),
      provide('transport.follow-start', () => {
        const a = now();
        if (a && !a.playing) a.startMain();
      }),
      provide('transport.stop', () => transport.stop()),
      provide('transport.startstop', () => {
        const a = now();
        if (!a) return;
        if (!a.playing) {
          const first = a.intro ?? a.firstMain;
          if (first) a.choose(first);
        } else if (a.ending) transport.queue(a.ending);
        else transport.stop();
      }),
      ...SECTIONS.map((id) => provide(`section.${id}`, () => now()?.choose(id))),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  const padMode = short && (grid || consoleTab === 'pads');
  const keysOn = padMode ? padKeys : keys;
  const toggleKeys = () => {
    if (!short) {
      toast('On this screen the keys stay under the pads.');
      return;
    }
    if (padMode) {
      setPadKeys(!padKeys);
      keep(PAD_KEYS_KEY, padKeys ? 'hidden' : 'shown');
    } else {
      setKeys(!keys);
      keep(KEYS_KEY, keys ? 'hidden' : 'shown');
    }
  };
  useRequest('live:keys', toggleKeys);
  // The first time the keys are put away for the pads, say so (and how to bring them back).
  const hidFor = padMode && !padKeys && keys ? (grid ? 'the clip grid' : 'the Multi Pads') : null;
  useEffect(() => {
    if (!hidFor) return;
    try {
      if (localStorage.getItem(PAD_TOLD_KEY)) return;
      localStorage.setItem(PAD_TOLD_KEY, '1');
    } catch {
      return;
    }
    toast(`The keys are put away to give ${hidFor} room. Tap Keys to bring them back.`);
  }, [hidFor]);

  if (!style || !act) return null;
  const showKeys = !short || keysOn;

  /** The grid starts with the scene playing last, else the first Main (or Intro). */
  const gridStart = () => {
    const scenes = gridScenes(style);
    const first = (clipGrid.scene && style.sections[clipGrid.scene] ? clipGrid.scene : null) ?? act.firstMain ?? act.intro ?? scenes[0];
    if (first) launchScene(style, first);
  };
  const start = grid ? (
    act.playing ? (
      <button className="btn live__big" onClick={() => transport.stop()}>
        Stop
      </button>
    ) : (
      <button className="btn btn--primary live__big" disabled={gridScenes(style).length === 0 || pos.loading} aria-busy={pos.loading} onClick={gridStart}>
        {pos.loading ? 'Loading sounds…' : 'Start'}
      </button>
    )
  ) : !act.playing ? (
    <button
      data-learn="transport.startstop"
      className="btn btn--primary live__big"
      disabled={(!act.firstMain && !act.intro) || pos.loading}
      aria-busy={pos.loading}
      onClick={() => act.choose((act.intro ?? act.firstMain)!)}
    >
      {pos.loading ? 'Loading sounds…' : act.intro ? (short ? 'Start' : 'Start with the intro') : 'Start'}
    </button>
  ) : (
    <button className="btn live__big" data-learn="transport.startstop" onClick={() => (act.ending ? transport.queue(act.ending) : transport.stop())}>
      {act.ending ? (short ? 'Ending' : 'Finish with the ending') : 'Stop'}
    </button>
  );
  const stopNow = (
    <button
      className={short ? 'btn live__stop' : 'btn'}
      data-learn="transport.stop"
      onClick={() => transport.stop()}
      disabled={!act.playing && !pos.loading}
      aria-label="Stop now"
      title="Stop now"
    >
      {short ? <StopIcon /> : 'Stop now'}
    </button>
  );

  const modes = (
    <div className="live__modes" role="tablist" aria-label="Launch">
      <button className="tab" role="tab" aria-selected={!grid} onClick={() => setGrid(false)}>
        Sections
      </button>
      <button
        className="tab"
        role="tab"
        aria-selected={grid}
        onClick={() => setGrid(true)}
        title="Launch each part's clips and whole scenes, quantized to the bar"
      >
        Clip grid
      </button>
    </div>
  );
  const sectionPads = (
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
                data-next={pos.next === id || (act.waiting && waitingWith === id)}
                aria-current={act.playing && pos.section === id}
                data-learn={`section.${id}`}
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
  const pads = (
    <div className="live__launch">
      {modes}
      {grid ? <ClipGrid style={style} /> : sectionPads}
    </div>
  );

  const status = (
    <div className="live__status" aria-live="polite">
      <span className="live__k">Now</span>
      <span className="live__v">
        {act.playing && pos.section ? sectionName(pos.section) : pos.loading ? 'Loading sounds…' : act.waiting ? 'Waiting for a chord' : 'Stopped'}
      </span>
      <span className="live__k">Next</span>
      <span className="live__v">{pos.next ? sectionName(pos.next) : '—'}</span>
    </div>
  );

  const more = <LiveConsole style={style} pos={pos} startMain={act.startMain} onOffline={() => setOffline(true)} onTab={setConsoleTab} />;

  // A phone held sideways: the tabs go in the keys' bar, so the keys get the row they took.
  const keysTab = !fx && ui.panel !== 'chords';
  const inBar = sideways && keysTab;
  const tabs = (
    <div className={inBar ? 'live__ktabs' : 'tabs'} role="tablist">
      <button
        className="tab"
        role="tab"
        aria-selected={keysTab}
        onClick={() => {
          setFx(false);
          setUi({ panel: 'keys', arranger: true });
        }}
      >
        Keyboard
      </button>
      <button
        className="tab"
        role="tab"
        aria-selected={!fx && !keysTab}
        onClick={() => {
          setFx(false);
          setUi({ panel: 'chords' });
        }}
      >
        Chord buttons
      </button>
      <button className="tab" role="tab" aria-selected={fx} onClick={() => setFx(true)}>
        FX pads
      </button>
    </div>
  );
  const lower = showKeys && (
    <div className="lower live__lower" data-flat={inBar || undefined}>
      {!inBar && tabs}
      <div className="lower__body">
        {fx ? <PerfPads compact={short} /> : !keysTab ? <ChordsPanel /> : panel ? <LiveKeys panel={panel} lead={inBar ? tabs : undefined} /> : null}
      </div>
    </div>
  );

  return (
    <div
      className={short ? 'livegrid livegrid--short' : 'livegrid'}
      data-keys={showKeys}
      data-bigkeys={(sideways && showKeys && keysTab && !padMode) || undefined}
      data-padkeys={padMode && showKeys ? (fx ? 'fx' : 'keys') : undefined}
    >
      {short ? (
        <>
          <div className="live__strip">
            {start}
            <div className="live__chord" aria-label="Chord">
              {chord}
            </div>
            {stopNow}
            <JamButton short />
            <CaptureButton />
            <CaptureAudioButton />
            <button
              className="btn live__keys"
              aria-pressed={keysOn}
              onClick={toggleKeys}
              title={
                keysOn ? 'Put the keys away' : padMode ? `Show the keys (put away to give ${grid ? 'the clip grid' : 'the Multi Pads'} room)` : 'Show the keys'
              }
            >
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
            <JamButton />
            <CaptureButton label />
            <CaptureAudioButton label />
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
