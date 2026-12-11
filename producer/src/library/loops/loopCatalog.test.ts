import { describe, expect, it } from 'vitest';
import { PARTS } from '../../model';
import { soundDef } from '../../audio/bank';
import { GENRES, LOOP_TYPES, allLoops, keyName, loopTicks } from './loopCatalog';

describe('the loop library', () => {
  const loops = allLoops();

  it('has at least 300 loops of every type and kind of music', () => {
    expect(loops.length).toBeGreaterThanOrEqual(300);
    for (const t of LOOP_TYPES) expect(loops.filter((l) => l.type === t).length, t).toBeGreaterThanOrEqual(12);
    for (const g of GENRES) expect(loops.filter((l) => l.genre === g).length, g).toBeGreaterThanOrEqual(20);
  });

  it('gives every loop its own id and name', () => {
    expect(new Set(loops.map((l) => l.id)).size).toBe(loops.length);
    expect(new Set(loops.map((l) => l.name)).size).toBe(loops.length);
  });

  it('has no two loops with the same notes', () => {
    const sig = (l: (typeof loops)[number]) => l.notes.map((n) => `${n.pitch}:${n.start}:${n.length}:${n.velocity}`).join(',');
    const seen = new Map<string, string>();
    for (const l of loops) {
      const s = sig(l);
      expect(seen.get(s), `${l.id} repeats ${seen.get(s)}`).toBeUndefined();
      seen.set(s, l.id);
    }
  });

  it('tags every loop with valid values', () => {
    for (const l of loops) {
      expect(LOOP_TYPES).toContain(l.type);
      expect(GENRES).toContain(l.genre);
      expect(PARTS).toContain(l.part);
      expect(l.bpm).toBeGreaterThanOrEqual(60);
      expect(l.bpm).toBeLessThanOrEqual(200);
      expect(l.key.root).toBeGreaterThanOrEqual(0);
      expect(l.key.root).toBeLessThan(12);
      expect(keyName(l.key)).toMatch(/^[A-G][#b]? (major|minor)$/);
      expect([1, 2, 4, 8]).toContain(l.bars);
      expect(l.tags.length).toBeGreaterThan(0);
      // Drums on the rhythm parts, never transposed; everything else follows the chords.
      expect(l.follow === 'fixed').toBe(l.part === 'rhythm1' || l.part === 'rhythm2');
    }
  });

  it('plays every loop on a sound the bank has (a kit for drums)', () => {
    for (const l of loops) {
      const d = soundDef(l.sound);
      expect(d?.id, `${l.id}: ${l.sound}`).toBe(l.sound);
      expect(d!.drums, l.id).toBe(l.follow === 'fixed');
    }
  });

  it('keeps every note inside its loop, in range, with a real length and velocity', () => {
    for (const l of loops) {
      expect(l.notes.length, l.id).toBeGreaterThan(0);
      const len = loopTicks(l);
      for (const n of l.notes) {
        expect(n.start, l.id).toBeGreaterThanOrEqual(0);
        expect(n.start + n.length, l.id).toBeLessThanOrEqual(len);
        expect(n.length, l.id).toBeGreaterThan(0);
        expect(n.velocity, l.id).toBeGreaterThanOrEqual(1);
        expect(n.velocity, l.id).toBeLessThanOrEqual(127);
        expect(n.pitch, l.id).toBeGreaterThanOrEqual(24);
        expect(n.pitch, l.id).toBeLessThanOrEqual(96);
      }
      // Something on the first beat or soon after (no loop starts with a bar of silence).
      expect(Math.min(...l.notes.map((n) => n.start)), l.id).toBeLessThan(len / 2);
    }
  });
});
