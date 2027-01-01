// Where played notes come from (a keyboard plugged in by USB through Web
// MIDI, the computer's keys, the keys and pads on the screen) and where they
// go: below the split point (with the arranger on) they make the chord, above
// it they play the chosen part, which records them while recording. On Play
// live the keys go to the keyboard's own hands instead (play/live.ts): the
// Left voice and the chord below the split, Right 1 and 2 above it, held by
// the sustain pedal.

import type { Chord, Track } from '../model';
import { detectChord } from '../theory/chords';
import { transport } from './transport';
import { HAND_CHANNEL, Hands, handOf } from './live';
import { LiveArp } from './liveArp';
import { padRepeat, repeating } from './noteRepeat';
import { feedClock } from './follow';
import { midiMap } from './learnTargets';

/** Play live's hands, playing through the transport. */
export const hands = new Hands({
  note: (channel, voice, pitch, velocity) => transport.handNote(channel, voice, pitch, velocity),
  now: () => transport.ctx?.currentTime ?? 0,
  mix: (channel, m) => transport.handMix(channel, m),
  chord: () => transport.chord,
  setChord: (c) => transport.setChord(c),
  playing: () => transport.isPlaying(),
  start: () => syncStarter?.(),
  stop: () => transport.stop(),
});
let syncStarter: (() => void) | null = null;
/** What Sync Start starts (Play live sets it: the style from its Main). */
export function onSyncStart(f: (() => void) | null) {
  syncStarter = f;
}

// ---- The arpeggiator (play/liveArp.ts) -----------------------------------------

/** The part's arpeggiator when it is on (never on drums). */
function trackArpOn(t: Track | null | undefined) {
  return t && !t.part.startsWith('rhythm') && t.arp?.on ? t.arp : null;
}

/** The part being played's arpeggiator: its steps sound on that part (and record into it). */
export const trackArp = new LiveArp({
  now: () => transport.ctx?.currentTime ?? null,
  settings: () => trackArpOn(routing?.track()),
  clock: () => transport.arpClock(),
  tickSec: () => transport.styleTickSec(),
  play: (pitch, velocity, when, dur) => {
    const t = routing?.track();
    if (t) void transport.arpNote(t, pitch, velocity, when, dur);
  },
});

/** Play live's right-hand arpeggiator: its steps sound on Right 1 and Right 2. */
export const handsArp = new LiveArp({
  now: () => transport.ctx?.currentTime ?? null,
  settings: () => (hands.panel.arp?.on ? hands.panel.arp : null),
  clock: () => transport.arpClock(),
  tickSec: () => transport.styleTickSec(),
  play: (pitch, velocity, when, dur) => {
    for (const part of ['right1', 'right2'] as const) {
      const v = hands.panel[part];
      if (v.on) void transport.handNoteAt(HAND_CHANNEL[part], v.voice, pitch + 12 * v.octave, velocity, when, dur);
    }
  },
});

/** Keys that went to an arpeggiator, so their key-up goes there too. */
const toTrackArp = new Set<number>();
const toHandsArp = new Set<number>();
/** Drum keys held with note repeat on, so their key-up stops the repeats. */
const toRepeat = new Set<number>();

/** Settings changed on screen: Latch turned off lets go of what isn't held; the arpeggiator turned off stops. */
export function arpSettingsChanged() {
  if (!trackArpOn(routing?.track())) trackArp.allOff();
  else if (!routing?.track()?.arp?.latch) trackArp.unlatch();
  if (!hands.panel.arp?.on) handsArp.allOff();
  else if (!hands.panel.arp.latch) handsArp.unlatch();
}

/** Keys go to Play live's hands (while Play live is shown and nothing records). */
let handsOn = false;
export function setHandsOn(on: boolean) {
  if (!on && handsOn) {
    hands.allOff();
    handsArp.allOff();
  }
  handsOn = on;
}
const toHands = () => handsOn && transport.recTrack === null;

/** The next key pressed goes to `f` instead of playing (choosing the split point from the keys); null to stop waiting. */
let catcher: ((pitch: number) => void) | null = null;
export function catchNextKey(f: ((pitch: number) => void) | null) {
  catcher = f;
  emit();
}
export function catchingKey(): boolean {
  return catcher !== null;
}

/**
 * Something that takes the keys played instead of the arranger (Step Rec):
 * every key, from any keyboard, still sounds on the chosen part, and is also
 * handed to `down` and `up`. Null to stop.
 */
export interface NoteTap {
  down(pitch: number, velocity: number): void;
  up(pitch: number): void;
}
let tap: NoteTap | null = null;
const tapped = new Set<number>();
export function setNoteTap(t: NoteTap | null) {
  tap = t;
  if (!t) tapped.clear();
}

