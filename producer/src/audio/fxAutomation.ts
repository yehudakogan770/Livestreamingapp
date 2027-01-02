// Automation of the part's effects: the Shaper's, the Vocoder's, the
// Multiband's and the Transient shaper's knobs, and a granular sound's
// engine. A lane's 0–1 values cover the knob's own range (as the Mixer's
// knob does: straight, or in octaves for frequencies and times), so a lane
// drawn at the knob's place leaves the sound as it is.
//
// The effects run on the audio thread (their worklets), so each automated
// knob is an AudioParam of its worklet node: the same events land on the
// same frames live and in a file. While no lane moves it, the param sits at
// AUTO_OFF and the effect follows its knob. The effects glide to each new
// value over a few milliseconds themselves, so a jump in a lane never clicks.
//
// A granular sound's lanes move the sound itself (every part playing it, as
// its macros do): one signal per knob that every note of the sound adds to
// its own value (audio/synth/play.ts grainParam).

import type { AutoParam, TrackFx } from '../model';
import type { AutoParamDef } from './automation';

/** What an effect's automation param holds while no lane moves it: the effect follows its knob. */
export const AUTO_OFF = -100000;

/** True when an automation param's value is a lane's (not AUTO_OFF). */
export function autoOn(v: number): boolean {
  return v > AUTO_OFF / 2;
}

export type FxGroup = 'shaper' | 'vocoder' | 'multiband' | 'transient' | 'grain';

export const FX_GROUP_NAMES: Record<FxGroup, string> = {
  shaper: 'Shaper',
  vocoder: 'Vocoder',
  multiband: 'Multiband',
  transient: 'Transient',
  grain: 'Granular',
};

export interface FxAutoDef extends AutoParamDef {
  group: FxGroup;
  /** The setting it moves (ShaperFx, VocoderSettings, MultibandSettings, TransientSettings or Grain key). */
  key: string;
  /** The knob's value (units) as a lane value 0–1. */
  fromUnits(u: number): number;
}

const c01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

function lin(min: number, max: number) {
  return { toUnits: (v: number) => min + (max - min) * c01(v), fromUnits: (u: number) => c01((u - min) / (max - min)) };
}
function log(min: number, max: number) {
  return {
    toUnits: (v: number) => min * (max / min) ** c01(v),
    fromUnits: (u: number) => c01(Math.log(Math.max(min, u) / min) / Math.log(max / min)),
  };
}

const pct = (m: { toUnits(v: number): number }) => (v: number) => `${Math.round(m.toUnits(v) * 100)}%`;
const signedPct = (m: { toUnits(v: number): number }) => (v: number) => {
  const p = Math.round(m.toUnits(v) * 100);
  return `${p > 0 ? '+' : ''}${p}%`;
};
const unit =
  (m: { toUnits(v: number): number }, u: string, digits = 0) =>
  (v: number) =>
    `${m.toUnits(v).toFixed(digits)} ${u}`;
const hz = (m: { toUnits(v: number): number }) => (v: number) => {
  const f = m.toUnits(v);
  return f >= 1000 ? `${(f / 1000).toFixed(1)} kHz` : `${Math.round(f)} Hz`;
};
const ms = (m: { toUnits(v: number): number }) => (v: number) => {
  const t = m.toUnits(v);
  return `${t < 10 ? t.toFixed(1) : Math.round(t)} ms`;
};

function def(group: FxGroup, key: string, label: string, m: ReturnType<typeof lin>, ramp: AutoParamDef['ramp'], show: (v: number) => string): FxAutoDef {
  return { group, key, label, neutral: 0, ramp, show, ...m };
}

const unitM = lin(0, 1);
const bipolar = lin(-1, 1);

