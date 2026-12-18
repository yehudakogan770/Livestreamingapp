// Song starter, keep and reroll: a style made by "Describe a beat" or an
// EDM template remembers its brief; keep the parts you like and reroll the
// rest, as Splice Stacks and BandLab SongStarter do. A rerolled part gets
// another take that still fits: the same part (its pattern for each Main,
// its voicing and, unless its sound is kept, its sound) from another beat
// of the same family, meter and feel, written by the same arranger in the
// same key and song. Kept parts stay exactly as they are, edits and all.

import type { Note, PartId, Style, StarterInfo } from '../model';
import { PARTS, newId, sectionTicks } from '../model';
import type { GenreDef } from './arranger';
import { BEAT_PROFILES, beatProfile, type BeatProfile } from './beatProfiles';
import { MOODS, SCALES, briefDef, styleFromBrief, type BeatBrief } from './describe';
import { seeded } from '../theory/notation';

/** The parts of a GenreDef each part's take is made from. */
const PART_FIELDS: Record<PartId, (keyof GenreDef)[]> = {
  rhythm1: ['drums', 'fills'],
  rhythm2: ['perc'],
  bass: ['bass', 'bassTurn'],
  chord1: ['chord1'],
  chord2: ['chord2'],
  pad: ['pad'],
  phrase1: ['phrase1'],
  phrase2: ['phrase2'],
};

/** Whether a beat plays `part` at all (a beat with no percussion has no Rhythm 2 take to give). */
function plays(def: GenreDef, part: PartId): boolean {
  const levels = def[PART_FIELDS[part][0]!] as unknown;
  return Array.isArray(levels) && levels.some((x) => x != null && x !== '');
}

const drumPart = (p: PartId) => p === 'rhythm1' || p === 'rhythm2';

/** The beats a part's next take can come from: the same meter and family; drums also the same feel (half-time or not) and a near tempo. */
export function donorsFor(base: BeatProfile, part: PartId, tempo: number): BeatProfile[] {
  const meter = BEAT_PROFILES.filter((p) => p.def.beatsPerBar === base.def.beatsPerBar && p.def.beatUnit === base.def.beatUnit);
  const family = meter.filter((p) => p.def.group === base.def.group);
  const pool = family.length >= 3 ? family : meter;
  if (!drumPart(part)) return pool;
  const sameFeel = (list: BeatProfile[]) => list.filter((p) => p.halfTime === base.halfTime && Math.abs(p.def.tempo - tempo) <= 30);
  const feel = sameFeel(pool);
  if (feel.length >= 3) return feel;
  // Few in the family: the same feel from any family of the same meter.
  const wider = sameFeel(meter);
  return wider.length >= 2 ? wider : pool;
}

/** The GenreDef with `part` played as `donor` plays it (and its sound, unless `keepSound`). */
function withPart(def: GenreDef, donor: GenreDef, part: PartId, keepSound: boolean): GenreDef {
  const out: GenreDef = { ...def, voicings: { ...def.voicings }, sounds: { ...def.sounds } };
  for (const f of PART_FIELDS[part]) (out as unknown as Record<string, unknown>)[f] = donor[f];
  if (part === 'chord1' || part === 'chord2' || part === 'pad') out.voicings[part] = donor.voicings[part];
  for (const k of ['gate', 'strum', 'double'] as const) {
    const own = { ...(def[k] ?? {}) };
    const theirs = donor[k]?.[part];
    if (theirs === undefined) delete own[part];
    else own[part] = theirs;
    out[k] = own;
  }
  if (!keepSound) out.sounds[part] = donor.sounds[part];
  return out;
}

/** Notes fitted inside a section `len` ticks long, with new ids. */
function fitted(ns: readonly Note[], len: number): Note[] {
  return ns.filter((n) => n.start < len).map((n) => ({ ...n, id: newId('n'), length: Math.max(1, Math.min(n.length, len - n.start)) }));
}

export interface RerollResult {
  style: Style;
  /** The beat each rerolled part's take came from (its name). */
  from: Partial<Record<PartId, string>>;
}

/**
 * The style with every part not in `keep` rerolled (roll `roll`: the same
 * roll gives the same takes). `keepSounds`: rerolled parts keep their sound.
 * Null when the style has no starter brief.
 */
