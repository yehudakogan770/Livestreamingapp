import { describe, expect, it } from 'vitest';
import type { Chord, ChordType, Follow } from '../model';
import { PPQ } from '../model';
import { importMidi, writeMidi, tempoEvent, timeSignatureEvent, trackNameEvent, endOfTrackEvent, markerEvent, type MidiEvent } from '../formats/midi';
import { fitExact } from '../theory/follow';
import { chordFromWeights, planMidiSong, readChords, styleFromMidiSong, toSource } from './midiSong';
import { songBars } from './song';
import { chordPitchClasses } from '../theory/chords';
import { CHORD_SCALES } from '../theory/transpose';

const BAR = PPQ * 4;
/** Am F C G, a bar each. */
const PROG: Chord[] = [
  { root: 9, type: 'min' },
  { root: 5, type: 'maj' },
  { root: 0, type: 'maj' },
  { root: 7, type: 'maj' },
];
const TONES: Record<string, number[]> = { min: [0, 3, 7], maj: [0, 4, 7] };

type Part = 'intro' | 'verse' | 'chorus' | 'outro';
const FORM: [Part, number][] = [
  ['intro', 4],
  ['verse', 8],
  ['chorus', 8],
  ['verse', 8],
  ['chorus', 8],
  ['outro', 4],
];

/** A made-up pop song as a MIDI file: drums, bass, piano, strings and a melody, Am F C G throughout. */
function song(o: { markers?: boolean } = {}): Uint8Array {
  const ch: Record<string, MidiEvent[]> = { drums: [], bass: [], piano: [], strings: [], melody: [] };
  const chan: Record<string, number> = { drums: 9, bass: 1, piano: 2, strings: 3, melody: 0 };
  const note = (t: string, pitch: number, start: number, len: number, vel: number) => {
    ch[t]!.push({ tick: start, type: 'noteOn', channel: chan[t]!, note: pitch, velocity: vel });
    ch[t]!.push({ tick: start + len, type: 'noteOff', channel: chan[t]!, note: pitch, velocity: 0 });
  };
  const conductor: MidiEvent[] = [tempoEvent(0, 124), timeSignatureEvent(0, 4, 4)];
  let bar = 0;
  for (const [part, bars] of FORM) {
    if (o.markers) conductor.push(markerEvent(bar * BAR, part === 'outro' ? 'Ending' : part[0]!.toUpperCase() + part.slice(1)));
    for (let b = 0; b < bars; b++, bar++) {
      const c = PROG[bar % 4]!;
      const at = bar * BAR;
      const tones = TONES[c.type]!.map((t) => 48 + ((c.root + t) % 12));
      // Strings: held chords, everywhere.
      for (const p of tones) note('strings', p + 12, at, BAR - 10, part === 'intro' || part === 'outro' ? 50 : 70);
      if (part === 'intro') continue;
      if (part === 'outro') {
        note('bass', 36 + ((c.root + 3) % 12) - 3, at, BAR - 10, 80);
        continue;
      }
      const loud = part === 'chorus';
      // Drums: kick and hats in the verse, four on the floor with a backbeat and sixteenths in the chorus.
      for (let s = 0; s < 16; s++) {
        const t = at + s * (PPQ / 4);
        if (loud ? s % 4 === 0 : s % 8 === 0) note('drums', 36, t, 60, 110);
        if (loud && s % 8 === 4) note('drums', 38, t, 60, 110);
        if (loud || s % 2 === 0) note('drums', 42, t, 30, loud ? 90 : 70);
      }
      // Bass: eighths on the root (the octave on the offbeats in the chorus).
      const root = 36 + ((c.root + 3) % 12) - 3;
      for (let e = 0; e < 8; e++) note('bass', root + (loud && e % 2 ? 12 : 0), at + e * (PPQ / 2), PPQ / 2 - 20, loud ? 105 : 85);
      // Piano: the chord on each beat.
      for (let q = 0; q < 4; q++) for (const p of tones) note('piano', p + 12, at + q * PPQ, PPQ - 30, loud ? 96 : 72);
      // The tune in the chorus.
      if (loud) for (let q = 0; q < 4; q++) note('melody', 72 + ((c.root + [0, 4, 7, 4][q]!) % 12), at + q * PPQ, PPQ - 20, 100);
    }
  }
  const track = (name: string, events: MidiEvent[], program?: number) => {
    const prog: MidiEvent[] = program !== undefined ? [{ tick: 0, type: 'program', channel: chan[name]!, program }] : [];
    const end = Math.max(0, ...events.map((e) => e.tick));
    return [trackNameEvent(0, name[0]!.toUpperCase() + name.slice(1)), ...prog, ...events.sort((a, b) => a.tick - b.tick), endOfTrackEvent(end)];
  };
  return writeMidi({
    format: 1,
    ppq: PPQ,
    tracks: [
      [...conductor, endOfTrackEvent(bar * BAR)],
      track('drums', ch.drums!),
      track('bass', ch.bass!, 33),
      track('piano', ch.piano!, 0),
      track('strings', ch.strings!, 48),
      track('melody', ch.melody!, 80),
    ],
  });
}

