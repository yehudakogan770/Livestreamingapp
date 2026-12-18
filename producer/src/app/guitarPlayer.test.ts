import { describe, expect, it } from 'vitest';
import type { Chord, Note, Style, Track } from '../model';
import { PPQ } from '../model';
import { GUITAR_PATTERNS, funkShape, powerShape, strumShape, writeGuitar, type GuitarOptions } from './guitarPlayer';
import { newPlayer, playPart, playersFor, patternOf } from './players';
import { humanizePart } from './humanize';
import {
  MEGA_NOISE_KEYS,
  MEGA_NOISE_LOW,
  MEGA_TOP,
  MEGA_ZONE_RANGE,
  MEGA_ZONES,
  isMegaVoice,
  keepMegaZone,
  megaNoise,
  megaVelocity,
  megaZone,
} from '../theory/megaVoice';
import { trackFit } from '../theory/transpose';
import { fitExact } from '../theory/follow';
import { grooveNote } from '../theory/groove';
import { GUITAR_NTT, NTR, buildCasm, guitarTable, parseCasm, rulesToFollow, trackCasmChannel } from '../formats/sty';
import { blankStyle } from './files';

const BAR = 4 * PPQ;
const opts = (o: Partial<GuitarOptions>): GuitarOptions => ({
  beatsPerBar: 4,
  bars: 4,
  pattern: 'strum',
  complexity: 0.5,
  loudness: 0.6,
  fills: 0.4,
  take: 1,
  ...o,
});
const guitar = (ns: Note[]) => ns.filter((n) => n.pitch <= MEGA_TOP);
const noises = (ns: Note[]) => ns.filter((n) => n.pitch >= MEGA_NOISE_LOW);
const zones = (ns: Note[]) => new Set(guitar(ns).map((n) => megaZone(n.velocity)));

describe('the Mega Voice map', () => {
  it('covers every velocity once, in Yamaha order, and finds the noise on each key above B5', () => {
    let next = 1;
    for (const z of MEGA_ZONES) {
      const [lo, hi] = MEGA_ZONE_RANGE[z];
      expect(lo).toBe(next);
      next = hi + 1;
      for (let v = lo; v <= hi; v++) expect(megaZone(v)).toBe(z);
      // Written velocities sit inside, away from the edges.
      expect(megaZone(megaVelocity(z, 0))).toBe(z);
      expect(megaZone(megaVelocity(z, 1))).toBe(z);
    }
    expect(next).toBe(128);
    expect(megaNoise(83)).toBeNull();
    expect(megaNoise(84)).toBe('strumDown');
    expect(megaNoise(90)).toBe('strumUp');
    expect(megaNoise(96)).toBe('fret');
    expect(megaNoise(102)).toBe('slideNoise');
    expect(megaNoise(108)).toBe('body');
    for (const [k, v] of Object.entries(MEGA_NOISE_KEYS)) expect(megaNoise(v.key)).toBe(k);
  });

  it('keeps a changed velocity in its way of playing', () => {
    expect(keepMegaZone(113, 95)).toBe(106);
    expect(keepMegaZone(113, 140)).toBe(120);
    expect(keepMegaZone(30, 33)).toBe(33);
    expect(isMegaVoice('mg-steel')).toBe(true);
    expect(isMegaVoice('s-guitar-steel')).toBe(false);
  });
});

