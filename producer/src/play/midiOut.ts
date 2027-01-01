// MIDI out to the keyboard (Web MIDI: Chrome and Edge on computers and
// Android; nothing is shown where a browser has none).
//
// - Parts set to a voice of the keyboard (audio/keyboardVoice.ts, Expansion
//   voices too) play on the keyboard, on the part's channel of the saved
//   style (Rhythm 1 = channel 9 … Phrase 2 = channel 16), with that voice's
//   bank and program. With no keyboard connected they play Lumora's nearest
//   sound instead.
// - "Play through the keyboard": every part plays on the keyboard the same
//   way, with the keyboard voice that matches its sound.
// - MIDI clock (24 a beat) with Start and Stop, so the keyboard's own style
//   and arpeggios can follow Lumora's tempo.
// - All notes off on stop, and a full reset on "Stop every sound".
//
// The transport calls one thing: its sound engine is wrapped (wrapEngine), so
// every note Lumora plays (style, song, the parts played on screen) goes to
// the keyboard as well, timed on the audio clock.

import { PART_CHANNEL, type PartId, type Track } from '../model';
import type { NoteExtra, NoteHandle, SoundEngine, SoundInfo, TrackMix } from '../audio/types';
import type { KeyTone } from '../audio/drumParams';
import { soundDef } from '../audio/bank';
import { parseKeyboardVoice, type KeyboardVoiceRef } from '../audio/keyboardVoice';
import { levelToCc, panToCc } from '../formats/midi';
import { drumSetupEvents } from '../formats/drumNrpn';

// ---- The messages --------------------------------------------------------------

export const CLOCK = 0xf8;
export const START = 0xfa;
export const STOP = 0xfc;
/** MIDI clocks a quarter note. */
export const CLOCKS_PER_BEAT = 24;

const data7 = (n: number) => Math.max(0, Math.min(127, Math.round(Number.isFinite(n) ? n : 0)));

export function noteOnBytes(channel: number, pitch: number, velocity: number): number[] {
  return [0x90 | (channel & 15), data7(pitch), Math.max(1, data7(velocity))];
}

export function noteOffBytes(channel: number, pitch: number): number[] {
  return [0x80 | (channel & 15), data7(pitch), 0x40];
}

/** Bank select (MSB, LSB) then Program Change: the three messages that choose a voice. */
export function voiceBytes(channel: number, v: { msb: number; lsb: number; program: number }): number[][] {
  const ch = channel & 15;
  return [
    [0xb0 | ch, 0, data7(v.msb)],
    [0xb0 | ch, 32, data7(v.lsb)],
    [0xc0 | ch, data7(v.program)],
  ];
}

/** Volume, pan and reverb send of a part (as the saved style sets them). */
export function mixBytes(channel: number, m: Pick<TrackMix, 'volume' | 'pan' | 'reverb'>): number[][] {
  const ch = channel & 15;
  return [
    [0xb0 | ch, 7, levelToCc(m.volume)],
    [0xb0 | ch, 10, panToCc(m.pan)],
    [0xb0 | ch, 91, levelToCc(m.reverb)],
  ];
}

/**
 * A drum part's Drum Setup as the keyboard reads it: each changed key value
 * as an XG NRPN (CC99 parameter, CC98 key, CC6 value), as in the saved style.
 */
export function drumSetupBytes(channel: number, track: Pick<Track, 'follow' | 'drumLevel' | 'drumSetup'>): number[][] {
  const out: number[][] = [];
  for (const e of drumSetupEvents(track, channel & 15)) if (e.type === 'controller') out.push([0xb0 | (e.channel & 15), e.controller & 127, data7(e.value)]);
  return out;
}

/** Sustain pedal up and All Notes Off (the notes fade as when let go); with `cut`, All Sound Off as well. */
export function allOffBytes(channel: number, cut = false): number[][] {
  const ch = channel & 15;
  const out = [
    [0xb0 | ch, 64, 0],
    [0xb0 | ch, 123, 0],
  ];
  if (cut) out.push([0xb0 | ch, 120, 0]);
  return out;
}

