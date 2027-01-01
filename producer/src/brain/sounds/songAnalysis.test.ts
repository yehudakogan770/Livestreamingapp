import { describe, expect, it } from 'vitest';
import { analyzeSong, chordLabel, chordOf, estimateKey, keyNames } from './songAnalysis';
import { testSong } from './testAudio';

const hits = (row: number[]) => row.map((v) => (v ? 'x' : '.')).join('');

describe('reading a song', () => {
  it('finds 128 BPM, A minor, its chords and the groove', async () => {
    const song = testSong({ bpm: 128, bars: 16 });
    const a = await analyzeSong(song.audio);
    expect(Math.abs(a.bpm - 128)).toBeLessThanOrEqual(1);
    expect(a.key.name).toBe('A minor');
    // A chord a bar: Am Dm Em Am, from whichever bar the reading starts on.
    const names = a.chords.map((c) => c.name);
    const right = names.filter((n, i) => n === ['Am', 'Dm', 'Em', 'Am'][i % 4]).length;
    expect(right / names.length).toBeGreaterThanOrEqual(0.8);
    expect(hits(a.drums.steps.kick)).toBe('x...x...x...x...');
    expect(hits(a.drums.steps.clap.map((v, i) => v || a.drums.steps.snare[i]!))).toBe('....x.......x...');
    expect(hits(a.drums.steps.hat)).toBe('..x...x...x...x.');
    expect(a.drums.swing).toBe(0.5);
  });

  it('reads a broken beat with open hats at another tempo', async () => {
    const song = testSong({
      bpm: 140,
      bars: 12,
      chords: false,
      pattern: { kick: 'x.....x...x.....', clap: '........x.......', hat: 'x.x.x.x.x.x.x.x.', openHat: '..............x.' },
    });
    const a = await analyzeSong(song.audio);
    expect(Math.abs(a.bpm - 140)).toBeLessThanOrEqual(1);
    expect(hits(a.drums.steps.kick)).toBe('x.....x...x.....');
    expect(hits(a.drums.steps.clap.map((v, i) => v || a.drums.steps.snare[i]!))).toBe('........x.......');
    // Hats where the clap is are under the clap (not read on their own).
    const anyHat = a.drums.steps.hat.map((v, i) => v || a.drums.steps.openHat[i]!);
    // (The first hat of each bar is under the open hat's ring and the kick: it may not be read.)
    expect(['x.x.x.x...x.x.x.', '..x.x.x...x.x.x.']).toContain(hits(anyHat));
    expect(a.drums.steps.openHat[14]).toBeGreaterThan(0);
  });

  it('reads the drum groove from the drums alone when it has them (a stem)', async () => {
    const pattern = { kick: 'x.....x...x.....', clap: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' };
    const song = testSong({ bpm: 124, bars: 12, pattern });
    const drums = testSong({ bpm: 124, bars: 12, pattern, chords: false });
    const a = await analyzeSong(song.audio, () => {}, { drums: drums.audio });
    expect(Math.abs(a.bpm - 124)).toBeLessThanOrEqual(1);
    expect(hits(a.drums.steps.kick)).toBe('x.....x...x.....');
    expect(hits(a.drums.steps.clap.map((v, i) => v || a.drums.steps.snare[i]!))).toBe('....x.......x...');
    // Chords still come from the whole song.
    expect(a.key.name).toBe('A minor');
  });

  it('tells sections apart by their energy', async () => {
    // Chords alone for 8 bars, then the full beat.
    const quiet = testSong({ bpm: 126, bars: 8, drums: false });
    const loud = testSong({ bpm: 126, bars: 16, lead: 0 });
    const audio = new Float32Array(quiet.audio.length + loud.audio.length);
    audio.set(quiet.audio.subarray(0, Math.round(0.25 * 22050 + 8 * 4 * (60 / 126) * 22050)));
    audio.set(loud.audio, Math.round(0.25 * 22050 + 8 * 4 * (60 / 126) * 22050));
    const a = await analyzeSong(audio);
    expect(a.sections.length).toBeGreaterThanOrEqual(2);
    expect(a.sections[0]!.drums).toBe(false);
    expect(a.sections.some((s) => s.kind === 'drop')).toBe(true);
  });

  it('names keys and chords from pitch classes', () => {
    const cMajor = [1, 0, 0.5, 0, 0.8, 0.5, 0, 0.9, 0, 0.4, 0, 0.3];
    expect(estimateKey(cMajor).name).toBe('C major');
    const g7 = new Array(12).fill(0);
    for (const pc of [7, 11, 2, 5]) g7[pc] = 1;
    const bass = new Array(12).fill(0);
    bass[7] = 1;
    expect(chordOf(g7, bass, { root: 0, scale: 'major' }).name).toBe('G7');
  });

  it("writes the key and its chords with the key's sharps or flats", () => {
    const gsm = keyNames({ root: 8, scale: 'minor' });
    expect(`${gsm[8]} minor`).toBe('G# minor');
    expect([chordLabel(4, 'maj', gsm), chordLabel(6, 'maj', gsm), chordLabel(11, 'maj', gsm)]).toEqual(['E', 'F#', 'B']);
    const fm = keyNames({ root: 5, scale: 'minor' });
    expect([chordLabel(1, 'maj', fm), chordLabel(8, 'maj', fm), chordLabel(3, 'maj', fm)]).toEqual(['Db', 'Ab', 'Eb']);
    expect(chordLabel(11, 'm7b5', keyNames({ root: 0, scale: 'major' }))).toBe('Bm7b5');
  });
});
