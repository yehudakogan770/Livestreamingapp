// Yamaha style files (.sty), in the SFF1 layout used by PSR, Tyros and Genos
// arranger keyboards. The PSR-SX720 (the keyboard this is made for first)
// loads both SFF1 and the newer SFF2; SFF1 is the simpler and better
// documented of the two, so that is what we write.
//
// HOW A STYLE FILE IS LAID OUT
//
// A style file is a Standard MIDI File (see midi.ts) with extra chunks after
// it:
//
//   "MThd"  format 0, one track, 1920 ticks a quarter note (Yamaha's usual;
//           the model's 480 becomes 1920 by multiplying by 4, exactly).
//   "MTrk"  the one track:
//     tick 0   track name (the style's name)
//     tick 0   marker "SFF1" (the file's flavor; SFF2 files say "SFF2")
//     tick 0   marker "SInt" (start of the setup section)
//     tick 0   tempo, time signature
//     tick 0   per part channel 9–16: bank select MSB (CC0) and LSB (CC32),
//              program change, volume (CC7), pan (CC10), reverb send (CC91),
//              then a drum part's Drum Setup as XG NRPNs (formats/drumNrpn.ts)
//     bar 2    marker with the first section's name, then its notes
//     …        a marker at the start of every further section, then its notes
//     end      end-of-track at the end of the last section
//     The setup ("SInt") takes the first bar on its own; every factory style
//     we have seen starts its first section at bar 2, so we do too. Section
//     names are exactly SECTION_NAMES from model.ts ("Intro A", "Main A",
//     "Fill In AA", "Fill In BA" for the break, "Ending A" …). Each part's
//     notes sit on its own channel (PART_CHANNEL: Rhythm 1 = channel 9 …
//     Phrase 2 = channel 16), written over the style's source chord.
//   "CASM"  how the keyboard turns the written notes into whatever chord the
//           left hand plays. Chunks inside it, all "id + 32-bit big-endian
//           length + data", with no padding bytes:
//     "CSEG"     one group of sections sharing the same rules; contains
//       "Sdec"   the group's section names, comma-separated, no spaces after
//                the commas ("Main A,Main B,Fill In AA")
//       "Ctab"   one per source channel, 27 bytes:
//          0      source channel (0–15) the notes are written on
//          1–8    name, 8 ASCII characters padded with spaces
//          9      destination part channel (8–15 = parts on channels 9–16)
//          10     editable flag
//          11–12  note mute: 12 bits, one per chord root C … B (set = plays)
//          13–17  chord mute: one bit per chord type (set = plays)
//          18     source chord root (0 = C … 11 = B)
//          19     source chord type (CHORD_TYPE_CODE below; CMaj7 = 2)
//          20     NTR, note transposition rule: 0 root transposition,
//                 1 root fixed, 2 guitar
//          21     NTT, note transposition table: 0 bypass, 1 melody, 2 chord,
//                 3 and up the minor / dorian tables; bit 7 set = "bass on"
//                 (follows the bass note of a slash chord)
//          22     high key (0–11): highest root before the part drops an octave
//          23     note low limit, 24 note high limit (0–127)
//          25     RTR, retrigger rule: 0 stop, 1 pitch shift, 2 pitch shift
//                 to root, 3 retrigger, 4 retrigger to root, 5 note generator
//          26     special feature flag (0 = none; when set, extra bytes follow)
//   Factory styles then add "OTSc" (One Touch Settings) and sometimes "MnTb"
//   or "MDB" chunks. We write neither: their layout (Yamaha's own panel
//   parameters for each model, inside MIDI-like tracks) is not published,
//   and a wrong one could make the keyboard refuse the style. The keyboard
//   falls back to its own One Touch Settings; Lumora keeps a style's four
//   OTS (and its Registration Memory) in the style itself (model.ts `live`),
//   saved with the project and the library.
//
// HOW THE APP'S "FOLLOW" BECOMES NTR / NTT
//
//   fixed  (drums)        → NTR root fixed,         NTT bypass
//   bass                  → NTR root transposition, NTT melody + bass on
//   chord  (chords, pads) → NTR root fixed,         NTT chord
//   melody (phrases)      → NTR root transposition, NTT melody
//
// WHAT IS DOCUMENTED AND WHAT IS NOT VERIFIED
//
// The MIDI part (format 0, 1920 PPQ, the "SFF1" / "SInt" / section markers,
// one channel per part on 9–16, bank/program/volume/pan/reverb in SInt) is
// how every published description of SFF1 (Jørgen Sørensen's style file
// notes, Heiko Plate's PSRUTI, Yamaha's Style File Format document) and every
// factory style we know of are built. The CASM layout above follows those same
// descriptions, written from memory of them, not checked against the
// documents in this session. None of this has been tried on a real keyboard
// yet. Things most likely to be wrong, in order:
//   1. The "bass on" flag as bit 7 of the NTT byte (it is a separate on/off
//      setting in Yamaha's Style Creator; how it is stored is from memory).
//   2. The editable flag's meaning (we write 0) and the special feature byte.
//   3. The number of chord-mute bits that matter (we set the low 34, one per
//      chord type 0–33, and leave the higher ones clear).
//   4. The chord type numbers past "sus4" (33 = "1+2+5", which the model calls
//      sus2) and the minor NTT table numbers (we only write 0, 1 and 2).
//   5. Whether the keyboard needs GM / XG "system on" messages in SInt (we
//      write none; factory styles often have them).
// The first test on the PSR-SX720: load the file, play a few chords
// (C, Am, F/A, G7) on every section and check that drums don't move, the bass
// follows the root and the slash bass, and chords and pads follow the chord.