describe('moving a note to the source chord', () => {
  const chords: Chord[] = (['maj', 'min', '7', 'maj7', 'min7', 'sus4', 'dim'] as ChordType[]).flatMap((type) =>
    [0, 2, 5, 7, 9, 11].map((root) => ({ root, type })),
  );
  it('plays back where it was for the bass and phrases (chord tones and scale notes)', () => {
    for (const follow of ['bass', 'melody'] as Follow[])
      for (const c of chords)
        for (let p = 36; p < 84; p++) {
          const src = toSource(p, c, follow);
          const back = fitExact(src, { root: 0, type: 'maj7' }, c, follow, follow === 'bass' ? { lowLimit: 0, highLimit: 127 } : {});
          // A note outside the chord's scale may move to a neighbor (a whole step at most, in the diminished scale's gaps).
          const inScale = CHORD_SCALES[c.type].includes((p - c.root + 120) % 12);
          expect(Math.abs((back ?? -99) - p), `${follow} ${p} over ${c.root} ${c.type} → ${src}`).toBeLessThanOrEqual(inScale ? 0 : 2);
          if (chordPitchClasses(c).includes(p % 12)) expect(back, `${follow} ${p} over ${c.root} ${c.type}`).toBe(p);
        }
  });
  it('gives chord tones their job over CMaj7 (the 3rd of Am is E) and the same notes back for chords', () => {
    expect(toSource(60, { root: 9, type: 'min' }, 'chord') % 12).toBe(4);
    expect(toSource(57, { root: 9, type: 'min' }, 'chord') % 12).toBe(0);
    expect(toSource(55, { root: 5, type: 'maj7' }, 'bass') % 12).toBe(2);
    for (const c of chords.filter((x) => x.type === 'maj' || x.type === 'min'))
      for (const t of TONES[c.type]!) {
        const p = 60 + ((c.root + t) % 12);
        const back = fitExact(toSource(p, c, 'chord'), { root: 0, type: 'maj7' }, c, 'chord');
        expect((((back ?? 0) % 12) + 12) % 12).toBe(p % 12);
        expect(Math.abs((back ?? 0) - p)).toBeLessThanOrEqual(12);
      }
    expect(toSource(38, { root: 9, type: 'min' }, 'fixed')).toBe(38);
  });
});

describe('reading chords', () => {
  it('names triads, sevenths and their inversions', () => {
    const w = (pcs: number[]) => Array.from({ length: 12 }, (_, i) => (pcs.includes(i) ? 1 : 0));
    expect(chordFromWeights(w([9, 0, 4]), 45)).toEqual({ root: 9, type: 'min' });
    expect(chordFromWeights(w([7, 11, 2, 5]), 43)).toEqual({ root: 7, type: '7' });
    expect(chordFromWeights(w([0, 4, 7]), 52)).toEqual({ root: 0, type: 'maj' });
    expect(chordFromWeights(new Array(12).fill(0), null)).toBeNull();
  });
  it('keeps the chord before through silence', () => {
    const ns = [60, 64, 67].map((pitch, i) => ({ id: `${i}`, pitch, start: 0, length: BAR, velocity: 90 }));
    const out = readChords(ns, 3, BAR);
    expect(out).toHaveLength(6);
    for (const c of out) expect(c).toEqual({ root: 0, type: 'maj' });
  });
});

