import { branded, hasBrand } from '../engine/brand';
import { useChatThanks } from '../engine/chatThanks';
import { DrawingCard, drawingTarget } from './DrawingCard';
import { OVERLAY_KINDS, overlayActions } from '../engine/overlays';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { EngineError, defaultCountdown, isSoundFile, type EngineClient } from '../engine/client';
import type { Action } from '../engine/types/Action';
import type { NewSource } from '../engine/types/NewSource';
import type { ScreenId } from '../engine/types/ScreenId';
import type { Show } from '../engine/types/Show';
import { PreviewView, ProgramView } from '../components/ScreenView';
import { SCREENS } from '../components/ScreenSelector';
import { MonitorPanel } from './MonitorPanel';
import { CountdownCard, CountdownMini } from './CountdownCard';
import { PesukimCard } from './PesukimCard';
import { pesukimTarget } from '../engine/pesukim';
import { jewishToolsOn } from '../engine/jewishTools';
import { setLayout, swapped, useLayout, DEFAULT_LAYOUT, type BottomPart, type TopPart } from '../engine/layout';
import { useMultiviewOpen } from '../engine/multiview';
import { OverlayBar } from './OverlayBar';
import { CameraBar } from './CameraBar';
import { useCommands, type Command } from './commands';
import { CueBar, RunOfShowDialog } from './RunOfShow';
import { LibraryDialog } from './LibraryDialog';
import { MidiDialog, useMidiControl } from './MidiDialog';
import { PerfChip } from '../broadcast/PerfChip';
import { MacrosDialog } from './MacrosDialog';
import { macroRecorder } from '../macros/macros';
import { useMacroKeys } from '../macros/useMacroKeys';
import { useCopying } from '../engine/copying';
import { snapshot, snapshotName } from '../broadcast/snapshot';
import { CreditsMini } from './CreditsCard';
import { SlideshowCard } from './SlideshowCard';
import { Mixer } from './Mixer';
import { PresetsPanel } from './PresetsPanel';
import { PresetButtons } from './PresetButtons';
import { ProblemLight } from '../problems/ProblemsUI';
import { BroadcastButtons } from '../broadcast/BroadcastButtons';
import { ComputerSoundWatcher, LoadWatcher, OutputWatcher, RecordingCopyWatcher, SoundWatcher } from '../problems/watchers';
import { SwitchPanel } from './SwitchPanel';
import { Transport } from './Transport';
import { InputGrid } from './InputGrid';
import { AddInput } from './AddInput';
import { OutputsDialog } from './OutputsDialog';
import type { Act } from './act';
import { screenInputs } from '../engine/screenInputs';
import { CloseConfirm } from './CloseConfirm';
import { VisualsCard } from './VisualsCard';
import { Timecode } from './Timecode';
import { Camera, LayoutGrid, OctagonAlert, Monitor, Projector, RadioTower, Link2, MonitorUp, VideoOff } from 'lucide-react';
import { BackupDialog, BackupWatcher } from './BackupLineup';
import './ControlView.css';
import { lazyPart } from '../components/lazyPart';

// Windows opened now and then: loaded the first time they open.
const ShortcutsDialog = lazyPart(() => import('./ShortcutsDialog').then((m) => m.ShortcutsDialog));
const HelpDialog = lazyPart(() => import('./HelpDialog').then((m) => m.HelpDialog));
const VisualsPage = lazyPart(() => import('./VisualsPage').then((m) => m.VisualsPage));
const LogoMaker = lazyPart(() => import('./LogoMaker').then((m) => m.LogoMaker));
const StingerDialog = lazyPart(() => import('./StingerDialog').then((m) => m.StingerDialog));
const ChatPanel = lazyPart(() => import('./ChatPanel').then((m) => m.ChatPanel));
const TriggersDialog = lazyPart(() => import('./TriggersDialog').then((m) => m.TriggersDialog));

interface Toast {
  id: number;
  text: string;
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName));

