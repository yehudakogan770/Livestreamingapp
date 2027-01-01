// "Make a beat from a song": a whole style built from what the song reader
// heard (sounds/songAnalysis.ts). Same tempo and chords, the drum groove and
// bass rhythm taken from the song, sounds chosen to match its character,
// Main A–D following its energy (quiet parts to Main A, the drop to Main D),
// and the Song laid out like the song, part by part with its chords.
//
// The rest (intros, fills, the break, endings, the chord parts' rhythms) comes
// from the starter style of the kind of music it sounds like, as an arranger
// keyboard's preset would have it.

import type { Note, PartId, SectionId, SongPart, Style, Track } from '../model';
import { PPQ, barTicks, newId } from '../model';
import { styleFromGenre } from '../app/starter';
import { MAX_PART_BARS } from '../app/song';
import { GENRE_INFO, type BrainGenre, type GenreInfo } from './genres';
import type { BassGroove, DrumGroove, DrumRole, SectionKind, SongAnalysis } from './sounds/songAnalysis';
import { ROLES } from './sounds/songAnalysis';

/** General MIDI drum keys for each role. */
export const ROLE_KEY: Record<DrumRole, number> = { kick: 36, snare: 38, clap: 39, hat: 42, openHat: 46, perc: 75 };

export interface SongMatch {
  genre: BrainGenre;
  /** Why (shown with the result): "Four on the floor at 128 BPM, long 808 kick". */
  reasons: string[];
}

const MAINS: SectionId[] = ['mainA', 'mainB', 'mainC', 'mainD'];
const FILLS: Record<string, SectionId> = { mainA: 'fillA', mainB: 'fillB', mainC: 'fillC', mainD: 'fillD' };

const count = (row: number[]) => row.filter((v) => v > 0).length;
const on = (row: number[], ...steps: number[]) => steps.every((s) => (row[s] ?? 0) > 0);

/** The kind of music a song's tempo and groove sound like. */
export function matchGenre(a: Pick<SongAnalysis, 'bpm' | 'drums' | 'character' | 'key'>): SongMatch {
  const d = a.drums.steps;
  const bpm = a.bpm;
  const back = d.snare.map((v, i) => Math.max(v, d.clap[i]!));
  const hats = d.hat.map((v, i) => Math.max(v, d.openHat[i]!));
  const fourFloor = on(d.kick, 0, 4, 8, 12);
  const backbeat = on(back, 4, 12);
  const halfTime = on(back, 8) && !on(back, 4) && !on(back, 12);
  const offHats = on(hats, 2, 6, 10, 14) && count(hats) <= 6;
  const c = a.character;
  const reasons: string[] = [];
  const say = (genre: BrainGenre, ...why: string[]): SongMatch => ({ genre, reasons: [...why, ...reasons] });
  if (c.kickBoom > 0.6) reasons.push('long 808 kick');
  if (c.subBass > 0.6) reasons.push('deep sub bass');
  if (c.plucky > 0.6) reasons.push('short plucked chords');
  else if (c.density > 0.6) reasons.push('wide held chords');

  // Drum & bass: fast, the snare on 2 and 4 (or read at half speed, on 3).
  if (bpm >= 160 || (bpm >= 82 && bpm <= 92 && !fourFloor && back.some((v) => v > 0) && c.subBass > 0.5 && halfTime)) {
    if (bpm < 160) return say(c.plucky > 0.5 ? 'liquid-dnb' : 'drum-and-bass', 'two-step drums');
    return say(c.density > 0.6 && c.brightness < 0.5 ? 'liquid-dnb' : 'drum-and-bass', `${Math.round(bpm)} BPM breaks`);
  }
  // Dembow: kick on the beat (often on all four), snares on the "and-a".
  if (bpm >= 85 && bpm <= 112 && on(d.kick, 0, 8) && (on(back, 3, 6) || on(back, 6, 14) || on(back, 3, 11)))
    return say(bpm > 100 ? 'moombahton' : 'reggaeton', 'dembow groove');
  if (fourFloor) {
    const why = `four on the floor at ${Math.round(bpm)} BPM`;
    if (bpm >= 147) return say('hardstyle', why);
    if (bpm >= 141) return say('psytrance', why);
    if (bpm >= 133) return say(c.brightness > 0.5 || c.density > 0.5 ? 'trance' : 'techno', why);
    if (bpm >= 129) return say(c.brightness > 0.45 ? 'techno' : 'uk-garage', why);
    if (bpm >= 100 && bpm <= 114) return say('moombahton', why);
    if (bpm < 100) return say('synthwave', why);
    if (c.density > 0.6 && c.brightness > 0.55 && bpm >= 126) return say('big-room', why, 'big supersaw drop');
    if (c.plucky > 0.6 && bpm >= 124) return say(c.subBass > 0.6 ? 'future-house' : 'progressive-house', why);
    if (bpm <= 123) return say(offHats ? 'deep-house' : 'afro-house', why);
    if (offHats) return say(c.brightness > 0.5 ? 'progressive-house' : 'tech-house', why);
    return say('house', why);
  }
  if (halfTime && bpm >= 125) {
    const why = `half-time drums at ${Math.round(bpm)} BPM`;
    if (c.kickBoom > 0.6 || c.subBass > 0.65) return say(hats.filter((v) => v > 0).length >= 8 ? 'trap' : 'drill', why);
    if (c.density > 0.55 && c.brightness < 0.6) return say('future-bass', why);
    return say(c.brightness > 0.6 ? 'riddim' : 'dubstep', why);
  }
  if (bpm < 125 && bpm >= 62 && backbeat) {
    const why = `backbeat at ${Math.round(bpm)} BPM`;
    if (bpm < 88) return say(c.brightness < 0.4 ? 'lo-fi' : 'rnb', why);
    if (bpm < 104) return say(c.kickBoom > 0.5 ? 'hip-hop' : 'rnb', why);
    return say('pop', why);
  }
  // Read at half speed (a 140 song heard as 70): judge it at double.
  if (bpm < 90 && halfTime) return say(c.kickBoom > 0.5 ? 'trap' : 'dubstep', `half-time drums at ${Math.round(bpm * 2)} BPM`);
  const near = (Object.values(GENRE_INFO) as GenreInfo[]).reduce((best, x) => (Math.abs(x.tempo - bpm) < Math.abs(best.tempo - bpm) ? x : best));
  return say(near.id, `${Math.round(bpm)} BPM`);
}

