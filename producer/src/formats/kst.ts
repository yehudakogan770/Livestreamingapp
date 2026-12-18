// Ketron styles (.KST, the Audya / SD / EVENT user styles) read into a
// Lumora style.
//
// What is known of the format, checked against the real style files that
// ship with open-source arranger players on GitHub (Ketron disco and funk
// styles, and EVENT user styles):
//
// - It is a Standard MIDI File (format 0, 480 ticks a quarter) with one
//   extra chunk after the track ("KSHP", the keyboard's own settings, which
//   is left alone here).
// - A marker "Audya Style 1.0" starts the setup; each section starts with a
//   marker naming it and the chord it was recorded over: ARRA–ARRD (the
//   four arrangements), FILA–FILD (their fills), BRKA–BRKD (their breaks),
//   INT1–INT3 (intros) and END1–END3 (endings), each as _MAJ, _MIN and _SEV.
// - Every part is recorded in C: the _MAJ take over C major; _MIN and _SEV
//   hold only what a minor or seventh chord plays differently (empty in
//   every file seen so far).
// - The parts sit on fixed channels: 5 bass, 6 keyboard (chords), 7 guitar,
//   8 pad (or strings), 9 and 10 drums, 11 and 12 the two phrase parts.
//   EVENT user styles also play channels 3 and 4 (lower voices).
//
// A Lumora style keeps the _MAJ takes, written over C major, and the
// keyboard's follow rules move them to whatever chord the left hand holds.

import type { Chord, Note, PartId, Section, SectionId, Style, Track } from '../model';
import { PARTS, PART_NAMES, PPQ, newId } from '../model';
import { CC, META, ccToPan, decodeText, microsecondsToTempo, readMidi, sortEvents, type SoundMatch } from './midi';
import { defaultFollow } from './sty';

/** Ketron's sections, as Lumora's. A break per arrangement: the first one with notes becomes the style's Break. */
const SECTION_OF: Record<string, SectionId> = {
  ARRA: 'mainA',
  ARRB: 'mainB',
  ARRC: 'mainC',
  ARRD: 'mainD',
  FILA: 'fillA',
  FILB: 'fillB',
  FILC: 'fillC',
  FILD: 'fillD',
  INT1: 'introA',
  INT2: 'introB',
  INT3: 'introC',
  END1: 'endingA',
  END2: 'endingB',
  END3: 'endingC',
};

/** Ketron's channels (0-based) as the style's parts. */
const PART_OF_CHANNEL: Partial<Record<number, PartId>> = {
  4: 'bass',
  5: 'chord1',
  6: 'chord2',
  7: 'pad',
  8: 'rhythm1',
  9: 'rhythm2',
  10: 'phrase1',
  11: 'phrase2',
};

/** EVENT's lower voices (channels 3 and 4), placed on parts the style leaves free, in this order. */
const SPARE_PARTS: readonly PartId[] = ['chord1', 'chord2', 'pad', 'phrase1', 'phrase2'];

const MARKER = /^(ARR[A-D]|FIL[A-D]|BRK[A-D]|INT[1-3]|END[1-3])_(MAJ|MIN|SEV)$/;

export interface KstImport {
  style: Style;
  /** Each part's sound from the file (General MIDI numbers). */
  voices: Partial<Record<PartId, SoundMatch>>;
  /** Things that were skipped or placed by guess, in plain English. */
  warnings: string[];
}

/** Whether `bytes` look like a Ketron style: a MIDI file with the "Audya Style" marker or Ketron section markers. */
export function isKst(bytes: Uint8Array): boolean {
  if (bytes.length < 14 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'MThd') return false;
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  return head.includes('Audya Style') || /(ARR[A-D]|INT[1-3])_MAJ/.test(head);
}

export interface ReadKstOptions {
  /** Picks the app's sound for a General MIDI voice. */
  voiceFor?: (match: SoundMatch, part: PartId) => string | undefined;
}

