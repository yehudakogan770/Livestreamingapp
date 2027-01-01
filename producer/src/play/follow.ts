// "Follow the keyboard": with it on (MIDI settings), the keyboard's MIDI
// clock drives Lumora. Its tempo becomes the style's (one undo step for a
// run of changes), its START/STOP button starts and stops Lumora on the
// beat, Continue goes on from the Song Position Pointer, and every sixteenth
// note the bar lines are nudged to meet the keyboard's (Transport.followBeat).
//
// Lumora never sends its own clock while following (play/midiOut.ts turns
// one off when the other goes on): the keyboard could send it straight back.

import { ClockFollower } from './clockIn';
import { transport } from './transport';
import { midiOut } from './midiOut';
import { change, getState } from '../store/state';
import { fallback, perform } from './actions';

const listeners = new Set<() => void>();
let version = 0;
function emit() {
  version++;
  for (const l of listeners) l();
}

/** Re-render when following starts or stops being fed. */
export function onFollow(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function followVersion(): number {
  return version;
}

/** Following the keyboard's clock is on (MIDI settings). */
export function following(): boolean {
  return midiOut.state().settings.followClock;
}

/** Audio-clock time of performance.now() time `ms` (when a sound scheduled then is heard). */
export function audioTimeOf(ms: number): number | null {
  const ctx = transport.ctx;
  if (!ctx) return null;
  const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
  if (ts && ts.performanceTime && ts.contextTime !== undefined && ts.performanceTime > 0) return ts.contextTime + (ms - ts.performanceTime) / 1000;
  const latency = ctx.outputLatency || ctx.baseLatency || 0;
  return ctx.currentTime - (performance.now() - ms) / 1000 - latency;
}

/** Start as the screen's own Start does (Play live's Start provides it); the song from the bar the keyboard is at. */
fallback('transport.start', () => {
  const { style, ui } = getState();
  if (!style || transport.isPlaying()) return;
  if (ui.view === 'song') {
    void transport.playSong(Math.max(0, Math.floor(startBeats / style.beatsPerBar)));
    return;
  }
  transport.loopOne = ui.view !== 'live';
  void transport.play(ui.section);
});
fallback('transport.follow-start', () => perform('transport.start'));
fallback('transport.stop', () => transport.stop());
fallback('transport.startstop', () => perform(transport.isPlaying() ? 'transport.stop' : 'transport.start'));

/** Where the keyboard started from (quarter notes), for the song's first bar. */
let startBeats = 0;
let lostTimer: ReturnType<typeof setInterval> | undefined;

export const clockIn = new ClockFollower({
  tempo: (bpm) => {
    const style = getState().style;
    if (!style || style.tempo === bpm) return;
    change((s) => ({ ...s, tempo: bpm }), 'clock-tempo');
    emit();
  },
  start: (beats) => {
    startBeats = beats;
    // Already playing (started here): the beats are lined up from now on.
    if (!transport.isPlaying()) perform('transport.follow-start');
  },
  stop: () => {
    if (transport.isPlaying()) perform('transport.stop');
  },
  beat: (beats, atMs) => {
    const at = audioTimeOf(atMs);
    if (at !== null) transport.followBeat(beats, at);
  },
  receiving: (on) => {
    clearInterval(lostTimer);
    lostTimer = on ? setInterval(() => clockIn.check(performance.now()), 500) : undefined;
    emit();
  },
});

/** Realtime and position messages: taken when following (true), else left alone. */
export function feedClock(data: ArrayLike<number>, atMs: number, device: string): boolean {
  if (!following()) return false;
  return clockIn.feed(data, atMs, device);
}

/** Turn following on or off (turning it on turns sending the clock off). */
export function setFollowing(on: boolean) {
  midiOut.update({ followClock: on });
  if (!on) clockIn.reset();
  emit();
}

/** What the tempo shows: following (and whether the clock is arriving). */
export function followState(): { on: boolean; receiving: boolean } {
  const on = following();
  return { on, receiving: on && clockIn.receiving(performance.now()) };
}
