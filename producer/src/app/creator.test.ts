import { describe, expect, it } from 'vitest';
import type { Note } from '../model';
import { assemble, changeVelocity, clearBars, copyBars, groove, keysUsed, quantizeNotes, removeKey } from './creator';

const BAR = 1920;
const n = (start: number, pitch = 36, length = 120, velocity = 100): Note => ({ id: `n${start}-${pitch}`, start, pitch, length, velocity });

describe('Style Creator edits', () => {
  it('quantizes only the bars asked for', () => {
    const notes = [n(10), n(BAR + 10)];
    const out = quantizeNotes(notes, 120, 100, BAR, { from: 2, to: 2 });
    expect(out.map((x) => x.start)).toEqual([10, BAR]);
    expect(quantizeNotes(notes, 120, 100).map((x) => x.start)).toEqual([0, BAR]);
  });

  it('changes velocity within 1–127', () => {
    expect(changeVelocity([n(0, 36, 120, 100)], 50)[0]!.velocity).toBe(127);
    expect(changeVelocity([n(0, 36, 120, 100)], -50)[0]!.velocity).toBe(50);
    expect(changeVelocity([n(0, 36, 120, 2)], -100)[0]!.velocity).toBe(1);
  });

  it('copies bars over what was there, never past the end', () => {
    const notes = [n(0), n(480), n(BAR + 240, 38)];
    const out = copyBars(notes, { from: 1, to: 1 }, 2, BAR, 2);
    expect(out.filter((x) => x.start >= BAR).map((x) => x.start)).toEqual([BAR, BAR + 480]);
    expect(out.some((x) => x.pitch === 38)).toBe(false);
    // Copying past the last bar keeps the notes as they are.
    expect(copyBars(notes, { from: 1, to: 1 }, 3, BAR, 2)).toEqual(notes);
    // New ids for the copies.
    expect(new Set(out.map((x) => x.id)).size).toBe(out.length);
  });

  it('clears bars and removes a drum', () => {
    const notes = [n(0), n(BAR), n(BAR + 10, 42)];
    expect(clearBars(notes, { from: 2, to: 2 }, BAR).map((x) => x.start)).toEqual([0]);
    expect(removeKey(notes, 42)).toHaveLength(2);
    expect(keysUsed(notes)).toEqual([36, 42]);
  });

  it('swings every second step and keeps the rest on the grid', () => {
    const notes = [0, 240, 480, 720].map((s) => n(s));
    const out = groove(notes, 240, 50, 0);
    expect(out[0]!.start).toBe(0);
    expect(out[2]!.start).toBe(480);
    expect(out[1]!.start).toBeGreaterThan(240);
    expect(out[3]!.start).toBeGreaterThan(720);
  });

  it('assembles a shorter part by repeating it and a longer one by cutting it', () => {
    const src = [n(0), n(BAR - 60, 36, 240)];
    const twice = assemble(src, BAR, BAR * 2);
    expect(twice.map((x) => x.start)).toEqual([0, BAR - 60, BAR, 2 * BAR - 60]);
    expect(twice.at(-1)!.length).toBe(60);
    const cut = assemble([n(0), n(BAR + 10)], BAR * 2, BAR);
    expect(cut).toHaveLength(1);
  });
});