describe('the guitar part writer', () => {
  it('writes every way of playing inside the bars, guitar notes up to B5 and only noises above', () => {
    for (const pattern of GUITAR_PATTERNS)
      for (const role of ['intro', 'main', 'fill', 'break', 'ending'] as const)
        for (const [complexity, loudness, fills] of [
          [0, 0, 0],
          [1, 1, 1],
        ]) {
          const bars = role === 'fill' || role === 'break' ? 1 : 4;
          const ns = writeGuitar(opts({ pattern, role, bars, complexity, loudness, fills }));
          expect(ns.length, `${pattern} ${role}`).toBeGreaterThan(0);
          for (const n of ns) {
            expect(n.start).toBeGreaterThanOrEqual(0);
            expect(n.start + n.length).toBeLessThanOrEqual(bars * BAR);
            expect(n.velocity).toBeGreaterThanOrEqual(1);
            expect(n.velocity).toBeLessThanOrEqual(127);
            expect(n.pitch).toBeGreaterThanOrEqual(40);
            if (n.pitch >= MEGA_NOISE_LOW) expect(megaNoise(n.pitch)).not.toBeNull();
          }
        }
  });

  it('strums down low to high and up high to low on the top strings, a few ticks apart', () => {
    const ns = guitar(writeGuitar(opts({ pattern: 'strum', complexity: 0.5, fills: 0 })));
    const shape = strumShape({ root: 0, type: 'maj7' });
    const first = ns.filter((n) => n.start < 60);
    expect(first.map((n) => n.pitch)).toEqual(shape);
    for (let i = 1; i < first.length; i++) expect(first[i]!.start).toBeGreaterThan(first[i - 1]!.start);
    // The up stroke on the "and" of 2 (moderate: D . D . U . . U . D . U): the top four strings, highest first.
    const at = PPQ + PPQ / 2;
    const up = ns.filter((n) => n.start >= at && n.start < at + 60);
    expect(up.map((n) => n.pitch)).toEqual(shape.slice(-4).reverse());
    // Down strokes on the beat are open notes; strokes ring until the next one.
    expect(megaZone(first[0]!.velocity).startsWith('open')).toBe(true);
  });

  it('chucks dead notes when busy, mutes power chords, scratches funk and hammers arpeggios', () => {
    expect(zones(writeGuitar(opts({ pattern: 'strum', complexity: 1, fills: 0 })))).toContain('dead');
    expect(zones(writeGuitar(opts({ pattern: 'strum', complexity: 0, fills: 0 })))).not.toContain('dead');
    const power = writeGuitar(opts({ pattern: 'power', complexity: 0.5, fills: 0 }));
    expect(zones(power)).toContain('mute');
    const pw = powerShape({ root: 0, type: 'maj7' });
    expect(pw[1]! - pw[0]!).toBe(7);
    expect(pw[2]! - pw[0]!).toBe(12);
    const funk = writeGuitar(opts({ pattern: 'funk', complexity: 1, fills: 0 }));
    const dead = guitar(funk).filter((n) => megaZone(n.velocity) === 'dead').length;
    expect(dead).toBeGreaterThan(guitar(funk).length / 2);
    for (const n of guitar(funk)) expect(funkShape({ root: 0, type: 'maj7' })).toContain(n.pitch);
    expect(zones(writeGuitar(opts({ pattern: 'arpeggio', complexity: 0.6, take: 3 })))).toContain('hammer');
  });

  it('slides and puts fret noise into the next phrase, and ends with harmonics', () => {
    const filled = writeGuitar(opts({ pattern: 'strum', complexity: 0.6, fills: 0.6 }));
    const fret = noises(filled).filter((n) => megaNoise(n.pitch) === 'fret');
    expect(fret.some((n) => n.start > 3 * BAR && n.start < 4 * BAR)).toBe(true);
    expect(zones(writeGuitar(opts({ pattern: 'arpeggio', fills: 0.6 })))).toContain('slide');
    const ending = writeGuitar(opts({ pattern: 'strum', role: 'ending', bars: 2 }));
    expect(zones(ending)).toContain('harmonics');
    expect(zones(ending)).toContain('openHard');
  });

  it('follows the chords it is given, one a bar, and plays the same take the same way', () => {
    const chords: Chord[] = [
      { root: 9, type: 'min' },
      { root: 5, type: 'maj' },
      { root: 0, type: 'maj' },
      { root: 7, type: 'maj' },
    ];
    const ns = guitar(writeGuitar(opts({ pattern: 'strum', complexity: 0, chords, fills: 0 })));
    chords.forEach((c, b) => {
      const pcs = new Set(ns.filter((n) => n.start >= b * BAR && n.start < (b + 1) * BAR).map((n) => n.pitch % 12));
      const want = new Set(strumShape(c).map((p) => p % 12));
      expect(pcs).toEqual(want);
    });
    // Fret noise as the hand moves between different chords.
    expect(noises(writeGuitar(opts({ pattern: 'power', complexity: 0.5, chords, fills: 0 }))).some((n) => megaNoise(n.pitch) === 'fret')).toBe(true);
    const strip = (x: Note[]) => x.map(({ id: _id, ...n }) => n);
    expect(strip(writeGuitar(opts({ take: 4 })))).toEqual(strip(writeGuitar(opts({ take: 4 }))));
    expect(strip(writeGuitar(opts({ take: 4, complexity: 1 })))).not.toEqual(strip(writeGuitar(opts({ take: 5, complexity: 1 }))));
  });

  it('is a session player for chord and phrase parts, with a way of playing for each style', () => {
    expect(playersFor('chord1')).toContain('guitar');
    expect(playersFor('phrase2')).toContain('guitar');
    expect(playersFor('bass')).not.toContain('guitar');
    expect(playersFor('rhythm1')).not.toContain('guitar');
    expect(patternOf({ kind: 'guitar', style: 'house', pattern: 'auto' })).toBe('funk');
    expect(patternOf({ kind: 'guitar', style: 'ballad', pattern: 'auto' })).toBe('arpeggio');
    const ns = playPart({ beatsPerBar: 4, beatUnit: 4 }, 'mainA', 4, { ...newPlayer('guitar', 'chord2', 'pop'), pattern: 'strum' });
    expect(ns.length).toBeGreaterThan(8);
    expect(zones(ns).size).toBeGreaterThan(0);
  });
});