import { CHORD_TYPES, PARTS, PART_CHANNEL, PART_NAMES, PPQ, SECTIONS, SECTION_NAMES, barTicks, newId } from '../model';
import type { Chord, ChordType, Follow, Note, PartId, Section, SectionId, Style, Track } from '../model';
import {
  ByteWriter,
  CC,
  META,
  ccToPan,
  decodeText,
  endOfTrackEvent,
  layoutSections,
  markerEvent,
  microsecondsToTempo,
  readId,
  readMidi,
  readU32,
  sortEvents,
  tempoEvent,
  timeSignatureEvent,
  trackNameEvent,
  trackNoteEvents,
  trackSetupEvents,
  writeMidi,
} from './midi';
import type { MidiEvent, SoundLookup, SoundMatch } from './midi';
import { readDrumSetup } from './drumNrpn';
import { BASS_HIGH, BASS_LOW, DEFAULT_HIGH_KEY } from '../theory/transpose';
import { isMegaVoice } from '../theory/megaVoice';

/** Ticks a quarter note in Yamaha style files. */
export const STY_PPQ = 1920;

/** Yamaha's chord type numbers (the model's CHORD_TYPES are in the same order: maj = 0 … sus2 / "1+2+5" = 33). */
export const CHORD_TYPE_CODE: Record<ChordType, number> = Object.fromEntries(CHORD_TYPES.map((t, i) => [t, i])) as Record<ChordType, number>;

/** Note transposition rules. */
export const NTR = { rootTransposition: 0, rootFixed: 1, guitar: 2 } as const;
/** Note transposition tables (the low 7 bits). */
export const NTT = { bypass: 0, melody: 1, chord: 2 } as const;
/** Note transposition tables for the Guitar rule (NTR 2): strums and arpeggios. */
export const GUITAR_NTT = { allPurpose: 0, stroke: 1, arpeggio: 2 } as const;
/** Set in the NTT byte when the part follows the bass note of a slash chord. */
export const NTT_BASS_ON = 0x80;

/** Retrigger rules. */
export const RTR = { stop: 0, pitchShift: 1, pitchShiftToRoot: 2, retrigger: 3, retriggerToRoot: 4, noteGenerator: 5 } as const;