/** Milliseconds between MIDI clocks at `bpm` (quarter notes a minute). */
export function clockInterval(bpm: number): number {
  const b = Math.max(5, Math.min(999, Number.isFinite(bpm) ? bpm : 120));
  return 60000 / (b * CLOCKS_PER_BEAT);
}

/** The channels the parts play on (0-based 8–15 = channels 9–16). */
export const PART_CHANNELS: readonly number[] = Object.values(PART_CHANNEL);

// ---- Learning a voice from the keyboard ------------------------------------------

export interface LearnedVoice extends Pick<KeyboardVoiceRef, 'msb' | 'lsb' | 'program'> {
  /** 0-based channel it came on (the keyboard sends its Right 1 voice on channel 1 by default). */
  channel: number;
}

/**
 * Reads what the keyboard sends when a voice is chosen on it (bank select
 * MSB, LSB, then Program Change, on the channel of that keyboard part): feed
 * it every message; it gives the voice at each Program Change.
 */
export class VoiceLearner {
  private banks = new Map<number, { msb: number; lsb: number }>();

  feed(data: ArrayLike<number>): LearnedVoice | null {
    const status = data[0] ?? 0;
    if (status < 0x80 || status >= 0xf0) return null;
    const ch = status & 15;
    const kind = status & 0xf0;
    const bank = this.banks.get(ch) ?? { msb: 0, lsb: 0 };
    if (kind === 0xb0 && data.length >= 3) {
      if (data[1] === 0) this.banks.set(ch, { ...bank, msb: data[2]! & 127 });
      else if (data[1] === 32) this.banks.set(ch, { ...bank, lsb: data[2]! & 127 });
      return null;
    }
    if (kind === 0xc0 && data.length >= 2) return { channel: ch, msb: bank.msb, lsb: bank.lsb, program: data[1]! & 127 };
    return null;
  }
}

// ---- The parts of Web MIDI used (a fake in the tests) ------------------------------

export interface MidiOutputLike {
  readonly id?: string;
  readonly name?: string | null;
  send(data: number[] | Uint8Array, timestamp?: number): void;
}
export interface MidiInputLike {
  readonly name?: string | null;
  addEventListener?(type: 'midimessage', fn: (e: { data: Uint8Array | null }) => void): void;
  removeEventListener?(type: 'midimessage', fn: (e: { data: Uint8Array | null }) => void): void;
}
export interface MidiAccessLike {
  readonly outputs: { values(): IterableIterator<MidiOutputLike> };
  readonly inputs: { values(): IterableIterator<MidiInputLike> };
  onstatechange: ((e: unknown) => void) | null;
}

/** True where this browser can talk to MIDI devices (Chrome, Edge, Opera on computers and Android). */
export function midiSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof (navigator as { requestMIDIAccess?: unknown }).requestMIDIAccess === 'function';
}

// ---- Settings (kept on this device) ---------------------------------------------

export interface MidiOutSettings {
  /** The output chosen, by its name (ids change between sessions); '' for none. */
  output: string;
  /** Every part plays on the keyboard, with the keyboard voice matching its sound. */
  playThrough: boolean;
  /** Lumora's own sound too, for the parts that play on the keyboard. */
  alsoLocal: boolean;
  /** MIDI clock with Start and Stop. */
  sendClock: boolean;
  /** Follow the keyboard: its MIDI clock sets the tempo, its Start and Stop play and stop (never with sendClock: that would loop). */
  followClock: boolean;
}

const SETTINGS_KEY = 'lumora.producer.midiOut';
const DEFAULTS: MidiOutSettings = { output: '', playThrough: false, alsoLocal: false, sendClock: false, followClock: false };

function readSettings(): MidiOutSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<MidiOutSettings> | null;
    return {
      output: typeof raw?.output === 'string' ? raw.output : '',
      playThrough: raw?.playThrough === true,
      alsoLocal: raw?.alsoLocal === true,
      sendClock: raw?.sendClock === true && raw?.followClock !== true,
      followClock: raw?.followClock === true,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function writeSettings(s: MidiOutSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Not kept (private browsing): it still works until the page closes.
  }
}

