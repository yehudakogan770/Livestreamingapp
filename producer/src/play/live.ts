// Play live's hands, as on an arranger keyboard: keys up to the split point
// make the chord (and play the Left voice), keys above it play Right 1 and
// Right 2 layered; the sustain pedal (or the Sustain button) holds the right
// hand; Sync Start starts the style on the first chord and Sync Stop stops it
// when the left hand lets go.
//
// The keys come from play/input.ts (a keyboard plugged in, the computer's
// keys, the keys on the screen); the sounds go out through the transport,
// on a channel of their own for each hand voice, mixed like a track.

import type { Chord, LivePanel, LivePart } from '../model';
import { LIVE_PARTS, defaultLivePanel } from '../model';
import type { NoteHandle, TrackMix } from '../audio/types';
import { readChord } from '../theory/fingering';

/** The engine channel each hand voice plays through (names no track uses). */
export const HAND_CHANNEL: Record<LivePart, string> = {
  right1: '__live-right1',
  right2: '__live-right2',
  left: '__live-left',
};

/** Reverb on the hand voices (as a keyboard's default panel). */
const HAND_REVERB = 0.2;

/** The engine's mix for a hand voice. */
export function handMix(v: LivePanel[LivePart]): TrackMix {
  return { volume: v.volume, pan: 0, reverb: HAND_REVERB, mute: !v.on };
}

/** Which hand a key belongs to: up to the split (that key included) is the left hand, unless the keyboard is not split. */
export function handOf(pitch: number, panel: Pick<LivePanel, 'split' | 'fullKeyboard'>): 'left' | 'right' {
  return !panel.fullKeyboard && pitch <= panel.split ? 'left' : 'right';
}

/** The chord is read from the left hand (or from every key, with AI Full Keyboard); none with Full Keyboard. */
export function readsChords(panel: Pick<LivePanel, 'fullKeyboard' | 'fingering'>): boolean {
  return panel.fingering === 'ai-full-keyboard' || !panel.fullKeyboard;
}

/** Sync Stop needs a left hand to let go: not with Full Keyboard or AI Full Keyboard (as on the keyboard). */
export function canSyncStop(panel: Pick<LivePanel, 'fullKeyboard' | 'fingering'>): boolean {
  return !panel.fullKeyboard && panel.fingering !== 'ai-full-keyboard';
}

/** Yamaha's note names (middle C, MIDI 60, is C3), as the keyboard's own screen shows them. */
export function yamahaName(pitch: number): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return `${names[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 2}`;
}

/** What the hands need from the rest of the app (the transport, in the app; fakes in the tests). */
export interface HandsOutput {
  /** Start a note of a hand voice now. */
  note(channel: string, voice: string, pitch: number, velocity: number): Promise<NoteHandle> | NoteHandle;
  /** The audio clock now (seconds), for stopping notes. */
  now(): number;
  mix(channel: string, mix: TrackMix): void;
  chord(): Chord;
  setChord(c: Chord): void;
  playing(): boolean;
  /** Sync Start: start the style (from its Main). */
  start(): void;
  /** Sync Stop: stop the style. */
  stop(): void;
}

type Sound = Promise<NoteHandle> | NoteHandle;

export class Hands {
  panel: LivePanel = defaultLivePanel();
  /** Sync Start: the style waits for the first chord (or, with no split, the first key). */
  syncStart = false;
  /** Sync Stop: the style plays while the left hand holds a chord; letting go stops it (and the next chord starts it). */
  syncStop = false;
  /** The Sustain button on the screen (the pedal works as well). */
  sustainButton = false;
  private pedal = false;
  /** Keys held, and the notes each sounds. */
  private held = new Map<number, Sound[]>();
  /** Right-hand notes let go while the sustain holds them, by key. */
  private sustained = new Map<number, Sound[]>();
  private listeners = new Set<() => void>();

  constructor(private out: HandsOutput) {}

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit() {
    for (const l of this.listeners) l();
  }

  /** Use `panel` (the style's): the hand voices' mixes follow it. */
  setPanel(panel: LivePanel) {
    this.panel = panel;
    for (const part of LIVE_PARTS) this.out.mix(HAND_CHANNEL[part], handMix(panel[part]));
    if (!canSyncStop(panel) && this.syncStop) this.syncStop = false;
  }

