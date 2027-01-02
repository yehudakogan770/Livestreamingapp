// The Mix page: a channel strip for every part (its sound, mute and solo,
// volume, left-right, reverb and delay sends, and its insert effects:
// transient shaper, EQ, drive, compressor, multiband compressor, vocoder
// and the sidechain pump), and the master strip (level meter, master EQ, glue and
// multiband compressors, the shared tempo delay). Open a strip
// (or one of its effects) to edit it beside the strips.
//
// Everything here is Lumora's own mix: it is played, exported as WAV and
// stems and kept in project files, and left out of the .sty for the keyboard.

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { CompFx, DelayBusFx, DriveFx, DuckFx, EqFx, MasterFx, MixerFx, MultibandFx, Style, Track, TrackFx, TransientFx, VocoderFx } from '../model';
import { PART_COLOR, PART_NAMES } from '../model';
import { change, getState, setTrack } from '../store/state';
import { transport } from '../play/transport';
import { useFrames } from './canvas';
import { SoundPicker, useSoundName } from './SoundPicker';
import * as I from './icons';
import {
  DEFAULT_DELAY_BUS,
  DEFAULT_DUCK,
  DELAY_TIMES,
  DELAY_TIME_NAMES,
  DUCK_CURVES,
  DUCK_CURVE_NAMES,
  DUCK_SYNCS,
  DUCK_SYNC_NAMES,
  FLAT_EQ,
  KICK_SOURCE,
  MASTER_PRESETS,
  RANGES,
  TRACK_PRESETS,
  compOf,
  delayBusOf,
  driveOf,
  duckGain,
  duckLength,
  duckOf,
  duckShape,
  eqActive,
  eqOf,
  eqResponse,
  multibandOf,
  transientOf,
  vocoderOf,
} from '../audio/mixFx';
import { VocoderPanel } from './VocoderPanel';
import { DEFAULT_VOCODER } from '../audio/vocoder/settings';
import { MultibandPanel, TransientPanel } from './DynamicsPanels';
import { ShaperPanel } from './ShaperPanel';
import { shaperOf } from '../audio/shaper/settings';
import { knobsActive, playedFx } from '../audio/oneKnob';
import { OneKnobPanel } from './OneKnobs';
import { openDialog } from './dialogs';
import { Knob, Power, type KnobSpec } from './mixerControls';
import { MasteringPanel, MasteringSlot, ReferencePanel } from './Mastering';
import { Resample } from './Resample';
import { BalancePanel } from './Balance';
import { useRequest } from '../app/requests';
import './mixer.css';

type TrackTab = 'transient' | 'eq' | 'drive' | 'comp' | 'multiband' | 'vocoder' | 'duck' | 'shaper' | 'knobs';
type MasterTab = 'eq' | 'glue' | 'multiband' | 'delay' | 'mastering' | 'reference' | 'balance';
type Open = { kind: 'track'; id: string; tab: TrackTab } | { kind: 'master'; tab: MasterTab } | null;

const TRACK_TABS: { id: TrackTab; label: string }[] = [
  { id: 'transient', label: 'Transient' },
  { id: 'eq', label: 'EQ' },
  { id: 'drive', label: 'Drive' },
  { id: 'comp', label: 'Comp' },
  { id: 'multiband', label: 'Multiband' },
  { id: 'vocoder', label: 'Vocoder' },
  { id: 'duck', label: 'Pump' },
  { id: 'shaper', label: 'Shaper' },
  { id: 'knobs', label: 'One Knob' },
];
const MASTER_TABS: { id: MasterTab; label: string }[] = [
  { id: 'eq', label: 'EQ' },
  { id: 'glue', label: 'Glue' },
  { id: 'multiband', label: 'Multiband' },
  { id: 'delay', label: 'Delay' },
  { id: 'mastering', label: 'Mastering' },
  { id: 'reference', label: 'Reference' },
  { id: 'balance', label: 'Balance' },
];

// ---- Values as shown -------------------------------------------------------------------

const trimNum = (x: number, d: number) => Number(x.toFixed(d)).toString();
const fmtHz = (v: number) => (v >= 1000 ? `${trimNum(v / 1000, v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`);
const fmtDb = (v: number) => `${v > 0.05 ? '+' : ''}${trimNum(v, 1)} dB`;
const fmtMs = (v: number) => (v >= 1000 ? `${trimNum(v / 1000, 2)} s` : `${trimNum(v, v < 10 ? 1 : 0)} ms`);
const fmtPct = (v: number) => `${Math.round(v * 100)}%`;
const fmtRatio = (v: number) => `${trimNum(v, 1)}:1`;

/** Effects with nothing left in them are dropped, so the track keeps no empty object. */
function tidy(fx: TrackFx): TrackFx | undefined {
  const out: TrackFx = {};
  if (fx.transient) out.transient = fx.transient;
  if (fx.eq) out.eq = fx.eq;
  if (fx.drive) out.drive = fx.drive;
  if (fx.comp) out.comp = fx.comp;
  if (fx.multiband) out.multiband = fx.multiband;
  if (fx.vocoder) out.vocoder = fx.vocoder;
  if (fx.duck) out.duck = fx.duck;
  if (fx.shaper) out.shaper = fx.shaper;
  if ((fx.delay ?? 0) > 0) out.delay = fx.delay;
  return Object.keys(out).length ? out : undefined;
}

function setFx(track: Track, patch: (fx: TrackFx) => TrackFx, merge?: string) {
  setTrack(track.id, { fx: tidy(patch(track.fx ?? {})) }, merge);
}

function setMixer(patch: (m: MixerFx) => MixerFx, merge?: string) {
  change((s) => {
    const m = patch(s.mixer ?? {});
    const out: MixerFx = {};
    if (m.delay) out.delay = m.delay;
    if (m.master && (m.master.eq || m.master.glue || m.master.multiband || m.master.mastering)) {
      const { eq, glue, multiband, mastering } = m.master;
      out.master = { ...(eq ? { eq } : {}), ...(glue ? { glue } : {}), ...(multiband ? { multiband } : {}), ...(mastering ? { mastering } : {}) };
    }
    const { mixer: _old, ...rest } = s;
    return Object.keys(out).length ? { ...rest, mixer: out } : rest;
  }, merge);
}