// ---- Sending, timed -----------------------------------------------------------------

/** How far ahead messages are handed to the browser (ms): a note stopped early can still be moved before then. */
const LOOKAHEAD = 40;
const TIMER_MS = 10;

interface Pending {
  at: number;
  on: boolean;
  channel: number;
  pitch: number;
  velocity: number;
  /** A note's off is moved when it is stopped early; a dropped one is not sent. */
  dropped: boolean;
}

export interface MidiNote {
  /** Stop the note at `atMs` (performance.now() time; an earlier stop wins). */
  stop(atMs: number): void;
}

export interface MidiOutOptions {
  /** The clock (performance.now() by default). */
  now?: () => number;
  /** Timers (setInterval by default). */
  every?: (fn: () => void, ms: number) => () => void;
  /** Settings storage (localStorage by default). */
  load?: () => MidiOutSettings;
  save?: (s: MidiOutSettings) => void;
}

export interface MidiOutState {
  supported: boolean;
  /** Access was asked for and given. */
  ready: boolean;
  /** Access was refused (or failed). */
  denied: boolean;
  outputs: string[];
  /** The output in use now (null: none connected). */
  connected: string | null;
  settings: MidiOutSettings;
}

export class MidiOut {
  private access: MidiAccessLike | null = null;
  private asking: Promise<boolean> | null = null;
  private denied = false;
  private out: MidiOutputLike | null = null;
  private queue: Pending[] = [];
  private stopTimer: (() => void) | null = null;
  /** Notes sounding on the keyboard, by channel × 128 + pitch (to retrigger cleanly). */
  private active = new Map<number, number>();
  /** The voice and mix last sent on each channel (sent again only when they change). */
  private voiceSent = new Map<number, string>();
  private mixSent = new Map<number, string>();
  /** The Drum Setup last sent on each channel, with the kit it was sent for. */
  private drumSent = new Map<number, string>();
  private settings: MidiOutSettings;
  private listeners = new Set<() => void>();
  private snapshot: MidiOutState;
  private readonly now: () => number;
  private readonly every: (fn: () => void, ms: number) => () => void;
  private readonly save: (s: MidiOutSettings) => void;

  // Clock.
  private clockStop: (() => void) | null = null;
  private nextClock = 0;
  private bpm = 120;
  private tempo: (() => number) | null = null;

  constructor(opts: MidiOutOptions = {}) {
    this.now = opts.now ?? (() => performance.now());
    this.every =
      opts.every ??
      ((fn, ms) => {
        const id = setInterval(fn, ms);
        return () => clearInterval(id);
      });
    this.save = opts.save ?? writeSettings;
    this.settings = (opts.load ?? readSettings)();
    this.snapshot = this.makeState();
  }

  // ---- Access and the output ----

  /** Use `access` (the browser's, or a fake): lists its outputs and connects the one chosen before. */
  attach(access: MidiAccessLike) {
    this.access = access;
    access.onstatechange = () => this.refresh();
    this.refresh();
  }

  /**
   * Ask the browser for MIDI (it may ask the player once). Called when the
   * MIDI settings open, and on the first note when an output was chosen before.
   */
  async connect(): Promise<boolean> {
    if (this.access) return true;
    if (this.denied || !midiSupported()) return false;
    this.asking ??= (async () => {
      try {
        const nav = navigator as unknown as { requestMIDIAccess(o: { sysex: boolean }): Promise<MidiAccessLike> };
        this.attach(await nav.requestMIDIAccess({ sysex: false }));
        return true;
      } catch {
        this.denied = true;
        this.emit();
        return false;
      } finally {
        this.asking = null;
      }
    })();
    return this.asking;
  }

  /** The MIDI inputs (for Learn). */
  inputs(): MidiInputLike[] {
    return this.access ? [...this.access.inputs.values()] : [];
  }

  private outputs(): MidiOutputLike[] {
    return this.access ? [...this.access.outputs.values()] : [];
  }

