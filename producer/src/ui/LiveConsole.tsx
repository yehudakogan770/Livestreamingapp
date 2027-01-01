// Play live's panel, the keyboard's buttons beside the section buttons, in
// four tabs that fit a phone as well as a computer:
//   Play    Sync Start, Sync Stop, Fade In/Out, Tap Tempo, Sustain; One Touch
//           Setting 1–4, OTS Link and Memory.
//   Voices  Right 1, Right 2 and Left: on or off, sound, volume, octave.
//   Memory  Registration Memory 1–8 (with Memory) and the set list.
//   Setup   Split point (from a list or the keys), Full Keyboard, Chord Fingering.
//   Pads    The style's four Multi Pads and Stop (ui/MultiPads.tsx makes them).
// Practice (ui/Practice.tsx) opens from the Play tab.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { LivePart, LiveVoice, SectionId, Style } from '../model';
import { FINGERINGS, FINGERING_NAMES, LIVE_PARTS, LIVE_PART_NAMES, OTS_COUNT, REGISTRATION_COUNT, liveSetupOf } from '../model';
import { change, getState, setLive, setLivePanel, setUi, toast, openStyle } from '../store/state';
import { listStyles, loadStyle, type StyleSummary } from '../store/library';
import { getSetList, moveInSetList, setSetList, stepSetList, useSetList } from '../store/setlist';
import { transport, type Position } from '../play/transport';
import { catchNextKey, catchingKey, hands, onKeys } from '../play/input';
import { canSyncStop, yamahaName } from '../play/live';
import { recallOts, recallRegistration, storeOts, storeRegistration, voicesLabel } from '../play/panel';
import { FINGERING_HINTS } from '../theory/fingering';
import { DEFAULT_SMART, SMART_TYPES, SMART_TYPE_NAMES, type SmartChordSettings, type SmartType } from '../theory/smartChord';
import { NOTE_NAMES } from '../theory/chords';
import { SoundPicker, soundName } from './SoundPicker';
import { Dialog } from './Dialog';
import { tap } from './tempo';
import { ArpSwitch } from './Helpers';
import { DEFAULT_ARP } from '../theory/arp';
import { arpSettingsChanged } from '../play/input';
import { LivePads } from './MultiPads';
import { openDialog } from './dialogs';
import { LooperButtons, LooperSetup } from './Looper';
import { useFollow } from './TopBar';

export type Tab = 'play' | 'voices' | 'memory' | 'setup' | 'pads';
const TABS: [Tab, string][] = [
  ['play', 'Play'],
  ['voices', 'Voices'],
  ['memory', 'Memory'],
  ['pads', 'Pads'],
  ['setup', 'Setup'],
];
const TAB_KEY = 'lumora.producer.liveTab';

let handsVersion = 0;
const handsSub = (l: () => void) => {
  const a = hands.subscribe(() => {
    handsVersion++;
    l();
  });
  const b = onKeys(() => {
    handsVersion++;
    l();
  });
  return () => {
    a();
    b();
  };
};
/** Re-render when the hands change (sustain, sync start) or a key is caught. */
function useHands() {
  useSyncExternalStore(handsSub, () => handsVersion);
  return hands;
}

/** Memory armed: the next One Touch Setting or Registration button stores the panel. */
let memoryArmed = false;
const memoryListeners = new Set<() => void>();
function setMemory(on: boolean) {
  memoryArmed = on;
  for (const l of memoryListeners) l();
}
function useMemory(): boolean {
  return useSyncExternalStore(
    (l) => {
      memoryListeners.add(l);
      return () => memoryListeners.delete(l);
    },
    () => memoryArmed,
  );
}

function MemoryButton({ wide = false }: { wide?: boolean }) {
  const armed = useMemory();
  return (
    <button
      className={wide ? 'btn lc__btn lc__memory lc__w6' : 'btn lc__btn lc__memory'}
      aria-pressed={armed}
      title="Memory: then press a One Touch Setting or Registration button to store the panel in it"
      onClick={() => setMemory(!armed)}
    >
      {armed ? 'Store in…' : 'Memory'}
    </button>
  );
}

/** Call up One Touch Setting `n` (0–3): its voices on the panel, and Sync Start waiting (as the keyboard does). */
export function callOts(n: number) {
  const s = getState().style;
  if (!s) return;
  const setup = liveSetupOf(s);
  if (!setup.ots[n]) return;
  setLive((l) => recallOts(l, n), 'ots');
  if (!transport.isPlaying()) hands.setSyncStart(true);
}

