import { describe, expect, it } from 'vitest';
import type { Note, Style } from '../model';
import { PPQ, barTicks } from '../model';
import { blankStyle } from './files';
import {
  PLAYER_KINDS,
  PLAYER_PATTERNS,
  PLAYER_STYLES,
  cleanPlayer,
  commitPlayer,
  kickHits,
  newPlayer,
  notesSig,
  patternOf,
  playPart,
  playerEdited,
  playersFor,
  setPlayer,
  setPlayerEverywhere,
  type PlayerSettings,
} from './players';
import { repairStyle } from '../formats/project';

const grid = { beatsPerBar: 4, beatUnit: 4 };
const BAR = barTicks(grid);
const strip = (ns: Note[]) => ns.map(({ id: _id, ...n }) => n);
const avgVel = (ns: Note[]) => ns.reduce((a, n) => a + n.velocity, 0) / Math.max(1, ns.length);
const play = (p: Partial<PlayerSettings> & Pick<PlayerSettings, 'kind'>, section: Parameters<typeof playPart>[1] = 'mainA', bars = 4, kicks: number[][] = []) =>
  playPart(grid, section, bars, { ...newPlayer(p.kind, p.kind === 'drummer' ? 'rhythm1' : p.kind === 'bass' ? 'bass' : 'chord1'), ...p }, kicks);

function styleWithSection(): Style {
  const s = blankStyle('Players');
  s.sections = { mainA: { bars: 4, notes: {} }, mainD: { bars: 4, notes: {} }, fillA: { bars: 1, notes: {} } };
  return s;
}

