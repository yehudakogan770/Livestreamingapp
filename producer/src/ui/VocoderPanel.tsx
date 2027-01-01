// The Mix page's Vocoder panel (a part's insert): the part is the carrier;
// the modulator (a voice) is another part, an audio track or the live mic.
// On/off, presets (EDM and the talk box set), the modulator and carrier
// choices, a picture of the bands, and the knobs (each MIDI-learnable,
// vocoder.<part>.<knob>). The sound is audio/vocoder.

import { useSyncExternalStore } from 'react';
import type { Style, Track, VocoderFx } from '../model';
import { CARRIERS, DRONE_NOTES, VOCODER_PRESETS, VOCODER_RANGES, DEFAULT_VOCODER, vocoderPresetOf, type VocoderRange } from '../audio/vocoder/settings';
import type { VocoderSettings } from '../audio/vocoder/dsp';
import { micStatus, onMicStatus } from '../audio/vocoder/bus';
import { vocoderSourceName, vocoderSourceOptions } from '../app/vocoderRoutes';
import { Knob, Power, type KnobSpec } from './mixerControls';

const trimNum = (x: number, d: number) => Number(x.toFixed(d)).toString();
const fmtHz = (v: number) => (v >= 1000 ? `${trimNum(v / 1000, v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`);
const fmtDb = (v: number) => `${v > 0.05 ? '+' : ''}${trimNum(v, 1)} dB`;
const fmtMs = (v: number) => (v >= 1000 ? `${trimNum(v / 1000, 2)} s` : `${trimNum(v, v < 10 ? 1 : 0)} ms`);
const fmtPct = (v: number) => `${Math.round(v * 100)}%`;
const fmtSt = (v: number) => `${v > 0.05 ? '+' : ''}${trimNum(v, 1)} st`;
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (n: number) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

/** A knob's spec from its range. */
export function vocoderSpec(r: VocoderRange): KnobSpec {
  const def = DEFAULT_VOCODER[r.key];
  const fmt =
    r.unit === 'Hz'
      ? fmtHz
      : r.unit === 'dB'
        ? fmtDb
        : r.unit === 'ms'
          ? fmtMs
          : r.unit === 'st'
            ? fmtSt
            : r.unit === 'bands'
              ? (v: number) => `${Math.round(v)}`
              : fmtPct;
  return { min: r.min, max: r.max, def, log: r.log, fmt };
}

const range = (key: keyof VocoderSettings) => VOCODER_RANGES.find((r) => r.key === key)!;

type OnFx<T> = (v: T, merge?: string) => void;

const subMic = (l: () => void) => onMicStatus(l);

