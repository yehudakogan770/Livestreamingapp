import { describe, expect, it } from 'vitest';
import { SECTIONS, barTicks } from '../model';
import { soundDef } from '../audio/bank';
import { analyzeSong } from './sounds/songAnalysis';
import { testSong } from './sounds/testAudio';
import { GENRE_INFO } from './genres';
import { grooveNotes, matchGenre, styleFromSong } from './fromSong';
import { chordsSong } from '../ui/MatchSong';
import { changeAt, songChordChanges, songNotes } from '../app/song';
import { chordTones } from '../theory/chordSpec';

describe('a beat from a song', () => {
  it('builds a whole style with the song’s tempo, chords and groove', async () => {
    const song = testSong({ bpm: 128, bars: 16 });
    const a = await analyzeSong(song.audio);
    const style = styleFromSong(a, 'My song');
    expect(style.name).toBe('My song');
    expect(style.tempo).toBe(128);
    // Every section of a Yamaha style is there.
    for (const id of SECTIONS) expect(style.sections[id], id).toBeTruthy();
    // Main D plays the song's groove: the kick on every beat, the clap on 2 and 4.
    const drums = style.tracks.find((t) => t.part === 'rhythm1')!;
    const barT = barTicks(style);
    const d = style.sections.mainD!.notes[drums.id]!.filter((n) => n.start < barT);
    const at = (pitch: number) => d.filter((n) => n.pitch === pitch).map((n) => Math.round((n.start / barT) * 16));
    expect(at(36)).toEqual([0, 4, 8, 12]);
    expect([...at(39), ...at(38)].sort((x, y) => x - y)).toEqual([4, 12]);
    // The Song plays the song's chords.
    const chords = style.song!.flatMap((p) => p.chords).filter(Boolean);
    expect(chords).toContain('Am');
    expect(chords).toContain('Dm');
    expect(style.song!.some((p) => p.section === 'mainD')).toBe(true);
    // Every sound it chose is in the bank.
    for (const t of style.tracks) expect(soundDef(t.voice), t.voice).toBeTruthy();
  });

  it('every genre’s sounds are in the bank', () => {
    for (const g of Object.values(GENRE_INFO)) for (const v of [g.kit, g.bass, g.chords, g.pad, g.lead]) expect(soundDef(v), `${g.id}: ${v}`).toBeTruthy();
  });

  it('knows a house groove from a half-time one', () => {
    const steps = (rows: Partial<Record<string, string>>) =>
      Object.fromEntries(
        ['kick', 'snare', 'clap', 'hat', 'openHat', 'perc'].map((r) => [r, [...(rows[r] ?? '................')].map((c) => (c === 'x' ? 100 : 0))]),
      ) as never;
    const character = { kickBoom: 0.2, subBass: 0.5, brightness: 0.5, plucky: 0.4, density: 0.4 };
    const house = matchGenre({
      bpm: 124,
      key: { root: 9, scale: 'minor', name: 'A minor', confidence: 1 },
      character,
      drums: { steps: steps({ kick: 'x...x...x...x...', clap: '....x.......x...', hat: '..x...x...x...x.' }), swing: 0.5, confidence: 1 },
    });
    expect(GENRE_INFO[house.genre].family).toBe('four-floor');
    const trap = matchGenre({
      bpm: 140,
      key: { root: 9, scale: 'minor', name: 'A minor', confidence: 1 },
      character: { ...character, kickBoom: 0.9 },
      drums: { steps: steps({ kick: 'x......x..x.....', clap: '........x.......', hat: 'x.x.x.x.x.x.x.x.' }), swing: 0.5, confidence: 1 },
    });
    expect(trap.genre).toBe('trap');
    const dnb = matchGenre({
      bpm: 174,
      key: { root: 9, scale: 'minor', name: 'A minor', confidence: 1 },
      character,
      drums: { steps: steps({ kick: 'x.........x.....', snare: '....x.......x...' }), swing: 0.5, confidence: 1 },
    });
    expect(GENRE_INFO[dnb.genre].family).toBe('breakbeat');
  });

  it('writes a groove with its swing', () => {
    const steps = {
      kick: [100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      snare: new Array(16).fill(0),
      clap: new Array(16).fill(0),
      hat: new Array(16).fill(0).map((_, i) => (i % 2 ? 90 : 0)),
      openHat: new Array(16).fill(0),
      perc: new Array(16).fill(0),
    };
    const ns = grooveNotes({ steps, swing: 0.6 }, 1, 1920);
    const hat = ns.find((n) => n.pitch === 42)!;
    expect(hat.start).toBeGreaterThan(120);
  });

  it('puts the song’s chords on the Mains a style has', async () => {
    const a = await analyzeSong(testSong({ bpm: 120, bars: 8 }).audio);
    const parts = chordsSong(a, { sections: { mainA: { bars: 4, notes: {} } } });
    expect(parts.length).toBeGreaterThan(0);
    expect(parts.every((p) => p.section === 'mainA')).toBe(true);
    expect(parts.flatMap((p) => p.chords)).toContain('Am');
  });

  it('plays its chord, pad and phrase parts in the song’s chords', async () => {
    const a = await analyzeSong(testSong({ bpm: 124, bars: 16 }).audio);
    const style = styleFromSong(a, 'Follow');
    const changes = songChordChanges(style, style.song!);
    // The Song names more than one chord, and every note of a part that follows the chord fits the chord it sounds in.
    expect(new Set(changes.map((c) => c.chord.root)).size).toBeGreaterThan(1);
    const follow = new Set(style.tracks.filter((t) => /^(chord|pad|phrase)/.test(t.part) && t.follow !== 'fixed').map((t) => t.id));
    const notes = songNotes(style).filter((n) => follow.has(n.track));
    expect(notes.length).toBeGreaterThan(50);
    const fits = notes.filter((n) => {
      const chord = changes[changeAt(changes, n.start)]!.chord;
      const tones = chordTones(chord).map((t) => (((t + chord.root) % 12) + 12) % 12);
      return tones.includes(n.pitch % 12) || /^phrase/.test(style.tracks.find((t) => t.id === n.track)!.part);
    });
    expect(fits.length / notes.length).toBeGreaterThan(0.9);
  });
});