// ---- The page --------------------------------------------------------------------------

export function Mixer({ style }: { style: Style }) {
  const [picking, setPicking] = useState<Track | null>(null);
  const [open, setOpen] = useState<Open>(null);
  /** Resample open (a track id, or null for the whole mix). */
  const [resample, setResample] = useState<{ track: string | null } | null>(null);
  // Asked for by the command search.
  useRequest('mixer:mastering', () => setOpen({ kind: 'master', tab: 'mastering' }));
  useRequest('mixer:reference', () => setOpen({ kind: 'master', tab: 'reference' }));
  useRequest('mixer:balance', () => setOpen({ kind: 'master', tab: 'balance' }));
  useRequest('mixer:master-multiband', () => setOpen({ kind: 'master', tab: 'multiband' }));
  // A part's multiband compressor or transient shaper (the part chosen, else the first).
  const openPart = (tab: TrackTab) => {
    const { ui } = getState();
    const t = style.tracks.find((x) => x.id === ui.track) ?? style.tracks[0];
    if (t) setOpen({ kind: 'track', id: t.id, tab });
  };
  useRequest('mixer:multiband', () => openPart('multiband'));
  useRequest('mixer:transient', () => openPart('transient'));
  useRequest('mixer:vocoder', () => openPart('vocoder'));
  useRequest('mixer:duck', () => openPart('duck'));
  useRequest('mixer:shaper', () => openPart('shaper'));
  useRequest('mixer:eq', () => openPart('eq'));
  useRequest('mixer:knobs', () => openPart('knobs'));
  const openTrack = open?.kind === 'track' ? style.tracks.find((t) => t.id === open.id) : undefined;
  const shown = open?.kind === 'track' && !openTrack ? null : open;
  return (
    <div className="mxr" data-open={!!shown}>
      <div className="mxr__strips" role="group" aria-label="Mix">
        {style.tracks.map((t) => (
          <ChannelStrip
            key={t.id}
            track={t}
            selected={shown?.kind === 'track' && shown.id === t.id}
            onPick={() => setPicking(t)}
            onOpen={(tab) => setOpen({ kind: 'track', id: t.id, tab })}
          />
        ))}
        <MasterStrip
          style={style}
          selected={shown?.kind === 'master'}
          onOpen={(tab) => setOpen({ kind: 'master', tab })}
          onResample={() => setResample({ track: null })}
        />
      </div>
      {shown?.kind === 'track' && openTrack && (
        <TrackEditor
          style={style}
          track={openTrack}
          tab={shown.tab}
          onTab={(tab) => setOpen({ kind: 'track', id: openTrack.id, tab })}
          onClose={() => setOpen(null)}
          onResample={() => setResample({ track: openTrack.id })}
        />
      )}
      {shown?.kind === 'master' && (
        <MasterEditor style={style} tab={shown.tab} onTab={(tab) => setOpen({ kind: 'master', tab })} onClose={() => setOpen(null)} />
      )}
      {resample && <Resample track={resample.track} onClose={() => setResample(null)} />}
      {picking && (
        <SoundPicker
          value={picking.voice}
          drums={picking.part.startsWith('rhythm')}
          onPick={(id) => change((s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === picking.id ? { ...t, voice: id } : t)) }))}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}

/** An insert's place on a strip: its on/off lamp and its name (opens it). */
function Slot({
  label,
  on,
  used,
  onToggle,
  onOpen,
  title,
  wide,
}: {
  label: string;
  on: boolean;
  used: boolean;
  onToggle: () => void;
  onOpen: () => void;
  title: string;
  /** Across the strip (the master's). */
  wide?: boolean;
}) {
  return (
    <span className={wide ? 'mxr-slot mxr-slot--wide' : 'mxr-slot'} data-on={on} data-used={used}>
      <button
        className="mxr-slot__lamp"
        aria-pressed={on}
        aria-label={`${title} on`}
        title={`${title}: ${on ? 'on (click to bypass)' : 'off'}`}
        onClick={onToggle}
      />
      <button className="mxr-slot__name" title={`Edit ${title}`} onClick={onOpen}>
        {label}
      </button>
    </span>
  );
}

function Row({
  label,
  value,
  min,
  max,
  shown,
  onChange,
  onReset,
  aria,
  learn,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  shown: string;
  onChange: (v: number) => void;
  onReset?: () => void;
  aria: string;
  /** MIDI learn's id for it (MidiLearn.tsx). */
  learn?: string;
}) {
  return (
    <label className="mix__row" data-learn={learn}>
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={0.01}
        value={value}
        aria-label={aria}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={onReset}
      />
      <output>{shown}</output>
    </label>
  );
}