/** The sounds a song's character calls for, by part (starting from the genre's). */
export function soundsFor(info: GenreInfo, c: SongAnalysis['character']): Partial<Record<PartId, string>> {
  const out: Partial<Record<PartId, string>> = { rhythm1: info.kit, bass: info.bass, chord1: info.chords, pad: info.pad, phrase1: info.lead };
  if (c.kickBoom > 0.65 && info.family !== 'four-floor') out.bass = 's-edm-808';
  else if (c.subBass < 0.35 && info.energy > 0.7) out.bass = 's-edm-reese';
  if (c.plucky > 0.65) out.chord2 = 's-edm-pluck';
  else if (c.density > 0.6) out.chord2 = 's-edm-supersaw-pad';
  if (c.brightness > 0.6 && c.density > 0.5) out.phrase1 = 's-edm-supersaw';
  return out;
}

/** A Main (A–D) for a stretch of the song of `energy` (0–1 against the loudest). */
export function mainFor(kind: SectionKind, energy: number, loudest: boolean): SectionId {
  if (kind === 'drop') return loudest ? 'mainD' : 'mainC';
  if (energy >= 0.85) return 'mainC';
  if (energy >= 0.7) return 'mainB';
  return 'mainA';
}

/** The drum notes of `groove` over `bars` bars (16 steps a bar, its swing applied). */
export function grooveNotes(groove: Pick<DrumGroove, 'steps' | 'swing'>, bars: number, barT: number, keys: Record<DrumRole, number> = ROLE_KEY): Note[] {
  const step = barT / 16;
  const out: Note[] = [];
  for (let b = 0; b < bars; b++)
    for (const role of ROLES)
      groove.steps[role].forEach((v, s) => {
        if (!v) return;
        const late = s % 2 === 1 ? Math.round((groove.swing - 0.5) * 2 * step) : 0;
        out.push({
          id: newId('n'),
          pitch: keys[role],
          start: b * barT + s * step + late,
          length: Math.round(step / 2),
          velocity: Math.max(1, Math.min(127, v)),
        });
      });
  return out.sort((x, y) => x.start - y.start);
}

/** A bass line on the root (written over C, the style's source chord) with the song's rhythm. */
export function bassNotes(bass: BassGroove, bars: number, barT: number, octave = 36, swing = 0.5): Note[] {
  const step = barT / 16;
  const out: Note[] = [];
  for (let b = 0; b < bars; b++) {
    for (let s = 0; s < 16; s++) {
      if (bass.steps[s] !== 1) continue;
      let len = 1;
      while (s + len < 16 && bass.steps[s + len] === 2) len++;
      const late = s % 2 === 1 ? Math.round((swing - 0.5) * 2 * step) : 0;
      out.push({
        id: newId('n'),
        pitch: octave + (bass.interval[s] ?? 0),
        start: b * barT + s * step + late,
        length: Math.max(Math.round(step / 2), Math.round(len * step - step / 8)),
        velocity: s % 4 === 0 ? 110 : 96,
      });
    }
  }
  return out;
}