/** NTR and NTT bytes for how a part follows the chord. */
export function followToRules(follow: Follow): { ntr: number; ntt: number } {
  switch (follow) {
    case 'fixed':
      return { ntr: NTR.rootFixed, ntt: NTT.bypass };
    case 'bass':
      return { ntr: NTR.rootTransposition, ntt: NTT.melody | NTT_BASS_ON };
    case 'chord':
      return { ntr: NTR.rootFixed, ntt: NTT.chord };
    case 'melody':
      return { ntr: NTR.rootTransposition, ntt: NTT.melody };
  }
}

/** The closest "follow" for an NTR / NTT pair from any style file. */
export function rulesToFollow(ntr: number, ntt: number): Follow {
  if (ntt & NTT_BASS_ON) return 'bass';
  // Guitar NTR moves notes like chord voicings (whatever its table).
  if (ntr === NTR.guitar) return 'chord';
  const table = ntt & 0x7f;
  if (table === NTT.bypass) return ntr === NTR.rootTransposition ? 'melody' : 'fixed';
  if (table === NTT.chord) return 'chord';
  // Guitar NTR moves notes like chord voicings.
  if (ntr === NTR.guitar) return 'chord';
  return 'melody';
}

/** The Style Creator's High Key, Note Limit and RTR from a Ctab entry (only what differs from Lumora's defaults). */
export function sffOf(c: CasmChannel): Pick<Track, 'highKey' | 'noteLow' | 'noteHigh' | 'rtr'> {
  const out: Pick<Track, 'highKey' | 'noteLow' | 'noteHigh' | 'rtr'> = {};
  if (c.highKey !== DEFAULT_HIGH_KEY) out.highKey = c.highKey % 12;
  if (c.lowLimit > 0 || c.highLimit < 127) {
    out.noteLow = Math.min(c.lowLimit, c.highLimit) & 0x7f;
    out.noteHigh = Math.max(c.lowLimit, c.highLimit) & 0x7f;
  }
  if (c.rtr === RTR.stop) out.rtr = 'stop';
  else if (c.rtr === RTR.retriggerToRoot || c.rtr === RTR.pitchShiftToRoot) out.rtr = 'retriggerToRoot';
  return out;
}

/** How a part follows the chord when the file doesn't say (Yamaha's usual setup for each part). */
export function defaultFollow(part: PartId): Follow {
  if (part === 'rhythm1' || part === 'rhythm2') return 'fixed';
  if (part === 'bass') return 'bass';
  if (part === 'phrase1' || part === 'phrase2') return 'melody';
  return 'chord';
}

// ---------------------------------------------------------------------------
// CASM
// ---------------------------------------------------------------------------

/** One "Ctab" entry. */
export interface CasmChannel {
  source: number;
  name: string;
  dest: number;
  editable: number;
  /** 12 bits, C … B. */
  noteMute: number;
  /** 5 bytes as written. */
  chordMute: number[];
  root: number;
  chordType: number;
  ntr: number;
  ntt: number;
  highKey: number;
  lowLimit: number;
  highLimit: number;
  rtr: number;
  special: number;
  /** Bytes after the 27 known ones (special feature data, or SFF2 fields). */
  extra: number[];
  /** True for an SFF2 "Ctb2" entry (only the fields up to the source chord are read from those). */
  sff2: boolean;
}

/** One "CSEG": the sections it covers and the rules for each source channel. */
export interface CasmSegment {
  sections: string[];
  channels: CasmChannel[];
}

/** Chord-mute bytes with one bit for each of the 34 chord types set. */
export const ALL_CHORDS_MUTE = [0x03, 0xff, 0xff, 0xff, 0xff];
/** Note-mute bytes with all 12 roots set. */
export const ALL_NOTES_MUTE = [0x0f, 0xff];