function PlayTab({ style, pos, startMain }: { style: Style; pos: Position; startMain: () => void }) {
  const h = useHands();
  const armed = useMemory();
  const follow = useFollow();
  const setup = liveSetupOf(style);
  const taps = useRef<number[]>([]);
  const tapStart = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(tapStart.current), []);
  const playing = pos.state !== 'stopped';
  const waiting = h.syncStart || (h.syncStop && !playing);
  const onTap = () => {
    const r = tap(taps.current, performance.now());
    taps.current = r.taps;
    if (r.tempo !== null) change((s) => ({ ...s, tempo: r.tempo! }), 'tempo');
    // Stopped: a bar of taps starts the style on the next beat, as the keyboard's Tap Tempo does.
    if (!transport.isPlaying() && r.taps.length >= style.beatsPerBar && r.tempo !== null) {
      taps.current = [];
      clearTimeout(tapStart.current);
      tapStart.current = setTimeout(startMain, 60000 / r.tempo);
    }
  };
  const ots = (n: number) => {
    if (armed) {
      setLive((l) => storeOts(l, n));
      setMemory(false);
      toast(`Voices stored in One Touch Setting ${n + 1}.`);
      return;
    }
    callOts(n);
  };
  return (
    <div className="lc__play">
      <div className="lc__row lc__grid">
        <button
          className="btn lc__btn lc__w3"
          aria-pressed={waiting}
          title="Sync Start: the style starts with your first left-hand chord"
          onClick={() => {
            if (playing) {
              // As on the keyboard: pressed while playing, the style stops and waits.
              transport.stop();
              h.setSyncStart(true);
            } else h.setSyncStart(!h.syncStart);
          }}
        >
          Sync Start
        </button>
        <button
          className="btn lc__btn lc__w3"
          aria-pressed={h.syncStop}
          disabled={!canSyncStop(setup.panel)}
          title={
            canSyncStop(setup.panel)
              ? 'Sync Stop: the style plays while your left hand holds a chord'
              : 'Sync Stop needs a split keyboard (not AI Full Keyboard)'
          }
          onClick={() => h.setSyncStop(!h.syncStop)}
        >
          Sync Stop
        </button>
        <button
          className="btn lc__btn lc__w3 lc__late"
          aria-pressed={pos.fade !== null}
          title={playing ? 'Fade out over five seconds, then stop' : 'Fade in: the next start fades in over five seconds'}
          onClick={() => transport.fadeButton()}
        >
          {pos.fade === 'out' ? 'Fading out' : pos.fade === 'in' ? 'Fading in' : playing ? 'Fade Out' : 'Fade In'}
        </button>
        <button
          className="btn lc__btn lc__w3 lc__late"
          onClick={onTap}
          disabled={follow.on}
          title={follow.on ? "The tempo follows the keyboard's MIDI clock" : 'Tap Tempo: tap the beat. While stopped, a bar of taps starts the style.'}
        >
          {follow.on ? 'Keyboard' : 'Tap'} <span className="lc__num">{style.tempo}</span>
        </button>
        <button
          className="btn lc__btn lc__w3"
          aria-pressed={h.sustaining()}
          title="Sustain for the right hand (a sustain pedal plugged in works too)"
          onClick={() => h.setSustainButton(!h.sustainButton)}
        >
          Sustain
        </button>
        <button
          className="btn lc__btn lc__w3 lc__late"
          onClick={() => openDialog({ kind: 'practice' })}
          title="Practice chords: the chord to play next, where the left hand plays it, and a score"
        >
          Practice…
        </button>
        <LooperButtons playing={playing} />
      </div>
      <div className="lc__row lc__grid" role="group" aria-label="One Touch Setting">
        {Array.from({ length: OTS_COUNT }, (_, n) => {
          const o = setup.ots[n];
          return (
            <button
              key={n}
              className="btn lc__btn lc__ots lc__w3"
              data-empty={!o}
              disabled={!o && !armed}
              title={
                o ? `One Touch Setting ${n + 1}: ${voicesLabel(o, soundName)}` : `One Touch Setting ${n + 1}: empty (Memory, then ${n + 1}, stores the voices)`
              }
              onClick={() => ots(n)}
            >
              OTS {n + 1}
            </button>
          );
        })}
        <button
          className="btn lc__btn lc__w6"
          aria-pressed={setup.panel.otsLink}
          title="OTS Link: Main A–D call up One Touch Setting 1–4"
          onClick={() => setLivePanel({ otsLink: !setup.panel.otsLink })}
        >
          OTS Link
        </button>
        <MemoryButton wide />
      </div>
    </div>
  );
}

