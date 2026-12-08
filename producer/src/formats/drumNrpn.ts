// Drum Setup in style and MIDI files: each changed value of a drum key as an
// XG Drum Setup NRPN on the part's channel, in the setup (SInt) after the
// kit's program change, the way Yamaha keyboards read them:
//
//   CC99 (NRPN MSB) = the parameter, CC98 (NRPN LSB) = the key, CC6 (Data Entry MSB) = the value
//
//   0x14 Filter Cutoff   0x15 Resonance   0x16 EG Attack   0x17 EG Decay
//   0x18 Pitch Coarse    0x19 Pitch Fine  0x1A Level       0x1C Pan
//   0x1D Reverb send     0x1E Chorus send 0x1F Variation send
//
// Cutoff, resonance, attack, decay and pitch are relative (64 = the kit's
// own); level, pan and the sends are the keyboard's own values. The
// Alternate Group and Rcv Note Off have no NRPN (only a system exclusive
// message tied to the keyboard's drum setup memory), so they stay in Lumora.

import type { DrumKeySetup, Track } from '../model';
import { DRUM_PARAMS, DRUM_PARAM, clampParam, repairDrumSetup, type DrumParamId } from '../audio/drumParams';
import type { MidiEvent } from './midi';

export const NRPN = { msb: 99, lsb: 98, dataMsb: 6, dataLsb: 38, rpnMsb: 101, rpnLsb: 100 } as const;

const PARAM_OF_NRPN = new Map<number, DrumParamId>(DRUM_PARAMS.filter((p) => p.nrpn !== undefined).map((p) => [p.nrpn!, p.id]));

/** The NRPN data value of a parameter value. */
export function nrpnData(id: DrumParamId, v: number): number {
  const p = DRUM_PARAM[id];
  const c = clampParam(id, v);
  return Math.min(127, Math.max(0, p.relative ? c + 64 : c));
}

/** A parameter value of an NRPN data value. */
export function nrpnValue(id: DrumParamId, data: number): number {
  return clampParam(id, DRUM_PARAM[id].relative ? data - 64 : data);
}

/**
 * The Drum Setup of `track` as NRPN messages on `channel` at `tick` (only
 * changed values that the keyboard has a message for; none for a part that
 * follows the chord). Put them after the part's program change: a new kit
 * resets its keys.
 */
export function drumSetupEvents(track: Pick<Track, 'follow' | 'drumLevel' | 'drumSetup'>, channel: number, tick = 0): MidiEvent[] {
  if (track.follow !== 'fixed') return [];
  const keys = new Set<number>([...Object.keys(track.drumLevel ?? {}), ...Object.keys(track.drumSetup ?? {})].map(Number));
  const out: MidiEvent[] = [];
  const cc = (controller: number, value: number) => out.push({ tick, type: 'controller', channel, controller, value });
  for (const key of [...keys].filter((k) => Number.isInteger(k) && k >= 0 && k <= 127).sort((a, b) => a - b)) {
    for (const p of DRUM_PARAMS) {
      if (p.nrpn === undefined) continue;
      const v = p.id === 'level' ? track.drumLevel?.[key] : track.drumSetup?.[key]?.[p.id];
      if (v === undefined || clampParam(p.id, v) === p.def) continue;
      cc(NRPN.msb, p.nrpn);
      cc(NRPN.lsb, key);
      cc(NRPN.dataMsb, nrpnData(p.id, v));
    }
  }
  return out;
}

/** Drum Setup read back from a file, per channel. */
export interface ReadDrumSetup {
  drumLevel?: Record<string, number>;
  drumSetup?: Record<string, DrumKeySetup>;
}

/**
 * Reads XG Drum Setup NRPNs from `events` (in time order), per channel: the
 * last value of each key's parameter wins. `until`: ignore events from this
 * tick on (a style's setup ends at its first section). An RPN or the null
 * NRPN (127/127) ends the NRPN selected.
 */
export function readDrumSetup(events: readonly MidiEvent[], until = Infinity): Map<number, ReadDrumSetup> {
  const sel = new Map<number, { msb: number; lsb: number }>();
  const raw = new Map<number, Map<number, Partial<Record<DrumParamId, number>>>>();
  for (const e of events) {
    if (e.tick >= until) break;
    if (e.type !== 'controller') continue;
    const s = sel.get(e.channel) ?? { msb: -1, lsb: -1 };
    if (e.controller === NRPN.msb) s.msb = e.value;
    else if (e.controller === NRPN.lsb) s.lsb = e.value;
    else if (e.controller === NRPN.rpnMsb || e.controller === NRPN.rpnLsb) {
      s.msb = -1;
      s.lsb = -1;
    } else if (e.controller === NRPN.dataMsb) {
      const id = PARAM_OF_NRPN.get(s.msb);
      if (id && s.lsb >= 0 && s.lsb <= 127) {
        const keys = raw.get(e.channel) ?? new Map<number, Partial<Record<DrumParamId, number>>>();
        const vals = keys.get(s.lsb) ?? {};
        vals[id] = nrpnValue(id, e.value);
        keys.set(s.lsb, vals);
        raw.set(e.channel, keys);
      }
    } else continue;
    sel.set(e.channel, s);
  }
  const out = new Map<number, ReadDrumSetup>();
  for (const [channel, keys] of raw) {
    const levels: Record<string, number> = {};
    const setups: Record<string, Record<string, number>> = {};
    for (const [key, vals] of keys) {
      for (const [id, v] of Object.entries(vals) as [DrumParamId, number][]) {
        if (id === 'level') {
          if (v !== DRUM_PARAM.level.def) levels[key] = v;
        } else (setups[key] ??= {})[id] = v;
      }
    }
    const r: ReadDrumSetup = {};
    if (Object.keys(levels).length) r.drumLevel = levels;
    const setup = repairDrumSetup(setups);
    if (setup) r.drumSetup = setup;
    if (r.drumLevel || r.drumSetup) out.set(channel, r);
  }
  return out;
}
