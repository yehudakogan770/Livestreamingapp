import { describe, expect, it } from 'vitest';
import type { Style, Track } from '../model';
import { decodeTrack, encodeTrack, importMidi, readMidi, styleToMidi, type MidiEvent, type SoundLookup } from './midi';
import { readSty, styleToSty } from './sty';
import { NRPN, drumSetupEvents, nrpnData, nrpnValue, readDrumSetup } from './drumNrpn';

const lookup: SoundLookup = (id) => (id === 'kit' ? { program: 0, msb: 127, lsb: 0 } : { program: 0, msb: 0, lsb: 0 });

function track(part: Track['part'], extra: Partial<Track> = {}): Track {
  return {
    id: part,
    part,
    name: part,
    voice: part.startsWith('rhythm') ? 'kit' : 'piano',
    follow: part.startsWith('rhythm') ? 'fixed' : 'chord',
    volume: 0.8,
    pan: 0,
    reverb: 0.2,
    mute: false,
    solo: false,
    ...extra,
  };
}

function style(tracks: Track[]): Style {
  const notes: Record<string, { id: string; pitch: number; start: number; length: number; velocity: number }[]> = {};
  for (const t of tracks) notes[t.id] = [{ id: `n${t.id}`, pitch: t.follow === 'fixed' ? 38 : 60, start: 0, length: 240, velocity: 100 }];
  return {
    v: 1,
    id: 's',
    name: 'Drums',
    tempo: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks,
    sections: { mainA: { bars: 1, notes } },
    keyboard: 'psr-sx720',
    notes: '',
    created: 0,
    updated: 0,
  };
}

const SNARE: Partial<Track> = {
  drumLevel: { 38: 100, 36: 0 },
  drumSetup: {
    38: { pan: 30, reverb: 20, chorus: 64, variation: 5, coarse: -3, fine: 12, cutoff: -20, resonance: 8, attack: 4, decay: -10, group: 2, keyOff: 1 },
    42: { pan: 0 },
  },
};

