import { describe, expect, it } from 'vitest';
import { CHORD_TYPES, PART_CHANNEL, SECTIONS, SECTION_NAMES } from '../model';
import type { PartId, SectionId, Style, Track } from '../model';
import { decodeText, readId, readMidi, readU32, writeMidi } from './midi';
import type { SoundLookup } from './midi';
import { CHORD_TYPE_CODE, NTR, NTT, NTT_BASS_ON, STY_PPQ, buildCasm, followToRules, parseCasm, readSty, rulesToFollow, styleToSty } from './sty';

function track(id: string, part: PartId, follow: Track['follow'], voice: string): Track {
  return { id, part, name: part, voice, follow, volume: 0.8, pan: 0, reverb: 0.2, mute: false, solo: false };
}

function testStyle(): Style {
  return {
    v: 1,
    id: 's1',
    name: 'Pop Groove',
    tempo: 96,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [
      track('dr', 'rhythm1', 'fixed', 'kit'),
      track('bs', 'bass', 'bass', 'bass'),
      track('ch', 'chord1', 'chord', 'piano'),
      track('ph', 'phrase1', 'melody', 'piano'),
    ],
    sections: {
      introA: { bars: 2, notes: { dr: [{ id: 'a', pitch: 49, start: 0, length: 240, velocity: 110 }], bs: [], ch: [], ph: [] } },
      mainA: {
        bars: 2,
        notes: {
          dr: [
            { id: 'b', pitch: 36, start: 0, length: 120, velocity: 100 },
            { id: 'c', pitch: 38, start: 480, length: 120, velocity: 90 },
          ],
          bs: [
            { id: 'd', pitch: 36, start: 0, length: 960, velocity: 95 },
            { id: 'e', pitch: 36, start: 3360, length: 480, velocity: 95 },
          ],
          ch: [
            { id: 'f', pitch: 64, start: 0, length: 1920, velocity: 70 },
            { id: 'g', pitch: 67, start: 0, length: 1920, velocity: 70 },
            { id: 'h', pitch: 71, start: 0, length: 1920, velocity: 70 },
          ],
          ph: [{ id: 'i', pitch: 76, start: 1930, length: 7, velocity: 1 }],
        },
      },
      mainB: { bars: 1, notes: { bs: [{ id: 'j', pitch: 43, start: 0, length: 1920, velocity: 127 }] } },
      fillA: { bars: 1, notes: { dr: [{ id: 'k', pitch: 38, start: 1800, length: 120, velocity: 127 }] } },
      break: { bars: 1, notes: {} },
      endingA: { bars: 2, notes: { ch: [{ id: 'l', pitch: 60, start: 0, length: 3840, velocity: 80 }] } },
    },
    keyboard: 'psr-sx720',
    notes: '',
    created: 0,
    updated: 0,
  };
}

const lookup: SoundLookup = (id) =>
  ({ kit: { program: 0, msb: 127, lsb: 0 }, bass: { program: 33, msb: 0, lsb: 112 }, piano: { program: 0, msb: 104, lsb: 0 } })[id];

/** Notes of a style by section and part, without ids, sorted. */
function notesByPart(style: Style): Record<string, number[][]> {
  const out: Record<string, number[][]> = {};
  for (const id of SECTIONS) {
    const sec = style.sections[id];
    if (!sec) continue;
    for (const t of style.tracks) {
      const list = (sec.notes[t.id] ?? [])
        .map((n) => [n.pitch, n.start, n.length, n.velocity])
        .sort((a, b) => (a[1] ?? 0) - (b[1] ?? 0) || (a[0] ?? 0) - (b[0] ?? 0));
      if (list.length) out[`${id}/${t.part}`] = list;
    }
  }
  return out;
}

