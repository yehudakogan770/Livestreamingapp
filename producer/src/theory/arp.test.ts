import { describe, expect, it } from 'vitest';
import type { Note } from '../model';
import { ArpStepper, DEFAULT_ARP, arpPattern, arpeggiate, rateTicks, repairArp, stepTime, type ArpSettings, type HeldKey } from './arp';

const keys = (...ps: number[]): HeldKey[] => ps.map((pitch, order) => ({ pitch, velocity: 100, order }));
const pitches = (steps: HeldKey[][]) => steps.map((s) => s.map((k) => k.pitch));
const note = (pitch: number, start: number, length: number, velocity = 100): Note => ({ id: `n${pitch}-${start}`, pitch, start, length, velocity });
const arp = (patch: Partial<ArpSettings>): ArpSettings => ({ ...DEFAULT_ARP, ...patch });

describe('arpeggiator', () => {
  it('measures every rate', () => {
    expect(rateTicks('1/4')).toBe(480);
    expect(rateTicks('1/8')).toBe(240);
    expect(rateTicks('1/16')).toBe(120);
    expect(rateTicks('1/32')).toBe(60);
    expect(rateTicks('1/8T')).toBe(160);
    expect(rateTicks('1/16T')).toBe(80);
    expect(rateTicks('1/8D')).toBe(360);
    expect(rateTicks('1/4D')).toBe(720);
  });

  it('plays up, down and up-and-down over octaves', () => {
    const held = keys(64, 60, 67);
    expect(pitches(arpPattern(held, 'up', 1))).toEqual([[60], [64], [67]]);
    expect(pitches(arpPattern(held, 'up', 2))).toEqual([[60], [64], [67], [72], [76], [79]]);
    expect(pitches(arpPattern(held, 'down', 1))).toEqual([[67], [64], [60]]);
    expect(pitches(arpPattern(held, 'upDown', 1))).toEqual([[60], [64], [67], [64]]);
    expect(pitches(arpPattern(keys(60, 64), 'upDown', 1))).toEqual([[60], [64]]);
    expect(pitches(arpPattern(keys(60), 'upDown', 1))).toEqual([[60]]);
  });

  it('plays keys in the order they were pressed', () => {
    expect(pitches(arpPattern(keys(67, 60, 64), 'asPlayed', 2))).toEqual([[67], [60], [64], [79], [72], [76]]);
  });

  it('plays the whole chord a step in Chord mode, an octave higher each step', () => {
    expect(pitches(arpPattern(keys(60, 64, 67), 'chord', 2))).toEqual([
      [60, 64, 67],
      [72, 76, 79],
    ]);
  });

  it('never goes above the top key', () => {
    expect(pitches(arpPattern(keys(120), 'up', 4))).toEqual([[120]]);
  });

  it('random never repeats a note when it has another, and is repeatable from its seed', () => {
    const a = new ArpStepper(7);
    const b = new ArpStepper(7);
    const held = keys(60, 64, 67);
    const seqA = Array.from({ length: 40 }, () => a.next(held, 'random', 1)[0]!.pitch);
    const seqB = Array.from({ length: 40 }, () => b.next(held, 'random', 1)[0]!.pitch);
    expect(seqA).toEqual(seqB);
    for (let i = 1; i < seqA.length; i++) expect(seqA[i]).not.toBe(seqA[i - 1]);
    expect(new Set(seqA)).toEqual(new Set([60, 64, 67]));
  });

  it('swings every second step', () => {
    expect(stepTime(0, 120, 50)).toBe(0);
    expect(stepTime(1, 120, 50)).toBe(120);
    expect(stepTime(1, 120, 75)).toBe(180);
    expect(stepTime(2, 120, 75)).toBe(240);
    expect(stepTime(3, 120, 60)).toBe(240 + 144);
  });

  it('arpeggiates a held chord into real notes over its length', () => {
    const chord = [note(60, 0, 480), note(64, 0, 480), note(67, 0, 480)];
    const out = arpeggiate(chord, arp({ rate: '1/16', gate: 0.5 }));
    expect(out.map((n) => [n.pitch, n.start, n.length])).toEqual([
      [60, 0, 60],
      [64, 120, 60],
      [67, 240, 60],
      [60, 360, 60],
    ]);
    expect(new Set(out.map((n) => n.id)).size).toBe(4);
  });

  it('follows the chords as they change, and keeps each key’s velocity', () => {
    const notes = [note(60, 0, 240, 90), note(64, 0, 240, 90), note(65, 240, 240, 70), note(69, 240, 240, 70)];
    const out = arpeggiate(notes, arp({ rate: '1/8', gate: 1 }));
    expect(out.map((n) => [n.pitch, n.start, n.velocity])).toEqual([
      [60, 0, 90],
      [69, 240, 70],
    ]);
    const sixteenths = arpeggiate(notes, arp({ rate: '1/16', mode: 'up' }));
    expect(sixteenths.map((n) => n.pitch)).toEqual([60, 64, 65, 69]);
  });

  it('starts at the first note, skips gaps, and stops at the end given', () => {
    const notes = [note(60, 120, 120), note(62, 480, 240)];
    const out = arpeggiate(notes, arp({ rate: '1/16' }));
    expect(out.map((n) => n.start)).toEqual([120, 480, 600]);
    expect(arpeggiate(notes, arp({ rate: '1/16' }), { end: 500 }).map((n) => n.start)).toEqual([120, 480]);
    expect(arpeggiate([], arp({}))).toEqual([]);
  });

  it('writes swung, triplet and multi-octave steps', () => {
    const chord = [note(48, 0, 960), note(55, 0, 960)];
    const out = arpeggiate(chord, arp({ rate: '1/8T', octaves: 2, swing: 50 }));
    expect(out.map((n) => n.start)).toEqual([0, 160, 320, 480, 640, 800]);
    expect(out.map((n) => n.pitch)).toEqual([48, 55, 60, 67, 48, 55]);
    const swung = arpeggiate(chord, arp({ rate: '1/8', swing: 66 }));
    expect(swung.map((n) => n.start)).toEqual([0, 317, 480, 797]);
    expect(swung.every((n) => n.start + n.length <= 960)).toBe(true);
  });

  it('repairs stored settings', () => {
    expect(repairArp(undefined)).toBeUndefined();
    expect(repairArp({ on: true, mode: 'down', rate: '1/8T', octaves: 9, gate: 3, swing: 10, latch: true })).toEqual({
      on: true,
      mode: 'down',
      rate: '1/8T',
      octaves: 4,
      gate: 1,
      swing: 50,
      latch: true,
    });
    expect(repairArp({ mode: 'sideways' })!.mode).toBe('up');
  });
});
