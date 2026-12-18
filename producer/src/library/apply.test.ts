import { describe, expect, it } from 'vitest';
import type { Style } from '../model';
import { PPQ } from '../model';
import { blankStyle } from '../app/files';
import { addFx, addLoop, fxTicks, fxTrackKey, loopTrack, styleFxIds, trackIsEmpty } from './apply';
import { allLoops, loopTicks, type Loop } from './loops/loopCatalog';
import { fxKeySound } from './fx/fxSounds';
import { previewEvents, progression } from './preview';

const BAR = PPQ * 4;

function style(bars = 4): Style {
  const s = blankStyle('Lib');
  s.tempo = 128;
  s.sections = { mainA: { bars, notes: {} } };
  return s;
}
const of = (type: Loop['type'], bars?: number) => allLoops().find((l) => l.type === type && (bars === undefined || l.bars === bars))!;

describe('adding a loop', () => {
  it('finds the right part for each kind of loop', () => {
    const s = style();
    for (const l of allLoops().slice(0, 40)) expect(loopTrack(s, l)!.part).toBe(l.part);
  });

  it('repeats the loop to fill the section, replacing or playing with the notes already there', () => {
    const s = style(8);
    const loop = of('bass', 2);
    const t = loopTrack(s, loop)!;
    const out = addLoop(s, loop, { section: 'mainA', track: t.id, mode: 'replace', useSound: false, lengthen: false });
    const notes = out.sections.mainA!.notes[t.id]!;
    expect(notes).toHaveLength(loop.notes.length * (8 / loop.bars));
    expect(notes.every((n) => n.start + n.length <= 8 * BAR)).toBe(true);
    expect(new Set(notes.map((n) => n.id)).size).toBe(notes.length);
    expect(trackIsEmpty(s, t.id)).toBe(true);
    expect(trackIsEmpty(out, t.id)).toBe(false);
    const merged = addLoop(out, loop, { section: 'mainA', track: t.id, mode: 'merge', useSound: false, lengthen: false });
    expect(merged.sections.mainA!.notes[t.id]).toHaveLength(notes.length * 2);
    const replaced = addLoop(out, loop, { section: 'mainA', track: t.id, mode: 'replace', useSound: false, lengthen: false });
    expect(replaced.sections.mainA!.notes[t.id]).toHaveLength(notes.length);
  });

  it('cuts a loop longer than the section, or lengthens the section, and sets the loop’s sound when asked', () => {
    const loop = allLoops().reduce((a, b) => (b.bars > a.bars ? b : a));
    const short = loop.bars / 2;
    const s = style(short);
    const t = loopTrack(s, loop)!;
    const cut = addLoop(s, loop, { section: 'mainA', track: t.id, mode: 'replace', useSound: false, lengthen: false });
    expect(cut.sections.mainA!.bars).toBe(short);
    expect(cut.sections.mainA!.notes[t.id]!.every((n) => n.start + n.length <= short * BAR)).toBe(true);
    expect(cut.tracks).toBe(s.tracks);
    const long = addLoop(s, loop, { section: 'mainA', track: t.id, mode: 'replace', useSound: true, lengthen: true });
    expect(long.sections.mainA!.bars).toBe(loop.bars);
    expect(long.sections.mainA!.notes[t.id]).toHaveLength(loop.notes.length);
    expect(long.tracks.find((x) => x.id === t.id)!.voice).toBe(loop.sound);
  });

  it('moves chord-following notes for a style written over another chord, and leaves drums alone', () => {
    const chords = of('chords');
    const s = { ...style(), source: { root: 9, type: 'min7' as const } };
    const t = loopTrack(s, chords)!;
    const out = addLoop(s, chords, { section: 'mainA', track: t.id, mode: 'replace', useSound: false, lengthen: true });
    const pcs = new Set(out.sections.mainA!.notes[t.id]!.map((n) => n.pitch % 12));
    for (const pc of pcs) expect([9, 0, 4, 7, 2, 5, 11]).toContain(pc);
    const drums = of('drums');
    const d = loopTrack(s, drums)!;
    const dOut = addLoop(s, drums, { section: 'mainA', track: d.id, mode: 'replace', useSound: false, lengthen: true });
    expect(dOut.sections.mainA!.notes[d.id]!.slice(0, drums.notes.length).map((n) => n.pitch)).toEqual(drums.notes.map((n) => n.pitch));
  });
});

