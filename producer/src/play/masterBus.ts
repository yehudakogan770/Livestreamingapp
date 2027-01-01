// The end of the playing sound: everything heard (the parts from the sound
// engine, the song's audio tracks) goes through the mastering chain
// (audio/mastering/live.ts) to the speakers. Here too: listening to the
// mastered mix against the original (A/B, at the same loudness if wanted),
// and the reference song played in place of the mix, level-matched.
//
// The transport attaches it to its audio context and tells it the open
// style; the Mix page's Mastering and Reference panels drive the rest.

import type { MasteringFx } from '../model';
import type { SoundEngine } from '../audio/types';
import type { MeterReading } from '../audio/channelFx';
import { LiveMaster, type LiveReading } from '../audio/mastering/live';
import { bypassSettings, chainSettings } from '../audio/mastering/mastering';
import { perfFx } from './perfFx';
import { retro } from './retro';

/** Which side of a comparison is heard. */
export type Listen = 'mastered' | 'original';
export type Compare = 'mix' | 'reference';

/** The reference song as the player needs it. */
export interface ReferenceSound {
  buffer: AudioBuffer;
  /** Integrated loudness (LUFS). */
  loudness: number;
  /** Seconds where its loudest stretch starts (a good place to compare from). */
  loudest: number;
}

class MasterBus {
  private ctx: AudioContext | null = null;
  private engine: SoundEngine | null = null;
  live: LiveMaster | null = null;
  private mastering: MasteringFx | undefined;
  private listeners = new Set<() => void>();

  /** Mastered or the original (only while mastering is on). */
  listen: Listen = 'mastered';
  /** Comparing mastered and original at the same loudness. */
  matchOriginal = true;
  /** True while the Mastering panel is open: only then is the mastered mix matched to the original's loudness. */
  private masteringOpen = false;
  /** True once A/B was used since the panel opened (only then are the two matched). */
  abUsed = false;
  /** Mix or reference song. */
  compare: Compare = 'mix';
  /** Comparing with the reference at the same loudness. */
  matchReference = true;
  /** True while the Reference panel is open: only then is the mix's level matched to the reference. */
  private referenceOpen = false;
  /** The mix's loudness to match the reference to (LUFS; null: not measured). */
  mixLoudness: number | null = null;

  /** dB the mix is turned down by while Balance my mix compares before and after at the same loudness. */
  private balanceTrim = 0;

  private ref: ReferenceSound | null = null;
  private refGain: GainNode | null = null;
  private refSrc: AudioBufferSourceNode | null = null;
  /** Seconds into the reference where it plays (or will play) from. */
  private refFrom = 0;
  /** Audio-clock time playing started at (null: paused). */
  private refStarted: number | null = null;

  /** Use `ctx` (the transport's), with `engine` playing into `input`. */
  attach(ctx: AudioContext, engineOf: () => SoundEngine | null): AudioNode {
    if (this.ctx === ctx && this.live) return this.fxInput ?? this.live.input;
    this.ctx = ctx;
    this.live = new LiveMaster(ctx);
    // Capture audio keeps the last minute of what comes out (play/retro.ts).
    retro.attach(ctx, this.live.output);
    void this.live.ready.then(() => {
      this.engine = engineOf();
      this.apply();
      this.emit();
    });
    // The performance pads' effects come first (play/perfFx.ts), then mastering.
    this.fxInput = perfFx.attach(ctx, this.live.input);
    return this.fxInput;
  }
  private fxInput: AudioNode | null = null;

  /** Where `ctx`'s sound goes to be heard: the master's input (performance effects, then mastering) for the transport's context, else the speakers. */
  input(ctx: BaseAudioContext): AudioNode {
    return this.live && this.ctx === ctx ? (this.fxInput ?? this.live.input) : ctx.destination;
  }

  /** The open style's mastering (none: off). */
  setMastering(m: MasteringFx | undefined, engine?: SoundEngine | null) {
    if (engine) this.engine = engine;
    this.mastering = m;
    if (!m?.on) this.listen = 'mastered';
    this.apply();
  }

  /** True while the mastering chain plays (on, and this browser can). */
  get playing(): boolean {
    return !!this.live?.active;
  }

  /** False when this browser can't master while playing (files are still mastered). */
  get canPlay(): boolean {
    return !this.live || this.live.available;
  }

  setListen(l: Listen) {
    this.listen = l;
    this.abUsed = true;
    this.apply(true);
  }

  setMatchOriginal(on: boolean) {
    this.matchOriginal = on;
    this.apply();
  }

  /** The chain and levels for what is chosen now. */
  private apply(fade = false) {
    const m = this.mastering?.on ? this.mastering : undefined;
    const live = this.live;
    const can = !!live?.available;
    // The engine's own limiter only when mastering doesn't take its place.
    this.engine?.limiter?.(!(m && can));
    if (!live) return;
    if (m) {
      const fit = m.fit;
      // Same loudness: the mastered mix turned down to the original's.
      const down = this.masteringOpen && this.abUsed && this.matchOriginal && fit ? Math.min(0, fit.before - fit.after) : 0;
      live.set(this.listen === 'original' ? bypassSettings(0) : chainSettings(m, fit, down), fade);
    } else live.set(null, fade);
    this.levels();
    this.emit();
  }

  // ---- The reference song -----------------------------------------------------------------