function asciiName(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < 8; i++) {
    const c = text.charCodeAt(i);
    out.push(i < text.length && c >= 0x20 && c < 0x7f ? c : 0x20);
  }
  return out;
}

/** The 27 bytes of a Ctab entry. */
export function encodeCtab(c: Omit<CasmChannel, 'extra' | 'sff2'>): Uint8Array {
  return Uint8Array.from([
    c.source & 0x0f,
    ...asciiName(c.name),
    c.dest & 0x0f,
    c.editable & 0xff,
    (c.noteMute >> 8) & 0x0f,
    c.noteMute & 0xff,
    ...[0, 1, 2, 3, 4].map((i) => c.chordMute[i] ?? 0),
    c.root % 12,
    c.chordType & 0xff,
    c.ntr & 0xff,
    c.ntt & 0xff,
    c.highKey % 12,
    c.lowLimit & 0x7f,
    c.highLimit & 0x7f,
    c.rtr & 0xff,
    c.special & 0xff,
  ]);
}

/** The Ctab rules for one track of a style. */
export function trackCasmChannel(track: Track, source: Chord, guitarNtt: number = GUITAR_NTT.stroke): Omit<CasmChannel, 'extra' | 'sff2'> {
  const channel = PART_CHANNEL[track.part];
  // A Mega guitar following the chord: the keyboard's Guitar rule, which keeps strums and picked notes guitar-like.
  const mega = isMegaVoice(track.voice) && track.follow === 'chord';
  const rules = mega ? { ntr: NTR.guitar, ntt: guitarNtt } : followToRules(track.follow);
  return {
    source: channel,
    name: PART_NAMES[track.part].replace(/\s+/g, ''),
    dest: channel,
    editable: 0,
    noteMute: 0x0fff,
    chordMute: ALL_CHORDS_MUTE,
    root: ((source.root % 12) + 12) % 12,
    chordType: CHORD_TYPE_CODE[source.type] ?? CHORD_TYPE_CODE.maj7,
    ntr: rules.ntr,
    ntt: rules.ntt,
    // What Lumora plays (the Style Creator's SFF Edit page): High Key F# unless set, the bass kept in
    // its range, and notes started again on a chord change.
    highKey: track.highKey ?? DEFAULT_HIGH_KEY,
    lowLimit: track.noteLow ?? (track.follow === 'bass' ? BASS_LOW : 0),
    highLimit: track.noteHigh ?? (track.follow === 'bass' ? BASS_HIGH : 127),
    rtr: RTR[track.rtr ?? 'retrigger'],
    special: 0,
  };
}

/** The contents of the "CASM" chunk (without its own id and length): one CSEG covering `sectionNames`. */
export function buildCasm(style: Style, sectionNames: string[]): Uint8Array {
  const seen = new Set<PartId>();
  const tracks = [...style.tracks]
    .sort((a, b) => PART_CHANNEL[a.part] - PART_CHANNEL[b.part])
    .filter((t) => (seen.has(t.part) ? false : (seen.add(t.part), true)));
  const seg = new ByteWriter();
  seg.chunk('Sdec', Uint8Array.from(asciiBytes(sectionNames.join(','))));
  for (const t of tracks) seg.chunk('Ctab', encodeCtab(trackCasmChannel(t, style.source, guitarTable(style, t.id))));
  return new ByteWriter().chunk('CSEG', seg.done()).done();
}

/** The Guitar rule's table for a track: Arpeggio when its guitar player picks arpeggios in most sections, else Stroke. */
export function guitarTable(style: Pick<Style, 'sections'>, trackId: string): number {
  let arp = 0;
  let other = 0;
  for (const sec of Object.values(style.sections)) {
    const p = sec?.players?.[trackId];
    if (p?.kind !== 'guitar') continue;
    if (p.pattern === 'arpeggio' || (p.pattern === 'auto' && (p.style === 'ballad' || p.style === 'trap'))) arp++;
    else other++;
  }
  return arp > other ? GUITAR_NTT.arpeggio : GUITAR_NTT.stroke;
}