/** The main event screen for the screen being controlled. */
export function ControlView({
  show,
  screen,
  client,
  onBroadcastSettings,
}: {
  show: Show;
  screen: ScreenId;
  client: EngineClient;
  /** Open Settings → Recording and streaming. */
  onBroadcastSettings?: () => void;
}) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const copying = useCopying();
  const [adding, setAdding] = useState(false);
  const [addStart, setAddStart] = useState<{ kind?: string; template?: number }>({});
  const [shortcuts, setShortcuts] = useState(false);
  const [help, setHelp] = useState(false);
  const [runOpen, setRunOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [visualsOpen, setVisualsOpen] = useState(false);
  const [triggersOpen, setTriggersOpen] = useState(false);
  const [macrosOpen, setMacrosOpen] = useState(false);
  /** The 3D logo maker: the input being changed (null: a new one). */
  const [logoMaker, setLogoMaker] = useState<{ id: string | null } | null>(null);
  const [stingers, setStingers] = useState(false);
  const [midiOpen, setMidiOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  /** The backup lineup settings, and the input they were opened from. */
  const [backupOpen, setBackupOpen] = useState<{ input: string | null } | null>(null);
  // Arranging the screen: parts can be swapped and resized (nothing else moves them).
  const layout = useLayout();
  // The Next and On air pictures can live on the multiview's screen while it
  // is open: the main screen then keeps the controls, with more room for them.
  const multiviewOpen = useMultiviewOpen(client, layout.previews === 'multiview');
  const noPictures = layout.previews === 'multiview' && multiviewOpen;
  const [arranging, setArranging] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  useCommands(
    useCallback((c: Command) => {
      if (c.type === 'addInput') {
        setAddStart({ kind: c.kind, template: c.template });
        setAdding(true);
      } else if (c.type === 'shortcuts') setShortcuts(true);
      else if (c.type === 'help') setHelp(true);
      else if (c.type === 'runOfShow') setRunOpen(true);
      else if (c.type === 'library') setLibraryOpen(true);
      else if (c.type === 'visuals') setVisualsOpen(true);
      else if (c.type === 'triggers') setTriggersOpen(true);
      else if (c.type === 'macros') setMacrosOpen(true);
      else if (c.type === 'midi') setMidiOpen(true);
      else if (c.type === 'chat') setChatOpen((o) => !o);
      else if (c.type === 'arrange') setArranging(true);
      else if (c.type === 'logoMaker') setLogoMaker({ id: c.id ?? null });
      else if (c.type === 'backup') setBackupOpen({ input: c.input ?? null });
    }, []),
  );
  const [outputsOpen, setOutputsOpen] = useState(false);
  const [open, setOpen] = useState<ScreenId[]>([]);
  const [showAll, setShowAll] = useState(false);
  const openOutputs = useCallback(() => setOutputsOpen(true), []);
  const activePreset = show.presets.find((p) => p.id === show.activePreset);
  const onlyInputs = !showAll && activePreset && activePreset.sources.length > 0 ? activePreset.sources : null;
  const nextToast = useRef(1);

  const say = useCallback((text: string) => {
    const id = nextToast.current++;
    setToasts((t) => [...t.slice(-2), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }, []);
  const [snapping, setSnapping] = useState(false);
  const snap = () => {
    if (screen === 'monitor' || snapping) return;
    setSnapping(true);
    const name = snapshotName(screen);
    void snapshot(client, show, screen)
      .then((png) => client.saveSnapshot(png, name))
      .then((where) => say(`Snapshot saved: ${where}`), fail)
      .finally(() => setSnapping(false));
  };
  const fail = useCallback((e: unknown) => {
    const text = e instanceof EngineError ? e.message : e instanceof Error ? e.message : String(e);
    const id = nextToast.current++;
    setToasts((t) => [...t.slice(-2), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const act: Act = useCallback(
    (a: Action) => {
      // While a macro is being recorded, what the operator does becomes its steps.
      macroRecorder.capture(a, Date.now());
      void client.dispatch(a).catch(fail);
    },
    [client, fail],
  );
  useMacroKeys(show, act);
  // Thank-yous for viewers' support, on the chat comments card (when turned on).
  useChatThanks(show, act);
  useMidiControl(show, screen, act);

  useEffect(() => client.watchOutputs(setOpen), [client]);

  // The countdown goes on a screen like any input: lined up in Next, then TAKE.
  // Each countdown input has its own timer, so if every one is already on
  // air a new one is made to prepare in Next without touching the live one.
  const putCountdownInNext = () => {
    const cds = show.sources.filter((s) => s.kind.type === 'countdown');
    const onAir = new Set([show.screens.live.program, show.screens.back.program]);
    const free = cds.find((s) => !onAir.has(s.id));
    if (free) return act({ type: 'setPreview', screen, sourceId: free.id });
    const like = cds[0]?.kind.type === 'countdown' ? cds[0].kind : null;
    const timer = {
      ...defaultCountdown(),
      ...(like
        ? {
            label: like.timer.label,
            endText: like.timer.endText,
            format: like.timer.format,
            atZero: like.timer.atZero,
            lengthMs: like.timer.lengthMs,
            remainingMs: like.timer.lengthMs,
          }
        : {}),
    };
    add({
      name: cds.length ? `Countdown ${cds.length + 1}` : 'Countdown',
      kind: { type: 'countdown', background: like?.background ?? '#2b2f36', logo: like?.logo, timer },
    });
  };

  const add = (added: NewSource) => {
    const id = `src-${Date.now().toString(36)}`;
    // New titles come in the event's look.
    const brand = show.event.brand;
    const src: NewSource =
      added.kind.type === 'text' && hasBrand(brand)
        ? { ...added, kind: { ...added.kind, style: branded(added.kind.style, brand, added.kind.layout === 'lowerThird') } }
        : added;
    setAdding(false);
    // Sound-only inputs (microphones, music) go to the mixer only.
    const soundOnly = src.kind.type === 'microphone' || (src.kind.type === 'video' && isSoundFile(src.kind.path));
    void client
      // It goes in the list of the screen being controlled (sound is in the mixer for every screen).
      .dispatch({ type: 'addSource', source: { ...src, id, ...(screen === 'monitor' || soundOnly ? {} : { screens: [screen] }) } })
      .then(async () => {
        // Names, titles and scoreboards go over the picture: ready in Next on an overlay.
        if (OVERLAY_KINDS.has(src.kind.type)) {
          const fresh = await client.getShow();
          for (const a of overlayActions(fresh.show, id, screen, false)) await client.dispatch(a);
          return;
        }
        // Line up new pictures next.
        return screen === 'monitor' || soundOnly ? undefined : client.dispatch({ type: 'setPreview', screen, sourceId: id });
      })
      .catch(fail);
  };

  // Keyboard: Enter TAKE · Shift+Enter or number-pad + CUT · 1–9, 0 line up an input · Shift+1–4 overlays · B blank this screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A key held down repeats: act on the first press only, so a long press
      // never takes twice (back to the old picture) or flashes blank on and off.
      if (e.repeat) return;
      // Ctrl + 1 – 4: TAKE with a favorite transition.
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && /^Digit[1-4]$/.test(e.code) && !typing(e.target)) {
        const t = show.settings.favouriteTransitions[Number(e.code.slice(5)) - 1];
        const sc = show.screens[screen];
        if (
          t &&
          screen !== 'monitor' &&
          sc.preview !== null &&
          sc.preview !== sc.program &&
          !adding &&
          !runOpen &&
          !libraryOpen &&
          !visualsOpen &&
          !logoMaker
        ) {
          e.preventDefault();
          act({ type: 'take', screen, transition: t.kind, durationMs: t.durationMs });
        }
        return;
      }
      if (adding || outputsOpen || runOpen || libraryOpen || visualsOpen || logoMaker || triggersOpen || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey)
        return;
      const sc = show.screens[screen];
      const cut = e.code === 'NumpadAdd';
      if ((e.key === 'Enter' || cut) && screen !== 'monitor' && sc.preview !== null && sc.preview !== sc.program) {
        e.preventDefault();
        act(e.shiftKey || cut ? { type: 'take', screen, transition: 'cut' } : { type: 'take', screen });
      } else if (e.shiftKey && /^Digit[1-4]$/.test(e.code)) {
        // Shift + 1 – 4: overlay on / off.
        const ch = Number(e.code.slice(5)) - 1;
        const o = show.overlays[ch];
        if (o?.sourceId) act({ type: 'setOverlayOn', channel: ch, value: !o.on });
      } else if (/^[0-9]$/.test(e.key) && screen !== 'monitor') {
        const src = screenInputs(show, screen)[e.key === '0' ? 9 : Number(e.key) - 1];
        if (src) act({ type: 'setPreview', screen, sourceId: src.id });
      } else if ((e.key === 'n' || e.key === 'N') && show.run.cues.length > 0) {
        act({ type: 'nextCue' });
      } else if (e.key === 'b' || e.key === 'B') {
        act({ type: 'setBlank', screens: [screen], value: !sc.blank });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [act, adding, outputsOpen, runOpen, libraryOpen, visualsOpen, logoMaker, triggersOpen, screen, show]);

  const work = useFitLayout();
  const bottomRef = useRef<HTMLElement>(null);
  /** Swap two parts of the same row (by dragging one onto the other, or clicking one then the other). */
  const swap = (group: 'top' | 'bottom', a: string, b: string) => {
    if (a === b) return;
    if (group === 'top') setLayout((l) => ({ top: swapped(l.top, a as TopPart, b as TopPart) }));
    else setLayout((l) => ({ bottom: swapped(l.bottom, a as BottomPart, b as BottomPart) }));
  };
  const arr = (group: 'top' | 'bottom', part: string, label: string) =>
    arranging ? (
      <Arrange
        group={group}
        part={part}
        label={label}
        picked={picked}
        onPick={(key) => {
          if (picked && picked !== key && picked.split(':')[0] === group) {
            swap(group, picked.split(':')[1]!, part);
            setPicked(null);
          } else setPicked(picked === key ? null : key);
        }}
        onDrop={(from) => swap(group, from, part)}
      />
    ) : null;
  const topOrder = (p: TopPart) => ({ order: layout.top.indexOf(p) * 2 });
  const bottomOrder = (p: BottomPart) => layout.bottom.indexOf(p) * 2;
  const sc = show.screens[screen];
  const find = (id: string | null) => (id === null ? undefined : show.sources.find((s) => s.id === id));
  const name = SCREENS.find((s) => s.id === screen)?.name ?? '';
  /** An input's number in this screen's list (as on its tile), or a dash. */
  const inputNumber = (id: string | null) => {
    const i = id === null ? -1 : screenInputs(show, screen).findIndex((x) => x.id === id);
    return i < 0 ? '–' : String(i + 1);
  };

  // The controls for what is on air (they stay while it runs), and for what is
  // lined up in Next (as soon as it is there).
  const cardFor = (id: string | null) => {
    const k = find(id)?.kind.type;
    return k === 'pesukim' || k === 'slideshow' || k === 'credits' || k === 'countdown' || k === 'visuals' ? k : null;
  };
  // The 12 Pesukim, on air or in Next, get their own strip above the inputs,
  // open with every control (under the switcher there is room for one row).
  const pesukimOut = screen !== 'monitor' && pesukimTarget(show, screen) !== null;
  const cards = [
    ...new Set(
      [cardFor(sc.program), sc.preview !== sc.program ? cardFor(sc.preview) : null, drawingTarget(show, screen) ? ('drawing' as const) : null].filter(
        (c) => c !== null && c !== 'pesukim',
      ),
    ),
  ];
  const cardView = (card: (typeof cards)[number] | 'none') =>
    card === 'slideshow' ? (
      <SlideshowCard key={card} show={show} act={act} screen={screen} client={client} />
    ) : card === 'credits' ? (
      <CreditsMini key={card} show={show} act={act} screen={screen} />
    ) : card === 'visuals' ? (
      <VisualsCard key={card} show={show} act={act} screen={screen} />
    ) : card === 'drawing' ? (
      <DrawingCard key={card} show={show} act={act} screen={screen} client={client} />
    ) : (
      <CountdownMini key="countdown" show={show} act={act} screen={screen} onPutInNext={putCountdownInNext} />
    );

  return (
    <div className="control">
      {arranging && (
        <ArrangeBar
          onDone={() => {
            setArranging(false);
            setPicked(null);
          }}
        />
      )}
      <div className={`control__main${arranging ? ' is-arranging' : ''}`}>
        {layout.presets !== 'hidden' && (
          <div className={`part part--presets${layout.presets === 'right' ? ' is-right' : ''}`} style={{ order: layout.presets === 'right' ? 2 : 0 }}>
            <PresetsPanel show={show} client={client} act={act} />
          </div>
        )}
        <div className="control__work" ref={work} style={{ order: 1 }} data-stage={layout.stage ?? undefined}>
          {screen === 'monitor' ? (
            <MonitorPanel show={show} act={act} />
          ) : (
            <section
              className={`stage${noPictures ? ' stage--nopics' : ''}`}
              style={{ gridTemplateColumns: layout.top.map((p) => (p === 'controls' ? 'var(--centre-w)' : 'minmax(0, 1fr)')).join(' ') }}
            >
              <div className="mon mon--pvw" style={topOrder('next')}>
                {arr('top', 'next', 'Next')}
                <div className="mon__fit">
                  <div className="mon__win">
                    <div className="mon__screen">
                      {/* With the pictures on the multiview, none here: hidden ones would still play every video (stutter). */}
                      {!noPictures && <PreviewView show={show} screen={screen} client={client} />}
                      {sc.preview === null && <span className="mon__empty">Click an input below to line it up here</span>}
                      {sc.preview !== null && show.noSignal?.includes(sc.preview) && (
                        <span className="mon__nosignal" title="No picture is coming from this input">
                          <VideoOff aria-hidden="true" />
                          No signal
                        </span>
                      )}
                    </div>
                    <div className="mon__label">
                      <span className="mon__tally">NEXT</span>
                      <span className="mon__num">{inputNumber(sc.preview)}</span>
                      <span className="mon__src">{find(sc.preview)?.name ?? 'nothing lined up'}</span>
                      <Timecode />
                    </div>
                  </div>
                </div>
                <div className="mon__foot">
                  <Transport source={find(sc.preview)} act={act} label="Next" />
                  <CameraBar show={show} screen={screen} act={act} client={client} />
                </div>
              </div>
              <div className="centre" style={topOrder('controls')}>
                {arr('top', 'controls', 'TAKE, CUT and controls')}
                <SwitchPanel show={show} screen={screen} act={act} onStingers={() => setStingers(true)} />
                <div className="centre__more">{cards.length ? cards.map(cardView) : cardView('none')}</div>
              </div>
              <div className="mon mon--pgm" style={topOrder('program')}>
                {arr('top', 'program', 'On air')}
                <div className="mon__fit">
                  <div className="mon__win">
                    <div className="mon__screen">
                      {!noPictures && <ProgramView show={show} screen={screen} client={client} reportDuration />}
                      {screen === 'back' && show.backFollowsLive && <span className="mon__follow">Following the Live Screen</span>}
                      {sc.program !== null && show.noSignal?.includes(sc.program) && (
                        <span className="mon__nosignal" title="No picture is coming from this input: the audience sees the logo">
                          <VideoOff aria-hidden="true" />
                          No signal
                        </span>
                      )}
                      {/* A small tag, not words over the picture: the monitor shows just what the audience sees. */}
                      {(sc.blank || show.panic) && (
                        <span
                          className="mon__state"
                          title={
                            show.panic
                              ? 'Click PANIC (bottom right) to bring the screens back'
                              : `Click “${screen === 'live' ? 'Live' : 'Back'}” next to Blank, or press B, to show it again`
                          }
                        >
                          {show.panic ? 'PANIC on' : 'Blanked'}
                        </span>
                      )}
                    </div>
                    <div className="mon__label">
                      <span className="mon__tally">ON AIR</span>
                      <span className="mon__num">{inputNumber(sc.program)}</span>
                      <span className="mon__src">{find(sc.program)?.name ?? 'nothing'}</span>
                      <span className="mon__tag">{name.toUpperCase()}</span>
                      <button
                        type="button"
                        className="mon__snap"
                        onClick={snap}
                        disabled={snapping}
                        aria-label="Snap"
                        title="Snapshot: save a picture of this screen as the audience sees it"
                      >
                        <Camera aria-hidden="true" />
                      </button>
                      <Timecode />
                    </div>
                  </div>
                </div>
                <div className="mon__foot">
                  <Transport source={find(sc.program)} act={act} label="On air" />
                  <OverlayBar show={show} screen={screen} act={act} client={client} />
                </div>
              </div>
            </section>
          )}

          {screen !== 'monitor' && arranging && (
            <Splitter
              dir="row"
              onMove={(_, y) => {
                const r = work.current?.getBoundingClientRect();
                if (r) setLayout({ stage: (y - r.top) / r.height });
              }}
            />
          )}
          {screen !== 'monitor' && (
            <section className="inputs-area" ref={bottomRef}>
              {/* The Pesukim panel (when out) sits above the inputs, half as wide as the window: the mixer beside them runs up past it. */}
              <div className="inputs-area__col" style={{ order: bottomOrder('inputs') }}>
                {pesukimOut && (
                  <div className="control__pesukim">
                    <PesukimCard show={show} act={act} screen={screen} client={client} wide />
                  </div>
                )}
                <div className="inputs-area__grid">
                  {arr('bottom', 'inputs', 'Inputs')}
                  <div className="phead">
                    <LayoutGrid aria-hidden="true" />
                    <span className="phead__title">Inputs</span>
                    <span className="phead__meta">{screenInputs(show, screen).length}</span>
                    <span className="phead__hint">Click: line up in Next · Double-click: straight to air</span>
                  </div>
                  <PresetButtons show={show} act={act} showAll={showAll} onShowAll={setShowAll} />
                  <InputGrid
                    show={show}
                    screen={screen}
                    client={client}
                    act={act}
                    onAdd={() => {
                      setAddStart({});
                      setAdding(true);
                    }}
                    only={onlyInputs}
                  />
                </div>
              </div>
              {arranging && (
                <Splitter
                  dir="column"
                  style={{ order: 1 }}
                  onMove={(x) => {
                    const r = bottomRef.current?.getBoundingClientRect();
                    if (!r) return;
                    setLayout((l) => ({ mixer: l.bottom[1] === 'mixer' ? r.right - x - 12 : x - r.left - 12 }));
                  }}
                />
              )}
              <div className={`part part--mixer${layout.mixer ? ' is-sized' : ''}`} style={{ order: bottomOrder('mixer'), width: layout.mixer ?? undefined }}>
                {arr('bottom', 'mixer', 'Sound mixer')}
                <Mixer show={show} act={act} />
              </div>
            </section>
          )}
        </div>
      </div>

      <footer className="bar">
        <ProblemLight />
        <button
          type="button"
          className="btn"
          onClick={() => setOutputsOpen(true)}
          title="Outputs: open, close and place the output windows"
          aria-label="Outputs"
        >
          <MonitorUp aria-hidden="true" />
          <span className="bar__txt bar__txt--narrow">Outputs</span>
          <span className="bar__lamps" aria-label={`${open.length} of 3 open`}>
            {SCREENS.map((s) => (
              <i key={s.id} className={open.includes(s.id) ? 'is-on' : ''} title={`${s.name}: ${open.includes(s.id) ? 'open' : 'closed'}`} />
            ))}
          </span>
        </button>
        <button
          type="button"
          className={`btn${show.backFollowsLive ? ' is-on' : ''}`}
          aria-pressed={show.backFollowsLive}
          title="Back = Live: the Back Screen shows whatever is on the Live Screen"
          aria-label="Back = Live"
          onClick={() => act({ type: 'setBackFollowsLive', value: !show.backFollowsLive })}
        >
          <Link2 aria-hidden="true" />
          <span className="bar__txt bar__txt--narrow">Back = Live</span>
        </button>
        <BroadcastButtons onSettings={onBroadcastSettings ?? (() => {})} />
        <PerfChip client={client} />
        <CueBar show={show} act={act} onOpen={() => setRunOpen(true)} />
        <span className="grow" />
        <span className="bar__group" role="group" aria-label="Blank a screen">
          <span className="bar__label">Blank</span>
          {SCREENS.map((s) => {
            const Icon = s.id === 'live' ? RadioTower : s.id === 'back' ? Projector : Monitor;
            return (
              <button
                key={s.id}
                type="button"
                className={`btn btn--blank${show.screens[s.id].blank ? ' is-on' : ''}`}
                aria-pressed={show.screens[s.id].blank}
                aria-label={`Blank the ${s.name}`}
                title={`Blank the ${s.name} (show black)`}
                onClick={() => act({ type: 'setBlank', screens: [s.id], value: !show.screens[s.id].blank })}
              >
                <Icon aria-hidden="true" />
                <span className="bar__txt">{s.id === 'live' ? 'Live' : s.id === 'back' ? 'Back' : 'Monitor'}</span>
              </button>
            );
          })}
        </span>
        <PanicButton on={show.panic} act={act} />
      </footer>

      <SoundWatcher show={show} client={client} />
      <ComputerSoundWatcher show={show} client={client} />
      <RecordingCopyWatcher />
      <LoadWatcher show={show} />
      <BackupWatcher show={show} client={client} />
      <OutputWatcher show={show} client={client} open={open} onOpenOutputs={openOutputs} />
      <div className="toasts" role="status" aria-live="polite">
        {copying.map((name, i) => (
          <div key={`copy-${i}`} className="toast">
            Copying “{name}” into Lumora… (so it keeps working even if the original is deleted)
          </div>
        ))}
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.text}
          </div>
        ))}
      </div>

      {adding && (
        <AddInput
          client={client}
          onAdd={add}
          onClose={() => setAdding(false)}
          sources={show.sources}
          initialKind={addStart.kind}
          initialTemplate={addStart.template}
          screen={screen}
        />
      )}
      <CloseConfirm client={client} hasContent={show.sources.length > 0} />
      {shortcuts && <ShortcutsDialog jewish={jewishToolsOn(show)} onClose={() => setShortcuts(false)} />}
      {help && <HelpDialog jewish={jewishToolsOn(show)} onClose={() => setHelp(false)} />}
      {runOpen && <RunOfShowDialog show={show} act={act} client={client} onClose={() => setRunOpen(false)} />}
      {chatOpen && <ChatPanel show={show} act={act} client={client} onAdd={add} onClose={() => setChatOpen(false)} />}
      {midiOpen && <MidiDialog onClose={() => setMidiOpen(false)} />}
      {stingers && <StingerDialog show={show} act={act} client={client} onClose={() => setStingers(false)} />}
      {logoMaker && (
        <LogoMaker
          show={show}
          client={client}
          act={act}
          source={show.sources.find((s) => s.id === logoMaker.id && s.kind.type === 'logo3d') ?? null}
          onClose={() => setLogoMaker(null)}
        />
      )}
      {backupOpen && <BackupDialog show={show} act={act} focus={backupOpen.input} onClose={() => setBackupOpen(null)} />}
      {triggersOpen && <TriggersDialog show={show} act={act} onClose={() => setTriggersOpen(false)} />}
      {macrosOpen && <MacrosDialog show={show} act={act} onClose={() => setMacrosOpen(false)} />}
      {visualsOpen && <VisualsPage show={show} act={act} client={client} onClose={() => setVisualsOpen(false)} />}
      {libraryOpen && <LibraryDialog show={show} client={client} act={act} onClose={() => setLibraryOpen(false)} />}
      {outputsOpen && <OutputsDialog show={show} client={client} open={open} act={act} onClose={() => setOutputsOpen(false)} onError={fail} />}
    </div>
  );
}

/** Everything black at once. Needs a double-click so it is never pressed by accident. */
function PanicButton({ on, act }: { on: boolean; act: Act }) {
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!hint) return;
    const id = setTimeout(() => setHint(false), 1800);
    return () => clearTimeout(id);
  }, [hint]);
  return (
    <button
      type="button"
      className={`btn btn--panic${on ? ' is-on' : ''}`}
      aria-pressed={on}
      title={on ? 'Click to bring the screens back' : 'Double-click: everything black, monitor dims'}
      onClick={() => (on ? act({ type: 'panic', value: false }) : setHint(true))}
      onDoubleClick={() => !on && act({ type: 'panic', value: true })}
    >
      <OctagonAlert aria-hidden="true" />
      {on ? 'PANIC ON · click to undo' : hint ? 'Double-click to confirm' : 'PANIC'}
    </button>
  );
}

