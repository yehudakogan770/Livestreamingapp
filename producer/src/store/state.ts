// The open style and what the screen shows, with undo and redo. Every change
// goes through `change()`, which keeps the version before it and saves the
// style to the library a moment later.

import { useSyncExternalStore } from 'react';
import type { KeyLayer, KeySound, LivePanel, LiveSetup, Note, PartId, Section, SectionId, Style, Track } from '../model';
import { PARTS, PART_NAMES, barTicks, liveSetupOf, newId } from '../model';
import { resizeSection } from '../app/sectionLength';
import { saveStyle } from './library';
import { migrateVoice } from '../audio/bank';
import { NEEDS_INTERNET } from '../audio/needed';
import { transport } from '../play/transport';
import { withLayers } from '../app/layers';

export type View = 'create' | 'keyboard' | 'song' | 'live' | 'library';
export type Panel = 'keys' | 'drums' | 'guitar' | 'chords';

export interface UiState {
  view: View;
  section: SectionId;
  /** The track being edited (piano roll) and recorded. */
  track: string | null;
  panel: Panel;
  /** Recording: armed waits for Play; counting in; recording. */
  rec: 'off' | 'armed' | 'counting' | 'on';
  /** Notes kept while recording (overdub) or replaced each pass. */
  overdub: boolean;
  /** Bars of the loop being recorded (the section's length). */
  metronome: boolean;
  countIn: boolean;
  /** Grid for drawing and for tidying recordings, in ticks (0: off). */
  grid: number;
  /** Keys below this play chords (the keyboard's split point). */
  split: number;
  /** The arranger is on: the left hand (below the split) makes the chords. */
  arranger: boolean;
  /** Recorded notes are moved onto the grid. */
  tidy: boolean;
  /** Where saving stands. */
  saved: 'saved' | 'saving' | 'failed';
  /** A message shown for a few seconds. */
  toast: string | null;
}

export interface AppState {
  style: Style | null;
  ui: UiState;
  canUndo: boolean;
  canRedo: boolean;
}

const UNDO_LIMIT = 200;

let style: Style | null = null;
let ui: UiState = {
  view: 'library',
  section: 'mainA',
  track: null,
  panel: 'keys',
  rec: 'off',
  overdub: true,
  metronome: true,
  countIn: true,
  grid: 120,
  split: 54,
  arranger: false,
  tidy: true,
  saved: 'saved',
  toast: null,
};
let past: Style[] = [];
let future: Style[] = [];
let snapshot: AppState = { style, ui, canUndo: false, canRedo: false };
const listeners = new Set<() => void>();

function emit() {
  snapshot = { style, ui, canUndo: past.length > 0, canRedo: future.length > 0 };
  for (const l of listeners) l();
}

export function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getState(): AppState {
  return snapshot;
}

export function useApp(): AppState {
  return useSyncExternalStore(subscribe, getState, getState);
}

export function setUi(patch: Partial<UiState>) {
  ui = { ...ui, ...patch };
  emit();
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(message: string) {
  clearTimeout(toastTimer);
  setUi({ toast: message });
  toastTimer = setTimeout(() => setUi({ toast: null }), 3200);
}

// Sounds that could not be loaded for playing (no internet, never kept here): say so.
transport.onSoundsMissing = () => toast(NEEDS_INTERNET);

// ---- Saving ---------------------------------------------------------------

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let pending: Style | null = null;

function scheduleSave() {
  pending = style;
  if (ui.saved !== 'saving') setUi({ saved: 'saving' });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flush(), 600);
}

/** Save now (also when the page is hidden or closed). */
export async function flush(): Promise<void> {
  clearTimeout(saveTimer);
  const s = pending;
  pending = null;
  if (!s) return;
  try {
    await saveStyle(s);
    if (!pending) setUi({ saved: 'saved' });
  } catch {
    pending = pending ?? s;
    setUi({ saved: 'failed' });
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => void flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush();
  });
}

