import { describe, expect, it } from 'vitest';
import { BEAT_PROFILES, beatProfile } from './beatProfiles';
import { INSTRUMENTS, MOODS, briefSounds, parseBeat, progression, styleFromBrief, type BeatBrief } from './describe';
import { atLevel } from './arranger';
import { SOUNDS } from '../audio/bank';
import { PARTS, SECTIONS, barTicks, sectionTicks, type PartId, type SectionId, type Style } from '../model';
import { parseBars } from '../theory/notation';
import { parseChord } from '../theory/chords';
import { repairStyle } from '../formats/project';

const ids = new Set(SOUNDS.map((s) => s.id));
const notesOf = (s: Style, sec: SectionId, part: PartId) => s.sections[sec]?.notes[s.tracks.find((t) => t.part === part)!.id] ?? [];

function expectValid(s: Style, what: string) {
  expect(Object.keys(s.sections).sort(), what).toEqual([...SECTIONS].sort());
  const used = new Set<PartId>();
  const noteIds = new Set<string>();
  for (const id of SECTIONS) {
    const sec = s.sections[id]!;
    const len = sectionTicks(s, sec);
    for (const t of s.tracks)
      for (const n of sec.notes[t.id] ?? []) {
        used.add(t.part);
        expect(noteIds.has(n.id), `${what} ${id} duplicate id`).toBe(false);
        noteIds.add(n.id);
        expect(Number.isInteger(n.pitch) && n.pitch >= 0 && n.pitch <= 127, `${what} ${id} pitch`).toBe(true);
        expect(n.start, `${what} ${id} ${t.part}`).toBeGreaterThanOrEqual(0);
        expect(n.start + n.length, `${what} ${id} ${t.part}`).toBeLessThanOrEqual(len);
        expect(n.length).toBeGreaterThan(0);
        expect(n.velocity >= 1 && n.velocity <= 127, `${what} velocity ${n.velocity}`).toBe(true);
      }
  }
  expect([...used].sort(), what).toEqual([...PARTS].sort());
  for (const t of s.tracks) {
    expect(ids.has(t.voice), `${what} ${t.part} sound ${t.voice}`).toBe(true);
    expect(Number.isFinite(t.volume) && t.volume >= 0 && t.volume <= 1, `${what} ${t.part} volume`).toBe(true);
  }
  for (const p of s.song ?? []) {
    expect(s.sections[p.section], `${what} song ${p.section}`).toBeDefined();
    expect(p.chords.length).toBe(p.bars);
    for (const c of p.chords) if (c) expect(parseChord(c), `${what} chord ${c}`).not.toBeNull();
  }
  const back = repairStyle(JSON.parse(JSON.stringify(s)));
  expect(back && Object.keys(back.sections).sort()).toEqual(Object.keys(s.sections).sort());
}

describe('beat profiles', () => {
  it('use only sounds of the bank, on patterns that divide the bar evenly', () => {
    for (const p of BEAT_PROFILES) {
      for (const [part, id] of Object.entries(p.def.sounds)) expect(ids.has(id), `${p.def.id} ${part}: ${id}`).toBe(true);
      const bar = barTicks(p.def);
      for (const level of [0, 1, 2, 3]) {
        for (const g of [atLevel(p.def.drums, level), atLevel(p.def.perc, level)])
          for (const [, rows] of g ?? [])
            for (const steps of typeof rows === 'string' ? [rows] : rows) expect(bar % steps.length, `${p.def.id} ${steps}`).toBe(0);
        for (const part of ['bass', 'chord1', 'chord2', 'pad', 'phrase1', 'phrase2'] as const) {
          const src = atLevel(p.def[part], level);
          if (src) for (const toks of parseBars(src)) expect(bar % toks.length, `${p.def.id} ${part} ${level}`).toBe(0);
        }
      }
      expect(p.range[0]).toBeLessThanOrEqual(p.def.tempo);
      expect(p.range[1]).toBeGreaterThanOrEqual(p.def.tempo);
    }
    for (const i of INSTRUMENTS) expect(ids.has(i.sound), i.sound).toBe(true);
    expect(new Set(BEAT_PROFILES.map((p) => p.def.id)).size).toBe(BEAT_PROFILES.length);
  });
});