describe('styleToSty', () => {
  const bytes = styleToSty(testStyle(), lookup);
  const file = readMidi(bytes);
  const events = file.tracks[0] ?? [];
  const markers = events.flatMap((e) => (e.type === 'meta' && e.meta === 6 ? [{ tick: e.tick, text: decodeText(e.data) }] : []));

  it('is a format 0 file at 1920 ticks a quarter, with a CASM chunk after the track', () => {
    expect(readId(bytes, 0)).toBe('MThd');
    expect(file.format).toBe(0);
    expect(file.ppq).toBe(STY_PPQ);
    expect(file.tracks).toHaveLength(1);
    expect(file.chunks.map((c) => c.id)).toEqual(['CASM']);
  });

  it('starts with the name, SFF1, SInt, tempo and time signature at tick 0', () => {
    const head = events.slice(0, 5);
    expect(head.every((e) => e.tick === 0 && e.type === 'meta')).toBe(true);
    expect(head.map((e) => (e.type === 'meta' ? e.meta : -1))).toEqual([0x03, 0x06, 0x06, 0x51, 0x58]);
    expect(head.map((e) => (e.type === 'meta' && e.meta !== 0x51 && e.meta !== 0x58 ? decodeText(e.data) : ''))).toEqual([
      'Pop Groove',
      'SFF1',
      'SInt',
      '',
      '',
    ]);
  });

  it('puts the setup for each part at tick 0 on its channel', () => {
    const setup = events.filter((e) => e.type === 'controller' || e.type === 'program');
    expect(setup.every((e) => e.tick === 0)).toBe(true);
    const bassCh = PART_CHANNEL.bass;
    expect(setup.filter((e) => 'channel' in e && e.channel === bassCh)).toEqual([
      { tick: 0, type: 'controller', channel: bassCh, controller: 0, value: 0 },
      { tick: 0, type: 'controller', channel: bassCh, controller: 32, value: 112 },
      { tick: 0, type: 'program', channel: bassCh, program: 33 },
      { tick: 0, type: 'controller', channel: bassCh, controller: 7, value: 102 },
      { tick: 0, type: 'controller', channel: bassCh, controller: 10, value: 64 },
      { tick: 0, type: 'controller', channel: bassCh, controller: 91, value: 25 },
    ]);
    // Channels in the keyboard's order: 9, 11, 12, 15 (1-based).
    expect([...new Set(setup.map((e) => ('channel' in e ? e.channel : -1)))]).toEqual([8, 10, 11, 14]);
  });

  it('marks every section in the keyboard order, after a one-bar setup', () => {
    const bar = 4 * STY_PPQ;
    expect(markers).toEqual([
      { tick: 0, text: 'SFF1' },
      { tick: 0, text: 'SInt' },
      { tick: bar, text: 'Intro A' },
      { tick: 3 * bar, text: 'Main A' },
      { tick: 5 * bar, text: 'Main B' },
      { tick: 6 * bar, text: 'Fill In AA' },
      { tick: 7 * bar, text: 'Fill In BA' },
      { tick: 8 * bar, text: 'Ending A' },
    ]);
    const end = events[events.length - 1];
    expect(end).toMatchObject({ type: 'meta', meta: 0x2f, tick: 10 * bar });
  });

  it('writes notes on each part’s channel at 4 × the model’s ticks', () => {
    const bar = 4 * STY_PPQ;
    const ons = events.filter((e) => e.type === 'noteOn');
    expect(ons.find((e) => e.type === 'noteOn' && e.note === 49)).toMatchObject({ tick: bar, channel: PART_CHANNEL.rhythm1 });
    expect(ons.find((e) => e.type === 'noteOn' && e.note === 76)).toMatchObject({ tick: 3 * bar + 1930 * 4, channel: PART_CHANNEL.phrase1, velocity: 1 });
  });

  it('writes a CASM chunk with one CSEG, the section names and a Ctab per part', () => {
    const casm = file.chunks[0]?.data ?? new Uint8Array();
    expect(readId(casm, 0)).toBe('CSEG');
    expect(readU32(casm, 4)).toBe(casm.length - 8);
    expect(readId(casm, 8)).toBe('Sdec');
    const sdecLen = readU32(casm, 12);
    expect(decodeText(casm.subarray(16, 16 + sdecLen))).toBe('Intro A,Main A,Main B,Fill In AA,Fill In BA,Ending A');
    let pos = 16 + sdecLen;
    const ctabs: Uint8Array[] = [];
    while (pos < casm.length) {
      expect(readId(casm, pos)).toBe('Ctab');
      const len = readU32(casm, pos + 4);
      expect(len).toBe(27);
      ctabs.push(casm.subarray(pos + 8, pos + 8 + len));
      pos += 8 + len;
    }
    expect(pos).toBe(casm.length);
    expect(ctabs).toHaveLength(4);
    const bass = ctabs[1] ?? new Uint8Array();
    expect([...bass]).toEqual([
      10, // source channel 11
      ...'Bass    '.split('').map((c) => c.charCodeAt(0)),
      10, // destination: the Bass part
      0, // editable
      0x0f,
      0xff, // all 12 roots play
      0x03,
      0xff,
      0xff,
      0xff,
      0xff, // all 34 chord types play
      0, // source root C
      2, // source chord Maj7
      NTR.rootTransposition,
      NTT.melody | NTT_BASS_ON,
      6, // high key F# (what Lumora plays)
      28, // note limit: the bass range Lumora keeps the bass in (E0–G2)
      55,
      3, // RTR retrigger
      0,
    ]);
    const drums = ctabs[0] ?? new Uint8Array();
    expect([drums[20], drums[21]]).toEqual([NTR.rootFixed, NTT.bypass]);
    const chord = ctabs[2] ?? new Uint8Array();
    expect([chord[20], chord[21]]).toEqual([NTR.rootFixed, NTT.chord]);
    const phrase = ctabs[3] ?? new Uint8Array();
    expect([phrase[20], phrase[21]]).toEqual([NTR.rootTransposition, NTT.melody]);
  });
});

