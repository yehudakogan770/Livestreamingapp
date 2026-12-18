// The master strip's Mastering and Reference panels (the Mix page).
//
// Mastering: one click on a preset sets the chain and hears the whole song
// out, mastering it to the preset's loudness target; the trim and drive it
// finds are kept, so playing and every WAV/MP3 file sound the same. The
// loudness (integrated, short-term, true peak, range) shows as measured and
// live while playing; A/B against the original, at the same loudness.
//
// Reference: a song of the user's own (kept on this device only), played in
// place of the mix at the same loudness, with the loudness and the tonal
// balance (lows, mids, highs) of both side by side.

import { useEffect, useRef, useState } from 'react';
import { onRequest, takeRequest } from '../app/requests';
import type { MasteringFx, MasteringPreset, MixerFx, Style } from '../model';
import { change, getState, toast } from '../store/state';
import { transport } from '../play/transport';
import { masterBus } from '../play/masterBus';
import { useFrames } from './canvas';
import { Knob, Power, type KnobSpec } from './mixerControls';
import { MASTERING_PRESETS, MASTERING_RANGES as R, fitCurrent, masteringName, masteringPreset } from '../audio/mastering/mastering';
import {
  forgetMixOf,
  loadReference,
  measureMix,
  mixKey,
  removeReference,
  restoreReference,
  tonalDifference,
  useMixAnalysis,
  useReference,
} from '../app/masterTools';
import { AUDIO_ACCEPT } from '../store/audioStore';
import './mastering.css';

const COLOR = '#c9c9d0';

// ---- Shared -------------------------------------------------------------------------------------

/** Re-render on every change of the master bus (A/B, the reference, the measured loudness). */
function useMasterBus(): number {
  const [n, setN] = useState(0);
  useEffect(() => masterBus.subscribe(() => setN((x) => x + 1)), []);
  return n;
}

/** One decimal, with a true minus sign (and never "−0.0"). */
const f1 = (v: number) => {
  const t = Math.abs(v).toFixed(1);
  return v < 0 && t !== '0.0' ? `−${t}` : t;
};
const fmtLufs = (v: number | undefined | null) => (v === undefined || v === null || !Number.isFinite(v) ? '–' : f1(v));
const fmtGr = (db: number | undefined) => (db === undefined || !(db < -0.05) ? '0.0' : `−${Math.abs(db).toFixed(1)}`);
const fmtSigned = (v: number, d = 1) => `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${Math.abs(v).toFixed(d)}`;

function setMastering(fn: (m: MasteringFx | undefined) => MasteringFx | undefined, merge?: string) {
  change((s) => {
    const cur = s.mixer?.master?.mastering;
    const next = fn(cur);
    if (next === cur) return s;
    const master = { ...s.mixer?.master };
    if (next) master.mastering = next;
    else delete master.mastering;
    const mixer: MixerFx = { ...s.mixer };
    if (master.eq || master.glue || master.mastering) mixer.master = master;
    else delete mixer.master;
    const { mixer: _old, ...rest } = s;
    return mixer.delay || mixer.master ? { ...rest, mixer } : rest;
  }, merge);
}

/** Measure the song (and with mastering on, master it to its target), saying what went wrong if it can't. */
async function measure(): Promise<boolean> {
  const style = getState().style;
  if (!style) return false;
  try {
    await measureMix(style);
    return true;
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') toast('Canceled.');
    else toast(e instanceof Error ? e.message : 'The mix could not be measured.');
    return false;
  }
}

/** Two buttons, one chosen: A/B switches. */
function Ab<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="seg mst-ab" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} className="seg__btn" role="radio" aria-checked={value === o.id} disabled={disabled} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stat({ label, value, unit, title, tone }: { label: string; value: string; unit: string; title?: string; tone?: 'ok' | 'warn' }) {
  return (
    <div className="mst-stat" title={title} data-tone={tone}>
      <span className="mst-stat__label">{label}</span>
      <span className="mst-stat__value">
        {value}
        <small>{unit}</small>
      </span>
    </div>
  );
}