// ---- Opening and changing ------------------------------------------------

/** Show `s` (from the library or a file). */
/** Sounds of earlier versions (made by synthesis) swapped for the recorded ones that replace them. */
function withRecordedSounds(s: Style): Style {
  if (s.tracks.every((t) => migrateVoice(t.voice) === t.voice)) return s;
  return { ...s, tracks: s.tracks.map((t) => ({ ...t, voice: migrateVoice(t.voice) })) };
}

export function openStyle(s: Style) {
  void flush();
  s = withRecordedSounds(s);
  style = s;
  past = [];
  future = [];
  const firstSection = (Object.keys(s.sections)[0] as SectionId | undefined) ?? 'mainA';
  ui = {
    ...ui,
    view: 'create',
    section: s.sections.mainA ? 'mainA' : firstSection,
    track: s.tracks[0]?.id ?? null,
    rec: 'off',
  };
  emit();
}

/**
 * A newer version of the open style came from another device: show it, if
 * nothing changed here since the one with `expected` as its time (undo brings
 * back the one before). Returns false if it was not shown.
 */
export function replaceOpen(s: Style, expected: number): boolean {
  if (!style || style.id !== s.id || style.updated !== expected || pending) return false;
  s = withRecordedSounds(s);
  past.push(style);
  if (past.length > UNDO_LIMIT) past.shift();
  future = [];
  lastMerge = null;
  style = s;
  if (!s.sections[ui.section]) ui = { ...ui, section: (Object.keys(s.sections)[0] as SectionId | undefined) ?? 'mainA' };
  if (ui.track && !s.tracks.some((t) => t.id === ui.track)) ui = { ...ui, track: s.tracks[0]?.id ?? null };
  emit();
  return true;
}

export function closeStyle() {
  void flush();
  style = null;
  past = [];
  future = [];
  ui = { ...ui, view: 'library', rec: 'off' };
  emit();
}

/**
 * Change the open style. `merge` (a key): changes in a row with the same key
 * become one undo step (a slider being dragged, a recording pass).
 */
let lastMerge: { key: string; time: number } | null = null;
export function change(fn: (s: Style) => Style, merge?: string) {
  if (!style) return;
  const next = fn(style);
  if (next === style) return;
  const now = Date.now();
  const merging = merge && lastMerge?.key === merge && now - lastMerge.time < 1500;
  if (!merging) {
    past.push(style);
    if (past.length > UNDO_LIMIT) past.shift();
  }
  lastMerge = merge ? { key: merge, time: now } : null;
  future = [];
  style = { ...next, updated: now };
  scheduleSave();
  emit();
}

export function undo() {
  const prev = past.pop();
  if (!prev || !style) return;
  future.push(style);
  style = { ...prev, updated: Date.now() };
  lastMerge = null;
  scheduleSave();
  emit();
}

export function redo() {
  const next = future.pop();
  if (!next || !style) return;
  past.push(style);
  style = { ...next, updated: Date.now() };
  lastMerge = null;
  scheduleSave();
  emit();
}

// ---- Common changes -------------------------------------------------------

export function setNotes(section: SectionId, track: string, fn: (notes: Note[]) => Note[], merge?: string) {
  change((s) => {
    const sec = s.sections[section];
    if (!sec) return s;
    const notes = fn(sec.notes[track] ?? []);
    return { ...s, sections: { ...s.sections, [section]: { ...sec, notes: { ...sec.notes, [track]: notes } } } };
  }, merge);
}

export function setTrack(id: string, patch: Partial<Track>, merge?: string) {
  change((s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }), merge);
}

/**
 * Drum key `key` of track `id` plays `sound` (a key of any kit); null, or the
 * track's own kit on the same key, gives the key back to the kit.
 */