function VoiceRow({ part, v }: { part: LivePart; v: LiveVoice }) {
  const [picking, setPicking] = useState(false);
  const set = (patch: Partial<LiveVoice>, merge?: string) => setLive((l) => ({ ...l, panel: { ...l.panel, [part]: { ...l.panel[part], ...patch } } }), merge);
  return (
    <div className="lc__voice" data-on={v.on}>
      <button className="btn lc__btn lc__part" aria-pressed={v.on} onClick={() => set({ on: !v.on })} title={`${LIVE_PART_NAMES[part]} on or off`}>
        {LIVE_PART_NAMES[part]}
      </button>
      <button className="btn lc__btn lc__sound" onClick={() => setPicking(true)} title={`Choose the ${LIVE_PART_NAMES[part]} voice`}>
        {soundName(v.voice)}
      </button>
      <input
        className="lc__vol"
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={v.volume}
        aria-label={`${LIVE_PART_NAMES[part]} volume`}
        data-learn={`live.${part}.volume`}
        onChange={(e) => set({ volume: Number(e.target.value) }, `vol-${part}`)}
      />
      <span className="lc__oct" role="group" aria-label={`${LIVE_PART_NAMES[part]} octave`}>
        <button className="btn lc__btn" disabled={v.octave <= -2} aria-label="Octave down" onClick={() => set({ octave: v.octave - 1 })}>
          −
        </button>
        <span className="lc__num" title="Octave">
          {v.octave > 0 ? `+${v.octave}` : v.octave}
        </span>
        <button className="btn lc__btn" disabled={v.octave >= 2} aria-label="Octave up" onClick={() => set({ octave: v.octave + 1 })}>
          +
        </button>
      </span>
      {picking && <SoundPicker value={v.voice} drums={false} onPick={(id) => set({ voice: id, on: true })} onClose={() => setPicking(false)} />}
    </div>
  );
}

function VoicesTab({ style }: { style: Style }) {
  const panel = liveSetupOf(style).panel;
  return (
    <div className="lc__voices">
      {LIVE_PARTS.map((p) => (
        <VoiceRow key={p} part={p} v={panel[p]} />
      ))}
    </div>
  );
}

/** Call up Registration Memory `n` (0–7): the panel, the tempo and the Main. */
function callRegistration(n: number) {
  const s = getState().style;
  if (!s) return;
  const r = recallRegistration(liveSetupOf(s), n);
  if (!r) return;
  change((st) => ({ ...st, live: r.setup, tempo: r.registration.tempo }));
  const sec = r.registration.section;
  if (!s.sections[sec]) return;
  if (transport.isPlaying()) transport.queue(sec);
  else {
    setUi({ section: sec });
    transport.setMain(sec);
  }
}

function SetListBar({ style }: { style: Style }) {
  const ids = useSetList();
  const [editing, setEditing] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    void listStyles()
      .then((l) => live && setNames(Object.fromEntries(l.map((x) => [x.id, x.name]))))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [editing, ids.length]);
  const go = async (step: number) => {
    const id = stepSetList(ids, style.id, step);
    if (!id) return;
    const s = await loadStyle(id);
    if (!s) {
      toast('That style is no longer in the library.');
      return;
    }
    transport.stop();
    openStyle(s);
    setUi({ view: 'live' });
  };
  const at = ids.indexOf(style.id);
  return (
    <div className="lc__setlist">
      <span className="lc__label">Set list</span>
      <div className="lc__row lc__row--set">
        <button className="btn lc__btn" disabled={!stepSetList(ids, style.id, -1)} onClick={() => void go(-1)} title={`Previous style in the set list`}>
          Previous
        </button>
        <span className="lc__setnow" title={at >= 0 ? `${at + 1} of ${ids.length}` : undefined}>
          {ids.length === 0 ? 'No set list yet' : at >= 0 ? `${at + 1} / ${ids.length}  ${style.name}` : 'Not in the list'}
        </span>
        <button className="btn lc__btn" disabled={!stepSetList(ids, style.id, 1)} onClick={() => void go(1)} title={`Next style in the set list`}>
          Next
        </button>
        <button className="btn lc__btn" onClick={() => setEditing(true)}>
          Edit
        </button>
      </div>
      {editing && <SetListDialog current={style} names={names} onClose={() => setEditing(false)} />}
    </div>
  );
}