/**
 * Shares the height between the top (monitors, switch buttons and the card
 * under them) and the inputs and mixer, from what they need: the top gets
 * the larger of the monitors' natural height and the switch panel plus its
 * card, never so much that the inputs lose their room. Re-measured when the
 * window or what is shown changes.
 */
const onlyText = (nodes: NodeList) => {
  for (let i = 0; i < nodes.length; i++) if (nodes[i]!.nodeType !== Node.TEXT_NODE) return false;
  return true;
};

function useFitLayout() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const w = ref.current;
    if (!w) return;
    let last = '';
    const measure = () => {
      const H = w.clientHeight;
      const W = w.clientWidth;
      const centre = w.querySelector<HTMLElement>('.stage > .centre');
      if (!centre) {
        w.style.removeProperty('--stage-h');
        return;
      }
      const stage = centre.parentElement!;
      const sw = centre.querySelector<HTMLElement>('.switch');
      // Every card there (the one on air and the one in Next), with the gap between.
      const shown = [...centre.querySelectorAll<HTMLElement>('.centre__more > *')];
      const switchH = sw?.offsetHeight ?? 0;
      const cardH = shown.length ? shown.reduce((n, c, i) => n + c.scrollHeight + (i ? 10 : 0), 0) + 4 : 0;
      const col = sw?.offsetWidth || 262;
      // The monitors as they really are (not worked out from the window):
      // their width now, and the head and foot around each picture.
      const st = getComputedStyle(stage);
      const padV = parseFloat(st.paddingTop) + parseFloat(st.paddingBottom) || 20;
      const mons = [...stage.querySelectorAll<HTMLElement>(':scope > .mon')];
      const monW = mons.length ? Math.min(...mons.map((m) => m.offsetWidth)) : 0;
      let chrome = 64;
      if (mons[0]) {
        const parts = [...mons[0].children].filter((c) => !c.classList.contains('mon__fit') && getComputedStyle(c).position !== 'absolute');
        const gap = parseFloat(getComputedStyle(mons[0]).rowGap) || 0;
        // (and the label strip under the picture)
        const label = mons[0].querySelector<HTMLElement>('.mon__label')?.offsetHeight ?? 0;
        chrome = Math.ceil(parts.reduce((n, c) => n + (c as HTMLElement).offsetHeight, 0) + gap * parts.length + label);
      }
      if (`${chrome}px` !== w.style.getPropertyValue('--mon-chrome')) w.style.setProperty('--mon-chrome', `${chrome}px`);
      // How tall the top must be for the monitors to be as big as their
      // width allows, with the TAKE column `centreW` wide.
      const pics = !stage.classList.contains('stage--nopics');
      const monH = (centreW: number) => padV + chrome + (pics ? Math.max(0, monW + (centre.offsetWidth - centreW) / 2) * (9 / 16) : 0);
      // The inputs keep room for one whole row of tiles, their pictures the
      // screen's shape (never squeezed to a sliver), up to 42% of the window.
      const grid = w.querySelector<HTMLElement>('.inputs-area__grid');
      const tile = grid?.querySelector<HTMLElement>('.inputs > .tile');
      let tileRow = 0;
      if (grid && tile) {
        const above = [...grid.children]
          .filter((c) => !c.classList.contains('inputs') && getComputedStyle(c).position !== 'absolute')
          .reduce((n, c) => n + (c as HTMLElement).offsetHeight + (parseFloat(getComputedStyle(c).marginBottom) || 0), 0);
        const foot = tile.querySelector<HTMLElement>('.tile__foot')?.offsetHeight ?? 34;
        const area = grid.parentElement?.closest<HTMLElement>('.inputs-area');
        const pad = area ? (parseFloat(getComputedStyle(area).paddingTop) || 0) + (parseFloat(getComputedStyle(area).paddingBottom) || 0) : 16;
        const inner = grid.querySelector<HTMLElement>('.inputs');
        const innerPad = inner ? (parseFloat(getComputedStyle(inner).paddingTop) || 0) + (parseFloat(getComputedStyle(inner).paddingBottom) || 0) : 0;
        tileRow = Math.ceil(pad + 2 + above + innerPad + tile.offsetWidth * (9 / 16) + foot + 8);
      }
      const inputsMin = Math.max(Math.min(260, Math.max(150, H * 0.26)), Math.min(tileRow, H * 0.42));
      // The Pesukim panel (when out) sits above the inputs: they need its room too.
      const pesukim = w.querySelector<HTMLElement>('.control__pesukim')?.offsetHeight ?? 0;
      const room = H - inputsMin - pesukim;
      // The card (countdown, slides…) never makes the top taller than the
      // monitors need: it scrolls in the room there is. Only a short top
      // grows to show its first row.
      const cardMin = Math.min(cardH, 48);
      // Stacked: the card under the switch buttons (bigger monitors).
      const stacked = Math.max(monH(col), padV + switchH + (cardMin ? 10 + cardMin : 0));
      // Side by side: the card beside the switch buttons (shorter).
      // (the card column starts 28px down, level with the switch buttons)
      const side = Math.max(monH(col * 2 + 10), padV + Math.max(switchH, cardMin + 28));
      // (With no pictures, whichever is shorter: the inputs get the room.)
      const useSide = cardH > 0 && (stacked > room || !pics) && side < stacked;
      // Chosen by hand (Arrange the screen), or worked out from what is shown.
      const fixed = Number(w.dataset.stage);
      // (Never taller than the monitors can use: no empty band under them.)
      const natural = useSide ? side : stacked;
      const h = Math.round(Math.max(120, fixed ? Math.min(H * fixed, H - 120 - pesukim, natural) : Math.min(natural, room)));
      const key = `${h}|${useSide}|${fixed}|${pesukim}`;
      if (key !== last) {
        last = key;
        w.style.setProperty('--stage-h', `${h}px`);
        w.classList.toggle('is-side', useSide);
      }
      // On short windows the overlay buttons under the on-air monitor can
      // run below the top: the mixer starts under them, never over them.
      const ov = stage.querySelector<HTMLElement>('.mon--pgm .ovbar');
      const spill = ov ? Math.max(0, Math.ceil(ov.getBoundingClientRect().bottom - stage.getBoundingClientRect().bottom)) : 0;
      if (`${spill}px` !== w.style.getPropertyValue('--stage-spill')) w.style.setProperty('--stage-spill', `${spill}px`);
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(w);
    // A card comes or goes (countdown, slides, pesukim…): placed before the
    // screen is drawn, so it never shows in the wrong place first.
    // (Text put in place of text, like a clock ticking, moves nothing: the
    // check a few times a second below is enough for that. Measuring makes
    // the browser lay out the whole window, so not for every tick.)
    const mo =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver((records) => {
            if (records.some((r) => !onlyText(r.addedNodes) || !onlyText(r.removedNodes))) measure();
          });
    mo?.observe(w, { childList: true, subtree: true });
    // Cards that grow or shrink as they run: check a few times a second.
    const id = setInterval(() => document.hidden || measure(), 400);
    return () => {
      ro?.disconnect();
      mo?.disconnect();
      clearInterval(id);
    };
  }, []);
  return ref;
}