export function setKeySound(id: string, key: number, sound: KeySound | null) {
  change((s) => ({
    ...s,
    tracks: s.tracks.map((t) => {
      if (t.id !== id) return t;
      const map = { ...(t.keySounds ?? {}) };
      if (!sound || (migrateVoice(sound.voice) === migrateVoice(t.voice) && sound.pitch === key)) delete map[key];
      else map[key] = { voice: sound.voice, pitch: sound.pitch };
      const { keySounds: _k, ...rest } = t;
      return Object.keys(map).length ? { ...rest, keySounds: map } : rest;
    }),
  }));
}

/** Drum key `key` of track `id` layers `layers` over its own sound (none: the key plain again). Changes with the same `merge` are one undo step. */
export function setKeyLayers(id: string, key: number, layers: readonly KeyLayer[], merge?: string) {
  change(
    (s) => ({
      ...s,
      tracks: s.tracks.map((t) => {
        if (t.id !== id) return t;
        const map = withLayers(t, key, layers);
        const { keyLayers: _l, ...rest } = t;
        return map ? { ...rest, keyLayers: map } : rest;
      }),
    }),
    merge,
  );
}

/** Add a section (empty, or a copy of another). */
export function addSection(id: SectionId, bars: number, copyFrom?: SectionId) {
  change((s) => {
    const src = copyFrom ? s.sections[copyFrom] : undefined;
    const notes: Record<string, Note[]> = {};
    if (src) for (const [t, ns] of Object.entries(src.notes)) notes[t] = ns.map((n) => ({ ...n, id: newId('n') }));
    // Its automation comes along too (lanes are per section, like the notes).
    const automation = src?.automation ? (JSON.parse(JSON.stringify(src.automation)) as Section['automation']) : undefined;
    return { ...s, sections: { ...s.sections, [id]: { bars: src?.bars ?? bars, notes, ...(automation ? { automation } : {}) } } };
  });
}

export function removeSection(id: SectionId) {
  change((s) => {
    const sections = { ...s.sections };
    delete sections[id];
    return { ...s, sections };
  });
}

export function setBars(id: SectionId, bars: number) {
  change((s) => {
    const sec = s.sections[id];
    if (!sec) return s;
    return { ...s, sections: { ...s.sections, [id]: resizeSection(sec, bars, barTicks(s)) } };
  });
}

// ---- Play live's panel ------------------------------------------------------

/** Change the open style's Play live setup (made from the defaults the first time). */
export function setLive(fn: (l: LiveSetup) => LiveSetup, merge?: string) {
  change((s) => {
    const before = liveSetupOf(s);
    const after = fn(before);
    return after === before && s.live ? s : { ...s, live: after };
  }, merge);
}

/** Change Play live's panel (a voice, the split, the fingering…). */
export function setLivePanel(patch: Partial<LivePanel>, merge?: string) {
  setLive((l) => ({ ...l, panel: { ...l.panel, ...patch } }), merge);
}

/** The tracks a new style starts with: one for each of the eight parts. */
export function defaultTracks(): Track[] {
  const voices: Record<PartId, string> = {
    rhythm1: 's-pro-kit',
    rhythm2: 's-pro-kit',
    bass: 's-pro-bass-finger',
    chord1: 's-pro-grand',
    chord2: 's-guitar-steel',
    pad: 's-pro-strings',
    phrase1: 's-pro-brass',
    phrase2: 's-lead-saw',
  };
  const follow = {
    rhythm1: 'fixed',
    rhythm2: 'fixed',
    bass: 'bass',
    chord1: 'chord',
    chord2: 'chord',
    pad: 'chord',
    phrase1: 'melody',
    phrase2: 'melody',
  } as const;
  return PARTS.map((part) => ({
    id: newId('t'),
    part,
    name: PART_NAMES[part],
    voice: voices[part],
    follow: follow[part],
    volume: part === 'pad' ? 0.55 : 0.8,
    pan: 0,
    reverb: part.startsWith('rhythm') ? 0.08 : 0.22,
    mute: false,
    solo: false,
  }));
}