function ChannelStrip({ track, selected, onPick, onOpen }: { track: Track; selected: boolean; onPick: () => void; onOpen: (tab: TrackTab) => void }) {
  const sound = useSoundName(track.voice);
  const fx = track.fx ?? {};
  const pan = Math.round(track.pan * 50);
  const toggle = <K extends 'transient' | 'eq' | 'drive' | 'comp' | 'multiband' | 'vocoder' | 'duck' | 'shaper'>(key: K, fallback: NonNullable<TrackFx[K]>) =>
    setFx(track, (f) => {
      const cur = (f[key] ?? { ...fallback, on: false }) as { on: boolean };
      return { ...f, [key]: { ...cur, on: !cur.on } };
    });
  return (
    <div className="mix mxr-strip" data-muted={track.mute} data-selected={selected}>
      <span className="mix__color" style={{ background: PART_COLOR[track.part] }} />
      <div className="mix__head">
        <strong title={PART_NAMES[track.part]}>{track.name}</strong>
        <button className="btn btn--ghost btn--small mix__sound" title={`${sound}: choose the sound`} onClick={onPick}>
          <span>{sound}</span> ▾
        </button>
        <span className="trk__btns">
          <button
            className="ms"
            data-kind="m"
            data-learn={`mix.${track.part}.mute`}
            aria-pressed={track.mute}
            title="Mute"
            onClick={() => setTrack(track.id, { mute: !track.mute })}
          >
            M
          </button>
          <button
            className="ms"
            data-kind="s"
            data-learn={`mix.${track.part}.solo`}
            aria-pressed={track.solo}
            title="Solo"
            onClick={() => setTrack(track.id, { solo: !track.solo })}
          >
            S
          </button>
        </span>
      </div>
      <div className="mxr-slots" role="group" aria-label={`${track.name} effects`}>
        <Slot
          label="Transient"
          title="Transient shaper"
          on={!!fx.transient?.on}
          used={!!fx.transient?.on}
          onToggle={() => toggle('transient', transientOf(undefined))}
          onOpen={() => onOpen('transient')}
        />
        <Slot label="EQ" title="EQ" on={!!fx.eq?.on} used={eqActive(fx.eq)} onToggle={() => toggle('eq', FLAT_EQ)} onOpen={() => onOpen('eq')} />
        <Slot
          label="Drive"
          title="Drive"
          on={!!fx.drive?.on}
          used={!!fx.drive?.on}
          onToggle={() => toggle('drive', driveOf(undefined))}
          onOpen={() => onOpen('drive')}
        />
        <Slot
          label="Compressor"
          title="Compressor"
          on={!!fx.comp?.on}
          used={!!fx.comp?.on}
          onToggle={() => toggle('comp', compOf(undefined))}
          onOpen={() => onOpen('comp')}
        />
        <Slot
          label="Multiband"
          title="Multiband compressor"
          on={!!fx.multiband?.on}
          used={!!fx.multiband?.on}
          onToggle={() => toggle('multiband', multibandOf(undefined))}
          onOpen={() => onOpen('multiband')}
        />
        <Slot
          label="Vocoder"
          title="Vocoder"
          on={!!fx.vocoder?.on}
          used={!!fx.vocoder?.on}
          onToggle={() => toggle('vocoder', { ...DEFAULT_VOCODER, on: true, source: '', heard: false })}
          onOpen={() => onOpen('vocoder')}
        />
        <Slot
          label="Pump"
          title="Sidechain pump"
          on={!!fx.duck?.on}
          used={!!fx.duck?.on}
          onToggle={() => toggle('duck', DEFAULT_DUCK)}
          onOpen={() => onOpen('duck')}
        />
        <Slot
          label="Shaper"
          title="Shaper"
          on={!!fx.shaper?.on}
          used={!!fx.shaper?.on}
          onToggle={() => toggle('shaper', shaperOf(undefined))}
          onOpen={() => onOpen('shaper')}
        />
        <Slot
          label="One Knob"
          title="One Knob effects"
          wide
          on={knobsActive(fx)}
          used={knobsActive(fx)}
          onToggle={() => onOpen('knobs')}
          onOpen={() => onOpen('knobs')}
        />
      </div>
      <Row
        label="Volume"
        aria={`${track.name} volume`}
        learn={`mix.${track.part}.volume`}
        value={track.volume}
        min={0}
        max={1}
        shown={`${Math.round(track.volume * 100)}`}
        onChange={(v) => setTrack(track.id, { volume: v }, `volume-${track.id}`)}
      />
      <Row
        label="Left–right"
        aria={`${track.name} left–right`}
        learn={`mix.${track.part}.pan`}
        value={track.pan}
        min={-1}
        max={1}
        shown={pan === 0 ? 'C' : pan < 0 ? `L${-pan}` : `R${pan}`}
        onChange={(v) => setTrack(track.id, { pan: v }, `pan-${track.id}`)}
        onReset={() => setTrack(track.id, { pan: 0 })}
      />
      <Row
        label="Reverb"
        aria={`${track.name} reverb`}
        learn={`mix.${track.part}.reverb`}
        value={track.reverb}
        min={0}
        max={1}
        shown={`${Math.round(track.reverb * 100)}`}
        onChange={(v) => setTrack(track.id, { reverb: v }, `reverb-${track.id}`)}
      />
      <Row
        label="Delay"
        aria={`${track.name} delay`}
        value={fx.delay ?? 0}
        min={0}
        max={1}
        shown={`${Math.round((fx.delay ?? 0) * 100)}`}
        onChange={(v) => setFx(track, (f) => ({ ...f, delay: v }), `delay-${track.id}`)}
        onReset={() => setFx(track, (f) => ({ ...f, delay: 0 }))}
      />
    </div>
  );
}

function MasterStrip({ style, selected, onOpen, onResample }: { style: Style; selected: boolean; onOpen: (tab: MasterTab) => void; onResample: () => void }) {
  const master = style.mixer?.master ?? {};
  const toggle = (key: 'eq' | 'glue' | 'multiband') =>
    setMixer((m) => {
      const cur = key === 'eq' ? eqOf(m.master?.eq) : key === 'glue' ? compOf(m.master?.glue, true) : multibandOf(m.master?.multiband);
      return { ...m, master: { ...m.master, [key]: { ...cur, on: !cur.on } } };
    });
  const bus = delayBusOf(style.mixer);
  return (
    <div className="mix mxr-strip mxr-strip--master" data-selected={selected}>
      <span className="mix__color mxr-strip__master-color" />
      <div className="mix__head">
        <strong>Master</strong>
      </div>
      <LevelMeter />
      <div className="mxr-slots" role="group" aria-label="Master effects">
        <Slot label="EQ" title="Master EQ" on={!!master.eq?.on} used={eqActive(master.eq)} onToggle={() => toggle('eq')} onOpen={() => onOpen('eq')} />
        <Slot
          label="Glue"
          title="Glue compressor"
          on={!!master.glue?.on}
          used={!!master.glue?.on}
          onToggle={() => toggle('glue')}
          onOpen={() => onOpen('glue')}
        />
        <Slot
          label="Multiband"
          title="Master multiband compressor"
          wide
          on={!!master.multiband?.on}
          used={!!master.multiband?.on}
          onToggle={() => toggle('multiband')}
          onOpen={() => onOpen('multiband')}
        />
        <MasteringSlot style={style} onOpen={() => onOpen('mastering')} />
      </div>
      <button className="btn btn--small mxr-strip__delay" title="The delay every part can send to" onClick={() => onOpen('delay')}>
        Delay {DELAY_TIME_NAMES[bus.time]} · {fmtPct(bus.feedback)}
      </button>
      <div className="mxr-strip__tools">
        <button className="btn btn--small" title="Balance my mix: levels, pans, EQ and pump worked out from each part" onClick={() => onOpen('balance')}>
          Balance
        </button>
        <button className="btn btn--small" title="Compare the mix with a song you like, at the same loudness" onClick={() => onOpen('reference')}>
          Reference
        </button>
        <button className="btn btn--small" title="Turn a part or the whole mix into audio: a new audio track or a Sampler sound" onClick={onResample}>
          Resample…
        </button>
      </div>
    </div>
  );
}