  /** The sustain pedal is down, or the Sustain button is on. */
  sustaining(): boolean {
    return this.pedal || this.sustainButton;
  }

  /** The sustain pedal (MIDI CC 64): down holds the right hand; up lets go of what it held. */
  setPedal(down: boolean) {
    if (down === this.pedal) return;
    this.pedal = down;
    if (!this.sustaining()) this.releaseSustained();
    this.emit();
  }

  setSustainButton(on: boolean) {
    this.sustainButton = on;
    if (!this.sustaining()) this.releaseSustained();
    this.emit();
  }

  setSyncStart(on: boolean) {
    this.syncStart = on;
    this.emit();
  }

  setSyncStop(on: boolean) {
    this.syncStop = on && canSyncStop(this.panel);
    this.emit();
  }

  /** Keys held now (lowest first). */
  keys(): number[] {
    return [...this.held.keys()].sort((a, b) => a - b);
  }

  /** The keys the chord is read from. */
  private chordKeys(): number[] {
    if (!readsChords(this.panel)) return [];
    const all = this.keys();
    return this.panel.fingering === 'ai-full-keyboard' ? all : all.filter((p) => handOf(p, this.panel) === 'left');
  }

  down(pitch: number, velocity: number) {
    this.stopSounds(this.held.get(pitch));
    // A key played again while the sustain holds it: the held note gives way.
    this.stopSounds(this.sustained.get(pitch));
    this.sustained.delete(pitch);
    const hand = handOf(pitch, this.panel);
    const parts: LivePart[] = hand === 'left' ? ['left'] : ['right1', 'right2'];
    const sounds: Sound[] = [];
    for (const part of parts) {
      const v = this.panel[part];
      if (!v.on) continue;
      sounds.push(this.out.note(HAND_CHANNEL[part], v.voice, pitch + 12 * v.octave, velocity));
    }
    this.held.set(pitch, sounds);

    const chordKey = readsChords(this.panel) && (this.panel.fingering === 'ai-full-keyboard' || hand === 'left');
    if (chordKey) {
      const c = readChord(this.chordKeys(), this.panel.fingering, this.out.chord(), this.panel.smartChord);
      if (c) {
        this.out.setChord(c);
        this.syncStartNow();
      }
    } else if (!readsChords(this.panel)) {
      // No split (the keyboard's ACMP off): any key starts a style waiting for Sync Start.
      this.syncStartNow();
    }
    this.emit();
  }

  up(pitch: number) {
    const sounds = this.held.get(pitch);
    if (!sounds) return;
    this.held.delete(pitch);
    const hand = handOf(pitch, this.panel);
    if (hand === 'right' && this.sustaining()) this.sustained.set(pitch, [...(this.sustained.get(pitch) ?? []), ...sounds]);
    else this.stopSounds(sounds);
    if (hand === 'left' && this.syncStop && canSyncStop(this.panel) && this.out.playing() && this.chordKeys().length === 0) {
      this.out.stop();
    }
    this.emit();
  }

  /** Let go of every key and every held note (leaving Live, the panic button). */
  allOff() {
    for (const s of this.held.values()) this.stopSounds(s);
    this.held.clear();
    this.releaseSustained();
    this.pedal = false;
    this.emit();
  }

  /** A chord from the chord buttons: as a chord played, it starts a style waiting for Sync Start. */
  chordButton(c: Chord) {
    this.out.setChord(c);
    this.syncStartNow();
    this.emit();
  }

  private syncStartNow() {
    const waiting = this.syncStart || this.syncStop;
    if (!waiting || this.out.playing()) return;
    this.syncStart = false;
    this.out.start();
  }

  private releaseSustained() {
    for (const s of this.sustained.values()) this.stopSounds(s);
    this.sustained.clear();
  }

  private stopSounds(sounds: Sound[] | undefined) {
    if (!sounds) return;
    for (const s of sounds) void Promise.resolve(s).then((h) => h.stop(this.out.now()));
  }
}
