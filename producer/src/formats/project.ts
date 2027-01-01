// Lumora Producer's own project file (.lumbeat): UTF-8 JSON
// `{ "app": "lumora-producer", "v": 1, "style": { … } }`.
//
// Reading never trusts the file. `repairStyle` rebuilds a clean style from
// whatever is there: missing fields get defaults, unknown sections and parts
// are dropped, numbers are clamped into range, and notes that can't be played
// are dropped, so a damaged, hand-edited or older file never crashes the app.
// The app's storage uses `repairStyle` on everything it loads, too.

import { repairStepOrder } from '../app/stepOrder';
import { cleanPlayer, type PlayerSettings } from '../app/players';
import { repairSmart } from '../theory/smartChord';
import {
  CHORD_TYPES,
  FINGERINGS,
  KEYBOARDS,
  OTS_COUNT,
  AUTO_PARAMS,
  PARTS,
  PART_NAMES,
  REGISTRATION_COUNT,
  RETRIGGERS,
  SECTIONS,
  defaultLivePanel,
  newId,
  sectionTicks,
} from '../model';
import { repairSong } from '../app/song';
import { fitSongToTracks, repairSongTracks } from '../app/songTracks';
import { repairArp } from '../theory/arp';
import { repairGroove } from '../theory/groove';
import { repairScaleLock } from '../theory/scales';
import { repairStarter } from '../app/reroll';
import { repairAudioTracks } from '../app/audioTracks';
import { repairPads } from '../app/multiPad';
import { readProjectAudio, type ProjectAudio } from '../store/audioStore';
import { migrateVoice, soundDef } from '../audio/bank';
import { repairDrumSetup } from '../audio/drumParams';
import { renameDuckSource, repairMixer, repairTrackFx } from '../audio/mixFx';
import { cleanLayer, MAX_LAYERS } from '../app/layers';
import { glideMs } from '../app/glide';
import { cleanFollow } from '../play/clipGrid';
import type {
  AutoPoint,
  Chord,
  ChordType,
  Fingering,
  Follow,
  FollowAction,
  KeyLayer,
  KeySound,
  KeyboardId,
  LivePanel,
  LiveSetup,
  LiveVoice,
  Note,
  OneTouch,
  PartId,
  Registration,
  Retrigger,
  Section,
  SectionId,
  Style,
  Track,
  TrackAutomation,
} from '../model';

export const PROJECT_APP = 'lumora-producer';
export const PROJECT_VERSION = 1;
export const PROJECT_EXTENSION = '.lumbeat';
export const PROJECT_MIME = 'application/json';

/**
 * The project file's bytes. `synths`: copies of the Sound Designer sounds
 * ("My sounds") the style uses, so it plays the same on another device
 * (store/stylePatches.ts); imported recordings stay on the device.
 * `audio`: the song's audio tracks' recordings and sound files
 * (store/audioStore.ts), so the song plays whole on another device.
 */
export function writeProject(style: Style, synths: readonly unknown[] = [], audio: readonly ProjectAudio[] = []): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({ app: PROJECT_APP, v: PROJECT_VERSION, style, ...(synths.length ? { synths } : {}), ...(audio.length ? { audio } : {}) }),
  );
}

/** A project file read: the style, and the made sounds it carries (unchecked: userPatches.ts repairs each when kept). */
export interface ProjectFile {
  style: Style;
  synths: unknown[];
  /** The audio tracks' audio it carries (checked for shape; the bytes are base64). */
  audio: ProjectAudio[];
}

/**
 * A style from a project file's bytes or text, repaired as needed. A bare
 * style object (no wrapper) is accepted too. Null when it isn't JSON or holds
 * nothing that looks like a style.
 */
export function readProject(input: Uint8Array | string): Style | null {
  return readProjectFile(input)?.style ?? null;
}