/** The output's level, left and right: peak bars with the RMS under them, and the highest peak lately. */
function LevelMeter() {
  const bars = useRef<(HTMLDivElement | null)[]>([]);
  const peakText = useRef<HTMLOutputElement>(null);
  const hold = useRef({ db: -Infinity, at: 0 });
  const toPct = (lin: number) => {
    const db = 20 * Math.log10(Math.max(lin, 1e-6));
    return Math.max(0, Math.min(100, ((db + 48) / 48) * 100));
  };
  useFrames(true, () => {
    const r = transport.meter();
    const now = performance.now();
    for (let ch = 0; ch < 2; ch++) {
      const peak = r?.peak[ch] ?? 0;
      const rms = r?.rms[ch] ?? 0;
      const p = bars.current[ch * 2];
      const q = bars.current[ch * 2 + 1];
      if (p) {
        p.style.width = `${toPct(peak)}%`;
        p.dataset.level = peak >= 0.89 ? 'hot' : peak >= 0.5 ? 'warm' : 'ok';
      }
      if (q) q.style.width = `${toPct(rms)}%`;
    }
    const top = Math.max(r?.peak[0] ?? 0, r?.peak[1] ?? 0);
    const db = 20 * Math.log10(Math.max(top, 1e-6));
    if (db >= hold.current.db || now - hold.current.at > 1500) hold.current = { db, at: now };
    if (peakText.current) peakText.current.textContent = hold.current.db <= -90 ? '-inf' : `${hold.current.db.toFixed(1)}`;
  });
  return (
    <div className="mxr-meter" role="img" aria-label="Output level">
      {['L', 'R'].map((ch, i) => (
        <div key={ch} className="mxr-meter__row">
          <span>{ch}</span>
          <div className="mxr-meter__bar">
            <div ref={(el) => void (bars.current[i * 2] = el)} className="mxr-meter__peak" />
            <div ref={(el) => void (bars.current[i * 2 + 1] = el)} className="mxr-meter__rms" />
          </div>
        </div>
      ))}
      <div className="mxr-meter__scale">
        <span>-48</span>
        <span>-24</span>
        <span>-12</span>
        <span>-6</span>
        <span>0</span>
        <output ref={peakText} title="Highest peak lately (dBFS)">
          -inf
        </output>
      </div>
    </div>
  );
}

const S = {
  lowCut: { min: RANGES.lowCut[0], max: RANGES.lowCut[1], def: 20, log: true, fmt: (v: number) => (v <= 20.5 ? 'Off' : fmtHz(v)) },
  highCut: { min: RANGES.highCut[0], max: RANGES.highCut[1], def: 20000, log: true, fmt: (v: number) => (v >= 19999 ? 'Off' : fmtHz(v)) },
  lowFreq: { min: RANGES.lowFreq[0], max: RANGES.lowFreq[1], def: FLAT_EQ.lowFreq, log: true, fmt: fmtHz },
  midFreq: { min: RANGES.midFreq[0], max: RANGES.midFreq[1], def: FLAT_EQ.midFreq, log: true, fmt: fmtHz },
  highFreq: { min: RANGES.highFreq[0], max: RANGES.highFreq[1], def: FLAT_EQ.highFreq, log: true, fmt: fmtHz },
  gain: { min: RANGES.gain[0], max: RANGES.gain[1], def: 0, fmt: fmtDb },
  midQ: { min: RANGES.midQ[0], max: RANGES.midQ[1], def: 1, log: true, fmt: (v: number) => `Q ${trimNum(v, 2)}` },
  threshold: { min: RANGES.threshold[0], max: RANGES.threshold[1], def: -18, fmt: fmtDb },
  ratio: { min: RANGES.ratio[0], max: RANGES.ratio[1], def: 4, log: true, fmt: fmtRatio },
  attack: { min: RANGES.attack[0], max: RANGES.attack[1], def: 10, log: true, fmt: fmtMs },
  release: { min: RANGES.release[0], max: RANGES.release[1], def: 150, log: true, fmt: fmtMs },
  makeup: { min: RANGES.makeup[0], max: RANGES.makeup[1], def: 0, fmt: fmtDb },
  pct: { min: 0, max: 1, def: 0.3, fmt: fmtPct },
  mix: { min: 0, max: 1, def: 1, fmt: fmtPct },
  duckAmount: { min: 0, max: 1, def: DEFAULT_DUCK.amount, fmt: fmtPct },
  duckAttack: { min: RANGES.duckAttack[0], max: RANGES.duckAttack[1], def: DEFAULT_DUCK.attack, fmt: fmtMs },
  duckHold: { min: RANGES.duckHold[0], max: RANGES.duckHold[1], def: DEFAULT_DUCK.hold, fmt: fmtMs },
  duckRelease: { min: RANGES.duckRelease[0], max: RANGES.duckRelease[1], def: DEFAULT_DUCK.release, log: true, fmt: fmtMs },
  feedback: { min: RANGES.feedback[0], max: RANGES.feedback[1], def: DEFAULT_DELAY_BUS.feedback, fmt: fmtPct },
  delayLowCut: { min: RANGES.delayLowCut[0], max: RANGES.delayLowCut[1], def: DEFAULT_DELAY_BUS.lowCut, log: true, fmt: fmtHz },
  delayHighCut: { min: RANGES.delayHighCut[0], max: RANGES.delayHighCut[1], def: DEFAULT_DELAY_BUS.highCut, log: true, fmt: fmtHz },
} satisfies Record<string, KnobSpec>;