describe('adding an FX', () => {
  const drum = (s: Style) => s.tracks.find((t) => t.part === 'rhythm1')!;

  it('puts a riser on a free key from C7 so it ends on the section’s end', () => {
    const s = style(8);
    const r = addFx(s, 'fx-riser-white-4', { section: 'mainA', track: drum(s).id, at: 'end' });
    expect(r.ok).toBe(true);
    expect(r.clipped).toBe(false);
    expect(r.key).toBe(96);
    const n = r.style.sections.mainA!.notes[drum(s).id]![0]!;
    expect(n.start).toBe(4 * BAR);
    expect(n.start + n.length).toBe(8 * BAR);
    expect(r.style.tracks.find((t) => t.id === drum(s).id)!.keySounds![96]).toEqual(fxKeySound('fx-riser-white-4'));
    expect(styleFxIds(r.style)).toEqual(['fx-riser-white-4']);
  });

  it('reuses the key of an FX already there, takes the next key for another, and places at the start or a bar', () => {
    const s = style(4);
    const id = drum(s).id;
    const a = addFx(s, 'fx-impact-bigroom', { section: 'mainA', track: id, at: 'start' }).style;
    const b = addFx(a, 'fx-impact-bigroom', { section: 'mainA', track: id, at: 2 });
    expect(b.key).toBe(96);
    expect(b.style.sections.mainA!.notes[id]!.map((n) => n.start)).toEqual([0, 2 * BAR]);
    const c = addFx(b.style, 'fx-impact-punch', { section: 'mainA', track: id, at: 'start' });
    expect(c.key).toBe(97);
    expect(fxTrackKey(c.style, c.style.tracks.find((t) => t.id === id)!, 'fx-impact-punch')).toBe(97);
    expect(styleFxIds(c.style).sort()).toEqual(['fx-impact-bigroom', 'fx-impact-punch']);
  });

  it('says when a riser is longer than the section, and refuses a part that follows the chords', () => {
    const s = style(2);
    const r = addFx(s, 'fx-riser-white-8', { section: 'mainA', track: drum(s).id, at: 'end' });
    expect(r.ok && r.clipped).toBe(true);
    expect(r.style.sections.mainA!.notes[drum(s).id]![0]!.start).toBe(0);
    const bass = s.tracks.find((t) => t.part === 'bass')!;
    expect(addFx(s, 'fx-riser-white-4', { section: 'mainA', track: bass.id, at: 'end' }).ok).toBe(false);
    expect(addFx(s, 'no-such-fx', { section: 'mainA', track: drum(s).id, at: 'end' }).ok).toBe(false);
    expect(fxTicks(s, 'fx-riser-white-2')).toBe(2 * BAR);
  });
});

describe('previewing a loop', () => {
  it('plays four chords of the key', () => {
    expect(progression({ root: 9, minor: true }).map((c) => [c.root, c.type])).toEqual([
      [9, 'min'],
      [5, 'maj'],
      [0, 'maj'],
      [7, 'maj'],
    ]);
    expect(progression({ root: 0, minor: false }).map((c) => c.root)).toEqual([0, 7, 9, 5]);
  });

  it('schedules the loop at the song’s tempo, repeating, in the chosen bars', () => {
    const drums = of('drums', 1) ?? of('drums');
    const ev = previewEvents(drums, { tempo: 120, key: { root: 0, minor: false } }, 0, 4);
    const per = drums.notes.length * (4 / drums.bars);
    expect(ev).toHaveLength(per);
    expect(ev[0]!.time).toBeCloseTo((drums.notes[0]!.start / PPQ) * 0.5, 6);
    expect(ev.every((e) => e.time >= 0 && e.time < 8)).toBe(true);
    for (let i = 1; i < ev.length; i++) expect(ev[i]!.time).toBeGreaterThanOrEqual(ev[i - 1]!.time);
    // A later window starts where the first ends; drum keys stay the same.
    const next = previewEvents(drums, { tempo: 120, key: { root: 0, minor: false } }, 4, 8);
    expect(next[0]!.time).toBeGreaterThanOrEqual(8);
    expect(new Set(next.map((e) => e.pitch))).toEqual(new Set(drums.notes.map((n) => n.pitch)));
    // Twice the tempo: half the time.
    const fast = previewEvents(drums, { tempo: 240, key: { root: 0, minor: false } }, 0, 4);
    expect(fast.at(-1)!.time).toBeCloseTo(ev.at(-1)!.time / 2, 6);
    expect(loopTicks(drums)).toBe(drums.bars * BAR);
  });

  it('moves a bass line onto each bar’s chord', () => {
    const bass = of('bass');
    const ev = previewEvents(bass, { tempo: 128, key: { root: 9, minor: true } }, 0, 4);
    const bar = (60 / 128) * 4;
    const firstOfBar = (b: number) => ev.find((e) => e.time >= b * bar - 1e-9);
    // Bar 1 is A minor, bar 2 F major: the lines differ.
    expect(firstOfBar(0)!.pitch).not.toBe(firstOfBar(1)!.pitch);
    expect(ev.every((e) => e.voice === bass.sound)).toBe(true);
  });
});