describe('MIDI song to style', () => {
  it('sorts the channels into parts and leaves the tune out', () => {
    const plan = planMidiSong(importMidi(song()), 'Song');
    const byName = Object.fromEntries(plan.channels.map((c) => [c.name, c.guess]));
    expect(byName).toEqual({ Drums: 'rhythm1', Bass: 'bass', Piano: 'chord1', Strings: 'pad', Melody: 'skip' });
    expect(plan.tempo).toBe(124);
    expect(plan.bars).toBe(40);
    expect(plan.key).toEqual({ root: 9, minor: true });
  });

  it('reads the chords of every bar', () => {
    const plan = planMidiSong(importMidi(song()), 'Song');
    for (let b = 0; b < 40; b++) expect(plan.chords[b * 2], `bar ${b + 1}`).toEqual(PROG[b % 4]);
  });

  it('finds the intro, the verse and chorus as Mains (quieter first) and the ending', () => {
    const plan = planMidiSong(importMidi(song()), 'Song');
    expect(plan.segments.map((s) => [s.start, s.bars, s.section])).toEqual([
      [0, 4, 'introA'],
      [4, 8, 'mainA'],
      [12, 8, 'mainB'],
      [20, 8, 'mainA'],
      [28, 8, 'mainB'],
      [36, 4, 'endingA'],
    ]);
    // The file's markers win when it has them.
    const marked = planMidiSong(importMidi(song({ markers: true })), 'Song');
    expect(marked.segments.map((s) => s.name)).toEqual(['Intro', 'Verse', 'Chorus', 'Verse', 'Chorus', 'Ending']);
    expect(marked.segments[5]!.section).toBe('endingA');
  });

  it('makes every section, the Mains as loops over the source chord, the fills from the bars before', () => {
    const plan = planMidiSong(importMidi(song()), 'Song');
    const { style, fromSong, made } = styleFromMidiSong(plan);
    expect(fromSong).toEqual(expect.arrayContaining(['mainA', 'mainB', 'fillA', 'fillB', 'introA', 'endingA']));
    for (const id of ['mainC', 'mainD', 'fillC', 'fillD', 'break', 'introB', 'introC', 'endingB', 'endingC'] as const) expect(made).toContain(id);
    const bass = style.tracks.find((t) => t.part === 'bass')!;
    const drums = style.tracks.find((t) => t.part === 'rhythm1')!;
    const piano = style.tracks.find((t) => t.part === 'chord1')!;
    expect(bass.follow).toBe('bass');
    expect(drums.follow).toBe('fixed');
    // The same pattern over every chord: the loop is two bars, the bass on C, the piano on C, E and G.
    const a = style.sections.mainA!;
    expect(a.bars).toBe(2);
    expect(new Set(a.notes[bass.id]!.map((n) => n.pitch % 12))).toEqual(new Set([0]));
    for (const n of a.notes[piano.id]!) expect([0, 4, 7]).toContain(n.pitch % 12);
    // Main B is the chorus: the four-on-the-floor kick and the snare.
    const b = style.sections.mainB!;
    expect(b.notes[drums.id]!.filter((n) => n.pitch === 36)).toHaveLength(8);
    expect(b.notes[drums.id]!.some((n) => n.pitch === 38)).toBe(true);
    // Fill B is the verse's last bar (into the chorus); the intro and ending are the song's.
    expect(style.sections.fillB!.bars).toBe(1);
    expect(style.sections.introA!.bars).toBe(4);
    expect(style.sections.introA!.notes[drums.id] ?? []).toHaveLength(0);
    expect(style.sections.endingA!.bars).toBe(4);
    // Played over Am, the Main's bass plays A again.
    const n = a.notes[bass.id]![0]!;
    expect(fitExact(n.pitch, style.source, { root: 9, type: 'min' }, 'bass') ?? 0 % 12).toBe(33);
  });

  it('lays the Song out like the MIDI song, with its chords', () => {
    const plan = planMidiSong(importMidi(song()), 'Song');
    const { style } = styleFromMidiSong(plan);
    const s = style.song!;
    expect(songBars(s)).toBe(40);
    expect(s[0]!.section).toBe('introA');
    expect(s[s.length - 1]!.section).toBe('endingA');
    expect(s.map((p) => p.section)).toContain('fillB');
    const verse = s.find((p) => p.section === 'mainA')!;
    expect(verse.chords.slice(0, 4)).toEqual(['Am', 'F', 'C', 'G']);
  });

  it('sends channels where asked, and two channels to one part are played together', () => {
    const plan = planMidiSong(importMidi(song()), 'Song');
    const piano = plan.channels.find((c) => c.name === 'Piano')!;
    const strings = plan.channels.find((c) => c.name === 'Strings')!;
    const melody = plan.channels.find((c) => c.name === 'Melody')!;
    const { style } = styleFromMidiSong(plan, { [strings.index]: 'chord1', [melody.index]: 'phrase1', [piano.index]: 'chord1' });
    const chord1 = style.tracks.find((t) => t.part === 'chord1')!;
    const phrase = style.tracks.find((t) => t.part === 'phrase1')!;
    expect(chord1.name).toBe('Chord 1');
    expect(style.sections.mainB!.notes[phrase.id]!.length).toBeGreaterThan(0);
    expect(style.sections.mainB!.notes[style.tracks.find((t) => t.part === 'pad')!.id] ?? []).toHaveLength(0);
  });
});
