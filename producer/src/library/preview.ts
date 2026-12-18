// Hearing a loop or an FX before adding it: at the song's tempo (or the loop's own), over a short
// chord progression in the song's key (or the loop's), as a style plays it (each note moved to the
// chord, the way the part it goes on follows the chords). When the song is playing, the preview
// starts on its next bar line, so it can be heard against it.
//
// previewEvents() works out what plays when (pure, tested); LoopPreview plays it on the engine,
// a little ahead of time, until it is stopped.

import { PPQ, tickSeconds, type Style } from '../model';
import { fitExact } from '../theory/follow';
import { SOURCE_CHORD } from '../theory/transpose';
import { transport } from '../play/transport';
import { masterBus } from '../play/masterBus';
import type { SoundEngine } from '../audio/types';
import { loopTicks, progression, type Loop, type LoopKey } from './loops/loopCatalog';

export { progression };
import { fxBeats, fxKeySound, fxTempo, prepareFx, setFxTempo } from './fx/fxSounds';

/** One note of a preview: seconds from its start. */
export interface PreviewEvent {
  time: number;
  voice: string;
  pitch: number;
  velocity: number;
  duration: number;
}

export interface PreviewOptions {
  tempo: number;
  key: LoopKey;
  beatsPerBar?: number;
}

/**
 * The notes of `loop` from bar `fromBar` up to (not including) bar `toBar` of the preview, the loop
 * repeating and each bar over the next chord of the key's progression.
 */