describe('readSty', () => {
  it('round-trips a style: notes, bars, tempo, time signature, sections, programs, rules', () => {
    const style = testStyle();
    const back = readSty(styleToSty(style, lookup), {
      voiceFor: (m) => (m.msb === 127 ? 'kit' : m.program === 33 ? 'bass' : 'piano'),
    });
    expect(back.sff).toBe('SFF1');
    expect(back.warnings).toEqual([]);
    const s = back.style;
    expect(s.name).toBe('Pop Groove');
    expect(s.tempo).toBe(96);
    expect([s.beatsPerBar, s.beatUnit]).toEqual([4, 4]);
    expect(s.source).toEqual({ root: 0, type: 'maj7' });
    expect(Object.keys(s.sections)).toEqual(Object.keys(style.sections));
    for (const id of Object.keys(style.sections) as SectionId[]) expect(s.sections[id]?.bars).toBe(style.sections[id]?.bars);
    expect(notesByPart(s)).toEqual(notesByPart(style));
    expect(s.tracks.map((t) => [t.part, t.follow, t.voice, t.volume, t.pan, t.reverb])).toEqual([
      ['rhythm1', 'fixed', 'kit', 0.8, 0, 0.2],
      ['bass', 'bass', 'bass', 0.8, 0, 0.2],
      ['chord1', 'chord', 'piano', 0.8, 0, 0.2],
      ['phrase1', 'melody', 'piano', 0.8, 0, 0.2],
    ]);
    expect(back.voices.bass).toEqual({ program: 33, msb: 0, lsb: 112 });
  });

  it('keeps a compound meter, another source chord and a slow tempo', () => {
    const style = { ...testStyle(), tempo: 71, beatsPerBar: 12, beatUnit: 8, source: { root: 9, type: 'min7' as const } };
    const back = readSty(styleToSty(style, lookup)).style;
    expect([back.tempo, back.beatsPerBar, back.beatUnit]).toEqual([71, 12, 8]);
    expect(back.source).toEqual({ root: 9, type: 'min7' });
    expect(back.sections.mainA?.bars).toBe(2);
    expect(notesByPart(back)).toEqual(notesByPart(style));
  });

  it('reads a style without CASM, using each part’s usual rule', () => {
    const bytes = styleToSty(testStyle(), lookup);
    const file = readMidi(bytes);
    const bare = writeMidi({ format: 0, ppq: file.ppq, tracks: file.tracks });
    const back = readSty(bare);
    expect(back.casm).toBeNull();
    expect(back.warnings.length).toBe(1);
    expect(back.style.tracks.map((t) => t.follow)).toEqual(['fixed', 'bass', 'chord', 'melody']);
    expect(notesByPart(back.style)).toEqual(notesByPart(testStyle()));
  });

  it('routes source channels through CASM and skips unknown sections', () => {
    // A hand-made style: notes written on channel 1, sent to the Bass part by CASM.
    const casmStyle: Style = { ...testStyle(), tracks: [track('x', 'bass', 'melody', 'bass')] };
    const casm = buildCasm(casmStyle, ['Main A']);
    // Change the Ctab's source channel (byte 0 of the Ctab data) from 10 to 0.
    const sdecLen = readU32(casm, 12);
    casm[16 + sdecLen + 8] = 0;
    const file = writeMidi({
      format: 0,
      ppq: 480,
      tracks: [
        [
          { tick: 0, type: 'meta', meta: 6, data: new TextEncoder().encode('SInt') },
          { tick: 1920, type: 'meta', meta: 6, data: new TextEncoder().encode('Main A') },
          { tick: 1920, type: 'noteOn', channel: 0, note: 40, velocity: 90 },
          { tick: 2400, type: 'noteOff', channel: 0, note: 40, velocity: 0 },
          // Channel 11 is not routed by this CASM: dropped.
          { tick: 1920, type: 'noteOn', channel: 10, note: 50, velocity: 90 },
          { tick: 2400, type: 'noteOff', channel: 10, note: 50, velocity: 0 },
          { tick: 3840, type: 'meta', meta: 6, data: new TextEncoder().encode('Mystery') },
          { tick: 5760, type: 'meta', meta: 0x2f, data: new Uint8Array() },
        ],
      ],
      chunks: [{ id: 'CASM', data: casm }],
    });
    const back = readSty(file);
    expect(back.sff).toBeNull();
    expect(back.warnings).toEqual(['Skipped the unknown section "Mystery".']);
    expect(back.style.name).toBe('Imported style');
    const bass = back.style.tracks.find((t) => t.part === 'bass');
    expect(bass?.follow).toBe('melody');
    expect(back.style.sections.mainA?.bars).toBe(1);
    expect(back.style.sections.mainA?.notes[bass?.id ?? '']?.map((n) => [n.pitch, n.start, n.length])).toEqual([[40, 0, 480]]);
  });
});

