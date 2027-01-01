// Playing a style: the sections loop the way an arranger keyboard plays them
// (Intro → Main, a fill on the way to another Main, Break once, Ending then
// stop), every part fitted to the chord the left hand holds, and loop
// recording into the part being made.
//
// Song mode plays the style's song (`style.song`, see app/song.ts) from
// start to end: each part loops its section to fill its bars, every bar in
// its own chord.
//
// Notes are scheduled a little ahead on the audio clock (never with timers
// alone, which drift), so playback stays exact even while the screen is busy.

import { shaperListens } from '../audio/shaper/settings';
import { soloFeeds } from '../app/vocoderRoutes';
import { playedFx, trackMix } from '../audio/oneKnob';
import { orderNotes, playedNotes, reorders } from '../app/stepOrder';
import type { Chord, Note, SectionId, SongPart, Style, Track } from '../model';
import { PPQ, barTicks, newId, noteVelocity, sectionTicks, soundAt, tickSeconds, trackVoices } from '../model';
import type { NoteHandle, SoundEngine, TrackMix } from '../audio/types';
import { createEngine } from '../audio/engine';
import { masterBus } from './masterBus';
import { setSynthTempo } from '../audio/synth/patch';
import { midiOut } from './midiOut';
import { failedVoices, preloadVoices, sampleIds, voicesReady } from '../audio/needed';
import { rootInOctave, trackFit } from '../theory/transpose';
import { fitExact } from '../theory/follow';
import { sameNotes } from '../theory/chordSpec';
import {
  changeAt,
  partAt,
  songBars,
  songChordChanges,
  songNotes,
  songOf,
  songTempoMap,
  tempoAt,
  tempoSeconds,
  tempoTick,
  type SongNote,
  type TempoChange,
} from '../app/song';
import { FADE_SECONDS, fadeLevel, type FadeState } from './fade';
import { grooveFor, grooveNote, grooveTimed } from '../theory/groove';
import { automationTimeline, resetAutomation, scheduleAutomation, songSpans } from '../app/automation';
import { audioSolo } from '../app/audioTracks';
import { playKey } from '../app/layers';
import { bendsOf, glideChains, glideTimed, glides, type GlideStep } from '../app/glide';
import type { NoteExtra } from '../audio/types';
import { withSongTracks } from '../app/songTracks';
import { captureMemory } from './capture';
import { retro } from './retro';
import { followContext, nextBarLine, type ClipGrid } from './clipGrid';
import { chordName } from '../theory/chords';

/**
 * What plays while a Jam records (play/jam.ts): each pass of a section and
 * when it starts (audio clock), a pass carrying on at a new tempo, the end,
 * every chord, and every note of the keyboard's hands.
 */
export interface JamTap {
  pass(section: SectionId, at: number, tickSec: number): void;
  /** The pass goes on at a new tempo from `now`: its tick 0 now falls at `origin`. */
  retime(origin: number, tickSec: number, now: number): void;
  end(at: number): void;
  chord(chord: Chord, at: number): void;
  /** A hand voice's note: on `channel`, from `at` to `end` (audio clock); `exact`: scheduled (an arpeggiator step), not played by hand. */
  note(channel: string, voice: string, pitch: number, velocity: number, at: number, end: number, exact: boolean): void;
}

/**
 * Song mode's clock for the audio tracks (play/audioPlayback.ts) and the
 * recorder: the audio-clock time the song's second 0 is heard at in this
 * pass. Sent when the song starts, follows an edit or a new tempo, and
 * (with `next`) when a loop's next pass is scheduled.
 */
export interface SongTiming {
  ctx: AudioContext;
  style: Style;
  song: SongPart[];
  /** Audio-clock seconds of the song's start (second 0) in this pass. */
  start: number;
  /** Song seconds playing starts from (the bar Play was pressed for). */
  from: number;
  /** Seconds the song lasts. */
  length: number;
  /** Plays again from the start at the end. */
  loop: boolean;
  /** The next pass of a loop: what plays now keeps playing. */
  next?: boolean;
}

/** How far ahead notes are scheduled (seconds) and how often (ms). */
const AHEAD = 0.12;
const TICK_MS = 25;

export type PlayState = 'stopped' | 'counting' | 'playing';

/**
 * The bar grid of a playing (Capture audio lines recorded sound up with it):
 * ticks at an audio-clock time and back, between `from` and `to` (seconds).
 * `song`: song mode (tick 0 is the song's first bar), else a section's loop.
 */
export interface BarGrid {
  song: boolean;
  barTicks: number;
  from: number;
  to: number;
  tickAt(t: number): number;
  timeAt(tick: number): number;
}

export interface Position {
  state: PlayState;
  section: SectionId | null;
  /** Ticks into the section. */
  tick: number;
  /** The section waiting to come next (a Main chosen while playing, an Ending). */
  next: SectionId | null;
  /** The bar of the count-in (1…), while counting in. */
  countBar: number;
  /** Song mode: ticks from the start of the song (undefined when not playing the song). */
  songTick?: number;
  /** Song mode: the bar of the song playing (0-based, with the fraction of the bar played). */
  songBar?: number;
  /** Play was pressed and the style's sounds are still loading (they load on first use). */
  loading: boolean;
  /** Fade In waiting for Start ('armed'), fading in or out, or none. */
  fade: FadeState;
}

/** A recorded note, given to the app when its key is let go. */
export interface Recorded {
  section: SectionId;
  track: string;
  note: Note;
}

/**
 * Chords that play by themselves while the style plays (the Chord Looper,
 * play/chordLooper.ts): the chord at a tick of the playing's run (ticks
 * since Play, see Transport.runTick), or null where the left hand's chord
 * plays.
 */
export interface ChordSource {
  chordAt(runTick: number): Chord | null;
}

interface Sounding {
  handle: NoteHandle;
  track: Track;
  /** When it starts (audio clock) and the chord it was fitted to. */
  at?: number;
  chord?: Chord;
  /** The note's tick in the playing's run. */
  runTick?: number;
  /** How long it lasts (seconds). */
  dur?: number;
  /** The note as written (over the source chord) and when it ends. */
  written: number;
  velocity: number;
  end: number;
  /** A glide: the notes it slides into (as written) and when, on the audio clock. */
  steps?: { at: number; written: number; ms: number }[];
}

/** A part's notes as heard in a section: grooved, and its glides worked out (app/glide.ts). */
type Heard = (Note & { steps?: GlideStep[] })[];

interface Held {
  pitch: number;
  velocity: number;
  /** Seconds (audio clock) when pressed. */
  at: number;
  handle: NoteHandle;
}

const isMain = (s: SectionId) => s.startsWith('main');
const isIntro = (s: SectionId) => s.startsWith('intro');
const isEnding = (s: SectionId) => s.startsWith('ending');
const isFill = (s: SectionId) => s.startsWith('fill') || s === 'break';
const fillFor: Partial<Record<SectionId, SectionId>> = { mainA: 'fillA', mainB: 'fillB', mainC: 'fillC', mainD: 'fillD' };

export class Transport {
  ctx: AudioContext | null = null;
  engine: SoundEngine | null = null;
  private style: Style | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private listeners = new Set<() => void>();

  private state: PlayState = 'stopped';
  private section: SectionId | null = null;
  private next: SectionId | null = null;
  /** The Main to go back to after a fill or a break. */
  private main: SectionId = 'mainA';
  /** Audio-clock time of tick 0 of the current section pass. */
  private passStart = 0;
  /** Ticks of the current section already scheduled in this pass. */
  private scheduledTo = 0;
  private countBars = 0;
  /** Loop the one section shown (making a style) instead of playing like a keyboard. */
  loopOne = true;

  /** Playing sections (making a style, playing live) or the whole song. */
  private mode: 'section' | 'song' = 'section';
  /** Song mode: start again at the end instead of stopping. */
  loopSong = false;
  /** Song mode: the song being played, its notes (fitted to the chords), its chord changes and its tempo map. */
  private song: SongPart[] = [];
  /** Song mode: the style with its song tracks (notes played by hand) among its tracks. */
  private songStyle: Style | null = null;
  private songList: (SongNote & { steps?: GlideStep[] })[] = [];
  private songChanges: { tick: number; chord: Chord }[] = [];
  private songTempos: TempoChange[] = [];
  /** Song mode: the next note of `songList` to schedule. */
  private songCursor = 0;
  /** Song mode: audio-clock time of the song's tick 0, and the ticks scheduled so far. */
  private songStart = 0;
  private songTo = 0;
  private songLen = 0;
  /** Song mode: the chord change shown (its index in songChanges) and the tempo the synths follow. */
  private songShown = -1;
  private songTempo = 0;