function asciiBytes(text: string): number[] {
  return [...text].map((ch) => {
    const c = ch.charCodeAt(0);
    return c >= 0x20 && c < 0x7f ? c : 0x3f;
  });
}

/** Sub-chunks of `data`: id, contents. Stops quietly at anything cut short. */
function subChunks(data: Uint8Array): { id: string; data: Uint8Array }[] {
  const out: { id: string; data: Uint8Array }[] = [];
  let pos = 0;
  while (pos + 8 <= data.length) {
    const id = readId(data, pos);
    const len = readU32(data, pos + 4);
    const end = Math.min(data.length, pos + 8 + len);
    out.push({ id, data: data.subarray(pos + 8, end) });
    pos = end;
  }
  return out;
}

function decodeCtab(d: Uint8Array, sff2: boolean): CasmChannel | null {
  if (d.length < 20) return null;
  const b = (i: number): number => d[i] ?? 0;
  let name = '';
  for (let i = 1; i <= 8; i++) name += String.fromCharCode(b(i));
  return {
    source: b(0) & 0x0f,
    name: name.trimEnd(),
    dest: b(9) & 0x0f,
    editable: b(10),
    noteMute: ((b(11) & 0x0f) << 8) | b(12),
    chordMute: [b(13), b(14), b(15), b(16), b(17)],
    root: b(18) % 12,
    chordType: b(19),
    // SFF2 lays its rules out differently (per key range); we only trust the fields above for it.
    ntr: sff2 ? NTR.rootTransposition : b(20),
    ntt: sff2 ? NTT.melody : b(21),
    highKey: b(22) % 12,
    lowLimit: b(23),
    highLimit: d.length > 24 ? b(24) : 127,
    rtr: b(25),
    special: b(26),
    extra: d.length > 27 ? [...d.subarray(27)] : [],
    sff2,
  };
}