/**
 * Something that takes every key and control instead of the app (the Sound
 * Designer, while it is open): keys from any keyboard go only to it, with the
 * mod wheel, aftertouch and pitch bend. Null to stop.
 */
export interface NoteSink {
  down(pitch: number, velocity: number): void;
  up(pitch: number): void;
  /** Mod wheel and aftertouch 0-1, pitch bend -1..1. */
  control?(kind: 'modwheel' | 'aftertouch' | 'bend', value: number): void;
}
let sink: NoteSink | null = null;
export function setNoteSink(s: NoteSink | null) {
  sink = s;
}

export interface Routing {
  /** The part being played and recorded. */
  track(): Track | null;
  /** The arranger is on: the left hand makes the chords. */
  arranger(): boolean;
  /** Lowest key of the right hand. */
  split(): number;
}

let routing: Routing | null = null;
const chordKeys = new Set<number>();
const listeners = new Set<() => void>();
/** Keys sounding (for showing them on the screen). */
export const down = new Set<number>();

export function setRouting(r: Routing) {
  routing = r;
}

export function onKeys(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
function emit() {
  for (const l of listeners) l();
}

/** The chord the left hand holds (kept after the keys are let go, as a keyboard does). */
export function currentChord(): Chord {
  return transport.chord;
}

export function noteDown(pitch: number, velocity: number) {
  if (sink) {
    down.add(pitch);
    sink.down(pitch, velocity);
    emit();
    return;
  }
  if (catcher) {
    const f = catcher;
    catcher = null;
    f(pitch);
    emit();
    return;
  }
  const r = routing;
  if (!r) return;
  down.add(pitch);
  if (tap && !toHands()) {
    tapped.add(pitch);
    const t = r.track();
    if (t) void transport.keyDown(t, pitch, velocity);
    tap.down(pitch, velocity);
    emit();
    return;
  }
  if (toHands()) {
    if (hands.panel.arp?.on && handOf(pitch, hands.panel) === 'right') {
      toHandsArp.add(pitch);
      void transport.start().then(() => handsArp.down(pitch, velocity));
    } else hands.down(pitch, velocity);
    emit();
    return;
  }
  if (r.arranger() && pitch < r.split() && transport.recTrack === null) {
    chordKeys.add(pitch);
    const c = detectChord([...chordKeys], 'fingered') ?? (chordKeys.size === 1 ? { root: pitch % 12, type: 'maj' as const } : null);
    if (c) transport.setChord(c);
    emit();
    return;
  }
  const t = r.track();
  if (t && repeating(t)) {
    toRepeat.add(pitch);
    padRepeat.down(t, pitch, velocity);
  } else if (t && trackArpOn(t)) {
    toTrackArp.add(pitch);
    void transport.start().then(() => trackArp.down(pitch, velocity));
  } else if (t) void transport.keyDown(t, pitch, velocity);
  emit();
}

export function noteUp(pitch: number) {
  if (sink) {
    down.delete(pitch);
    sink.up(pitch);
    emit();
    return;
  }
  const r = routing;
  down.delete(pitch);
  if (toHandsArp.delete(pitch)) {
    void transport.start().then(() => handsArp.up(pitch));
    emit();
    return;
  }
  if (toRepeat.delete(pitch)) {
    padRepeat.up(pitch);
    emit();
    return;
  }
  if (toTrackArp.delete(pitch)) {
    void transport.start().then(() => trackArp.up(pitch));
    emit();
    return;
  }
  if (tapped.delete(pitch)) {
    const t = r?.track();
    if (t) transport.keyUp(t, pitch);
    tap?.up(pitch);
    emit();
    return;
  }
  if (toHands() || (handsOn && hands.keys().includes(pitch))) {
    hands.up(pitch);
    emit();
    return;
  }
  if (chordKeys.delete(pitch)) {
    emit();
    return;
  }
  const t = r?.track();
  if (t) transport.keyUp(t, pitch);
  emit();
}

/** Set a chord directly (the chord buttons). */
export function playChord(c: Chord) {
  if (handsOn) hands.chordButton(c);
  else transport.setChord(c);
  emit();
}

// ---- A keyboard plugged in (Web MIDI) ---------------------------------------

export type MidiStatus = 'unsupported' | 'off' | 'denied' | 'on';
let midiStatus: MidiStatus = typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator ? 'off' : 'unsupported';
let midiNames: string[] = [];

export function midi(): { status: MidiStatus; names: string[] } {
  return { status: midiStatus, names: midiNames };
}

/** One message from the input named `device`. */
export function onMessage(e: Pick<MIDIMessageEvent, 'data' | 'timeStamp'>, device = '') {
  const d = e.data;
  if (!d || d.length < 1) return;
  // Clock, Start, Stop, Continue and Song Position (followed when "Follow the keyboard" is on); other system messages (Active Sensing…): not used.
  if (d[0]! >= 0xf0) {
    feedClock(d, e.timeStamp || performance.now(), device);
    return;
  }
  // A control mapped with MIDI learn (or being learned) does that instead of playing.
  if (midiMap.handle(d, device)) {
    emit();
    return;
  }
  if (d.length < 2) return;
  const kind = d[0]! & 0xf0;
  const pitch = d[1]!;
  const vel = d[2] ?? 0;
  if (kind === 0x90 && vel > 0) noteDown(pitch, vel);
  else if (kind === 0x80 || (kind === 0x90 && vel === 0)) noteUp(pitch);
  else if (kind === 0xb0) {
    if (pitch === 1 && sink?.control) sink.control('modwheel', vel / 127);
    else controlChange(pitch, vel);
  } else if (kind === 0xd0) sink?.control?.('aftertouch', pitch / 127);
  else if (kind === 0xe0) sink?.control?.('bend', Math.max(-1, ((vel << 7) + pitch - 8192) / 8191));
  // The rest: not used.
}

/** A controller moved: the sustain pedal (CC 64; down from 64) holds Play live's right hand. */
export function controlChange(cc: number, value: number) {
  if (cc !== 64) return;
  hands.setPedal(value >= 64);
  emit();
}

/** Connect every keyboard plugged in now or later. */
export async function connectMidi(): Promise<MidiStatus> {
  if (midiStatus === 'unsupported') return midiStatus;
  try {
    const access = await navigator.requestMIDIAccess();
    const hook = () => {
      midiNames = [];
      access.inputs.forEach((input) => {
        input.onmidimessage = (e) => onMessage(e, input.name ?? '');
        if (input.name) midiNames.push(input.name);
      });
      emit();
    };
    access.onstatechange = hook;
    hook();
    midiStatus = 'on';
  } catch {
    // Refused by the player (or blocked for the site): "Allow the keyboard
    // again". Anything else (no prompt could be shown yet): ask again later.
    midiStatus = statusAfterFailure(await midiPermission());
  }
  emit();
  return midiStatus;
}

/** After a failed request: "denied" only when the player (or the site's settings) refused it. */
export function statusAfterFailure(permission: PermissionState): MidiStatus {
  return permission === 'denied' ? 'denied' : 'off';
}

/** The browser's answer about MIDI for this site ('prompt': not asked yet, or unknown). */
export async function midiPermission(): Promise<PermissionState> {
  try {
    const p = await navigator.permissions?.query({ name: 'midi' as PermissionName });
    return p?.state ?? 'prompt';
  } catch {
    return 'prompt';
  }
}

/**
 * Connect without asking when the site may use MIDI already (opening a page
 * never pops up a question; "Use my keyboard (USB)" asks).
 */
export async function connectMidiIfAllowed(): Promise<void> {
  if (midiStatus !== 'off') return;
  if ((await midiPermission()) === 'granted') await connectMidi();
}

// ---- The computer's keys ------------------------------------------------------

/** Two rows of the computer keyboard as a piano (as most music apps do). */
const KEYMAP: Record<string, number> = {
  KeyA: 0,
  KeyW: 1,
  KeyS: 2,
  KeyE: 3,
  KeyD: 4,
  KeyF: 5,
  KeyT: 6,
  KeyG: 7,
  KeyY: 8,
  KeyH: 9,
  KeyU: 10,
  KeyJ: 11,
  KeyK: 12,
  KeyO: 13,
  KeyL: 14,
  KeyP: 15,
  Semicolon: 16,
};

let octave = 5;
const typing = new Map<string, number>();

export function computerOctave() {
  return octave;
}

/** The computer key that plays note `pc` (0 = C … 11 = B) at the octave chosen now ("A", "W", …). */
export function computerKeyFor(pc: number): string {
  const off = ((Math.round(pc) % 12) + 12) % 12;
  const code = Object.keys(KEYMAP).find((c) => KEYMAP[c] === off) ?? '';
  return code === 'Semicolon' ? ';' : code.replace(/^Key/, '');
}

/** Handle a key of the computer keyboard; true when it was a note (or octave) key. */
export function computerKey(e: KeyboardEvent, isDown: boolean): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (isDown && (e.code === 'KeyZ' || e.code === 'KeyX')) {
    octave = Math.max(1, Math.min(8, octave + (e.code === 'KeyZ' ? -1 : 1)));
    emit();
    return true;
  }
  const off = KEYMAP[e.code];
  if (off === undefined) return false;
  if (isDown) {
    if (e.repeat || typing.has(e.code)) return true;
    const pitch = octave * 12 + off;
    typing.set(e.code, pitch);
    noteDown(pitch, 100);
  } else {
    const pitch = typing.get(e.code);
    typing.delete(e.code);
    if (pitch !== undefined) noteUp(pitch);
  }
  return true;
}