/** A part of the screen while arranging: drag it onto another (or click one, then the other) to swap them. */
function Arrange({
  group,
  part,
  label,
  picked,
  onPick,
  onDrop,
}: {
  group: 'top' | 'bottom';
  part: string;
  label: string;
  picked: string | null;
  onPick: (key: string) => void;
  onDrop: (from: string) => void;
}) {
  const key = `${group}:${part}`;
  const type = `application/x-lumora-${group}`;
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      className={`arr${picked === key ? ' is-picked' : ''}${over ? ' is-over' : ''}${picked && picked !== key && picked.startsWith(`${group}:`) ? ' is-target' : ''}`}
      draggable
      onClick={() => onPick(key)}
      onDragStart={(e) => {
        e.dataTransfer.setData(type, part);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(type)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const from = e.dataTransfer.getData(type);
        if (from) onDrop(from);
      }}
    >
      <span className="arr__label">⠿ {label}</span>
      <span className="arr__hint">{picked === key ? 'Now click where it should go' : 'Drag onto another part to swap them'}</span>
    </button>
  );
}

/** A divider to drag while arranging: the monitors' height, or the mixer's width. */
function Splitter({ dir, onMove, style }: { dir: 'row' | 'column'; onMove: (x: number, y: number) => void; style?: CSSProperties }) {
  return (
    <div
      className={`splitter splitter--${dir}`}
      style={style}
      role="separator"
      aria-orientation={dir === 'row' ? 'horizontal' : 'vertical'}
      title="Drag to change the size"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) onMove(e.clientX, e.clientY);
      }}
    >
      <i />
    </div>
  );
}

