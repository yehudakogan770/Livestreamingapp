// The page's one Chord Looper (play/chordLooper.ts), on the transport: it
// follows the style's run while it plays, hears Section Reset, and lets go
// of a recording when the style stops.

import { ChordLooper } from './chordLooper';
import { transport } from './transport';

export const chordLooper = new ChordLooper({
  runTick: () => transport.runTick(),
  runId: () => transport.runId(),
  barTicks: () => transport.barTicks(),
  beatTicks: () => transport.beatTicks(),
  chord: () => transport.chord,
  setChord: (c) => transport.setChord(c, 'loop'),
  setSource: (s) => {
    transport.chordLoop = s;
  },
});

let timer: ReturnType<typeof setInterval> | undefined;
let wasPlaying = false;

/** Keep the looper ticking while it has something to do. */
function watch() {
  const active = chordLooper.state === 'armed' || chordLooper.state === 'recording' || chordLooper.state === 'looping';
  if (active && !timer) timer = setInterval(() => chordLooper.tick(), 20);
  else if (!active && timer) {
    clearInterval(timer);
    timer = undefined;
  }
}

chordLooper.subscribe(watch);
transport.onReset((runTick) => chordLooper.reset(runTick));
transport.subscribe(() => {
  const playing = transport.isPlaying();
  if (wasPlaying && !playing) chordLooper.stopped();
  wasPlaying = playing;
});

/** Section Reset: the section playing starts again from its first bar (and the chord loop from its first chord). */
export function sectionReset(): boolean {
  return transport.resetSection();
}