export function reroll(style: Style, keep: ReadonlySet<PartId>, roll: number, keepSounds: boolean): RerollResult | null {
  const starter = style.starter;
  if (!starter) return null;
  const brief = starter.brief;
  const base = beatProfile(brief.genre);
  const fromIds: Partial<Record<PartId, string>> = { ...(starter.from ?? {}) };
  const parts = PARTS.filter((p) => !keep.has(p) && style.tracks.some((t) => t.part === p));
  if (!parts.length) return { style, from: {} };
  // Each part's donors in this roll's order; a part that would fall silent in
  // a section where it was playing moves on to its next donor.
  const order = new Map<PartId, BeatProfile[]>();
  for (const part of parts) {
    const now = fromIds[part] ?? brief.genre;
    const pool = donorsFor(base, part, brief.tempo).filter((p) => p.def.id !== now && plays(p.def, part));
    const list = pool.length ? pool : [base];
    const rand = seeded(`reroll:${roll}:${part}`);
    const start = Math.floor(rand() * list.length);
    order.set(part, [...list.slice(start), ...list.slice(0, start)]);
  }
  const pick = new Map<PartId, number>(parts.map((p) => [p, 0]));
  const playing = (x: Style, trackId: string, id: string) => (x.sections[id as keyof typeof x.sections]?.notes[trackId]?.length ?? 0) > 0;
  let fresh!: Style;
  for (let round = 0; round < 6; round++) {
    let def: GenreDef = { ...briefDef(brief), id: `${brief.genre}~${roll}` };
    for (const part of parts) def = withPart(def, order.get(part)![pick.get(part)! % order.get(part)!.length]!.def, part, keepSounds);
    fresh = styleFromBrief(brief, '', def);
    const silent = parts.filter((part) => {
      const t = style.tracks.find((x) => x.part === part)!;
      const ft = fresh.tracks.find((x) => x.part === part);
      if (!ft) return false;
      return Object.keys(style.sections).some((id) => playing(style, t.id, id) && !playing(fresh, ft.id, id));
    });
    const more = silent.filter((p) => pick.get(p)! + 1 < order.get(p)!.length);
    if (!more.length) break;
    for (const p of more) pick.set(p, pick.get(p)! + 1);
  }
  const names: Partial<Record<PartId, string>> = {};
  for (const part of parts) {
    const donor = order.get(part)![pick.get(part)! % order.get(part)!.length]!;
    fromIds[part] = donor.def.id;
    names[part] = donor.def.name;
  }
  const sections = { ...style.sections };
  const tracks = style.tracks.map((t) => {
    if (!parts.includes(t.part)) return t;
    const ft = fresh.tracks.find((x) => x.part === t.part);
    if (!ft) return t;
    for (const [id, sec] of Object.entries(sections) as [keyof typeof sections, NonNullable<(typeof sections)[keyof typeof sections]>][]) {
      const made = fresh.sections[id]?.notes[ft.id] ?? [];
      const notes = { ...sec.notes };
      const ns = fitted(made, sectionTicks(style, sec));
      if (ns.length) notes[t.id] = ns;
      else delete notes[t.id];
      sections[id] = { ...sec, notes };
    }
    return keepSounds ? t : { ...t, voice: ft.voice };
  });
  const info: StarterInfo = { ...starter, roll, from: fromIds, keep: PARTS.filter((p) => keep.has(p)) };
  return { style: { ...style, tracks, sections, starter: info }, from: names };
}

// ---- Reading it back (a project file, the library) ----------------------------------------

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const SCALE_SET = new Set<string>(SCALES);
const MOOD_SET = new Set<string>(MOODS);

/** A style's starter as read from a file, made safe (anything unreadable: none). */
export function repairStarter(x: unknown): StarterInfo | undefined {
  if (!isObj(x) || !isObj(x.brief)) return undefined;
  const b = x.brief;
  if (typeof b.genre !== 'string' || !BEAT_PROFILES.some((p) => p.def.id === b.genre)) return undefined;
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
  const brief: BeatBrief = {
    genre: b.genre,
    tempo: num(b.tempo, beatProfile(b.genre).def.tempo, 50, 220),
    root: num(b.root, 0, 0, 11),
    scale: typeof b.scale === 'string' && SCALE_SET.has(b.scale) ? (b.scale as BeatBrief['scale']) : 'minor',
    moods: Array.isArray(b.moods) ? (b.moods.filter((m) => typeof m === 'string' && MOOD_SET.has(m)) as BeatBrief['moods']) : [],
    energy: num(b.energy, 3, 1, 5),
    instruments: Array.isArray(b.instruments) ? b.instruments.filter((i): i is string => typeof i === 'string').slice(0, 16) : [],
    halfTime: b.halfTime === true,
    bigDrop: b.bigDrop === true,
    buildUp: b.buildUp === true,
    intro: b.intro === true,
    ending: b.ending === true,
  };
  const parts = new Set<string>(PARTS);
  const from: Partial<Record<PartId, string>> = {};
  if (isObj(x.from)) for (const [k, v] of Object.entries(x.from)) if (parts.has(k) && typeof v === 'string') from[k as PartId] = v.slice(0, 60);
  const keep = Array.isArray(x.keep) ? (PARTS.filter((p) => (x.keep as unknown[]).includes(p)) as PartId[]) : [];
  return { brief, roll: num(x.roll, 0, 0, 1e9), ...(Object.keys(from).length ? { from } : {}), ...(keep.length ? { keep } : {}) };
}