describe('CASM helpers', () => {
  it('maps each follow to NTR / NTT and back', () => {
    for (const f of ['fixed', 'bass', 'chord', 'melody'] as const) {
      const r = followToRules(f);
      expect(rulesToFollow(r.ntr, r.ntt)).toBe(f);
    }
  });

  it('numbers chord types as Yamaha does', () => {
    expect(CHORD_TYPE_CODE.maj).toBe(0);
    expect(CHORD_TYPE_CODE.maj7).toBe(2);
    expect(CHORD_TYPE_CODE.min).toBe(8);
    expect(CHORD_TYPE_CODE['7']).toBe(19);
    expect(CHORD_TYPE_CODE.sus4).toBe(32);
    expect(CHORD_TYPE_CODE.sus2).toBe(33);
    expect(CHORD_TYPES).toHaveLength(34);
  });

  it('parses its own CASM and tolerates junk', () => {
    const segs = parseCasm(buildCasm(testStyle(), [SECTION_NAMES.mainA, SECTION_NAMES.fillA]));
    expect(segs).toHaveLength(1);
    expect(segs[0]?.sections).toEqual(['Main A', 'Fill In AA']);
    expect(segs[0]?.channels.map((c) => [c.source, c.dest, c.name, c.root, c.chordType])).toEqual([
      [8, 8, 'Rhythm1', 0, 2],
      [10, 10, 'Bass', 0, 2],
      [11, 11, 'Chord1', 0, 2],
      [14, 14, 'Phrase1', 0, 2],
    ]);
    expect(parseCasm(new Uint8Array([1, 2, 3]))).toEqual([]);
    expect(parseCasm(Uint8Array.from([0x43, 0x53, 0x45, 0x47, 0xff, 0xff, 0xff, 0xff, 0x53]))).toEqual([{ sections: [], channels: [] }]);
  });
});