/** Reads a Ketron style into a Lumora style (its _MAJ takes, over C major). */
export function readKst(bytes: Uint8Array, name = 'Ketron style', options: ReadKstOptions = {}): KstImport {
  const file = readMidi(bytes);
  const events = file.tracks.length === 1 ? (file.tracks[0] ?? []) : sortEvents(file.tracks.flat());
  const conv = (t: number) => Math.round((t * PPQ) / file.ppq);
  const warnings: string[] = [];

  let tempo = 120;
  let beatsPerBar = 4;
  let beatUnit = 4;
  let tempoSet = false;
  let sigSet = false;
  let endTick = 0;
  const marks: { tick: number; code: string; take: string }[] = [];
  for (const e of events) {
    if (e.tick > endTick) endTick = e.tick;
    if (e.type !== 'meta') continue;
    if (e.meta === META.tempo && !tempoSet && e.data.length >= 3) {
      const us = ((e.data[0] ?? 0) << 16) | ((e.data[1] ?? 0) << 8) | (e.data[2] ?? 0);
      if (us > 0) {
        tempo = microsecondsToTempo(us);
        tempoSet = true;
      }
    } else if (e.meta === META.timeSignature && !sigSet && e.data.length >= 2) {
      beatsPerBar = Math.max(1, e.data[0] ?? 4);
      beatUnit = 2 ** (e.data[1] ?? 2);
      sigSet = true;
    } else if (e.meta === META.marker || e.meta === META.text) {
      const m = MARKER.exec(decodeText(e.data).replace(/\0/g, '').trim().toUpperCase());
      if (m) marks.push({ tick: e.tick, code: m[1]!, take: m[2]! });
    }
  }
  if (!marks.length) throw new Error('This file has no Ketron sections (ARRA_MAJ, FILA_MAJ…). Is it a Ketron style (.KST)?');
  marks.sort((a, b) => a.tick - b.tick);

  // Notes per take, per channel (a note belongs to the take it starts in; it is cut at the take's end).
  const takeAt = (tick: number) => {
    let i = -1;
    for (let k = 0; k < marks.length; k++) if (marks[k]!.tick <= tick) i = k;
    return i;
  };
  const takeEnd = (i: number) => marks[i + 1]?.tick ?? Math.max(endTick, marks[i]!.tick);
  const notes = new Map<number, Map<number, Note[]>>();
  const open = new Map<string, { tick: number; velocity: number; take: number }[]>();
  const close = (channel: number, pitch: number, on: { tick: number; velocity: number; take: number }, off: number) => {
    const from = marks[on.take]!.tick;
    const to = takeEnd(on.take);
    const start = conv(on.tick) - conv(from);
    const length = Math.max(1, conv(Math.min(off, to)) - conv(on.tick));
    const byCh = notes.get(on.take) ?? new Map<number, Note[]>();
    const list = byCh.get(channel) ?? [];
    list.push({ id: newId('n'), pitch, start, length, velocity: Math.max(1, Math.min(127, on.velocity)) });
    byCh.set(channel, list);
    notes.set(on.take, byCh);
  };
  // Setup: the first program, bank and mix of each channel.
  const setup = new Map<number, { program?: number; msb: number; lsb: number; volume?: number; pan?: number; reverb?: number }>();
  for (const e of events) {
    if (e.type === 'program' || e.type === 'controller') {
      const s = setup.get(e.channel) ?? { msb: 0, lsb: 0 };
      if (e.type === 'program') s.program ??= e.program;
      else if (s.program === undefined && e.controller === CC.bankMsb) s.msb = e.value;
      else if (s.program === undefined && e.controller === CC.bankLsb) s.lsb = e.value;
      else if (e.controller === CC.volume) s.volume ??= e.value;
      else if (e.controller === CC.pan) s.pan ??= e.value;
      else if (e.controller === CC.reverb) s.reverb ??= e.value;
      setup.set(e.channel, s);
      continue;
    }
    if (e.type !== 'noteOn' && e.type !== 'noteOff') continue;
    const key = `${e.channel}:${e.note}`;
    if (e.type === 'noteOn') {
      const take = takeAt(e.tick);
      if (take < 0) continue;
      const stack = open.get(key) ?? [];
      stack.push({ tick: e.tick, velocity: e.velocity, take });
      open.set(key, stack);
    } else {
      const on = open.get(key)?.shift();
      if (on) close(e.channel, e.note, on, e.tick);
    }
  }
  for (const [key, stack] of open) {
    const [ch, pitch] = key.split(':').map(Number) as [number, number];
    for (const on of stack) close(ch, pitch, on, takeEnd(on.take));
  }

  // Which channels play, and the part each goes to.
  const playing = new Set<number>();
  for (const byCh of notes.values()) for (const [ch, list] of byCh) if (list.length) playing.add(ch);
  const partOf = new Map<number, PartId>();
  for (const ch of playing) {
    const p = PART_OF_CHANNEL[ch];
    if (p) partOf.set(ch, p);
  }
  const taken = new Set(partOf.values());
  for (const ch of [...playing].filter((c) => !partOf.has(c)).sort((a, b) => a - b)) {
    const free = SPARE_PARTS.find((p) => !taken.has(p));
    if (ch !== 2 && ch !== 3) {
      warnings.push(`Left out channel ${ch + 1}: it isn't one of a Ketron style's parts.`);
      continue;
    }
    if (!free) {
      warnings.push(`Left out channel ${ch + 1}: every part of the style is already used.`);
      continue;
    }
    partOf.set(ch, free);
    taken.add(free);
    warnings.push(`Channel ${ch + 1} (a lower voice) plays on ${PART_NAMES[free]}.`);
  }

  // Tracks in the keyboard's order.
  const tracks: Track[] = [];
  const voices: Partial<Record<PartId, SoundMatch>> = {};
  const trackOf = new Map<PartId, Track>();
  for (const part of PARTS) {
    const ch = [...partOf].find(([, p]) => p === part)?.[0];
    if (ch === undefined) continue;
    const s = setup.get(ch);
    const drums = part.startsWith('rhythm');
    const match: SoundMatch = { program: s?.program ?? 0, msb: s?.msb ?? 0, lsb: s?.lsb ?? 0 };
    voices[part] = match;
    const t: Track = {
      id: newId('t'),
      part,
      name: PART_NAMES[part],
      voice: options.voiceFor?.(match, part) ?? '',
      follow: drums ? 'fixed' : defaultFollow(part),
      volume: s?.volume !== undefined ? Math.round((s.volume / 127) * 100) / 100 : 0.8,
      pan: s?.pan !== undefined ? ccToPan(s.pan) : 0,
      reverb: s?.reverb !== undefined ? Math.round((s.reverb / 127) * 100) / 100 : 0.2,
      mute: false,
      solo: false,
    };
    tracks.push(t);
    trackOf.set(part, t);
  }

  // Sections from the _MAJ takes.
  const bar = (beatsPerBar * PPQ * 4) / beatUnit;
  const sections: Partial<Record<SectionId, Section>> = {};
  const otherTakes = new Set<string>();
  const extraBreaks: string[] = [];
  marks.forEach((mk, i) => {
    const byCh = notes.get(i);
    const has = !!byCh && [...byCh].some(([ch, l]) => l.length && partOf.has(ch));
    if (!has) return;
    if (mk.take !== 'MAJ') {
      otherTakes.add(`${mk.code}_${mk.take}`);
      return;
    }
    let id: SectionId | undefined = SECTION_OF[mk.code];
    if (mk.code.startsWith('BRK')) {
      if (sections.break) {
        extraBreaks.push(mk.code);
        return;
      }
      id = 'break';
    }
    if (!id || sections[id]) return;
    const length = conv(takeEnd(i)) - conv(mk.tick);
    const bars = Math.max(1, Math.round(length / bar));
    const sec: Section = { bars, notes: {} };
    for (const t of tracks) sec.notes[t.id] = [];
    for (const [ch, list] of byCh!) {
      const part = partOf.get(ch);
      const t = part && trackOf.get(part);
      if (!t) continue;
      sec.notes[t.id] = [...(sec.notes[t.id] ?? []), ...list.filter((n) => n.start < bars * bar)].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    }
    sections[id] = sec;
  });
  if (!Object.keys(sections).length) throw new Error('This Ketron style has no notes in its sections.');
  if (!(['mainA', 'mainB', 'mainC', 'mainD'] as const).some((id) => sections[id]))
    warnings.unshift('Its arrangements play from audio on the keyboard, so only the intros, endings and breaks came across.');
  if (otherTakes.size) warnings.push(`Lumora plays every chord from the major takes; the minor and seventh takes (${[...otherTakes].slice(0, 4).join(', ')}${otherTakes.size > 4 ? '…' : ''}) were left out.`);
  if (extraBreaks.length) warnings.push(`A style has one Break: the first Ketron break with notes; ${extraBreaks.join(', ')} were left out.`);

  const source: Chord = { root: 0, type: 'maj' };
  const now = Date.now();
  const style: Style = {
    v: 1,
    id: newId('s'),
    name: name.slice(0, 60) || 'Ketron style',
    tempo: Math.round(tempo),
    beatsPerBar,
    beatUnit,
    source,
    tracks,
    sections,
    keyboard: 'psr-sx720',
    notes: 'Opened from a Ketron style (.KST).',
    created: now,
    updated: now,
  };
  return { style, voices, warnings };
}