describe('a Mega guitar part on the keyboard and in Lumora', () => {
  const track = (voice: string, extra: Partial<Track> = {}): Track =>
    ({ id: 't', part: 'chord2', name: 'Guitar', voice, follow: 'chord', volume: 0.8, pan: 0, reverb: 0.2, mute: false, solo: false, ...extra }) as Track;

  it('leaves the noise keys where they are and keeps the notes under them when fitting a chord', () => {
    const fit = trackFit(track('mg-steel'));
    const am: Chord = { root: 9, type: 'min' };
    expect(fitExact(96, undefined, am, 'chord', fit)).toBe(96);
    expect(fitExact(84, undefined, { root: 5, type: 'maj7' }, 'chord', fit)).toBe(84);
    for (const p of [76, 79, 81, 83]) expect(fitExact(p, undefined, { root: 11, type: 'maj' }, 'chord', fit)!).toBeLessThanOrEqual(MEGA_TOP);
    // Other sounds are fitted as before.
    expect(fitExact(96, undefined, am, 'chord', trackFit(track('s-guitar-steel')))).not.toBe(96);
  });

  it('saves the Guitar rule in the style file: Stroke for strums, Arpeggio for picking', () => {
    const style: Style = { ...blankStyle(), tracks: [track('mg-steel')] };
    const c = trackCasmChannel(style.tracks[0]!, style.source);
    expect(c.ntr).toBe(NTR.guitar);
    expect(c.ntt).toBe(GUITAR_NTT.stroke);
    expect(c.highLimit).toBe(127);
    expect(rulesToFollow(NTR.guitar, GUITAR_NTT.arpeggio)).toBe('chord');
    expect(rulesToFollow(NTR.guitar, GUITAR_NTT.allPurpose)).toBe('chord');
    const picked = { ...newPlayer('guitar', 'chord2'), pattern: 'arpeggio' };
    const withArp: Style = {
      ...style,
      sections: { mainA: { bars: 1, notes: {}, players: { t: picked } }, mainB: { bars: 1, notes: {}, players: { t: picked } } },
    };
    expect(guitarTable(withArp, 't')).toBe(GUITAR_NTT.arpeggio);
    const seg = parseCasm(buildCasm(withArp, ['Main A']))[0]!;
    expect(seg.channels[0]!.ntr).toBe(NTR.guitar);
    expect(seg.channels[0]!.ntt).toBe(GUITAR_NTT.arpeggio);
    // Another guitar sound keeps the chord rule.
    expect(trackCasmChannel(track('s-guitar-steel'), style.source).ntr).not.toBe(NTR.guitar);
  });

  it('humanize and a groove shade velocities without changing the way of playing', () => {
    const ns = writeGuitar(opts({ pattern: 'funk', complexity: 1 }));
    const out = humanizePart(
      ns,
      { timing: 50, velocity: 100, accents: 'both', accentAmount: 100 },
      { drums: false, barT: BAR, beatT: PPQ, len: 4 * BAR, seed: 'x', mega: true },
    );
    out.forEach((n, i) => expect(megaZone(n.velocity)).toBe(megaZone(ns[i]!.velocity)));
    const g = { swing: 66, grid: 16 as const, feel: 'dembow' as const };
    for (const n of ns) expect(megaZone(grooveNote(n, g, BAR, 'mg-clean').velocity)).toBe(megaZone(n.velocity));
  });
});
