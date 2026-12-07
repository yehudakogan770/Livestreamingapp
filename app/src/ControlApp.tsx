// The control window: everything the operator works with. Loaded only in
// the control window (the output windows and the multiview never load it).

import { useEventFonts } from './engine/fonts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dataValues } from './engine/data';
import { listen } from '@tauri-apps/api/event';
import { appReady, baseName, createEngineClient, isInsideLumora, multiviewWasOpen, type EventFiles, type RemoteStatus } from './engine/client';
import { useShow } from './engine/useShow';
import type { ScreenId } from './engine/types/ScreenId';
import { TitleBar, type MenuItem, type Tool } from './components/TitleBar';
import { BrandMark } from './components/Logo';
import { AboutHost, openAbout } from './components/About';
import { CircleHelp, Layers, LibraryBig, ListChecks, Radio, Search, SquarePlus, Spotlight, Type } from 'lucide-react';
import { CommandPalette, menuEntries, showEntries } from './views/CommandPalette';
import { Gate, useAccess, useFeature } from './auth/Gate';
import { authOn } from './auth/config';
import { UpdateBar, checkForUpdates, goBackAVersion } from './components/UpdateBar';
import { jewishToolsOn, loadJewishTools, saveJewishTools, setAdminSeesAll } from './engine/jewishTools';
import { loadShowMouse, saveShowMouse } from './engine/outputMouse';
import { TEXT_SIZES, applyTextSize, loadTextSize, stepTextSize, type TextSize } from './components/textSize';
import { ScreenSelector } from './components/ScreenSelector';
import { ControlView } from './views/ControlView';
import { EventSetup } from './views/EventSetup';
import { MissingFilesDialog } from './views/MissingFilesDialog';
import { ZmanimDialog } from './views/ZmanimDialog';
import { ShabbosGuard } from './views/ShabbosGuard';
import { DataDialog, DataWatcher } from './views/DataDialog';
import { StreamDeckDialog, StreamDeckOffer, useDeck } from './streamdeck/StreamDeck';
import { barActions, defaultPesukim } from './engine/pesukim';
import { BroadcastProvider } from './broadcast/BroadcastContext';
import { setSetLook } from './visuals/sets';
import { useClicker } from './views/useClicker';
import { loadClicker, saveClicker } from './engine/clicker';
import { OverlayEditor } from './views/OverlayEditor';
import { sendCommand, useCommands, type Command } from './views/commands';
import { TEXT_TEMPLATES } from './engine/text';
import { ProblemStore, ProblemsProvider, useReportProblem } from './problems/problems';
import { visionPaused } from './engine/vision';
import { usePtzFollow } from './engine/ptzFollow';
import { useDeckPictures } from './engine/deckPictures';
import { SafeBoundary } from './components/SafeBoundary';
import { SoundProvider } from './audio/SoundContext';
import { StageContext } from './engine/CountdownContext';
import { openProblemReport, ReportingHost, useErrorReports } from './reports/ReportUI';
import { openSystemCheck, SystemCheckHost } from './syscheck/SystemCheck';
import { gatherTestFiles, openTestEvent, TestEventHost } from './testevent/host';
import { setTeamAccount } from './testevent/teamReports';
import { EngineSettingsHost, openEngineSettings } from './views/engineHost';
import { SeatFeed } from './seats/SeatFeed';
import { ProHardwareHost, openAtemSettings, openCardOutput } from './views/proHost';
import { lazyPart } from './components/lazyPart';
import { openTitler, TitlerHost } from './titler/LumoraTitler';
import { TitlerDataWatcher } from './titler/titlerData';
// Last: the base styles come after every other style (all windows share one
// stylesheet; this keeps its order as it was when the app was one part).
import './styles.css';
import { getCurrentWindow } from '@tauri-apps/api/window';

// Windows opened now and then: loaded the first time they open.
const BrandDialog = lazyPart(() => import('./views/BrandDialog').then((m) => m.BrandDialog));
const EventPageDialog = lazyPart(() => import('./views/EventPageDialog').then((m) => m.EventPageDialog));
const RemoteDialog = lazyPart(() => import('./views/RemoteDialog').then((m) => m.RemoteDialog));
const ControlApiDialog = lazyPart(() => import('./views/ControlApiDialog').then((m) => m.ControlApiDialog));
const CaptionsDialog = lazyPart(() => import('./captions/CaptionsDialog').then((m) => m.CaptionsDialog));
const SpeakersDialog = lazyPart(() => import('./views/SpeakersDialog').then((m) => m.SpeakersDialog));
const BroadcastDialog = lazyPart(() => import('./broadcast/BroadcastDialog').then((m) => m.BroadcastDialog));
const PeopleDialog = lazyPart(() => import('./auth/PeopleDialog').then((m) => m.PeopleDialog));
const SpeakerDialog = lazyPart(() => import('./views/SpeakerDialog').then((m) => m.SpeakerDialog));
const AccountDialog = lazyPart(() => import('./auth/AccountDialog').then((m) => m.AccountDialog));
const OperatorsDialog = lazyPart(() => import('./seats/OperatorsDialog').then((m) => m.OperatorsDialog));
const JoinRequestNote = lazyPart(() => import('./seats/OperatorsDialog').then((m) => m.JoinRequestNote));
const JoinDialog = lazyPart(() => import('./seats/JoinDialog').then((m) => m.JoinDialog));

