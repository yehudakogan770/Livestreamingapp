// What MIDI learn (play/midiLearn.ts) can drive, by id (the ids the screens
// mark their controls with, data-learn="…"):
//   transport.startstop | transport.start | transport.stop
//   section.<mainA…>       a section button (Play live's, else the transport's)
//   fx.<pad>               an FX pad
//   mix.<part>.volume | pan | reverb | mute | solo   the Mix page's strips, by part
//   live.<right1|right2|left>.volume                 Play live's hand voices
//   macro.<1–4>            the Sound Designer's macros (while it is open)
//   grain.<position…|freeze>  the Sound Designer's granular knobs and Freeze (while it is open)
//   knob.<part>.<punch…>   a part's One Knob effects (audio/oneKnob.ts)
//   vocoder.<part>.<bands…>  a part's vocoder knobs (audio/vocoder)
//   shaper.<part>.<depth|smooth|filter|cutoff|pan|split>   a part's Shaper knobs (audio/shaper)
// Changes to the style go through the store, a run of moves as one undo step.

import { LIVE_PARTS, LIVE_PART_NAMES, PARTS, PART_NAMES, SECTIONS, type LivePart, type PartId, type SectionId, liveSetupOf } from '../model';
import { getState, setLive, setTrack } from '../store/state';
import { transport } from './transport';
import { PERF_PADS, perfPads, type PerfPadId } from './perfPads';
import { available, fallback, perform, valueOf } from './actions';
import { MidiMap, type Target } from './midiLearn';
import { ONE_KNOBS, ONE_KNOB_INFO, knobsOf, setKnob, type OneKnob } from '../audio/oneKnob';
import { sectionName } from '../ui/sectionNames';
import { VOCODER_RANGES } from '../audio/vocoder/settings';
import { vocoderOf } from '../audio/mixFx';
import { SHAPER_RANGES, shaperOf } from '../audio/shaper/settings';
import './follow';

// A section with no screen to choose it: queued on the transport (Play live provides its own).
for (const s of SECTIONS) {
  fallback(`section.${s}`, () => {
    const style = getState().style;
    if (style?.sections[s]) transport.queue(s);
  });
}

/** The Sound Designer's granular controls MIDI learn can take. */
const GRAIN_NAMES: Record<string, string> = {
  position: 'position',
  scan: 'scan',
  spray: 'spray',
  size: 'grain size',
  density: 'density',
  semi: 'transpose',
  pitchSpray: 'pitch spray',
  spread: 'spread',
  reverse: 'reverse',
  level: 'level',
  freeze: 'freeze',
};

/** The Shaper's knobs MIDI learn can take; Cutoff and Split turn on a log scale. */
const SHAPER_KNOBS: Record<keyof typeof SHAPER_RANGES, { name: string; log?: boolean }> = {
  depth: { name: 'depth' },
  smooth: { name: 'smoothing' },
  filter: { name: 'filter' },
  cutoff: { name: 'cutoff', log: true },
  pan: { name: 'left–right' },
  split: { name: 'band split', log: true },
};

const MIX_KNOBS = { volume: 'volume', pan: 'left–right', reverb: 'reverb' } as const;
const MIX_BUTTONS = { mute: 'mute', solo: 'solo' } as const;

function trackOf(part: string) {
  return getState().style?.tracks.find((t) => t.part === part) ?? null;
}