  /** The reference to play (null: none). */
  setReference(r: ReferenceSound | null) {
    this.stopReference();
    this.ref = r;
    this.refFrom = r ? Math.max(0, Math.min(r.loudest, r.buffer.duration - 1)) : 0;
    if (!r) this.compare = 'mix';
    this.levels();
    this.emit();
  }

  get reference(): ReferenceSound | null {
    return this.ref;
  }

  /** Hear the mix or the reference (the reference plays from where it was; the mix as the transport plays it). */
  setCompare(c: Compare) {
    if (c === 'reference' && (!this.ref || !this.ctx || !this.live)) return;
    this.compare = c;
    if (c === 'reference') this.playReference();
    else this.pauseReference();
    this.levels();
    this.emit();
  }

  setMatchReference(on: boolean) {
    this.matchReference = on;
    this.levels();
    this.emit();
  }

  setMixLoudness(lufs: number | null) {
    this.mixLoudness = lufs !== null && Number.isFinite(lufs) ? lufs : null;
    this.levels();
    this.emit();
  }

  /** Balance my mix's before/after level match (dB, 0 or less; 0: off). */
  setBalanceTrim(db: number) {
    const v = Number.isFinite(db) ? Math.min(0, db) : 0;
    if (v === this.balanceTrim) return;
    this.balanceTrim = v;
    this.levels();
  }

  /** The reference's place (seconds) now. */
  referenceTime(): number {
    const r = this.ref;
    if (!r) return 0;
    if (this.refStarted === null || !this.ctx) return this.refFrom;
    return (this.refFrom + this.ctx.currentTime - this.refStarted) % r.buffer.duration;
  }

  /** Play the reference from `sec` (seconds in). */
  seekReference(sec: number) {
    const r = this.ref;
    if (!r) return;
    const playing = this.refStarted !== null;
    this.pauseReference();
    this.refFrom = Math.max(0, Math.min(r.buffer.duration - 0.05, sec));
    if (playing) this.playReference();
    this.emit();
  }

  /**
   * The levels of the mix and the reference: at the same loudness, the
   * louder one is turned down to the quieter (nothing is turned up, so
   * nothing goes over full scale).
   */
  private levels() {
    const live = this.live;
    if (!live) return;
    const comparing = this.compare === 'reference';
    let mixDb = 0;
    let refDb = 0;
    const matching = this.referenceOpen && !!this.ref && this.matchReference && this.mixLoudness !== null;
    if (matching && this.ref && this.mixLoudness !== null) {
      const d = this.mixLoudness - this.ref.loudness;
      if (d > 0) mixDb = -d;
      else refDb = d;
    }
    // While comparing, the mix stays at the matched level, so switching is fair either way.
    live.setLevel(comparing ? -Infinity : mixDb + this.balanceTrim);
    if (this.refGain && this.ctx) {
      this.refGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.refGain.gain.setTargetAtTime(comparing ? 10 ** (refDb / 20) : 0, this.ctx.currentTime, 0.01);
    }
  }

  /** The reference's level change in dB when matched (null: none). */
  referenceOffset(): { mix: number; reference: number } | null {
    if (!this.referenceOpen || !this.ref || !this.matchReference || this.mixLoudness === null) return null;
    const d = this.mixLoudness - this.ref.loudness;
    return d > 0 ? { mix: -d, reference: 0 } : { mix: 0, reference: d };
  }

  private playReference() {
    const r = this.ref;
    const ctx = this.ctx;
    const live = this.live;
    if (!r || !ctx || !live || this.refStarted !== null) return;
    if (!this.refGain) {
      this.refGain = ctx.createGain();
      this.refGain.gain.value = 0;
      this.refGain.connect(live.monitor);
    }
    const src = ctx.createBufferSource();
    src.buffer = r.buffer;
    src.loop = true;
    src.connect(this.refGain);
    const at = ctx.currentTime + 0.02;
    src.start(at, this.refFrom % r.buffer.duration);
    this.refSrc = src;
    this.refStarted = at;
  }

  private pauseReference() {
    if (this.refStarted === null) return;
    this.refFrom = this.referenceTime();
    this.stopReference();
  }

  private stopReference() {
    try {
      this.refSrc?.stop();
      this.refSrc?.disconnect();
    } catch {
      // Already stopped.
    }
    this.refSrc = null;
    this.refStarted = null;
  }

  /** The Reference panel opened or closed (closed: the mix back at its own level, the reference paused). */
  setReferenceOpen(open: boolean) {
    this.referenceOpen = open;
    if (!open) {
      this.compare = 'mix';
      this.pauseReference();
    }
    this.levels();
    this.emit();
  }

  /** The Mastering panel opened or closed (closed: back to the mastered mix at its own level). */
  setMasteringOpen(open: boolean) {
    this.masteringOpen = open;
    this.abUsed = false;
    this.listen = 'mastered';
    this.apply(true);
  }

  // ---- Meters and listeners -------------------------------------------------------------------

  reading(): LiveReading | null {
    return this.live?.reading() ?? null;
  }

  resetMeter() {
    this.live?.resetMeter();
  }

  meter(): MeterReading | null {
    return this.live?.meter() ?? null;
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit() {
    for (const l of this.listeners) l();
  }
}

/** The playing sound's master bus (one for the page). */
export const masterBus = new MasterBus();