/** Every effect lane, by its AutoParam. */
export const FX_AUTO_DEFS = {
  shaperDepth: def('shaper', 'depth', 'Shaper depth', unitM, 'lin', pct(unitM)),
  shaperSmooth: def('shaper', 'smooth', 'Shaper smooth', lin(0, 10), 'lin', unit(lin(0, 10), 'ms', 1)),
  shaperFilter: def('shaper', 'filter', 'Shaper filter', unitM, 'lin', pct(unitM)),
  shaperCutoff: def('shaper', 'cutoff', 'Shaper cutoff', log(40, 5000), 'exp', hz(log(40, 5000))),
  shaperPan: def('shaper', 'pan', 'Shaper pan', unitM, 'lin', pct(unitM)),
  shaperSplit: def('shaper', 'split', 'Shaper split', log(60, 400), 'exp', hz(log(60, 400))),
  vocoderMix: def('vocoder', 'mix', 'Vocoder dry/wet', unitM, 'lin', pct(unitM)),
  vocoderFormant: def('vocoder', 'formant', 'Vocoder formant', lin(-12, 12), 'lin', (v) => {
    const s = Math.round(lin(-12, 12).toUnits(v) * 10) / 10;
    return `${s > 0 ? '+' : ''}${s} st`;
  }),
  vocoderWidth: def('vocoder', 'width', 'Vocoder band width', log(0.25, 2), 'exp', pct(log(0.25, 2))),
  vocoderAttack: def('vocoder', 'attack', 'Vocoder attack', log(0.5, 100), 'exp', ms(log(0.5, 100))),
  vocoderRelease: def('vocoder', 'release', 'Vocoder release', log(5, 1000), 'exp', ms(log(5, 1000))),
  vocoderOut: def('vocoder', 'out', 'Vocoder output', lin(-24, 24), 'lin', (v) => {
    const d = Math.round(lin(-24, 24).toUnits(v) * 10) / 10;
    return `${d > 0 ? '+' : ''}${d} dB`;
  }),
  multibandDepth: def('multiband', 'depth', 'Multiband depth', unitM, 'lin', pct(unitM)),
  transientAttack: def('transient', 'attack', 'Transient attack', bipolar, 'lin', signedPct(bipolar)),
  transientSustain: def('transient', 'sustain', 'Transient sustain', bipolar, 'lin', signedPct(bipolar)),
  // Granular: added to every note's own value, so a straight line in the lane is a straight line in the sound.
  grainPosition: def('grain', 'position', 'Grain position', unitM, 'lin', pct(unitM)),
  grainSpray: def('grain', 'spray', 'Grain spray', unitM, 'lin', pct(unitM)),
  grainSize: def('grain', 'size', 'Grain size', log(5, 500), 'steps', ms(log(5, 500))),
  grainDensity: def('grain', 'density', 'Grain density', log(1, 100), 'steps', (v) => `${Math.round(log(1, 100).toUnits(v))} a second`),
  grainPitchSpray: def('grain', 'pitchSpray', 'Grain pitch spray', lin(0, 2400), 'lin', unit(lin(0, 2400), 'cents')),
  grainSpread: def('grain', 'spread', 'Grain spread', unitM, 'lin', pct(unitM)),
  grainReverse: def('grain', 'reverse', 'Grain reverse', unitM, 'lin', pct(unitM)),
} satisfies Partial<Record<AutoParam, FxAutoDef>>;

export type FxAutoParam = keyof typeof FX_AUTO_DEFS;

export function isFxParam(p: AutoParam): p is FxAutoParam {
  return Object.prototype.hasOwnProperty.call(FX_AUTO_DEFS, p);
}

/** The lanes of one effect, in the order they are offered. */
export function fxParamsOf(group: FxGroup): FxAutoParam[] {
  return (Object.keys(FX_AUTO_DEFS) as FxAutoParam[]).filter((p) => FX_AUTO_DEFS[p].group === group);
}

/** The worklet AudioParam a chain effect's lane moves (the Shaper's, the Vocoder's, the Multiband's or the Transient's). */
export function workletParamName(p: FxAutoParam): string {
  const k = FX_AUTO_DEFS[p].key;
  return `a${k[0]!.toUpperCase()}${k.slice(1)}`;
}

/** The worklet params of each effect (their descriptors, worklet side). */
export const AUTO_WORKLET_PARAMS: Record<'shaper' | 'vocoder' | 'dyn', string[]> = {
  shaper: fxParamsOf('shaper').map(workletParamName),
  vocoder: fxParamsOf('vocoder').map(workletParamName),
  // The multiband and the transient shaper share one processor.
  dyn: [...fxParamsOf('multiband'), ...fxParamsOf('transient')].map(workletParamName),
};

/** The effect's knob (units), when the part has that effect on. */
function knobUnits(fx: TrackFx | undefined, p: FxAutoParam): number | undefined {
  const d = FX_AUTO_DEFS[p];
  const own =
    d.group === 'shaper'
      ? fx?.shaper
      : d.group === 'vocoder'
        ? fx?.vocoder
        : d.group === 'multiband'
          ? fx?.multiband
          : d.group === 'transient'
            ? fx?.transient
            : undefined;
  if (!own?.on) return undefined;
  const v = (own as unknown as Record<string, unknown>)[d.key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** True when the part's effect for lane `p` is on (a granular sound is told by its patch, app/automation.ts). */
export function fxLaneLive(fx: TrackFx | undefined, p: FxAutoParam): boolean {
  return knobUnits(fx, p) !== undefined;
}

/** The lane value (0–1) of the effect's knob now (0 when the effect is off). */
export function fxKnobValue(fx: TrackFx | undefined, p: FxAutoParam): number {
  const u = knobUnits(fx, p);
  return u === undefined ? 0 : FX_AUTO_DEFS[p].fromUnits(u);
}