/** What `id` drives now (null: nothing, e.g. no style open or its screen closed). */
export function learnTarget(id: string): Target | null {
  const [group, a, b] = id.split('.');
  switch (group) {
    case 'transport': {
      const names: Record<string, string> = { startstop: 'Start / Stop', start: 'Start', stop: 'Stop' };
      if (!a || !names[a]) return null;
      return { kind: 'trigger', name: names[a]!, set: () => void perform(id) };
    }
    case 'section': {
      if (!a || !(SECTIONS as readonly string[]).includes(a)) return null;
      return { kind: 'trigger', name: sectionName(a as SectionId), set: () => void perform(id) };
    }
    case 'fx': {
      const pad = PERF_PADS.find((p) => p.id === a);
      if (!pad) return null;
      const pid = pad.id as PerfPadId;
      return {
        kind: 'button',
        name: `FX pad: ${pad.name}`,
        button: 'momentary',
        get: () => (perfPads.active(pid) ? 1 : 0),
        set: (v) => {
          const on = perfPads.active(pid);
          if (v > 0.5 && !on) perfPads.down(pid);
          else if (v <= 0.5 && on) {
            // Latched pads go off with a second press; held ones on release.
            if (perfPads.settings.latch) perfPads.down(pid);
            else perfPads.up(pid);
          }
        },
      };
    }
    case 'mix': {
      if (!a || !(PARTS as readonly string[]).includes(a) || !b) return null;
      const part = PART_NAMES[a as PartId];
      if (b in MIX_KNOBS) {
        const key = b as keyof typeof MIX_KNOBS;
        return {
          kind: 'knob',
          name: `${part} ${MIX_KNOBS[key]}`,
          get: () => {
            const t = trackOf(a);
            if (!t) return 0;
            return key === 'pan' ? (t.pan + 1) / 2 : t[key];
          },
          set: (v) => {
            const t = trackOf(a);
            if (!t) return;
            const value = key === 'pan' ? Math.round((v * 2 - 1) * 100) / 100 : Math.round(v * 100) / 100;
            setTrack(t.id, { [key]: value }, `midi-${key}-${t.id}`);
          },
        };
      }
      if (b in MIX_BUTTONS) {
        const key = b as keyof typeof MIX_BUTTONS;
        return {
          kind: 'button',
          name: `${part} ${MIX_BUTTONS[key]}`,
          button: 'toggle',
          get: () => (trackOf(a)?.[key] ? 1 : 0),
          set: (v) => {
            const t = trackOf(a);
            if (t && t[key] !== v > 0.5) setTrack(t.id, { [key]: v > 0.5 });
          },
        };
      }
      return null;
    }
    case 'live': {
      if (!a || !(LIVE_PARTS as readonly string[]).includes(a) || b !== 'volume') return null;
      const part = a as LivePart;
      return {
        kind: 'knob',
        name: `${LIVE_PART_NAMES[part]} volume`,
        get: () => {
          const s = getState().style;
          return s ? liveSetupOf(s).panel[part].volume : 0;
        },
        set: (v) => {
          if (!getState().style) return;
          const volume = Math.round(v * 100) / 100;
          setLive((l) => ({ ...l, panel: { ...l.panel, [part]: { ...l.panel[part], volume } } }), `midi-live-${part}`);
        },
      };
    }
    case 'knob': {
      if (!a || !(PARTS as readonly string[]).includes(a) || !b || !(ONE_KNOBS as readonly string[]).includes(b)) return null;
      const id = b as OneKnob;
      return {
        kind: 'knob',
        name: `${PART_NAMES[a as PartId]} ${ONE_KNOB_INFO[id].name}`,
        get: () => knobsOf(trackOf(a)?.fx)[id] ?? 0,
        set: (v) => {
          const t = trackOf(a);
          if (t) setTrack(t.id, { fx: setKnob(t.fx, id, v) }, `midi-knob-${t.id}-${id}`);
        },
      };
    }
    case 'vocoder': {
      const r = VOCODER_RANGES.find((x) => x.key === b);
      if (!a || !(PARTS as readonly string[]).includes(a) || !r) return null;
      // The knob's travel as the panel's knob has it (log ones by ratio).
      const toK = (v: number) => (r.log ? Math.log(v / r.min) / Math.log(r.max / r.min) : (v - r.min) / (r.max - r.min));
      const fromK = (k: number) => (r.log ? r.min * (r.max / r.min) ** k : r.min + (r.max - r.min) * k);
      return {
        kind: 'knob',
        name: `${PART_NAMES[a as PartId]} vocoder ${r.label.toLowerCase()}`,
        get: () => {
          const t = trackOf(a);
          return t?.fx?.vocoder ? Math.max(0, Math.min(1, toK(t.fx.vocoder[r.key]))) : 0;
        },
        set: (v) => {
          const t = trackOf(a);
          if (!t) return;
          const cur = vocoderOf(t.fx?.vocoder);
          const x = fromK(Math.max(0, Math.min(1, v)));
          const value = r.step ? Math.round(x) : Math.round(x * 1000) / 1000;
          setTrack(t.id, { fx: { ...t.fx, vocoder: { ...cur, [r.key]: value } } }, `midi-vocoder-${t.id}-${r.key}`);
        },
      };
    }
    case 'shaper': {
      if (!a || !(PARTS as readonly string[]).includes(a) || !b || !(b in SHAPER_KNOBS)) return null;
      const key = b as keyof typeof SHAPER_KNOBS;
      const [lo, hi] = SHAPER_RANGES[key];
      const log = SHAPER_KNOBS[key].log;
      const to01 = (v: number) => (log ? Math.log(v / lo) / Math.log(hi / lo) : (v - lo) / (hi - lo));
      const from01 = (v: number) => (log ? lo * (hi / lo) ** v : lo + (hi - lo) * v);
      return {
        kind: 'knob',
        name: `${PART_NAMES[a as PartId]} Shaper ${SHAPER_KNOBS[key].name}`,
        get: () => Math.max(0, Math.min(1, to01(shaperOf(trackOf(a)?.fx?.shaper)[key]))),
        set: (v) => {
          const t = trackOf(a);
          if (!t) return;
          const shaper = { ...shaperOf(t.fx?.shaper), on: true, [key]: Math.round(from01(Math.max(0, Math.min(1, v))) * 1000) / 1000 };
          setTrack(t.id, { fx: { ...t.fx, shaper } }, `midi-shaper-${t.id}-${key}`);
        },
      };
    }
    case 'macro': {
      const n = Number(a);
      if (!(n >= 1 && n <= 4)) return null;
      // Only while the Sound Designer is open.
      if (!available(id)) return null;
      return { kind: 'knob', name: `Sound Designer macro ${n}`, get: () => valueOf(id) ?? 0, set: (v) => void perform(id, v) };
    }
    case 'grain': {
      if (!a || !(a in GRAIN_NAMES) || !available(id)) return null;
      if (a === 'freeze') return { kind: 'button', name: 'Granular freeze', button: 'toggle', get: () => valueOf(id) ?? 0, set: (v) => void perform(id, v) };
      return { kind: 'knob', name: `Granular ${GRAIN_NAMES[a]}`, get: () => valueOf(id) ?? 0, set: (v) => void perform(id, v) };
    }
  }
  return null;
}

/** The target's name even when it can't be driven now (for the Mappings list). */
export function targetName(id: string): string {
  const t = learnTarget(id);
  if (t) return t.name;
  const [group, a] = id.split('.');
  if (group === 'macro') return `Sound Designer macro ${a}`;
  if (group === 'grain' && a && a in GRAIN_NAMES) return a === 'freeze' ? 'Granular freeze' : `Granular ${GRAIN_NAMES[a]}`;
  return id;
}

/** The page's MIDI mappings. */
export const midiMap = new MidiMap({ target: learnTarget });