// ---- Editors ---------------------------------------------------------------------------

function Editor({
  color,
  title,
  tabs,
  tab,
  onTab,
  tools,
  onClose,
  children,
}: {
  color: string;
  title: string;
  tabs: { id: string; label: string; on?: boolean }[];
  tab: string;
  onTab: (id: string) => void;
  tools?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <section className="mxr__edit" aria-label={`${title} effects`}>
      <header className="mxr-ed__head">
        <span className="mxr-ed__swatch" style={{ background: color }} />
        <strong className="mxr-ed__title">{title}</strong>
        <div className="seg" role="tablist" aria-label="Effect">
          {tabs.map((t) => (
            <button
              key={t.id}
              className="seg__btn mxr-ed__tab"
              role="tab"
              aria-selected={t.id === tab}
              aria-checked={t.id === tab}
              data-on={t.on}
              onClick={() => onTab(t.id)}
            >
              <span className="mxr-ed__lamp" aria-hidden="true" />
              {t.label}
            </button>
          ))}
        </div>
        <span className="bar__grow" />
        {tools}
        <button className="btn btn--ghost btn--small mxr-ed__close" aria-label="Close" title="Close" onClick={onClose}>
          <I.Close />
        </button>
      </header>
      <div className="mxr-ed__body">{children}</div>
    </section>
  );
}

function TrackEditor({
  style,
  track,
  tab,
  onTab,
  onClose,
  onResample,
}: {
  style: Style;
  track: Track;
  tab: TrackTab;
  onTab: (t: TrackTab) => void;
  onClose: () => void;
  onResample: () => void;
}) {
  const fx = track.fx ?? {};
  const color = PART_COLOR[track.part];
  const merge = (k: string) => `fx-${track.id}-${k}`;
  const preset = (
    <select
      className="input mxr-ed__preset"
      aria-label="Preset"
      value=""
      onChange={(e) => {
        const id = e.target.value;
        if (id === 'clear') setTrack(track.id, { fx: undefined });
        const p = TRACK_PRESETS.find((x) => x.id === id);
        if (p) setTrack(track.id, { fx: structuredClone(p.fx), ...(p.reverb !== undefined ? { reverb: p.reverb } : {}) });
      }}
    >
      <option value="">Preset…</option>
      {TRACK_PRESETS.map((p) => (
        <option key={p.id} value={p.id} title={p.about}>
          {p.name}
        </option>
      ))}
      <option value="clear">Clear all effects</option>
    </select>
  );
  const tabs = TRACK_TABS.map((t) => ({
    ...t,
    on: t.id === 'knobs' ? knobsActive(fx) : !!fx[t.id]?.on,
  }));
  return (
    <Editor
      color={color}
      title={track.name}
      tabs={tabs}
      tab={tab}
      onTab={(t) => onTab(t as TrackTab)}
      tools={
        <>
          <button className="btn btn--small" title={`Turn ${track.name} into audio: a new audio track or a Sampler sound`} onClick={onResample}>
            Resample…
          </button>
          {preset}
        </>
      }
      onClose={onClose}
    >
      {tab === 'transient' && (
        <TransientPanel
          fx={transientOf(fx.transient)}
          color={color}
          onChange={(transient: TransientFx, k?: string) => setFx(track, (f) => ({ ...f, transient }), k && merge(k))}
        />
      )}
      {tab === 'eq' && <EqPanel eq={eqOf(fx.eq)} color={color} onChange={(eq, k) => setFx(track, (f) => ({ ...f, eq }), k && merge(k))} />}
      {tab === 'multiband' && (
        <MultibandPanel
          fx={multibandOf(fx.multiband)}
          color={color}
          label="Multiband"
          onChange={(multiband: MultibandFx, k?: string) => setFx(track, (f) => ({ ...f, multiband }), k && merge(k))}
        />
      )}
      {tab === 'drive' && <DrivePanel drive={driveOf(fx.drive)} color={color} onChange={(drive, k) => setFx(track, (f) => ({ ...f, drive }), k && merge(k))} />}
      {tab === 'comp' && (
        <CompPanel comp={compOf(fx.comp)} color={color} label="Compressor" onChange={(comp, k) => setFx(track, (f) => ({ ...f, comp }), k && merge(k))} />
      )}
      {tab === 'knobs' && <OneKnobPanel track={track} color={color} />}
      {tab === 'vocoder' && (
        <VocoderPanel
          style={style}
          track={track}
          fx={vocoderOf(fx.vocoder)}
          color={color}
          onChange={(vocoder: VocoderFx, k?: string) => setFx(track, (f) => ({ ...f, vocoder }), k && merge(k))}
        />
      )}
      {tab === 'shaper' && (
        <ShaperPanel
          style={style}
          track={track}
          fx={shaperOf(fx.shaper)}
          color={color}
          onChange={(shaper, k) => setFx(track, (f) => ({ ...f, shaper }), k && merge(k))}
        />
      )}
      {tab === 'duck' && (
        <DuckPanel
          style={style}
          track={track}
          duck={duckOf(fx.duck)}
          color={color}
          onChange={(duck, k) => setFx(track, (f) => ({ ...f, duck }), k && merge(k))}
        />
      )}
    </Editor>
  );
}

