// The Mix page's multiband compressor and transient shaper panels (a part's
// inserts, and the master's multiband): on/off, presets, a picture of what
// it does, and the knobs. The sound is audio/dynamics.

import { useMemo } from 'react';
import type { MultibandFx, TransientFx } from '../model';
import { dynamicsDsp } from '../audio/dynamics/dsp';
import { MULTIBAND_PRESETS, MULTIBAND_RANGES, TRANSIENT_PRESETS, TRANSIENT_RANGES, type DynRange } from '../audio/dynamics/settings';
import { Knob, Power, type KnobSpec } from './mixerControls';

const DSP = dynamicsDsp();

const trimNum = (x: number, d: number) => Number(x.toFixed(d)).toString();
const fmtHz = (v: number) => (v >= 1000 ? `${trimNum(v / 1000, v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`);
const fmtDb = (v: number) => `${v > 0.05 ? '+' : ''}${trimNum(v, 1)} dB`;
const fmtPct = (v: number) => `${Math.round(v * 100)}%`;
const fmtSigned = (v: number) => `${v > 0.005 ? '+' : ''}${Math.round(v * 100)}%`;

function spec(ranges: readonly DynRange[], key: string, def: number): KnobSpec {
  const r = ranges.find((x) => x.key === key)!;
  const fmt = r.unit === 'Hz' ? fmtHz : r.unit === 'dB' ? fmtDb : r.min < 0 ? fmtSigned : fmtPct;
  return { min: r.min, max: r.max, def, log: r.log, fmt };
}

type OnFx<T> = (v: T, merge?: string) => void;