  chord: Chord;
  private sounding: Sounding[] = [];
  private held = new Map<number, Held>();

  /** A Jam recording what is played (play/jam.ts); null: none. */
  jam: JamTap | null = null;

  /** The Chord Looper's chords (play/chordLooper.ts); null: the left hand's. */
  chordLoop: ChordSource | null = null;
  /** Play live's clip grid (play/clipGrid.ts): while it is on, it says what each part plays. */
  grid: ClipGrid | null = null;
  /** Told when Section Reset starts the section again (the tick of the run it restarts at). */
  private resetListeners = new Set<(runTick: number) => void>();

  /** Capture MIDI (play/capture.ts): the playing's run (one each Play) and the ticks of its passes before this one. */
  private run = 0;
  private runTicks = 0;

  /** Recording: into which track; notes given back to the app on key up. */
  recTrack: string | null = null;
  onRecorded: ((r: Recorded) => void) | null = null;
  metronome = true;
  /** Click with the metronome on whenever a section plays, not only while recording (the Style Creator screen). */
  clickAlways = false;
  private clickedTo = -1;

  /** Sounds loading before playback starts (Play pressed, sounds not in yet). */
  private loadingSounds = false;
  /** Counts Play and Stop presses: a start still waiting for its sounds gives way to a later press. */
  private startToken = 0;
  /** Song mode's clock for the audio tracks and the recorder (null: stopped). */
  private songTimingListeners = new Set<(t: SongTiming | null) => void>();
  /** Song mode: the song second playing started from. */
  private songFrom = 0;

  /**
   * Practice (app/practice.ts): the song played in song mode in place of the
   * style's own, and the song tick it stops at (null: its end). Its audio
   * tracks are left out.
   */
  private practice: { song: SongPart[]; end: number | null } | null = null;

  /** Told when sounds could not be loaded (no internet, never kept on this device); the sample sets missing. */
  onSoundsMissing: ((missing: string[]) => void) | null = null;

  constructor() {
    // C major until a chord is played (the style is written over C Maj7, as
    // Yamaha's are, but the chord heard before any is played is plain C).
    this.chord = { root: 0, type: 'maj' };
  }

  /**
   * Wait until the style's sounds are loaded, showing that they are. False
   * when Play or Stop was pressed again meanwhile, or no sound could be
   * loaded at all (then onSoundsMissing has been told).
   */
  private async soundsFor(style: Style, started: Promise<SoundEngine>): Promise<SoundEngine | null> {
    const token = ++this.startToken;
    const voices = trackVoices(style.tracks);
    if (!voicesReady(voices)) {
      this.loadingSounds = true;
      this.emit();
    }
    const engine = await started;
    await engine.ready(voices);
    if (token !== this.startToken) return null;
    const missing = failedVoices(voices);
    if (this.loadingSounds) {
      this.loadingSounds = false;
      this.emit();
    }
    if (missing.length) this.onSoundsMissing?.(missing);
    return missing.length < sampleIds(voices).length ? engine : null;
  }