function SetListDialog({ current, names, onClose }: { current: Style; names: Record<string, string>; onClose: () => void }) {
  const ids = useSetList();
  const [all, setAll] = useState<StyleSummary[]>([]);
  useEffect(() => {
    void listStyles()
      .then(setAll)
      .catch(() => setAll([]));
  }, []);
  const name = (id: string) => names[id] ?? all.find((s) => s.id === id)?.name ?? (id === current.id ? current.name : 'Style');
  const others = all.filter((s) => !ids.includes(s.id));
  return (
    <Dialog label="Set list" onClose={onClose} style={{ width: 'min(520px, calc(100vw - 32px))' }}>
      <h2>Set list</h2>
      <p className="hint">The styles of the show, in order. Previous and Next on the Memory tab go through them.</p>
      <ol className="lc__setitems">
        {ids.map((id, i) => (
          <li key={id} className="lc__setitem">
            <span className="lc__setname">{name(id)}</span>
            <button className="btn btn--small" aria-label={`Move ${name(id)} up`} disabled={i === 0} onClick={() => setSetList(moveInSetList(ids, i, i - 1))}>
              Up
            </button>
            <button
              className="btn btn--small"
              aria-label={`Move ${name(id)} down`}
              disabled={i === ids.length - 1}
              onClick={() => setSetList(moveInSetList(ids, i, i + 1))}
            >
              Down
            </button>
            <button className="btn btn--small" aria-label={`Take ${name(id)} out`} onClick={() => setSetList(ids.filter((x) => x !== id))}>
              Remove
            </button>
          </li>
        ))}
        {ids.length === 0 && <li className="hint">Nothing in the list yet.</li>}
      </ol>
      <label className="field">
        <span>Add a style</span>
        <select
          className="input"
          value=""
          onChange={(e) => {
            if (e.target.value) setSetList([...getSetList(), e.target.value]);
          }}
        >
          <option value="">Choose a style…</option>
          {others.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <div className="dialog__foot">
        {!ids.includes(current.id) && (
          <button className="btn" onClick={() => setSetList([...ids, current.id])}>
            Add this style
          </button>
        )}
        <button className="btn btn--primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  );
}

function MemoryTab({ style }: { style: Style }) {
  const armed = useMemory();
  const setup = liveSetupOf(style);
  const reg = (n: number) => {
    if (armed) {
      const section = (getState().ui.section.startsWith('main') ? getState().ui.section : 'mainA') as SectionId;
      const playingMain = transport.position().section;
      const main = transport.isPlaying() && playingMain?.startsWith('main') ? playingMain : section;
      setLive((l) => storeRegistration(l, n, style.tempo, main));
      setMemory(false);
      toast(`Panel stored in Registration ${n + 1}.`);
      return;
    }
    callRegistration(n);
  };
  return (
    <div className="lc__memtab">
      <div className="lc__row lc__row--reg" role="group" aria-label="Registration Memory">
        {Array.from({ length: REGISTRATION_COUNT }, (_, n) => {
          const r = setup.registrations[n];
          return (
            <button
              key={n}
              className="btn lc__btn lc__reg"
              data-empty={!r}
              disabled={!r && !armed}
              title={
                r
                  ? `Registration ${n + 1}: ${voicesLabel(r.panel, soundName)}, ${r.tempo} BPM`
                  : `Registration ${n + 1}: empty (Memory, then ${n + 1}, stores the panel)`
              }
              onClick={() => reg(n)}
            >
              {n + 1}
            </button>
          );
        })}
        <MemoryButton />
      </div>
      <SetListBar style={style} />
    </div>
  );
}

/** Smart Chord's key and kind of music (shown with the Smart Chord fingering). */
function SmartChordRow({ smart }: { smart: SmartChordSettings }) {
  const set = (patch: Partial<SmartChordSettings>) => setLivePanel({ smartChord: { ...smart, ...patch } });
  return (
    <div className="lc__row lc__smart" role="group" aria-label="Smart Chord">
      <label className="field lc__field">
        <span>Key</span>
        <select className="input" value={smart.key} onChange={(e) => set({ key: Number(e.target.value) })} aria-label="Smart Chord key">
          {NOTE_NAMES.map((n, i) => (
            <option key={n} value={i}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label className="field lc__field">
        <span>Scale</span>
        <select
          className="input"
          value={smart.minor ? 'minor' : 'major'}
          onChange={(e) => set({ minor: e.target.value === 'minor' })}
          aria-label="Smart Chord scale"
        >
          <option value="major">Major</option>
          <option value="minor">Minor</option>
        </select>
      </label>
      <label className="field lc__field">
        <span>Music</span>
        <select className="input" value={smart.type} onChange={(e) => set({ type: e.target.value as SmartType })} aria-label="Smart Chord kind of music">
          {SMART_TYPES.map((t) => (
            <option key={t} value={t}>
              {SMART_TYPE_NAMES[t]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function SetupTab({ style, onOffline }: { style: Style; onOffline: () => void }) {
  useHands();
  const panel = liveSetupOf(style).panel;
  const catching = catchingKey();
  const splits = Array.from({ length: 49 }, (_, i) => 36 + i);
  return (
    <div className="lc__setup">
      <div className="lc__row lc__row--split">
        <label className="field lc__field">
          <span>Split point</span>
          <select
            className="input"
            value={panel.split}
            disabled={panel.fullKeyboard}
            onChange={(e) => setLivePanel({ split: Number(e.target.value) })}
            aria-label="Split point (the highest key of the left hand)"
          >
            {splits.map((p) => (
              <option key={p} value={p}>
                {yamahaName(p)}
                {p === 54 ? ' (default)' : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn lc__btn"
          aria-pressed={catching}
          disabled={panel.fullKeyboard}
          onClick={() => catchNextKey(catching ? null : (p) => setLivePanel({ split: Math.max(36, Math.min(84, p)) }))}
          title="Press a key: it becomes the highest key of the left hand"
        >
          {catching ? 'Press a key…' : 'Set from a key'}
        </button>
      </div>
      <div className="lc__checkrow">
        <label className="lc__check">
          <input type="checkbox" checked={panel.fullKeyboard} onChange={(e) => setLivePanel({ fullKeyboard: e.target.checked })} />
          <span>Full keyboard (no split)</span>
        </label>
        <button className="btn lc__btn lc__offline" onClick={onOffline}>
          Sounds for offline
        </button>
      </div>
      <label className="field lc__field">
        <span>Chord fingering</span>
        <select className="input" value={panel.fingering} onChange={(e) => setLivePanel({ fingering: e.target.value as (typeof FINGERINGS)[number] })}>
          {FINGERINGS.map((f) => (
            <option key={f} value={f}>
              {FINGERING_NAMES[f]}
            </option>
          ))}
        </select>
      </label>
      {panel.fingering === 'smart-chord' && <SmartChordRow smart={panel.smartChord ?? DEFAULT_SMART} />}
      <div className="lc__checkrow">
        <span className="lc__check">Right hand</span>
        <ArpSwitch
          arp={panel.arp ?? DEFAULT_ARP}
          onChange={(p) => {
            setLivePanel({ arp: { ...(panel.arp ?? DEFAULT_ARP), ...p } }, `live-arp-${Object.keys(p).join()}`);
            queueMicrotask(arpSettingsChanged);
          }}
          label="Arpeggio"
        />
      </div>
      <LooperSetup />
      <p className="hint lc__hint">
        {panel.fullKeyboard && panel.fingering !== 'ai-full-keyboard'
          ? 'Every key plays the right-hand voices; the chord comes from the chord buttons.'
          : FINGERING_HINTS[panel.fingering]}
      </p>
    </div>
  );
}

function readTab(): Tab {
  try {
    const t = localStorage.getItem(TAB_KEY);
    return TABS.some(([id]) => id === t) ? (t as Tab) : 'play';
  } catch {
    return 'play';
  }
}

export function LiveConsole({
  style,
  pos,
  startMain,
  onOffline,
  onTab,
}: {
  style: Style;
  pos: Position;
  startMain: () => void;
  onOffline: () => void;
  /** Hears which tab shows (Play live gives the Multi Pads room on a short screen). */
  onTab?: (tab: Tab) => void;
}) {
  const [tab, setTab] = useState<Tab>(readTab);
  useEffect(() => () => catchNextKey(null), []);
  useEffect(() => onTab?.(tab), [tab]);
  const choose = (t: Tab) => {
    setTab(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      // The tab is not remembered.
    }
  };
  return (
    <section className="lc" aria-label="Panel">
      <div className="lc__tabs" role="tablist" aria-label="Panel">
        {TABS.map(([id, label]) => (
          <button key={id} className="lc__tab" role="tab" aria-selected={tab === id} onClick={() => choose(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="lc__body" role="tabpanel">
        {tab === 'play' && <PlayTab style={style} pos={pos} startMain={startMain} />}
        {tab === 'voices' && <VoicesTab style={style} />}
        {tab === 'memory' && <MemoryTab style={style} />}
        {tab === 'setup' && <SetupTab style={style} onOffline={onOffline} />}
        {tab === 'pads' && <LivePads style={style} onMake={() => openDialog({ kind: 'pads' })} />}
      </div>
    </section>
  );
}
