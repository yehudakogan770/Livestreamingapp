// The note editor's Roll panel (drums: paint rolls along a drum's row) and
// Glide panel (other parts: 808 glide for the part and slides on chosen
// notes). PianoRoll.tsx opens them from its tool bar.

import { useState, useSyncExternalStore } from 'react';
import type { Track } from '../model';
import { setTrack } from '../store/state';
import { DEFAULT_ROLL, ROLL_RAMPS, ROLL_RAMP_NAMES, ROLL_RATES, ROLL_RATE_NAMES, type RollSettings } from '../theory/roll';
import { DEFAULT_GLIDE_MS, MAX_GLIDE_MS, MIN_GLIDE_MS, glideMs, glideOf } from '../app/glide';

// ---- Roll settings (kept for the visit, and the rate and ramp on the device) ----------

const ROLL_KEY = 'producer.roll';
let roll: RollSettings = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(ROLL_KEY) ?? 'null') as Partial<RollSettings> | null;
    if (!v) return DEFAULT_ROLL;
    return {
      rate: (ROLL_RATES as readonly string[]).includes(v.rate as string) ? v.rate! : DEFAULT_ROLL.rate,
      ramp: (ROLL_RAMPS as readonly string[]).includes(v.ramp as string) ? v.ramp! : DEFAULT_ROLL.ramp,
      low: typeof v.low === 'number' ? Math.max(1, Math.min(127, Math.round(v.low))) : DEFAULT_ROLL.low,
      high: typeof v.high === 'number' ? Math.max(1, Math.min(127, Math.round(v.high))) : DEFAULT_ROLL.high,
    };
  } catch {
    return DEFAULT_ROLL;
  }
})();
const rollListeners = new Set<() => void>();

/** The roll last set (rate, ramp and velocities), for the editor and Step Rec. */
export function rollSettings(): RollSettings {
  return roll;
}

export function setRollSettings(patch: Partial<RollSettings>) {
  roll = { ...roll, ...patch };
  try {
    localStorage.setItem(ROLL_KEY, JSON.stringify(roll));
  } catch {
    // Not kept (private window): it still works for this visit.
  }
  for (const l of rollListeners) l();
}

export function useRollSettings(): RollSettings {
  return useSyncExternalStore(
    (l) => {
      rollListeners.add(l);
      return () => rollListeners.delete(l);
    },
    () => roll,
  );
}

/** The roll's rate, ramp and velocities: the fields of the Roll panel and of Step Rec's roll. */
export function RollFields() {
  const r = useRollSettings();
  return (
    <>
      <div className="rbar__row">
        <span>Rate</span>
        <div className="seg rg__rates" role="radiogroup" aria-label="Roll rate">
          {ROLL_RATES.map((id) => (
            <button
              key={id}
              className="seg__btn"
              role="radio"
              aria-checked={r.rate === id}
              title={ROLL_RATE_NAMES[id]}
              onClick={() => setRollSettings({ rate: id })}
            >
              {id}
            </button>
          ))}
        </div>
      </div>
      <div className="rbar__row">
        <span>Velocity</span>
        <div className="seg rg__ramps" role="radiogroup" aria-label="Velocity across the roll">
          {ROLL_RAMPS.map((id) => (
            <button key={id} className="seg__btn" role="radio" aria-checked={r.ramp === id} onClick={() => setRollSettings({ ramp: id })}>
              {ROLL_RAMP_NAMES[id]}
            </button>
          ))}
        </div>
      </div>
      {r.ramp !== 'flat' && (
        <label className="rbar__row">
          <span>Softest</span>
          <input type="range" min={1} max={127} value={r.low} onChange={(e) => setRollSettings({ low: Number(e.target.value) })} />
          <output>{r.low}</output>
        </label>
      )}
      <label className="rbar__row">
        <span>{r.ramp === 'flat' ? 'Velocity' : 'Hardest'}</span>
        <input type="range" min={1} max={127} value={r.high} onChange={(e) => setRollSettings({ high: Number(e.target.value) })} />
        <output>{r.high}</output>
      </label>
    </>
  );
}