  /** Make the audio (it can only start from a tap or a key). */
  async start(): Promise<SoundEngine> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      // Everything heard goes through the master bus (mastering, its meter, the reference song).
      const out = masterBus.attach(this.ctx, () => this.engine);
      this.engine = midiOut.wrapEngine(
        createEngine(this.ctx, out),
        (id) => this.style?.tracks.find((t) => t.id === id) ?? this.songStyle?.tracks.find((t) => t.id === id),
        () => (this.mode === 'song' && this.songTempo) || (this.style?.tempo ?? 120),
      );
      if (this.style) preloadVoices(trackVoices(this.style.tracks));
      masterBus.setMastering(this.style?.mixer?.master?.mastering, this.engine);
    }
    if (this.ctx.state !== 'running') await this.ctx.resume();
    return this.engine!;
  }

  /** Follow song mode's clock (see SongTiming): told at each start, edit, loop pass and stop (null). */
  onSongTiming(l: (t: SongTiming | null) => void): () => void {
    this.songTimingListeners.add(l);
    return () => this.songTimingListeners.delete(l);
  }
  private sendSongTiming(next = false) {
    const style = this.style;
    const t: SongTiming | null =
      this.mode === 'song' && this.state !== 'stopped' && this.ctx && style && !this.practice
        ? {
            ctx: this.ctx,
            style,
            song: this.song,
            start: this.songStart,
            from: this.songFrom,
            length: tempoSeconds(this.songTempos, this.songLen),
            loop: this.loopSong,
            ...(next ? { next } : {}),
          }
        : null;
    for (const l of this.songTimingListeners) l(t);
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit() {
    // Capture audio keeps silence too while playing (the bars must stay in place).
    retro.hold(this.state !== 'stopped');
    const grid = this.gridNow();
    if (grid) this.lastGrid = grid;
    else if (this.lastGrid && this.lastGrid.to === Infinity) this.lastGrid = { ...this.lastGrid, to: this.ctx?.currentTime ?? 0 };
    for (const l of this.listeners) l();
  }

  /** Audio-clock time the current playing started (its bar grid holds from then). */
  private runFrom = 0;
  /** The last playing's bar grid, kept at Stop. */
  private lastGrid: BarGrid | null = null;

  /** The bar grid of the playing now, or of the last one (null: nothing has played yet). */
  barGrid(): BarGrid | null {
    return this.gridNow() ?? this.lastGrid;
  }

  private gridNow(): BarGrid | null {
    const style = this.style;
    if (!style || !this.ctx || this.state === 'stopped') return null;
    const bt = barTicks(style);
    const from = this.runFrom;
    if (this.mode === 'section' && this.section) {
      const tickSec = this.sectionTickSec || tickSeconds(style.tempo);
      const runTicks = this.runTicks;
      const passStart = this.passStart;
      return {
        song: false,
        barTicks: bt,
        from,
        to: Infinity,
        tickAt: (t) => runTicks + (t - passStart) / tickSec,
        timeAt: (k) => passStart + (k - runTicks) * tickSec,
      };
    }
    if (this.mode === 'song') {
      const tempos = this.songTempos;
      const start = this.songStart;
      return { song: true, barTicks: bt, from, to: Infinity, tickAt: (t) => tempoTick(tempos, t - start), timeAt: (k) => start + tempoSeconds(tempos, k) };
    }
    return null;
  }

  /** The tracks whose mix the engine was told (to let go of those that leave the style). */
  private mixed = new Set<string>();

  setStyle(style: Style | null) {
    this.style = style;
    if (!style) {
      this.stop();
      return;
    }
    // Loaded now, so Play starts at once (no audio context needed to load them).
    const all = withSongTracks(style);
    if (this.engine) this.engine.preload(trackVoices(all.tracks));
    else preloadVoices(trackVoices(all.tracks));
    if (this.engine) {
      // A part gone (another style opened, a version brought back) is let go: silent, its effects off (its vocoder no longer holds the mic or hides its modulator).
      const now = new Set(all.tracks.map((t) => t.id));
      for (const id of this.mixed) if (!now.has(id)) this.engine.mix(id, { volume: 0, pan: 0, reverb: 0, mute: true });
      this.mixed = now;
      for (const t of all.tracks) this.engine.mix(t.id, this.mixOf(t, this.mode === 'song' ? all : style));
    }
    this.engine?.bus?.(style.mixer);
    masterBus.setMastering(style.mixer?.master?.mastering, this.engine);
    const old = this.sectionTickSec;
    this.sectionTickSec = tickSeconds(style.tempo);
    // Synth presets' tempo delays and synced LFOs follow the style.
    setSynthTempo(style.tempo);
    if (this.mode === 'section' && this.state !== 'stopped' && this.ctx && old && old !== this.sectionTickSec) {
      // A new tempo while sections play (Tap Tempo, the tempo box): keep the
      // place being heard now and go on from there at the new tempo.
      const now = this.ctx.currentTime;
      const heard = (now - this.passStart) / old;
      const scheduledAt = this.passStart + this.scheduledTo * old;
      this.passStart = now - heard * this.sectionTickSec;
      // What is already scheduled (a few hundredths of a second) plays as it is; the rest follows the new tempo.
      this.scheduledTo = Math.max(0, (scheduledAt - this.passStart) / this.sectionTickSec);
      this.jam?.retime(this.passStart, this.sectionTickSec, now);
    }
    if (this.mode === 'song' && this.state !== 'stopped' && this.ctx) {
      // An edit while the song plays: what is not yet scheduled follows it at once.
      const old = this.songTempos;
      const now = this.ctx.currentTime;
      const heard = tempoTick(old, now - this.songStart);
      const scheduled = this.songStart + tempoSeconds(old, this.songTo);
      this.loadSong(style);
      // A new tempo (the style's, or a part's): keep the place being heard now, and go on from there.
      this.songStart = now - tempoSeconds(this.songTempos, heard);
      // What is already scheduled (a few hundredths of a second) plays as it is; the rest follows the new tempo.
      this.songTo = Math.min(this.songLen, Math.max(0, tempoTick(this.songTempos, scheduled - this.songStart)));
      this.songCursor = this.firstNoteFrom(this.songTo);
      this.songShown = -1;
      this.sendSongTiming();
    }
    // Automation follows edits (and a new tempo) from now on.
    if (this.state !== 'stopped') this.automate();
  }

  /**
   * Put the automation of what plays on the audio clock, from `at` (or now)
   * on: the section's pass being played, or the whole song.
   */
  private automate(at?: number) {
    const { engine, style, ctx } = this;
    if (!engine || !style || !ctx || this.state === 'stopped') return;
    // Never before the start of what is scheduled (the next pass can be queued a moment early).
    const from = Math.max(ctx.currentTime, at ?? 0, this.mode === 'song' ? this.songStart : this.passStart);
    if (this.mode === 'song') {
      const map = this.songTempos;
      const start = this.songStart;
      scheduleAutomation(engine, style, automationTimeline(style, songSpans(style, this.song)), (tick) => start + tempoSeconds(map, tick), from);
      return;
    }
    const sec = this.section ? style.sections[this.section] : undefined;
    if (!sec || !this.section) return;
    const tickSec = tickSeconds(style.tempo);
    const start = this.passStart;
    const timeline = automationTimeline(style, [{ section: this.section, start: 0, length: sectionTicks(style, sec) }]);
    scheduleAutomation(engine, style, timeline, (tick) => start + tick * tickSec, from);
  }
  /** Seconds a tick lasts at the style's tempo as last seen (to follow a tempo change while playing). */
  private sectionTickSec = 0;

  /** Load the style's song into song mode's lists. */
  private loadSong(style: Style) {
    this.song = this.practice?.song ?? songOf(style);
    const all = withSongTracks(style);
    this.songStyle = all;
    // Each part's groove (swing, feel) is heard, not written: applied here.
    // A gliding part's slides become one note with bends (app/glide.ts).
    this.songList = glideTimed(all, grooveTimed(all, songNotes(all, this.song)));
    this.songChanges = songChordChanges(style, this.song);
    this.songTempos = songTempoMap(style, this.song);
    this.songLen = this.practiceLength(style);
  }

  /** Song mode's length: the whole song, or up to where practice stops it. */
  private practiceLength(style: Style): number {
    const all = songBars(this.song) * barTicks(style);
    const end = this.practice?.end;
    return end !== null && end !== undefined ? Math.max(0, Math.min(all, end)) : all;
  }

  /**
   * Practice: play `song` (null: the style's own again) in song mode, and
   * stop at song tick `end` (null: its end). Takes effect from the next
   * playSong.
   */
  setPractice(song: SongPart[] | null, end: number | null = null) {
    this.practice = song ? { song, end } : null;
  }

  /** Practice's "Wait for me": move where the song stops while it plays (later only, so nothing scheduled is lost). */
  setPracticeEnd(end: number | null) {
    if (!this.practice) return;
    this.practice.end = end;
    if (this.mode === 'song' && this.style) this.songLen = Math.max(this.songTo, this.practiceLength(this.style));
  }

  /** Index of the first song note starting at or after `tick`. */
  private firstNoteFrom(tick: number): number {
    let lo = 0;
    let hi = this.songList.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.songList[mid]!.start < tick) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private mixOf(t: Track, s: Style) {
    // In the song, a soloed audio track silences the parts not soloed.
    const solo = s.tracks.some((x) => x.solo) || (this.mode === 'song' && audioSolo(s));
    const { fx, reverb } = trackMix(t);
    return { volume: t.volume, pan: t.pan, reverb, mute: t.mute || (solo && !t.solo), fx };
  }

  /**
   * A note of a part not heard (muted, or another part soloed): told to the
   * engine all the same, so the parts ducking from it keep pumping.
   */
  private cue(engine: SoundEngine, track: Track, pitch: number, when: number) {
    if (!engine.cue || !this.style?.tracks.some((t) => playedFx(t)?.duck?.on || shaperListens(playedFx(t)))) return;
    const sound = soundAt(track, pitch);
    this.cues.push({ handle: engine.cue(track.id, sound.voice, sound.pitch, when), at: when });
    if (this.cues.length > 64) this.cues = this.cues.filter((c) => c.at > (this.ctx?.currentTime ?? 0));
  }
  private cues: { handle: NoteHandle; at: number }[] = [];

  /** The output's level now (null before the sound has started). */
  meter() {
    return masterBus.meter() ?? this.engine?.meter?.() ?? null;
  }

  position(): Position {
    const now = this.ctx?.currentTime ?? 0;
    if (this.mode === 'song' && this.style) return this.songPosition(now, this.style);
    let tick = 0;
    if (this.style && this.section && this.state !== 'stopped') {
      tick = Math.max(0, (now - this.passStart) / tickSeconds(this.style.tempo));
      const sec = this.style.sections[this.section];
      if (sec && this.state === 'playing') tick = Math.min(tick, sectionTicks(this.style, sec));
    }
    const countBar =
      this.state === 'counting' && this.style
        ? Math.min(this.countBars, Math.floor(this.countBars + (now - this.passStart) / (tickSeconds(this.style.tempo) * barTicks(this.style))) + 1)
        : 0;
    return { state: this.state, section: this.section, tick, next: this.next, countBar, loading: this.loadingSounds, fade: this.fadeState() };
  }

  private songPosition(now: number, style: Style): Position {
    const base: Position = {
      state: this.state,
      section: this.section,
      tick: 0,
      next: null,
      countBar: 0,
      loading: this.loadingSounds,
      fade: this.fadeState(),
    };
    if (this.state === 'stopped' || this.songLen <= 0) return base;
    let songTick = tempoTick(this.songTempos, now - this.songStart);
    // Just after a loop back to the start was scheduled, the end of the song is still being heard.
    if (songTick < 0 && this.loopSong) songTick += this.songLen;
    songTick = Math.min(this.songLen, Math.max(0, songTick));
    const bar = barTicks(style);
    const songBar = songTick / bar;
    const at = partAt(this.song, Math.min(songBar, this.songLen / bar - 1e-9));
    let tick = 0;
    let section = this.section;
    if (at) {
      const part = this.song[at.index]!;
      section = part.section;
      const secBars = style.sections[part.section]?.bars ?? part.bars;
      tick = (at.offset % Math.max(1, secBars)) * bar + (songTick - Math.floor(songBar) * bar);
    }
    return { ...base, section, tick, songTick, songBar };
  }

  /** In song mode (the last thing played was the song). */
  isSong() {
    return this.mode === 'song';
  }

  /**
   * Play the style's song from bar `fromBar` (0-based) to its end: each part
   * loops its section to fill its bars, each bar in its chord. Stops at the
   * end, or starts again when `loopSong` is on. `countIn`: bars of clicks
   * first (at the tempo of the bar it starts from), to record along.
   */
  async playSong(fromBar = 0, countIn = 0): Promise<void> {
    const style = this.style;
    if (!style) return;
    // The audio starts now (while the tap counts as one), the sounds load meanwhile.
    const started = this.start();
    // Recorded sounds load on first use: wait for this style's (and its played notes' sounds), so no note is lost.
    const all = withSongTracks(style);
    const engine = await this.soundsFor(all, started);
    if (!engine) return;
    if (!this.style) return;
    this.mode = 'song';
    for (const t of all.tracks) engine.mix(t.id, this.mixOf(t, all));
    for (const t of all.tracks) this.mixed.add(t.id);
    engine.bus?.(style.mixer);
    this.stopSounding(this.ctx!.currentTime);
    this.recTrack = null;
    this.loadSong(style);
    const total = songBars(this.song);
    if (!total) return;
    const bar = barTicks(style);
    const from = Math.max(0, Math.min(total - 1, Math.floor(Number.isFinite(fromBar) ? fromBar : 0)));
    // Practice may start inside a bar (a chord change on its third beat).
    this.songTo = this.practice && Number.isFinite(fromBar) ? Math.round(Math.max(0, Math.min(total, fromBar)) * bar) : from * bar;
    const t0 = this.ctx!.currentTime + 0.06;
    // Count-in clicks: whole bars at the tempo of the bar playing starts from.
    const bars = Math.max(0, Math.min(4, Math.round(countIn)));
    const beat = tickSeconds(tempoAt(this.songTempos, this.songTo)) * ((PPQ * 4) / style.beatUnit);
    for (let i = 0; i < bars * style.beatsPerBar; i++) this.click(t0 + i * beat, i % style.beatsPerBar === 0);
    const begin = t0 + bars * style.beatsPerBar * beat;
    this.songFrom = tempoSeconds(this.songTempos, this.songTo);
    this.songStart = begin - this.songFrom;
    this.songTempo = 0;
    this.run++;
    this.runFrom = begin;
    midiOut.started(begin);
    this.songCursor = this.firstNoteFrom(this.songTo);
    this.songShown = -1;
    this.next = null;
    this.pendingMain = null;
    this.countBars = 0;
    const at = partAt(this.song, from);
    this.section = at ? this.song[at.index]!.section : null;
    this.state = 'playing';
    // The integrated loudness measures from each start.
    masterBus.resetMeter();
    this.automate(this.songStart + tempoSeconds(this.songTempos, this.songTo));
    clearInterval(this.timer);
    this.timer = setInterval(() => this.pump(), TICK_MS);
    this.pump();
    this.emit();
    this.sendSongTiming();
  }

  /** Song mode's scheduling: the notes of the next AHEAD seconds, the chord shown, the end. */
  private pumpSong(style: Style, engine: SoundEngine, now: number) {
    this.sounding = this.sounding.filter((s) => s.end > now);
    const map = this.songTempos;
    const until = now + AHEAD;
    this.markShapers(this.songStyle ?? style, engine, now, until);
    const len = this.songLen;
    const lenSec = tempoSeconds(map, len);
    if (len <= 0) {
      this.stop();
      return;
    }
    const all = this.songStyle ?? style;
    const tracks = new Map(all.tracks.map((t) => [t.id, t]));
    const solo = all.tracks.some((t) => t.solo) || audioSolo(style);
    const feeds = solo ? soloFeeds(all) : null;
    for (let guard = 0; guard < 4; guard++) {
      const toTick = Math.min(len, tempoTick(map, until - this.songStart));
      if (toTick > this.songTo) {
        for (; this.songCursor < this.songList.length; this.songCursor++) {
          const n = this.songList[this.songCursor]!;
          if (n.start >= toTick) break;
          if (n.start < this.songTo) continue;
          const track = tracks.get(n.track);
          if (!track) continue;
          if (track.mute || (solo && !track.solo && !feeds?.has(track.id))) {
            this.cue(engine, track, n.pitch, this.songStart + tempoSeconds(map, n.start));
            continue;
          }
          const when = this.songStart + tempoSeconds(map, n.start);
          const dur = Math.max(0.02, tempoSeconds(map, n.start + n.length) - (when - this.songStart));
          const start = this.songStart;
          const extra: NoteExtra | undefined = n.steps
            ? {
                bends: bendsOf(
                  n.pitch,
                  n.steps.map((st) => ({ at: start + tempoSeconds(map, st.start), pitch: st.pitch, ms: st.ms })),
                  when + dur,
                ),
              }
            : undefined;
          // A drum key plays its layers too (app/layers.ts).
          const handle = playKey(engine, track, n.pitch, n.velocity, when, undefined, extra);
          handle.stop(when + dur);
          this.sounding.push({ handle, track, written: n.pitch, velocity: n.velocity, end: when + dur });
        }
        this.songTo = toTick;
      }
      if (toTick < len) break;
      if (!this.loopSong) {
        // Everything is scheduled: stop once the last bar has been heard (the notes ring on).
        if (now >= this.songStart + lenSec) {
          resetAutomation(engine, style, now);
          clearInterval(this.timer);
          this.timer = undefined;
          if (this.songTempo) setSynthTempo(style.tempo);
          this.songTempo = 0;
          this.state = 'stopped';
          this.emit();
        }
        return;
      }
      this.songStart += lenSec;
      this.songTo = 0;
      this.songCursor = 0;
      this.automate(this.songStart);
      this.songFrom = 0;
      this.sendSongTiming(true);
    }
    // The chord shown follows the chord being heard (a bar with two chords shows each on its beat).
    let heard = tempoTick(map, now - this.songStart);
    if (heard < 0 && this.loopSong) heard = tempoTick(map, now - this.songStart + lenSec);
    if (heard < 0 || heard >= len) return;
    // Synth presets' tempo delays and synced LFOs follow the part's tempo.
    const tempo = tempoAt(map, heard);
    if (tempo !== this.songTempo) {
      this.songTempo = tempo;
      setSynthTempo(tempo);
    }
    const ci = changeAt(this.songChanges, heard);
    if (ci >= 0 && ci !== this.songShown) {
      this.songShown = ci;
      this.chord = this.songChanges[ci]!.chord;
      const at = partAt(this.song, Math.floor(heard / barTicks(style)));
      if (at) this.section = this.song[at.index]!.section;
      this.emit();
    }
  }

  isPlaying() {
    return this.state !== 'stopped';
  }

  /** Play from the start of `section` (after `countIn` bars of clicks). */
  async play(section: SectionId, countIn = 0) {
    if (!this.style?.sections[section]) return;
    this.mode = 'section';
    const started = this.start();
    const engine = await this.soundsFor(this.style, started);
    if (!engine) return;
    if (!this.style?.sections[section]) return;
    for (const t of this.style.tracks) engine.mix(t.id, this.mixOf(t, this.style));
    for (const t of this.style.tracks) this.mixed.add(t.id);
    engine.bus?.(this.style.mixer);
    this.stopSounding(this.ctx!.currentTime);
    this.sectionTickSec = tickSeconds(this.style.tempo);
    this.section = section;
    this.next = null;
    this.run++;
    this.runTicks = 0;
    if (this.grid?.on) this.grid.restart(0);
    if (isMain(section)) this.main = section;
    if (this.fadeArmed) this.startFade('in');
    const t0 = this.ctx!.currentTime + 0.06;
    this.countBars = countIn;
    this.passStart = t0 + countIn * barTicks(this.style) * tickSeconds(this.style.tempo);
    this.runFrom = this.passStart;
    midiOut.started(this.passStart);
    this.scheduledTo = 0;
    this.clickedTo = countIn > 0 ? -countIn * this.beatsPerBar() - 1 : -1;
    this.state = countIn > 0 ? 'counting' : 'playing';
    masterBus.resetMeter();
    this.jam?.pass(section, this.passStart, this.sectionTickSec);
    if (countIn > 0) this.scheduleCountIn(t0, countIn);
    this.automate(this.passStart);
    clearInterval(this.timer);
    this.timer = setInterval(() => this.pump(), TICK_MS);
    this.pump();
    this.emit(); // The song's audio tracks stop with the song.
    this.sendSongTiming();
  }

  stop() {
    if (this.jam && this.mode === 'section' && this.state !== 'stopped' && this.ctx) this.jam.end(this.ctx.currentTime);
    midiOut.stopped();
    this.startToken++;
    this.endFade();
    this.loadingSounds = false;
    clearInterval(this.timer);
    this.timer = undefined;
    if (this.ctx) this.stopSounding(this.ctx.currentTime);
    if (this.ctx && this.engine && this.style) resetAutomation(this.engine, this.style, this.ctx.currentTime);
    const grid = this.gridNow();
    if (grid && this.ctx) this.lastGrid = { ...grid, to: this.ctx.currentTime };
    this.state = 'stopped';
    this.next = null;
    // A song part's own tempo is over: the synths follow the style's again.
    if (this.songTempo && this.style) setSynthTempo(this.style.tempo);
    this.songTempo = 0;
    this.emit();
    this.sendSongTiming();
  }

  /** Stop at once, every sound (the panic button). */
  silence() {
    this.stop();
    this.engine?.silence();
    for (const h of this.held.values()) h.handle.stop(this.ctx?.currentTime ?? 0);
    this.held.clear();
  }

  /**
   * Choose the next section the way a keyboard does: a Main waits for the bar
   * line, with its fill first; a fill, break or ending plays from the next bar.
   */
  queue(section: SectionId) {
    if (!this.style?.sections[section]) return;
    if (this.state === 'stopped' || this.mode === 'song') {
      void this.play(section);
      return;
    }
    if (isMain(section) && section !== this.section) {
      const fill = fillFor[section];
      this.next = fill && this.style.sections[fill] && !this.loopOne ? fill : section;
      this.pendingMain = section;
    } else {
      this.next = section;
    }
    this.emit();
  }
  private pendingMain: SectionId | null = null;

  /**
   * Changing the chord: sounding notes of the parts that follow it move at
   * once. While the Chord Looper plays the chords, a chord from anywhere else
   * is not taken (as on the keyboard: the left hand is free).
   */
  setChord(chord: Chord, from?: 'loop') {
    if (from !== 'loop' && this.loopPlaying()) {
      this.emit();
      return;
    }
    this.chord = chord;
    if (this.jam && this.ctx) this.jam.chord(chord, this.ctx.currentTime);
    // The song has its own chords: a chord played over it only changes what is shown.
    if (this.mode === 'song' && this.state !== 'stopped') {
      this.emit();
      return;
    }
    if (!this.ctx || !this.style || !this.engine) return;
    const now = this.ctx.currentTime;
    const keep: Sounding[] = [];
    for (const s of this.sounding) {
      if (s.end <= now || s.track.follow === 'fixed') {
        if (s.end > now) keep.push(s);
        continue;
      }
      // Not started yet: it plays at its own time, fitted to the chord it will sound over.
      if (s.at !== undefined && s.at > now + 0.004 && s.dur !== undefined) {
        const want = (s.runTick !== undefined ? this.chordLoop?.chordAt(s.runTick) : null) ?? this.chord;
        if (s.chord && sameNotes(s.chord, want)) {
          keep.push(s);
          continue;
        }
        s.handle.stop(now + 0.002);
        const pitch = this.fit(s.written, s.track, want);
        if (pitch === null) continue;
        const handle = playKey(this.engine, s.track, pitch, s.velocity, s.at);
        handle.stop(s.at + s.dur);
        keep.push({ ...s, handle, chord: want });
        continue;
      }
      s.handle.stop(now + 0.01);
      // RTR: Stop lets the note end here; Retrigger To Root starts it again on the new root.
      const rtr = s.track.rtr ?? 'retrigger';
      if (rtr === 'stop') continue;
      // A glide: the pitch it has slid to by now, and the slides still to come (fitted to the new chord).
      const reached = s.steps?.filter((st) => st.at <= now).pop();
      const written = reached?.written ?? s.written;
      const ahead = s.steps?.filter((st) => st.at > now);
      const fitted = this.fit(written, s.track);
      const pitch = fitted !== null && rtr === 'retriggerToRoot' && !this.recTrack ? rootInOctave(fitted, this.chord) : fitted;
      if (pitch === null || s.end - now < 0.03) continue;
      const bends = ahead?.length
        ? bendsOf(
            pitch,
            ahead.map((st) => ({ at: st.at, pitch: this.fit(st.written, s.track), ms: st.ms })),
            s.end,
          )
        : [];
      const handle = this.engine.noteOn(s.track.id, s.track.voice, pitch, s.velocity, now + 0.005, undefined, bends.length ? { bends } : undefined);
      handle.stop(s.end);
      keep.push({ ...s, handle, written, ...(ahead?.length ? { steps: ahead } : { steps: undefined }) });
    }
    this.sounding = keep;
    this.emit();
  }

  private fit(pitch: number, track: Track, chord: Chord = this.chord): number | null {
    if (!this.style || track.follow === 'fixed') return pitch;
    // While recording, parts are written over the source chord: play them as written.
    if (this.recTrack) return pitch;
    return fitExact(pitch, this.style.source, chord, track.follow, trackFit(track));
  }

  /** The Chord Looper is playing its chords now. */
  private loopPlaying(): boolean {
    if (!this.chordLoop) return false;
    const t = this.runTick();
    return t !== null && this.chordLoop.chordAt(t) !== null;
  }

  /**
   * Ticks of the playing's run at the audio clock's `at` (now when left
   * out): from when Play was pressed, through every section and fill played
   * since. Null when the style isn't playing sections.
   */
  runTick(at?: number): number | null {
    if (!this.ctx || !this.style || this.mode !== 'section' || this.state !== 'playing' || !this.section) return null;
    return this.runTicks + ((at ?? this.ctx.currentTime) - this.passStart) / tickSeconds(this.style.tempo);
  }

  /** Which run of playing it is (each Play starts a new one). */
  runId(): number {
    return this.run;
  }

  /** Ticks a bar of the open style. */
  barTicks(): number {
    return this.style ? barTicks(this.style) : PPQ * 4;
  }

  /** Ticks a beat of the open style. */
  beatTicks(): number {
    return (PPQ * 4) / (this.style?.beatUnit ?? 4);
  }

  /** Told when Section Reset starts the section again. */
  onReset(l: (runTick: number) => void): () => void {
    this.resetListeners.add(l);
    return () => this.resetListeners.delete(l);
  }

  /**
   * Section Reset: the section playing starts again from its first bar now
   * (as the keyboard's button does). The run carries on from the next whole
   * bar, so the Chord Looper and Capture stay on the bar grid.
   */
  resetSection(): boolean {
    const ctx = this.ctx;
    const style = this.style;
    if (!ctx || !style || this.mode !== 'section' || this.state !== 'playing' || !this.section) return false;
    const at = ctx.currentTime + 0.02;
    const tickSec = tickSeconds(style.tempo);
    const played = Math.max(0, (at - this.passStart) / tickSec);
    const bar = barTicks(style);
    this.stopSounding(at);
    this.runTicks = Math.ceil((this.runTicks + played) / bar - 1e-6) * bar;
    if (this.grid?.on) this.grid.restart(this.runTicks);
    this.passStart = at;
    this.scheduledTo = 0;
    this.clickedTo = -1;
    this.jam?.pass(this.section, at, tickSec);
    this.automate(at);
    for (const l of this.resetListeners) l(this.runTicks);
    this.pump();
    this.emit();
    return true;
  }

  /**
   * Following the keyboard's MIDI clock (play/follow.ts): the keyboard was at
   * `beats` (quarter notes from its start) at audio-clock time `at`. The bar
   * lines are moved to meet the keyboard's: a small drift a little at a time,
   * a big one (the start) at once. Notes already handed to the engine keep
   * their time; what comes next follows. Returns the seconds moved.
   */
  followBeat(beats: number, at: number): number {
    const style = this.style;
    if (!style || !this.ctx || this.state !== 'playing') return 0;
    const tickSec = tickSeconds(style.tempo);
    const bar = barTicks(style);
    const target = beats * PPQ;
    const actual = this.mode === 'song' ? tempoTick(this.songTempos, at - this.songStart) : (at - this.passStart) / tickSec;
    if (!Number.isFinite(actual)) return 0;
    // Only the place in the bar counts (a section loops; the song may have started from another bar).
    let err = (actual - target) % bar;
    if (err >= bar / 2) err -= bar;
    if (err < -bar / 2) err += bar;
    const errSec = err * tickSec;
    if (Math.abs(errSec) < 0.004) return 0;
    const move = Math.abs(errSec) > 0.03 ? errSec : errSec / 2;
    if (this.mode === 'song') {
      this.songStart += move;
      // The audio tracks are told only of a real jump (a few milliseconds of drift they ride out).
      if (move === errSec) this.sendSongTiming();
    } else {
      this.passStart += move;
      this.jam?.retime(this.passStart, tickSec, this.ctx.currentTime);
    }
    return move;
  }

  private beatsPerBar() {
    return this.style?.beatsPerBar ?? 4;
  }

  private scheduleCountIn(t0: number, bars: number) {
    if (!this.style) return;
    const beat = tickSeconds(this.style.tempo) * ((PPQ * 4) / this.style.beatUnit);
    for (let i = 0; i < bars * this.style.beatsPerBar; i++) this.click(t0 + i * beat, i % this.style.beatsPerBar === 0);
  }

  private click(when: number, accent: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.value = accent ? 1760 : 1320;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.06);
    osc.connect(g).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + 0.08);
    osc.onended = () => g.disconnect();
  }

  /** Schedule what falls within the next AHEAD seconds. */
  private pump() {
    const ctx = this.ctx;
    const style = this.style;
    const engine = this.engine;
    if (!ctx || !style || !engine) return;
    if (this.mode === 'song') {
      this.pumpSong(style, engine, ctx.currentTime);
      return;
    }
    if (!this.section) return;
    const now = ctx.currentTime;
    if (this.state === 'counting' && now >= this.passStart - 0.005) {
      this.state = 'playing';
      this.emit();
    }
    this.sounding = this.sounding.filter((s) => s.end > now);
    const until = now + AHEAD;
    // Several passes can fall in one window (very short sections).
    for (let guard = 0; guard < 4; guard++) {
      const sec = style.sections[this.section];
      if (!sec) {
        this.stop();
        return;
      }
      const tickSec = tickSeconds(style.tempo);
      const len = sectionTicks(style, sec);
      const fromTick = this.scheduledTo;
      // The clip grid's follow actions due in this window are launched at their bar lines first.
      if (this.grid?.on) this.grid.follow(this.runTicks + (until - this.passStart) / tickSec, this.runTicks + fromTick, followContext(style, barTicks(style)));
      // The clip grid: a scene launched takes the section over at its bar line (the clips are the grid's).
      const sceneAt = this.grid?.on ? this.grid.sceneAt() : null;
      const limit = sceneAt !== null ? Math.max(fromTick, Math.min(len, sceneAt - this.runTicks)) : len;
      const toTick = Math.min(limit, (until - this.passStart) / tickSec);
      if (toTick > fromTick) {
        this.scheduleRange(style, this.section, fromTick, toTick, tickSec);
        this.scheduledTo = toTick;
      }
      if (sceneAt !== null && this.scheduledTo >= limit) {
        const scene = this.grid!.takeScene(this.runTicks + limit);
        if (scene && style.sections[scene]) {
          this.next = scene;
          this.pendingMain = null;
          if (limit < len) {
            // Into the scene's section here, the notes already playing left to the grid.
            this.passStart += limit * tickSec;
            this.runTicks += limit;
            this.advance();
            continue;
          }
        }
      }
      // A queued Main or fill starts at the next bar line, not the section end.
      const bar = barTicks(style);
      if (this.next && this.loopOne === false && isMain(this.section) && toTick < len) {
        const nextBar = Math.ceil(fromTick / bar + 1e-9) * bar;
        if (nextBar < len && toTick >= nextBar && this.scheduledTo >= nextBar) {
          this.cut(nextBar, tickSec);
          continue;
        }
      }
      if (toTick < len) break;
      this.endOfPass(len, tickSec);
      if (this.state === 'stopped') return;
    }
    this.scheduleClicks(style, now, until);
    this.markShapers(style, engine, now, until);
  }

  /** Beats told to the Shapers so far (audio-clock time), and for which run. */
  private shapersTo = -Infinity;
  private shapersRun = -1;

  /** Tell the engine the song's place on every beat in [now, until) (the Shapers keep in time with it). */
  private markShapers(style: Style, engine: SoundEngine, now: number, until: number) {
    if (!engine.beat || !this.ctx || !style.tracks.some((t) => playedFx(t)?.shaper?.on)) return;
    if (this.shapersRun !== this.run) {
      this.shapersRun = this.run;
      this.shapersTo = -Infinity;
    }
    const song = this.mode === 'song';
    // A looping song: only up to its end (the beats after it are the next pass's, told once the pass has moved on).
    if (song && this.loopSong) until = Math.min(until, this.songStart + tempoSeconds(this.songTempos, this.songLen));
    const from = Math.max(now, this.shapersTo);
    if (until <= from) return;
    const barQn = (style.beatsPerBar * 4) / style.beatUnit;
    const tickSec = tickSeconds(style.tempo);
    // The run's tick at a time, and the time of a tick (section mode: from Play, through every pass; song mode: the song's).
    const tickAt = (t: number) => (song ? tempoTick(this.songTempos, t - this.songStart) : this.runTicks + (t - this.passStart) / tickSec);
    const timeOf = (tick: number) => (song ? this.songStart + tempoSeconds(this.songTempos, tick) : this.passStart + (tick - this.runTicks) * tickSec);
    for (let qn = Math.ceil(tickAt(from) / PPQ - 1e-9), guard = 0; guard < 64; qn++, guard++) {
      const when = timeOf(qn * PPQ);
      if (when >= until) break;
      if (when < from - 1e-9) continue;
      const bpm = song ? tempoAt(this.songTempos, Math.max(0, qn * PPQ)) : style.tempo;
      engine.beat(when, qn, bpm, barQn);
    }
    this.shapersTo = until;
  }

  /** Jump to what comes next at `atTick` of the current pass. */
  private cut(atTick: number, tickSec: number) {
    const at = this.passStart + atTick * tickSec;
    this.stopSounding(at);
    this.passStart = at;
    this.runTicks += atTick;
    this.advance();
  }

  private endOfPass(len: number, tickSec: number) {
    this.passStart += len * tickSec;
    this.runTicks += len;
    this.advance();
  }

  private advance() {
    this.scheduledTo = 0;
    this.clickedTo = -1;
    const cur = this.section!;
    const style = this.style!;
    let nxt: SectionId | null;
    if (this.next) {
      nxt = this.next;
      this.next = null;
      // After a fill comes the Main that was chosen.
      if (isFill(nxt) && this.pendingMain) {
        this.next = this.pendingMain;
      }
      this.pendingMain = null;
    } else if (this.loopOne) {
      nxt = cur;
    } else if (isEnding(cur)) {
      nxt = null;
    } else if (isIntro(cur) || isFill(cur)) {
      nxt = this.main;
    } else {
      nxt = cur;
    }
    if (!nxt || !style.sections[nxt]) {
      this.jam?.end(this.passStart);
      if (this.engine) resetAutomation(this.engine, style, this.passStart);
      this.state = 'stopped';
      clearInterval(this.timer);
      this.section = cur;
      this.emit();
      return;
    }
    this.section = nxt;
    if (isMain(nxt)) this.main = nxt;
    this.jam?.pass(nxt, this.passStart, tickSeconds(style.tempo));
    this.automate(this.passStart);
    this.emit();
  }

  private scheduleRange(style: Style, section: SectionId, from: number, to: number, tickSec: number) {
    if (this.grid?.on) {
      this.scheduleGrid(style, from, to, tickSec);
      return;
    }
    const engine = this.engine!;
    const sec = style.sections[section]!;
    const len = sectionTicks(style, sec);
    const solo = style.tracks.some((t) => t.solo);
    const feeds = solo ? soloFeeds(style) : null;
    const bar = barTicks(style);
    for (const track of style.tracks) {
      if (track.mute || (solo && !track.solo && !feeds?.has(track.id))) {
        // Not heard, but the parts ducking from it still duck.
        if (engine.cue && style.tracks.some((t) => playedFx(t)?.duck?.on || shaperListens(playedFx(t)))) {
          const g = grooveFor(style, track);
          for (const w of playedNotes(style, track, sec.notes[track.id] ?? [])) {
            const n = g ? grooveNote(w, g, bar, track.voice) : w;
            if (n.start < from || n.start >= to) continue;
            const pitch = this.fit(n.pitch, track);
            if (pitch !== null && noteVelocity(track, n.pitch, n.velocity) > 0) this.cue(engine, track, pitch, this.passStart + n.start * tickSec);
          }
        }
        continue;
      }
      // The part being recorded is heard as it is played, not played back as well (unless overdubbing it).
      const notes = sec.notes[track.id];
      if (!notes) continue;
      // The part's groove moves each note as it is heard (the notes stay as written); a glide joins notes into slides.
      for (const n of this.heard(style, track, notes, bar)) {
        if (n.start < from || n.start >= to) continue;
        // The Chord Looper's chord at the note's place in the run, else the left hand's.
        const runTick = this.runTicks + n.start;
        const chord = (track.follow !== 'fixed' ? this.chordLoop?.chordAt(runTick) : null) ?? this.chord;
        const pitch = this.fit(n.pitch, track, chord);
        const velocity = noteVelocity(track, n.pitch, n.velocity);
        if (pitch === null || velocity === 0) continue;
        const when = this.passStart + n.start * tickSec;
        // A note is cut at the section's end (left from a longer section, a bar removed).
        const dur = Math.max(0.02, Math.min(n.length, len - n.start) * tickSec);
        const steps = n.steps?.filter((st) => st.start < len).map((st) => ({ at: this.passStart + st.start * tickSec, written: st.pitch, ms: st.ms }));
        const extra: NoteExtra | undefined = steps?.length
          ? {
              bends: bendsOf(
                pitch,
                steps.map((st) => ({ at: st.at, pitch: this.fit(st.written, track, chord), ms: st.ms })),
                when + dur,
              ),
            }
          : undefined;
        // A drum key plays its layers too (app/layers.ts).
        const handle = playKey(engine, track, pitch, velocity, when, undefined, extra);
        handle.stop(when + dur);
        this.sounding.push({
          handle,
          track,
          written: n.pitch,
          velocity,
          end: when + dur,
          ...(steps?.length ? { steps } : {}),
          // Kept so a chord change before it starts can fit it again at its own time.
          ...(steps?.length ? {} : { at: when, chord, runTick, dur }),
        });
      }
    }
  }

  /**
   * The run tick a clip launched now starts at: the first bar line not yet
   * scheduled (null when the style isn't playing sections: it starts at once).
   */
  launchTick(): number | null {
    if (!this.style || this.mode !== 'section' || this.state === 'stopped' || !this.section) return null;
    return nextBarLine(this.runTicks + this.scheduledTo, barTicks(this.style));
  }

  /**
   * The clip grid's part of scheduling: ticks `from`…`to` of this pass, each
   * part playing the clip its column has there (looped from the bar it was
   * launched on), a clip launched at a bar line cutting the one before it.
   */
  private scheduleGrid(style: Style, from: number, to: number, tickSec: number) {
    const engine = this.engine!;
    const grid = this.grid!;
    const bar = barTicks(style);
    const runFrom = this.runTicks + from;
    const runTo = this.runTicks + to;
    const solo = style.tracks.some((t) => t.solo);
    const timeOf = (run: number) => this.passStart + (run - this.runTicks) * tickSec;
    // While recording into the song: what plays at each bar line.
    if (grid.recording) {
      const ids = style.tracks.map((t) => t.id);
      for (let b = nextBarLine(runFrom, bar); b < runTo; b += bar) {
        const chord = this.chordLoop?.chordAt(b) ?? this.chord;
        grid.bar(b, chordName(chord), ids, bar, (id) => style.sections[id]?.bars ?? 1);
      }
    }
    // Launches reaching their bar line: what their columns played stops there.
    const switching = new Map<string, number>();
    for (const t of style.tracks) {
      const q = grid.queued(t.id);
      if (q && q.at >= runFrom && q.at < runTo) switching.set(t.id, q.at);
    }
    for (const s of this.sounding) {
      const at = switching.get(s.track.id);
      if (at !== undefined && s.end > timeOf(at)) s.handle.stop(timeOf(at));
    }
    const feeds = solo ? soloFeeds(style) : null;
    for (const track of style.tracks) {
      if (track.mute || (solo && !track.solo && !feeds?.has(track.id))) continue;
      for (const seg of grid.segments(track.id, runFrom, runTo)) {
        const clip = seg.clip;
        const sec = clip ? style.sections[clip.section] : undefined;
        const notes = sec?.notes[track.id];
        if (!clip || !sec || !notes?.length) continue;
        const len = sectionTicks(style, sec);
        if (!(len > 0)) continue;
        // Where the column changes next (its notes are cut there).
        const q = grid.queued(track.id);
        const cutAt = q && q.at > seg.from ? q.at : Infinity;
        const heard = this.heard(style, track, notes, bar);
        for (let k = Math.floor((seg.from - clip.start) / len); clip.start + k * len < seg.to; k++) {
          const passRun = clip.start + k * len;
          for (const n of heard) {
            const run = passRun + n.start;
            if (run < seg.from || run >= seg.to || n.start >= len) continue;
            const chord = (track.follow !== 'fixed' ? this.chordLoop?.chordAt(run) : null) ?? this.chord;
            const pitch = this.fit(n.pitch, track, chord);
            const velocity = noteVelocity(track, n.pitch, n.velocity);
            if (pitch === null || velocity === 0) continue;
            const when = timeOf(run);
            const ticks = Math.min(n.length, len - n.start, cutAt - run);
            const dur = Math.max(0.02, ticks * tickSec);
            const handle = playKey(engine, track, pitch, velocity, when);
            handle.stop(when + dur);
            this.sounding.push({ handle, track, written: n.pitch, velocity, end: when + dur, at: when, chord, runTick: run, dur });
          }
        }
      }
    }
    grid.promote(runTo - 1);
  }

  /** A part's notes of a section as heard: grooved, and with its glides worked out (kept until the notes or settings change). */
  private heard(style: Style, track: Track, written: Note[], bar: number): Heard {
    // The part's step order (app/stepOrder.ts), kept until the notes or the order change.
    const notes = this.ordered(track, written, bar);
    const groove = grooveFor(style, track);
    const gliding = glides(track, notes);
    if (!groove && !gliding) return notes;
    const kept = this.heardCache.get(notes);
    if (kept && kept.groove === groove && kept.glide === track.glide && kept.bar === bar) return kept.out;
    const grooved = groove ? notes.map((n) => grooveNote(n, groove, bar, track.voice)) : notes;
    const out: Heard = gliding ? glideChains(grooved, track.glide) : grooved;
    this.heardCache.set(notes, { groove, glide: track.glide, bar, out });
    return out;
  }
  private heardCache = new WeakMap<Note[], { groove: unknown; glide: Track['glide']; bar: number; out: Heard }>();

  /** A part's notes in its step order (the same notes when it plays forward). */
  private ordered(track: Track, notes: Note[], bar: number): Note[] {
    if (!reorders(track.order)) return notes;
    const kept = this.orderCache.get(notes);
    if (kept && kept.order === track.order && kept.bar === bar) return kept.out;
    const out = orderNotes(notes, track.order, bar);
    this.orderCache.set(notes, { order: track.order, bar, out });
    return out;
  }
  private orderCache = new WeakMap<Note[], { order: Track['order']; bar: number; out: Note[] }>();

  private scheduleClicks(style: Style, now: number, until: number) {
    if (!this.metronome || (!this.recTrack && !this.clickAlways) || this.state !== 'playing' || this.mode === 'song') return;
    const beatTicks = (PPQ * 4) / style.beatUnit;
    const beatSec = beatTicks * tickSeconds(style.tempo);
    let b = Math.max(this.clickedTo + 1, Math.ceil((now - this.passStart) / beatSec - 1e-6));
    for (; this.passStart + b * beatSec < until; b++) {
      if (b < 0) continue;
      this.click(this.passStart + b * beatSec, b % style.beatsPerBar === 0);
      this.clickedTo = b;
    }
  }

  private stopSounding(at: number) {
    for (const s of this.sounding) if (s.end > at) s.handle.stop(at);
    this.sounding = [];
    for (const c of this.cues) if (c.at > at) c.handle.stop(at);
    this.cues = [];
  }

  // ---- Fade In / Fade Out (the master volume) --------------------------------

  private fadeArmed = false;
  private fading: { dir: 'in' | 'out'; at: number; from: number; timer: ReturnType<typeof setInterval> } | null = null;
  /** The master volume now (0–1), while fading. */
  private masterLevel = 1;

  fadeState(): FadeState {
    if (this.fading) return this.fading.dir;
    return this.fadeArmed ? 'armed' : null;
  }

  /**
   * The Fade In/Out button, as on the keyboard: while stopped it arms Fade
   * In (the next start fades in over five seconds; again to disarm); while
   * playing it fades out over five seconds and stops.
   */
  fadeButton() {
    if (this.state === 'stopped') {
      this.fadeArmed = !this.fadeArmed;
      this.emit();
      return;
    }
    if (this.fading?.dir === 'out') return;
    this.startFade('out');
    this.emit();
  }

  private setMaster(level: number) {
    this.masterLevel = Math.max(0, Math.min(1, level));
    this.engine?.master(this.masterLevel);
  }

  private startFade(dir: 'in' | 'out') {
    if (this.fading) clearInterval(this.fading.timer);
    this.fadeArmed = false;
    const clock = () => (this.ctx ? this.ctx.currentTime : performance.now() / 1000);
    const from = dir === 'in' ? 0 : this.masterLevel;
    if (dir === 'in') this.setMaster(0);
    const at = clock();
    const timer = setInterval(() => {
      if (!this.fading) return;
      const level = fadeLevel(dir, from, clock() - at, FADE_SECONDS);
      this.setMaster(level);
      if (dir === 'in' && level >= 1) {
        clearInterval(timer);
        this.fading = null;
        this.emit();
      } else if (dir === 'out' && level <= 0) {
        // Faded out: stop, and bring the volume back for the next start.
        this.stop();
      }
    }, 50);
    this.fading = { dir, at, from, timer };
  }

  /** Stop any fade (and arming), back to full volume. */
  private endFade() {
    if (this.fading) clearInterval(this.fading.timer);
    const was = this.fading;
    this.fading = null;
    if (was || this.masterLevel !== 1) {
      // After a fade out, the last notes' tails stay silent, then the volume comes back.
      if (was?.dir === 'out') setTimeout(() => !this.fading && this.setMaster(1), 400);
      else this.setMaster(1);
    }
  }

  // ---- The hand voices of Play live (Right 1, Right 2, Left) ----------------

  /** Each hand voice's mix, kept to set again when the engine starts. */
  private handMixes = new Map<string, TrackMix>();
  private handMixesOn: SoundEngine | null = null;

  /** Set the mix of a hand voice's channel (`channel`: a name no track uses). */
  handMix(channel: string, mix: TrackMix) {
    this.handMixes.set(channel, mix);
    this.engine?.mix(channel, mix);
  }

  /** Start a note of a hand voice now; stop it with the handle. */
  async handNote(channel: string, voice: string, pitch: number, velocity: number): Promise<NoteHandle> {
    const engine = await this.start();
    // The mixes set before the engine was made reach it with the first note.
    if (this.handMixesOn !== engine) {
      this.handMixesOn = engine;
      for (const [ch, m] of this.handMixes) engine.mix(ch, m);
    }
    const p = Math.max(0, Math.min(127, pitch));
    const v = Math.max(1, Math.min(127, velocity));
    const at = this.ctx!.currentTime;
    const handle = engine.noteOn(channel, voice, p, v, at);
    const jam = this.jam;
    // Kept when its key is let go: by Capture MIDI, and by a Jam while one records.
    return {
      stop: (when: number) => {
        handle.stop(when);
        this.capture(channel, p, v, at, when);
        jam?.note(channel, voice, p, v, at, when, false);
      },
    };
  }

  /** The Main that comes after an intro or a fill (a Main chosen while stopped, a registration). */
  setMain(section: SectionId) {
    if (isMain(section)) this.main = section;
  }

  // ---- Playing live (pads, keys, a MIDI keyboard) --------------------------

  /** A key or pad pressed on `track` (sounds now; recorded if recording). */
  async keyDown(track: Track, pitch: number, velocity: number) {
    const engine = await this.start();
    const at = this.ctx!.currentTime;
    this.held.get(pitch)?.handle.stop(at);
    const handle = playKey(engine, track, pitch, noteVelocity(track, pitch, velocity), at);
    this.held.set(pitch, { pitch, velocity, at, handle });
  }

  keyUp(track: Track, pitch: number) {
    const h = this.held.get(pitch);
    if (!h || !this.ctx) return;
    this.held.delete(pitch);
    const now = this.ctx.currentTime;
    h.handle.stop(now);
    this.recordNote(track, h, now);
  }

  /** A drum hit: no key up (one-shot), recorded at once with a short length. */
  async hit(track: Track, pitch: number, velocity: number) {
    const engine = await this.start();
    const at = this.ctx!.currentTime;
    playKey(engine, track, pitch, noteVelocity(track, pitch, velocity), at, 0.5);
    this.recordNote(track, { pitch, velocity, at, handle: { stop() {} } }, at + 0.05);
  }

  // ---- The arpeggiator (play/liveArp.ts) --------------------------------------

  /** An arpeggiator step on `track`: sounds at `when` (audio clock) for `dur` seconds; recorded while recording. */
  async arpNote(track: Track, pitch: number, velocity: number, when: number, dur: number) {
    const engine = await this.start();
    const handle = playKey(engine, track, pitch, noteVelocity(track, pitch, velocity), when);
    handle.stop(when + dur);
    // Heard exactly when scheduled: recorded there (no allowance for a player's lag).
    this.recordNote(track, { pitch, velocity, at: when, handle }, when + dur, false);
  }

  /** An arpeggiator step of a hand voice (Play live) at `when` for `dur` seconds. */
  async handNoteAt(channel: string, voice: string, pitch: number, velocity: number, when: number, dur: number) {
    const engine = await this.start();
    if (this.handMixesOn !== engine) {
      this.handMixesOn = engine;
      for (const [ch, m] of this.handMixes) engine.mix(ch, m);
    }
    const p = Math.max(0, Math.min(127, pitch));
    engine.noteOn(channel, voice, p, Math.max(1, Math.min(127, velocity)), when).stop(when + dur);
    this.capture(channel, p, Math.max(1, Math.min(127, velocity)), when, when + dur, false);
    this.jam?.note(channel, voice, p, Math.max(1, Math.min(127, velocity)), when, when + dur, true);
  }

  /** The beat the arpeggiator locks to while the style plays: when tick 0 is heard and a tick's length; null when stopped. */
  arpClock(): { origin: number; tickSec: number } | null {
    const style = this.style;
    if (!style || !this.ctx || this.state === 'stopped') return null;
    if (this.mode === 'song') {
      const now = this.ctx.currentTime;
      const heard = tempoTick(this.songTempos, now - this.songStart);
      const tickSec = tickSeconds(tempoAt(this.songTempos, Math.max(0, heard)));
      return { origin: now - heard * tickSec, tickSec };
    }
    return { origin: this.passStart, tickSec: tickSeconds(style.tempo) };
  }

  /** Where a track's Shaper is in its curve now (null: not playing through one). */
  shaperPhase(track: string): { phase: number; value: number } | null {
    return this.engine?.shaperPhase?.(track) ?? null;
  }

  /** Seconds a tick lasts at the style's tempo. */
  styleTickSec(): number {
    return tickSeconds(this.style?.tempo ?? 120);
  }

  /**
   * Capture MIDI keeps every note played (`source`: the part or hand), with
   * its place on the bar grid of the playing, or its time while stopped.
   */
  private capture(source: string, pitch: number, velocity: number, at: number, upAt: number, compensate = true) {
    const style = this.style;
    const ctx = this.ctx;
    if (!style || !ctx) return;
    // What was heard was late by the output's latency: the player played to that.
    const t = at - (compensate ? (ctx.outputLatency || 0) + (ctx.baseLatency || 0) : 0);
    const held = Math.max(0.01, upAt - at);
    let tickSec = tickSeconds(style.tempo);
    let run: number | null = null;
    let tick = 0;
    if (this.state !== 'stopped' && this.mode === 'section' && this.section) {
      run = this.run;
      tick = this.runTicks + (t - this.passStart) / tickSec;
    } else if (this.state === 'playing' && this.mode === 'song') {
      run = this.run;
      tick = tempoTick(this.songTempos, t - this.songStart);
      tickSec = tickSeconds(tempoAt(this.songTempos, Math.max(0, tick)));
    }
    captureMemory.add({ source, pitch, velocity, run, tick, ticks: held / tickSec, at: t, held, tickSec, section: run === null ? null : this.section });
  }

  private recordNote(track: Track, h: Held, upAt: number, compensate = true) {
    this.capture(track.id, h.pitch, h.velocity, h.at, upAt, compensate);
    const style = this.style;
    const ctx = this.ctx;
    if (!style || !ctx || this.mode === 'song' || this.recTrack !== track.id || this.state !== 'playing' || !this.section) return;
    const sec = style.sections[this.section];
    if (!sec) return;
    // What was heard was late by the output's latency: the player played to that.
    const late = compensate ? (ctx.outputLatency || 0) + (ctx.baseLatency || 0) : 0;
    const tickSec = tickSeconds(style.tempo);
    const len = sectionTicks(style, sec);
    const wrap = (t: number) => ((t % len) + len) % len;
    const start = wrap(Math.round((h.at - late - this.passStart) / tickSec));
    const length = Math.max(PPQ / 16, Math.round((upAt - h.at) / tickSec));
    this.onRecorded?.({
      section: this.section,
      track: track.id,
      note: { id: newId('n'), pitch: h.pitch, start, length: Math.min(length, len), velocity: h.velocity },
    });
  }
}

/** The one transport of the page. */
export const transport = new Transport();