/** While playing: loudness now (momentary, short-term, integrated since Play), the highest true peak and the gain reduction. */
function LiveLoudness({ withReduction }: { withReduction: boolean }) {
  const refs = useRef<Record<string, HTMLElement | null>>({});
  useFrames(true, () => {
    const r = masterBus.reading();
    const set = (k: string, text: string) => {
      const el = refs.current[k];
      if (el && el.textContent !== text) el.textContent = text;
    };
    set('m', fmtLufs(r?.momentary));
    set('s', fmtLufs(r?.shortTerm));
    set('i', fmtLufs(r?.integrated));
    set('p', r && Number.isFinite(r.truePeak) ? f1(r.truePeak) : '–');
    const bar = (k: string, db: number) => {
      const el = refs.current[k];
      if (el) el.style.width = `${Math.min(100, (-db / 12) * 100)}%`;
    };
    bar('g', r?.glue ?? 0);
    bar('l', r?.limiter ?? 0);
    set('gt', fmtGr(r?.glue));
    set('lt', fmtGr(r?.limiter));
  });
  const cell = (k: string, label: string, unit: string, title: string) => (
    <div className="mst-stat" title={title}>
      <span className="mst-stat__label">{label}</span>
      <span className="mst-stat__value">
        <span ref={(el) => void (refs.current[k] = el)}>–</span>
        <small>{unit}</small>
      </span>
    </div>
  );
  return (
    <div className="mst-live" aria-label="Loudness while playing">
      <div className="mst-stats">
        {cell('m', 'Momentary', 'LUFS', 'The last 400 ms')}
        {cell('s', 'Short-term', 'LUFS', 'The last 3 seconds')}
        {cell('i', 'Integrated', 'LUFS', 'Since Play was pressed')}
        {cell('p', 'True peak', 'dBTP', 'The highest point, between samples too, since Play was pressed')}
        <button className="btn btn--small mst-live__reset" title="Measure from now on" onClick={() => masterBus.resetMeter()}>
          Reset
        </button>
      </div>
      {withReduction && (
        <div className="mst-gr" aria-label="Gain reduction">
          {(
            [
              ['g', 'gt', 'Glue'],
              ['l', 'lt', 'Limiter'],
            ] as const
          ).map(([b, t, label]) => (
            <div key={b} className="mst-gr__row">
              <span>{label}</span>
              <div className="mst-gr__bar">
                <div ref={(el) => void (refs.current[b] = el)} />
              </div>
              <output ref={(el) => void (refs.current[t] = el)}>0.0</output>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- Mastering ----------------------------------------------------------------------------------

const K = {
  target: { min: R.target[0], max: R.target[1], def: -14, fmt: (v: number) => `${f1(v)} LUFS` },
  ceiling: { min: R.ceiling[0], max: R.ceiling[1], def: -1, fmt: (v: number) => `${f1(v)} dBTP` },
  gain: { min: R.gain[0], max: R.gain[1], def: 0, fmt: (v: number) => `${fmtSigned(v)} dB` },
  lowFreq: { min: R.lowFreq[0], max: R.lowFreq[1], def: 100, log: true, fmt: (v: number) => `${Math.round(v)} Hz` },
  midFreq: {
    min: R.midFreq[0],
    max: R.midFreq[1],
    def: 1000,
    log: true,
    fmt: (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`),
  },
  highFreq: { min: R.highFreq[0], max: R.highFreq[1], def: 10000, log: true, fmt: (v: number) => `${(v / 1000).toFixed(1)} kHz` },
  lowCut: { min: R.lowCut[0], max: R.lowCut[1], def: 20, log: true, fmt: (v: number) => (v <= 20.5 ? 'Off' : `${Math.round(v)} Hz`) },
  threshold: { min: R.threshold[0], max: R.threshold[1], def: -12, fmt: (v: number) => `${f1(v)} dB` },
  ratio: { min: R.ratio[0], max: R.ratio[1], def: 2, log: true, fmt: (v: number) => `${v.toFixed(1)}:1` },
  attack: { min: R.attack[0], max: R.attack[1], def: 30, log: true, fmt: (v: number) => `${Math.round(v)} ms` },
  glueRelease: { min: R.glueRelease[0], max: R.glueRelease[1], def: 200, log: true, fmt: (v: number) => `${Math.round(v)} ms` },
  width: { min: R.width[0], max: R.width[1], def: 1, fmt: (v: number) => `${Math.round(v * 100)}%` },
  release: { min: R.release[0], max: R.release[1], def: 100, log: true, fmt: (v: number) => `${Math.round(v)} ms` },
} satisfies Record<string, KnobSpec>;

export function MasteringPanel({ style }: { style: Style }) {
  useMasterBus();
  const m = style.mixer?.master?.mastering;
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    masterBus.setMasteringOpen(true);
    return () => masterBus.setMasteringOpen(false);
  }, []);
  const on = !!m?.on;
  const current = !!m && fitCurrent(style, m);
  const fit = m?.fit;

  const choose = async (id: Exclude<MasteringPreset, 'custom'>) => {
    // One click: the preset's chain, then the song heard out and mastered to its target.
    setMastering((cur) => ({ ...masteringPreset(id), ...(cur?.fit ? { fit: cur.fit } : {}) }));
    setBusy(true);
    await measure();
    setBusy(false);
  };
  // A preset asked for by the command search ("Master: EDM loud").
  const chooseNow = useRef(choose);
  chooseNow.current = choose;
  useEffect(() => {
    const offs = MASTERING_PRESETS.map((p) => {
      const what = `mastering:preset:${p.id}`;
      const take = () => {
        if (takeRequest(what)) void chooseNow.current(p.id as Exclude<MasteringPreset, 'custom'>);
      };
      take();
      return onRequest(what, take);
    });
    return () => offs.forEach((off) => off());
  }, []);
  const again = async () => {
    setBusy(true);
    await measure();
    setBusy(false);
  };
  const edit = (patch: Partial<MasteringFx>, k?: string) => setMastering((cur) => (cur ? { ...cur, ...patch, preset: 'custom' } : cur), k && `mastering-${k}`);
  const knob = (
    key: 'target' | 'ceiling' | 'lowCut' | 'lowGain' | 'lowFreq' | 'midGain' | 'midFreq' | 'highGain' | 'highFreq' | 'width' | 'release',
    label: string,
    spec: KnobSpec,
  ) => m && <Knob label={label} value={m[key]} spec={spec} color={COLOR} onChange={(v) => edit({ [key]: v }, key)} />;
  const glueKnob = (key: 'threshold' | 'ratio' | 'attack' | 'release', label: string, spec: KnobSpec) =>
    m && (
      <Knob label={label} value={m.glue[key]} spec={spec} color={COLOR} onChange={(v) => edit({ glue: { ...m.glue, on: true, [key]: v } }, `glue-${key}`)} />
    );

  const ab = async (l: 'mastered' | 'original') => {
    await transport.start();
    masterBus.setListen(l);
  };

  return (
    <div className="mxr-fx mst" data-on={on}>
      <div className="mxr-fx__side">
        <Power on={on} label="Mastering" onChange={(v) => (m ? edit({ on: v }) : void choose('streaming'))} />
        <div className="mst-presets" role="group" aria-label="Master with a preset">
          {MASTERING_PRESETS.map((p) => (
            <button
              key={p.id}
              className="btn btn--small mst-preset"
              aria-pressed={m?.preset === p.id}
              disabled={busy}
              title={p.about}
              onClick={() => void choose(p.id)}
            >
              {p.name}
            </button>
          ))}
        </div>
        {m && (
          <button className="btn btn--small" disabled={busy} title="Hear the whole song out again and master it to the target" onClick={() => void again()}>
            {busy ? 'Listening…' : current ? 'Measure again' : 'Master again'}
          </button>
        )}
      </div>

      <div className="mst-main">
        {!m ? (
          <p className="hint mst-about">
            Choose a preset: the whole song is heard out and mastered to its loudness, with EQ, glue, stereo width and a true-peak limiter. Playing, WAV and MP3
            files all use it.
          </p>
        ) : (
          <>
            <div className="mst-head">
              <strong>{masteringName(m)}</strong>
              {fit ? (
                <span className="mst-result">
                  {fmtLufs(fit.before)} LUFS <span aria-hidden="true">→</span> <b>{fmtLufs(fit.after)} LUFS</b>
                </span>
              ) : (
                <span className="mst-result">Not measured yet</span>
              )}
            </div>
            {fit && !current && !busy && (
              <p className="mst-stale" role="status">
                The mix or the settings changed since it was measured. {on ? 'Master again to hit the target exactly (files are always mastered exactly).' : ''}
              </p>
            )}
            <div className="mst-stats">
              <Stat label="Target" value={fmtLufs(m.target)} unit="LUFS" />
              <Stat
                label="Integrated"
                value={fmtLufs(fit?.after)}
                unit="LUFS"
                title="The whole song, mastered"
                tone={fit && Math.abs(fit.after - m.target) <= 0.3 ? 'ok' : undefined}
              />
              <Stat
                label="True peak"
                value={fit ? f1(fit.peak) : '–'}
                unit="dBTP"
                title={`Ceiling ${f1(m.ceiling)} dBTP`}
                tone={fit ? (fit.peak <= m.ceiling + 0.1 ? 'ok' : 'warn') : undefined}
              />
              <Stat label="Range" value={fit ? f1(fit.range) : '–'} unit="LU" title="Loudness range (LRA): how much the loudness moves" />
              <Stat
                label="Gain"
                value={fit ? fmtSigned(fit.after - fit.before) : '–'}
                unit="dB"
                title="How much louder (or quieter) mastering makes the song"
              />
            </div>
            {masterBus.canPlay ? (
              <>
                <div className="mst-row">
                  <Ab
                    label="Listen to"
                    value={masterBus.listen}
                    disabled={!on}
                    options={[
                      { id: 'mastered', label: 'Mastered' },
                      { id: 'original', label: 'Original' },
                    ]}
                    onChange={(l) => void ab(l)}
                  />
                  <label
                    className="bar__group mst-check"
                    title="The mastered sound turned down to the original's loudness while comparing, so you hear the tone, not just louder"
                  >
                    <input type="checkbox" checked={masterBus.matchOriginal} disabled={!on} onChange={(e) => masterBus.setMatchOriginal(e.target.checked)} />
                    Same loudness
                  </label>
                </div>
                <LiveLoudness withReduction={on} />
              </>
            ) : (
              <p className="hint">This browser can’t master while playing; WAV and MP3 files are mastered all the same.</p>
            )}
          </>
        )}
      </div>

      {m && (
        <div className="mxr-knobs">
          <div className="mxr-knobs__group" aria-label="Loudness">
            {knob('target', 'Target', K.target)}
            {knob('ceiling', 'Ceiling', K.ceiling)}
            {knob('release', 'Release', K.release)}
            <button
              className="mxr-power mst-mini"
              aria-pressed={m.clip}
              title="A soft clipper before the limiter: rounds off the tallest peaks, so the mix gets loud without the limiter pumping"
              onClick={() => edit({ clip: !m.clip })}
            >
              <span className="mxr-power__lamp" aria-hidden="true" />
              Clipper
            </button>
          </div>
          <div className="mxr-knobs__group" aria-label="EQ">
            {knob('lowCut', 'Low cut', K.lowCut)}
            {knob('lowGain', 'Low', K.gain)}
            {knob('lowFreq', 'Low freq', K.lowFreq)}
            {knob('midGain', 'Mid', K.gain)}
            {knob('midFreq', 'Mid freq', K.midFreq)}
            {knob('highGain', 'High', K.gain)}
            {knob('highFreq', 'High freq', K.highFreq)}
          </div>
          <div className="mxr-knobs__group mst-glue" aria-label="Glue" data-on={m.glue.on}>
            <button
              className="mxr-power mst-mini"
              aria-pressed={m.glue.on}
              title="The glue compressor"
              onClick={() => edit({ glue: { ...m.glue, on: !m.glue.on } })}
            >
              <span className="mxr-power__lamp" aria-hidden="true" />
              Glue
            </button>
            {glueKnob('threshold', 'Threshold', K.threshold)}
            {glueKnob('ratio', 'Ratio', K.ratio)}
            {glueKnob('attack', 'Attack', K.attack)}
            {glueKnob('release', 'Release', K.glueRelease)}
          </div>
          <div className="mxr-knobs__group" aria-label="Stereo">
            {knob('width', 'Width', K.width)}
            <button
              className="mxr-power mst-mini"
              aria-pressed={m.monoBass}
              title="Keeps the lows (under about 120 Hz) in the middle: tighter on club systems and phones"
              onClick={() => edit({ monoBass: !m.monoBass })}
            >
              <span className="mxr-power__lamp" aria-hidden="true" />
              Mono bass
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Reference ----------------------------------------------------------------------------------

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** One band's share of the sound as a bar (−30 … 0 dB). */
function BandBar({ db, kind }: { db: number; kind: 'mix' | 'ref' }) {
  const pct = Number.isFinite(db) ? Math.max(2, Math.min(100, ((db + 30) / 30) * 100)) : 0;
  return (
    <div className="mst-band__bar" data-kind={kind}>
      <div style={{ width: `${pct}%` }} />
    </div>
  );
}

export function ReferencePanel({ style }: { style: Style }) {
  useMasterBus();
  const ref = useReference();
  const mix = useMixAnalysis();
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [, tick] = useState(0);
  useEffect(() => forgetMixOf(getState().style), [style.id]);
  useEffect(() => {
    void restoreReference();
    masterBus.setReferenceOpen(true);
    return () => masterBus.setReferenceOpen(false);
  }, []);
  // The reference's place while it plays.
  const following = masterBus.compare === 'reference';
  useEffect(() => {
    if (!following) return;
    const t = window.setInterval(() => tick((x) => (x + 1) % 1000), 250);
    return () => window.clearInterval(t);
  }, [following]);
  const mixHere = mix && mix.styleId === style.id ? mix : null;
  const stale = !!mixHere && mixHere.key !== mixKey(style);
  const r = ref.state === 'ready' ? ref.ref : null;
  const offset = masterBus.referenceOffset();

  const open = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    const ok = await loadReference(f);
    setBusy(false);
    if (ok && !mixHere) void measureNow();
  };
  const measureNow = async () => {
    setBusy(true);
    await measure();
    setBusy(false);
  };
  const compare = async (c: 'mix' | 'reference') => {
    await transport.start();
    masterBus.setCompare(c);
  };

  const rows: { label: string; mix: number | undefined; ref: number | undefined; unit: string; band?: 'low' | 'mid' | 'high' }[] = [
    { label: 'Lows', mix: mixHere?.tonal.low, ref: r?.tonal.low, unit: 'dB', band: 'low' },
    { label: 'Mids', mix: mixHere?.tonal.mid, ref: r?.tonal.mid, unit: 'dB', band: 'mid' },
    { label: 'Highs', mix: mixHere?.tonal.high, ref: r?.tonal.high, unit: 'dB', band: 'high' },
  ];
  const loudDiff = mixHere && r ? mixHere.loudness.integrated - r.loudness.integrated : null;

  return (
    <div className="mxr-fx mst" data-on={true}>
      <div className="mxr-fx__side">
        <button className="btn btn--small" disabled={busy} onClick={() => file.current?.click()}>
          {r ? 'Open another song…' : 'Open a song…'}
        </button>
        <input ref={file} type="file" accept={AUDIO_ACCEPT} hidden onChange={(e) => void open(e.target.files?.[0]).finally(() => (e.target.value = ''))} />
        {r && (
          <button className="btn btn--ghost btn--small" onClick={() => void removeReference()}>
            Remove
          </button>
        )}
        <button className="btn btn--small" disabled={busy} title="Hear the whole song out and measure it as it plays" onClick={() => void measureNow()}>
          {busy ? 'Listening…' : mixHere ? 'Measure the mix again' : 'Measure the mix'}
        </button>
        <p className="hint mst-private">The song stays on this device. It is never uploaded or saved in the project.</p>
      </div>

      <div className="mst-main">
        {ref.state === 'loading' && <p className="hint">Reading “{ref.name}”…</p>}
        {ref.state === 'error' && (
          <p className="mst-stale" role="alert">
            {ref.message}
          </p>
        )}
        {!r && ref.state !== 'loading' && (
          <p className="hint mst-about">
            Open a finished song you like the sound of. Switch between it and your mix at the same loudness, and compare loudness and the balance of lows, mids
            and highs.
          </p>
        )}
        {r && (
          <>
            <div className="mst-head">
              <strong className="mst-name" title={r.name}>
                {r.name}
              </strong>
              <span className="mst-result">{fmtTime(r.duration)}</span>
            </div>
            <div className="mst-row">
              <Ab
                label="Listen to"
                value={masterBus.compare}
                disabled={!masterBus.canPlay}
                options={[
                  { id: 'mix', label: 'Mix' },
                  { id: 'reference', label: 'Reference' },
                ]}
                onChange={(c) => void compare(c)}
              />
              <label className="bar__group mst-check" title="The louder of the two turned down to the quieter, so you compare the sound, not the level">
                <input type="checkbox" checked={masterBus.matchReference} onChange={(e) => masterBus.setMatchReference(e.target.checked)} />
                Same loudness
              </label>
              {offset && (
                <span className="mst-offset">
                  {offset.mix < 0
                    ? `Mix ${fmtSigned(offset.mix)} dB`
                    : offset.reference < 0
                      ? `Reference ${fmtSigned(offset.reference)} dB`
                      : 'Already the same'}
                </span>
              )}
              {!mixHere && masterBus.matchReference && <span className="mst-offset">Measure the mix to match</span>}
            </div>
            <div className="mst-seek">
              <span>{fmtTime(masterBus.referenceTime())}</span>
              <input
                type="range"
                min={0}
                max={Math.max(1, r.duration)}
                step={0.1}
                value={masterBus.referenceTime()}
                aria-label="Reference position"
                onChange={(e) => masterBus.seekReference(Number(e.target.value))}
              />
              <button
                className="btn btn--small"
                title="Its loudest part: usually the drop or the chorus"
                onClick={() => masterBus.seekReference(Math.max(0, r.loudness.shortTermMaxAt - 3))}
              >
                Loudest part
              </button>
            </div>
          </>
        )}
        {(r || mixHere) && (
          <table className="mst-table">
            <thead>
              <tr>
                <th />
                <th>Mix{mixHere?.mastered ? ' (mastered)' : ''}</th>
                <th>Reference</th>
                <th>Difference</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Loudness</th>
                <td>{mixHere ? `${fmtLufs(mixHere.loudness.integrated)} LUFS` : '–'}</td>
                <td>{r ? `${fmtLufs(r.loudness.integrated)} LUFS` : '–'}</td>
                <td>
                  {loudDiff === null
                    ? '–'
                    : Math.abs(loudDiff) < 0.5
                      ? 'About the same'
                      : `Mix ${Math.abs(loudDiff).toFixed(1)} LU ${loudDiff > 0 ? 'louder' : 'quieter'}`}
                </td>
              </tr>
              <tr>
                <th>True peak</th>
                <td>{mixHere ? `${f1(mixHere.loudness.truePeak)} dBTP` : '–'}</td>
                <td>{r ? `${f1(r.loudness.truePeak)} dBTP` : '–'}</td>
                <td />
              </tr>
              <tr>
                <th>Range</th>
                <td>{mixHere ? `${f1(mixHere.loudness.range)} LU` : '–'}</td>
                <td>{r ? `${f1(r.loudness.range)} LU` : '–'}</td>
                <td>
                  {mixHere && r
                    ? Math.abs(mixHere.loudness.range - r.loudness.range) < 1
                      ? 'About the same'
                      : mixHere.loudness.range > r.loudness.range
                        ? 'Mix moves more'
                        : 'Mix moves less'
                    : ''}
                </td>
              </tr>
              {rows.map((row) => (
                <tr key={row.label} className="mst-band">
                  <th>{row.label}</th>
                  <td>
                    {row.mix !== undefined && <BandBar db={row.mix} kind="mix" />}
                    {row.mix !== undefined ? `${f1(row.mix)} ${row.unit}` : '–'}
                  </td>
                  <td>
                    {row.ref !== undefined && <BandBar db={row.ref} kind="ref" />}
                    {row.ref !== undefined ? `${f1(row.ref)} ${row.unit}` : '–'}
                  </td>
                  <td>{row.mix !== undefined && row.ref !== undefined ? tonalDifference(row.mix, row.ref).words : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {stale && <p className="mst-stale">The mix changed since it was measured.</p>}
        {(r || mixHere) && <p className="hint mst-note">Lows: under 250 Hz. Mids: 250 Hz to 4 kHz. Highs: over 4 kHz. Each is its share of the whole sound.</p>}
      </div>
    </div>
  );
}

/** The master strip's mastering button: its lamp (on/off) and its preset, opening the panel. */
export function MasteringSlot({ style, onOpen }: { style: Style; onOpen: () => void }) {
  useMasterBus();
  const m = style.mixer?.master?.mastering;
  const on = !!m?.on;
  return (
    <span className="mxr-slot mst-slot" data-on={on} data-used={on}>
      <button
        className="mxr-slot__lamp"
        aria-pressed={on}
        aria-label="Mastering on"
        title={m ? `Mastering: ${on ? 'on (click to bypass)' : 'off'}` : 'Mastering: choose a preset'}
        onClick={() => (m ? setMastering((cur) => (cur ? { ...cur, on: !cur.on } : cur)) : onOpen())}
      />
      <button className="mxr-slot__name" title="Mastering: presets, loudness, A/B" onClick={onOpen}>
        {m ? `Master: ${masteringName(m)}` : 'Master'}
        {on && masterBus.listen === 'original' ? ' (original)' : ''}
      </button>
    </span>
  );
}