function MasterEditor({ style, tab, onTab, onClose }: { style: Style; tab: MasterTab; onTab: (t: MasterTab) => void; onClose: () => void }) {
  const master: MasterFx = style.mixer?.master ?? {};
  const color = '#c9c9d0';
  const setMaster = (patch: Partial<MasterFx>, k?: string) => setMixer((m) => ({ ...m, master: { ...m.master, ...patch } }), k && `master-${k}`);
  const preset = (
    <select
      className="input mxr-ed__preset"
      aria-label="Master preset"
      value=""
      onChange={(e) => {
        const id = e.target.value;
        if (id === 'clear') setMixer((m) => ({ ...m, master: m.master?.mastering ? { mastering: m.master.mastering } : undefined }));
        const p = MASTER_PRESETS.find((x) => x.id === id);
        if (p) setMixer((m) => ({ ...m, master: { ...structuredClone(p.master), ...(m.master?.mastering ? { mastering: m.master.mastering } : {}) } }));
      }}
    >
      <option value="">Preset…</option>
      {MASTER_PRESETS.map((p) => (
        <option key={p.id} value={p.id} title={p.about}>
          {p.name}
        </option>
      ))}
      <option value="clear">Clear master effects</option>
    </select>
  );
  const tabs = MASTER_TABS.map((t) => ({
    ...t,
    on:
      t.id === 'eq'
        ? !!master.eq?.on
        : t.id === 'glue'
          ? !!master.glue?.on
          : t.id === 'multiband'
            ? !!master.multiband?.on
            : t.id === 'mastering'
              ? !!master.mastering?.on
              : undefined,
  }));
  return (
    <Editor
      color={color}
      title="Master"
      tabs={tabs}
      tab={tab}
      onTab={(t) => onTab(t as MasterTab)}
      tools={
        <>
          <button
            className="btn btn--small"
            title="Type the sound you want for the whole mix (“bright punchy glue”, “warm and loud”) and get the master’s EQ, glue and multiband"
            onClick={() => openDialog({ kind: 'fx-words', target: 'master' })}
          >
            Describe…
          </button>
          {tab === 'eq' || tab === 'glue' ? preset : null}
        </>
      }
      onClose={onClose}
    >
      {tab === 'eq' && <EqPanel eq={eqOf(master.eq)} color={color} onChange={(eq, k) => setMaster({ eq }, k && `eq-${k}`)} />}
      {tab === 'glue' && (
        <CompPanel comp={compOf(master.glue, true)} color={color} label="Glue compressor" onChange={(glue, k) => setMaster({ glue }, k && `glue-${k}`)} />
      )}
      {tab === 'multiband' && (
        <MultibandPanel
          fx={multibandOf(master.multiband)}
          color={color}
          label="Master multiband"
          onChange={(multiband: MultibandFx, k?: string) => setMaster({ multiband }, k && `multiband-${k}`)}
        />
      )}
      {tab === 'mastering' && <MasteringPanel style={style} />}
      {tab === 'reference' && <ReferencePanel style={style} />}
      {tab === 'balance' && <BalancePanel style={style} />}
      {tab === 'delay' && (
        <DelayPanel style={style} bus={delayBusOf(style.mixer)} onChange={(delay, k) => setMixer((m) => ({ ...m, delay }), k && `delay-${k}`)} />
      )}
    </Editor>
  );
}

// ---- One effect each -------------------------------------------------------------------

/** `onChange(value, mergeKey)`: knob moves of the same control merge into one undo step. */
type OnFx<T> = (v: T, merge?: string) => void;

function EqPanel({ eq, color, onChange }: { eq: EqFx; color: string; onChange: OnFx<EqFx> }) {
  const k = (key: keyof EqFx, label: string, spec: KnobSpec) => (
    <Knob label={label} value={eq[key] as number} spec={spec} color={color} onChange={(v) => onChange({ ...eq, on: true, [key]: v }, key)} />
  );
  return (
    <div className="mxr-fx" data-on={eq.on}>
      <div className="mxr-fx__side">
        <Power on={eq.on} label="EQ" onChange={(on) => onChange({ ...eq, on })} />
        <button className="btn btn--small" title="Back to flat" onClick={() => onChange({ ...FLAT_EQ, on: eq.on })}>
          Flat
        </button>
      </div>
      <EqGraph eq={eq} color={color} />
      <div className="mxr-knobs">
        <div className="mxr-knobs__group" aria-label="Low">
          {k('lowCut', 'Low cut', S.lowCut)}
          {k('lowFreq', 'Low', S.lowFreq)}
          {k('lowGain', 'Low gain', S.gain)}
        </div>
        <div className="mxr-knobs__group" aria-label="Mid">
          {k('midFreq', 'Mid', S.midFreq)}
          {k('midGain', 'Mid gain', S.gain)}
          {k('midQ', 'Width', S.midQ)}
        </div>
        <div className="mxr-knobs__group" aria-label="High">
          {k('highFreq', 'High', S.highFreq)}
          {k('highGain', 'High gain', S.gain)}
          {k('highCut', 'High cut', S.highCut)}
        </div>
      </div>
    </div>
  );
}

const GRAPH_FREQS = Array.from({ length: 160 }, (_, i) => 20 * 1000 ** (i / 159));

function EqGraph({ eq, color }: { eq: EqFx; color: string }) {
  const W = 240;
  const H = 96;
  const x = (f: number) => (Math.log(f / 20) / Math.log(1000)) * W;
  const y = (db: number) => H / 2 - (Math.max(-18, Math.min(18, db)) / 18) * (H / 2 - 4);
  const resp = eqResponse({ ...eq, on: true }, GRAPH_FREQS);
  const d = resp.map((db, i) => `${i ? 'L' : 'M'}${x(GRAPH_FREQS[i]!).toFixed(1)} ${y(db).toFixed(1)}`).join(' ');
  return (
    <svg className="mxr-graph" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="EQ curve">
      {[100, 1000, 10000].map((f) => (
        <line key={f} className="mxr-graph__grid" x1={x(f)} x2={x(f)} y1={0} y2={H} />
      ))}
      {[-12, 12].map((db) => (
        <line key={db} className="mxr-graph__grid" x1={0} x2={W} y1={y(db)} y2={y(db)} />
      ))}
      <line className="mxr-graph__zero" x1={0} x2={W} y1={y(0)} y2={y(0)} />
      <path className="mxr-graph__line" d={d} style={{ stroke: color, opacity: eq.on ? 1 : 0.4 }} />
      <text className="mxr-graph__label" x={x(100) + 3} y={H - 4}>
        100
      </text>
      <text className="mxr-graph__label" x={x(1000) + 3} y={H - 4}>
        1k
      </text>
      <text className="mxr-graph__label" x={x(10000) + 3} y={H - 4}>
        10k
      </text>
    </svg>
  );
}