export function Control() {
  const [problems] = useState(() => new ProblemStore());
  return (
    <Gate product="lumora">
      <ProblemsProvider store={problems}>
        <ControlApp />
      </ProblemsProvider>
      <ReportingHost product="Lumora" />
      <SystemCheckHost app="lumora" />
      <AboutHost app="lumora" />
    </Gate>
  );
}

function ControlApp() {
  const client = useMemo(createEngineClient, []);
  const { snapshot, error } = useShow(client);
  useEventFonts(snapshot?.show.event.brand.fonts, client);
  // Virtual sets follow the event's look.
  setSetLook(snapshot?.show.event.brand.accent ?? '#2f80ed', snapshot?.show.event.name ?? '');
  const [controlling, setControlling] = useState<ScreenId>('live');
  const select = useCallback((id: ScreenId) => setControlling(id), []);
  const show = snapshot?.show ?? null;
  // PTZ cameras with auto-framing on are steered from here.
  usePtzFollow(show, client);
  // The Stream Deck's input keys show each input's picture (drawn here with the Standard engine).
  useDeckPictures(show, client);
  // Once the event has loaded, the loading window gives way to this one.
  // (Or if it could not load: the window shows what went wrong.)
  const loaded = show !== null || !!error;
  useEffect(() => {
    if (loaded) appReady();
  }, [loaded]);
  useReportProblem(
    error
      ? {
          key: 'engine',
          level: 'error',
          title: 'Lumora’s engine is not answering',
          detail: error,
          fix: 'Close Lumora and open it again. The show is saved all the time, so it comes back as it was.',
        }
      : null,
  );
  // The event setup opens by itself until it has been answered once, and from the Event menu.
  const [setupOpen, setSetupOpen] = useState(false);
  const [eventPageOpen, setEventPageOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  // Signed in (when Lumora's sign-in is on): who, and the Lumora team's approvals.
  const { access, signOut } = useAccess();
  // The Lumora team's switches (Features): something in use stays on.
  const captionsFeature = useFeature('captions', !!show?.captions?.on);
  const reportFeature = useFeature('problem_reports');
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [zmanimOpen, setZmanimOpen] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [setupDismissed, setSetupDismissed] = useState(false);
  const showSetup = !!show && (setupOpen || (!show.event.setUp && !setupDismissed));
  const closeSetup = useCallback(() => {
    setSetupOpen(false);
    setSetupDismissed(true);
  }, []);
  const [files, setFiles] = useState<EventFiles>({ current: null, recent: [] });
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [textSize, setTextSize] = useState<TextSize>(loadTextSize);
  const [jewish, setJewish] = useState(loadJewishTools);
  const [reportsOn, toggleReports] = useErrorReports();
  useEffect(() => saveJewishTools(jewish), [jewish]);
  const [showMouse, setShowMouse] = useState(loadShowMouse);
  useEffect(() => saveShowMouse(showMouse), [showMouse]);
  useEffect(() => {
    void applyTextSize(textSize);
    // Fit (and every size) follows the window as it is resized or moved to another screen.
    let t: ReturnType<typeof setTimeout> | undefined;
    const again = () => {
      clearTimeout(t);
      t = setTimeout(() => void applyTextSize(textSize), 120);
    };
    window.addEventListener('resize', again);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', again);
    };
  }, [textSize]);
  // Find a command (Ctrl + K).
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Ctrl + / Ctrl − / Ctrl 0, like any app.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // F11: the control window fills the whole screen, and F11 again leaves it.
      if (e.key === 'F11' && !e.repeat && isInsideLumora()) {
        e.preventDefault();
        toggleControlFullScreen();
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      if ((e.key === 'k' || e.key === 'K') && !e.shiftKey && !e.altKey) setPaletteOpen((o) => !o);
      else if (e.key === '=' || e.key === '+') setTextSize((t) => stepTextSize(t, 1));
      else if (e.key === '-') setTextSize((t) => stepTextSize(t, -1));
      else if (e.key === '0') setTextSize('auto');
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => client.watchEventFiles(setFiles), [client]);
  const [remote, setRemote] = useState<RemoteStatus | null>(null);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const [apiOpen, setApiOpen] = useState(false);
  // Other computers running parts of this show, or this one joining another show.
  const [operatorsOpen, setOperatorsOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  // The speaker's clicker (slides from another device), and a presentation clicker on this computer.
  const [speakerOpen, setSpeakerOpen] = useState(false);
  const [clicker, setClicker] = useState(loadClicker);
  const changeClicker = useCallback((on: boolean) => {
    saveClicker(on);
    setClicker(on);
  }, []);
  useCommands(useCallback((c: Command) => c.type === 'speakerRemote' && setSpeakerOpen(true), []));
  // Lumora's Stream Deck buttons (offered once when a Stream Deck is found).
  const [deck, refreshDeck, setDeck] = useDeck();
  const [deckOpen, setDeckOpen] = useState(false);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const openBroadcast = useCallback(() => setBroadcastOpen(true), []);
  const [captionsOpen, setCaptionsOpen] = useState(false);
  const [speakersOpen, setSpeakersOpen] = useState(false);
  const [missingOpen, setMissingOpen] = useState(false);
  const [overlaysOpen, setOverlaysOpen] = useState(false);
  useEffect(() => client.watchRemote(setRemote), [client]);
  useReportProblem(
    remote?.enabled && remote.error
      ? {
          key: 'remote',
          level: 'warning',
          title: 'The phone remote could not start',
          detail: remote.error,
          fix: 'Turn it off and on again (Settings → Phone remote). If that does not help, restart the computer.',
          action: { label: 'Phone remote…', run: () => setRemoteOpen(true) },
        }
      : null,
  );
  // The safety net for background removal and auto-framing (see vision.ts).
  const [smartsPaused, setSmartsPaused] = useState(false);
  useEffect(() => {
    const id = setInterval(() => setSmartsPaused(visionPaused()), 2000);
    return () => clearInterval(id);
  }, []);
  useReportProblem(
    smartsPaused
      ? {
          key: 'vision:busy',
          level: 'warning',
          title: 'Background removal and auto-framing are paused: the computer is too busy',
          detail: 'So the show stays smooth, those pictures show as they are for now. Lumora tries again in 30 seconds.',
          fix: 'Use them on fewer cameras, close other programs, or use a computer with a stronger graphics card.',
        }
      : null,
  );
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);
  const fail = useCallback((e: unknown) => setNotice(e instanceof Error ? e.message : String(e)), []);
  useClicker(
    clicker,
    show,
    controlling,
    useCallback((a: Action) => void client.dispatch(a).catch(fail), [client, fail]),
  );
  const open = useCallback((path?: string) => void client.openEvent(path).then((ok) => ok && setSetupDismissed(true), fail), [client, fail]);
  const saveAs = useCallback(
    () => void client.saveEventAs().then((p) => p && setNotice(`Saved. Lumora keeps “${baseName(p)}” up to date from now on.`), fail),
    [client, fail],
  );
  // The multiview was open when Lumora closed: it opens again on its screen.
  useEffect(() => {
    if (client.live && multiviewWasOpen()) void client.openMultiview().catch(() => {});
  }, [client]);
  // An event opened (or Lumora started) with files that are not on this
  // computer (brought from another one): say which, once per event.
  const missingAsked = useRef<string | null>(null);
  useEffect(() => {
    if (!client.live || files.current === missingAsked.current) return;
    missingAsked.current = files.current;
    void client.missingMedia().then(
      (m) => m.length > 0 && setMissingOpen(true),
      () => {},
    );
  }, [client, files.current]);
  // An event file double-clicked in Windows: Lumora opens it (or says why not).
  useEffect(() => {
    if (!isInsideLumora()) return;
    const stops = [
      listen<string>('event-file-problem', (e) => fail(e.payload)),
      listen<string>('event-file-opened', (e) => {
        setSetupDismissed(true);
        setNotice(`Opened “${baseName(e.payload)}”.`);
      }),
    ];
    return () => stops.forEach((p) => void p.then((stop) => stop()));
  }, [fail]);
  // Back after a crash: say so once (the event and the screens are already back).
  useEffect(() => {
    void client
      .cameBack()
      .then(
        (screens) =>
          screens &&
          setNotice(
            screens.length
              ? 'Lumora closed unexpectedly and started again. Your event is back and the screens reopened.'
              : 'Lumora closed unexpectedly and started again. Your event is back.',
          ),
      )
      .catch(() => {});
  }, [client]);
  const collect = useCallback(
    () =>
      void client.collectEvent().then((c) => {
        if (!c) return;
        const files = c.copied === 1 ? '1 file' : `${c.copied} files`;
        const gone = c.missing.length ? ` ${c.missing.length === 1 ? '1 file was' : `${c.missing.length} files were`} not found.` : '';
        setNotice(`Collected the event and ${files} into “${baseName(c.event)}” and its media folder.${gone}`);
      }, fail),
    [client, fail],
  );
  // The Lumora team's account sees every tool, the Jewish ones too (set before anything asks).
  setAdminSeesAll(!!access?.admin);
  // Test event reports from the team's own account also go to the team.
  setTeamAccount(!!access?.admin);
  const jewishOn = jewishToolsOn(show, jewish);
  const menus = useMemo(() => {
    const event: MenuItem[] = [
      { label: 'Event setup…', onClick: () => setSetupOpen(true) },
      { label: 'Event look (branding)…', onClick: () => setBrandOpen(true) },
      { label: 'Event web page…', hint: 'A countdown, then the live video, at lumoraproduction.com', onClick: () => setEventPageOpen(true) },
      ...(jewishOn ? [{ label: 'Zmanim and Shabbos…', onClick: () => setZmanimOpen(true) }] : []),
      null,
      { label: 'New event', onClick: () => setConfirmNew(true) },
      { label: 'Open event…', onClick: () => open() },
      { label: files.current ? 'Save a copy as…' : 'Save event as…', onClick: saveAs },
      ...(client.live
        ? [
            { label: 'Collect event into a folder…', hint: 'Copies its videos, pictures and sounds too, to take it to another computer', onClick: collect },
            {
              label: 'Find missing files…',
              hint: 'Files the event uses that are not on this computer: link them again, settings kept',
              onClick: () => setMissingOpen(true),
            },
          ]
        : []),
    ];
    if (files.recent.length) {
      event.push(null);
      for (const r of files.recent)
        event.push({ label: `${r === files.current ? '● ' : ''}${baseName(r)}`, hint: r, onClick: () => open(r), disabled: r === files.current });
    }
    const phones = remote?.phones ?? 0;
    const settings: MenuItem[] = [
      { label: 'Recording and streaming…', onClick: openBroadcast },
      {
        label: `Speaker names…${show?.speakers?.on ? ' (on)' : ''}`,
        hint: 'Names come on by themselves when people talk',
        onClick: () => setSpeakersOpen(true),
      },
      ...(captionsFeature
        ? [
            {
              label: `Live captions…${show?.captions?.on ? ' (on)' : ''}`,
              hint: 'Write what is said for the stream’s viewers',
              onClick: () => setCaptionsOpen(true),
            },
          ]
        : []),
      {
        label: `Backup lineup…${show?.event.backup?.on === false ? ' (off)' : ''}`,
        hint: 'If the camera on air goes out, the next one in the lineup goes on air by itself',
        onClick: () => sendCommand({ type: 'backup' }),
      },
      {
        label: `Phone remote…${remote?.running ? (phones ? ` (${phones} connected)` : ' (on)') : ''}`,
        onClick: () => setRemoteOpen(true),
      },
      {
        label: 'Operators…',
        hint: 'Other computers on this network run graphics, the mixer, replay or cameras for this show',
        onClick: () => setOperatorsOpen(true),
      },
      {
        label: 'Join a show on this network…',
        hint: 'Run part of another computer’s show from this one',
        onClick: () => setJoinOpen(true),
      },
      {
        label: 'Control API (Companion, OSC, tally)…',
        hint: 'Stream Deck through Companion, X-keys, tally lights and show-control systems',
        onClick: () => setApiOpen(true),
      },
      {
        label: `${clicker ? '● ' : '    '}Presentation clicker controls the slideshow`,
        hint: 'A clicker plugged into this computer: Page Down next, Page Up back, B black',
        onClick: () => changeClicker(!clicker),
      },
      // Only on computers with the Stream Deck app.
      ...(deck.found
        ? [
            {
              label: 'Stream Deck…',
              hint: 'Lumora’s buttons for the Elgato Stream Deck',
              onClick: () => {
                refreshDeck();
                setDeckOpen(true);
              },
            },
          ]
        : []),
      { label: 'MIDI controller…', onClick: () => sendCommand({ type: 'midi' }) },
      {
        label: 'ATEM switcher…',
        hint: 'Connect a Blackmagic ATEM: switch it from Lumora, or follow its tally',
        onClick: openAtemSettings,
      },
      {
        label: 'Blackmagic program out…',
        hint: 'The Live Screen on a DeckLink or UltraStudio card’s SDI or HDMI output (Unified engine)',
        onClick: openCardOutput,
      },
      { label: 'Arrange the screen…', hint: 'Move the parts of this screen around and change their size', onClick: () => sendCommand({ type: 'arrange' }) },
      {
        label: 'Engine…',
        hint: 'Standard, or the Unified engine (beta): each camera opened once, every screen drawn once on the graphics card',
        onClick: openEngineSettings,
      },
      {
        label: 'Run a test event…',
        hint: 'Lumora runs a whole event by itself and tells you if this computer is ready (your event is kept safe)',
        onClick: openTestEvent,
      },
      ...(isInsideLumora()
        ? [
            {
              label: 'Gather test files for help…',
              hint: 'The newest test reports, the screen recording and Lumora’s log, in one zip on your Desktop',
              onClick: gatherTestFiles,
            },
          ]
        : []),
      ...(access
        ? [
            null,
            ...(access.admin ? [{ label: 'People and approvals…', hint: 'Approve new accounts, or turn access off', onClick: () => setPeopleOpen(true) }] : []),
            { label: 'My account…', hint: 'Your name, password and two-step sign-in', onClick: () => setAccountOpen(true) },
            { label: `Sign out (${access.email})`, onClick: signOut },
          ]
        : []),
      null,
      ...(isInsideLumora() ? [{ label: 'Full screen (F11)', onClick: toggleControlFullScreen }] : []),
      ...TEXT_SIZES.map((t) => ({ label: `${t.id === textSize ? '● ' : '    '}Text size: ${t.name}`, onClick: () => setTextSize(t.id) })),
      null,
      {
        label: `${jewish || access?.admin ? '● ' : '    '}Jewish event tools`,
        hint: access?.admin
          ? '12 Pesukim, Tanach & Tehillim, the Hebrew date and zmanim (always shown for the Lumora team’s account)'
          : '12 Pesukim, Tanach & Tehillim, the Hebrew date and zmanim (hidden when off)',
        onClick: () => setJewish((j) => !j),
      },
      {
        label: `${showMouse ? '● ' : '    '}Show the mouse on the screens`,
        hint: 'Off: the pointer is never seen on the Live Screen, Back Screen or Monitor. On: it shows while the mouse moves, to press a web page’s buttons there',
        onClick: () => setShowMouse((h) => !h),
      },
      {
        label: `${reportsOn ? '● ' : '    '}Send anonymous error reports`,
        hint: 'When something goes wrong, the error and the last log lines go to the Lumora team (never your show, files, keys or passwords)',
        onClick: toggleReports,
      },
    ];
    // 12 Pesukim: line one up in Next (making one if there is none); the card has the rest.
    const screen = controlling === 'monitor' ? 'live' : controlling;
    const pesukim = show?.sources.filter((x) => x.kind.type === 'pesukim') ?? [];
    const putInNext = (id: string) => void client.dispatch({ type: 'setPreview', screen, sourceId: id }).catch(fail);
    // The 12 Pesukim go as a bar over the Live screen (an overlay), so the camera stays on.
    const runAll = async (acts: Action[]) => {
      for (const x of acts) await client.dispatch(x);
    };
    const barOn = (id: string, onAir: boolean) => void runAll(barActions(show!, id, screen, onAir)).catch(fail);
    const pesukimMenu: MenuItem[] = pesukim.length
      ? pesukim.flatMap((x) => {
          const ch = show!.overlays.findIndex((o) => o.sourceId === x.id);
          const on = ch >= 0 && show!.overlays[ch]!.on;
          const name = pesukim.length > 1 ? ` (${x.name})` : '';
          return [
            on
              ? {
                  label: `Take the Pesukim bar off${name}`,
                  onClick: () => void client.dispatch({ type: 'setOverlayOn', channel: ch, value: false }).catch(fail),
                }
              : { label: `Show the Pesukim bar on the screen${name}`, onClick: () => barOn(x.id, true) },
            { label: `Get the Pesukim bar ready in Next${name}`, onClick: () => barOn(x.id, false) },
          ];
        })
      : [
          {
            label: 'Add the 12 Pesukim bar (ready in Next)',
            onClick: () => {
              const id = `pesukim-${Date.now().toString(36)}`;
              void client
                .dispatch({ type: 'addSource', source: { id, name: '12 Pesukim', kind: { type: 'pesukim', ...defaultPesukim() } } })
                .then(async () => {
                  const fresh = await client.getShow();
                  await runAll(barActions(fresh.show, id, screen, false));
                })
                .catch(fail);
            },
          },
        ];
    const overlays: MenuItem[] = [
      { label: 'Set up overlays…', onClick: () => setOverlaysOpen(true) },
      { label: 'Titler…', hint: 'Design animated lower thirds, bugs, tickers, scoreboards and cards', onClick: () => openTitler(null) },
      { label: 'Add a Titler graphic…', onClick: () => sendCommand({ type: 'addInput', kind: 'titler' }) },
      {
        label: 'Take every overlay off',
        onClick: () => void client.dispatch({ type: 'overlaysOff' }).catch(fail),
        disabled: !show?.overlays.some((o) => o.on),
      },
    ];
    const inputs: MenuItem[] = [
      { label: 'Add input…', onClick: () => sendCommand({ type: 'addInput' }) },
      { label: '3D logo maker…', onClick: () => sendCommand({ type: 'logoMaker' }) },
      // The 12 Pesukim (only with the Jewish event tools on).
      ...(jewishOn ? [null, ...pesukimMenu] : []),
    ];
    const text: MenuItem[] = [
      ...TEXT_TEMPLATES.map((t, i) => ({
        label: `Add a ${t.name.toLowerCase()}…`,
        hint: t.hint,
        onClick: () => sendCommand({ type: 'addInput', kind: 'text', template: i }),
      })),
      null,
      { label: 'Titler…', hint: 'Design animated titles in Lumora Titler (opens in its own window)', onClick: () => openTitler(null) },
      { label: 'Add a Titler graphic…', onClick: () => sendCommand({ type: 'addInput', kind: 'titler' }) },
      null,
      { label: 'Live chat and audience questions…', onClick: () => sendCommand({ type: 'chat' }) },
      {
        label: 'Data file (spreadsheet)…',
        hint: 'Titles and scoreboards take their words from a CSV file or a Google Sheet',
        onClick: () => setDataOpen(true),
      },
    ];
    const slides = show?.sources.filter((x) => x.kind.type === 'slideshow') ?? [];
    const slideshow: MenuItem[] = [
      { label: 'Add a slideshow…', onClick: () => sendCommand({ type: 'addInput', kind: 'slideshow' }) },
      {
        label: `Let the speaker change slides…${remote?.speaker?.devices.some((d) => d.speaker) ? ' (connected)' : ''}`,
        hint: 'A phone, tablet or laptop changes the slides, and nothing else',
        onClick: () => setSpeakerOpen(true),
      },
      {
        label: `${clicker ? '● ' : '    '}Presentation clicker controls the slideshow`,
        hint: 'A clicker plugged into this computer: Page Down next, Page Up back, B black',
        onClick: () => changeClicker(!clicker),
      },
      ...(slides.length ? [null, ...slides.map((x) => ({ label: `Put “${x.name}” in Next`, onClick: () => putInNext(x.id) }))] : []),
    ];
    const timers = show?.sources.filter((x) => x.kind.type === 'countdown') ?? [];
    const timer: MenuItem[] = [
      { label: 'Add a countdown…', onClick: () => sendCommand({ type: 'addInput', kind: 'countdown' }) },
      ...(timers.length ? [null, ...timers.map((x) => ({ label: `Put “${x.name}” in Next`, onClick: () => putInNext(x.id) }))] : []),
    ];
    const presets: MenuItem[] = [
      { label: 'Add a preset…', onClick: () => sendCommand({ type: 'addPreset' }) },
      { label: 'Next preset', onClick: () => void client.dispatch({ type: 'nextPreset' }).catch(fail), disabled: !show?.presets.length },
      { label: 'Previous preset', onClick: () => void client.dispatch({ type: 'previousPreset' }).catch(fail), disabled: !show?.presets.length },
    ];
    const run = show?.run;
    const cues: MenuItem[] = [
      { label: 'Run of show…', onClick: () => sendCommand({ type: 'runOfShow' }) },
      { label: 'Triggers (when this happens, do that)…', onClick: () => sendCommand({ type: 'triggers' }) },
      { label: 'Macros (several steps with one button)…', onClick: () => sendCommand({ type: 'macros' }) },
      { label: 'Next cue (N)', onClick: () => void client.dispatch({ type: 'nextCue' }).catch(fail), disabled: !run?.cues.length },
      run?.running
        ? { label: run.paused ? 'Carry on' : 'Hold the show', onClick: () => void client.dispatch({ type: 'pauseShow', value: !run.paused }).catch(fail) }
        : {
            label: 'Start the show',
            onClick: () => void client.dispatch({ type: 'startShow', utcOffsetMin: -new Date().getTimezoneOffset() }).catch(fail),
            disabled: !run?.cues.length,
          },
    ];
    const vis = show?.visuals;
    const visuals: MenuItem[] = [
      { label: 'Stage visuals…', onClick: () => sendCommand({ type: 'visuals' }) },
      null,
      { label: 'Next scene', onClick: () => void client.dispatch({ type: 'visualsStep', step: 1 }).catch(fail) },
      { label: 'One flash', onClick: () => void client.dispatch({ type: 'visualsFlash' }).catch(fail) },
      {
        label: vis?.blackout ? 'Bring the visuals back' : 'Visuals to black',
        onClick: () => void client.dispatch({ type: 'updateVisuals', patch: { blackout: !vis?.blackout } }).catch(fail),
      },
    ];
    const help: MenuItem[] = [
      { label: 'How to use Lumora', onClick: () => sendCommand({ type: 'help' }) },
      { label: 'Keyboard shortcuts', onClick: () => sendCommand({ type: 'shortcuts' }) },
      { label: 'Check for updates…', onClick: checkForUpdates },
      { label: 'Go back to the previous version…', onClick: goBackAVersion },
      { label: 'Check this computer…', hint: 'Can this computer handle a live event?', onClick: openSystemCheck },
      null,
      ...(reportFeature ? [{ label: 'Report a problem…', hint: 'Tell the Lumora team what went wrong', onClick: openProblemReport }, null] : []),
      { label: 'About Lumora', onClick: openAbout },
    ];
    return {
      Event: event,
      Presets: presets,
      Cues: cues,
      Library: [{ label: 'Open the library…', onClick: () => sendCommand({ type: 'library' }) }],
      Inputs: inputs,
      Overlays: overlays,
      Text: text,
      Slideshow: slideshow,
      Timer: timer,
      Visuals: visuals,
      Settings: settings,
      Help: help,
    };
  }, [
    files,
    open,
    saveAs,
    collect,
    textSize,
    jewish,
    showMouse,
    jewishOn,
    reportsOn,
    toggleReports,
    captionsFeature,
    reportFeature,
    show?.captions?.on,
    access,
    signOut,
    remote,
    refreshDeck,
    deck.found,
    openBroadcast,
    show?.sources,
    show?.overlays,
    show?.presets.length,
    show?.run,
    show?.visuals,
    show?.event.backup?.on,
    controlling,
    client,
    fail,
    clicker,
    changeClicker,
  ]);

  // Quick actions on the right of the title bar (the same as their menu items).
  const tools = useMemo<Tool[]>(
    () => [
      { icon: SquarePlus, label: 'Add input', onClick: () => sendCommand({ type: 'addInput' }) },
      { icon: Type, label: 'Add a lower third', onClick: () => sendCommand({ type: 'addInput', kind: 'text', template: 0 }) },
      { icon: Layers, label: 'Set up overlays', onClick: () => setOverlaysOpen(true) },
      null,
      { icon: ListChecks, label: 'Run of show', onClick: () => sendCommand({ type: 'runOfShow' }) },
      { icon: LibraryBig, label: 'Library', onClick: () => sendCommand({ type: 'library' }) },
      { icon: Spotlight, label: 'Stage visuals', onClick: () => sendCommand({ type: 'visuals' }) },
      null,
      { icon: Radio, label: 'Recording and streaming settings', onClick: openBroadcast },
      { icon: CircleHelp, label: 'How to use Lumora', onClick: () => sendCommand({ type: 'help' }) },
      { icon: Search, label: 'Find a command (Ctrl+K)', onClick: () => setPaletteOpen(true) },
    ],
    [openBroadcast],
  );

  return (
    <div className="app">
      <TitleBar
        controlling={controlling}
        tools={show ? tools : []}
        eventName={[show?.event.name, files.current ? baseName(files.current) : show ? 'not saved to a file' : ''].filter(Boolean).join(' · ')}
        menus={menus}
      />
      <ScreenSelector show={show} selected={controlling} onSelect={select} />
      <main className="workarea">
        {show ? (
          <SafeBoundary audience={false}>
            <SoundProvider show={show} client={client}>
              <StageContext.Provider
                value={{
                  event: show.event,
                  mediaUrl: (p) => client.mediaUrl(p),
                  sources: show.sources,
                  visuals: show.visuals,
                  data: dataValues(show.data),
                  screens: show.screens,
                }}
              >
                <BroadcastProvider show={show} client={client}>
                  <ControlView show={show} screen={controlling} client={client} onBroadcastSettings={openBroadcast} />
                  <ShabbosGuard show={show} />
                  <TitlerHost client={client} show={show} />
                  <DataWatcher show={show} client={client} />
                  <TitlerDataWatcher show={show} client={client} />
                  <TestEventHost show={show} client={client} />
                  <EngineSettingsHost />
                  {client.live && <SeatFeed />}
                  <ProHardwareHost sources={show.sources} />
                  {broadcastOpen && <BroadcastDialog client={client} onClose={() => setBroadcastOpen(false)} />}
                  {speakersOpen && <SpeakersDialog show={show} client={client} onClose={() => setSpeakersOpen(false)} />}
                  {missingOpen && <MissingFilesDialog show={show} client={client} onClose={() => setMissingOpen(false)} />}
                  {captionsOpen && (
                    <CaptionsDialog
                      show={show}
                      client={client}
                      onClose={() => setCaptionsOpen(false)}
                      onStreamSettings={() => {
                        setCaptionsOpen(false);
                        setBroadcastOpen(true);
                      }}
                    />
                  )}
                  {overlaysOpen && (
                    <OverlayEditor
                      show={show}
                      channel={0}
                      client={client}
                      act={(a) => void client.dispatch(a).catch(fail)}
                      onClose={() => setOverlaysOpen(false)}
                    />
                  )}
                </BroadcastProvider>
              </StageContext.Provider>
            </SoundProvider>
          </SafeBoundary>
        ) : (
          <div className="loading">
            <BrandMark size={40} />
            <span>{error ? `The engine did not answer: ${error}` : 'Starting…'}</span>
          </div>
        )}
      </main>
      {showSetup && show && (
        <StageContext.Provider
          value={{
            event: show.event,
            mediaUrl: (p) => client.mediaUrl(p),
            sources: show.sources,
            visuals: show.visuals,
            data: dataValues(show.data),
            screens: show.screens,
          }}
        >
          <EventSetup show={show} client={client} onClose={closeSetup} onError={(e) => console.error('Lumora: event setup', e)} />
        </StageContext.Provider>
      )}
      {paletteOpen && show && (
        <CommandPalette
          entries={[...menuEntries(menus), ...showEntries(show, controlling, (a) => void client.dispatch(a).catch(fail))]}
          onClose={() => setPaletteOpen(false)}
        />
      )}
      {dataOpen && show && <DataDialog show={show} client={client} onClose={() => setDataOpen(false)} />}
      {zmanimOpen && show && <ZmanimDialog show={show} act={(a) => void client.dispatch(a).catch(fail)} onClose={() => setZmanimOpen(false)} />}
      <UpdateBar />
      {peopleOpen && <PeopleDialog onClose={() => setPeopleOpen(false)} />}
      {accountOpen && access && <AccountDialog access={access} onClose={() => setAccountOpen(false)} />}
      {brandOpen && show && <BrandDialog show={show} client={client} onClose={() => setBrandOpen(false)} />}
      {eventPageOpen && show && <EventPageDialog show={show} client={client} signedIn={authOn() && !!access} onClose={() => setEventPageOpen(false)} />}
      {apiOpen && <ControlApiDialog onClose={() => setApiOpen(false)} />}
      {operatorsOpen && <OperatorsDialog onClose={() => setOperatorsOpen(false)} />}
      {joinOpen && <JoinDialog onClose={() => setJoinOpen(false)} />}
      {client.live && !operatorsOpen && <JoinRequestNote onOpen={() => setOperatorsOpen(true)} />}
      {remoteOpen && remote && <RemoteDialog client={client} status={remote} onClose={() => setRemoteOpen(false)} />}
      {speakerOpen && remote && (
        <SpeakerDialog client={client} status={remote} clicker={clicker} onClicker={changeClicker} onClose={() => setSpeakerOpen(false)} />
      )}
      <StreamDeckOffer status={deck} onChange={setDeck} />
      {deckOpen && (
        <StreamDeckDialog
          status={deck}
          remote={remote}
          onChange={setDeck}
          onRemote={() => {
            setDeckOpen(false);
            setRemoteOpen(true);
          }}
          onClose={() => setDeckOpen(false)}
        />
      )}
      {confirmNew && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="New event">
          <div className="modal__box confirm">
            <header className="modal__head">
              <h2>Start a new event?</h2>
            </header>
            <p className="confirm__text">
              {files.current
                ? `“${baseName(files.current)}” is saved and can be opened again from Event → recent.`
                : 'This event has not been saved to a file, so it will be gone. Use “Save event as…” first to keep it.'}
            </p>
            <footer className="modal__foot">
              <button type="button" className="btn" onClick={() => setConfirmNew(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  setConfirmNew(false);
                  setSetupDismissed(false);
                  void client.newEvent().catch(fail);
                }}
              >
                Start a new event
              </button>
            </footer>
          </div>
        </div>
      )}
      {notice && (
        <div className="app-notice" role="status">
          {notice}
        </div>
      )}
      {!client.live && (
        <div className="demo-flag" data-testid="engine-status" title="Opened in a browser: changes are not saved">
          browser demo
        </div>
      )}
    </div>
  );
}

/** The control window fills the screen, or leaves full screen. */
function toggleControlFullScreen() {
  const w = getCurrentWindow();
  void w.isFullscreen().then((f) => w.setFullscreen(!f));
}