describe('session players', () => {
  it('play the same part for the same settings, and another with another take', () => {
    for (const kind of PLAYER_KINDS) {
      const a = play({ kind, style: 'house' });
      const b = play({ kind, style: 'house' });
      expect(strip(a)).toEqual(strip(b));
      expect(a.length).toBeGreaterThan(0);
    }
    const t1 = play({ kind: 'drummer', style: 'trap', complexity: 0.9, take: 1 });
    const t2 = play({ kind: 'drummer', style: 'trap', complexity: 0.9, take: 2 });
    expect(strip(t1)).not.toEqual(strip(t2));
  });

  it('keep every note inside the section, in range, for every player, style and pattern', () => {
    for (const kind of PLAYER_KINDS)
      for (const style of PLAYER_STYLES)
        for (const [pattern] of PLAYER_PATTERNS[kind])
          for (const section of ['introA', 'mainB', 'fillC', 'break', 'endingA'] as const)
            for (const [complexity, loudness, fills] of [
              [0, 0, 0],
              [1, 1, 1],
            ]) {
              const bars = section.startsWith('fill') || section === 'break' ? 1 : 4;
              const ns = play({ kind, style, pattern, complexity, loudness, fills, followKick: true }, section, bars, [[0, 960], [0], [], [0, 480, 960, 1440]]);
              expect(ns.length, `${kind} ${style} ${pattern} ${section}`).toBeGreaterThan(0);
              for (const n of ns) {
                expect(n.start).toBeGreaterThanOrEqual(0);
                expect(n.start + n.length).toBeLessThanOrEqual(bars * BAR);
                expect(n.velocity).toBeGreaterThanOrEqual(1);
                expect(n.velocity).toBeLessThanOrEqual(127);
                expect(n.pitch).toBeGreaterThanOrEqual(24);
                // A guitar player's noises are on the Mega Voice's keys above the guitar (up to C8).
                expect(n.pitch).toBeLessThanOrEqual(kind === 'guitar' ? 108 : 100);
              }
            }
  });

  it('play more as they go from Simple to Complex, and harder from Soft to Loud', () => {
    for (const kind of PLAYER_KINDS)
      for (const style of PLAYER_STYLES) {
        const simple = play({ kind, style, complexity: 0, fills: 0 });
        const complex = play({ kind, style, complexity: 1, fills: 0 });
        expect(complex.length, `${kind} ${style}`).toBeGreaterThanOrEqual(simple.length);
        // A guitar's velocities are its ways of playing: louder is a harder open note.
        const open = (ns: Note[]) => (kind === 'guitar' ? ns.filter((n) => n.pitch < 84 && n.velocity <= 60) : ns);
        const soft = open(play({ kind, style, loudness: 0 }));
        const loud = open(play({ kind, style, loudness: 1 }));
        expect(avgVel(loud), `${kind} ${style}`).toBeGreaterThan(avgVel(soft) + 15);
      }
    // The drummer clearly so.
    expect(play({ kind: 'drummer', style: 'house', complexity: 1 }).length).toBeGreaterThan(
      2 * play({ kind: 'drummer', style: 'house', complexity: 0 }).length,
    );
  });

  it('play four on the floor for house and techno, the backbeat on 3 for half-time styles', () => {
    for (const style of ['house', 'techno'] as const) {
      const kicks = play({ kind: 'drummer', style, fills: 0 }).filter((n) => n.pitch === 36);
      for (let beat = 0; beat < 16; beat++) expect(kicks.some((k) => k.start === beat * PPQ)).toBe(true);
    }
    for (const style of ['future-bass', 'dubstep', 'trap'] as const) {
      const ns = play({ kind: 'drummer', style, fills: 0 });
      const back = ns.filter((n) => n.pitch === 38 || n.pitch === 39);
      expect(back.some((n) => n.start === 2 * PPQ)).toBe(true);
      expect(back.some((n) => n.start === PPQ)).toBe(false);
    }
    const pop = play({ kind: 'drummer', style: 'pop', fills: 0 }).filter((n) => n.pitch === 38);
    expect(pop.some((n) => n.start === PPQ) && pop.some((n) => n.start === 3 * PPQ)).toBe(true);
  });

  it('play a fill at the end of each phrase as asked, and none when fills are off', () => {
    const snares = (ns: Note[], bar: number) => ns.filter((n) => n.pitch === 38 && n.start >= bar * BAR && n.start < (bar + 1) * BAR).length;
    const none = play({ kind: 'drummer', style: 'house', fills: 0 });
    const lots = play({ kind: 'drummer', style: 'house', fills: 1 });
    expect(snares(none, 3)).toBe(0);
    expect(snares(lots, 3)).toBeGreaterThanOrEqual(8);
    // And a crash on the bar after a fill (an 8-bar section with fills every 4 bars).
    const eight = play({ kind: 'drummer', style: 'pop', fills: 0.6 }, 'mainB', 8);
    expect(eight.some((n) => n.pitch === 49 && n.start === 4 * BAR)).toBe(true);
    // A fill section is all fill at its end.
    const fill = play({ kind: 'drummer', style: 'pop', fills: 0.2 }, 'fillA', 1);
    expect(fill.some((n) => [50, 48, 47, 45, 43, 41].includes(n.pitch))).toBe(true);
    // The ending stops on one hit.
    const end = play({ kind: 'drummer', style: 'house' }, 'endingA', 2);
    expect(end.filter((n) => n.start >= BAR).map((n) => n.start)).toEqual([BAR, BAR]);
  });

  it('lock the bass to the kick drum', () => {
    const kicks = [
      [0, 3 * 120, 8 * 120 + 120 * 2],
      [0, 10 * 120],
      [0, 960],
      [0, 960],
    ];
    const ns = play({ kind: 'bass', style: 'trap', followKick: true, fills: 0, complexity: 0.3 }, 'mainA', 4, kicks);
    expect(ns.length).toBeGreaterThan(0);
    for (const n of ns) {
      const bar = Math.floor(n.start / BAR);
      expect(kicks[bar]).toContain(n.start - bar * BAR);
    }
    // Not locked: the style's own rhythm (house's offbeats).
    const off = play({ kind: 'bass', style: 'house', followKick: false, fills: 0, complexity: 0.2 });
    expect(off.every((n) => n.start % PPQ === PPQ / 2)).toBe(true);
    // One note at a time.
    for (let i = 1; i < ns.length; i++) expect(ns[i - 1]!.start + ns[i - 1]!.length).toBeLessThanOrEqual(ns[i]!.start);
  });

  it('write over the source chord: the bass on C, the keys on CMaj7 tones', () => {
    const bass = play({ kind: 'bass', style: 'pop', fills: 0 });
    expect(new Set(bass.map((n) => n.pitch % 12))).toEqual(new Set([0]));
    const keys = play({ kind: 'keys', style: 'pop', complexity: 0.5, fills: 0 });
    for (const n of keys) expect([0, 4, 7, 11]).toContain(n.pitch % 12);
    // 808 slides between notes when complex.
    expect(play({ kind: 'bass', style: 'trap', pattern: '808', complexity: 0.9, followKick: false }).some((n) => n.slide)).toBe(true);
  });

  it('give each part the players that suit it and each style its own way of playing', () => {
    expect(playersFor('rhythm1')).toEqual(['drummer']);
    expect(playersFor('bass')).toContain('bass');
    expect(playersFor('pad')).toEqual(['keys', 'synth']);
    expect(patternOf({ kind: 'bass', style: 'house', pattern: 'auto' })).toBe('offbeat');
    expect(patternOf({ kind: 'keys', style: 'future-bass', pattern: 'auto' })).toBe('chops');
    expect(patternOf({ kind: 'synth', style: 'techno', pattern: 'auto' })).toBe('acid');
    expect(patternOf({ kind: 'keys', style: 'house', pattern: 'held' })).toBe('held');
    expect(newPlayer('drummer', 'rhythm2').pattern).toBe('percussion');
    expect(newPlayer('bass', 'bass', 'trap').followKick).toBe(true);
  });
});

