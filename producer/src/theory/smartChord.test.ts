import { describe, expect, it } from 'vitest';
import { SMART_TYPES, readSmartChord, repairSmart, smartChordFor, smartKeyName, type SmartChordSettings } from './smartChord';
import { readChord } from './fingering';
import { chordName } from './chords';
import { Hands, type HandsOutput } from '../play/live';
import { defaultLivePanel, type Chord } from '../model';
import { ChordLooper } from '../play/chordLooper';
import { FINGERINGS } from '../model';
import { FINGERING_HINTS } from './fingering';

const names = (s: SmartChordSettings, pitches: number[]) => pitches.map((p) => chordName(smartChordFor(p, s)));
/** The white keys C3–B3 (MIDI 48–59). */
const WHITE = [48, 50, 52, 53, 55, 57, 59];

describe('Smart Chord', () => {
  it('plays the key’s own chords from one finger (C major, Simple)', () => {
    expect(names({ key: 0, minor: false, type: 'simple' }, WHITE)).toEqual(['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bdim']);
  });

  it('Jazz adds the sevenths: Cmaj7 Dm7 Em7 Fmaj7 G7 Am7 Bm7b5', () => {
    const got = WHITE.map((p) => smartChordFor(p, { key: 0, minor: false, type: 'jazz' }));
    expect(got.map((c) => c.type)).toEqual(['maj7', 'min7', 'min7', 'maj7', '7', 'min7', 'min7b5']);
  });

  it('EDM: open chords (added ninths, minor sevenths, a sus on the fifth), no dominant sevenths', () => {
    const got = WHITE.map((p) => smartChordFor(p, { key: 0, minor: false, type: 'edm' }).type);
    expect(got).toEqual(['add9', 'min7', 'min7', 'add9', 'sus4', 'min7', 'min7b5']);
    for (const minor of [false, true]) for (let p = 48; p < 60; p++) expect(smartChordFor(p, { key: 0, minor, type: 'edm' }).type).not.toBe('7');
  });

  it('a minor key: A minor plays Am, Bdim, C, Dm, E (Pop: the dominant is major), F, G', () => {
    expect(names({ key: 9, minor: true, type: 'pop' }, [45, 47, 48, 50, 52, 53, 55])).toEqual(['Am', 'Bdim', 'C', 'Dm', 'E', 'F', 'G']);
    // EDM keeps the natural minor's minor v.
    expect(smartChordFor(52, { key: 9, minor: true, type: 'edm' }).type).toBe('min7');
  });

  it('moves with the key: in G major, A plays Am and F plays the borrowed F (♭VII)', () => {
    const g: SmartChordSettings = { key: 7, minor: false, type: 'pop' };
    expect(chordName(smartChordFor(57, g))).toBe('Am');
    expect(chordName(smartChordFor(53, g))).toBe('F');
    expect(smartKeyName(g)).toBe('G major');
  });

  it('every kind of music has a chord for all twelve notes, in a major and a minor key', () => {
    for (const type of SMART_TYPES)
      for (const minor of [false, true]) for (let p = 0; p < 12; p++) expect(smartChordFor(p, { key: 3, minor, type }).root).toBe(p);
  });

  it('a full chord held plays as played; two keys read the lower one', () => {
    const s: SmartChordSettings = { key: 0, minor: false, type: 'pop' };
    expect(chordName(readSmartChord([50, 54, 57], s)!)).toBe('D');
    expect(chordName(readSmartChord([50, 57], s)!)).toBe('Dm');
    expect(readSmartChord([], s)).toBeNull();
  });

  it('is a Chord Fingering type, read by readChord with the panel’s key', () => {
    expect(FINGERINGS).toContain('smart-chord');
    expect(FINGERING_HINTS['smart-chord']).toBeTruthy();
    expect(chordName(readChord([52], 'smart-chord', null, { key: 0, minor: false, type: 'simple' })!)).toBe('Em');
    // No settings: C major.
    expect(chordName(readChord([50], 'smart-chord')!)).toBe('Dm');
  });

  it('keeps a saved setting sound', () => {
    expect(repairSmart({ key: 14, minor: true, type: 'jazz' })).toEqual({ key: 2, minor: true, type: 'jazz' });
    expect(repairSmart({ key: 'x', type: 'polka' })).toEqual({ key: 0, minor: false, type: 'pop' });
    expect(repairSmart(null)).toBeUndefined();
  });
});

describe('Smart Chord in Play live', () => {
  function hands(smart: SmartChordSettings) {
    let chord: Chord = { root: 0, type: 'maj' };
    const out: HandsOutput = {
      note: () => ({ stop: () => {} }),
      now: () => 0,
      mix: () => {},
      chord: () => chord,
      setChord: (c) => (chord = c),
      playing: () => false,
      start: () => {},
      stop: () => {},
    };
    const h = new Hands(out);
    h.setPanel({ ...defaultLivePanel(), fingering: 'smart-chord', smartChord: smart });
    return { h, chord: () => chord };
  }

  it('one finger in the left hand sets the chord the style plays (and the chord display shows)', () => {
    const { h, chord } = hands({ key: 9, minor: true, type: 'jazz' });
    h.down(48, 100);
    expect(chordName(chord())).toBe('Cmaj7');
    h.up(48);
    h.down(43, 100);
    expect(chordName(chord())).toBe('G7');
    // The right hand plays no chord.
    h.down(72, 100);
    expect(chordName(chord())).toBe('G7');
  });

  it('the Chord Looper records the chords Smart Chord plays', () => {
    const { h, chord } = hands({ key: 0, minor: false, type: 'simple' });
    let at = 0;
    const looper = new ChordLooper({
      runTick: () => at,
      runId: () => 1,
      barTicks: () => 1920,
      beatTicks: () => 480,
      chord: () => chord(),
      setChord: () => {},
      setSource: () => {},
    });
    looper.setBars(2);
    const go = (tick: number) => {
      for (; at < tick; at += 60) looper.tick();
      at = tick;
      looper.tick();
    };
    looper.press();
    h.down(50, 100);
    go(1920 - 60);
    h.up(50);
    h.down(43, 100);
    go(3840);
    expect(looper.state).toBe('looping');
    expect(looper.chords.map((c) => chordName(c.chord))).toEqual(['Dm', 'G']);
  });
});