/** A lighter groove for a quieter Main: the kick and the hats, the backbeat from Main B. */
export function thinGroove(g: DrumGroove, level: 0 | 1 | 2 | 3): DrumGroove {
  if (level >= 2) return g;
  const steps = Object.fromEntries(ROLES.map((r) => [r, [...g.steps[r]]])) as Record<DrumRole, number[]>;
  steps.perc = steps.perc.map(() => 0);
  steps.openHat = steps.openHat.map(() => 0);
  if (level === 0) {
    steps.snare = steps.snare.map(() => 0);
    steps.clap = steps.clap.map(() => 0);
    // Main A: the kick on the beats only, softer hats.
    steps.kick = steps.kick.map((v, i) => (i % 4 === 0 ? v : 0));
    steps.hat = steps.hat.map((v) => (v ? Math.max(1, Math.round(v * 0.8)) : 0));
  }
  return { ...g, steps };
}

/** Whether a groove has enough in it to stand as a Main. */
function playable(g: DrumGroove | undefined): g is DrumGroove {
  return !!g && count(g.steps.kick) + count(g.steps.snare) + count(g.steps.clap) >= 2 && count(g.steps.hat) + count(g.steps.openHat) + count(g.steps.kick) >= 3;
}

/**
 * The song's chords, one entry a bar ("" where none was clear). A bar whose
 * chord changes inside it names each beat's chord ("Am G" for a change on
 * its third beat, "Am . . G" on its fourth).
 */
export function songChords(a: Pick<SongAnalysis, 'chords'>): string[] {
  return a.chords.map((c) => {
    if (!(c.confidence > 0.05) || !c.name) return '';
    if (!c.changes?.length) return c.name;
    const beats = [c.name, '.', '.', '.'];
    for (const x of c.changes) if (x.beat >= 1 && x.beat <= 3) beats[x.beat] = x.name;
    if (beats[1] === '.' && beats[3] === '.') return `${beats[0]} ${beats[2]}`;
    return beats.join(' ');
  });
}

/**
 * The Song (Song mode) laid out like the song: each stretch of it played by
 * the section it became, with the song's chords bar by bar.
 */
export function songParts(a: SongAnalysis, sectionOf: (i: number) => SectionId, style: Style): SongPart[] {
  const chords = songChords(a);
  const parts: SongPart[] = [];
  const len = (id: SectionId) => style.sections[id]?.bars ?? 1;
  const push = (section: SectionId, from: number, bars: number) => {
    if (bars <= 0) return;
    const cs = chords.slice(from, from + bars);
    while (cs.length < bars) cs.push('');
    // The first bar always names a chord (the one before it, else the key's).
    if (!cs[0])
      cs[0] =
        chords
          .slice(0, from + 1)
          .reverse()
          .find(Boolean) ?? a.key.name.replace(' major', '').replace(' minor', 'm');
    parts.push({ id: newId('p'), section, bars: Math.min(MAX_PART_BARS, bars), chords: cs.slice(0, MAX_PART_BARS) });
  };
  a.sections.forEach((s, i) => {
    const id = sectionOf(i);
    const next = a.sections[i + 1];
    if (s.kind === 'intro') {
      // The intro section first (its own length), then the rest of the song's intro as a Main.
      const n = Math.min(len('introB'), s.bars);
      push('introB', s.start, n);
      push(id, s.start + n, s.bars - n);
      return;
    }
    if (s.kind === 'outro' && i === a.sections.length - 1) {
      const n = Math.min(len('endingB'), s.bars);
      push(id, s.start, s.bars - n);
      push('endingB', s.start + s.bars - n, n);
      return;
    }
    // Into a louder part: its last bar is the fill into the next Main.
    const nextId = next ? sectionOf(i + 1) : null;
    const fill = nextId && MAINS.includes(nextId) && nextId !== id ? FILLS[nextId] : null;
    if (fill && style.sections[fill] && s.bars > 1) {
      push(id, s.start, s.bars - 1);
      push(fill, s.start + s.bars - 1, 1);
    } else push(id, s.start, s.bars);
  });
  if (!a.sections.length) push('mainA', 0, Math.max(1, chords.length));
  if (!parts.some((p) => p.section.startsWith('ending')) && style.sections.endingB) {
    parts.push({ id: newId('p'), section: 'endingB', bars: len('endingB'), chords: [parts[parts.length - 1]?.chords.filter(Boolean).pop() ?? ''] });
  }
  return parts;
}