/** Reads the contents of a "CASM" chunk. Unknown pieces are skipped. */
export function parseCasm(data: Uint8Array): CasmSegment[] {
  const segments: CasmSegment[] = [];
  for (const cseg of subChunks(data)) {
    if (cseg.id !== 'CSEG') continue;
    const seg: CasmSegment = { sections: [], channels: [] };
    for (const c of subChunks(cseg.data)) {
      if (c.id === 'Sdec') {
        seg.sections = decodeText(c.data)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      } else if (c.id === 'Ctab' || c.id === 'Ctb2') {
        const ch = decodeCtab(c.data, c.id === 'Ctb2');
        if (ch) seg.channels.push(ch);
      }
    }
    segments.push(seg);
  }
  return segments;
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

export interface StyleToStyOptions {
  /** Which sections to write (default: all the style has). */
  sections?: readonly SectionId[] | 'all';
}

/** A style as a Yamaha SFF1 style file. `lookup` gives each sound's keyboard voice (program and bank). */
export function styleToSty(style: Style, lookup: SoundLookup, options: StyleToStyOptions = {}): Uint8Array {
  const scale = STY_PPQ / PPQ;
  const setupBar = barTicks(style);
  const spans = layoutSections(style, options.sections ?? 'all', setupBar);
  const last = spans[spans.length - 1];
  const end = Math.round((last ? last.start + last.length : setupBar) * scale);

  const events: MidiEvent[] = [
    trackNameEvent(0, style.name.trim() || 'Lumora Style'),
    markerEvent(0, 'SFF1'),
    markerEvent(0, 'SInt'),
    tempoEvent(0, style.tempo),
    timeSignatureEvent(0, style.beatsPerBar, style.beatUnit),
  ];
  // One setup per part, in channel order (a second track on the same part only adds notes).
  const setupDone = new Set<PartId>();
  for (const t of [...style.tracks].sort((a, b) => PART_CHANNEL[a.part] - PART_CHANNEL[b.part])) {
    if (setupDone.has(t.part)) continue;
    setupDone.add(t.part);
    events.push(...trackSetupEvents(t, PART_CHANNEL[t.part], lookup, 0));
  }
  for (const s of spans) events.push(markerEvent(Math.round(s.start * scale), SECTION_NAMES[s.id]));
  for (const t of style.tracks) events.push(...trackNoteEvents(style, t, spans, PART_CHANNEL[t.part], scale));
  events.push(endOfTrackEvent(end));

  return writeMidi({
    format: 0,
    ppq: STY_PPQ,
    tracks: [sortEvents(events)],
    chunks: [
      {
        id: 'CASM',
        data: buildCasm(
          style,
          spans.map((s) => SECTION_NAMES[s.id]),
        ),
      },
    ],
  });
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

export interface ReadStyOptions {
  /** Picks the app's sound for a keyboard voice; the track's voice is '' when it isn't given or finds none. */
  voiceFor?: (match: SoundMatch, part: PartId) => string | undefined;
}

export interface StyImport {
  style: Style;
  /** The file's flavor from its marker, or null when it has none. */
  sff: 'SFF1' | 'SFF2' | null;
  /** Each part's keyboard voice from the setup section. */
  voices: Partial<Record<PartId, SoundMatch>>;
  /** The CASM rules, or null when the file has none. */
  casm: CasmSegment[] | null;
  /** Things that were skipped or guessed, in plain English. */
  warnings: string[];
}

const NAME_TO_SECTION = new Map<string, SectionId>(SECTIONS.map((id) => [SECTION_NAMES[id].toLowerCase(), id]));
const PART_OF_CHANNEL = new Map<number, PartId>(PARTS.map((p) => [PART_CHANNEL[p], p]));

/**
 * Reads a Yamaha style file back into a style: tempo, time signature, each
 * part's voice and mix from the setup section, every section's notes, and
 * (when the file has CASM) the source chord and how each part follows chords.
 */
export function readSty(bytes: Uint8Array, options: ReadStyOptions = {}): StyImport {
  const file = readMidi(bytes);
  const warnings: string[] = [];
  // Format 1 style files are rare, but their tracks can be read as one.
  const events = file.tracks.length === 1 ? (file.tracks[0] ?? []) : sortEvents(file.tracks.flat());
  const conv = (t: number): number => Math.round((t * PPQ) / file.ppq);

  let name = '';
  let sff: StyImport['sff'] = null;
  let tempo = 120;
  let tempoSet = false;
  let beatsPerBar = 4;
  let beatUnit = 4;
  let sigSet = false;
  let endTick = 0;
  const starts: { id: SectionId | null; tick: number }[] = [];
  for (const e of events) {
    if (e.tick > endTick) endTick = e.tick;
    if (e.type !== 'meta') continue;
    if (e.meta === META.trackName && !name) name = decodeText(e.data).trim();
    else if (e.meta === META.tempo && !tempoSet && e.data.length >= 3) {
      const us = ((e.data[0] ?? 0) << 16) | ((e.data[1] ?? 0) << 8) | (e.data[2] ?? 0);
      if (us > 0) {
        tempo = microsecondsToTempo(us);
        tempoSet = true;
      }
    } else if (e.meta === META.timeSignature && !sigSet && e.data.length >= 2) {
      beatsPerBar = Math.max(1, e.data[0] ?? 4);
      beatUnit = 2 ** (e.data[1] ?? 2);
      sigSet = true;
    } else if (e.meta === META.marker) {
      const text = decodeText(e.data).trim();
      if (text === 'SFF1' || text === 'SFF2') sff = text;
      else if (text === 'SInt') starts.push({ id: null, tick: e.tick });
      else {
        const id = NAME_TO_SECTION.get(text.toLowerCase());
        // An unknown section (say, from a newer keyboard) still ends the one before it.
        starts.push({ id: id ?? null, tick: e.tick });
        if (!id) warnings.push(`Skipped the unknown section "${text}".`);
      }
    }
  }
  starts.sort((a, b) => a.tick - b.tick);

  // CASM: which source channel feeds which part, per section.
  const casmChunk = file.chunks.find((c) => c.id === 'CASM');
  const casm = casmChunk ? parseCasm(casmChunk.data) : null;
  if (!casm) warnings.push('The file has no CASM chunk; chord rules use each part’s usual setting.');
  const routeFor = (sectionName: string): Map<number, CasmChannel> => {
    const route = new Map<number, CasmChannel>();
    const seg = casm?.find((s) => s.sections.some((n) => n.toLowerCase() === sectionName.toLowerCase()));
    const taken = new Set<number>();
    for (const c of seg?.channels ?? []) {
      // When several source channels feed one part (chosen by chord in the keyboard), keep the first.
      if (taken.has(c.dest)) continue;
      taken.add(c.dest);
      route.set(c.source, c);
    }
    return route;
  };

  // Setup: the last bank / program / mix value before the first section, per channel.
  const firstSection = starts.find((s) => s.id !== null)?.tick ?? Infinity;
  const setup = new Map<number, { msb: number; lsb: number; program?: number; volume?: number; pan?: number; reverb?: number }>();
  for (const e of events) {
    if (e.tick >= firstSection) break;
    if (e.type !== 'controller' && e.type !== 'program') continue;
    const s = setup.get(e.channel) ?? { msb: 0, lsb: 0 };
    if (e.type === 'program') s.program = e.program;
    else if (e.controller === CC.bankMsb) s.msb = e.value;
    else if (e.controller === CC.bankLsb) s.lsb = e.value;
    else if (e.controller === CC.volume) s.volume = e.value;
    else if (e.controller === CC.pan) s.pan = e.value;
    else if (e.controller === CC.reverb) s.reverb = e.value;
    setup.set(e.channel, s);
  }

  // Drum Setup (XG NRPNs) in the setup, per channel.
  const drumSetups = readDrumSetup(events, firstSection);

  // Notes per section, per part.
  const sectionNotes = new Map<SectionId, { bars: number; notes: Map<PartId, Note[]> }>();
  const partsUsed = new Set<PartId>();
  const barModel = (beatsPerBar * PPQ * 4) / beatUnit;
  starts.forEach((s, i) => {
    if (!s.id) return;
    const from = s.tick;
    const to = starts[i + 1]?.tick ?? endTick;
    const lengthModel = conv(to) - conv(from);
    const route = routeFor(SECTION_NAMES[s.id]);
    const notes = new Map<PartId, Note[]>();
    const open = new Map<string, { start: number; velocity: number }[]>();
    const partOf = (channel: number): PartId | undefined => {
      if (casm && route.size > 0) {
        const c = route.get(channel);
        return c ? PART_OF_CHANNEL.get(c.dest) : undefined;
      }
      return PART_OF_CHANNEL.get(channel);
    };
    const close = (part: PartId, pitch: number, start: number, endAt: number, velocity: number) => {
      const st = conv(start) - conv(from);
      if (st < 0 || st >= lengthModel) return;
      const list = notes.get(part) ?? [];
      list.push({
        id: newId('n'),
        pitch,
        start: st,
        length: Math.max(1, Math.min(conv(endAt) - conv(from), lengthModel) - st),
        velocity: Math.max(1, velocity),
      });
      notes.set(part, list);
      partsUsed.add(part);
    };
    for (const e of events) {
      if (e.tick < from) continue;
      if (e.tick > to) break;
      if (e.type !== 'noteOn' && e.type !== 'noteOff') continue;
      const part = partOf(e.channel);
      if (!part) continue;
      const key = `${part}:${e.note}`;
      if (e.type === 'noteOn') {
        if (e.tick >= to) continue;
        const stack = open.get(key) ?? [];
        stack.push({ start: e.tick, velocity: e.velocity });
        open.set(key, stack);
      } else {
        const n = open.get(key)?.shift();
        if (n) close(part, e.note, n.start, e.tick, n.velocity);
      }
    }
    for (const [key, stack] of open) {
      const [part, pitch] = key.split(':') as [PartId, string];
      for (const n of stack) close(part, Number(pitch), n.start, to, n.velocity);
    }
    for (const list of notes.values()) list.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    sectionNotes.set(s.id, { bars: Math.max(1, Math.round(lengthModel / barModel)), notes });
  });

  // Tracks: every part with notes or a setup, in the keyboard's order.
  const source: Chord = { root: 0, type: 'maj7' };
  let sourceSet = false;
  const firstRules = new Map<PartId, CasmChannel>();
  for (const seg of casm ?? []) {
    for (const c of seg.channels) {
      const part = PART_OF_CHANNEL.get(c.dest);
      if (part && !firstRules.has(part)) firstRules.set(part, c);
      // The source chord comes from the first part that follows chords (drums are often written over plain C).
      if (!sourceSet && !c.sff2 && (c.ntt !== NTT.bypass || c.ntr !== NTR.rootFixed)) {
        source.root = c.root;
        source.type = CHORD_TYPES[c.chordType] ?? 'maj7';
        sourceSet = true;
      }
    }
  }
  if (!sourceSet) {
    const c = casm?.[0]?.channels.find((x) => x.chordType < CHORD_TYPES.length);
    if (c) {
      source.root = c.root;
      source.type = CHORD_TYPES[c.chordType] ?? 'maj7';
    }
  }

  const voices: Partial<Record<PartId, SoundMatch>> = {};
  const tracks: Track[] = [];
  for (const part of PARTS) {
    const s = setup.get(PART_CHANNEL[part]);
    if (!partsUsed.has(part) && s?.program === undefined) continue;
    const match: SoundMatch = { program: s?.program ?? 0, msb: s?.msb ?? 0, lsb: s?.lsb ?? 0 };
    voices[part] = match;
    const rules = firstRules.get(part);
    const follow = rules && !rules.sff2 ? rulesToFollow(rules.ntr, rules.ntt) : defaultFollow(part);
    tracks.push({
      id: newId('t'),
      part,
      name: PART_NAMES[part],
      voice: options.voiceFor?.(match, part) ?? '',
      follow,
      ...(rules && !rules.sff2 ? sffOf(rules) : {}),
      ...(follow === 'fixed' ? drumSetups.get(PART_CHANNEL[part]) : undefined),
      volume: s?.volume !== undefined ? Math.round((s.volume / 127) * 100) / 100 : 0.8,
      pan: s?.pan !== undefined ? ccToPan(s.pan) : 0,
      reverb: s?.reverb !== undefined ? Math.round((s.reverb / 127) * 100) / 100 : 0.2,
      mute: false,
      solo: false,
    });
  }
  const trackOf = new Map<PartId, Track>(tracks.map((t) => [t.part, t]));

  const sections: Partial<Record<SectionId, Section>> = {};
  for (const [id, sec] of sectionNotes) {
    const notes: Record<string, Note[]> = {};
    for (const t of tracks) notes[t.id] = [];
    for (const [part, list] of sec.notes) {
      const t = trackOf.get(part);
      if (t) notes[t.id] = list;
    }
    sections[id] = { bars: sec.bars, notes };
  }

  const now = Date.now();
  const style: Style = {
    v: 1,
    id: newId('s'),
    name: name && name !== 'SFF1' && name !== 'SFF2' ? name : 'Imported style',
    tempo,
    beatsPerBar,
    beatUnit,
    source,
    tracks,
    sections,
    keyboard: 'psr-sx720',
    notes: '',
    created: now,
    updated: now,
  };
  return { style, sff, voices, casm, warnings };
}
