// The FX pads (play/perfPads.ts): performance effects on the whole mix,
// held or latched, in time with the beat. In Make's lower tabs and in Play
// live's, beside the keys.

import { useSyncExternalStore } from 'react';
import { ECHO_BEATS, GATE_RATES, PERF_PADS, SWEEP_BEATS, TAPE_BEATS, perfPads, type PerfPadId } from '../play/perfPads';
import './perform.css';

let version = 0;
const sub = (l: () => void) =>
  perfPads.subscribe(() => {
    version++;
    l();
  });

function usePads() {
  useSyncExternalStore(sub, () => version);
  return perfPads;
}

/** What each pad shows: a big label and a small one. */
const FACE: Record<PerfPadId, [string, string]> = {
  rep4: ['1/4', 'Repeat'],
  rep8: ['1/8', 'Repeat'],
  rep16: ['1/16', 'Repeat'],
  rep32: ['1/32', 'Repeat'],
  gate: ['Gate', 'Chop'],
  lowpass: ['Low-pass', 'Sweep'],
  highpass: ['High-pass', 'Sweep'],
  tape: ['Tape stop', 'Slow down'],
  reverb: ['Reverb', 'Throw'],
  echo: ['Echo', 'Throw'],
};

const beats = (b: number) =>
  b === 0.75 ? '1/8 dotted' : b === 0.5 ? '1/8' : b === 0.25 ? '1/16' : b === 1 ? '1 beat' : b % 4 === 0 ? `${b / 4} bar${b > 4 ? 's' : ''}` : `${b} beats`;

export function PerfPads({ writeOption = false, compact = false }: { writeOption?: boolean; compact?: boolean }) {
  const pads = usePads();
  const s = pads.settings;
  return (
    <div className="fxpads" data-compact={compact || undefined}>
      <div className="fxpads__grid" role="group" aria-label="FX pads">
        {PERF_PADS.map((p) => {
          const [big, small] = FACE[p.id];
          return (
            <button
              key={p.id}
              className="fxpad"
              data-learn={`fx.${p.id}`}
              data-kind={p.id.startsWith('rep') ? 'repeat' : p.id}
              aria-pressed={pads.active(p.id)}
              aria-label={p.name}
              title={`${p.name}${s.latch ? ' (press again to stop)' : ' (hold)'}`}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture?.(e.pointerId);
                pads.down(p.id);
              }}
              onPointerUp={() => pads.up(p.id)}
              onPointerCancel={() => pads.up(p.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.repeat) {
                  e.preventDefault();
                  pads.down(p.id);
                }
              }}
              onKeyUp={(e) => e.key === 'Enter' && pads.up(p.id)}
              onContextMenu={(e) => e.preventDefault()}
            >
              <span className="fxpad__big">{big}</span>
              <span className="fxpad__small">{small}</span>
            </button>
          );
        })}
      </div>
      <div className="fxpads__set">
        <button
          className="btn btn--small"
          aria-pressed={s.latch}
          title={s.latch ? 'Latch is on: a pad stays on until pressed again' : 'Latch: a pad stays on until pressed again'}
          onClick={() => pads.setSettings({ latch: !s.latch })}
        >
          Latch
        </button>
        <label className="fxpads__opt">
          <span>Sweep</span>
          <select className="input" value={s.sweepBeats} onChange={(e) => pads.setSettings({ sweepBeats: Number(e.target.value) })}>
            {SWEEP_BEATS.map((b) => (
              <option key={b} value={b}>
                {beats(b)}
              </option>
            ))}
          </select>
        </label>
        <label className="fxpads__opt">
          <span>Gate</span>
          <select className="input" value={s.gateRate} onChange={(e) => pads.setSettings({ gateRate: Number(e.target.value) })}>
            {GATE_RATES.map((r) => (
              <option key={r} value={r}>
                1/{r}
              </option>
            ))}
          </select>
        </label>
        <label className="fxpads__opt">
          <span>Tape stop</span>
          <select className="input" value={s.tapeBeats} onChange={(e) => pads.setSettings({ tapeBeats: Number(e.target.value) })}>
            {TAPE_BEATS.map((b) => (
              <option key={b} value={b}>
                {beats(b)}
              </option>
            ))}
          </select>
        </label>
        <label className="fxpads__opt">
          <span>Echo</span>
          <select className="input" value={s.echoBeats} onChange={(e) => pads.setSettings({ echoBeats: Number(e.target.value) })}>
            {ECHO_BEATS.map((b) => (
              <option key={b} value={b}>
                {b === 1 ? '1/4' : beats(b)}
              </option>
            ))}
          </select>
        </label>
        {writeOption && (
          <label
            className="fxpads__opt fxpads__write"
            title="Filter sweeps and reverb throws played while a section loops are written into every part's automation (the other pads play live only)"
          >
            <input type="checkbox" checked={s.write} onChange={(e) => pads.setSettings({ write: e.target.checked })} />
            <span>Write to automation</span>
          </label>
        )}
        <span className="bar__grow" />
        <button className="btn btn--small" disabled={!pads.anyOn()} onClick={() => pads.allOff()}>
          All off
        </button>
      </div>
    </div>
  );
}