function Presets<T>({
  label,
  list,
  onPick,
}: {
  label: string;
  list: readonly { id: string; name: string; about: string; settings: T }[];
  onPick: (s: T) => void;
}) {
  return (
    <select
      className="input mxr-fx__preset"
      aria-label={`${label} preset`}
      value=""
      onChange={(e) => {
        const p = list.find((x) => x.id === e.target.value);
        if (p) onPick(p.settings);
      }}
    >
      <option value="">{label} preset…</option>
      {list.map((p) => (
        <option key={p.id} value={p.id} title={p.about}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

// ---- Multiband ---------------------------------------------------------------------------

export function MultibandPanel({ fx, color, label, onChange }: { fx: MultibandFx; color: string; label: string; onChange: OnFx<MultibandFx> }) {
  const k = (key: keyof Omit<MultibandFx, 'on'>, name: string) => {
    const d = MULTIBAND_PRESETS[0]!.settings[key];
    return (
      <Knob label={name} value={fx[key]} spec={spec(MULTIBAND_RANGES, key, d)} color={color} onChange={(v) => onChange({ ...fx, on: true, [key]: v }, key)} />
    );
  };
  return (
    <div className="mxr-fx" data-on={fx.on}>
      <div className="mxr-fx__side">
        <Power on={fx.on} label={label} onChange={(on) => onChange({ ...fx, on })} />
        <Presets label="Multiband" list={MULTIBAND_PRESETS} onPick={(s) => onChange({ ...s, on: true })} />
      </div>
      <MultibandGraph fx={fx} color={color} />
      <div className="mxr-knobs">
        <div className="mxr-knobs__group" aria-label="Amount">
          {k('depth', 'Depth')}
          {k('time', 'Time')}
          {k('up', 'Upward')}
          {k('down', 'Downward')}
        </div>
        <div className="mxr-knobs__group" aria-label="Bands">
          {k('lowX', 'Low/mid')}
          {k('highX', 'Mid/high')}
          {k('lowGain', 'Low')}
          {k('midGain', 'Mid')}
          {k('highGain', 'High')}
        </div>
        <div className="mxr-knobs__group" aria-label="Level">
          {k('inGain', 'In')}
          {k('outGain', 'Out')}
        </div>
      </div>
    </div>
  );
}

const BAND_NAMES = ['Low', 'Mid', 'High'];

/** Each band's level in against level out (dB, −72 to 0), with the gains. */
function MultibandGraph({ fx, color }: { fx: MultibandFx; color: string }) {
  const W = 120;
  const H = 96;
  const lo = -72;
  const pos = (db: number) => ((Math.max(lo, Math.min(0, db)) - lo) / -lo) * W;
  const gains = [fx.lowGain, fx.midGain, fx.highGain];
  const paths = [0, 1, 2].map((b) => {
    const pts = Array.from({ length: 73 }, (_, i) => lo + i);
    return pts
      .map((x, i) => {
        const inn = x + fx.inGain;
        const out = inn + DSP.bandCurve(b, inn, fx) + gains[b]! + fx.outGain;
        return `${i ? 'L' : 'M'}${pos(x).toFixed(1)} ${(H - (pos(out) / W) * H).toFixed(1)}`;
      })
      .join(' ');
  });
  return (
    <svg className="mxr-graph mxr-graph--dyn" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Multiband curves: level in against level out, per band">
      <line className="mxr-graph__grid" x1={0} y1={H} x2={W} y2={0} />
      {paths.map((d, b) => (
        <path key={b} className="mxr-graph__line" d={d} style={{ stroke: color, opacity: (fx.on ? 1 : 0.4) * [1, 0.7, 0.45][b]! }}>
          <title>{BAND_NAMES[b]}</title>
        </path>
      ))}
    </svg>
  );
}

// ---- Transient shaper ------------------------------------------------------------------------

export function TransientPanel({ fx, color, onChange }: { fx: TransientFx; color: string; onChange: OnFx<TransientFx> }) {
  const k = (key: keyof Omit<TransientFx, 'on'>, name: string) => (
    <Knob label={name} value={fx[key]} spec={spec(TRANSIENT_RANGES, key, 0)} color={color} onChange={(v) => onChange({ ...fx, on: true, [key]: v }, key)} />
  );
  return (
    <div className="mxr-fx" data-on={fx.on}>
      <div className="mxr-fx__side">
        <Power on={fx.on} label="Transient shaper" onChange={(on) => onChange({ ...fx, on })} />
        <Presets label="Transient" list={TRANSIENT_PRESETS} onPick={(s) => onChange({ ...s, on: true })} />
      </div>
      <TransientGraph fx={fx} color={color} />
      <div className="mxr-knobs">
        <div className="mxr-knobs__group">
          {k('attack', 'Attack')}
          {k('sustain', 'Sustain')}
          {k('out', 'Output')}
        </div>
      </div>
    </div>
  );
}

const RATE = 8000;
const HIT = (() => {
  // One drum-like hit: a quick rise and a decay, as a 180 Hz tone.
  const n = Math.round(RATE * 0.36);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE - 0.02;
    x[i] = t < 0 ? 0 : 0.6 * Math.min(1, t / 0.001) * Math.exp(-t / 0.07) * Math.sin(2 * Math.PI * 180 * t);
  }
  return x;
})();

/** The envelope of `x` in `points` steps (peak of each). */
function envelope(x: Float32Array, points: number): number[] {
  const step = Math.floor(x.length / points);
  return Array.from({ length: points }, (_, p) => {
    let m = 0;
    for (let i = p * step; i < (p + 1) * step; i++) m = Math.max(m, Math.abs(x[i]!));
    return m;
  });
}

/** A hit before (gray) and after (the part's color). */
function TransientGraph({ fx, color }: { fx: TransientFx; color: string }) {
  const W = 200;
  const H = 96;
  const points = 100;
  const dry = useMemo(() => envelope(HIT, points), []);
  const wet = useMemo(() => {
    const L = HIT.slice();
    DSP.makeTransient(RATE, fx).process(L, L.slice(), L.length);
    return envelope(L, points);
  }, [fx]);
  const top = Math.max(0.6, ...wet);
  const path = (e: number[]) => e.map((v, i) => `${i ? 'L' : 'M'}${((i / (points - 1)) * W).toFixed(1)} ${(H - 4 - (v / top) * (H - 8)).toFixed(1)}`).join(' ');
  return (
    <svg className="mxr-graph" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="A hit before and after the transient shaper">
      <path className="mxr-graph__grid" d={path(dry)} style={{ fill: 'none' }} />
      <path className="mxr-graph__line" d={path(wet)} style={{ stroke: color, opacity: fx.on ? 1 : 0.4 }} />
    </svg>
  );
}