function DrivePanel({ drive, color, onChange }: { drive: DriveFx; color: string; onChange: OnFx<DriveFx> }) {
  return (
    <div className="mxr-fx" data-on={drive.on}>
      <div className="mxr-fx__side">
        <Power on={drive.on} label="Drive" onChange={(on) => onChange({ ...drive, on })} />
      </div>
      <p className="hint mxr-fx__about">
        Warm saturation: more harmonics and a fuller, louder-sounding part at the same level. Mix blends it with the clean sound.
      </p>
      <div className="mxr-knobs">
        <div className="mxr-knobs__group">
          <Knob label="Drive" value={drive.amount} spec={S.pct} color={color} onChange={(v) => onChange({ ...drive, on: true, amount: v }, 'amount')} />
          <Knob label="Mix" value={drive.mix} spec={S.mix} color={color} onChange={(v) => onChange({ ...drive, on: true, mix: v }, 'mix')} />
        </div>
      </div>
    </div>
  );
}

function CompPanel({ comp, color, label, onChange }: { comp: CompFx; color: string; label: string; onChange: OnFx<CompFx> }) {
  const k = (key: Exclude<keyof CompFx, 'on'>, name: string, spec: KnobSpec) => (
    <Knob label={name} value={comp[key]} spec={spec} color={color} onChange={(v) => onChange({ ...comp, on: true, [key]: v }, key)} />
  );
  return (
    <div className="mxr-fx" data-on={comp.on}>
      <div className="mxr-fx__side">
        <Power on={comp.on} label={label} onChange={(on) => onChange({ ...comp, on })} />
      </div>
      <CompGraph comp={comp} color={color} />
      <div className="mxr-knobs">
        <div className="mxr-knobs__group">
          {k('threshold', 'Threshold', S.threshold)}
          {k('ratio', 'Ratio', S.ratio)}
        </div>
        <div className="mxr-knobs__group">
          {k('attack', 'Attack', S.attack)}
          {k('release', 'Release', S.release)}
          {k('makeup', 'Makeup', S.makeup)}
        </div>
      </div>
    </div>
  );
}

/** The compressor's curve: level in against level out (dB), with its soft knee. */
function CompGraph({ comp, color }: { comp: CompFx; color: string }) {
  const W = 96;
  const H = 96;
  const lo = -60;
  const pos = (db: number) => ((db - lo) / -lo) * W;
  const knee = 6;
  const out = (x: number) => {
    const over = x - comp.threshold;
    if (over <= -knee / 2) return x;
    if (over >= knee / 2) return comp.threshold + over / comp.ratio;
    const t = over + knee / 2;
    return x + ((1 / comp.ratio - 1) * t * t) / (2 * knee);
  };
  const pts = Array.from({ length: 61 }, (_, i) => lo + i);
  const d = pts.map((db, i) => `${i ? 'L' : 'M'}${pos(db).toFixed(1)} ${(H - pos(out(db))).toFixed(1)}`).join(' ');
  return (
    <svg className="mxr-graph mxr-graph--square" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Compressor curve">
      <line className="mxr-graph__grid" x1={0} y1={H} x2={W} y2={0} />
      <line className="mxr-graph__grid" x1={pos(comp.threshold)} x2={pos(comp.threshold)} y1={0} y2={H} />
      <path className="mxr-graph__line" d={d} style={{ stroke: color, opacity: comp.on ? 1 : 0.4 }} />
    </svg>
  );
}

const PUMP_PRESETS: { id: string; name: string; duck: Partial<DuckFx> }[] = [
  { id: 'classic', name: 'Classic', duck: { amount: 0.8, attack: 4, hold: 20, curve: 'smooth', sync: '1/4' } },
  { id: 'hard', name: 'Hard', duck: { amount: 1, attack: 2, hold: 40, curve: 'swell', sync: '1/4' } },
  { id: 'tight', name: 'Tight', duck: { amount: 0.6, attack: 2, hold: 10, release: 120, curve: 'snap', sync: 'off' } },
  { id: 'gentle', name: 'Gentle', duck: { amount: 0.4, attack: 10, hold: 0, curve: 'smooth', sync: '1/4' } },
  { id: 'eighths', name: 'Eighths', duck: { amount: 0.7, attack: 3, hold: 10, curve: 'linear', sync: '1/8' } },
];

