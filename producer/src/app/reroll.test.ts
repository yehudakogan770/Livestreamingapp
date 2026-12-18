import { describe, expect, it } from 'vitest';
import type { PartId, Style } from '../model';
import { PARTS } from '../model';
import { parseBeat, styleFromBrief } from './describe';
import { donorsFor, repairStarter, reroll } from './reroll';
import { beatProfile } from './beatProfiles';
import { BUILT_IN_TEMPLATES, styleFromBuiltIn } from './templates';
import { readProject, writeProject } from '../formats/project';

const made = () => styleFromBrief(parseBeat('festival EDM 128 bpm big drop in A minor').brief, 'festival');
const partNotes = (s: Style, part: PartId) => {
  const t = s.tracks.find((x) => x.part === part)!;
  return JSON.stringify(Object.values(s.sections).map((sec) => (sec!.notes[t.id] ?? []).map((n) => [n.pitch, n.start, n.length, n.velocity])));
};

describe('song starter: keep and reroll', () => {
  it('remembers the brief of a described beat and of an EDM template', () => {
    expect(made().starter?.brief.genre).toBe(beatProfile('d-big-room').def.id);
    expect(styleFromBuiltIn(BUILT_IN_TEMPLATES[0]!).starter?.roll).toBe(0);
  });

  it('keeps the kept parts exactly and gives the others a new take and sound', () => {
    const s = made();
    const keep = new Set<PartId>(['rhythm1', 'bass']);
    const r = reroll(s, keep, 1, false)!;
    expect(partNotes(r.style, 'rhythm1')).toBe(partNotes(s, 'rhythm1'));
    expect(partNotes(r.style, 'bass')).toBe(partNotes(s, 'bass'));
    const changed = PARTS.filter((p) => !keep.has(p) && partNotes(r.style, p) !== partNotes(s, p));
    expect(changed.length).toBeGreaterThanOrEqual(3);
    expect(Object.keys(r.from).sort()).toEqual(PARTS.filter((p) => !keep.has(p)).sort());
    // Every rerolled part's take came from another beat than the one it had.
    for (const p of Object.keys(r.from) as PartId[]) expect(r.style.starter!.from![p]).not.toBe(s.starter!.brief.genre);
    expect(r.style.starter!.keep).toEqual(['rhythm1', 'bass']);
    // The tracks, sections and song stay; only notes and sounds change.
    expect(r.style.tracks.map((t) => t.id)).toEqual(s.tracks.map((t) => t.id));
    expect(Object.keys(r.style.sections)).toEqual(Object.keys(s.sections));
    expect(r.style.song).toBe(s.song);
  });

  it('keeps the sounds when asked, and gives the same takes for the same roll', () => {
    const s = made();
    const a = reroll(s, new Set(), 4, true)!;
    expect(a.style.tracks.map((t) => t.voice)).toEqual(s.tracks.map((t) => t.voice));
    const b = reroll(s, new Set(), 4, true)!;
    for (const p of PARTS) expect(partNotes(b.style, p)).toBe(partNotes(a.style, p));
  });

  it('keeps every note inside its section, and changes nothing when every part is kept', () => {
    const s = made();
    const r = reroll(s, new Set(), 2, false)!;
    for (const sec of Object.values(r.style.sections)) {
      const len = sec!.bars * 1920;
      for (const ns of Object.values(sec!.notes)) for (const n of ns) expect(n.start + n.length).toBeLessThanOrEqual(len);
    }
    expect(reroll(s, new Set(PARTS), 3, false)!.style).toBe(s);
    expect(reroll({ ...s, starter: undefined }, new Set(), 1, false)).toBeNull();
  });

  it('never silences a part in a section where it was playing', () => {
    const briefs = [made(), styleFromBrief(parseBeat('big room in F minor').brief, 'big room')];
    const silenced = (a: Style, b: Style) =>
      PARTS.flatMap((p) => {
        const t = a.tracks.find((y) => y.part === p)!;
        return Object.keys(a.sections)
          .filter((id) => {
            const k = id as keyof Style['sections'];
            return (a.sections[k]!.notes[t.id]?.length ?? 0) > 0 && !(b.sections[k]!.notes[t.id]?.length ?? 0);
          })
          .map((id) => `${p} ${id}`);
      });
    for (const s of briefs) for (let roll = 1; roll <= 8; roll++) expect(silenced(s, reroll(s, new Set(), roll, false)!.style), `roll ${roll}`).toEqual([]);
  });

  it('takes drums only from beats with the same feel', () => {
    const fb = beatProfile('d-future-bass');
    for (const d of donorsFor(fb, 'rhythm1', 150)) expect(d.halfTime).toBe(true);
  });

  it('keeps the starter in a project file, and drops one that makes no sense', () => {
    const s = made();
    const back = readProject(writeProject(s))!;
    expect(back.starter?.brief).toEqual(s.starter!.brief);
    expect(repairStarter({ brief: { genre: 'nothing' } })).toBeUndefined();
    expect(repairStarter({ brief: { genre: s.starter!.brief.genre, tempo: 999 }, roll: 3 })?.brief.tempo).toBe(220);
  });
});