describe('reading a description', () => {
  const cases: [string, Partial<BeatBrief>][] = [
    ['festival EDM 128 bpm big drop in A minor', { genre: 'd-big-room', tempo: 128, root: 9, scale: 'minor', bigDrop: true, buildUp: true }],
    ['dark trap 140 with 808', { genre: 'trap', tempo: 140, moods: ['dark'], instruments: ['808'] }],
    ['deep house groovy', { genre: 'd-deep-house', moods: ['groovy'] }],
    ['uplifting trance', { genre: 'd-trance', moods: ['uplifting'] }],
    ['big room', { genre: 'd-big-room', tempo: 128 }],
    ['progressive house in F# minor', { genre: 'd-progressive-house', root: 6, scale: 'minor' }],
    ['future bass with vocal chops and supersaw', { genre: 'd-future-bass', instruments: ['vocal-chop', 'supersaw'] }],
    ['dubstep wobble bass aggressive', { genre: 'd-dubstep', moods: ['aggressive'], instruments: ['wobble'], energy: 5 }],
    ['drum & bass reese 174', { genre: 'dnb', tempo: 174, instruments: ['reese'] }],
    ['liquid drum and bass', { genre: 'dnb' }],
    ['hardstyle anthem', { genre: 'd-hardstyle' }],
    ['tech house fast', { genre: 'd-tech-house', tempo: 128 }],
    ['slow deep house', { genre: 'd-deep-house', tempo: 118 }],
    ['melodic techno dark emotional', { genre: 'd-melodic-techno', moods: ['dark', 'emotional'] }],
    ['afro house with marimba', { genre: 'd-afro-house', instruments: ['marimba'] }],
    ['reggaeton in Bm', { genre: 'reggaeton', root: 11, scale: 'minor' }],
    ['pop happy in C major', { genre: 'pop', root: 0, scale: 'major', moods: ['uplifting'] }],
    ['chill lofi hip hop 80', { genre: 'boom-bap', tempo: 80, moods: ['chill'] }],
    ['half-time house', { genre: 'house', halfTime: true }],
    ['no intro big room with build-up', { genre: 'd-big-room', intro: false, buildUp: true }],
    ['Am deep house with piano and pluck', { root: 9, scale: 'minor', instruments: ['pluck', 'piano'] }],
    ['club beat with a house piano in G', { genre: 'house', root: 7, instruments: ['house-piano'] }],
    ['Eb minor trance 138', { genre: 'd-trance', root: 3, scale: 'minor', tempo: 138 }],
    ['techno in D dorian', { genre: 'd-techno', root: 2, scale: 'dorian' }],
    ['phrygian dubstep', { scale: 'phrygian' }],
    ['something with an 808', { genre: 'trap', instruments: ['808'] }],
    ['wobble at 150', { genre: 'd-dubstep', tempo: 150 }],
    ['reese bass', { genre: 'dnb', instruments: ['reese'] }],
    ['chill', { genre: 'd-deep-house', moods: ['chill'] }],
    ['salsa', { genre: 'salsa' }],
    ['big room no ending', { ending: false }],
    ['waltz', { genre: 'waltz' }],
  ];
  for (const [text, want] of cases)
    it(`"${text}"`, () => {
      const { brief } = parseBeat(text);
      for (const [k, v] of Object.entries(want)) expect(brief[k as keyof BeatBrief], `${text}: ${k}`).toEqual(v);
    });

  it('never reads a drum machine number or a decade as the tempo, nor "a" or "am" as a key', () => {
    expect(parseBeat('trap with an 808').heard.tempo).toBeUndefined();
    expect(parseBeat('90s house').heard.tempo).toBeUndefined();
    expect(parseBeat('I am making a beat').heard.root).toBeUndefined();
    expect(parseBeat('a dark beat with a drop').heard.root).toBeUndefined();
  });

  it('says which words it did not use, and always gives a whole brief', () => {
    const r = parseBeat('banana festival edm');
    expect(r.unused).toEqual(['banana']);
    for (const text of ['', '   ', 'zzz', '!!!', 'x'.repeat(2000)]) {
      const b = parseBeat(text).brief;
      expect(beatProfile(b.genre).def.id).toBe(b.genre);
      expect(b.tempo).toBeGreaterThanOrEqual(50);
      expect(b.energy >= 1 && b.energy <= 5).toBe(true);
    }
  });

  it('puts each named sound on its part, over the moods and the kind of beat', () => {
    const b = parseBeat('dark big room with an 808 and a pluck').brief;
    const s = briefSounds(b);
    expect(s.bass).toBe('y-long-808');
    expect(s.chord2).toBe('y-future-pluck');
    expect(s.pad).toBe('y-abyss-pad');
    expect(s.rhythm1).toBe('s-kit-bigroom');
  });
});