export function DuckPanel({ style, track, duck, color, onChange }: { style: Style; track: Track; duck: DuckFx; color: string; onChange: OnFx<DuckFx> }) {
  const synced = duck.sync !== 'off';
  const shape = duckShape(duck, style.tempo);
  const sources = style.tracks.filter((t) => t.id !== track.id);
  const sourceKnown = duck.source === KICK_SOURCE || sources.some((t) => t.id === duck.source);
  return (
    <div className="mxr-fx mxr-fx--duck" data-on={duck.on}>
      <div className="mxr-fx__side">
        <Power on={duck.on} label="Pump" onChange={(on) => onChange({ ...duck, on })} />
        <label className="mxr-field">
          <span>Ducks from</span>
          <select className="input" value={duck.source} onChange={(e) => onChange({ ...duck, on: true, source: e.target.value })}>
            {/* Its part was removed: it ducks from nothing until another is chosen. */}
            {!sourceKnown && <option value={duck.source}>Part removed (no pumping)</option>}
            <option value={KICK_SOURCE}>The kick (drum parts)</option>
            {sources.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name === PART_NAMES[t.part] ? t.name : `${PART_NAMES[t.part]}: ${t.name}`} (every note)
              </option>
            ))}
          </select>
        </label>
        <label className="mxr-field">
          <span>Length</span>
          <select className="input" value={duck.sync} onChange={(e) => onChange({ ...duck, on: true, sync: e.target.value as DuckFx['sync'] })}>
            {DUCK_SYNCS.map((s) => (
              <option key={s} value={s}>
                {DUCK_SYNC_NAMES[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mxr-pump">
        <PumpGraph style={style} duck={duck} color={color} />
        <div className="mxr-pump__row">
          <div className="seg" role="radiogroup" aria-label="Curve">
            {DUCK_CURVES.map((c) => (
              <button key={c} className="seg__btn" role="radio" aria-checked={duck.curve === c} onClick={() => onChange({ ...duck, on: true, curve: c })}>
                {DUCK_CURVE_NAMES[c]}
              </button>
            ))}
          </div>
          <div className="mxr-pump__presets" role="group" aria-label="Pump presets">
            {PUMP_PRESETS.map((p) => (
              <button key={p.id} className="btn btn--small" onClick={() => onChange({ ...duck, ...p.duck, on: true })}>
                {p.name}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="mxr-knobs">
        <div className="mxr-knobs__group">
          <Knob label="Amount" value={duck.amount} spec={S.duckAmount} color={color} onChange={(v) => onChange({ ...duck, on: true, amount: v }, 'amount')} />
          <Knob label="Attack" value={duck.attack} spec={S.duckAttack} color={color} onChange={(v) => onChange({ ...duck, on: true, attack: v }, 'attack')} />
          <Knob label="Hold" value={duck.hold} spec={S.duckHold} color={color} onChange={(v) => onChange({ ...duck, on: true, hold: v }, 'hold')} />
          <Knob
            label={synced ? 'Release (fits)' : 'Release'}
            value={synced ? shape.release * 1000 : duck.release}
            spec={S.duckRelease}
            color={color}
            disabled={synced}
            onChange={(v) => onChange({ ...duck, on: true, release: v }, 'release')}
          />
        </div>
      </div>
    </div>
  );
}

/** One bar of the pump: the part's level with a kick on every beat (as the duck shapes it at the style's tempo). */
function PumpGraph({ style, duck, color }: { style: Style; duck: DuckFx; color: string }) {
  const W = 240;
  const H = 72;
  const beats = Math.max(1, style.beatsPerBar);
  const beat = 60 / style.tempo;
  const bar = beats * beat;
  const shape = duckShape(duck, style.tempo);
  const kicks = Array.from({ length: beats + 1 }, (_, i) => i * beat);
  // Kicks before the bar, so its first beat shows a duck already under way where they overlap.
  const before = Array.from({ length: Math.ceil(duckLength(shape) / beat) }, (_, i) => -(i + 1) * beat);
  const all = [...before, ...kicks];
  const n = 240;
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * bar;
    const g = duckGain(shape, duck.amount, all, t);
    return `${((i / n) * W).toFixed(1)} ${(4 + (1 - g) * (H - 8)).toFixed(1)}`;
  });
  return (
    <svg className="mxr-graph mxr-graph--pump" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Pump shape over one bar">
      {kicks.slice(0, beats).map((k) => (
        <line key={k} className="mxr-graph__grid" x1={(k / bar) * W} x2={(k / bar) * W} y1={0} y2={H} />
      ))}
      <path className="mxr-graph__fill" d={`M0 ${H} L${pts.join(' L')} L${W} ${H} Z`} style={{ fill: color }} />
      <path className="mxr-graph__line" d={`M${pts.join(' L')}`} style={{ stroke: color, opacity: duck.on ? 1 : 0.4 }} />
    </svg>
  );
}

function DelayPanel({ style, bus, onChange }: { style: Style; bus: DelayBusFx; onChange: OnFx<DelayBusFx> }) {
  const senders = style.tracks.filter((t) => (playedFx(t)?.delay ?? 0) > 0).map((t) => t.name);
  const color = '#c9c9d0';
  return (
    <div className="mxr-fx" data-on={true}>
      <div className="mxr-fx__side">
        <div className="seg" role="radiogroup" aria-label="Delay time">
          {DELAY_TIMES.map((t) => (
            <button key={t} className="seg__btn" role="radio" aria-checked={bus.time === t} onClick={() => onChange({ ...bus, time: t })}>
              {DELAY_TIME_NAMES[t]}
            </button>
          ))}
        </div>
        <button
          className="mxr-power"
          aria-pressed={bus.pingPong}
          onClick={() => onChange({ ...bus, pingPong: !bus.pingPong })}
          title="Echoes alternate left and right"
        >
          <span className="mxr-power__lamp" aria-hidden="true" />
          Ping-pong
        </button>
      </div>
      <p className="hint mxr-fx__about">
        Echoes in time with the tempo, shared by every part: turn up a part's Delay send on its strip.{' '}
        {senders.length ? `Sending now: ${senders.join(', ')}.` : 'No part sends to it yet.'}
      </p>
      <div className="mxr-knobs">
        <div className="mxr-knobs__group">
          <Knob label="Feedback" value={bus.feedback} spec={S.feedback} color={color} onChange={(v) => onChange({ ...bus, feedback: v }, 'feedback')} />
          <Knob
            label="Low cut"
            value={bus.lowCut}
            spec={S.delayLowCut}
            color={color}
            onChange={(v) => onChange({ ...bus, lowCut: Math.min(v, bus.highCut) }, 'lowCut')}
          />
          <Knob
            label="High cut"
            value={bus.highCut}
            spec={S.delayHighCut}
            color={color}
            onChange={(v) => onChange({ ...bus, highCut: Math.max(v, bus.lowCut) }, 'highCut')}
          />
        </div>
      </div>
    </div>
  );
}