describe('Drum Setup as XG NRPNs', () => {
  it('writes each changed value as CC99 param, CC98 key, CC6 value', () => {
    const ev = drumSetupEvents(track('rhythm2', { drumSetup: { 38: { coarse: -3, pan: 30 } }, drumLevel: { 38: 100 } }), 9);
    const bytes = ev.map((e) => (e.type === 'controller' ? [0xb0 | e.channel, e.controller, e.value] : []));
    expect(bytes).toEqual([
      // Level, pan, then pitch coarse (relative: 64 − 3), in the parameter order, on channel 10 (0x B9).
      [0xb9, 0x63, 0x1a],
      [0xb9, 0x62, 38],
      [0xb9, 0x06, 100],
      [0xb9, 0x63, 0x1c],
      [0xb9, 0x62, 38],
      [0xb9, 0x06, 30],
      [0xb9, 0x63, 0x18],
      [0xb9, 0x62, 38],
      [0xb9, 0x06, 61],
    ]);
    // Alternate group and note-off have no NRPN; a part following the chord writes none.
    expect(drumSetupEvents(track('rhythm1', { drumSetup: { 38: { group: 3, keyOff: 1 } } }), 8)).toEqual([]);
    expect(drumSetupEvents(track('bass', { follow: 'bass', drumSetup: { 38: { pan: 3 } } }), 10)).toEqual([]);
  });

  it('turns values into data bytes and back', () => {
    expect(nrpnData('coarse', -64)).toBe(0);
    expect(nrpnData('coarse', 63)).toBe(127);
    expect(nrpnData('cutoff', 0)).toBe(64);
    expect(nrpnData('pan', 0)).toBe(0);
    expect(nrpnData('level', 200)).toBe(127);
    for (const id of ['coarse', 'fine', 'cutoff', 'resonance', 'attack', 'decay', 'level', 'pan', 'reverb', 'chorus', 'variation'] as const)
      for (const v of [-64, -1, 0, 1, 63, 64, 127]) expect(nrpnValue(id, nrpnData(id, v))).toBe(nrpnValue(id, nrpnData(id, nrpnValue(id, nrpnData(id, v)))));
  });

  it('reads them back, after a program change, ignoring RPNs and other channels', () => {
    const t = track('rhythm2', SNARE);
    const events: MidiEvent[] = [
      { tick: 0, type: 'program', channel: 9, program: 0 },
      ...drumSetupEvents(t, 9),
      // An RPN (pitch bend range) on the same channel: its Data Entry is not a drum value.
      { tick: 0, type: 'controller', channel: 9, controller: NRPN.rpnMsb, value: 0 },
      { tick: 0, type: 'controller', channel: 9, controller: NRPN.rpnLsb, value: 0 },
      { tick: 0, type: 'controller', channel: 9, controller: NRPN.dataMsb, value: 12 },
      // Another channel's NRPN.
      { tick: 0, type: 'controller', channel: 3, controller: NRPN.msb, value: 0x18 },
      { tick: 0, type: 'controller', channel: 3, controller: NRPN.lsb, value: 60 },
      { tick: 0, type: 'controller', channel: 3, controller: NRPN.dataMsb, value: 70 },
    ];
    const back = readDrumSetup(events).get(9)!;
    expect(back.drumLevel).toEqual({ 38: 100, 36: 0 });
    // Alternate group and note-off stay in Lumora (not in the file).
    expect(back.drumSetup).toEqual({
      38: { pan: 30, reverb: 20, chorus: 64, variation: 5, coarse: -3, fine: 12, cutoff: -20, resonance: 8, attack: 4, decay: -10 },
      42: { pan: 0 },
    });
    expect(readDrumSetup(events).get(3)?.drumSetup).toEqual({ 60: { coarse: 6 } });
    // The bytes survive writing and reading a MIDI track.
    const again = readDrumSetup(decodeTrack(encodeTrack(events))).get(9);
    expect(again).toEqual(back);
  });

  it('round-trips through a .sty file (in the setup, after the kit is chosen)', () => {
    const s = style([track('rhythm2', SNARE), track('chord1')]);
    const bytes = styleToSty(s, lookup);
    const events = readMidi(bytes).tracks[0]!;
    const program = events.findIndex((e) => e.type === 'program' && e.channel === 9);
    const firstNrpn = events.findIndex((e) => e.type === 'controller' && e.channel === 9 && e.controller === NRPN.msb);
    const firstSection = events.findIndex((e) => e.type === 'meta' && new TextDecoder().decode(e.data) === 'Main A');
    expect(program).toBeGreaterThanOrEqual(0);
    expect(firstNrpn).toBeGreaterThan(program);
    expect(firstNrpn).toBeLessThan(firstSection);
    const back = readSty(bytes).style.tracks.find((t) => t.part === 'rhythm2')!;
    expect(back.drumLevel).toEqual({ 38: 100, 36: 0 });
    expect(back.drumSetup?.[38]).toMatchObject({ pan: 30, coarse: -3, cutoff: -20, decay: -10 });
    expect(back.drumSetup?.[42]).toEqual({ pan: 0 });
    expect(readSty(bytes).style.tracks.find((t) => t.part === 'chord1')?.drumSetup).toBeUndefined();
    // The note on key 38 keeps its velocity (the level is in the setup now); key 36 at level 0 is left out.
    const notes = events.filter((e) => e.type === 'noteOn' && e.channel === 9);
    expect(notes.map((e) => (e.type === 'noteOn' ? [e.note, e.velocity] : []))).toEqual([[38, 100]]);
  });

  it('round-trips through a MIDI file on the General MIDI drum channel', () => {
    const s = style([track('rhythm1', SNARE)]);
    const m = importMidi(styleToMidi(s, 'all', lookup, { channels: 'gm' }));
    const drums = m.tracks.find((t) => t.drums)!;
    expect(drums.drumLevel).toEqual({ 38: 100, 36: 0 });
    expect(drums.drumSetup?.[38]).toMatchObject({ fine: 12, resonance: 8, attack: 4, chorus: 64, variation: 5, reverb: 20 });
  });
});
