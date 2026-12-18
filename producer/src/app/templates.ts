// Templates: a style to start new ones from. A few EDM ones come with the
// app (made by the same rules as "Describe a beat", with a song laid out as
// intro, build-up, drop, break and ending), and any style can be kept as a
// template of your own, with its notes or as a layout only (sounds, mix,
// tempo, sections and song, the sections empty).

import type { Style } from '../model';
import { newId } from '../model';
import { parseBeat, styleFromBrief, type BeatBrief } from './describe';

export interface BuiltInTemplate {
  id: string;
  name: string;
  /** One line: tempo, key, what is in it. */
  about: string;
  /** The words "Describe a beat" reads, then the brief's exact settings. */
  words: string;
  brief: Partial<BeatBrief>;
}

export const BUILT_IN_TEMPLATES: readonly BuiltInTemplate[] = [
  {
    id: 'tpl-house',
    name: 'House',
    about: '124 BPM in A minor. Four on the floor, plucky bass, a build-up and a drop.',
    words: 'house 124 groovy in A minor',
    brief: { tempo: 124, root: 9, scale: 'minor', energy: 4, intro: true, ending: true, buildUp: true, bigDrop: true, halfTime: false },
  },
  {
    id: 'tpl-future-bass',
    name: 'Future bass',
    about: '150 BPM in F major. Half-time drums, wide chords, vocal chops and a big drop.',
    words: 'emotional future bass 150 with vocal chops in F major',
    brief: { tempo: 150, root: 5, scale: 'major', energy: 4, intro: true, ending: true, buildUp: true, bigDrop: true },
  },
  {
    id: 'tpl-dubstep',
    name: 'Dubstep',
    about: '140 BPM in F minor. Half-time drums, wobble bass, a long build-up into the drop.',
    words: 'aggressive dubstep 140 wobble bass in F minor',
    brief: { tempo: 140, root: 5, scale: 'minor', energy: 5, intro: true, ending: true, buildUp: true, bigDrop: true },
  },
  {
    id: 'tpl-trap',
    name: 'Trap',
    about: '140 BPM in C minor. Rolling hats, a long 808 and dark bells.',
    words: 'dark trap 140 with 808 in C minor',
    brief: { tempo: 140, root: 0, scale: 'minor', energy: 4, intro: true, ending: true, buildUp: false, bigDrop: true },
  },
  {
    id: 'tpl-techno',
    name: 'Techno',
    about: '132 BPM in A minor. Driving kick, acid bass and a hypnotic sequence.',
    words: 'techno 132 driving in A minor',
    brief: { tempo: 132, root: 9, scale: 'minor', energy: 4, intro: true, ending: true, buildUp: true, bigDrop: false, halfTime: false },
  },
];

/** A new style from a built-in template (made fresh each time). */
export function styleFromBuiltIn(t: BuiltInTemplate): Style {
  const brief = { ...parseBeat(t.words).brief, ...t.brief };
  const style = styleFromBrief(brief);
  style.name = t.name;
  style.notes = `${t.name} template: ${t.about}`;
  return style;
}

/** A template kept by you. */
export interface UserTemplate {
  key: string;
  name: string;
  /** "128 BPM · 6 sections · with notes". */
  about: string;
  created: number;
  /** Whether its notes are kept (else the sections are empty). */
  withNotes: boolean;
  style: Style;
}

/** `style` as a template: a copy (the recordings of its song are left out); without notes, every section empty. */
export function templateFrom(style: Style, name: string, withNotes: boolean, now = Date.now()): UserTemplate {
  const copy: Style = structuredClone(style);
  delete copy.audioTracks;
  if (!withNotes)
    for (const sec of Object.values(copy.sections)) {
      if (!sec) continue;
      sec.notes = {};
      delete sec.automation;
    }
  const count = Object.keys(copy.sections).length;
  return {
    key: newId('tpl'),
    name: name.trim() || style.name || 'My template',
    about: `${copy.tempo} BPM · ${count} ${count === 1 ? 'section' : 'sections'} · ${withNotes ? 'with notes' : 'layout only'}`,
    created: now,
    withNotes,
    style: copy,
  };
}

/** A new style from a template: its own id (and new ids for its notes and song parts), named after the template. */
export function styleFromTemplate(t: UserTemplate, now = Date.now()): Style {
  const s: Style = structuredClone(t.style);
  s.id = newId('s');
  s.name = t.name;
  s.created = now;
  s.updated = now;
  for (const sec of Object.values(s.sections)) {
    if (!sec) continue;
    for (const k of Object.keys(sec.notes)) sec.notes[k] = sec.notes[k]!.map((n) => ({ ...n, id: newId('n') }));
  }
  if (s.song) s.song = s.song.map((p) => ({ ...p, id: newId('p') }));
  return s;
}