/** The track of `part` in `style`. */
function trackOf(style: Style, part: PartId): Track | undefined {
  return style.tracks.find((t) => t.part === part);
}

/** The lowest octave a starter's bass plays in (its notes written over C). */
function bassOctave(style: Style, track: Track): number {
  const ns = Object.values(style.sections).flatMap((s) => s?.notes[track.id] ?? []);
  if (!ns.length) return 36;
  const low = Math.min(...ns.map((n) => n.pitch));
  return low - (((low % 12) + 12) % 12);
}

/**
 * A whole style from a song: every section (Intro A–C, Main A–D, Fills,
 * Break, Ending A–C), ready to play, save and send to the keyboard.
 */
export function styleFromSong(a: SongAnalysis, title: string, match: SongMatch = matchGenre(a)): Style {
  const info = GENRE_INFO[match.genre];
  const style = styleFromGenre(info.starter);
  const now = Date.now();
  style.id = newId('s');
  style.created = now;
  style.updated = now;
  style.name = title.trim() || 'From a song';
  style.tempo = Math.max(40, Math.min(280, Math.round(a.bpm)));
  style.beatsPerBar = 4;
  style.beatUnit = 4;
  const chordList = [
    ...new Set(
      songChords(a)
        .flatMap((c) => c.split(' '))
        .filter((c) => c && c !== '.'),
    ),
  ]
    .slice(0, 6)
    .join(' ');
  style.notes = `Made from a song: ${Math.round(a.bpm)} BPM, ${a.key.name}${chordList ? `, chords ${chordList}` : ''}. Sounds like ${info.name}${match.reasons.length ? ` (${match.reasons.join(', ')})` : ''}.`;

  // Sounds.
  const sounds = soundsFor(info, a.character);
  style.tracks = style.tracks.map((t) => (sounds[t.part] ? { ...t, voice: sounds[t.part]! } : t));

  // Which Main each stretch of the song becomes.
  const loudestDrop = a.sections.reduce((best, s, i) => (s.kind === 'drop' && (best < 0 || s.energy > a.sections[best]!.energy) ? i : best), -1);
  const sectionOf = (i: number): SectionId => {
    const s = a.sections[i]!;
    return mainFor(s.kind, s.energy, i === loudestDrop || (loudestDrop < 0 && s.energy >= 0.99));
  };

  // Each Main's groove: from the stretches of the song it plays, else made lighter from the drop's.
  const barT = barTicks(style);
  const drums = trackOf(style, 'rhythm1');
  const bass = trackOf(style, 'bass');
  const octave = bass ? bassOctave(style, bass) : 36;
  MAINS.forEach((main, level) => {
    const sec = style.sections[main];
    if (!sec || !drums) return;
    const own = a.sections
      .map((s, i) => ({ s, g: a.sectionDrums[i] }))
      .filter(({ s, g }, i) => sectionOf(i) === main && s.drums && playable(g))
      .sort((x, y) => y.s.bars - x.s.bars)[0]?.g;
    const groove = own ?? thinGroove(a.drums, level as 0 | 1 | 2 | 3);
    if (!playable(groove) && !playable(a.drums)) return;
    const notes = { ...sec.notes, [drums.id]: grooveNotes(playable(groove) ? groove : a.drums, sec.bars, barT) };
    if (bass && level >= 1 && a.bass.steps.some((x) => x === 1)) notes[bass.id] = bassNotes(a.bass, sec.bars, barT, octave, a.drums.swing);
    style.sections[main] = { ...sec, notes };
  });
  // Main D hits a little harder than C when both come from the same groove.
  const d = style.sections.mainD;
  if (d && drums) {
    const ns = d.notes[drums.id] ?? [];
    const lastBar = (d.bars - 1) * barT;
    // A crash on the first beat, an open hat lift on the last off-beat of the section.
    d.notes[drums.id] = [
      ...ns,
      { id: newId('n'), pitch: 49, start: 0, length: PPQ / 2, velocity: 104 },
      ...(ns.some((n) => n.pitch === 46) ? [] : [{ id: newId('n'), pitch: 46, start: lastBar + (barT * 14) / 16, length: PPQ / 4, velocity: 92 }]),
    ];
  }

  style.song = songParts(a, sectionOf, style);
  return style;
}