describe('players in a style', () => {
  it('write the part, keep the settings, tell a hand edit and commit to notes', () => {
    const s0 = styleWithSection();
    const drums = s0.tracks.find((t) => t.part === 'rhythm1')!;
    const s1 = setPlayer(s0, 'mainA', drums.id, newPlayer('drummer', 'rhythm1'));
    const sec = s1.sections.mainA!;
    expect(sec.notes[drums.id]!.length).toBeGreaterThan(0);
    expect(sec.players?.[drums.id]?.sig).toBe(notesSig(sec.notes[drums.id]!));
    expect(playerEdited(sec, drums.id)).toBe(false);
    const edited = { ...sec, notes: { ...sec.notes, [drums.id]: sec.notes[drums.id]!.slice(1) } };
    expect(playerEdited(edited, drums.id)).toBe(true);
    const s2 = commitPlayer(s1, 'mainA', drums.id);
    expect(s2.sections.mainA!.players).toBeUndefined();
    expect(s2.sections.mainA!.notes[drums.id]).toBe(sec.notes[drums.id]);
    // A missing section or track changes nothing.
    expect(setPlayer(s0, 'mainB', drums.id, newPlayer('drummer', 'rhythm1'))).toBe(s0);
    expect(setPlayer(s0, 'mainA', 'nope', newPlayer('drummer', 'rhythm1'))).toBe(s0);
  });

  it('play the bass to the new kick when the drummer changes', () => {
    const s0 = styleWithSection();
    const drums = s0.tracks.find((t) => t.part === 'rhythm1')!;
    const bass = s0.tracks.find((t) => t.part === 'bass')!;
    let s = setPlayer(s0, 'mainA', drums.id, { ...newPlayer('drummer', 'rhythm1', 'trap'), complexity: 0.2 });
    s = setPlayer(s, 'mainA', bass.id, { ...newPlayer('bass', 'bass', 'trap'), followKick: true, fills: 0 });
    const before = s.sections.mainA!.notes[bass.id]!.length;
    s = setPlayer(s, 'mainA', drums.id, { ...s.sections.mainA!.players![drums.id]!, complexity: 1 });
    const kicks = kickHits(s, s.sections.mainA!).flat().length;
    expect(s.sections.mainA!.notes[bass.id]!.length).toBeGreaterThan(before);
    expect(s.sections.mainA!.notes[bass.id]!.length).toBeLessThanOrEqual(kicks + 8);
  });

  it('set one player up for every section, busier from Main A to Main D', () => {
    const s0 = styleWithSection();
    const drums = s0.tracks.find((t) => t.part === 'rhythm1')!;
    const s = setPlayerEverywhere(s0, drums.id, newPlayer('drummer', 'rhythm1', 'house'));
    const a = s.sections.mainA!;
    const d = s.sections.mainD!;
    expect(d.players![drums.id]!.complexity).toBeGreaterThan(a.players![drums.id]!.complexity);
    expect(d.notes[drums.id]!.length).toBeGreaterThan(a.notes[drums.id]!.length);
    expect(s.sections.fillA!.players![drums.id]).toBeDefined();
  });

  it('keep the players in a project file, made safe', () => {
    const s0 = styleWithSection();
    const bass = s0.tracks.find((t) => t.part === 'bass')!;
    const s = setPlayer(s0, 'mainA', bass.id, newPlayer('bass', 'bass', 'house'));
    const read = repairStyle(JSON.parse(JSON.stringify(s)))!;
    expect(read.sections.mainA!.players![bass.id]).toEqual(s.sections.mainA!.players![bass.id]);
    expect(cleanPlayer({ kind: 'bass', style: 'polka', complexity: 9, loudness: -1, pattern: 'nope', take: 1e9 })).toEqual({
      kind: 'bass',
      style: 'house',
      complexity: 1,
      loudness: 0,
      fills: 0.4,
      pattern: 'auto',
      followKick: false,
      take: 9999,
    });
    expect(cleanPlayer({ kind: 'tuba' })).toBeNull();
  });
});
