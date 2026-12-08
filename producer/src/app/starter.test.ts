import { describe, expect, it } from 'vitest';
import { GENRES, GENRE_GROUPS, GENRE_SOUNDS, genreBeat, makeParts, styleFromGenre } from './starter';
import { GENRE_DEFS } from './genres';
import { atLevel } from './arranger';
import type { PartId, SectionId, Style } from '../model';
import { PARTS, barTicks, sectionTicks, SECTIONS } from '../model';
import { repairStyle } from '../formats/project';
import { styleToSty, readSty } from '../formats/sty';
import { SAMPLED } from '../audio/sampled';
import { songNotes } from './song';
import { parseChord, chordPitchClasses } from '../theory/chords';
import { CHORD_SCALES } from '../theory/transpose';
import { parseBars } from '../theory/notation';

const styles = new Map(GENRES.map((g) => [g.id, styleFromGenre(g.id)]));
const partNotes = (s: Style, sec: SectionId, part: PartId) => {
  const t = s.tracks.find((x) => x.part === part)!;
  return s.sections[sec]?.notes[t.id] ?? [];
};

describe('starting styles', () => {
  it('cover the arranger staples, keeping the ids saved styles refer to', () => {
    const ids = GENRES.map((g) => g.id);
    for (const old of ['house', 'trap', 'pop', 'reggaeton', 'boom-bap', 'dnb', 'hora', 'six-eight', 'waltz']) expect(ids).toContain(old);
    for (const id of ['eight-beat', 'sixteen-beat', 'ballad', 'rock', 'swing', 'bossa', 'cha-cha', 'salsa', 'rumba', 'country', 'disco', 'funk', 'soul-shuffle', 'march', 'polka', 'tango', 'maqsum', 'freylekhs', 'reggae', 'afrobeat', 'bachata'])
      expect(ids).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const g of GENRES) {
      expect(g.group && GENRE_GROUPS.includes(g.group)).toBe(true);
      expect(g.beat).toMatch(/^\d+\/\d+$/);
      expect(g.name).not.toMatch(/gospel|church|praise|worship|holy/i);
    }
  });

  it('writes every pattern on a grid that divides its bar evenly', () => {
    for (const d of GENRE_DEFS) {
      const bar = barTicks(d);
      const check = (src: string, what: string) => {
        for (const toks of parseBars(src)) expect(bar % toks.length, `${d.id} ${what}: ${toks.length} steps`).toBe(0);
      };
      for (const level of [0, 1, 2, 3]) {
        for (const g of [atLevel(d.drums, level), atLevel(d.perc, level)])
          for (const [, rows] of g ?? []) for (const steps of typeof rows === 'string' ? [rows] : rows) expect(bar % steps.length, `${d.id} drums ${steps}`).toBe(0);
        for (const p of ['bass', 'chord1', 'chord2', 'pad', 'phrase1', 'phrase2'] as const) {
          const src = atLevel(d[p], level);
          if (src) check(src, `${p} ${level}`);
        }
      }
      if (d.bassTurn) check(d.bassTurn, 'bass turn');
    }
  });

  it('every starter is a whole style: all 15 sections, every part used, notes inside their sections', () => {
    for (const g of GENRES) {
      const s = styles.get(g.id)!;
      expect(s.tempo).toBe(g.tempo);
      expect(s.name).toBe(g.name);
      expect(Object.keys(s.sections).sort()).toEqual([...SECTIONS].sort());
      const ids = new Set<string>();
      const used = new Set<PartId>();
      for (const id of SECTIONS) {
        const sec = s.sections[id]!;
        const len = sectionTicks(s, sec);
        for (const t of s.tracks) {
          for (const n of sec.notes[t.id] ?? []) {
            used.add(t.part);
            expect(ids.has(n.id), `${g.id} ${id} duplicate id`).toBe(false);
            ids.add(n.id);
            expect(Number.isInteger(n.pitch) && n.pitch >= 0 && n.pitch <= 127, `${g.id} ${id} pitch ${n.pitch}`).toBe(true);
            expect(n.start, `${g.id} ${id} ${t.part}`).toBeGreaterThanOrEqual(0);
            expect(n.start + n.length, `${g.id} ${id} ${t.part}`).toBeLessThanOrEqual(len);
            expect(n.length).toBeGreaterThan(0);
            expect(n.velocity).toBeGreaterThanOrEqual(1);
            expect(n.velocity).toBeLessThanOrEqual(127);
          }
        }
      }
      expect([...used].sort(), g.id).toEqual([...PARTS].sort());
      // It survives the app's own check unchanged in shape.
      const back = repairStyle(JSON.parse(JSON.stringify(s)));
      expect(back && Object.keys(back.sections).sort()).toEqual(Object.keys(s.sections).sort());
    }
  });

  it('has the keyboard section lengths and the parts each section is expected to play', () => {
    for (const g of GENRES) {
      const s = styles.get(g.id)!;
      const bars = (id: SectionId) => s.sections[id]!.bars;
      expect([bars('introA'), bars('introB'), bars('introC')]).toEqual([2, 4, 4]);
      expect([bars('endingA'), bars('endingB'), bars('endingC')]).toEqual([2, 3, 4]);
      for (const id of ['fillA', 'fillB', 'fillC', 'fillD', 'break'] as const) expect(bars(id)).toBe(1);
      for (const id of ['mainA', 'mainB', 'mainC', 'mainD'] as const) {
        expect(bars(id)).toBeGreaterThanOrEqual(4);
        expect(bars(id)).toBeLessThanOrEqual(8);
        for (const p of ['rhythm1', 'rhythm2', 'bass', 'chord1'] as const) expect(partNotes(s, id, p).length, `${g.id} ${id} ${p}`).toBeGreaterThan(0);
      }
      for (const id of ['mainB', 'mainC', 'mainD'] as const) expect(partNotes(s, id, 'chord2').length, `${g.id} ${id} chord2`).toBeGreaterThan(0);
      for (const id of ['mainC', 'mainD'] as const) {
        expect(partNotes(s, id, 'pad').length, `${g.id} ${id} pad`).toBeGreaterThan(0);
        expect(partNotes(s, id, 'phrase1').length, `${g.id} ${id} phrase1`).toBeGreaterThan(0);
      }
      expect(partNotes(s, 'mainD', 'phrase2').length, `${g.id} phrase2`).toBeGreaterThan(0);
      for (const id of ['introA', 'introB', 'introC', 'fillA', 'fillB', 'fillC', 'fillD', 'break', 'endingA', 'endingB', 'endingC'] as const)
        for (const p of ['rhythm1', 'bass', 'chord1'] as const) expect(partNotes(s, id, p).length, `${g.id} ${id} ${p}`).toBeGreaterThan(0);
      // The full intro and ending carry the melody.
      for (const id of ['introB', 'introC', 'endingB', 'endingC'] as const) expect(partNotes(s, id, 'phrase1').length, `${g.id} ${id}`).toBeGreaterThan(0);
    }
  });

  it('Main A to D build up (more parts and notes), each a variation rather than a copy', () => {
    for (const g of GENRES) {
      const s = styles.get(g.id)!;
      const per = (id: SectionId) => {
        const sec = s.sections[id]!;
        const all = Object.values(sec.notes).flat();
        return { parts: Object.keys(sec.notes).length, density: all.length / sec.bars, sig: JSON.stringify(all.map((n) => [n.pitch, n.start % barTicks(s)]).sort()) };
      };
      const m = (['mainA', 'mainB', 'mainC', 'mainD'] as const).map(per);
      for (let i = 1; i < 4; i++) {
        expect(m[i]!.parts, `${g.id} parts ${i}`).toBeGreaterThanOrEqual(m[i - 1]!.parts);
        expect(m[i]!.sig, `${g.id} main ${i} is a copy`).not.toBe(m[i - 1]!.sig);
      }
      expect(m[3]!.density, g.id).toBeGreaterThan(m[0]!.density);
      expect(m[3]!.parts).toBe(8);
    }
  });

  it('fills lead on (the last beat busy), the break stops, every ending lands on one final hit', () => {
    for (const g of GENRES) {
      const s = styles.get(g.id)!;
      const bar = barTicks(s);
      const beat = bar / s.beatsPerBar;
      for (const id of ['fillA', 'fillB', 'fillC', 'fillD'] as const) {
        const last = partNotes(s, id, 'rhythm1').filter((n) => n.start >= bar - beat);
        expect(last.length, `${g.id} ${id}`).toBeGreaterThanOrEqual(1);
      }
      const brk = Object.values(s.sections.break!.notes).flat();
      expect(brk.filter((n) => n.start > beat && n.start < bar - beat).length, `${g.id} break is quiet in the middle`).toBe(0);
      for (const id of ['endingA', 'endingB', 'endingC'] as const) {
        const sec = s.sections[id]!;
        const lastBar = (sec.bars - 1) * bar;
        const drums = partNotes(s, id, 'rhythm1').filter((n) => n.start >= lastBar);
        expect(drums.every((n) => n.start === lastBar), `${g.id} ${id} only the hit`).toBe(true);
        expect(drums.some((n) => n.pitch === 49)).toBe(true);
        for (const p of ['bass', 'chord1', 'chord2', 'pad'] as const) expect(partNotes(s, id, p).some((n) => n.start === lastBar), `${g.id} ${id} ${p}`).toBe(true);
        // The hit is the home chord: the bass plays the root.
        expect(partNotes(s, id, 'bass').filter((n) => n.start === lastBar).every((n) => n.pitch % 12 === 0)).toBe(true);
      }
    }
  });

  it('intros end on the V chord, so they resolve into the Main', () => {
    for (const g of GENRES) {
      const s = styles.get(g.id)!;
      const bar = barTicks(s);
      for (const id of ['introA', 'introB', 'introC'] as const) {
        const from = (s.sections[id]!.bars - 1) * bar;
        const bass = partNotes(s, id, 'bass').filter((n) => n.start >= from && n.start < from + bar / 2);
        expect(bass.length, `${g.id} ${id}`).toBeGreaterThan(0);
        expect(bass[0]!.pitch % 12, `${g.id} ${id} bass on G`).toBe(7);
      }
    }
  });

  it('follows the chords played: bass on the root and chord parts in the chord over C, Am, F, G7 and Dm', () => {
    const names = ['C', 'Am', 'F', 'G7', 'Dm'];
    for (const g of GENRES) {
      const s = styles.get(g.id)!;
      const bar = barTicks(s);
      for (const section of ['mainA', 'mainD'] as const) {
        const song = [{ id: 'p', section, bars: names.length, chords: names }];
        const notes = songNotes(s, song);
        names.forEach((name, b) => {
          const chord = parseChord(name)!;
          const tones = new Set(chordPitchClasses(chord));
          const scale = new Set(CHORD_SCALES[chord.type].map((i) => (i + chord.root) % 12));
          const inBar = notes.filter((n) => n.start >= b * bar && n.start < (b + 1) * bar);
          for (const p of ['chord1', 'chord2', 'pad'] as const) {
            const t = s.tracks.find((x) => x.part === p)!;
            for (const n of inBar.filter((x) => x.track === t.id)) expect(scale.has(n.pitch % 12), `${g.id} ${section} ${p} ${n.pitch} over ${name}`).toBe(true);
          }
          const bassT = s.tracks.find((x) => x.part === 'bass')!;
          const first = inBar.filter((n) => n.track === bassT.id).sort((a, c) => a.start - c.start)[0];
          // The root, or (a waltz's or march's second bar) the 5th.
          if (first && first.start < b * bar + bar / 4) expect([chord.root, (chord.root + 7) % 12], `${g.id} ${section} bass over ${name}`).toContain(first.pitch % 12);
          if (first && first.start < b * bar + bar / 4 && b % 2 === 0) expect(first.pitch % 12, `${g.id} ${section} bass over ${name}`).toBe(chord.root);
          const c1 = s.tracks.find((x) => x.part === 'chord1')!;
          const onChord = inBar.filter((n) => n.track === c1.id && tones.has(n.pitch % 12));
          expect(onChord.length, `${g.id} ${section} chord1 plays ${name}`).toBeGreaterThan(0);
        });
      }
    }
  });

  it('plays the acoustic genres on the Pro sounds, and the Middle Eastern style on the Darbuka Kit', () => {
    for (const id of ['pop', 'ballad', 'swing', 'bossa', 'waltz', 'tango', 'salsa', 'march', 'freylekhs']) {
      expect(Object.values(GENRE_SOUNDS[id]!).filter((v) => v.startsWith('s-pro-')).length, id).toBeGreaterThanOrEqual(3);
    }
    expect(GENRE_SOUNDS.maqsum!.rhythm1).toBe('s-pro-kit-darbuka');
    expect(GENRE_SOUNDS.house!.rhythm1).toBe('s-kit-edm');
  });

  it('uses recorded sounds the bank has (the Pro pack for the acoustic genres) and an arranger mix', () => {
    const ids = new Set(SAMPLED.map((x) => x.id));
    for (const g of GENRES) {
      expect(Object.keys(GENRE_SOUNDS[g.id]!).sort()).toEqual([...PARTS].sort());
      const s = styles.get(g.id)!;
      const at = (p: PartId) => s.tracks.find((t) => t.part === p)!;
      for (const t of s.tracks) {
        expect(ids.has(t.voice), `${g.id} ${t.voice}`).toBe(true);
        expect(t.volume).toBeGreaterThan(0);
        expect(t.volume).toBeLessThanOrEqual(1);
        expect(Math.abs(t.pan)).toBeLessThanOrEqual(0.6);
      }
      expect(at('bass').pan).toBe(0);
      expect(at('rhythm1').pan).toBe(0);
      expect(Math.sign(at('chord1').pan)).toBe(-Math.sign(at('chord2').pan));
      expect(at('pad').reverb).toBeGreaterThan(at('bass').reverb);
      // Not every track at the same level (a real mix).
      expect(new Set(s.tracks.map((t) => t.volume)).size).toBeGreaterThan(2);
    }
  });

  it('is the same every time it is made (apart from fresh ids)', () => {
    const a = styleFromGenre('salsa');
    const b = styleFromGenre('salsa');
    const sig = (s: Style) => JSON.stringify(SECTIONS.map((id) => s.tracks.map((t) => (s.sections[id]!.notes[t.id] ?? []).map((n) => [n.pitch, n.start, n.length, n.velocity]))));
    expect(sig(a)).toBe(sig(b));
  });

  it('every starter goes to a keyboard style file and back with every section', () => {
    for (const g of GENRES) {
      const s = styles.get(g.id)!;
      const back = readSty(styleToSty(s, () => undefined)).style;
      for (const id of SECTIONS) expect(!!back.sections[id], `${g.id} ${id}`).toBe(true);
      expect(back.tempo).toBe(s.tempo);
      expect([back.beatsPerBar, back.beatUnit]).toEqual([s.beatsPerBar, s.beatUnit]);
    }
  });

  it('every kind of music has a beat for "make parts for me"', () => {
    for (const g of GENRES) {
      const b = genreBeat(g.id)!;
      expect(b.notes.length, g.id).toBeGreaterThan(0);
      expect(`${b.beatsPerBar}/${b.beatUnit}`).toBe(g.beat);
    }
    expect(genreBeat('nope')).toBeNull();
  });

  it('"make parts for me" fills only the chosen parts and keeps the others', () => {
    const s = styleFromGenre('pop');
    const phrase = s.tracks.find((t) => t.part === 'phrase1')!;
    const bass = s.tracks.find((t) => t.part === 'bass')!;
    const before = s.sections.mainC!.notes[phrase.id];
    const next = makeParts(s, 'mainC', { beat: 'salsa', drums: false, bass: true, chords: false, pad: false, phrase: false, buildUp: false });
    expect(next.sections.mainC!.notes[phrase.id]).toBe(before);
    expect(next.sections.mainC!.notes[bass.id]).not.toBe(s.sections.mainC!.notes[bass.id]);
    expect(next.sections.mainC!.notes[bass.id]!.length).toBeGreaterThan(0);
    const drums = s.tracks.find((t) => t.part === 'rhythm1')!;
    const withDrums = makeParts(s, 'mainA', { beat: 'bossa', drums: true, bass: false, chords: false, pad: false, phrase: false, buildUp: true });
    const len = sectionTicks(s, s.sections.mainA!);
    expect(withDrums.sections.mainA!.notes[drums.id]!.every((n) => n.start < len)).toBe(true);
  });
});

describe('the song a starter opens with', () => {
  it('plays every kind of section, building from Main A to Main D, and survives being saved', () => {
    const s = styleFromGenre('bossa');
    expect(s.song!.map((p) => p.section)).toEqual(['introB', 'mainA', 'fillA', 'mainB', 'fillB', 'mainC', 'fillC', 'mainD', 'break', 'mainD', 'endingC']);
    expect(s.song!.find((p) => p.section === 'mainA')!.chords).toEqual(['C', 'Am', 'F', 'G', 'C', 'Am', 'F', 'G']);
    const back = repairStyle(JSON.parse(JSON.stringify(s)))!;
    expect(back.song?.map((p) => p.section)).toEqual(s.song!.map((p) => p.section));
    expect(songNotes(s).length).toBeGreaterThan(500);
  });
});
