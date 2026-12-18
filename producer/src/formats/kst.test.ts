import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PPQ } from '../model';
import { META, encodeText, writeMidi, type MidiEvent } from './midi';
import { isKst, readKst } from './kst';
import { readSty, styleToSty } from './sty';

/**
 * A small Ketron style built the way the real ones are (one format 0
 * track, "Audya Style 1.0", a marker per take, parts on Ketron's channels,
 * a KSHP chunk after the track). Every take lasts `bars` bars.
 */
function synthKst(takes: { name: string; bars: number; notes?: [channel: number, pitch: number, at: number, len: number][] }[]): Uint8Array {
  const bar = 4 * PPQ;
  const ev: MidiEvent[] = [
    { tick: 0, type: 'meta', meta: META.timeSignature, data: new Uint8Array([4, 2, 24, 8]) },
    { tick: 0, type: 'meta', meta: META.tempo, data: new Uint8Array([0x07, 0xa1, 0x20]) }, // 120 BPM
    { tick: 0, type: 'meta', meta: META.marker, data: encodeText('Audya Style 1.0') },
    { tick: 0, type: 'program', channel: 4, program: 33 },
    { tick: 0, type: 'program', channel: 9, program: 8 },
    { tick: 0, type: 'program', channel: 5, program: 4 },
    { tick: 0, type: 'controller', channel: 5, controller: 7, value: 100 },
  ];
  let at = bar;
  for (const t of takes) {
    ev.push({ tick: at, type: 'meta', meta: META.marker, data: encodeText(t.name) });
    for (const [ch, pitch, s, len] of t.notes ?? []) {
      ev.push({ tick: at + s, type: 'noteOn', channel: ch, note: pitch, velocity: 100 });
      ev.push({ tick: at + s + len, type: 'noteOff', channel: ch, note: pitch, velocity: 0 });
    }
    at += t.bars * bar;
  }
  ev.push({ tick: at, type: 'meta', meta: 0x2f, data: new Uint8Array() });
  ev.sort((a, b) => a.tick - b.tick);
  return writeMidi({ format: 0, ppq: PPQ, tracks: [ev.filter((e) => !(e.type === 'meta' && e.meta === 0x2f))], chunks: [{ id: 'KSHP', data: new Uint8Array(16) }] });
}

describe('Ketron styles', () => {
  const bytes = synthKst([
    {
      name: 'ARRA_MAJ',
      bars: 2,
      notes: [
        [4, 36, 0, 400],
        [9, 36, 0, 100],
        [9, 38, PPQ, 100],
        [5, 64, 0, PPQ * 2],
        [5, 67, 0, PPQ * 2],
        [10, 72, 0, PPQ],
      ],
    },
    { name: 'ARRA_MIN', bars: 1 },
    { name: 'ARRA_SEV', bars: 1 },
    { name: 'FILA_MAJ', bars: 1, notes: [[9, 38, 0, 100]] },
    { name: 'BRKA_MAJ', bars: 1, notes: [[9, 49, 0, 100]] },
    { name: 'BRKB_MAJ', bars: 1, notes: [[9, 49, 0, 100]] },
    { name: 'INT1_MAJ', bars: 4, notes: [[4, 43, 0, 400]] },
    { name: 'END1_MAJ', bars: 2, notes: [[4, 36, 0, 400]] },
    { name: 'END1_MIN', bars: 1, notes: [[4, 39, 0, 400]] },
  ]);

  it('is recognized by its markers', () => {
    expect(isKst(bytes)).toBe(true);
    expect(isKst(new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0]))).toBe(false);
  });

  it('maps the sections, the channels and the setup', () => {
    const { style, voices, warnings } = readKst(bytes, 'Disco');
    expect(style.name).toBe('Disco');
    expect(style.tempo).toBe(120);
    expect(style.source).toEqual({ root: 0, type: 'maj' });
    expect(Object.keys(style.sections).sort()).toEqual(['break', 'endingA', 'fillA', 'introA', 'mainA']);
    expect(style.sections.mainA!.bars).toBe(2);
    expect(style.sections.introA!.bars).toBe(4);
    expect(style.tracks.map((t) => t.part)).toEqual(['rhythm2', 'bass', 'chord1', 'phrase1']);
    const part = (p: string) => style.tracks.find((t) => t.part === p)!;
    expect(part('rhythm2').follow).toBe('fixed');
    expect(part('bass').follow).toBe('bass');
    expect(part('chord1').follow).toBe('chord');
    expect(part('phrase1').follow).toBe('melody');
    expect(part('chord1').volume).toBeCloseTo(100 / 127, 2);
    expect(voices.bass).toEqual({ program: 33, msb: 0, lsb: 0 });
    const mainA = style.sections.mainA!;
    expect(mainA.notes[part('rhythm2').id]!.map((n) => [n.pitch, n.start])).toEqual([
      [36, 0],
      [38, PPQ],
    ]);
    expect(mainA.notes[part('chord1').id]!.map((n) => n.pitch)).toEqual([64, 67]);
    expect(warnings.some((w) => w.includes('END1_MIN'))).toBe(true);
    expect(warnings.some((w) => w.includes('BRKB'))).toBe(true);
  });

  it('saves as a Yamaha style and reads back the same notes', () => {
    const { style } = readKst(bytes, 'Disco');
    for (const t of style.tracks) t.voice = t.part.startsWith('rhythm') ? 'k-808' : 's-pro-grand';
    const back = readSty(styleToSty(style, () => ({ program: 0, msb: 0, lsb: 0 }))).style;
    expect(Object.keys(back.sections).sort()).toEqual(Object.keys(style.sections).sort());
    const count = (s: typeof style) => Object.values(s.sections).reduce((n, sec) => n + Object.values(sec!.notes).reduce((m, l) => m + l.length, 0), 0);
    expect(count(back)).toBe(count(style));
  });

  // Real Ketron files (not kept in the repository): set KST_DIR to a folder of .KST files to check them all.
  const dir = process.env.KST_DIR;
  it.skipIf(!dir || !existsSync(dir))('reads real Ketron styles', () => {
    const files = readdirSync(dir!).filter((f) => /\.kst$/i.test(f));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const b = new Uint8Array(readFileSync(join(dir!, f)));
      expect(isKst(b), f).toBe(true);
      const { style } = readKst(b, f);
      expect(Object.keys(style.sections).length, f).toBeGreaterThan(0);
      expect(style.tracks.length, f).toBeGreaterThan(0);
    }
  });
});