export function previewEvents(loop: Loop, opts: PreviewOptions, fromBar: number, toBar: number): PreviewEvent[] {
  const bar = (PPQ * 4 * (opts.beatsPerBar ?? 4)) / 4;
  const tick = tickSeconds(opts.tempo);
  const len = loopTicks(loop);
  const chords = progression(opts.key);
  const out: PreviewEvent[] = [];
  const start = fromBar * bar;
  const end = toBar * bar;
  for (let pass = Math.floor(start / len); pass * len < end; pass++) {
    for (const n of loop.notes) {
      const at = pass * len + n.start;
      if (at < start || at >= end) continue;
      const chord = chords[Math.floor(at / bar) % chords.length]!;
      const pitch = fitExact(n.pitch, SOURCE_CHORD, chord, loop.follow);
      if (pitch === null) continue;
      out.push({ time: at * tick, voice: loop.sound, pitch, velocity: n.velocity, duration: Math.max(0.02, n.length * tick) });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

/** How long the next bar line of the playing song is from now (seconds), or 0 when nothing plays. */
export function untilNextBar(style: Pick<Style, 'tempo' | 'beatsPerBar' | 'beatUnit'> | null): number {
  if (!style || transport.isSong() || transport.position().state !== 'playing') return 0;
  const bar = (style.beatsPerBar * PPQ * 4) / style.beatUnit;
  const into = transport.position().tick % bar;
  return (bar - into) * tickSeconds(style.tempo);
}

/** What plays: a note loop, an FX, or an item of the audio library (`busy` while it is being made or stretched). */
export type PreviewState = { kind: 'loop' | 'fx' | 'audio'; id: string; busy?: boolean } | null;

/** Plays one loop or FX at a time; starting another stops the one before. */
export class LoopPreview {
  private timer: ReturnType<typeof setInterval> | null = null;
  private channel = '';
  private count = 0;
  private token = 0;
  /** The audio item playing (its source and level, cut when it stops). */
  private source: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  state: PreviewState = null;
  private readonly listeners = new Set<() => void>();

  subscribe(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  private set(s: PreviewState) {
    this.state = s;
    for (const f of this.listeners) f();
  }

  private async engine(voice: string): Promise<SoundEngine | null> {
    const token = ++this.token;
    const engine = await transport.start();
    // The sound loads on first use (from the device after that): wait for it, a little.
    await Promise.race([engine.ready([voice]), new Promise((r) => setTimeout(r, 4000))]);
    return token === this.token ? engine : null;
  }

  /** A fresh channel for each preview, so muting the last one cuts its ringing notes (a long riser too). */
  private nextChannel(engine: SoundEngine): string {
    this.mute(engine);
    this.channel = `__library${++this.count}`;
    engine.mix(this.channel, { volume: 0.85, pan: 0, reverb: 0.12, mute: false });
    return this.channel;
  }

  private mute(engine: SoundEngine | null) {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.source) {
      const { src, gain } = this.source;
      this.source = null;
      try {
        const now = gain.context.currentTime;
        gain.gain.setTargetAtTime(0, now, 0.01);
        src.stop(now + 0.06);
      } catch {
        // Already stopped.
      }
    }
    if (engine && this.channel) engine.mix(this.channel, { volume: 0, pan: 0, reverb: 0, mute: true });
  }

  /** Play `loop` round and round until stopped. `sync`: start on the playing song's next bar line. */
  async playLoop(loop: Loop, opts: PreviewOptions, sync: Style | null = null) {
    this.set({ kind: 'loop', id: loop.id });
    const engine = await this.engine(loop.sound);
    if (!engine || !transport.ctx) return;
    const ch = this.nextChannel(engine);
    const ctx = transport.ctx;
    const t0 = ctx.currentTime + 0.06 + untilNextBar(sync);
    const barSec = tickSeconds(opts.tempo) * ((PPQ * 4 * (opts.beatsPerBar ?? 4)) / 4);
    let done = 0;
    const pump = () => {
      // Two bars ahead of the clock.
      const upTo = Math.floor((ctx.currentTime - t0) / barSec) + 2;
      if (upTo <= done) return;
      for (const e of previewEvents(loop, opts, done, upTo)) engine.play(ch, e.voice, e.pitch, e.velocity, t0 + e.time, e.duration);
      done = upTo;
    };
    pump();
    this.timer = setInterval(pump, 100);
  }

  /** Play FX `id` once (made at the song's tempo first). */
  async playFx(id: string, tempo: number, sync: Style | null = null) {
    const ks = fxKeySound(id);
    if (!ks) return;
    this.set({ kind: 'fx', id });
    setFxTempo(tempo);
    await prepareFx([id]);
    const engine = await this.engine(ks.voice);
    if (!engine || !transport.ctx || this.state?.id !== id) return;
    const ch = this.nextChannel(engine);
    const at = transport.ctx.currentTime + 0.04 + untilNextBar(sync);
    const seconds = (fxBeats(id, fxTempo()) * 60) / fxTempo();
    engine.play(ch, ks.voice, ks.pitch, 112, at, seconds);
    const token = this.token;
    setTimeout(() => token === this.token && this.state?.id === id && this.set(null), (at - transport.ctx.currentTime + seconds) * 1000 + 100);
  }

  /**
   * Play an item of the audio library (`get` makes or reads its audio, stretched to the song's
   * tempo and key): a loop round and round from the playing song's next bar line, a one-shot once.
   * `onError` hears why it couldn't be played.
   */
  async playAudio(id: string, get: () => Promise<AudioBuffer>, loop: boolean, sync: Style | null, onError: (e: unknown) => void) {
    const token = ++this.token;
    this.mute(transport.engine);
    this.set({ kind: 'audio', id, busy: true });
    let buf: AudioBuffer;
    try {
      const [b] = await Promise.all([get(), transport.start()]);
      buf = b;
    } catch (e) {
      if (token === this.token) {
        this.set(null);
        onError(e);
      }
      return;
    }
    const ctx = transport.ctx;
    if (token !== this.token || !ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = loop;
    const gain = ctx.createGain();
    gain.gain.value = 0.9;
    src.connect(gain).connect(masterBus.input(ctx));
    src.start(ctx.currentTime + 0.04 + (loop ? untilNextBar(sync) : 0));
    this.source = { src, gain };
    this.set({ kind: 'audio', id });
    if (!loop)
      src.onended = () => {
        if (token === this.token && this.source?.src === src) {
          this.source = null;
          this.set(null);
        }
      };
  }

  stop() {
    this.token++;
    this.mute(transport.engine);
    this.set(null);
  }
}