describe('making the beat', () => {
  it('every kind of beat makes a whole, valid style with a song in its key', () => {
    for (const p of BEAT_PROFILES) {
      const { brief } = parseBeat(p.words[0]!);
      expect(brief.genre, p.words[0]).toBe(p.def.id);
      expectValid(styleFromBrief(brief, p.words[0]), p.def.id);
    }
  });

  it('every mood, scale and option makes a valid style', () => {
    const base = parseBeat('festival edm').brief;
    for (const mood of MOODS) expectValid(styleFromBrief({ ...base, moods: [mood] }), mood);
    for (const scale of ['major', 'minor', 'dorian', 'phrygian', 'harmonic minor', 'mixolydian', 'lydian'] as const) {
      const prog = progression({ ...base, scale });
      expect(prog.length).toBeGreaterThanOrEqual(2);
    }
    for (const energy of [1, 2, 3, 4, 5])
      expectValid(
        styleFromBrief({ ...base, energy, halfTime: true, bigDrop: energy > 3, buildUp: energy > 2, intro: energy % 2 === 0, ending: energy !== 3 }),
        `e${energy}`,
      );
  });

  it('follows the brief: tempo, name, song shape, a build-up into a drop', () => {
    const { brief } = parseBeat('festival EDM 130 bpm big drop in A minor, no intro');
    const s = styleFromBrief(brief, 'festival EDM');
    expect(s.tempo).toBe(130);
    expect(s.name).toBe('Big Room in A minor');
    expect(s.song![0]!.section).toBe('mainA');
    expect(s.song![0]!.chords.slice(0, 4)).toEqual(['Am', 'F', 'C', 'G']);
    const iBreak = s.song!.findIndex((p) => p.section === 'break');
    expect(s.song![iBreak + 1]!.section).toBe('mainD');
    // The build-up: snare hits get closer together, and the last beat before the drop is left open.
    const brk = s.sections.break!;
    const snares = notesOf(s, 'break', 'rhythm1')
      .filter((n) => n.pitch === 38)
      .map((n) => n.start);
    const gaps = snares.slice(1).map((t, i) => t - snares[i]!);
    expect(gaps[gaps.length - 1]!).toBeLessThan(gaps[0]!);
    const end = sectionTicks(s, brk);
    expect(
      Math.max(
        ...Object.values(brk.notes)
          .flat()
          .map((n) => n.start + n.length),
      ),
    ).toBeLessThan(end);
    expect(notesOf(s, 'mainD', 'rhythm1').some((n) => n.pitch === 49 && n.start === 0)).toBe(true);
    // Higher energy plays harder.
    const soft = styleFromBrief({ ...brief, energy: 1 });
    const avg = (x: Style) => {
      const ns = notesOf(x, 'mainA', 'rhythm1');
      return ns.reduce((a, n) => a + n.velocity, 0) / ns.length;
    };
    expect(avg(s)).toBeGreaterThan(avg(soft));
  });

  it('half-time puts the snare on beat 3', () => {
    const s = styleFromBrief(parseBeat('half-time big room').brief);
    const bar = barTicks(s);
    const backbeat = notesOf(s, 'mainA', 'rhythm1').filter((n) => n.pitch === 39 || n.pitch === 38);
    expect(backbeat.length).toBeGreaterThan(0);
    for (const n of backbeat) expect(Math.abs((n.start % bar) - bar / 2)).toBeLessThan(bar / 16);
  });
});
