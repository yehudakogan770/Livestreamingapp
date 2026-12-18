// The Jam recorder: press Jam on Play live, play along with the style, and
// what was played (the sections and fills, the chords, the notes of the
// hands) becomes a song (app/jam.ts) to fix afterwards in the Clips view.
//
// Pressed while stopped, it waits for the style to start (Start, a section
// button, Sync Start); pressed while the style plays, it starts with the
// next section that begins. It ends when the style stops (Stop, the
// ending) or when Jam is pressed again.

import type { Chord, LivePart } from '../model';
import { LIVE_PARTS, LIVE_PART_NAMES } from '../model';
import { jamArrangement, type JamLog, type JamResult, type JamVoice } from '../app/jam';
import { transport, type JamTap } from './transport';
import { HAND_CHANNEL, type Hands } from './live';
import { hands } from './input';
import { getState } from '../store/state';

export type JamState = 'off' | 'armed' | 'waiting' | 'on';

/** What the recorder needs from the app (the transport, the open style, the hands; fakes in the tests). */
export interface JamHost {
  playing(): boolean;
  chord(): Chord;
  now(): number;
  latency(): number;
  setTap(tap: JamTap | null): void;
  style: () => Parameters<typeof jamArrangement>[0] | null;
  voices: () => Record<string, JamVoice>;
}

export class JamRecorder {
  state: JamState = 'off';
  /** A finished Jam waiting to be kept (the dialog shows it) or let go. */
  result: JamResult | null = null;
  /** The first audio-clock time recorded (the start of the first pass). */
  startedAt = 0;
  private log: JamLog | null = null;
  private listeners = new Set<() => void>();

  constructor(private host: JamHost) {}

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit() {
    for (const l of this.listeners) l();
  }

  /** The Jam button: start waiting (stopped: for Start; playing: for the next section), or end the Jam. */
  toggle() {
    if (this.state === 'on') this.finish(this.host.now());
    else if (this.state !== 'off') this.cancel();
    else this.arm();
  }

  arm() {
    this.result = null;
    this.log = { passes: [], retimes: [], end: 0, startChord: this.host.chord(), chords: [], notes: [], latency: 0 };
    this.state = this.host.playing() ? 'waiting' : 'armed';
    this.host.setTap(this.tap);
    this.emit();
  }

  /** Stop waiting, or let go of a Jam being recorded without keeping it. */
  cancel() {
    this.state = 'off';
    this.log = null;
    this.host.setTap(null);
    this.emit();
  }

  /** Let go of the finished Jam. */
  discard() {
    this.result = null;
    this.emit();
  }

  /** End the Jam at `at` (audio clock): what was played becomes the result. */
  finish(at: number) {
    const log = this.log;
    this.host.setTap(null);
    this.log = null;
    this.state = 'off';
    const style = this.host.style();
    if (log && style) {
      log.end = at;
      log.latency = this.host.latency();
      this.result = jamArrangement(style, log, this.host.voices());
    }
    this.emit();
  }

  private tap: JamTap = {
    pass: (section, at, tickSec) => {
      const log = this.log;
      if (!log) return;
      if (this.state === 'armed' || this.state === 'waiting') {
        this.state = 'on';
        this.startedAt = at;
        log.startChord = this.host.chord();
        // Played just before the start (a Sync Start's first chord, a pickup): kept.
        this.emit();
      }
      log.passes.push({ section, at, tickSec });
    },
    retime: (origin, tickSec, now) => {
      if (this.state === 'on') this.log?.retimes.push({ from: now, origin, tickSec });
    },
    end: (at) => {
      if (this.state === 'on') this.finish(at);
    },
    chord: (chord, at) => {
      const log = this.log;
      if (!log) return;
      if (this.state === 'on') log.chords.push({ chord, at });
      else log.startChord = chord;
    },
    note: (channel, voice, pitch, velocity, at, end, exact) => {
      const log = this.log;
      if (!log || (this.state !== 'on' && this.state !== 'waiting' && this.state !== 'armed')) return;
      log.notes.push({ channel, voice, pitch, velocity, at, end, exact });
    },
  };
}

/** Each hand voice's song track name and level, from Play live's panel. */
export function handVoices(panel: Hands['panel']): Record<string, JamVoice> {
  const out: Record<string, JamVoice> = {};
  for (const part of LIVE_PARTS as readonly LivePart[]) out[HAND_CHANNEL[part]] = { name: LIVE_PART_NAMES[part], volume: panel[part].volume };
  return out;
}

/** The page's Jam recorder. */
export const jam = new JamRecorder({
  playing: () => transport.isPlaying(),
  chord: () => transport.chord,
  now: () => transport.ctx?.currentTime ?? 0,
  latency: () => (transport.ctx ? (transport.ctx.outputLatency || 0) + (transport.ctx.baseLatency || 0) : 0),
  setTap: (tap) => {
    transport.jam = tap;
  },
  style: () => getState().style,
  voices: () => handVoices(hands.panel),
});