/** A project file's style and the made sounds that came with it (see readProject). */
export function readProjectFile(input: Uint8Array | string): ProjectFile | null {
  let text: string;
  try {
    text = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  } catch {
    return null;
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(parsed)) return null;
  // The made sounds: beside the style, or inside it (a style as the account keeps it).
  const synthsOf = (o: Record<string, unknown>) => (Array.isArray(o.synths) ? o.synths.slice(0, 256) : []);
  if ('style' in parsed && isObject(parsed.style)) {
    const style = repairStyle(parsed.style);
    const synths = synthsOf(parsed);
    return style && { style, synths: synths.length ? synths : synthsOf(parsed.style), audio: readProjectAudio(parsed.audio) };
  }
  // A bare style: only when it has something of a style in it.
  if ('tracks' in parsed || 'sections' in parsed) {
    const style = repairStyle(parsed);
    return style && { style, synths: synthsOf(parsed), audio: [] };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Repair
// ---------------------------------------------------------------------------

const FOLLOWS: readonly Follow[] = ['fixed', 'bass', 'chord', 'melody'];
const BEAT_UNITS = [1, 2, 4, 8, 16, 32];
/** Longest section, in bars (Yamaha's own limit is 255). */
export const MAX_BARS = 255;
/** Most tracks kept (eight parts, with room for doubles). */
const MAX_TRACKS = 64;
/** Keys that would change an object's prototype when used as an id. */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function num(x: unknown, fallback: number, min: number, max: number, integer = false): number {
  let n = typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? Number(x) : NaN;
  if (!Number.isFinite(n)) return fallback;
  if (integer) n = Math.round(n);
  return Math.min(max, Math.max(min, n));
}

function str(x: unknown, fallback: string, maxLength = 200): string {
  return typeof x === 'string' ? x.slice(0, maxLength) : fallback;
}

function bool(x: unknown): boolean {
  return x === true;
}

function safeId(x: unknown, used: Set<string>, prefix: string): string {
  let id = typeof x === 'string' ? x.trim().slice(0, 100) : '';
  if (!id || UNSAFE_KEYS.has(id) || used.has(id)) id = newId(prefix);
  used.add(id);
  return id;
}

function defaultFollow(part: PartId): Follow {
  if (part === 'rhythm1' || part === 'rhythm2') return 'fixed';
  if (part === 'bass') return 'bass';
  if (part === 'phrase1' || part === 'phrase2') return 'melody';
  return 'chord';
}

function repairChord(x: unknown): Chord {
  const c: Chord = { root: 0, type: 'maj7' };
  if (!isObject(x)) return c;
  c.root = (((num(x.root, 0, -1e6, 1e6, true) % 12) + 12) % 12) | 0;
  if (typeof x.type === 'string' && (CHORD_TYPES as readonly string[]).includes(x.type)) c.type = x.type as ChordType;
  if (x.bass !== undefined && x.bass !== null) {
    const b = num(x.bass, NaN, -1e6, 1e6, true);
    if (Number.isFinite(b)) c.bass = ((b % 12) + 12) % 12;
  }
  return c;
}

function repairTrack(x: unknown, used: Set<string>): Track | null {
  if (!isObject(x)) return null;
  if (typeof x.part !== 'string' || !(PARTS as readonly string[]).includes(x.part)) return null;
  const part = x.part as PartId;
  return {
    id: safeId(x.id, used, 't'),
    part,
    name: str(x.name, PART_NAMES[part], 60).trim() || PART_NAMES[part],
    voice: str(x.voice, '', 100),
    follow: typeof x.follow === 'string' && (FOLLOWS as readonly string[]).includes(x.follow) ? (x.follow as Follow) : defaultFollow(part),
    volume: num(x.volume, 0.8, 0, 1),
    pan: num(x.pan, 0, -1, 1),
    reverb: num(x.reverb, 0.2, 0, 1),
    mute: bool(x.mute),
    solo: bool(x.solo),
    ...(x.mixLock === true ? { mixLock: true } : {}),
    ...repairSff(x),
    ...repairKeySounds(x.keySounds, part),
    ...repairKeyLayers(x.keyLayers, part),
    ...repairGlide(x.glide, part),
    ...repairHelpers(x),
    ...repairFx(x.fx),
  };
}

/** The mixer's effects of a track (left out when it has none). */
function repairFx(x: unknown): Partial<Track> {
  const fx = repairTrackFx(x);
  return fx ? { fx } : {};
}

/**
 * A drum part's own sounds on single keys: kept for keys 0–127 that name a
 * key of a drum kit of the bank (a kit of an earlier version becomes the kit
 * that took its place); anything else is left out.
 */
function repairKeySounds(x: unknown, part: PartId): Partial<Track> {
  if (!isObject(x) || (part !== 'rhythm1' && part !== 'rhythm2')) return {};
  const out: Record<number, KeySound> = {};
  for (const [k, v] of Object.entries(x)) {
    const key = Number(k);
    if (!Number.isInteger(key) || key < 0 || key > 127 || !isObject(v) || typeof v.voice !== 'string') continue;
    const voice = migrateVoice(v.voice.trim().slice(0, 100));
    const pitch = v.pitch;
    if (!soundDef(voice)?.drums || typeof pitch !== 'number' || !Number.isInteger(pitch) || pitch < 0 || pitch > 127) continue;
    out[key] = { voice, pitch };
  }
  return Object.keys(out).length ? { keySounds: out } : {};
}

/** A drum part's layered keys: up to MAX_LAYERS sounds of drum kits on keys 0–127, values in range; anything else left out. */
function repairKeyLayers(x: unknown, part: PartId): Partial<Track> {
  if (!isObject(x) || (part !== 'rhythm1' && part !== 'rhythm2')) return {};
  const out: Record<number, KeyLayer[]> = {};
  for (const [k, v] of Object.entries(x)) {
    const key = Number(k);
    if (!Number.isInteger(key) || key < 0 || key > 127 || !Array.isArray(v)) continue;
    const list: KeyLayer[] = [];
    for (const l of v.slice(0, MAX_LAYERS)) {
      if (!isObject(l) || typeof l.voice !== 'string') continue;
      const voice = migrateVoice(l.voice.trim().slice(0, 100));
      const pitch = l.pitch;
      if (!soundDef(voice)?.drums || typeof pitch !== 'number' || !Number.isInteger(pitch) || pitch < 0 || pitch > 127) continue;
      list.push(cleanLayer({ voice, pitch, level: num(l.level, 1, 0, 1), tune: num(l.tune, 0, -24, 24), delay: num(l.delay, 0, 0, 100) }));
    }
    if (list.length) out[key] = list;
  }
  return Object.keys(out).length ? { keyLayers: out } : {};
}

/** A part's glide (never on drums), left out when missing. */
function repairGlide(x: unknown, part: PartId): Partial<Track> {
  if (!isObject(x) || part === 'rhythm1' || part === 'rhythm2') return {};
  return { glide: { on: bool(x.on), time: glideMs(num(x.time, NaN, 0, 100000)) } };
}

/** The musical helpers of a track (arpeggiator, groove), left out when missing. */
function repairHelpers(x: Record<string, unknown>): Partial<Track> {
  const arp = repairArp(x.arp);
  const groove = repairGroove(x.groove);
  const order = repairStepOrder(x.order);
  return { ...(arp ? { arp } : {}), ...(groove ? { groove } : {}), ...(order ? { order } : {}) };
}

/** The Style Creator's optional SFF settings of a track (left out when missing or invalid). */
function repairSff(x: Record<string, unknown>): Partial<Track> {
  const out: Partial<Track> = {};
  const int = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : undefined);
  const hk = int(x.highKey, 11);
  if (hk !== undefined) out.highKey = hk;
  const lo = int(x.noteLow, 127);
  const hi = int(x.noteHigh, 127);
  if (lo !== undefined) out.noteLow = lo;
  if (hi !== undefined) out.noteHigh = lo !== undefined ? Math.max(lo, hi) : hi;
  if (typeof x.rtr === 'string' && (RETRIGGERS as readonly string[]).includes(x.rtr)) out.rtr = x.rtr as Retrigger;
  if (isObject(x.drumLevel)) {
    const levels: Record<string, number> = {};
    for (const [k, v] of Object.entries(x.drumLevel)) {
      const key = Number(k);
      const level = int(v, 127);
      if (Number.isInteger(key) && key >= 0 && key <= 127 && level !== undefined) levels[key] = level;
    }
    if (Object.keys(levels).length) out.drumLevel = levels;
  }
  const setup = repairDrumSetup(x.drumSetup);
  if (setup) out.drumSetup = setup;
  return out;
}

function repairNotes(x: unknown, sectionLength: number): Note[] {
  if (!Array.isArray(x)) return [];
  const used = new Set<string>();
  const out: Note[] = [];
  for (const n of x) {
    if (!isObject(n)) continue;
    const pitch = num(n.pitch, NaN, 0, 127, true);
    const start = num(n.start, NaN, 0, Number.MAX_SAFE_INTEGER, true);
    if (!Number.isFinite(pitch) || !Number.isFinite(start)) continue;
    if (start >= sectionLength) continue;
    out.push({
      id: safeId(n.id, used, 'n'),
      pitch,
      start,
      length: num(n.length, 120, 1, sectionLength, true),
      velocity: num(n.velocity, 100, 1, 127, true),
      ...(typeof n.slide === 'number' && n.slide > 0 ? { slide: glideMs(n.slide) } : {}),
    });
  }
  return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** Most points kept in one lane. */
const MAX_POINTS = 4096;

/** A section's automation lanes (optional: none, or nothing usable, gives undefined). */
function repairAutomation(x: unknown, noteKey: Map<string, string>, tracks: readonly Track[], length: number): Record<string, TrackAutomation> | undefined {
  if (!isObject(x)) return undefined;
  const out: Record<string, TrackAutomation> = {};
  for (const t of tracks) {
    const key = noteKey.get(t.id);
    const lanes = key !== undefined && Object.prototype.hasOwnProperty.call(x, key) ? x[key] : undefined;
    if (!isObject(lanes)) continue;
    const own: TrackAutomation = {};
    for (const param of AUTO_PARAMS) {
      const list = lanes[param];
      if (!Array.isArray(list)) continue;
      const points: AutoPoint[] = [];
      for (const p of list.slice(0, MAX_POINTS)) {
        if (!isObject(p)) continue;
        const tick = num(p.tick, NaN, 0, length, true);
        const value = num(p.value, NaN, 0, 1);
        if (!Number.isFinite(tick) || !Number.isFinite(value)) continue;
        const curve = num(p.curve, 0, -1, 1);
        points.push(curve ? { tick, value, curve } : { tick, value });
      }
      points.sort((a, b) => a.tick - b.tick);
      if (points.length) own[param] = points;
    }
    if (Object.keys(own).length) out[t.id] = own;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * A clean, valid style from anything (a parsed file, a stored record). Null
 * only when `x` isn't an object at all.
 */
export function repairStyle(x: unknown): Style | null {
  if (!isObject(x)) return null;
  const now = Date.now();
  const beatsPerBar = num(x.beatsPerBar, 4, 1, 16, true);
  const unit = num(x.beatUnit, 4, 1, 32, true);
  const beatUnit = BEAT_UNITS.includes(unit) ? unit : 4;

  const trackIds = new Set<string>();
  const tracks: Track[] = [];
  // Each kept track's key in the file's notes (none for a track whose id had to be replaced).
  const noteKey = new Map<string, string>();
  const renamed = new Map<string, string>();
  if (Array.isArray(x.tracks)) {
    for (const t of x.tracks) {
      if (tracks.length >= MAX_TRACKS) break;
      const r = repairTrack(t, trackIds);
      if (!r) continue;
      tracks.push(r);
      if (isObject(t) && typeof t.id === 'string' && t.id.trim() === r.id) noteKey.set(r.id, t.id);
      else if (isObject(t) && typeof t.id === 'string') renamed.set(t.id.trim(), r.id);
    }
  }
  // A sidechain naming a track whose id had to change follows it (unless another track kept that id).
  for (const t of tracks) renamed.delete(t.id);
  if (renamed.size) for (let i = 0; i < tracks.length; i++) if (tracks[i]!.fx) tracks[i] = { ...tracks[i]!, fx: renameDuckSource(tracks[i]!.fx, renamed) };

  const sections: Partial<Record<SectionId, Section>> = {};
  if (isObject(x.sections)) {
    for (const id of SECTIONS) {
      if (!Object.prototype.hasOwnProperty.call(x.sections, id)) continue;
      const s = x.sections[id];
      if (!isObject(s)) continue;
      const bars = num(s.bars, 4, 1, MAX_BARS, true);
      const length = sectionTicks({ beatsPerBar, beatUnit }, { bars, notes: {} });
      const notesIn = isObject(s.notes) ? s.notes : {};
      const notes: Record<string, Note[]> = {};
      for (const t of tracks) {
        const key = noteKey.get(t.id);
        const own = key !== undefined && Object.prototype.hasOwnProperty.call(notesIn, key) ? notesIn[key] : undefined;
        notes[t.id] = repairNotes(own, length);
      }
      const automation = repairAutomation(s.automation, noteKey, tracks, length);
      sections[id] = automation ? { bars, notes, automation } : { bars, notes };
      // Session players: kept for the tracks kept (app/players.ts makes the settings safe).
      if (isObject(s.players)) {
        const players: Record<string, PlayerSettings> = {};
        for (const t of tracks) {
          const key = noteKey.get(t.id);
          const p = key !== undefined && Object.prototype.hasOwnProperty.call(s.players, key) ? cleanPlayer(s.players[key]) : null;
          if (p) players[t.id] = p;
        }
        if (Object.keys(players).length) sections[id]!.players = players;
      }
      // The clip grid's follow actions (none in projects made before them).
      const follow = cleanFollow(s.follow);
      if (follow) sections[id]!.follow = follow;
      if (isObject(s.clipFollow)) {
        const clipFollow: Record<string, FollowAction> = {};
        for (const t of tracks) {
          const key = noteKey.get(t.id);
          const f = key !== undefined && Object.prototype.hasOwnProperty.call(s.clipFollow, key) ? cleanFollow(s.clipFollow[key]) : null;
          if (f) clipFollow[t.id] = f;
        }
        if (Object.keys(clipFollow).length) sections[id]!.clipFollow = clipFollow;
      }
    }
  }

  const keyboard: KeyboardId =
    typeof x.keyboard === 'string' && Object.prototype.hasOwnProperty.call(KEYBOARDS, x.keyboard) ? (x.keyboard as KeyboardId) : 'psr-sx720';
  const created = num(x.created, now, 0, 8.64e15, true);
  // The song (Song mode) is optional: styles from before it have none.
  const song0 = repairSong(x.song);
  // The song's rows of notes played by hand (a Jam), and its lanes and played notes kept to the tracks there are.
  const songTracksRead = repairSongTracks(x.songTracks, trackIds);
  const songTracks = songTracksRead?.tracks;
  const song = song0 && fitSongToTracks(song0, tracks, songTracks ?? [], renamed, songTracksRead?.renamed);
  // Play live's panel is optional too.
  const live = repairLive(x.live);
  // The style's groove and Scale lock are optional as well.
  const groove = repairGroove(x.groove);
  const scale = repairScaleLock(x.scale);
  // Song mode's audio tracks are optional too (the audio itself travels beside the style: see writeProject).
  const audioTracks = repairAudioTracks(x.audioTracks);
  // The mixer's shared delay and master section are optional too.
  const mixer = repairMixer(x.mixer);
  // A song starter's brief (Describe a beat, templates) is optional too.
  const starter = repairStarter(x.starter);
  // The Multi Pad bank is optional too.
  const pads = repairPads(x.pads);
  return {
    v: 1,
    id: safeId(x.id, new Set(), 's'),
    name: str(x.name, '', 100).trim() || 'Untitled style',
    tempo: num(x.tempo, 120, 20, 400),
    beatsPerBar,
    beatUnit,
    source: repairChord(x.source),
    tracks,
    sections,
    keyboard,
    notes: str(x.notes, '', 10_000),
    created,
    updated: num(x.updated, created, 0, 8.64e15, true),
    ...(song ? { song } : {}),
    ...(live ? { live } : {}),
    ...(groove ? { groove } : {}),
    ...(scale ? { scale } : {}),
    ...(audioTracks?.length ? { audioTracks } : {}),
    ...(songTracks?.length ? { songTracks } : {}),
    ...(mixer ? { mixer } : {}),
    ...(starter ? { starter } : {}),
    ...(pads ? { pads } : {}),
  };
}

// ---- Play live -------------------------------------------------------------

/** A hand voice: `fallback`'s values for whatever is missing or out of range. */
function repairLiveVoice(x: unknown, fallback: LiveVoice): LiveVoice {
  if (!isObject(x)) return { ...fallback };
  const voice = typeof x.voice === 'string' && x.voice.trim() ? migrateVoice(x.voice.trim().slice(0, 100)) : fallback.voice;
  return {
    on: typeof x.on === 'boolean' ? x.on : fallback.on,
    voice: soundDef(voice) ? voice : fallback.voice,
    volume: num(x.volume, fallback.volume, 0, 1),
    octave: num(x.octave, 0, -2, 2, true),
  };
}

function repairPanel(x: unknown): LivePanel {
  const d = defaultLivePanel();
  if (!isObject(x)) return d;
  return {
    right1: repairLiveVoice(x.right1, d.right1),
    right2: repairLiveVoice(x.right2, d.right2),
    left: repairLiveVoice(x.left, d.left),
    // The split stays where a left hand can play: C0 … C6 (Yamaha's names: C−1 … C5).
    split: num(x.split, d.split, 12, 84, true),
    fullKeyboard: bool(x.fullKeyboard),
    fingering: typeof x.fingering === 'string' && (FINGERINGS as readonly string[]).includes(x.fingering) ? (x.fingering as Fingering) : d.fingering,
    otsLink: bool(x.otsLink),
    ...(repairArp(x.arp) ? { arp: repairArp(x.arp) } : {}),
    ...(repairSmart(x.smartChord) ? { smartChord: repairSmart(x.smartChord) } : {}),
  };
}

function repairOts(x: unknown): OneTouch | null {
  if (!isObject(x)) return null;
  const d = defaultLivePanel();
  return { right1: repairLiveVoice(x.right1, d.right1), right2: repairLiveVoice(x.right2, d.right2), left: repairLiveVoice(x.left, d.left) };
}

function repairRegistration(x: unknown): Registration | null {
  if (!isObject(x)) return null;
  const section = typeof x.section === 'string' && (SECTIONS as readonly string[]).includes(x.section) ? (x.section as SectionId) : 'mainA';
  return { panel: repairPanel(x.panel), tempo: num(x.tempo, 120, 20, 400), section };
}

/** A fixed-length list: `n` slots, each repaired (null where empty or broken). */
function slots<T>(x: unknown, n: number, repair: (v: unknown) => T | null): (T | null)[] {
  const list = Array.isArray(x) ? x : [];
  return Array.from({ length: n }, (_, i) => repair(list[i]));
}

/** Play live's setup of a style, or undefined when it has none (styles made before it). */
export function repairLive(x: unknown): LiveSetup | undefined {
  if (!isObject(x)) return undefined;
  return {
    panel: repairPanel(x.panel),
    ots: slots(x.ots, OTS_COUNT, repairOts),
    registrations: slots(x.registrations, REGISTRATION_COUNT, repairRegistration),
  };
}