/** The drum editor's Roll panel: the roll's settings, painting on or off, and a roll over the chosen hits. */
export function RollPanel({
  painting,
  setPainting,
  count,
  onRollChosen,
  onClose,
}: {
  painting: boolean;
  setPainting: (on: boolean) => void;
  count: number;
  onRollChosen: () => void;
  onClose: () => void;
}) {
  return (
    <div className="rbar__panel rg__panel" role="dialog" aria-label="Drum roll">
      <RollFields />
      <label className="help__check">
        <input type="checkbox" checked={painting} onChange={(e) => setPainting(e.target.checked)} />
        <span>Paint rolls: drag along a drum’s row</span>
      </label>
      <div className="rbar__actions">
        <span className="hint" title="Each drum with chosen hits rolls from its first chosen hit through its last">
          {count ? `${count} chosen` : 'Choose hits to roll between them'}
        </span>
        <button className="btn" onClick={onClose}>
          Close
        </button>
        <button className="btn btn--primary" disabled={!count} onClick={onRollChosen}>
          Roll chosen
        </button>
      </div>
    </div>
  );
}

// ---- Glide ------------------------------------------------------------------------------

/** The slide time last given to notes (ms), kept for the visit. */
let noteMs = DEFAULT_GLIDE_MS;

/** A time slider for glides, its scale even to the ear (more room for short times). */
function GlideTime({ label, ms, onChange }: { label: string; ms: number; onChange: (ms: number) => void }) {
  const lo = Math.log(MIN_GLIDE_MS);
  const hi = Math.log(MAX_GLIDE_MS);
  const pos = Math.round(((Math.log(glideMs(ms)) - lo) / (hi - lo)) * 1000);
  return (
    <label className="rbar__row">
      <span>{label}</span>
      <input type="range" min={0} max={1000} value={pos} onChange={(e) => onChange(glideMs(Math.exp(lo + (Number(e.target.value) / 1000) * (hi - lo))))} />
      <output>{glideMs(ms)} ms</output>
    </label>
  );
}

/** The note editor's Glide panel: the part's glide, and slides on the chosen notes. */
export function GlidePanel({
  track,
  count,
  slid,
  onSlide,
  onClose,
}: {
  track: Track;
  count: number;
  /** How many chosen notes slide now. */
  slid: number;
  onSlide: (ms: number | null) => void;
  onClose: () => void;
}) {
  const g = glideOf(track);
  const [ms, setMs] = useState(noteMs);
  const set = (patch: Partial<typeof g>) => setTrack(track.id, { glide: { ...g, ...patch } }, `glide-${track.id}-${Object.keys(patch).join()}`);
  return (
    <div className="rbar__panel rg__panel" role="dialog" aria-label="Glide">
      <label className="help__check">
        <input type="checkbox" checked={g.on} onChange={(e) => set({ on: e.target.checked })} />
        <span>Glide on {track.name}: one note at a time, overlapping notes slide</span>
      </label>
      <GlideTime label="Time" ms={g.time} onChange={(time) => set({ time })} />
      <div className="rg__sep" />
      <GlideTime
        label="Note slide"
        ms={ms}
        onChange={(v) => {
          noteMs = v;
          setMs(v);
        }}
      />
      <p className="hint help__note">
        A sliding note holds until the next note and slides into it. Heard as it plays and in sound files; a style or MIDI file plays each note held to the
        next.
      </p>
      <div className="rbar__actions">
        <span className="hint">{count ? `${count} chosen${slid ? `, ${slid} sliding` : ''}` : 'Choose notes to slide'}</span>
        <button className="btn" onClick={onClose}>
          Close
        </button>
        <button className="btn" disabled={!slid} onClick={() => onSlide(null)}>
          No slide
        </button>
        <button className="btn btn--primary" disabled={!count} onClick={() => onSlide(ms)}>
          Slide
        </button>
      </div>
    </div>
  );
}