export function VocoderPanel({ style, track, fx, color, onChange }: { style: Style; track: Track; fx: VocoderFx; color: string; onChange: OnFx<VocoderFx> }) {
  const mic = useSyncExternalStore(subMic, micStatus, micStatus);
  const options = vocoderSourceOptions(style, track);
  const known = vocoderSourceName(style, fx.source) !== null;
  const preset = vocoderPresetOf(fx);
  const k = (key: keyof VocoderSettings, label?: string) => {
    const r = range(key);
    return (
      <span className="mxr-learn" data-learn={`vocoder.${track.part}.${key}`}>
        <Knob
          label={label ?? r.label}
          value={fx[key]}
          spec={vocoderSpec(r)}
          color={color}
          onChange={(v) => onChange({ ...fx, on: true, [key]: r.step ? Math.round(v) : v }, key)}
        />
      </span>
    );
  };
  const builtIn = fx.carrier === 1 || fx.carrier === 3;
  return (
    <div className="mxr-fx mxr-fx--voc" data-on={fx.on}>
      <div className="mxr-fx__side">
        <Power on={fx.on} label="Vocoder" onChange={(on) => onChange({ ...fx, on })} />
        <select
          className="input mxr-fx__preset"
          aria-label="Vocoder preset"
          value={preset}
          onChange={(e) => {
            const p = VOCODER_PRESETS.find((x) => x.id === e.target.value);
            if (p) onChange({ ...fx, ...p.settings, on: true });
          }}
        >
          <option value="">Vocoder preset…</option>
          <optgroup label="Vocoder">
            {VOCODER_PRESETS.filter((p) => !p.talkbox).map((p) => (
              <option key={p.id} value={p.id} title={p.about}>
                {p.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Talk box">
            {VOCODER_PRESETS.filter((p) => p.talkbox).map((p) => (
              <option key={p.id} value={p.id} title={p.about}>
                {p.name}
              </option>
            ))}
          </optgroup>
        </select>
      </div>
      <div className="mxr-voc__route">
        <label className="mxr-field">
          <span>Modulator (the voice)</span>
          <select
            className="input"
            aria-label="Modulator"
            value={known ? fx.source : ''}
            onChange={(e) => onChange({ ...fx, on: true, source: e.target.value })}
          >
            <option value="">Choose…</option>
            {options.map((o) => (
              <option
                key={o.value}
                value={o.value}
                title={
                  o.kind === 'mic'
                    ? 'Heard while playing; record it to an audio track to keep it in files'
                    : o.kind === 'audio'
                      ? 'Heard in the song, and in song files'
                      : undefined
                }
              >
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="mxr-check" title="Off: the modulator’s own sound is left out of the mix, so only the vocoder is heard">
          <input type="checkbox" checked={fx.heard} onChange={(e) => onChange({ ...fx, heard: e.target.checked })} />
          <span>Modulator heard</span>
        </label>
        {fx.source === 'mic' && fx.on && mic.status !== 'off' && (
          <span className="mxr-voc__note" data-bad={mic.status === 'failed' || undefined} role="status">
            {mic.status === 'asking' ? 'Waiting for the microphone…' : mic.status === 'on' ? 'Mic on' : mic.error}
          </span>
        )}
      </div>
      <div className="mxr-voc__route">
        <span className="mxr-field">
          <span>Carrier</span>
          <span className="seg" role="radiogroup" aria-label="Carrier">
            {CARRIERS.map((c) => (
              <button
                key={c.id}
                className="seg__btn"
                role="radio"
                aria-checked={fx.carrier === c.id}
                title={c.about}
                onClick={() => onChange({ ...fx, on: true, carrier: c.id })}
              >
                {c.name}
              </button>
            ))}
          </span>
        </span>
        <label className="mxr-field" data-off={!builtIn || undefined}>
          <span>Between notes</span>
          <select
            className="input"
            aria-label="Drone note"
            disabled={!builtIn}
            value={fx.drone}
            title="The note the built-in carrier holds when the part plays none (Silent: it sings only while notes play)"
            onChange={(e) => onChange({ ...fx, on: true, drone: Number(e.target.value) })}
          >
            {DRONE_NOTES.map((n) => (
              <option key={n} value={n}>
                {n ? `Hold ${noteName(n)}` : 'Silent'}
              </option>
            ))}
          </select>
        </label>
      </div>
      <BandsGraph fx={fx} color={color} />
      <div className="mxr-knobs">
        <div className="mxr-knobs__group" aria-label="Bands">
          {k('bands')}
          {k('low')}
          {k('high')}
          {k('width', 'Width')}
        </div>
        <div className="mxr-knobs__group" aria-label="Voice">
          {k('formant')}
          {k('attack')}
          {k('release')}
        </div>
        <div className="mxr-knobs__group" aria-label="S and T sounds">
          {k('unvoiced')}
          {k('noise')}
        </div>
        <div className="mxr-knobs__group" aria-label="Output">
          {k('enhance')}
          {k('spread')}
          {k('mix')}
          {k('out')}
        </div>
      </div>
    </div>
  );
}

/** The bands across the spectrum (20 Hz–20 kHz): the modulator's on top, the carrier's (moved by Formant) below. */
function BandsGraph({ fx, color }: { fx: VocoderFx; color: string }) {
  const W = 240;
  const H = 72;
  const x = (f: number) => (Math.log(Math.max(20, Math.min(20000, f)) / 20) / Math.log(1000)) * W;
  const n = Math.round(fx.bands);
  const r = Math.pow(fx.high / fx.low, 1 / Math.max(1, n - 1));
  const shift = Math.pow(2, fx.formant / 12);
  const half = Math.pow(r, Math.min(1, fx.width) / 2);
  const bands = Array.from({ length: n }, (_, i) => fx.low * Math.pow(r, i));
  return (
    <svg
      className="mxr-graph mxr-graph--voc"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`${n} bands from ${fmtHz(fx.low)} to ${fmtHz(fx.high)}`}
    >
      {[100, 1000, 10000].map((f) => (
        <line key={f} className="mxr-graph__grid" x1={x(f)} x2={x(f)} y1={0} y2={H} />
      ))}
      <line className="mxr-graph__zero" x1={0} x2={W} y1={H / 2} y2={H / 2} />
      {bands.map((f, i) => (
        <rect
          key={`m${i}`}
          x={x(f / half)}
          width={Math.max(1, x(f * half) - x(f / half) - 0.6)}
          y={6 + (i % 2) * 3}
          height={H / 2 - 12}
          style={{ fill: color, opacity: fx.on ? 0.55 : 0.25 }}
        />
      ))}
      {bands.map((f, i) => (
        <rect
          key={`c${i}`}
          x={x((f * shift) / half)}
          width={Math.max(1, x(f * shift * half) - x((f * shift) / half) - 0.6)}
          y={H / 2 + 6 + (i % 2) * 3}
          height={H / 2 - 12}
          style={{ fill: color, opacity: fx.on ? 0.3 : 0.15 }}
        />
      ))}
      <text className="mxr-graph__label" x={3} y={10}>
        Voice
      </text>
      <text className="mxr-graph__label" x={3} y={H / 2 + 10}>
        Carrier
      </text>
    </svg>
  );
}
