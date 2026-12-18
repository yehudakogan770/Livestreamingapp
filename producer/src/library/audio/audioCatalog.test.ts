import { describe, expect, it } from 'vitest';
import { PPQ } from '../../model';
import { soundDef } from '../../audio/bank';
import { GENRES } from '../loops/loopCatalog';
import { fxDef } from '../fx/fxSounds';
import { AUDIO_LOOP_TYPES, AUDIO_SHOT_TYPES, allAudioItems, audioItem, itemChord, itemNotes, itemSounds, itemTicks } from './audioCatalog';

const BAR = PPQ * 4;

describe('the audio library', () => {
  const items = allAudioItems();

  it('has loops and one-shots of every type, for every kind of music, each with a unique id and name', () => {
    expect(items.length).toBeGreaterThanOrEqual(180);
    for (const t of AUDIO_LOOP_TYPES) expect(items.filter((x) => x.kind === 'loop' && x.type === t).length, t).toBeGreaterThanOrEqual(6);
    for (const t of AUDIO_SHOT_TYPES) expect(items.filter((x) => x.kind === 'shot' && x.type === t).length, t).toBeGreaterThanOrEqual(6);
    for (const g of GENRES) expect(items.filter((x) => x.genre === g && x.type === 'drums').length, g).toBe(3);
    expect(new Set(items.map((x) => x.id)).size).toBe(items.length);
    expect(new Set(items.map((x) => x.name)).size).toBe(items.length);
    for (const x of items) {
      expect(x.id).toMatch(/^aud-[a-z0-9-]+$/);
      expect(audioItem(x.id)).toBe(x);
      expect(x.tags.length).toBeGreaterThan(0);
      expect(x.processing.length).toBeGreaterThan(0);
    }
  });

  it('gives every loop its tempo, length and (when tonal) its key; drums and noise have none', () => {
    for (const x of items) {
      expect(x.bpm, x.id).toBeGreaterThanOrEqual(100);
      expect(x.bpm, x.id).toBeLessThanOrEqual(180);
      if (x.kind === 'shot') {
        expect(x.bars).toBe(0);
        continue;
      }
      expect(x.bars, x.id).toBeGreaterThanOrEqual(1);
      const tonal = ['bass', 'chords', 'arp', 'lead', 'vocal'].includes(x.type);
      expect(!!x.key, x.id).toBe(tonal);
      expect(x.stretch, x.id).toBe(x.type === 'drums' || x.type === 'top' ? 'beats' : x.type === 'riser' ? 'complex' : 'tones');
      expect(x.loudness).toBeLessThan(-8);
    }
    expect(items.filter((x) => x.type === '808').every((x) => x.note !== undefined)).toBe(true);
  });

  it('is made only from sounds of the bank and FX of the FX library', () => {
    for (const x of items) {
      if (x.recipe.kind === 'fx') {
        const d = fxDef(x.recipe.fx);
        expect(d, x.id).toBeTruthy();
        if (x.kind === 'loop') expect(d!.beats! / 4, x.id).toBe(x.bars);
        continue;
      }
      for (const s of itemSounds(x)) expect(soundDef(s), `${x.id}: ${s}`).toBeTruthy();
      expect(
        x.recipe.layers.some((l) => !l.ghost),
        x.id,
      ).toBe(true);
    }
  });

  it('plays each layer round to fill the loop, every note inside it and tonal notes in the bar’s chord', () => {
    for (const x of items) {
      if (x.recipe.kind !== 'notes') continue;
      const one = itemNotes(x);
      const two = itemNotes(x, 2);
      expect(one.length, x.id).toBeGreaterThan(0);
      const end = itemTicks(x);
      for (const n of one) {
        expect(n.start).toBeGreaterThanOrEqual(0);
        expect(n.start + n.length).toBeLessThanOrEqual(end);
        expect(n.pitch).toBeGreaterThanOrEqual(0);
        expect(n.pitch).toBeLessThanOrEqual(127);
      }
      if (x.kind === 'loop') {
        expect(two.length, x.id).toBe(one.length * 2);
        // The second pass is the first, a loop later (the same chords: four bars each).
        const second = two.filter((n) => n.start >= end).map((n) => `${n.track} ${n.pitch} ${n.start - end}`);
        expect(second.sort()).toEqual(one.map((n) => `${n.track} ${n.pitch} ${n.start}`).sort());
      } else expect(two.length).toBe(one.length);
    }
  });

  it('puts a tonal loop’s notes in its own key: a minor key’s bass plays its tonic on bar 1', () => {
    const bass = items.find((x) => x.type === 'bass' && x.key?.minor)!;
    expect(itemChord(bass, 0)).toEqual({ root: bass.key!.root, type: 'min' });
    expect(itemChord(bass, 4)).toEqual(itemChord(bass, 0));
    const first = itemNotes(bass).filter((n) => n.track === 'lib0' && n.start < BAR);
    expect(first.length).toBeGreaterThan(0);
    expect(first.some((n) => n.pitch % 12 === bass.key!.root)).toBe(true);
    expect(itemChord(items.find((x) => x.type === 'drums')!, 0)).toBeNull();
  });

  it('keys the sidechain with a kick no one hears', () => {
    const ducked = items.filter((x) => x.recipe.kind === 'notes' && x.recipe.layers.some((l) => l.fx?.duck?.on));
    expect(ducked.length).toBeGreaterThan(30);
    for (const x of ducked) {
      if (x.recipe.kind !== 'notes') continue;
      const ghost = x.recipe.layers.find((l) => l.ghost);
      expect(ghost, x.id).toBeTruthy();
      expect(ghost!.follow).toBe('fixed');
      expect(ghost!.notes.some((n) => n.pitch === 36 || n.pitch === 35)).toBe(true);
    }
  });
});