  private refresh() {
    const want = this.settings.output;
    const found = want ? (this.outputs().find((o) => (o.name ?? '') === want) ?? null) : null;
    if (found !== this.out) {
      this.out = found;
      // A different (or reconnected) device: its voices must be chosen again.
      this.voiceSent.clear();
      this.mixSent.clear();
      this.drumSent.clear();
      this.active.clear();
    }
    this.emit();
  }

  /** Choose the output by name ('' for none). */
  choose(name: string) {
    if (this.out) this.sendAllOff(true);
    this.update({ output: name });
    this.refresh();
  }

  update(change: Partial<MidiOutSettings>) {
    const before = this.settings;
    this.settings = { ...this.settings, ...change };
    // Sending the clock and following one never go together (the keyboard could send Lumora's own clock back).
    if (change.followClock) this.settings.sendClock = false;
    else if (change.sendClock) this.settings.followClock = false;
    this.save(this.settings);
    if (before.sendClock && !this.settings.sendClock) this.stopClock();
    if (before.playThrough && !this.settings.playThrough && this.out) this.sendAllOff(false);
    this.emit();
  }

  /** The output in use (null: none). */
  connected(): boolean {
    return this.out !== null;
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  state(): MidiOutState {
    return this.snapshot;
  }

  private makeState(): MidiOutState {
    return {
      supported: midiSupported() || this.access !== null,
      ready: this.access !== null,
      denied: this.denied,
      outputs: this.outputs().map((o) => o.name ?? ''),
      connected: this.out ? (this.out.name ?? '') : null,
      settings: this.settings,
    };
  }

  private emit() {
    this.snapshot = this.makeState();
    for (const l of this.listeners) l();
  }

  // ---- Notes ----

  /** Choose `voice` on `channel` (and set its mix) unless it is already chosen. Sent at once. */
  selectVoice(channel: number, voice: { msb: number; lsb: number; program: number }, mix?: Pick<TrackMix, 'volume' | 'pan' | 'reverb'>) {
    const out = this.out;
    if (!out) return;
    const key = `${voice.msb}/${voice.lsb}/${voice.program}`;
    if (this.voiceSent.get(channel) !== key) {
      for (const m of voiceBytes(channel, voice)) out.send(m);
      this.voiceSent.set(channel, key);
    }
    if (mix) this.setMix(channel, mix);
  }

  /**
   * Send a drum part's Drum Setup (its changed keys, as NRPNs) on `channel`,
   * once: again only after the kit was chosen again (which resets the keys on
   * the keyboard), the setup changed, or playing started again.
   */
  sendDrumSetup(channel: number, track: Pick<Track, 'follow' | 'drumLevel' | 'drumSetup'>) {
    const out = this.out;
    if (!out || track.follow !== 'fixed') return;
    const bytes = drumSetupBytes(channel, track);
    const key = `${this.voiceSent.get(channel) ?? ''}|${bytes.map((b) => `${b[1]}.${b[2]}`).join(',')}`;
    if (this.drumSent.get(channel) === key) return;
    this.drumSent.set(channel, key);
    for (const m of bytes) out.send(m);
  }

  setMix(channel: number, mix: Pick<TrackMix, 'volume' | 'pan' | 'reverb'>) {
    const out = this.out;
    if (!out) return;
    const bytes = mixBytes(channel, mix);
    const key = bytes.map((b) => b[2]).join('/');
    if (this.mixSent.get(channel) === key) return;
    for (const m of bytes) out.send(m);
    this.mixSent.set(channel, key);
  }

  /**
   * Play `pitch` on `channel` from `atMs` (performance.now() time) until
   * stopped. Nothing is sent with no output connected.
   */
  note(channel: number, pitch: number, velocity: number, atMs: number): MidiNote {
    if (!this.out) return { stop() {} };
    const on: Pending = { at: atMs, on: true, channel, pitch, velocity, dropped: false };
    let off: Pending | null = null;
    this.push(on);
    return {
      stop: (stopMs: number) => {
        const at = Math.max(stopMs, atMs + 1);
        if (off && !off.dropped) {
          if (at >= off.at) return;
          // Earlier than planned: the old one is dropped, or (already sent) the new one goes as well.
          if (this.queue.includes(off)) off.dropped = true;
        }
        off = { at, on: false, channel, pitch, velocity: 0, dropped: false };
        this.push(off);
      },
    };
  }

  /** midiOut.noteOn(part, …): a note on a part's channel. */
  noteOn(part: PartId, pitch: number, velocity: number, atMs = this.now()): MidiNote {
    return this.note(PART_CHANNEL[part], pitch, velocity, atMs);
  }

  /** Let go of `pitch` on a part's channel at `atMs`. */
  noteOff(part: PartId, pitch: number, atMs = this.now()) {
    this.push({ at: atMs, on: false, channel: PART_CHANNEL[part], pitch, velocity: 0, dropped: false });
  }

  private push(p: Pending) {
    // In time order; at the same moment a note's off goes before the next one's on.
    let i = this.queue.length;
    while (i > 0) {
      const q = this.queue[i - 1]!;
      if (q.at < p.at || (q.at === p.at && (p.on || !q.on))) break;
      i--;
    }
    this.queue.splice(i, 0, p);
    this.flush();
    if (this.queue.length && !this.stopTimer) this.stopTimer = this.every(() => this.flush(), TIMER_MS);
  }

  /** Hand the messages due within LOOKAHEAD to the browser, timed. */
  flush() {
    const out = this.out;
    const until = this.now() + LOOKAHEAD;
    while (this.queue.length && this.queue[0]!.at <= until) {
      const p = this.queue.shift()!;
      if (p.dropped || !out) continue;
      const key = p.channel * 128 + p.pitch;
      const n = this.active.get(key) ?? 0;
      if (p.on) {
        // The same key again while it sounds: let go of it first, so it starts afresh.
        if (n > 0) out.send(noteOffBytes(p.channel, p.pitch), p.at);
        out.send(noteOnBytes(p.channel, p.pitch, p.velocity), p.at);
        this.active.set(key, n + 1);
      } else if (n > 0) {
        // Only the last of overlapping notes of one key lets it go.
        if (n === 1) {
          out.send(noteOffBytes(p.channel, p.pitch), p.at);
          this.active.delete(key);
        } else this.active.set(key, n - 1);
      }
    }
    if (!this.queue.length && this.stopTimer) {
      this.stopTimer();
      this.stopTimer = null;
    }
  }

  private sendAllOff(cut: boolean) {
    this.queue = [];
    this.active.clear();
    const out = this.out;
    if (!out) return;
    for (const ch of PART_CHANNELS) for (const m of allOffBytes(ch, cut)) out.send(m);
  }

  /** Every note on the parts' channels off (the notes fade as when let go). */
  allNotesOff() {
    this.sendAllOff(false);
  }

  /** "Stop every sound": every note cut at once and the clock stopped. */
  panic() {
    this.stopClock();
    this.sendAllOff(true);
  }

  // ---- Clock ----

  /**
   * Send Start, then MIDI clock from `atMs` at `bpm` (or, when the engine
   * was wrapped with a tempo, the style's tempo as it changes).
   */
  startClock(bpm: number, atMs = this.now()) {
    if (!this.out || !this.settings.sendClock || this.settings.followClock) return;
    this.stopClockTimer();
    this.bpm = bpm;
    const first = Math.max(atMs, this.now());
    this.out.send([START], Math.max(this.now(), first - 1));
    this.nextClock = first;
    this.pumpClock();
    this.clockStop = this.every(() => this.pumpClock(), TIMER_MS);
  }

  setTempo(bpm: number) {
    this.bpm = bpm;
  }

  private pumpClock() {
    const out = this.out;
    if (!out) return;
    const until = this.now() + LOOKAHEAD;
    const bpm = this.tempo?.() ?? this.bpm;
    // After a stall (a tab in the background), carry on from now rather than sending a burst.
    if (this.nextClock < this.now() - 100) this.nextClock = this.now();
    while (this.nextClock <= until) {
      out.send([CLOCK], this.nextClock);
      this.nextClock += clockInterval(bpm);
    }
  }

  private stopClockTimer(): boolean {
    if (!this.clockStop) return false;
    this.clockStop();
    this.clockStop = null;
    return true;
  }

  /** Stop the clock (and the keyboard's style with it). */
  stopClock() {
    if (this.stopClockTimer()) this.out?.send([STOP]);
  }

  // ---- The transport's hooks ----

  private ctx: BaseAudioContext | null = null;

  /** performance.now() time of audio-clock time `t` (when it is heard). */
  perfTime(t: number): number {
    const ctx = this.ctx;
    if (!ctx) return this.now();
    const live = ctx as AudioContext;
    const ts = typeof live.getOutputTimestamp === 'function' ? live.getOutputTimestamp() : null;
    if (ts && ts.performanceTime && ts.contextTime !== undefined && ts.performanceTime > 0) return ts.performanceTime + (t - ts.contextTime) * 1000;
    const latency = (live.outputLatency || live.baseLatency || 0) * 1000;
    return this.now() + (t - ctx.currentTime) * 1000 + latency;
  }

  /** The transport started playing: the first beat is heard at audio-clock time `at`. */
  started(at: number) {
    // The Drum Setup goes again with the first notes (it may have been changed on the keyboard meanwhile).
    this.drumSent.clear();
    if (!this.settings.sendClock) return;
    void this.connect();
    this.startClock(this.tempo?.() ?? this.bpm, this.perfTime(at));
  }

  /** The transport stopped. */
  stopped() {
    this.stopClock();
  }

  /**
   * Where a note of `track` on `sound` plays: on the keyboard (with which
   * voice), and whether Lumora's own sound plays too.
   */
  route(track: Pick<Track, 'part' | 'voice'> | undefined, sound: string): { voice: { msb: number; lsb: number; program: number } | null; local: boolean } {
    const kv = parseKeyboardVoice(sound) ?? (track ? parseKeyboardVoice(track.voice) : undefined);
    if (!this.out || !track) return { voice: null, local: true };
    if (kv) return { voice: kv, local: this.settings.alsoLocal };
    if (this.settings.playThrough) {
      const match = soundDef(sound)?.match;
      if (match) return { voice: match, local: this.settings.alsoLocal };
    }
    return { voice: null, local: true };
  }

  /**
   * One note of `track` to the keyboard (when it plays there: a keyboard
   * voice, or Play through the keyboard), at audio-clock time `at` for `dur`
   * seconds. For code that plays notes without the wrapped engine; returns
   * whether it was sent.
   */
  onNote(track: Track, pitch: number, velocity: number, at: number, dur: number): boolean {
    const r = this.route(track, track.voice);
    if (!r.voice) return false;
    const channel = PART_CHANNEL[track.part];
    this.selectVoice(channel, r.voice, track);
    this.sendDrumSetup(channel, track);
    this.note(channel, pitch, velocity, this.perfTime(at)).stop(this.perfTime(at + Math.max(0.005, dur)));
    return true;
  }

  /**
   * The transport's sound engine with MIDI out added: give the engine and a
   * way to find a track by id (and the tempo, for the clock). Use what this
   * returns in place of the engine.
   */
  wrapEngine(engine: SoundEngine, trackOf: (id: string) => Track | undefined, tempo?: () => number): SoundEngine {
    this.ctx = engine.ctx;
    if (tempo) this.tempo = tempo;
    if (this.settings.output) void this.connect();
    const mixes = new Map<string, TrackMix>();
    const start = (trackId: string, sound: string, pitch: number, velocity: number, when: number, tone?: KeyTone, extra?: NoteExtra): NoteHandle => {
      const track = trackOf(trackId);
      const r = this.route(track, sound);
      const local = r.local ? engine.noteOn(trackId, sound, pitch, velocity, when, tone, extra) : null;
      // A drum key's extra layers are Lumora's own: the keyboard plays the key once, with its main sound.
      if (!r.voice || !track || extra?.layer) return local ?? { stop() {} };
      const channel = PART_CHANNEL[track.part];
      const m = mixes.get(trackId) ?? track;
      this.selectVoice(channel, r.voice, m);
      // A drum part's Drum Setup goes with its kit, once, as the saved style's setup does.
      this.sendDrumSetup(channel, track);
      // A drum key with a sound of its own plays the kit's own sound on that key on the keyboard.
      const key = writtenKey(track, sound, pitch);
      const midi = this.note(channel, key, velocity, this.perfTime(when));
      // A glide: the keyboard can't slide, so it plays each pitch the slide reaches, one after another.
      const steps = (extra?.bends ?? []).filter((b) => b.at > when).sort((a, b) => a.at - b.at);
      if (steps.length) {
        midi.stop(this.perfTime(steps[0]!.at));
        const notes = steps.map((b, i) => {
          const n = this.note(channel, Math.max(0, Math.min(127, Math.round(key + b.semis))), velocity, this.perfTime(b.at));
          const next = steps[i + 1];
          if (next) n.stop(this.perfTime(next.at));
          return n;
        });
        return {
          stop: (at: number) => {
            local?.stop(at);
            midi.stop(this.perfTime(at));
            for (const n of notes) n.stop(this.perfTime(at));
          },
        };
      }
      return {
        stop: (at: number) => {
          local?.stop(at);
          midi.stop(this.perfTime(at));
        },
      };
    };
    return {
      ctx: engine.ctx,
      sounds: (): SoundInfo[] => engine.sounds(),
      sound: (id) => engine.sound(id),
      noteOn: (track, sound, pitch, velocity, when, tone, extra) => start(track, sound, pitch, velocity, when, tone, extra),
      play: (track, sound, pitch, velocity, when, duration, tone, extra) => {
        const len = Math.max(Number.isFinite(duration) ? duration : 0, 0.005);
        start(track, sound, pitch, velocity, when, tone, extra).stop(when + len);
      },
      mix: (track, m) => {
        engine.mix(track, m);
        mixes.set(track, m);
        const t = trackOf(track);
        if (t && this.out && this.voiceSent.has(PART_CHANNEL[t.part])) this.setMix(PART_CHANNEL[t.part], m);
      },
      master: (v) => engine.master(v),
      bus: (m) => engine.bus?.(m),
      cue: (track, sound, pitch, when) => engine.cue?.(track, sound, pitch, when) ?? { stop() {} },
      meter: () => engine.meter?.() ?? null,
      limiter: (on) => engine.limiter?.(on),
      silence: () => {
        engine.silence();
        this.panic();
      },
      preload: (ids) => engine.preload(ids),
      ready: (ids) => engine.ready(ids),
      automation: (track, create) => engine.automation?.(track, create),
      beat: (when, qn, tempo, barQn) => engine.beat?.(when, qn, tempo, barQn),
      shaperPhase: (track) => engine.shaperPhase?.(track) ?? null,
    };
  }
}

/** The key a note is written on: for a drum key that plays another kit's key (keySounds), that key. */
function writtenKey(track: Pick<Track, 'voice' | 'keySounds'>, sound: string, pitch: number): number {
  if (sound === track.voice) return pitch;
  for (const [k, s] of Object.entries(track.keySounds ?? {})) if (s.voice === sound && s.pitch === pitch) return Number(k);
  return pitch;
}

/** MIDI out of the app (one for the page). */
export const midiOut = new MidiOut();

/**
 * Listen to every MIDI input for a voice chosen on the keyboard (Learn).
 * Returns a function that stops listening. Asks for MIDI access when needed.
 */
export async function learnVoice(onVoice: (v: LearnedVoice) => void): Promise<(() => void) | null> {
  if (!(await midiOut.connect())) return null;
  const learner = new VoiceLearner();
  const inputs = midiOut.inputs();
  const listen = (e: { data: Uint8Array | null }) => {
    const v = e.data ? learner.feed(e.data) : null;
    if (v) onVoice(v);
  };
  // Listened to alongside anything else using the input (playing parts from the keyboard).
  for (const i of inputs) i.addEventListener?.('midimessage', listen);
  return () => inputs.forEach((i) => i.removeEventListener?.('midimessage', listen));
}