/** What to do while arranging, along the top. */
function ArrangeBar({ onDone }: { onDone: () => void }) {
  const layout = useLayout();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onDone();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onDone]);
  return (
    <div className="arrange-bar" role="toolbar" aria-label="Arrange the screen">
      <b>Arrange the screen</b>
      <span>Drag a part onto another to swap them, and drag the dividers to change the size.</span>
      <span className="arrange-bar__group">
        Presets
        {(['left', 'right', 'hidden'] as const).map((p) => (
          <button key={p} type="button" className="seg" aria-pressed={layout.presets === p} onClick={() => setLayout({ presets: p })}>
            {p === 'left' ? 'Left' : p === 'right' ? 'Right' : 'Hidden'}
          </button>
        ))}
      </span>
      <span className="arrange-bar__group" title="While the multiview is open on another screen, the Next and On air pictures are only there">
        Pictures
        <button type="button" className="seg" aria-pressed={layout.previews === 'here'} onClick={() => setLayout({ previews: 'here' })}>
          Here
        </button>
        <button type="button" className="seg" aria-pressed={layout.previews === 'multiview'} onClick={() => setLayout({ previews: 'multiview' })}>
          On the multiview
        </button>
      </span>
      <button type="button" className="btn" onClick={() => setLayout({ ...DEFAULT_LAYOUT })}>
        Reset
      </button>
      <button type="button" className="btn btn--primary" onClick={onDone}>
        Done
      </button>
    </div>
  );
}
